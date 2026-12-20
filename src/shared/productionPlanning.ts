import { z } from 'zod';

export const MAX_VENUE_TEMPLATES = 50;

const cents = z.int().min(0).max(100_000_000);
const label = z.string().trim().min(1).max(160).refine(value => !/[\u0000\uD800-\uDFFF]/u.test(value));
const id = z.guid();
const costSchema = z.strictObject({ id, label, cents, incurred: z.boolean().optional() });
const termsSchema = z.strictObject({
  ticketOwner: z.enum(['group', 'host']),
  rentCents: cents, rentBasis: z.enum(['booking', 'performance', 'day']),
  shareBps: z.int().min(0).max(10_000), guaranteeCents: cents, hostFeeCents: cents,
  rentalDays: z.int().min(0).max(365).optional(),
  perTicketCents: cents.optional(),
  hourlyCents: cents, hours: z.number().min(0).max(500).refine(h => Number.isInteger(h * 4)),
}).refine(t => t.ticketOwner === 'host' || t.guaranteeCents === 0, 'Minimum guarantee requires host ticket ownership');
const ticketTierSchema = z.strictObject({
  id,
  label,
  paid: z.int().min(0).max(20_000),
  priceCents: cents,
});
const performanceSchema = z.strictObject({
  id, date: z.iso.date(), capacity: z.int().min(0).max(20_000),
  paid: z.int().min(0), free: z.int().min(0), priceCents: cents,
  tiers: z.array(ticketTierSchema).max(12).optional(),
}).refine(p => performancePaidCount(p) + p.free <= p.capacity, 'Paid and complimentary seats exceed capacity');
const vehicleRentalSchema = z.strictObject({
  id,
  vehicle: label,
  count: z.int().min(1).max(50),
  days: z.int().min(1).max(365),
  dailyRateCents: cents,
  fuelAndExtraCents: cents.optional(),
  incurred: z.boolean().optional(),
});
const bookingSchema = z.strictObject({
  id, label, venueName: label.optional(), venueId: id.optional(), layoutId: id.optional(), terms: termsSchema,
  status: z.enum(['option', 'confirmed', 'cancelled']),
  performances: z.array(performanceSchema).max(50),
  transport: z.array(vehicleRentalSchema).max(20).optional(),
  costs: z.array(costSchema).max(100),
});
const actualEntrySchema = z.strictObject({
  id,
  date: z.iso.date(),
  kind: z.enum(['income', 'expense']),
  bookingId: id.optional(),
  label,
  cents,
  journalRef: label.optional(),
});
export const productionPlanSchema = z.strictObject({
  name: label,
  tasks: z.array(z.strictObject({ id, area: z.enum(['artistic', 'construction']), label, done: z.boolean() })).max(150),
  costs: z.array(costSchema).max(100),
  venues: z.array(z.strictObject({ id, name: label, venueId: id.optional(), terms: termsSchema })).max(MAX_VENUE_TEMPLATES),
  bookings: z.array(bookingSchema).max(50),
  actuals: z.array(actualEntrySchema).max(500).optional(),
}).refine(plan => {
  const ids = [...plan.tasks, ...plan.costs, ...plan.venues, ...plan.bookings, ...(plan.actuals ?? []),
    ...plan.bookings.flatMap(b => [...b.costs, ...(b.transport ?? []), ...b.performances, ...b.performances.flatMap(p => p.tiers ?? [])])].map(record => record.id);
  return new Set(ids).size === ids.length;
}, 'Duplicate records').refine(plan => {
  const bookingIds = new Set(plan.bookings.map(b => b.id));
  return (plan.actuals ?? []).every(entry => !entry.bookingId || bookingIds.has(entry.bookingId));
}, 'Actual entry references unknown booking');

export type ProductionPlan = z.infer<typeof productionPlanSchema>;
export type Terms = z.infer<typeof termsSchema>;
export type Booking = z.infer<typeof bookingSchema>;
export type Performance = z.infer<typeof performanceSchema>;
export type TicketTier = z.infer<typeof ticketTierSchema>;
export type VehicleRental = z.infer<typeof vehicleRentalSchema>;
export type ActualEntry = z.infer<typeof actualEntrySchema>;
export type VenueTerms = ProductionPlan['venues'][number];
export type Cost = ProductionPlan['costs'][number];
export type ForecastScenario = 'expected' | 'conservative' | 'capacity';

export function vehicleRentalCost(item: Pick<VehicleRental, 'count' | 'days' | 'dailyRateCents' | 'fuelAndExtraCents'>): number {
  return item.count * item.days * item.dailyRateCents + (item.fuelAndExtraCents ?? 0);
}

export function bookingTransportSummary(booking: Pick<Booking, 'status' | 'transport'>) {
  const items = booking.transport ?? [];
  const active = booking.status === 'cancelled' ? items.filter(item => item.incurred) : items;
  return {
    items,
    vehicleCount: active.reduce((sum, item) => sum + item.count, 0),
    vehicleDays: active.reduce((sum, item) => sum + item.count * item.days, 0),
    totalCents: active.reduce((sum, item) => sum + vehicleRentalCost(item), 0),
  };
}

export function performancePaidCount(performance: { paid: number; tiers?: readonly { paid: number }[] }): number {
  return performance.tiers?.length
    ? performance.tiers.reduce((sum, tier) => sum + tier.paid, 0)
    : performance.paid;
}

export function blankTerms(): Terms {
  return { ticketOwner: 'group', rentCents: 0, rentBasis: 'booking', shareBps: 0,
    guaranteeCents: 0, hostFeeCents: 0, hourlyCents: 0, hours: 0 };
}

export function emptyProductionPlan(name: string): ProductionPlan {
  return { name, tasks: [], costs: [], venues: [], bookings: [], actuals: [] };
}

const sumCosts = (costs: readonly Cost[]) => costs.reduce((total, cost) => total + cost.cents, 0);

// Basis point rounding is done with integer arithmetic, even above Number's safe product range.
const share = (gross: number, bps: number): number =>
  Number((BigInt(gross) * BigInt(bps) + 5000n) / 10000n);

function performanceSales(performance: Performance, scenario: ForecastScenario) {
  const tiers = performance.tiers;
  if (!tiers?.length) {
    const paid = scenario === 'capacity' ? Math.max(0, performance.capacity - performance.free) :
      scenario === 'conservative' ? Math.floor(performance.paid * 0.75) : performance.paid;
    return { paid, gross: paid * performance.priceCents };
  }
  if (scenario === 'expected') {
    let paid = 0;
    let gross = 0;
    for (const tier of tiers) {
      paid += tier.paid;
      gross += tier.paid * tier.priceCents;
    }
    return { paid, gross };
  }
  if (scenario === 'conservative') {
    let paid = 0;
    let gross = 0;
    for (const tier of tiers) {
      const scaled = Math.floor(tier.paid * 0.75);
      paid += scaled;
      gross += scaled * tier.priceCents;
    }
    return { paid, gross };
  }
  const sellable = Math.max(0, performance.capacity - performance.free);
  const expectedPaid = tiers.reduce((sum, tier) => sum + tier.paid, 0);
  if (expectedPaid === 0) {
    return { paid: sellable, gross: sellable * tiers[0]!.priceCents };
  }
  const denom = BigInt(expectedPaid);
  const allocations = tiers.map((tier, index) => {
    const num = BigInt(tier.paid) * BigInt(sellable);
    return { index, priceCents: tier.priceCents, count: Number(num / denom), rem: num % denom };
  });
  let remaining = sellable - allocations.reduce((sum, item) => sum + item.count, 0);
  const byRemainder = [...allocations].sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.index - b.index));
  for (let i = 0; i < remaining; i++) byRemainder[i]!.count += 1;
  const gross = allocations.reduce((sum, item) => sum + item.count * item.priceCents, 0);
  return { paid: sellable, gross };
}

export function forecastBooking(booking: Booking, scenario: ForecastScenario = 'expected') {
  const { terms, performances, costs } = booking;
  const transport = bookingTransportSummary(booking).totalCents;
  if (booking.status === 'cancelled') {
    const directCosts = sumCosts(costs.filter(cost => cost.incurred)) + transport;
    return { gross: 0, income: 0, rent: 0, share: 0, hourly: 0, transport, directCosts, contribution: -directCosts };
  }
  let gross = 0;
  let tickets = 0;
  for (const performance of performances) {
    const sales = performanceSales(performance, scenario);
    gross += sales.gross;
    tickets += sales.paid;
  }
  const rentCount = terms.rentBasis === 'day' ? (terms.rentalDays ?? new Set(performances.map(p => p.date)).size) :
    terms.rentBasis === 'performance' ? performances.length : 1;
  const rent = rentCount * terms.rentCents;
  const hourly = Math.round(terms.hours * terms.hourlyCents);
  const split = share(gross, terms.shareBps);
  const income = terms.hostFeeCents + (terms.ticketOwner === 'group' ? gross : Math.max(split, terms.guaranteeCents));
  const venueShare = terms.ticketOwner === 'group' ? split : 0;
  const directCosts = sumCosts(costs) + transport + rent + hourly + venueShare + tickets * (terms.perTicketCents ?? 0);
  return { gross, income, rent, share: venueShare, hourly, transport, directCosts, contribution: income - directCosts };
}

export function summarizeTourLogistics(plan: ProductionPlan, includeOptions: boolean) {
  const activeBookings = plan.bookings.filter(b => b.status === 'confirmed' || (includeOptions && b.status === 'option'));
  const includedWithCancelled = plan.bookings.filter(b => b.status !== 'option' || includeOptions);
  let totalVehicles = 0;
  let totalVehicleDays = 0;
  let totalTransportCents = 0;
  let maxVehiclesPerBooking = 0;
  let totalVenueFixedCents = 0;
  let performanceCount = 0;
  for (const booking of activeBookings) {
    const summary = bookingTransportSummary(booking);
    totalVehicles += summary.vehicleCount;
    totalVehicleDays += summary.vehicleDays;
    maxVehiclesPerBooking = Math.max(maxVehiclesPerBooking, summary.vehicleCount);
    performanceCount += booking.performances.length;
    const f = forecastBooking(booking, 'expected');
    totalVenueFixedCents += f.rent + f.hourly;
  }
  for (const booking of includedWithCancelled) {
    totalTransportCents += bookingTransportSummary(booking).totalCents;
  }
  return {
    confirmedCount: plan.bookings.filter(b => b.status === 'confirmed').length,
    optionCount: plan.bookings.filter(b => b.status === 'option').length,
    cancelledCount: plan.bookings.filter(b => b.status === 'cancelled').length,
    activeBookingCount: activeBookings.length,
    performanceCount,
    totalVehicles,
    totalVehicleDays,
    maxVehiclesPerBooking,
    totalTransportCents,
    totalVenueFixedCents,
  };
}

export function forecastProduction(plan: ProductionPlan, includeOptions: boolean,
  scenario: ForecastScenario = 'expected') {
  const included = plan.bookings.filter(b => b.status !== 'option' || includeOptions);
  const contribution = included.reduce((total, b) => total + forecastBooking(b, scenario).contribution, 0);
  const sharedCosts = sumCosts(plan.costs);
  return { contribution, sharedCosts, result: contribution - sharedCosts };
}

export function reconcileProduction(plan: ProductionPlan, includeOptions: boolean,
  scenario: ForecastScenario = 'expected') {
  const forecast = forecastProduction(plan, includeOptions, scenario);
  const actuals = plan.actuals ?? [];
  const bookings = new Map<string, {
    actualIncome: number;
    actualCosts: number;
    actualContribution: number;
    actualCount: number;
    forecastContribution: number;
    variance: number;
  }>();
  for (const booking of plan.bookings) {
    const entries = actuals.filter(entry => entry.bookingId === booking.id);
    const actualIncome = entries.filter(entry => entry.kind === 'income').reduce((sum, entry) => sum + entry.cents, 0);
    const actualCosts = entries.filter(entry => entry.kind === 'expense').reduce((sum, entry) => sum + entry.cents, 0);
    const actualContribution = actualIncome - actualCosts;
    const forecastContribution = forecastBooking(booking, scenario).contribution;
    bookings.set(booking.id, {
      actualIncome,
      actualCosts,
      actualContribution,
      actualCount: entries.length,
      forecastContribution,
      variance: actualContribution - forecastContribution,
    });
  }
  const sharedEntries = actuals.filter(entry => !entry.bookingId);
  const sharedIncome = sharedEntries.filter(entry => entry.kind === 'income').reduce((sum, entry) => sum + entry.cents, 0);
  const sharedCosts = sharedEntries.filter(entry => entry.kind === 'expense').reduce((sum, entry) => sum + entry.cents, 0);
  const totalIncome = actuals.filter(entry => entry.kind === 'income').reduce((sum, entry) => sum + entry.cents, 0);
  const totalCosts = actuals.filter(entry => entry.kind === 'expense').reduce((sum, entry) => sum + entry.cents, 0);
  const actualResult = totalIncome - totalCosts;
  return {
    hasActuals: actuals.length > 0,
    forecast,
    bookings,
    shared: { income: sharedIncome, costs: sharedCosts, net: sharedIncome - sharedCosts, count: sharedEntries.length },
    actual: { income: totalIncome, costs: totalCosts, result: actualResult },
    variance: { result: actualResult - forecast.result, sharedCosts: forecast.sharedCosts - sharedCosts },
  };
}
