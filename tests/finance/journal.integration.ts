import { financeFixture, origin } from '../helpers/financePasskeys.js';
import { receiptFixture } from '../helpers/receipt.js';
import { createFinanceService } from '../../src/server/finance/service.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import pg from 'pg';
import type { FinanceSession } from '../../src/server/finance/access.js';
import { FinanceJournal, FinanceJournalError } from '../../src/server/finance/journal.js';

const id = (suffix: number) => `00000000-0000-0000-0000-${String(suffix).padStart(12, '0')}`;
const workspace = id(1);
const otherWorkspace = id(2);
const submitter = id(11);
const beneficiary = id(12);
const approver = id(13);
const outside = id(21);

const session = (actorId: string, roles: FinanceSession['roles'] = ['member', 'treasurer']): FinanceSession => {
  const now = Date.now();
  return { actorId, roles, workspaceId: workspace, active: true, method: 'passkey-uv',
    authenticatorCount: 2, issuedAt: now, verifiedAt: now, lastActive: now };
};
const reject = (code: FinanceJournalError['code']) => (error: unknown) =>
  error instanceof FinanceJournalError && error.code === code;

test('isolated finance journal with authenticated database logins', async t => {
  const host = process.env.FINANCE_TEST_SOCKET;
  assert.ok(host, 'Start this test with finance/test-journal-adapter.sh');
  const pool = (user: string) => {
    const result = new pg.Pool({ host, user, database: 'postgres' });
    t.after(() => result.end());
    return result;
  };
  const admin = pool('finance_admin');
  await admin.query(`
    CREATE ROLE finance_synthetic_submitter LOGIN;
    CREATE ROLE finance_synthetic_beneficiary LOGIN;
    CREATE ROLE finance_synthetic_approver LOGIN;
    CREATE ROLE finance_synthetic_outside LOGIN;
    GRANT hts_finance_submitter TO finance_synthetic_submitter, finance_synthetic_outside;
    GRANT hts_finance_reader, hts_finance_approver
      TO finance_synthetic_submitter, finance_synthetic_beneficiary, finance_synthetic_approver;
  `);
  await admin.query(`
    INSERT INTO finance.workspace_actor (workspace_id, database_role, actor_id, may_submit, may_approve)
    VALUES
      ($1, 'finance_synthetic_submitter'::regrole::oid, $2, true, true),
      ($1, 'finance_synthetic_beneficiary'::regrole::oid, $3, false, true),
      ($1, 'finance_synthetic_approver'::regrole::oid, $4, false, true),
      ($5, 'finance_synthetic_outside'::regrole::oid, $6, true, false)
  `, [workspace, submitter, beneficiary, approver, otherWorkspace, outside]);
  const actors = new Map([
    [submitter, pool('finance_synthetic_submitter')],
    [beneficiary, pool('finance_synthetic_beneficiary')],
    [approver, pool('finance_synthetic_approver')],
    [outside, pool('finance_synthetic_outside')],
  ]);
  const journal = new FinanceJournal({ connect: async ({ actorId }) => actors.get(actorId)!.connect() });
  const reimbursement = { kind: 'reimbursement', beneficiaryId: submitter, requestKey: id(31), cents: '9223372036854775807' } as const;
  const member = session(submitter, ['member']);
  await assert.rejects(journal.submit(member, { ...reimbursement, cents: '9223372036854775808' }), reject('invalid-posting'));
  await assert.rejects(journal.submit(member, { ...reimbursement, cents: '1\n' }), reject('invalid-posting'));
  await assert.rejects(journal.submit(member, { ...reimbursement, beneficiaryId: beneficiary }), reject('denied'));
  await assert.rejects(journal.submit(member, { ...reimbursement, kind: 'dues', beneficiaryId: beneficiary }), reject('denied'));
  const [entryId, retryId] = await Promise.all([journal.submit(member, reimbursement), journal.submit(member, reimbursement)]);
  assert.equal(entryId, retryId);
  await assert.rejects(journal.submit(member, { ...reimbursement, cents: '100' }), reject('conflict'));

  const wrongLogin = new FinanceJournal({ connect: () => actors.get(submitter)!.connect() });
  await assert.rejects(wrongLogin.submit(session(beneficiary), { ...reimbursement, beneficiaryId: beneficiary }), reject('denied'));
  await assert.rejects(wrongLogin.approve(session(approver), { entryId }), reject('denied'));
  await assert.rejects(journal.submit(session(outside), { ...reimbursement, beneficiaryId: outside }), reject('denied'));
  const dues = { kind: 'dues', requestKey: id(32), beneficiaryId: beneficiary, cents: '1250' } as const;
  await assert.rejects(journal.submit(session(submitter), { ...dues, beneficiaryId: outside }), reject('denied'));
  const duesId = await journal.submit(session(submitter), dues);
  await assert.rejects(journal.approve(session(submitter), { entryId: duesId }), reject('denied'));
  await assert.rejects(journal.approve(session(beneficiary), { entryId: duesId }), reject('denied'));
  await assert.rejects(journal.approve(session(approver, ['member', 'auditor']), { entryId }), reject('denied'));
  await assert.rejects(journal.approve({ ...session(approver), authenticatorCount: 1 }, { entryId }), reject('denied'));
  const stale = Date.now() - 300_000;
  await assert.rejects(journal.approve({ ...session(approver), issuedAt: stale, verifiedAt: stale }, { entryId }), reject('denied'));

  await journal.approve(session(approver), { entryId });
  await journal.approve(session(approver), { entryId });
  await journal.approve(session(approver), { entryId: duesId });
  const reverse = { requestKey: id(33), entryId };
  await assert.rejects(journal.reverse(member, reverse), reject('denied'));
  await assert.rejects(journal.reverse({ ...session(submitter), issuedAt: stale, verifiedAt: stale }, reverse), reject('denied'));
  const reversalId = await journal.reverse(session(submitter), reverse);
  assert.equal(await journal.reverse(session(submitter), reverse), reversalId);
  await journal.approve(session(approver), { entryId: reversalId });

  const entries = await admin.query(`
    SELECT e.entry_id, e.currency, e.submitted_by, e.beneficiary_id, e.reversal_of, a.approved_by,
      ARRAY(SELECT line.account FROM unnest(e.lines) WITH ORDINALITY AS line ORDER BY line.ordinality) AS accounts,
      ARRAY(SELECT line.cents::text FROM unnest(e.lines) WITH ORDINALITY AS line ORDER BY line.ordinality) AS cents
    FROM finance.entry e JOIN finance.approval a USING (workspace_id, entry_id)
    ORDER BY e.request_key
  `);
  const common = { currency: 'EUR', submitted_by: submitter, approved_by: approver };
  assert.deepEqual(entries.rows, [
    { ...common, entry_id: entryId, beneficiary_id: submitter, reversal_of: null,
      accounts: ['reimbursement_expense', 'reimbursement_payable'], cents: [reimbursement.cents, `-${reimbursement.cents}`] },
    { ...common, entry_id: duesId, beneficiary_id: beneficiary, reversal_of: null,
      accounts: ['cash', 'dues_income'], cents: ['1250', '-1250'] },
    { ...common, entry_id: reversalId, beneficiary_id: submitter, reversal_of: entryId,
      accounts: ['reimbursement_expense', 'reimbursement_payable'], cents: [`-${reimbursement.cents}`, reimbursement.cents] },
  ]);

  // Exercise cookie authentication and real per-actor database connections through the private API.
  async function signedIn(actorId: string) {
    const { gate, assertion, updateEnrollment } = financeFixture();
    updateEnrollment({ actorId, workspaceId: workspace, roles: ['member', 'treasurer'], authenticatorCount: 2 });
    const app = createFinanceService(gate, receiptFixture().dependencies, journal);
    t.after(() => app.close());
    const start = await app.inject({ method: 'POST', url: '/api/finance/passkey', headers: { origin } });
    const binding = start.cookies[0]!;
    const signed = await app.inject({ method: 'POST', url: '/api/finance/passkey/verify',
      headers: { origin, cookie: binding.name + '=' + binding.value }, payload: assertion(start.json().challenge) });
    const sessionCookie = signed.cookies.find(c => c.name === '__Host-finance')!;
    return (path: string, payload: object, cookie = sessionCookie.name + '=' + sessionCookie.value) =>
      app.inject({ method: 'POST', url: '/api/finance/journal/' + path, headers: { origin, cookie }, payload });
  }
  const submit = await signedIn(submitter);
  const review = await signedIn(approver);
  const item = { kind: 'dues', requestKey: id(34), cents: '1500' };
  assert.equal((await submit('entries', item, '')).statusCode, 401);
  assert.equal((await submit('entries', { ...item, actorId: approver })).statusCode, 400);
  const created = await submit('entries', item);
  assert.equal(created.statusCode, 200);
  assert.deepEqual((await submit('entries', item)).json(), created.json());
  assert.equal((await submit('entries', { ...item, cents: '500' })).statusCode, 409);
  assert.equal((await submit('approve', created.json())).statusCode, 403);
  assert.equal((await review('approve', created.json())).statusCode, 204);
  const reversal = await submit('reverse', { ...created.json(), requestKey: id(35) });
  assert.equal(reversal.statusCode, 200);
  assert.equal((await review('approve', reversal.json())).statusCode, 204);
});
