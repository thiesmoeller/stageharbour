import test from 'node:test';
import assert from 'node:assert/strict';
import { balances, initialRegister, parseEuro, processClaim } from '../src/client/treasury/demoModel.js';

test('private purchase is counted once, with cash moving only on reimbursement', () => {
  const book = initialRegister();
  const id = book.claims[0]!.id;
  assert.throws(() => processClaim(book, id, 'ben', 'approve'));
  assert.throws(() => processClaim(book, id, 'ada', 'reimburse'));
  const approved = processClaim(book, id, 'ada', 'approve');
  assert.equal(balances(approved).cash, 24750);
  assert.equal(balances(approved).payable, 8432);
  assert.throws(() => processClaim(approved, id, 'ada', 'approve'));
  const settled = processClaim(approved, id, 'ada', 'reimburse');
  assert.equal(balances(settled).cash, 16318);
  assert.equal(balances(settled).payable, 0);
  assert.equal(balances(settled).expenses, 8432);
  assert.throws(() => processClaim(settled, id, 'ada', 'reimburse'));
});

test('demo accepts exact comma and dot amounts and rejects ambiguous amounts', () => {
  assert.equal(parseEuro('15,01'), 1501);
  assert.equal(parseEuro('12.5'), 1250);
  for (const value of ['1.234', '-5', '12e2', '15,', '1.000,00']) assert.equal(parseEuro(value), 0);
});
