import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MATERIAL_LIBRARY, libraryMaterial, toLibraryRef } from '../../../shared/materialLibrary.js';
import {
  planCreatePart,
  planMaterialDelete,
  planMaterialUpsert,
  planSavePart,
  sortMaterials,
} from '../../../shared/parts/catalogPlans.js';
import { materialSchema, partLibraryJsonSchema } from '../../../shared/parts/definition.js';
import { resolvePart } from '../../../shared/parts/resolve.js';
import { RAL_PAINT_SWATCHES } from '../../../shared/ral.js';
import { material as materialTable, partDefinition, surfaceDefinition } from '../../db/schema.js';
import {
  addLatestRevision,
  contextFor,
  findPart,
  insertNewPart,
  loadLatestDefinitions,
  loadMaterials,
  readDetail,
  readSummaries,
} from '../../parts/data.js';
import { requireRegistrySurfaces } from '../../surfaces/validate.js';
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
    description: 'List all materials available in the workspace Part Library (keys, kinds, dimensions, colors, finishes, weights). Use these exact keys when authoring new parts.',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const map = await loadMaterials(ctx.db, workspaceId);
      return jsonResult({ materials: sortMaterials([...map.values()]) });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('list_surface_finishes', {
    description: 'Discover available surface finishes for materials and part faces: built-in library finishes (`library:<id>`, including Pascal and Poly Haven), RAL paint swatches, and custom workspace/production registry surfaces.',
    inputSchema: {
      category: z.string().optional().describe('Optional library category filter (e.g. "concrete", "laminate", "wood", "metal", "colors")'),
      query: z.string().optional().describe('Optional case-insensitive substring filter across id, label, category, description, and surfaces'),
      productionId: z.uuid().optional().describe('Optional production UUID to include production-scoped registry surfaces alongside workspace-scoped ones'),
      includeArchived: z.boolean().optional().describe('Include archived custom registry surfaces (default false)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ category, query, productionId, includeArchived }) => {
    try {
      const cat = category?.trim().toLowerCase();
      const q = query?.trim().toLowerCase();
      const matchesQuery = (fields: readonly (string | undefined)[]) =>
        !q || fields.some(value => value?.toLowerCase().includes(q));

      const categories = [...new Set(MATERIAL_LIBRARY.map(item => item.category))].sort();
      const library = MATERIAL_LIBRARY
        .filter(item => (!cat || item.category.toLowerCase() === cat))
        .filter(item => matchesQuery([item.id, item.label, item.category, item.description, ...(item.surfaces ?? [])]))
        .map(item => ({
          ref: toLibraryRef(item.id),
          id: item.id,
          label: item.label,
          category: item.category,
          ...(item.surfaces ? { surfaces: item.surfaces } : {}),
          ...(item.description ? { description: item.description } : {}),
          previewColor: item.previewColor,
          color: item.color,
          roughness: item.roughness,
          metalness: item.metalness,
          textured: Boolean(item.maps.albedo),
          source: item.source ?? 'pascal',
          tileWidthMm: item.tileWidthMm ?? Math.round(1000 / item.repeat[0]),
          tileHeightMm: item.tileHeightMm ?? Math.round(1000 / item.repeat[1]),
        }));

      const paint = RAL_PAINT_SWATCHES
        .filter(swatch => matchesQuery([swatch.code, swatch.name, `RAL ${swatch.code}`]))
        .map(swatch => ({
          ral: swatch.code,
          name: swatch.name,
          hex: swatch.hex,
        }));

      const scopeFilter = productionId
        ? or(isNull(surfaceDefinition.productionId), eq(surfaceDefinition.productionId, productionId))
        : isNull(surfaceDefinition.productionId);
      const registryRows = await ctx.db.select({
        id: surfaceDefinition.id,
        productionId: surfaceDefinition.productionId,
        name: surfaceDefinition.name,
        description: surfaceDefinition.description,
        definition: surfaceDefinition.definition,
        archived: surfaceDefinition.archived,
      }).from(surfaceDefinition)
        .where(and(
          eq(surfaceDefinition.workspaceId, workspaceId),
          scopeFilter,
          includeArchived ? undefined : eq(surfaceDefinition.archived, false),
        ))
        .orderBy(asc(surfaceDefinition.name));

      const registry = registryRows
        .filter(row => matchesQuery([row.id, row.name, row.description]))
        .map(row => ({
          surfaceId: row.id,
          scope: row.productionId ? 'production' as const : 'workspace' as const,
          productionId: row.productionId,
          name: row.name,
          description: row.description,
          tileWidthMm: row.definition.tileWidthMm,
          tileHeightMm: row.definition.tileHeightMm,
          baseColorFactor: row.definition.baseColorFactor,
          roughnessFactor: row.definition.roughnessFactor,
          metallicFactor: row.definition.metallicFactor,
          archived: row.archived,
        }));

      return jsonResult({ categories, library, paint, registry });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('upsert_material', {
    description: 'Create or update a material in the workspace Part Library (profile, sheet, hardware, or fabric), including its display color and optional surface finish (`paint`, `library`, or `registry`). Call `list_surface_finishes` first to discover valid `library:<id>` refs and registry surface IDs.',
    inputSchema: {
      material: z.record(z.string(), z.unknown()).describe('Valid PartMaterial JSON object (see get_part_schema -> $defs material schema)'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ material: rawMaterial }) => {
    const denied = requireWrite(ctx, 'parts');
    if (denied) return errorResult(denied);
    try {
      const parsed = materialSchema.safeParse(rawMaterial);
      if (!parsed.success) {
        return errorResult(`Invalid material definition: ${JSON.stringify(parsed.error.issues)}`);
      }
      const next = parsed.data;
      if (next.finish?.kind === 'library' && !libraryMaterial(next.finish.ref)) {
        return errorResult(`Unknown library finish "${next.finish.ref}". Call list_surface_finishes to inspect valid library refs.`);
      }

      const now = ctx.clock();
      const result = await ctx.db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${workspaceId}), hashtext('materials'))`);
        await requireRegistrySurfaces(tx, workspaceId, null, next);
        const existing = (await loadMaterials(tx, workspaceId)).get(next.key);
        const plan = planMaterialUpsert(next, existing, await loadLatestDefinitions(tx, workspaceId));
        if (!plan.ok) {
          throw new Error(plan.failure.message);
        }
        await tx.insert(materialTable).values({
          workspaceId,
          key: next.key,
          definition: next,
          createdAt: now,
          updatedAt: now,
        }).onConflictDoUpdate({
          target: [materialTable.workspaceId, materialTable.key],
          set: { definition: next, updatedAt: now },
        });
        return plan.value;
      });

      await recordMcpAudit(ctx, result.created ? 'create_material' : 'update_material', next.key);
      return jsonResult({ created: result.created, material: next });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('delete_material', {
    description: 'Delete an unused material from the workspace Part Library. Fails if any latest part revision still references the material.',
    inputSchema: {
      key: z.string().min(1).max(60).describe('Material key to delete (from list_materials)'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ key }) => {
    const denied = requireWrite(ctx, 'parts');
    if (denied) return errorResult(denied);
    try {
      await ctx.db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${workspaceId}), hashtext('materials'))`);
        const existing = (await loadMaterials(tx, workspaceId)).get(key);
        const plan = planMaterialDelete(key, existing, await loadLatestDefinitions(tx, workspaceId));
        if (!plan.ok) {
          throw new Error(plan.failure.message);
        }
        await tx.delete(materialTable).where(and(eq(materialTable.workspaceId, workspaceId), eq(materialTable.key, key)));
      });

      await recordMcpAudit(ctx, 'delete_material', key);
      return jsonResult({ deleted: true, key });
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
