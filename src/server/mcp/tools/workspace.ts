import { and, desc, eq } from 'drizzle-orm';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Row } from '../../../shared/management.js';
import { combineSchedule } from '../../../shared/managementCalendar.js';
import { boundsFromOutline } from '../../../shared/venue.js';
import { adaptation, production, scene, venue, venueVersion } from '../../db/schema.js';
import { readManagementView } from '../../management/service.js';
import { readWorkspaceSchedule } from '../../schedule/service.js';
import { errorResult, formatToolError, jsonResult, type McpToolContext } from '../context.js';

export function registerWorkspaceTools(server: McpServer, ctx: McpToolContext) {
  const workspaceId = ctx.principal.workspace.id;
  const actor = { userId: ctx.principal.user.id, role: ctx.principal.workspace.role };

  server.registerTool('get_workspace_overview', {
    description: 'Load compact workspace context in one call: productions, venues, team schedule members, active bookings, and your effective permissions. Call this first when starting a venue-email or scheduling workflow.',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const [productions, venues, schedule, mgmt] = await Promise.all([
        ctx.db.select({ id: production.id, name: production.name })
          .from(production).where(eq(production.workspaceId, workspaceId)).orderBy(production.name),
        ctx.db.select({ id: venue.id, name: venue.name })
          .from(venue).where(eq(venue.workspaceId, workspaceId)).orderBy(venue.name),
        readWorkspaceSchedule(ctx.db, workspaceId),
        readManagementView(ctx.db, workspaceId, actor),
      ]);

      const bookings = mgmt.records.filter((r): r is Row<'booking'> => r.kind === 'booking');
      const performances = mgmt.records.filter((r): r is Row<'performance'> => r.kind === 'performance');
      const contacts = mgmt.records.filter((r): r is Row<'contact'> => r.kind === 'contact');
      const openTasks = mgmt.records.filter((r): r is Row<'task'> => r.kind === 'task' && r.state !== 'done' && r.state !== 'cancelled');
      const combined = combineSchedule(schedule.events, mgmt.records, false);
      const today = ctx.clock().toISOString().slice(0, 10);
      const upcomingEventsCount = combined.filter(e => e.end.slice(0, 10) >= today).length;

      return jsonResult({
        workspace: ctx.principal.workspace,
        permissions: {
          tokenScope: ctx.principal.scope,
          canManage: mgmt.canManage && ctx.principal.scope === 'write',
          canCoordinate: mgmt.canCoordinate,
          canParticipate: mgmt.canParticipate,
        },
        productions,
        venues,
        teamMembers: schedule.members,
        bookings: bookings.map(b => ({
          id: b.id,
          productionId: b.productionId,
          title: b.title,
          venueId: b.venueId ?? null,
          venueName: b.venueName,
          status: b.status,
          optionUntil: b.optionUntil ?? null,
          performanceCount: performances.filter(p => p.bookingId === b.id).length,
        })),
        counts: {
          productions: productions.length,
          venues: venues.length,
          teamMembers: schedule.members.length,
          bookings: bookings.length,
          performances: performances.length,
          contacts: contacts.length,
          openTasks: openTasks.length,
          upcomingEvents: upcomingEventsCount,
        },
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('list_productions', {
    description: 'List all productions in the workspace with their scene and booking counts.',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const [productions, scenes, mgmt] = await Promise.all([
        ctx.db.select({ id: production.id, name: production.name })
          .from(production).where(eq(production.workspaceId, workspaceId)).orderBy(production.name),
        ctx.db.select({
          id: scene.id,
          name: scene.name,
          productionId: adaptation.productionId,
          venueId: venueVersion.venueId,
          venueName: venue.name,
        }).from(scene)
          .innerJoin(adaptation, eq(scene.adaptationId, adaptation.id))
          .innerJoin(venueVersion, eq(adaptation.venueVersionId, venueVersion.id))
          .innerJoin(venue, eq(venueVersion.venueId, venue.id))
          .where(eq(scene.workspaceId, workspaceId))
          .orderBy(scene.name),
        readManagementView(ctx.db, workspaceId, actor),
      ]);

      return jsonResult({
        productions: productions.map(p => ({
          id: p.id,
          name: p.name,
          scenes: scenes.filter(s => s.productionId === p.id).map(s => ({
            id: s.id, name: s.name, venueId: s.venueId, venueName: s.venueName,
          })),
          bookingCount: mgmt.records.filter(r => r.kind === 'booking' && r.productionId === p.id).length,
          performanceCount: mgmt.records.filter(r => r.kind === 'performance' && r.productionId === p.id).length,
          openTaskCount: mgmt.records.filter(r => r.kind === 'task' && r.productionId === p.id && r.state !== 'done' && r.state !== 'cancelled').length,
        })),
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('get_production_summary', {
    description: 'Get full details for one production: scenes/venues, bookings, performances, sessions, milestones, and open tasks.',
    inputSchema: {
      productionId: z.uuid().describe('Production UUID (from list_productions or get_workspace_overview)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ productionId }) => {
    try {
      const [prod] = await ctx.db.select({ id: production.id, name: production.name })
        .from(production)
        .where(and(eq(production.workspaceId, workspaceId), eq(production.id, productionId)));
      if (!prod) return errorResult('Production not found.');

      const [scenes, mgmt] = await Promise.all([
        ctx.db.select({
          id: scene.id,
          name: scene.name,
          revision: scene.revision,
          venueId: venue.id,
          venueName: venue.name,
        }).from(scene)
          .innerJoin(adaptation, eq(scene.adaptationId, adaptation.id))
          .innerJoin(venueVersion, eq(adaptation.venueVersionId, venueVersion.id))
          .innerJoin(venue, eq(venueVersion.venueId, venue.id))
          .where(and(eq(scene.workspaceId, workspaceId), eq(adaptation.productionId, productionId)))
          .orderBy(scene.name),
        readManagementView(ctx.db, workspaceId, actor),
      ]);

      const forProd = mgmt.records.filter(r => 'productionId' in r && r.productionId === productionId);
      return jsonResult({
        production: prod,
        scenes,
        bookings: forProd.filter(r => r.kind === 'booking'),
        performances: forProd.filter(r => r.kind === 'performance'),
        sessions: forProd.filter(r => r.kind === 'session'),
        milestones: forProd.filter(r => r.kind === 'milestone'),
        tasks: forProd.filter(r => r.kind === 'task'),
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('list_venues', {
    description: 'List all venues in the workspace with basic stage dimensions and linked booking/contact counts.',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const [venues, versions, mgmt] = await Promise.all([
        ctx.db.select({ id: venue.id, name: venue.name })
          .from(venue).where(eq(venue.workspaceId, workspaceId)).orderBy(venue.name),
        ctx.db.select({
          venueId: venueVersion.venueId,
          geometry: venueVersion.geometry,
          createdAt: venueVersion.createdAt,
        }).from(venueVersion)
          .where(eq(venueVersion.workspaceId, workspaceId))
          .orderBy(desc(venueVersion.createdAt)),
        readManagementView(ctx.db, workspaceId, actor),
      ]);

      const latestByVenue = new Map<string, typeof versions[number]['geometry']>();
      for (const v of versions) {
        if (!latestByVenue.has(v.venueId)) latestByVenue.set(v.venueId, v.geometry);
      }

      return jsonResult({
        venues: venues.map(v => {
          const geom = latestByVenue.get(v.id);
          const bounds = geom?.outline?.length ? boundsFromOutline(geom.outline) : null;
          return {
            id: v.id,
            name: v.name,
            maxSeats: geom?.maxSeats ?? null,
            stageDimensionsMeters: bounds ? {
              width: Number(bounds.width.toFixed(2)),
              depth: Number(bounds.depth.toFixed(2)),
              ceilingHeight: geom?.ceilingHeight ?? null,
            } : geom ? {
              width: Number(geom.width.toFixed(2)),
              depth: Number(geom.depth.toFixed(2)),
              ceilingHeight: geom.ceilingHeight ?? null,
            } : null,
            bookingCount: mgmt.records.filter(r => r.kind === 'booking' && r.venueId === v.id).length,
            contactCount: mgmt.records.filter(r => r.kind === 'contact' && r.venueId === v.id).length,
          };
        }),
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('get_venue_details', {
    description: 'Get details for a specific venue: stage dimensions, linked contacts (if you have coordination access), and bookings.',
    inputSchema: {
      venueId: z.uuid().describe('Venue UUID (from list_venues or get_workspace_overview)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ venueId }) => {
    try {
      const [v] = await ctx.db.select({ id: venue.id, name: venue.name })
        .from(venue).where(and(eq(venue.workspaceId, workspaceId), eq(venue.id, venueId)));
      if (!v) return errorResult('Venue not found.');

      const [[latest], mgmt] = await Promise.all([
        ctx.db.select({
          id: venueVersion.id,
          geometry: venueVersion.geometry,
          createdAt: venueVersion.createdAt,
        }).from(venueVersion)
          .where(and(eq(venueVersion.workspaceId, workspaceId), eq(venueVersion.venueId, venueId)))
          .orderBy(desc(venueVersion.createdAt))
          .limit(1),
        readManagementView(ctx.db, workspaceId, actor),
      ]);

      const geom = latest?.geometry;
      const bounds = geom?.outline?.length ? boundsFromOutline(geom.outline) : null;
      const contacts = mgmt.records.filter((r): r is Row<'contact'> =>
        r.kind === 'contact' && (r.venueId === venueId || r.venueName.toLowerCase() === v.name.toLowerCase()));
      const bookings = mgmt.records.filter((r): r is Row<'booking'> =>
        r.kind === 'booking' && (r.venueId === venueId || r.venueName.toLowerCase() === v.name.toLowerCase()));

      return jsonResult({
        venue: {
          id: v.id,
          name: v.name,
          maxSeats: geom?.maxSeats ?? null,
          latestVersionId: latest?.id ?? null,
          stageDimensionsMeters: bounds ? {
            width: Number(bounds.width.toFixed(2)),
            depth: Number(bounds.depth.toFixed(2)),
            ceilingHeight: geom?.ceilingHeight ?? null,
          } : geom ? {
            width: Number(geom.width.toFixed(2)),
            depth: Number(geom.depth.toFixed(2)),
            ceilingHeight: geom.ceilingHeight ?? null,
          } : null,
        },
        contacts,
        bookings,
      });
    } catch (err) {
      return formatToolError(err);
    }
  });
}
