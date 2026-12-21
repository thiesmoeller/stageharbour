import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateGastspiel, evaluateGastspielPoint } from '../src/shared/gastspielPlanning.js';

test('text rights (Tantiemen) apply 10% of gross with 75 EUR minimum per performance', () => {
  const base = {
    performancesCount: 2,
    rentalDays: 2,
    maxSeats: 100,
    complimentarySeatsPerShow: 0,
    expectedPaidPerShow: 40,
    ticketPriceCents: 1500, // 15 EUR
    terms: {
      ticketOwner: 'group' as const,
      rentCents: 20000, // 200 EUR per show
      rentBasis: 'performance' as const,
      shareBps: 0,
      guaranteeCents: 0,
      hostFeeCents: 0,
      perTicketCents: 0,
      hourlyCents: 0,
      hours: 0,
    },
    royalty: {
      rightsHolder: 'Theaterverlag',
      royaltyBps: 1000, // 10%
      minPerPerformanceCents: 7500, // min 75 EUR/show
      basis: 'gross' as const,
    },
    transportCents: 10000,
    extraCostsCents: 5000,
  };

  // At 40 tickets * 15 EUR = 600 EUR gross/show -> 10% is 60 EUR < 75 EUR min -> 75 EUR/show = 150 EUR total
  const low = evaluateGastspielPoint(base, 40, '40');
  assert.equal(low.grossCents, 120000);
  assert.equal(low.royaltyCents, 15000);
  assert.equal(low.venueRentCents, 40000);
  assert.equal(low.directCostsCents, 40000 + 15000 + 10000 + 5000);
  assert.equal(low.netCents, 120000 - 70000);

  // At 80 tickets * 15 EUR = 1200 EUR gross/show -> 10% is 120 EUR > 75 EUR min -> 240 EUR total
  const high = evaluateGastspielPoint(base, 80, '80');
  assert.equal(high.grossCents, 240000);
  assert.equal(high.royaltyCents, 24000);
});

test('evaluateGastspiel computes exact break-even seats, occupancy %, scenarios, and verdict', () => {
  const result = evaluateGastspiel({
    performancesCount: 1,
    rentalDays: 1,
    maxSeats: 120,
    complimentarySeatsPerShow: 10, // 110 sellable
    expectedPaidPerShow: 70,
    ticketPriceCents: 1500,
    terms: {
      ticketOwner: 'group',
      rentCents: 30000, // 300 EUR
      rentBasis: 'booking',
      shareBps: 2000, // 20% venue share
      guaranteeCents: 0,
      hostFeeCents: 0,
      perTicketCents: 0,
      hourlyCents: 0,
      hours: 0,
    },
    royalty: {
      rightsHolder: 'Verlag',
      royaltyBps: 1000,
      minPerPerformanceCents: 7500,
      basis: 'gross',
    },
    transportCents: 5000,
    extraCostsCents: 0,
  });

  assert.equal(result.sellablePerShow, 110);
  assert.equal(result.reachable, true);
  assert.ok(result.breakEvenPaidPerShow !== null);
  // Verify break-even is exact: paid = BE is >= 0, paid = BE - 1 is < 0
  const atBe = evaluateGastspielPoint({
    performancesCount: 1, rentalDays: 1, maxSeats: 120, complimentarySeatsPerShow: 10,
    expectedPaidPerShow: 70, ticketPriceCents: 1500,
    terms: { ticketOwner: 'group', rentCents: 30000, rentBasis: 'booking', shareBps: 2000, guaranteeCents: 0, hostFeeCents: 0, perTicketCents: 0, hourlyCents: 0, hours: 0 },
    royalty: { rightsHolder: 'Verlag', royaltyBps: 1000, minPerPerformanceCents: 7500, basis: 'gross' },
    transportCents: 5000, extraCostsCents: 0,
  }, result.breakEvenPaidPerShow, 'at-be');
  assert.ok(atBe.netCents >= 0);

  const belowBe = evaluateGastspielPoint({
    performancesCount: 1, rentalDays: 1, maxSeats: 120, complimentarySeatsPerShow: 10,
    expectedPaidPerShow: 70, ticketPriceCents: 1500,
    terms: { ticketOwner: 'group', rentCents: 30000, rentBasis: 'booking', shareBps: 2000, guaranteeCents: 0, hostFeeCents: 0, perTicketCents: 0, hourlyCents: 0, hours: 0 },
    royalty: { rightsHolder: 'Verlag', royaltyBps: 1000, minPerPerformanceCents: 7500, basis: 'gross' },
    transportCents: 5000, extraCostsCents: 0,
  }, result.breakEvenPaidPerShow - 1, 'below-be');
  assert.ok(belowBe.netCents < 0);

  assert.equal(result.verdict, 'profitable');
  assert.equal(result.occupancy50.paidPerShow, 55);
  assert.equal(result.occupancy100.paidPerShow, 110);
});

test('host ticket owner respects minimum guarantee and host fee', () => {
  const res = evaluateGastspiel({
    performancesCount: 1,
    rentalDays: 1,
    maxSeats: 80,
    complimentarySeatsPerShow: 0,
    expectedPaidPerShow: 20,
    ticketPriceCents: 1500, // 300 EUR gross
    terms: {
      ticketOwner: 'host',
      rentCents: 0,
      rentBasis: 'booking',
      shareBps: 7000, // 70% = 210 EUR
      guaranteeCents: 50000, // 500 EUR min guarantee wins!
      hostFeeCents: 10000, // +100 EUR Festgage
      perTicketCents: 0,
      hourlyCents: 0,
      hours: 0,
    },
    royalty: {
      rightsHolder: '',
      royaltyBps: 1000,
      minPerPerformanceCents: 7500,
      basis: 'gross',
    },
    transportCents: 5000,
    extraCostsCents: 0,
  });

  assert.equal(res.expected.incomeCents, 60000);
  assert.equal(res.expected.royaltyCents, 7500);
  assert.equal(res.expected.netCents, 60000 - 7500 - 5000);
  assert.equal(res.breakEvenPaidPerShow, 0);
});
