import { z } from 'zod';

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
const performanceSchema = z.strictObject({
  id, date: z.iso.date(), capacity: z.int().min(0).max(20_000),
  paid: z.int().min(0), free: z.int().min(0), priceCents: cents,
}).refine(p => p.paid + p.free <= p.capacity, 'Paid and complimentary seats exceed capacity');
const bookingSchema = z.strictObject({
  id, label, venueName: label.optional(), venueId: id.optional(), layoutId: id.optional(), terms: termsSchema,
  status: z.enum(['option', 'confirmed', 'cancelled']),
  performances: z.array(performanceSchema).max(50), costs: z.array(costSchema).max(100),
});
export const productionPlanSchema = z.strictObject({
  name: label,
  tasks: z.array(z.strictObject({ id, area: z.enum(['artistic', 'construction']), label, done: z.boolean() })).max(150),
  costs: z.array(costSchema).max(100),
  venues: z.array(z.strictObject({ id, name: label, venueId: id.optional(), terms: termsSchema })).max(50),
  bookings: z.array(bookingSchema).max(50),
}).refine(plan => {
  const ids = [...plan.tasks, ...plan.costs, ...plan.venues, ...plan.bookings,
    ...plan.bookings.flatMap(b => [...b.costs, ...b.performances])].map(record => record.id);
  return new Set(ids).size === ids.length;
}, 'Duplicate records');

export type ProductionPlan = z.infer<typeof productionPlanSchema>;
export type Terms = z.infer<typeof termsSchema>;
export type Booking = z.infer<typeof bookingSchema>;
export type Performance = z.infer<typeof performanceSchema>;
export type VenueTerms = ProductionPlan['venues'][number];
export type Cost = ProductionPlan['costs'][number];

export function blankTerms(): Terms {
  return { ticketOwner: 'group', rentCents: 0, rentBasis: 'booking', shareBps: 0,
    guaranteeCents: 0, hostFeeCents: 0, hourlyCents: 0, hours: 0 };
}

export function emptyProductionPlan(name: string): ProductionPlan {
  return { name, tasks: [], costs: [], venues: [], bookings: [] };
}

const sumCosts = (costs: readonly Cost[]) => costs.reduce((total, cost) => total + cost.cents, 0);

// Basis point rounding is done with integer arithmetic, even above Number's safe product range.
const share = (gross: number, bps: number): number =>
  Number((BigInt(gross) * BigInt(bps) + 5000n) / 10000n);

export function forecastBooking(booking: Booking, scenario: 'expected' | 'conservative' | 'capacity' = 'expected') {
  const { terms, performances, costs } = booking;
  if (booking.status === 'cancelled') {
    const directCosts = sumCosts(costs.filter(cost => cost.incurred));
    return { gross: 0, income: 0, rent: 0, share: 0, hourly: 0, directCosts, contribution: -directCosts };
  }
  let gross = 0;
  let tickets = 0;
  for (const performance of performances) {
    const paid = scenario === 'capacity' ? Math.max(0, performance.capacity - performance.free) :
      scenario === 'conservative' ? Math.floor(performance.paid * 0.75) : performance.paid;
    gross += paid * performance.priceCents;
    tickets += paid;
  }
  const rentCount = terms.rentBasis === 'day' ? (terms.rentalDays ?? new Set(performances.map(p => p.date)).size) :
    terms.rentBasis === 'performance' ? performances.length : 1;
  const rent = rentCount * terms.rentCents;
  const hourly = Math.round(terms.hours * terms.hourlyCents);
  const split = share(gross, terms.shareBps);
  const income = terms.hostFeeCents + (terms.ticketOwner === 'group' ? gross : Math.max(split, terms.guaranteeCents));
  const venueShare = terms.ticketOwner === 'group' ? split : 0;
  const directCosts = sumCosts(costs) + rent + hourly + venueShare + tickets * (terms.perTicketCents ?? 0);
  return { gross, income, rent, share: venueShare, hourly, directCosts, contribution: income - directCosts };
}

export function forecastProduction(plan: ProductionPlan, includeOptions: boolean,
  scenario: Parameters<typeof forecastBooking>[1] = 'expected') {
  const included = plan.bookings.filter(b => b.status !== 'option' || includeOptions);
  const contribution = included.reduce((total, b) => total + forecastBooking(b, scenario).contribution, 0);
  const sharedCosts = sumCosts(plan.costs);
  return { contribution, sharedCosts, result: contribution - sharedCosts };
}
