import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import pg from 'pg';
import { blankTerms, emptyProductionPlan } from '../../src/shared/productionPlanning.js';
import type { FinanceSession } from '../../src/server/finance/access.js';
import { FinancePlanningError, FinancePlanningStore } from '../../src/server/finance/planningStore.js';
import { createFinanceService } from '../../src/server/finance/service.js';
import { financeFixture, origin } from '../helpers/financePasskeys.js';
import { receiptFixture } from '../helpers/receipt.js';

const id = (suffix: number) => `10000000-0000-0000-0000-${String(suffix).padStart(12, '0')}`;
const workspace = id(1);
const otherWorkspace = id(2);
const treasurer = id(3);
const otherTreasurer = id(4);
const production = id(5);

function session(actorId = treasurer, workspaceId = workspace): FinanceSession {
  const now = Date.now();
  return { actorId, workspaceId, active: true, roles: ['member', 'treasurer'], method: 'passkey-uv',
    authenticatorCount: 2, issuedAt: now, verifiedAt: now, lastActive: now };
}

test('private production plans enforce workspace mapping and atomic revisions', async t => {
  const host = process.env.FINANCE_TEST_SOCKET;
  assert.ok(host, 'Start this test with finance/test-journal-adapter.sh');
  const pool = (user: string) => {
    const result = new pg.Pool({ host, user, database: 'postgres' });
    t.after(() => result.end());
    return result;
  };
  const admin = pool('finance_admin');
  await admin.query(`
    CREATE ROLE planning_test_treasurer LOGIN;
    CREATE ROLE planning_test_other LOGIN;
    GRANT hts_finance_planner TO planning_test_treasurer, planning_test_other;
  `);
  await admin.query(`
    INSERT INTO finance.workspace_actor (workspace_id, database_role, actor_id)
    VALUES ($1, 'planning_test_treasurer'::regrole::oid, $2), ($3, 'planning_test_other'::regrole::oid, $4)
  `, [workspace, treasurer, otherWorkspace, otherTreasurer]);
  const principal = pool('planning_test_treasurer');
  const otherPrincipal = pool('planning_test_other');
  const store = new FinancePlanningStore({
    connect: ({ actorId }) => (actorId === treasurer ? principal : otherPrincipal).connect(),
  });
  const wrongLogin = new FinancePlanningStore({ connect: () => otherPrincipal.connect() });
  const plan = emptyProductionPlan('Synthetic production');
  const otherPlan = emptyProductionPlan('Another workspace');
  const missing = { revision: 0, plan: null };
  const denied = (error: unknown) => error instanceof FinancePlanningError && error.code === 'denied';
  assert.deepEqual(await store.read(session(), production), missing);
  assert.deepEqual(await store.list(session()), []);
  await assert.rejects(wrongLogin.read(session(), production), denied);
  await assert.rejects(store.list(session(treasurer, otherWorkspace)), denied);
  await assert.rejects(store.read({ ...session(), roles: ['member', 'auditor'] }, production), denied);
  const stale = Date.now() - 300_000;
  await assert.rejects(store.save({ ...session(), issuedAt: stale, verifiedAt: stale }, production,
    { revision: 0, plan }), denied);
  await assert.rejects(principal.query('SELECT * FROM finance.production_plan'), { code: '42501' });

  const { gate, assertion, updateEnrollment } = financeFixture();
  updateEnrollment({ actorId: treasurer, workspaceId: workspace, roles: ['member', 'treasurer'], authenticatorCount: 2 });
  const root = await mkdtemp(join(tmpdir(), 'finance-frontend-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'index.html'), '<!doctype html><script type="module" src="/assets/app-test.js"></script>');
  await writeFile(join(root, 'assets/app-test.js'), 'export {};');
  await writeFile(join(root, 'private.json'), '{}');
  const app = createFinanceService(gate, receiptFixture().dependencies, undefined, { planning: store, staticRoot: root });
  t.after(() => app.close());
  const route = '/api/finance/productions';
  const endpoint = route + '/' + production;
  const shell = await app.inject('/');
  assert.equal(shell.statusCode, 200);
  assert.match(shell.headers['content-security-policy'] as string, /script-src 'self'/);
  assert.equal(shell.headers['cache-control'], 'no-store');
  assert.equal((await app.inject('/assets/app-test.js')).body, 'export {};');
  assert.equal((await app.inject('/assets/%2e%2e%2fprivate.json')).statusCode, 404);
  assert.equal((await app.inject('/private.json')).statusCode, 404);
  assert.equal((await app.inject(endpoint)).statusCode, 401);
  assert.equal((await app.inject({ method: 'PUT', url: endpoint, headers: { origin }, payload: { revision: 0, plan } })).statusCode, 401);

  const begin = await app.inject({ method: 'POST', url: '/api/finance/passkey', headers: { origin } });
  const binding = begin.cookies[0]!;
  const signed = await app.inject({ method: 'POST', url: '/api/finance/passkey/verify',
    headers: { origin, cookie: binding.name + '=' + binding.value }, payload: assertion(begin.json().challenge) });
  assert.equal(signed.statusCode, 204);
  const cookie = signed.cookies.find(entry => entry.name === '__Host-finance')!;
  const headers = { origin, cookie: cookie.name + '=' + cookie.value };
  const put = (revision: number, name: string) => app.inject({ method: 'PUT', url: endpoint, headers,
    payload: { revision, plan: { ...plan, name } } });

  assert.deepEqual((await app.inject({ url: '/api/finance/planning-session', headers })).json(),
    { actorId: treasurer, workspaceId: workspace });
  assert.equal((await app.inject({ url: route + '/invalid', headers })).statusCode, 400);
  assert.equal((await app.inject({ method: 'PUT', url: endpoint, headers: { ...headers, origin: 'https://other.invalid' },
    payload: { revision: 0, plan } })).statusCode, 403);
  assert.equal((await app.inject({ method: 'PUT', url: endpoint, headers,
    payload: { revision: 0, plan: { ...plan, workspaceId: otherWorkspace } } })).statusCode, 400);
  const created = await put(0, plan.name);
  assert.equal(created.statusCode, 200);
  assert.deepEqual(created.json(), { revision: 1, plan });
  const updates = await Promise.all([put(1, 'First update'), put(1, 'Second update')]);
  assert.deepEqual(updates.map(update => update.statusCode).sort(), [200, 409]);
  const saved = updates.find(update => update.statusCode === 200)!.json();
  assert.equal(saved.revision, 2);
  assert.deepEqual((await app.inject({ url: endpoint, headers })).json(), saved);
  assert.deepEqual((await app.inject({ url: route, headers })).json(),
    { productions: [{ id: production, revision: 2, name: saved.plan.name }] });
  assert.deepEqual(await store.read(session(otherTreasurer, otherWorkspace), production), missing);
  assert.deepEqual(await store.save(session(otherTreasurer, otherWorkspace), production, { revision: 0, plan: otherPlan }),
    { revision: 1, plan: otherPlan });
  assert.deepEqual(await store.read(session(), production), saved);

  const enriched = {
    ...saved.plan,
    bookings: [{
      id: id(20), label: 'Februar', status: 'confirmed' as const, terms: blankTerms(), costs: [],
      performances: [{
        id: id(21), date: '2027-02-20', capacity: 100, paid: 0, free: 5, priceCents: 0,
        tiers: [
          { id: id(22), label: 'Normalpreis', paid: 60, priceCents: 1600 },
          { id: id(23), label: 'Ermäßigt', paid: 20, priceCents: 1000 },
        ],
      }],
    }],
    actuals: [
      { id: id(24), date: '2027-02-21', kind: 'income' as const, bookingId: id(20), label: 'Abendkasse', cents: 120000, journalRef: 'J-2027-01' },
      { id: id(25), date: '2027-02-10', kind: 'expense' as const, label: 'Bühnenbau', cents: 50000 },
    ],
  };
  const persisted = await app.inject({ method: 'PUT', url: endpoint, headers, payload: { revision: 2, plan: enriched } });
  assert.equal(persisted.statusCode, 200);
  assert.deepEqual((await app.inject({ url: endpoint, headers })).json(), { revision: 3, plan: enriched });

  updateEnrollment({ roles: ['member'] });
  assert.equal((await app.inject({ url: route, headers })).statusCode, 403);
  assert.equal((await app.inject({ url: '/api/finance/planning-session', headers })).statusCode, 403);
  const disabled = createFinanceService(gate, receiptFixture().dependencies);
  t.after(() => disabled.close());
  assert.equal((await disabled.inject(route)).statusCode, 404);
  assert.equal((await disabled.inject('/')).statusCode, 404);
});
