import { z } from 'zod';

const nonNegCents = z.number().int().min(0).max(100_000_000);
const bpsSchema = z.number().int().min(0).max(10_000);
const shortText = z.string().trim().min(1).max(200);
const notesText = z.string().trim().max(4000).default('');

export const gastspielTicketOwnerSchema = z.enum(['group', 'host']);
export type GastspielTicketOwner = z.infer<typeof gastspielTicketOwnerSchema>;

export const gastspielRentBasisSchema = z.enum(['booking', 'performance', 'day']);
export type GastspielRentBasis = z.infer<typeof gastspielRentBasisSchema>;

export const gastspielRoyaltyBasisSchema = z.enum(['gross', 'net_after_venue']);
export type GastspielRoyaltyBasis = z.infer<typeof gastspielRoyaltyBasisSchema>;

export const gastspielStatusSchema = z.enum(['draft', 'evaluating', 'viable', 'declined', 'confirmed']);
export type GastspielStatus = z.infer<typeof gastspielStatusSchema>;

export const venueTermsSnapshotSchema = z.object({
  ticketOwner: gastspielTicketOwnerSchema.default('group'),
  rentCents: nonNegCents.default(0),
  rentBasis: gastspielRentBasisSchema.default('booking'),
  shareBps: bpsSchema.default(0),
  guaranteeCents: nonNegCents.default(0),
  hostFeeCents: nonNegCents.default(0),
  perTicketCents: nonNegCents.default(0),
  hourlyCents: nonNegCents.default(0),
  hours: z.number().min(0).max(500).default(0),
}).strict();
export type VenueTermsSnapshot = z.infer<typeof venueTermsSnapshotSchema>;

export const royaltyTermsSnapshotSchema = z.object({
  rightsHolder: z.string().trim().max(200).default(''),
  royaltyBps: bpsSchema.default(1000), // 10%
  minPerPerformanceCents: nonNegCents.default(7500), // 75.00 EUR
  basis: gastspielRoyaltyBasisSchema.default('gross'),
}).strict();
export type RoyaltyTermsSnapshot = z.infer<typeof royaltyTermsSnapshotSchema>;

export const venueFinancialConditionsSchema = z.object({
  venueId: z.guid(),
  venueName: z.string(),
  geometryMaxSeats: z.number().int().min(1).max(20_000).nullable(),
  maxSeatsOverride: z.number().int().min(1).max(20_000).nullable(),
  effectiveMaxSeats: z.number().int().min(1).max(20_000).nullable(),
  configured: z.boolean(),
  terms: venueTermsSnapshotSchema,
  notes: z.string(),
  updatedAt: z.string().nullable(),
});
export type VenueFinancialConditions = z.infer<typeof venueFinancialConditionsSchema>;

export const upsertVenueFinancialConditionsBodySchema = z.object({
  maxSeatsOverride: z.number().int().min(1).max(20_000).nullable().optional(),
  ticketOwner: gastspielTicketOwnerSchema.default('group'),
  rentCents: nonNegCents.default(0),
  rentBasis: gastspielRentBasisSchema.default('booking'),
  shareBps: bpsSchema.default(0),
  guaranteeCents: nonNegCents.default(0),
  hostFeeCents: nonNegCents.default(0),
  perTicketCents: nonNegCents.default(0),
  hourlyCents: nonNegCents.default(0),
  hours: z.number().min(0).max(500).default(0),
  notes: notesText.optional(),
}).strict();
export type UpsertVenueFinancialConditionsBody = z.infer<typeof upsertVenueFinancialConditionsBodySchema>;

export const productionRoyaltyTermsSchema = z.object({
  productionId: z.guid(),
  productionName: z.string(),
  configured: z.boolean(),
  royalty: royaltyTermsSnapshotSchema,
  notes: z.string(),
  updatedAt: z.string().nullable(),
});
export type ProductionRoyaltyTerms = z.infer<typeof productionRoyaltyTermsSchema>;

export const upsertProductionRoyaltyBodySchema = z.object({
  rightsHolder: z.string().trim().max(200).default(''),
  royaltyBps: bpsSchema.default(1000),
  minPerPerformanceCents: nonNegCents.default(7500),
  basis: gastspielRoyaltyBasisSchema.default('gross'),
  notes: notesText.optional(),
}).strict();
export type UpsertProductionRoyaltyBody = z.infer<typeof upsertProductionRoyaltyBodySchema>;

export const gastspielEvaluationPointSchema = z.object({
  label: z.string(),
  paidPerShow: z.number().int().min(0),
  paidTotal: z.number().int().min(0),
  occupancyPct: z.number(),
  grossCents: z.number().int(),
  incomeCents: z.number().int(),
  venueRentCents: z.number().int(),
  venueShareCents: z.number().int(),
  venueHourlyCents: z.number().int(),
  perTicketFeeCents: z.number().int(),
  royaltyCents: z.number().int(),
  transportCents: z.number().int(),
  extraCostsCents: z.number().int(),
  directCostsCents: z.number().int(),
  netCents: z.number().int(),
});
export type GastspielEvaluationPoint = z.infer<typeof gastspielEvaluationPointSchema>;

export const gastspielEvaluationSchema = z.object({
  sellablePerShow: z.number().int().min(0),
  breakEvenPaidPerShow: z.number().int().min(0).nullable(),
  breakEvenOccupancyPct: z.number().nullable(),
  reachable: z.boolean(),
  verdict: z.enum(['profitable', 'tight', 'loss']),
  expected: gastspielEvaluationPointSchema,
  occupancy50: gastspielEvaluationPointSchema,
  occupancy75: gastspielEvaluationPointSchema,
  occupancy100: gastspielEvaluationPointSchema,
});
export type GastspielEvaluation = z.infer<typeof gastspielEvaluationSchema>;

export const gastspielInputSchema = z.object({
  performancesCount: z.number().int().min(1).max(50).default(1),
  rentalDays: z.number().int().min(1).max(365).default(1),
  maxSeats: z.number().int().min(1).max(20_000),
  complimentarySeatsPerShow: z.number().int().min(0).max(20_000).default(0),
  expectedPaidPerShow: z.number().int().min(0).max(20_000),
  ticketPriceCents: nonNegCents,
  terms: venueTermsSnapshotSchema,
  royalty: royaltyTermsSnapshotSchema,
  transportCents: nonNegCents.default(0),
  extraCostsCents: nonNegCents.default(0),
}).strict();
export type GastspielInput = z.infer<typeof gastspielInputSchema>;

export const gastspielScenarioSchema = z.object({
  id: z.guid(),
  productionId: z.guid(),
  productionName: z.string().nullable(),
  venueId: z.guid().nullable(),
  venueName: shortText,
  title: shortText,
  status: gastspielStatusSchema,
  performancesCount: z.number().int().min(1).max(50),
  rentalDays: z.number().int().min(1).max(365),
  maxSeats: z.number().int().min(1).max(20_000),
  complimentarySeatsPerShow: z.number().int().min(0),
  expectedPaidPerShow: z.number().int().min(0),
  ticketPriceCents: nonNegCents,
  terms: venueTermsSnapshotSchema,
  royalty: royaltyTermsSnapshotSchema,
  transportCents: nonNegCents,
  extraCostsCents: nonNegCents,
  notes: z.string(),
  evaluation: gastspielEvaluationSchema,
  updatedAt: z.string(),
});
export type GastspielScenario = z.infer<typeof gastspielScenarioSchema>;

export const upsertGastspielScenarioBodySchema = z.object({
  id: z.guid().optional(),
  productionId: z.guid(),
  venueId: z.guid().nullable().optional(),
  venueName: shortText,
  title: shortText,
  status: gastspielStatusSchema.default('evaluating'),
  performancesCount: z.number().int().min(1).max(50).default(1),
  rentalDays: z.number().int().min(1).max(365).optional(),
  maxSeats: z.number().int().min(1).max(20_000),
  complimentarySeatsPerShow: z.number().int().min(0).max(20_000).default(0),
  expectedPaidPerShow: z.number().int().min(0).max(20_000),
  ticketPriceCents: nonNegCents,
  terms: venueTermsSnapshotSchema,
  royalty: royaltyTermsSnapshotSchema,
  transportCents: nonNegCents.default(0),
  extraCostsCents: nonNegCents.default(0),
  notes: notesText.optional(),
}).strict();
export type UpsertGastspielScenarioBody = z.infer<typeof upsertGastspielScenarioBodySchema>;

export const gastspielOverviewSchema = z.object({
  venues: z.array(venueFinancialConditionsSchema),
  productions: z.array(productionRoyaltyTermsSchema),
  scenarios: z.array(gastspielScenarioSchema),
});
export type GastspielOverview = z.infer<typeof gastspielOverviewSchema>;

function shareBps(cents: number, bps: number): number {
  if (cents <= 0 || bps <= 0) return 0;
  return Number((BigInt(cents) * BigInt(bps) + 5000n) / 10000n);
}

export function evaluateGastspielPoint(
  input: GastspielInput,
  paidPerShowRaw: number,
  label: string,
): GastspielEvaluationPoint {
  const sellablePerShow = Math.max(0, input.maxSeats - input.complimentarySeatsPerShow);
  const paidPerShow = Math.max(0, Math.min(paidPerShowRaw, sellablePerShow));
  const paidTotal = paidPerShow * input.performancesCount;
  const occupancyPct = sellablePerShow > 0 ? Math.round((paidPerShow / sellablePerShow) * 1000) / 10 : 0;

  const grossPerShow = paidPerShow * input.ticketPriceCents;
  const grossCents = grossPerShow * input.performancesCount;

  const { terms, royalty } = input;
  const rentUnits = terms.rentBasis === 'day'
    ? input.rentalDays
    : terms.rentBasis === 'performance'
      ? input.performancesCount
      : 1;
  const venueRentCents = rentUnits * terms.rentCents;
  const venueHourlyCents = Math.round(terms.hours * terms.hourlyCents);
  const perTicketFeeCents = paidTotal * terms.perTicketCents;

  const splitTotal = shareBps(grossCents, terms.shareBps);
  const incomeCents = terms.hostFeeCents + (
    terms.ticketOwner === 'group'
      ? grossCents
      : Math.max(splitTotal, terms.guaranteeCents)
  );
  const venueShareCents = terms.ticketOwner === 'group' ? splitTotal : 0;

  // Text rights / Tantiemen per performance: max(base * royaltyBps, minPerPerformanceCents)
  const venueSharePerShow = terms.ticketOwner === 'group' ? shareBps(grossPerShow, terms.shareBps) : 0;
  const royaltyBasePerShow = royalty.basis === 'net_after_venue'
    ? Math.max(0, grossPerShow - venueSharePerShow)
    : grossPerShow;
  const royaltyPerShow = Math.max(
    shareBps(royaltyBasePerShow, royalty.royaltyBps),
    royalty.minPerPerformanceCents,
  );
  const royaltyCents = royaltyPerShow * input.performancesCount;

  const directCostsCents = venueRentCents
    + venueShareCents
    + venueHourlyCents
    + perTicketFeeCents
    + royaltyCents
    + input.transportCents
    + input.extraCostsCents;

  return {
    label,
    paidPerShow,
    paidTotal,
    occupancyPct,
    grossCents,
    incomeCents,
    venueRentCents,
    venueShareCents,
    venueHourlyCents,
    perTicketFeeCents,
    royaltyCents,
    transportCents: input.transportCents,
    extraCostsCents: input.extraCostsCents,
    directCostsCents,
    netCents: incomeCents - directCostsCents,
  };
}

/**
 * Evaluate a Gastspiel offer across expected, 50%, 75%, and 100% occupancy,
 * plus exact break-even seat count (handling nonlinear minimum royalties & guarantees).
 */
export function evaluateGastspiel(input: GastspielInput): GastspielEvaluation {
  const sellablePerShow = Math.max(0, input.maxSeats - input.complimentarySeatsPerShow);

  const expected = evaluateGastspielPoint(input, input.expectedPaidPerShow, 'expected');
  const occupancy50 = evaluateGastspielPoint(input, Math.round(sellablePerShow * 0.5), '50%');
  const occupancy75 = evaluateGastspielPoint(input, Math.round(sellablePerShow * 0.75), '75%');
  const occupancy100 = evaluateGastspielPoint(input, sellablePerShow, '100%');

  let breakEvenPaidPerShow: number | null = null;
  for (let paid = 0; paid <= sellablePerShow; paid++) {
    if (evaluateGastspielPoint(input, paid, 'be').netCents >= 0) {
      breakEvenPaidPerShow = paid;
      break;
    }
  }

  const reachable = breakEvenPaidPerShow !== null;
  const breakEvenOccupancyPct = breakEvenPaidPerShow !== null && sellablePerShow > 0
    ? Math.round((breakEvenPaidPerShow / sellablePerShow) * 1000) / 10
    : null;

  const verdict: 'profitable' | 'tight' | 'loss' = expected.netCents < 0
    ? 'loss'
    : (breakEvenOccupancyPct !== null && breakEvenOccupancyPct <= 60 && expected.netCents > 0)
      ? 'profitable'
      : 'tight';

  return {
    sellablePerShow,
    breakEvenPaidPerShow,
    breakEvenOccupancyPct,
    reachable,
    verdict,
    expected,
    occupancy50,
    occupancy75,
    occupancy100,
  };
}
