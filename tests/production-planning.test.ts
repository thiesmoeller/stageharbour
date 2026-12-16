import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blankTerms, bookingTransportSummary, emptyProductionPlan, forecastBooking, forecastProduction,
  performancePaidCount, productionPlanSchema, reconcileProduction, summarizeTourLogistics,
  vehicleRentalCost, type Booking,
} from '../src/shared/productionPlanning.js';

const uuid = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const b: Booking = { id: uuid(1), label: 'Weekend', status: 'confirmed', costs: [],
  terms: { ...blankTerms(), rentBasis: 'day', rentCents: 25000, shareBps: 2000, hourlyCents: 4000, hours: 2.5 },
  performances: ['2027-02-20', '2027-02-20'].map((date, i) => ({
    id: uuid(10 + i), date, capacity: 100, paid: 60, free: 5, priceCents: 1500,
  })) };

test('same-day shows share daily rent, with technician hours and ticket commission charged once', () => {
  assert.deepEqual(forecastBooking(b), { gross: 180000, income: 180000, rent: 25000, hourly: 10000,
    share: 36000, transport: 0, directCosts: 71000, contribution: 109000 });
});

test('host retains ticket proceeds and pays the larger of guarantee or group share plus fixed fee', () => {
  const booking: Booking = { ...b, terms: { ...blankTerms(), ticketOwner: 'host', shareBps: 2000,
    guaranteeCents: 50000, hostFeeCents: 10000 } };
  assert.equal(forecastBooking(booking).income, 60000);
  assert.equal(forecastBooking(booking, 'capacity').income, 67000);
});

test('February and June roll up once, and cancelled costs only count if incurred', () => {
  const plan = emptyProductionPlan('Example');
  plan.costs = [{ id: uuid(20), label: 'Set', cents: 80000 }];
  plan.bookings = [b, { ...b, id: uuid(2), status: 'option', performances: b.performances.map((p, i) => ({ ...p, id: uuid(30 + i), date: '2027-06-05' })) },
    { ...b, id: uuid(3), status: 'cancelled', performances: [], costs: [{ id: uuid(40), label: 'Van', cents: 8000, incurred: true },
      { id: uuid(41), label: 'Travel', cents: 20000 }] }];
  assert.equal(forecastProduction(plan, false).result, 21000);
  assert.equal(forecastProduction(plan, true).result, 130000);
});

test('a rental that includes setup days can override show dates and charge for paid tickets', () => {
  const withExtras = { ...b, terms: { ...b.terms, rentalDays: 2, perTicketCents: 50 } };
  assert.equal(forecastBooking(withExtras).rent, 50000);
  assert.equal(forecastBooking(withExtras).contribution, 78000);
});

test('multi-tier ticket pricing computes expected, 75% conservative, and proportional capacity gross', () => {
  const tiered: Booking = {
    id: uuid(50), label: 'Tiered show', status: 'confirmed', costs: [],
    terms: { ...blankTerms(), perTicketCents: 100 },
    performances: [{
      id: uuid(51), date: '2027-03-14', capacity: 105, paid: 0, free: 5, priceCents: 0,
      tiers: [
        { id: uuid(52), label: 'Normalpreis', paid: 60, priceCents: 1600 },
        { id: uuid(53), label: 'Ermäßigt', paid: 20, priceCents: 1000 },
      ],
    }],
  };
  assert.equal(performancePaidCount(tiered.performances[0]!), 80);
  // Expected: 60*1600 + 20*1000 = 116000; perTicket: 80*100 = 8000 -> contribution 108000
  assert.equal(forecastBooking(tiered, 'expected').gross, 116000);
  assert.equal(forecastBooking(tiered, 'expected').contribution, 108000);
  // Conservative (75% per tier): 45*1600 + 15*1000 = 87000; perTicket: 6000 -> contribution 81000
  assert.equal(forecastBooking(tiered, 'conservative').gross, 87000);
  assert.equal(forecastBooking(tiered, 'conservative').contribution, 81000);
  // Capacity (100 sellable seats, 3:1 mix -> 75 Standard + 25 Reduced): 75*1600 + 25*1000 = 145000
  assert.equal(forecastBooking(tiered, 'capacity').gross, 145000);
  assert.equal(forecastBooking(tiered, 'capacity').contribution, 135000);
});

test('reconcileProduction compares booking and shared Theaterkasse actuals against forecast', () => {
  const plan = emptyProductionPlan('Reconciliation test');
  plan.costs = [{ id: uuid(60), label: 'Set & costumes', cents: 80000 }];
  plan.bookings = [b];
  plan.actuals = [
    { id: uuid(61), date: '2027-02-21', kind: 'income', bookingId: b.id, label: 'Abendkasse Saal A', cents: 195000, journalRef: 'J-2027-014' },
    { id: uuid(62), date: '2027-02-22', kind: 'expense', bookingId: b.id, label: 'Miete & Technik', cents: 75000, journalRef: 'J-2027-015' },
    { id: uuid(63), date: '2027-01-18', kind: 'expense', label: 'Holz & Stoff', cents: 84000, journalRef: 'J-2027-003' },
  ];
  assert.doesNotThrow(() => productionPlanSchema.parse(plan));
  const rec = reconcileProduction(plan, false, 'expected');
  assert.equal(rec.hasActuals, true);
  // Forecast: booking contribution 109000 - shared 80000 = 29000
  assert.equal(rec.forecast.result, 29000);
  // Actual: booking 195000 - 75000 = 120000; shared -84000; total = 36000
  assert.equal(rec.bookings.get(b.id)?.actualContribution, 120000);
  assert.equal(rec.bookings.get(b.id)?.variance, 11000);
  assert.equal(rec.shared.costs, 84000);
  assert.equal(rec.actual.result, 36000);
  assert.equal(rec.variance.result, 7000);
});

test('productionPlanSchema rejects capacity-exceeding tiers and unknown actual booking references', () => {
  const plan = emptyProductionPlan('Invalid');
  plan.bookings = [{
    ...b,
    performances: [{
      id: uuid(70), date: '2027-04-01', capacity: 50, paid: 0, free: 5, priceCents: 0,
      tiers: [
        { id: uuid(71), label: 'Standard', paid: 30, priceCents: 1500 },
        { id: uuid(72), label: 'Reduced', paid: 20, priceCents: 1000 },
      ],
    }],
  }];
  assert.equal(productionPlanSchema.safeParse(plan).success, false);

  const badActual = emptyProductionPlan('Bad actual');
  badActual.actuals = [{ id: uuid(73), date: '2027-04-01', kind: 'expense', bookingId: uuid(999), label: 'Orphan', cents: 1000 }];
  assert.equal(productionPlanSchema.safeParse(badActual).success, false);
});

test('transport rentals roll up vehicle counts, vehicle-days, peak trucks and costs across the tour', () => {
  const feb: Booking = {
    ...b,
    id: uuid(80),
    status: 'confirmed',
    transport: [
      { id: uuid(81), vehicle: '7,5t LKW', count: 2, days: 3, dailyRateCents: 18000, fuelAndExtraCents: 9000 },
    ],
  };
  const jun: Booking = {
    ...b,
    id: uuid(82),
    status: 'option',
    performances: [{ id: uuid(83), date: '2027-06-05', capacity: 100, paid: 70, free: 0, priceCents: 1500 }],
    transport: [
      { id: uuid(84), vehicle: 'Sprinter 3,5t', count: 1, days: 2, dailyRateCents: 7500, fuelAndExtraCents: 3000 },
    ],
  };
  const cancelled: Booking = {
    ...b,
    id: uuid(85),
    status: 'cancelled',
    performances: [],
    transport: [
      { id: uuid(86), vehicle: 'Stornierter LKW', count: 1, days: 1, dailyRateCents: 12000, incurred: true },
      { id: uuid(87), vehicle: 'Freier Sprinter', count: 1, days: 1, dailyRateCents: 8000 },
    ],
  };
  assert.equal(vehicleRentalCost(feb.transport![0]!), 117000);
  assert.equal(bookingTransportSummary(cancelled).totalCents, 12000);
  assert.equal(forecastBooking(feb).transport, 117000);

  const plan = emptyProductionPlan('Tour');
  plan.bookings = [feb, jun, cancelled];
  assert.doesNotThrow(() => productionPlanSchema.parse(plan));

  const confirmedOnly = summarizeTourLogistics(plan, false);
  assert.equal(confirmedOnly.activeBookingCount, 1);
  assert.equal(confirmedOnly.totalVehicles, 2);
  assert.equal(confirmedOnly.totalVehicleDays, 6);
  assert.equal(confirmedOnly.maxVehiclesPerBooking, 2);
  assert.equal(confirmedOnly.totalTransportCents, 129000);

  const withOptions = summarizeTourLogistics(plan, true);
  assert.equal(withOptions.activeBookingCount, 2);
  assert.equal(withOptions.totalVehicles, 3);
  assert.equal(withOptions.totalVehicleDays, 8);
  assert.equal(withOptions.maxVehiclesPerBooking, 2);
  assert.equal(withOptions.totalTransportCents, 147000);
});
