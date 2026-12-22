import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  venueGeometryJsonSchema,
  venueGeometrySchema,
  type VenueGeometry,
} from '../../../shared/layout.js';
import { AUDIENCE_FLOOR_ID } from '../../../shared/levels.js';
import { boundsFromOutline } from '../../../shared/venue.js';
import { venue, venueReference, venueVersion } from '../../db/schema.js';
import { requireRegistrySurfaces } from '../../surfaces/validate.js';
import {
  errorResult,
  formatToolError,
  jsonResult,
  recordMcpAudit,
  requireWrite,
  type McpToolContext,
} from '../context.js';

const venueNameSchema = z.string().trim().min(1).max(120);
const venueDimensionSchema = z.number().finite().min(1).max(100000);

function summarizeGeometry(geometry: VenueGeometry) {
  return {
    width: geometry.width,
    depth: geometry.depth,
    ceilingHeight: geometry.ceilingHeight ?? null,
    outlinePoints: geometry.outline?.length ?? 0,
    platforms: geometry.platforms?.length ?? 0,
    stairs: geometry.stairs?.length ?? 0,
    walls: geometry.walls?.length ?? 0,
    overheadBoxes: geometry.overheadBoxes?.length ?? 0,
    trusses: geometry.trusses?.length ?? 0,
    curtains: geometry.curtains?.length ?? 0,
    placeholders: geometry.placeholders?.length ?? 0,
  };
}

export function registerVenueTools(server: McpServer, ctx: McpToolContext) {
  const workspaceId = ctx.principal.workspace.id;

  async function validateVenueReferences(geometry: VenueGeometry) {
    await requireRegistrySurfaces(ctx.db, workspaceId, null, geometry);
    if (geometry.trace) {
      const [file] = await ctx.db.select().from(venueReference)
        .where(and(
          eq(venueReference.workspaceId, workspaceId),
          eq(venueReference.id, geometry.trace.fileId),
        ));
      if (!file) {
        throw new Error(`Referenced trace file "${geometry.trace.fileId}" was not found in this workspace.`);
      }
      if (file.kind === 'image' && geometry.trace.page !== undefined) {
        throw new Error('Image trace references must not specify a PDF page.');
      }
      if (file.kind === 'pdf' && geometry.trace.page !== undefined && file.pageCount && geometry.trace.page > file.pageCount) {
        throw new Error(`Trace PDF page ${geometry.trace.page} exceeds file page count (${file.pageCount}).`);
      }
    }
  }

  function parseAndNormalizeGeometry(raw: Record<string, unknown>) {
    const parsed = venueGeometrySchema.safeParse(raw);
    if (!parsed.success) {
      return { ok: false as const, issues: parsed.error.issues };
    }
    const input = parsed.data;
    const normalized: VenueGeometry = input.outline
      ? { ...input, ...boundsFromOutline(input.outline) }
      : input;
    return { ok: true as const, geometry: normalized };
  }

  server.registerTool('get_venue_schema', {
    description: 'Return the JSON Schema and coordinate conventions for authoring StageHarbour VenueGeometry designs (outline, platforms, stairs, fixed walls/pillars, overhead boxes, trusses, curtains, and audience placeholders).',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      return jsonResult({
        conventions: {
          units: 'millimetres (mm)',
          axes: '+X audience-right, +Y away from audience (upstage / toward back wall), elevation/height up from audience floor (0 mm)',
          audienceFloorId: AUDIENCE_FLOOR_ID,
          tips: [
            'Always set schemaVersion: 1 and provide width and depth in mm (when outline is given, width and depth are automatically normalized to the outline bounding box).',
            'Use platforms (with polygon outline, elevation in mm, and style: "solid" | "floating" | "stageDeck") for stages, wings, risers, and raised booths.',
            'Use walls for fixed hall walls, structural pillars (width × thickness × height with rotation in degrees), and fixed counters.',
            'Use overheadBoxes for beams, ducts, and low ceilings (bottomHeight is clearance above audience floor, thickness is vertical height).',
            'Use placeholders with kind "chair" (supportingSurfaceId = audienceFloorId) for audience seating rows.',
            'Call validate_venue_geometry before calling create_venue or save_venue_version.',
          ],
        },
        schema: venueGeometryJsonSchema(),
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('get_venue_geometry', {
    description: 'Fetch the full VenueGeometry JSON for a venue (latest version by default, or a specific venueVersionId). Use this before editing an existing venue with save_venue_version.',
    inputSchema: {
      venueId: z.uuid().describe('Venue UUID (from list_venues or get_workspace_overview)'),
      venueVersionId: z.uuid().optional().describe('Optional specific venue version UUID; defaults to the latest version'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ venueId, venueVersionId }) => {
    try {
      const [row] = await ctx.db.select({
        id: venue.id,
        name: venue.name,
        venueVersionId: venueVersion.id,
        geometry: venueVersion.geometry,
        createdAt: venueVersion.createdAt,
      }).from(venue)
        .innerJoin(venueVersion, eq(venueVersion.venueId, venue.id))
        .where(and(
          eq(venue.workspaceId, workspaceId),
          eq(venue.id, venueId),
          venueVersionId ? eq(venueVersion.id, venueVersionId) : undefined,
        ))
        .orderBy(desc(venueVersion.createdAt), desc(venueVersion.id))
        .limit(1);

      if (!row) return errorResult('Venue not found.');
      const geometry = venueGeometrySchema.parse(row.geometry);
      return jsonResult({
        id: row.id,
        name: row.name,
        venueVersionId: row.venueVersionId,
        createdAt: row.createdAt.toISOString(),
        width: geometry.width,
        depth: geometry.depth,
        summary: summarizeGeometry(geometry),
        venue: geometry,
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('validate_venue_geometry', {
    description: 'Dry-run validate a candidate VenueGeometry JSON document (schema, surface references, trace file, and outline bounds) without saving.',
    inputSchema: {
      geometry: z.record(z.string(), z.unknown()).describe('Candidate VenueGeometry JSON object (see get_venue_schema)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ geometry: rawGeometry }) => {
    try {
      const parsed = parseAndNormalizeGeometry(rawGeometry);
      if (!parsed.ok) {
        return jsonResult({ valid: false, issues: parsed.issues });
      }
      try {
        await validateVenueReferences(parsed.geometry);
      } catch (err) {
        return jsonResult({
          valid: false,
          issues: [{ message: err instanceof Error ? err.message : 'Invalid venue references.' }],
        });
      }
      return jsonResult({
        valid: true,
        summary: summarizeGeometry(parsed.geometry),
        geometry: parsed.geometry,
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('create_venue', {
    description: 'Create a new venue in the workspace with an initial VenueGeometry version. Supply either width/depth (mm) for a rectangular hall or a full VenueGeometry object.',
    inputSchema: {
      name: venueNameSchema.describe('Venue display name'),
      width: venueDimensionSchema.optional().describe('Stage/hall width in mm (used when geometry is omitted; default 8000)'),
      depth: venueDimensionSchema.optional().describe('Stage/hall depth in mm (used when geometry is omitted; default 6000)'),
      geometry: z.record(z.string(), z.unknown()).optional().describe('Optional full VenueGeometry JSON object (see get_venue_schema)'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ name, width, depth, geometry: rawGeometry }) => {
    const denied = requireWrite(ctx, 'venues');
    if (denied) return errorResult(denied);
    try {
      const candidate: Record<string, unknown> = rawGeometry ?? {
        schemaVersion: 1,
        width: width ?? 8000,
        depth: depth ?? 6000,
      };
      const parsed = parseAndNormalizeGeometry(candidate);
      if (!parsed.ok) {
        return errorResult(`Invalid venue geometry: ${JSON.stringify(parsed.issues)}`);
      }
      await validateVenueReferences(parsed.geometry);

      const id = randomUUID();
      const versionId = randomUUID();
      await ctx.db.transaction(async tx => {
        await tx.insert(venue).values({ id, workspaceId, name });
        await tx.insert(venueVersion).values({
          id: versionId,
          workspaceId,
          venueId: id,
          geometry: parsed.geometry,
          createdAt: sql`clock_timestamp()`,
        });
      });

      await recordMcpAudit(ctx, 'create_venue', id);
      return jsonResult({
        id,
        name,
        venueVersionId: versionId,
        width: parsed.geometry.width,
        depth: parsed.geometry.depth,
        summary: summarizeGeometry(parsed.geometry),
        venue: parsed.geometry,
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('save_venue_version', {
    description: 'Publish a new immutable VenueGeometry version for an existing venue (and optionally rename it). Existing production adaptations stay pinned until updated.',
    inputSchema: {
      venueId: z.uuid().describe('Venue UUID to update'),
      geometry: z.record(z.string(), z.unknown()).describe('Complete VenueGeometry JSON object (see get_venue_schema)'),
      expectedVersionId: z.uuid().optional().describe('Optional latest venueVersionId for optimistic concurrency check'),
      name: venueNameSchema.optional().describe('Optional new venue name'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ venueId, geometry: rawGeometry, expectedVersionId, name }) => {
    const denied = requireWrite(ctx, 'venues');
    if (denied) return errorResult(denied);
    try {
      const parsed = parseAndNormalizeGeometry(rawGeometry);
      if (!parsed.ok) {
        return errorResult(`Invalid venue geometry: ${JSON.stringify(parsed.issues)}`);
      }
      await validateVenueReferences(parsed.geometry);

      const saved = await ctx.db.transaction(async tx => {
        await ctx.leases.requireAvailable(tx, workspaceId, 'venue', venueId, ctx.principal.user.id);
        const [existingVenue] = await tx.select({ id: venue.id, name: venue.name })
          .from(venue)
          .where(and(eq(venue.workspaceId, workspaceId), eq(venue.id, venueId)))
          .for('update');
        if (!existingVenue) {
          throw new Error('Venue not found.');
        }

        const [latest] = await tx.select({ id: venueVersion.id })
          .from(venueVersion)
          .where(and(eq(venueVersion.workspaceId, workspaceId), eq(venueVersion.venueId, venueId)))
          .orderBy(desc(venueVersion.createdAt), desc(venueVersion.id))
          .limit(1);

        if (expectedVersionId && latest && latest.id !== expectedVersionId) {
          throw new Error(`Venue version conflict: expected ${expectedVersionId}, but latest is ${latest.id}. Reload with get_venue_geometry first.`);
        }

        const nextName = name ?? existingVenue.name;
        if (name && name !== existingVenue.name) {
          await tx.update(venue)
            .set({ name })
            .where(and(eq(venue.workspaceId, workspaceId), eq(venue.id, venueId)));
        }

        const nextVersionId = randomUUID();
        await tx.insert(venueVersion).values({
          id: nextVersionId,
          workspaceId,
          venueId,
          geometry: parsed.geometry,
          createdAt: sql`clock_timestamp()`,
        });

        return {
          id: venueId,
          name: nextName,
          venueVersionId: nextVersionId,
          previousVersionId: latest?.id ?? null,
        };
      });

      await recordMcpAudit(ctx, 'save_venue_version', venueId);
      return jsonResult({
        ...saved,
        width: parsed.geometry.width,
        depth: parsed.geometry.depth,
        summary: summarizeGeometry(parsed.geometry),
        venue: parsed.geometry,
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('rename_venue', {
    description: 'Rename an existing venue in the workspace.',
    inputSchema: {
      venueId: z.uuid().describe('Venue UUID to rename'),
      name: venueNameSchema.describe('New venue name'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ venueId, name }) => {
    const denied = requireWrite(ctx, 'venues');
    if (denied) return errorResult(denied);
    try {
      const [updated] = await ctx.db.update(venue)
        .set({ name })
        .where(and(eq(venue.workspaceId, workspaceId), eq(venue.id, venueId)))
        .returning({ id: venue.id, name: venue.name });
      if (!updated) return errorResult('Venue not found.');
      await recordMcpAudit(ctx, 'rename_venue', venueId);
      return jsonResult(updated);
    } catch (err) {
      return formatToolError(err);
    }
  });
}
