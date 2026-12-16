import { and, eq, isNull } from 'drizzle-orm';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { EMPTY_BALLAST_STOCK, materialRequirements } from '../../../shared/ballast.js';
import { layoutSchema, venueGeometrySchema } from '../../../shared/layout.js';
import { migrateLayout } from '../../../shared/layoutMigrate.js';
import { createLayoutPartIndex } from '../../../shared/layoutObjects.js';
import { productionStockDemand, stockDemand, type DemandScene } from '../../../shared/stockDemand.js';
import {
  adaptation,
  inventoryBallast,
  inventoryPanel,
  inventoryWallType,
  production,
  scene,
  stockCount,
  stockItem,
  venue,
  venueVersion,
} from '../../db/schema.js';
import { freezeSource } from '../../exports/freezeSource.js';
import { loadAllRevisions, loadMaterials } from '../../parts/data.js';
import { errorResult, formatToolError, jsonResult, type McpToolContext } from '../context.js';

export function registerInventoryTools(server: McpServer, ctx: McpToolContext) {
  const workspaceId = ctx.principal.workspace.id;

  server.registerTool('get_inventory_summary', {
    description: 'Summarize workspace inventory: ballast stock (slabs & straps), wall panels (total/available), and part stock items & counts.',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const [[ballast], panels, wallTypes, items, counts] = await Promise.all([
        ctx.db.select({ slabs: inventoryBallast.slabs, straps: inventoryBallast.straps })
          .from(inventoryBallast).where(eq(inventoryBallast.workspaceId, workspaceId)),
        ctx.db.select({
          id: inventoryPanel.id,
          label: inventoryPanel.label,
          typeId: inventoryPanel.typeId,
          available: inventoryPanel.available,
          note: inventoryPanel.note,
        }).from(inventoryPanel).where(eq(inventoryPanel.workspaceId, workspaceId)).orderBy(inventoryPanel.label),
        ctx.db.select({ id: inventoryWallType.id, definition: inventoryWallType.definition })
          .from(inventoryWallType).where(eq(inventoryWallType.workspaceId, workspaceId)),
        ctx.db.select({
          id: stockItem.id,
          label: stockItem.label,
          partId: stockItem.partId,
          usable: stockItem.usable,
          notes: stockItem.notes,
        }).from(stockItem).where(and(eq(stockItem.workspaceId, workspaceId), isNull(stockItem.archivedAt)))
          .orderBy(stockItem.label),
        ctx.db.select({
          id: stockCount.id,
          partId: stockCount.partId,
          materialKey: stockCount.materialKey,
          variantKey: stockCount.variantKey,
          quantity: stockCount.quantity,
        }).from(stockCount).where(eq(stockCount.workspaceId, workspaceId)),
      ]);

      return jsonResult({
        ballast: ballast ?? EMPTY_BALLAST_STOCK,
        wallTypes: wallTypes.map(w => ({ id: w.id, name: w.definition.name })),
        panels: {
          total: panels.length,
          available: panels.filter(p => p.available).length,
          items: panels,
        },
        stockItems: {
          total: items.length,
          usable: items.filter(i => i.usable).length,
          items,
        },
        stockCounts: counts,
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('get_production_requirements', {
    description: 'Calculate ballast/material requirements and stock demand for a production, optionally narrowed to a specific venue.',
    inputSchema: {
      productionId: z.uuid().describe('Production UUID'),
      venueId: z.uuid().optional().describe('Optional venue UUID to filter scenes at a specific venue'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ productionId, venueId }) => {
    try {
      const rows = await ctx.db.select({
        id: scene.id,
        name: scene.name,
        productionId: production.id,
        productionName: production.name,
        venueId: venue.id,
        venueName: venue.name,
        layout: scene.layout,
        venue: venueVersion.geometry,
      }).from(scene)
        .innerJoin(adaptation, eq(scene.adaptationId, adaptation.id))
        .innerJoin(production, eq(adaptation.productionId, production.id))
        .innerJoin(venueVersion, eq(adaptation.venueVersionId, venueVersion.id))
        .innerJoin(venue, eq(venueVersion.venueId, venue.id))
        .where(and(
          eq(scene.workspaceId, workspaceId),
          eq(adaptation.productionId, productionId),
          venueId ? eq(venueVersion.venueId, venueId) : undefined,
        ))
        .orderBy(scene.name);

      if (!rows.length) {
        return errorResult(venueId
          ? 'No scenes found for this production at the specified venue.'
          : 'No scenes found for this production.');
      }

      const [revisions, materials, [ballast], frozen] = await Promise.all([
        loadAllRevisions(ctx.db, workspaceId),
        loadMaterials(ctx.db, workspaceId),
        ctx.db.select({ slabs: inventoryBallast.slabs, straps: inventoryBallast.straps })
          .from(inventoryBallast).where(eq(inventoryBallast.workspaceId, workspaceId)),
        freezeSource(ctx.db, workspaceId),
      ]);

      const partIndex = createLayoutPartIndex({
        parts: [...revisions.values()].flatMap(byRev => [...byRev.values()]),
        materials: [...materials.values()],
      });

      const migratedLayouts = rows.map(r => migrateLayout(r.layout, partIndex));
      const demandScenes: DemandScene[] = rows.map((r, i) => ({
        id: r.id,
        name: r.name,
        productionId: r.productionId,
        venueId: r.venueId,
        venueName: r.venueName,
        layout: layoutSchema.parse(migratedLayouts[i]!),
        venue: venueGeometrySchema.parse(r.venue),
      }));

      const ballastRequirements = materialRequirements(migratedLayouts, ballast ?? EMPTY_BALLAST_STOCK);
      const demand = venueId
        ? stockDemand(demandScenes, frozen.index, frozen.stock)
        : productionStockDemand(demandScenes, frozen.index, frozen.stock);

      return jsonResult({
        productionId,
        venueId: venueId ?? null,
        sceneCount: rows.length,
        ballastRequirements,
        stockDemand: demand,
      });
    } catch (err) {
      return formatToolError(err);
    }
  });
}
