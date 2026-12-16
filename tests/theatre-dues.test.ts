import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duesForYear, type Member, type Payment } from '../src/shared/theatreDues.js';

const member: Member = { id: 'm1', name: 'Member 1', from: '2027-01', monthlyCents: 1500 };
const payment: Payment = { id: 'p1', memberId: 'm1', month: '2027-01', cents: 1000 };

test('five active members accrue €900 of annual dues', () => {
  const members = Array.from({ length: 5 }, (_, index) => ({
    ...member,
    id: 'm' + (index + 1),
  }));
  const dues = duesForYear(2027, members, []);

  assert.equal(dues.length, 60);
  assert.equal(dues.reduce((total, row) => total + row.due, 0), 90_000);
  assert.ok(dues.every((row) => row.paid === 0));
});

test('allocates chronological payments from their starting month through later active months', () => {
  const members = [{ ...member, from: '2027-02', through: '2027-05' }];
  const payments = [
    { ...payment, id: 'p2', month: '2027-04', cents: 1300 },
    { ...payment, month: '2027-03', cents: 2000 },
  ];

  assert.deepEqual(duesForYear(2027, members, payments), [
    { memberId: 'm1', month: '2027-02', due: 1500, paid: 0 },
    { memberId: 'm1', month: '2027-03', due: 1500, paid: 1500 },
    { memberId: 'm1', month: '2027-04', due: 1500, paid: 1500 },
    { memberId: 'm1', month: '2027-05', due: 1500, paid: 300 },
  ]);
  assert.deepEqual(payments.map(({ id }) => id), ['p2', 'p1']);
});

test('includes only the intersection of membership and the requested year', () => {
  const members = [
    { ...member, from: '2026-10', through: '2027-01' },
    { ...member, id: 'm2', from: '2027-12', through: '2028-04' },
    { ...member, id: 'm3', from: '2028-01' },
  ];

  assert.deepEqual(duesForYear(2027, members, [payment]), [
    { memberId: 'm1', month: '2027-01', due: 1500, paid: 1000 },
    { memberId: 'm2', month: '2027-12', due: 1500, paid: 0 },
  ]);
});

test('rejects invalid and duplicate records', () => {
  assert.throws(() => duesForYear(0, [], []), /year/);
  for (const invalid of [
    { ...member, from: '2027-13' },
    { ...member, through: '2026-12' },
    { ...member, monthlyCents: 15.5 },
  ]) {
    assert.throws(() => duesForYear(2027, [invalid], []), /Invalid member/);
  }
  assert.throws(() => duesForYear(2027, [member, member], []), /Duplicate member/);
  for (const invalid of [
    { ...payment, month: '2028-01' },
    { ...payment, month: '2027-1' },
    { ...payment, cents: 0 },
    { ...payment, cents: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    assert.throws(() => duesForYear(2027, [member], [invalid]), /Invalid payment/);
  }
  assert.throws(() => duesForYear(2027, [member], [payment, payment]), /Duplicate payment/);
});

test('rejects payments outside active membership and excess payments', () => {
  const members = [{ ...member, from: '2027-02', through: '2027-11' }];
  for (const invalid of [payment, { ...payment, month: '2027-12' }, { ...payment, memberId: 'missing' }]) {
    assert.throws(() => duesForYear(2027, members, [invalid]), /active member/);
  }
  assert.throws(() => duesForYear(2027, [member], [
    { ...payment, month: '2027-12', cents: 1501 },
  ]), /exceeds remaining dues/);
  assert.throws(() => duesForYear(2027, members, [
    { ...payment, month: '2027-11', cents: 1501 },
  ]), /exceeds remaining dues/);
});
