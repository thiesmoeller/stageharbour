import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  evaluateGastspiel,
  gastspielRentBasisSchema,
  gastspielRoyaltyBasisSchema,
  gastspielStatusSchema,
  gastspielTicketOwnerSchema,
  royaltyTermsSnapshotSchema,
  venueTermsSnapshotSchema,
} from '../../../shared/gastspielPlanning.js';
import {
  getGastspielOverview,
  upsertGastspielScenario,
  upsertProductionRoyaltyTerms,
  upsertVenueFinancialConditions,
} from '../../finance/gastspielService.js';
import type { FinanceActor } from '../../finance/groupService.js';
import { errorResult, formatToolError, jsonResult, type McpToolContext } from '../context.js';

function requireFinanceScope(ctx: McpToolContext, required: 'read' | 'write'): string | null {
  const scope = ctx.principal.financeScope;
  if (required === 'read' && scope === 'none') {
    return 'This MCP token does not have finance access. Create a token with Finance read or write scope in My Account.';
  }
  if (required === 'write' && scope !== 'write') {
    return 'This MCP token does not have finance write access. Create a token with Finance write scope in My Account.';
  }
  return null;
}

function toFinanceActor(ctx: McpToolContext): FinanceActor {
  return {
    userId: ctx.principal.user.id,
    workspaceId: ctx.principal.workspace.id,
    workspaceRole: ctx.principal.workspace.role,
    authChannel: ctx.principal.authChannel,
    tokenId: ctx.principal.tokenId,
  };
}

export function registerGastspielTools(server: McpServer, ctx: McpToolContext) {
  server.registerTool('get_gastspiel_overview', {
    description: 'Get the Gastspiel financial planning overview: all venues side-by-side with maxSeats and saved financial conditions (rent, % split, guarantee, fee, tech hours), all productions with text-rights / Tantiemen rules, and all saved Gastspiel scenarios with break-even and 50%/75%/100% profit calculations.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => {
    const denied = requireFinanceScope(ctx, 'read');
    if (denied) return errorResult(denied);
    try {
      return jsonResult(await getGastspielOverview(ctx.db, toFinanceActor(ctx)));
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('upsert_venue_financial_conditions', {
    description: 'Save or update a venue financial conditions profile (ticket owner, rent & basis, % share in basis points, guarantee, host fee, per-ticket fee, technician hourly rate & default hours, optional maxSeatsOverride). Audited.',
    inputSchema: {
      venueId: z.uuid().describe('Venue UUID'),
      maxSeatsOverride: z.number().int().min(1).max(20_000).nullable().optional().describe('Optional max seats override if not set in venue geometry'),
      ticketOwner: gastspielTicketOwnerSchema.default('group').describe('group = HTS sells tickets; host = venue sells tickets'),
      rentCents: z.number().int().min(0).max(100_000_000).default(0).describe('Venue rent in EUR cents'),
      rentBasis: gastspielRentBasisSchema.default('booking').describe('booking | performance | day'),
      shareBps: z.number().int().min(0).max(10_000).default(0).describe('Percentage split in basis points (e.g. 2000 = 20% venue share when group sells, or 7000 = 70% group share when host sells)'),
      guaranteeCents: z.number().int().min(0).max(100_000_000).default(0).describe('Minimum guarantee in EUR cents (when host sells tickets)'),
      hostFeeCents: z.number().int().min(0).max(100_000_000).default(0).describe('Fixed host fee / Festgage in EUR cents'),
      perTicketCents: z.number().int().min(0).max(100_000_000).default(0).describe('Per-ticket fee in EUR cents'),
      hourlyCents: z.number().int().min(0).max(100_000_000).default(0).describe('Technician/staff hourly rate in EUR cents'),
      hours: z.number().min(0).max(500).default(0).describe('Default billable staff hours'),
      notes: z.string().trim().max(4000).optional(),
    },
    annotations: { readOnlyHint: false },
  }, async ({ venueId, ...rest }) => {
    const denied = requireFinanceScope(ctx, 'write');
    if (denied) return errorResult(denied);
    try {
      return jsonResult(await upsertVenueFinancialConditions(ctx.db, toFinanceActor(ctx), venueId, rest, ctx.clock()));
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('upsert_production_royalties', {
    description: 'Save or update text rights / Tantiemen (Aufführungsrechte) for a production (e.g. 10% = 1000 bps of gross tickets, minimum 75 EUR = 7500 cents per performance). Audited.',
    inputSchema: {
      productionId: z.uuid().describe('Production UUID'),
      rightsHolder: z.string().trim().max(200).default('').describe('Publisher / Verlag / rights holder'),
      royaltyBps: z.number().int().min(0).max(10_000).default(1000).describe('Royalty rate in basis points (1000 = 10%)'),
      minPerPerformanceCents: z.number().int().min(0).max(100_000_000).default(7500).describe('Minimum royalty per performance in EUR cents (7500 = 75.00 EUR)'),
      basis: gastspielRoyaltyBasisSchema.default('gross').describe('gross | net_after_venue'),
      notes: z.string().trim().max(4000).optional(),
    },
    annotations: { readOnlyHint: false },
  }, async ({ productionId, ...rest }) => {
    const denied = requireFinanceScope(ctx, 'write');
    if (denied) return errorResult(denied);
    try {
      return jsonResult(await upsertProductionRoyaltyTerms(ctx.db, toFinanceActor(ctx), productionId, rest, ctx.clock()));
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('evaluate_gastspiel', {
    description: 'Dry-run Gastspiel financial calculator. Auto-fills saved venue maxSeats & financial conditions (if venueId is provided) and production text rights (if productionId is provided). Returns exact break-even seats & occupancy %, verdict (profitable | tight | loss), and 50%/75%/100%/expected profit breakdowns.',
    inputSchema: {
      productionId: z.uuid().optional().describe('Optional production UUID to auto-load saved text rights / Tantiemen'),
      venueId: z.uuid().optional().describe('Optional venue UUID to auto-load saved maxSeats and venue financial conditions'),
      performancesCount: z.number().int().min(1).max(50).default(1),
      rentalDays: z.number().int().min(1).max(365).optional(),
      maxSeats: z.number().int().min(1).max(20_000).optional().describe('Overrides venue maxSeats if provided'),
      complimentarySeatsPerShow: z.number().int().min(0).max(20_000).default(0),
      expectedPaidPerShow: z.number().int().min(0).max(20_000).optional().describe('Defaults to 60% of sellable seats if omitted'),
      ticketPriceCents: z.number().int().min(0).max(100_000_000).describe('Ticket price in EUR cents (e.g. 1500 for 15.00 EUR)'),
      transportCents: z.number().int().min(0).max(100_000_000).default(0),
      extraCostsCents: z.number().int().min(0).max(100_000_000).default(0),
      termsOverride: venueTermsSnapshotSchema.partial().optional(),
      royaltyOverride: royaltyTermsSnapshotSchema.partial().optional(),
    },
    annotations: { readOnlyHint: true },
  }, async input => {
    const denied = requireFinanceScope(ctx, 'read');
    if (denied) return errorResult(denied);
    try {
      const overview = await getGastspielOverview(ctx.db, toFinanceActor(ctx));
      const matchedVenue = input.venueId ? overview.venues.find(v => v.venueId === input.venueId) : undefined;
      const matchedProd = input.productionId ? overview.productions.find(p => p.productionId === input.productionId) : undefined;

      const maxSeats = input.maxSeats ?? matchedVenue?.effectiveMaxSeats ?? null;
      if (!maxSeats) {
        return errorResult('maxSeats is required (neither passed explicitly nor configured on the venue yet).');
      }

      const terms = venueTermsSnapshotSchema.parse({
        ...(matchedVenue?.terms ?? {}),
        ...(input.termsOverride ?? {}),
      });
      const royalty = royaltyTermsSnapshotSchema.parse({
        ...(matchedProd?.royalty ?? {}),
        ...(input.royaltyOverride ?? {}),
      });
      const sellable = Math.max(0, maxSeats - input.complimentarySeatsPerShow);
      const expectedPaidPerShow = input.expectedPaidPerShow ?? Math.round(sellable * 0.6);

      const evaluation = evaluateGastspiel({
        performancesCount: input.performancesCount,
        rentalDays: input.rentalDays ?? input.performancesCount,
        maxSeats,
        complimentarySeatsPerShow: input.complimentarySeatsPerShow,
        expectedPaidPerShow,
        ticketPriceCents: input.ticketPriceCents,
        terms,
        royalty,
        transportCents: input.transportCents,
        extraCostsCents: input.extraCostsCents,
      });

      return jsonResult({
        venueName: matchedVenue?.venueName ?? null,
        productionName: matchedProd?.productionName ?? null,
        maxSeats,
        terms,
        royalty,
        evaluation,
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('save_gastspiel_scenario', {
    description: 'Save or update a Gastspiel financial planning scenario on the workspace (auto-fills venue conditions & production text rights if omitted). Audited.',
    inputSchema: {
      id: z.uuid().optional().describe('Existing scenario UUID to update; omit to create'),
      productionId: z.uuid(),
      venueId: z.uuid().nullable().optional(),
      venueName: z.string().trim().min(1).max(200).optional(),
      title: z.string().trim().min(1).max(200),
      status: gastspielStatusSchema.default('evaluating'),
      performancesCount: z.number().int().min(1).max(50).default(1),
      rentalDays: z.number().int().min(1).max(365).optional(),
      maxSeats: z.number().int().min(1).max(20_000).optional(),
      complimentarySeatsPerShow: z.number().int().min(0).max(20_000).default(0),
      expectedPaidPerShow: z.number().int().min(0).max(20_000),
      ticketPriceCents: z.number().int().min(0).max(100_000_000),
      termsOverride: venueTermsSnapshotSchema.partial().optional(),
      royaltyOverride: royaltyTermsSnapshotSchema.partial().optional(),
      transportCents: z.number().int().min(0).max(100_000_000).default(0),
      extraCostsCents: z.number().int().min(0).max(100_000_000).default(0),
      notes: z.string().trim().max(4000).optional(),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireFinanceScope(ctx, 'write');
    if (denied) return errorResult(denied);
    try {
      const overview = await getGastspielOverview(ctx.db, toFinanceActor(ctx));
      const matchedVenue = input.venueId ? overview.venues.find(v => v.venueId === input.venueId) : undefined;
      const matchedProd = overview.productions.find(p => p.productionId === input.productionId);
      const maxSeats = input.maxSeats ?? matchedVenue?.effectiveMaxSeats ?? null;
      if (!maxSeats) return errorResult('maxSeats is required (neither passed explicitly nor configured on the venue).');
      const venueName = input.venueName ?? matchedVenue?.venueName;
      if (!venueName) return errorResult('venueName is required when venueId is not matched.');

      const terms = venueTermsSnapshotSchema.parse({
        ...(matchedVenue?.terms ?? {}),
        ...(input.termsOverride ?? {}),
      });
      const royalty = royaltyTermsSnapshotSchema.parse({
        ...(matchedProd?.royalty ?? {}),
        ...(input.royaltyOverride ?? {}),
      });

      return jsonResult(await upsertGastspielScenario(ctx.db, toFinanceActor(ctx), {
        id: input.id,
        productionId: input.productionId,
        venueId: input.venueId ?? null,
        venueName,
        title: input.title,
        status: input.status,
        performancesCount: input.performancesCount,
        rentalDays: input.rentalDays ?? input.performancesCount,
        maxSeats,
        complimentarySeatsPerShow: input.complimentarySeatsPerShow,
        expectedPaidPerShow: input.expectedPaidPerShow,
        ticketPriceCents: input.ticketPriceCents,
        terms,
        royalty,
        transportCents: input.transportCents,
        extraCostsCents: input.extraCostsCents,
        notes: input.notes,
      }, ctx.clock()));
    } catch (err) {
      return formatToolError(err);
    }
  });
}
