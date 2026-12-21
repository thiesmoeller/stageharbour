import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultDirectionForKind,
  monthlyEquivalentCents,
  requiresApproval,
  summarizeFinance,
} from '../src/shared/groupFinance.js';
import {
  computeFinanceAuditHash,
  sniffReceiptMediaType,
} from '../src/server/finance/groupService.js';

test('pragmatic 4-eyes approval rule enforces threshold and non-treasurer submissions', () => {
  // Non-treasurer always needs approval
  assert.equal(requiresApproval('member', 'reimbursement', 500, 5000), true);
  // Treasurer posts dues & recurring costs directly regardless of amount
  assert.equal(requiresApproval('treasurer', 'dues', 2000, 5000), false);
  assert.equal(requiresApproval('treasurer', 'recurring_cost', 8000, 5000), false);
  assert.equal(requiresApproval('treasurer', 'production_expense', 12000, 5000), false);
  // Treasurer reimbursement at or below threshold posts directly; above threshold needs 2nd approver
  assert.equal(requiresApproval('treasurer', 'reimbursement', 5000, 5000), false);
  assert.equal(requiresApproval('treasurer', 'reimbursement', 5001, 5000), true);
});

test('summarizeFinance separates continuous workspace balances from per-production balances', () => {
  const summary = summarizeFinance(
    [
      { status: 'posted', direction: 'in', amountCents: 10000, productionId: null },
      { status: 'posted', direction: 'out', amountCents: 8000, productionId: null },
      { status: 'posted', direction: 'in', amountCents: 20000, productionId: '11111111-1111-4111-8111-111111111111' },
      { status: 'posted', direction: 'out', amountCents: 5000, productionId: '11111111-1111-4111-8111-111111111111' },
      { status: 'pending_approval', direction: 'out', amountCents: 3000, productionId: null },
      { status: 'rejected', direction: 'out', amountCents: 9999, productionId: null },
    ],
    [
      { active: true, monthlyCents: 2000 },
      { active: true, monthlyCents: 2000 },
      { active: true, monthlyCents: 0 }, // exempt member
      { active: false, monthlyCents: 2000 },
    ],
    [
      { active: true, amountCents: 8000, interval: 'monthly' },
      { active: true, amountCents: 12000, interval: 'yearly' },
    ],
  );

  assert.equal(summary.continuousInCents, 10000);
  assert.equal(summary.continuousOutCents, 8000);
  assert.equal(summary.continuousNetCents, 2000);
  assert.equal(summary.productionInCents, 20000);
  assert.equal(summary.productionOutCents, 5000);
  assert.equal(summary.productionNetCents, 15000);
  assert.equal(summary.netBalanceCents, 17000);
  assert.equal(summary.pendingApprovalCount, 1);
  assert.equal(summary.monthlyExpectedDuesCents, 4000);
  assert.equal(summary.monthlyRecurringCostsCents, 9000);
  assert.equal(summary.monthlyExpectedNetCents, -5000);
});

test('defaultDirectionForKind and monthlyEquivalentCents handle all kinds and intervals', () => {
  assert.equal(defaultDirectionForKind('dues'), 'in');
  assert.equal(defaultDirectionForKind('production_income'), 'in');
  assert.equal(defaultDirectionForKind('recurring_cost'), 'out');
  assert.equal(defaultDirectionForKind('reimbursement'), 'out');
  assert.equal(defaultDirectionForKind('production_expense'), 'out');
  assert.equal(defaultDirectionForKind('settlement'), 'out');
  assert.equal(defaultDirectionForKind('settlement', 'in'), 'in');

  assert.equal(monthlyEquivalentCents(8000, 'monthly'), 8000);
  assert.equal(monthlyEquivalentCents(9000, 'quarterly'), 3000);
  assert.equal(monthlyEquivalentCents(12000, 'yearly'), 1000);
});

test('sniffReceiptMediaType validates PDF, PNG, JPEG magic bytes and rejects other payloads', () => {
  assert.equal(sniffReceiptMediaType(Buffer.from('%PDF-1.7\n')), 'application/pdf');
  assert.equal(sniffReceiptMediaType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])), 'image/png');
  assert.equal(sniffReceiptMediaType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(sniffReceiptMediaType(Buffer.from('<html>not a receipt</html>')), null);
  assert.equal(sniffReceiptMediaType(Buffer.alloc(0)), null);
});

test('computeFinanceAuditHash is deterministic and sensitive to payload changes', () => {
  const base = {
    prevHash: 'GENESIS',
    workspaceId: '11111111-1111-4111-8111-111111111111',
    actorUserId: 'user-1',
    authChannel: 'mcp_pat' as const,
    tokenId: '22222222-2222-4222-8222-222222222222',
    action: 'entry.posted',
    entityType: 'entry',
    entityId: '33333333-3333-4333-8333-333333333333',
    summary: 'dues +20.00 EUR',
    details: { b: 2, a: 1 },
    createdAtIso: '2026-12-21T21:00:00.000Z',
  };
  const h1 = computeFinanceAuditHash(base);
  const h2 = computeFinanceAuditHash({ ...base, details: { a: 1, b: 2 } });
  const h3 = computeFinanceAuditHash({ ...base, details: { a: 1, b: 3 } });
  assert.equal(h1.length, 64);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});
