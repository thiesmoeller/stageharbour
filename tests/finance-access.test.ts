import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowFinance, type FinanceSession } from '../src/server/finance/access.js';

const start = Date.UTC(2027, 1, 1);
const minute = 60_000;
const session: FinanceSession = {
  actorId: 'member', workspaceId: 'hts', issuedAt: start, lastActive: start, verifiedAt: start,
  method: 'passkey-uv', authenticatorCount: 2, roles: ['member'], active: true,
};

test('finance accepts only current verified sessions in the requested workspace', () => {
  const request = { workspaceId: 'hts', action: 'overview' } as const;
  assert.equal(allowFinance(session, request, start), true);
  for (const change of [{ active: false }, { method: 'password' }, { workspaceId: 'other' },
    { lastActive: NaN }, { issuedAt: start + 1 }, { roles: [] }]) {
    assert.equal(allowFinance({ ...session, ...change }, request, start), false);
  }
  assert.equal(allowFinance(session, request, start + 15 * minute), false);
  const end = start + 480 * minute;
  assert.equal(allowFinance({ ...session, lastActive: end, verifiedAt: end }, request, end), false);
});

test('finance separates personal read access, independent approvals and recent authentication', () => {
  const treasurer = { ...session, roles: ['member', 'treasurer'] } as const;
  const auditor = { ...session, roles: ['member', 'auditor'] } as const;
  const receipt = { workspaceId: 'hts', action: 'receipt', ownerId: 'other' } as const;
  assert.equal(allowFinance(session, receipt, start), false);
  assert.equal(allowFinance(session, { ...receipt, ownerId: session.actorId }, start), true);
  assert.equal(allowFinance(auditor, receipt, start), true);
  const approval = { workspaceId: 'hts', action: 'approve', submitterId: 'a', beneficiaryId: 'b' } as const;
  assert.equal(allowFinance(auditor, approval, start), false);
  assert.equal(allowFinance(treasurer, approval, start), true);
  assert.equal(allowFinance(treasurer, { ...approval, beneficiaryId: session.actorId }, start), false);
  assert.equal(allowFinance(treasurer, { ...approval, submitterId: session.actorId }, start), false);
  assert.equal(allowFinance(treasurer, approval, start + 5 * minute), false);
  assert.equal(allowFinance(auditor, { workspaceId: 'hts', action: 'export' }, start + 5 * minute), false);
  assert.equal(allowFinance(auditor, { workspaceId: 'hts', action: 'settle' }, start), false);
});

test('privileged access requires two enrolled authenticators', () => {
  const request = { workspaceId: 'hts', action: 'export' } as const;
  const single = { ...session, roles: ['member', 'treasurer'], authenticatorCount: 1 } as const;
  assert.equal(allowFinance(single, request, start), false);
  assert.equal(allowFinance({ ...single, authenticatorCount: 2 }, request, start), true);
});
