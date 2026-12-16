import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { planCreatePart, planSavePart, sortMaterials } from '../../../shared/parts/catalogPlans.js';
import { partLibraryJsonSchema } from '../../../shared/parts/definition.js';
import { resolvePart } from '../../../shared/parts/resolve.js';
import { partDefinition } from '../../db/schema.js';
import {
  addLatestRevision,
  contextFor,
  findPart,
  insertNewPart,
  loadMaterials,
  readDetail,
  readSummaries,
} from '../../parts/data.js';
import {
  errorResult, formatToolError, jsonResult, recordMcpAudit, requireWrite, type McpToolContext,
} from '../context.js';

export function registerPartTools(server: McpServer, ctx: McpToolContext) {
  const workspaceId = ctx.principal.workspace.id;

  server.registerTool('get_part_schema', {
    description: 'Return the JSON Schema and coordinate conventions for authoring parametric StageHarbour PartDefinitions (Bauteile). Call this along with list_materials before creating a new part.',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      return jsonResult({
        conventions: {
          units: 'millimetres (mm)',
          axes: '+X right, +Y up (floor at y=0), +Z toward audience',
          bodyKinds: ['box', 'beam', 'sheet'],
          tips: [
            'Call list_materials first and use real workspace material keys matching each body kind (sheet -> sheet/fabric, beam -> profile, box -> any).',
            'Call list_parts and get_part on a starter part (e.g. Wandelement, Tisch) to see idiomatic examples.',
            'Call validate_part to verify structure, formulas, parameter bounds, cut list, and weight before calling create_part.',
          ],
        },
        schema: partLibraryJsonSchema(),
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('list_materials', {
    description: 'List all materials available in the workspace Part Library (keys, kinds, dimensions, colors, weights). Use these exact keys when authoring new parts.',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const map = await loadMaterials(ctx.db, workspaceId);
      return jsonResult({ materials: sortMaterials([...map.values()]) });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('list_parts', {
    description: 'List parts in the workspace Part Library (including starter parts and custom parts) with id, name, category, latestRevision, variants, and stock mode.',
    inputSchema: {
      includeArchived: z.boolean().optional().describe('Include archived parts (default false)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ includeArchived }) => {
    try {
      const parts = await readSummaries(ctx.db, workspaceId, includeArchived ?? false);
      return jsonResult({ parts });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('get_part', {
    description: 'Fetch the full PartDefinition JSON and revision history of an existing part (useful as an example or before calling save_part_revision).',
    inputSchema: {
      partId: z.uuid().describe('Part UUID (from list_parts)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ partId }) => {
    try {
      const detail = await readDetail(ctx.db, workspaceId, partId);
      return jsonResult(detail);
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('validate_part', {
    description: 'Dry-run validate a candidate PartDefinition JSON against workspace materials and child parts, returning structured issues plus resolved dimensions (mm), weight (kg), and cut list if valid.',
    inputSchema: {
      definition: z.record(z.string(), z.unknown()).describe('Candidate PartDefinition object (id and revision may be omitted for dry-run)'),
      variant: z.string().optional().describe('Optional variant key to resolve for preview'),
      values: z.record(z.string(), z.number()).optional().describe('Optional placement parameter values to preview'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ definition, variant, values }) => {
    try {
      const candidate = {
        id: typeof definition.id === 'string' ? definition.id : randomUUID(),
        revision: typeof definition.revision === 'number' ? definition.revision : 1,
        ...definition,
      };
      const context = await contextFor(ctx.db, workspaceId, candidate);
      const plan = planCreatePart(candidate, context, () => false);
      if (!plan.ok) {
        return jsonResult({
          valid: false,
          message: plan.failure.message,
          issues: plan.failure.issues ?? [],
        });
      }
      const resolved = resolvePart(plan.value, { variant, values }, context);
      return jsonResult({
        valid: true,
        summary: {
          name: resolved.name,
          category: resolved.category,
          boundsMm: resolved.bounds,
          heightMm: resolved.height,
          solidCount: resolved.solids.length,
          weightKg: Number(resolved.weightKg.toFixed(2)),
          cutList: resolved.cutList,
          hardware: resolved.hardware,
          warnings: resolved.issues,
        },
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('create_part', {
    description: 'Create a new parametric part (revision 1) in the workspace Part Library so it is immediately available for placement in any production scene. Auto-generates a UUID if `id` is omitted.',
    inputSchema: {
      definition: z.record(z.string(), z.unknown()).describe('Valid PartDefinition JSON object (test with validate_part first)'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ definition }) => {
    const denied = requireWrite(ctx, 'parts');
    if (denied) return errorResult(denied);
    try {
      const now = ctx.clock();
      const input = {
        ...definition,
        id: typeof definition.id === 'string' && z.uuid().safeParse(definition.id).success
          ? definition.id
          : randomUUID(),
        revision: 1,
      };

      const detail = await ctx.db.transaction(async tx => {
        const [taken] = await tx.select({ id: partDefinition.id }).from(partDefinition)
          .where(and(eq(partDefinition.workspaceId, workspaceId), eq(partDefinition.id, input.id)));
        const context = await contextFor(tx, workspaceId, input);
        const plan = planCreatePart(input, context, id => taken?.id === id);
        if (!plan.ok) {
          throw new Error(plan.failure.issues?.length
            ? `${plan.failure.message}: ${JSON.stringify(plan.failure.issues)}`
            : plan.failure.message);
        }
        await insertNewPart(tx, workspaceId, plan.value, ctx.principal.user.id, now);
        return readDetail(tx, workspaceId, plan.value.id);
      });

      await recordMcpAudit(ctx, 'create_part', detail.id);
      return jsonResult({ part: detail });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('save_part_revision', {
    description: 'Save a new revision (n + 1) of an existing part in the workspace Part Library.',
    inputSchema: {
      partId: z.uuid().describe('Existing part UUID'),
      baseRevision: z.number().int().positive().describe('Current latestRevision of the part (from get_part)'),
      definition: z.record(z.string(), z.unknown()).describe('Updated PartDefinition JSON object'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ partId, baseRevision, definition }) => {
    const denied = requireWrite(ctx, 'parts');
    if (denied) return errorResult(denied);
    try {
      const now = ctx.clock();
      const detail = await ctx.db.transaction(async tx => {
        const row = await findPart(tx, workspaceId, partId, true);
        const context = await contextFor(tx, workspaceId, definition);
        const plan = planSavePart({
          partId,
          latestRevision: row.latestRevision,
          baseRevision,
          input: definition,
          context,
        });
        if (!plan.ok) {
          throw new Error(plan.failure.issues?.length
            ? `${plan.failure.message}: ${JSON.stringify(plan.failure.issues)}`
            : plan.failure.message);
        }
        await addLatestRevision(tx, workspaceId, plan.value, ctx.principal.user.id, now);
        return readDetail(tx, workspaceId, partId);
      });

      await recordMcpAudit(ctx, 'save_part_revision', detail.id);
      return jsonResult({ part: detail });
    } catch (err) {
      return formatToolError(err);
    }
  });
}
