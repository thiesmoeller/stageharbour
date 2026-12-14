import test from 'node:test';
import assert from 'node:assert/strict';
import { blankTerms, emptyProductionPlan, forecastBooking, forecastProduction, type Booking } from '../src/shared/productionPlanning.js';

const b: Booking = { id: 'booking', label: 'Weekend', status: 'confirmed', costs: [],
  terms: { ...blankTerms(), rentBasis: 'day', rentCents: 25000, shareBps: 2000, hourlyCents: 4000, hours: 2.5 },
  performances: ['2027-02-20', '2027-02-20'].map((date, i) => ({
    id: String(i), date, capacity: 100, paid: 60, free: 5, priceCents: 1500,
  })) };

test('same-day shows share daily rent, with technician hours and ticket commission charged once', () => {
  assert.deepEqual(forecastBooking(b), { gross: 180000, income: 180000, rent: 25000, hourly: 10000,
    share: 36000, directCosts: 71000, contribution: 109000 });
});

test('host retains ticket proceeds and pays the larger of guarantee or group share plus fixed fee', () => {
  const booking: Booking = { ...b, terms: { ...blankTerms(), ticketOwner: 'host', shareBps: 2000,
    guaranteeCents: 50000, hostFeeCents: 10000 } };
  assert.equal(forecastBooking(booking).income, 60000);
  assert.equal(forecastBooking(booking, 'capacity').income, 67000);
});

test('February and June roll up once, and cancelled costs only count if incurred', () => {
  const plan = emptyProductionPlan('Example');
  plan.costs = [{ id: 'set', label: 'Set', cents: 80000 }];
  plan.bookings = [b, { ...b, status: 'option', performances: b.performances.map(p => ({ ...p, date: '2027-06-05' })) },
    { ...b, status: 'cancelled', costs: [{ id: 'van', label: 'Van', cents: 8000, incurred: true },
      { id: 'travel', label: 'Travel', cents: 20000 }] }];
  assert.equal(forecastProduction(plan, false).result, 21000);
  assert.equal(forecastProduction(plan, true).result, 130000);
});

test('a rental that includes setup days can override show dates and charge for paid tickets', () => {
  const withExtras = { ...b, terms: { ...b.terms, rentalDays: 2, perTicketCents: 50 } };
  assert.equal(forecastBooking(withExtras).rent, 50000);
  assert.equal(forecastBooking(withExtras).contribution, 78000);
});
