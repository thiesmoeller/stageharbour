import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../src/server/app.js';
import { production, venue, venueVersion } from '../../src/server/db/schema.js';
import { bootstrapAdministrator } from '../../src/server/identity/bootstrap.js';
import { venueGeometrySchema } from '../../src/shared/layout.js';
import { testAdministrator, testDatabase } from '../helpers/database.js';

let fixture: Awaited<ReturnType<typeof testDatabase>>;
let app: Awaited<ReturnType<typeof createApp>>;
let adminHeaders: { cookie: string; origin: string };
let venueId: string;
let productionId: string;

async function mcpCall(token: string, name: string, args: Record<string, unknown> = {}) {
  const res = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    },
    payload: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    },
  });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json() as { result?: { isError?: boolean; content?: Array<{ text: string }> } };
  assert.ok(body.result, `Unexpected MCP response: ${res.body}`);
  const text = body.result.content?.[0]?.text ?? '';
  return {
    isError: Boolean(body.result.isError),
    text,
    data: body.result.isError ? null : JSON.parse(text),
  };
}

before(async () => {
  fixture = await testDatabase('http://localhost:5173');
  await bootstrapAdministrator(fixture.db, fixture.config, testAdministrator);
  app = await createApp(fixture.db, fixture.config);

  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    payload: { email: testAdministrator.email, password: testAdministrator.password },
  });
  assert.equal(login.statusCode, 200, login.body);
  adminHeaders = {
    cookie: login.cookies.map(c => `${c.name}=${c.value}`).join('; '),
    origin: fixture.config.APP_ORIGIN,
  };

  venueId = randomUUID();
  const geometry = venueGeometrySchema.parse({
    schemaVersion: 1,
    width: 8000,
    depth: 6000,
    maxSeats: 120,
    outline: [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }],
    walls: [],
    platforms: [],
    stairs: [],
    placeholders: [],
  });
  await fixture.db.insert(venue).values({ id: venueId, workspaceId: fixture.config.WORKSPACE_ID, name: 'Test Gastspiel Hall' });
  await fixture.db.insert(venueVersion).values({
    id: randomUUID(),
    workspaceId: fixture.config.WORKSPACE_ID,
    venueId,
    geometry,
  });

  productionId = randomUUID();
  await fixture.db.insert(production).values({
    id: productionId,
    workspaceId: fixture.config.WORKSPACE_ID,
    name: 'Test Play',
  });
});

after(async () => {
  await app?.close();
  await fixture?.dispose();
});

test('Gastspiel planner: venue maxSeats, conditions, text rights, dry-run evaluation, save, and audit chain via MCP & REST', async () => {
  // Grant finance write PAT
  const patRes = await app.inject({
    method: 'POST',
    url: `/api/workspaces/${fixture.config.WORKSPACE_ID}/api-tokens`,
    headers: adminHeaders,
    payload: { label: 'Gastspiel MCP PAT', scope: 'write', financeScope: 'write' },
  });
  assert.equal(patRes.statusCode, 201, patRes.body);
  const { token } = patRes.json() as { token: string };

  // 1. list_venues exposes maxSeats from venue geometry
  const venuesList = await mcpCall(token, 'list_venues');
  assert.equal(venuesList.isError, false, venuesList.text);
  const listed = venuesList.data.venues.find((v: { id: string }) => v.id === venueId);
  assert.equal(listed.maxSeats, 120);

  // 2. Save venue financial conditions & production text rights (10%, min 75 EUR) via MCP
  const cond = await mcpCall(token, 'upsert_venue_financial_conditions', {
    venueId,
    ticketOwner: 'group',
    rentCents: 25000,
    rentBasis: 'performance',
    shareBps: 2000,
    notes: 'Includes basic stage lighting',
  });
  assert.equal(cond.isError, false, cond.text);
  assert.equal(cond.data.effectiveMaxSeats, 120);

  const roy = await mcpCall(token, 'upsert_production_royalties', {
    productionId,
    rightsHolder: 'Deutscher Theaterverlag',
    royaltyBps: 1000,
    minPerPerformanceCents: 7500,
    basis: 'gross',
  });
  assert.equal(roy.isError, false, roy.text);

  // 3. Dry-run evaluate_gastspiel auto-fills venue maxSeats (120), venue conditions, and text rights
  const evalRes = await mcpCall(token, 'evaluate_gastspiel', {
    productionId,
    venueId,
    performancesCount: 2,
    ticketPriceCents: 1800,
    expectedPaidPerShow: 75,
    transportCents: 12000,
  });
  assert.equal(evalRes.isError, false, evalRes.text);
  assert.equal(evalRes.data.maxSeats, 120);
  assert.equal(evalRes.data.evaluation.reachable, true);
  assert.equal(evalRes.data.evaluation.verdict, 'profitable');

  // 4. Save scenario via MCP and verify it appears in REST overview + verified audit chain
  const saved = await mcpCall(token, 'save_gastspiel_scenario', {
    productionId,
    venueId,
    title: 'Autumn Guest Run',
    status: 'viable',
    performancesCount: 2,
    expectedPaidPerShow: 75,
    ticketPriceCents: 1800,
    transportCents: 12000,
  });
  assert.equal(saved.isError, false, saved.text);

  const overview = await app.inject({
    method: 'GET',
    url: `/api/workspaces/${fixture.config.WORKSPACE_ID}/finance/gastspiel/overview`,
    headers: adminHeaders,
  });
  assert.equal(overview.statusCode, 200, overview.body);
  assert.equal(overview.headers['cache-control'], 'no-store');
  const overviewData = overview.json();
  assert.equal(overviewData.venues[0].effectiveMaxSeats, 120);
  assert.equal(overviewData.venues[0].configured, true);
  assert.equal(overviewData.productions[0].configured, true);
  assert.equal(overviewData.scenarios.length, 1);

  // 5. Audit hash chain covers all Gastspiel writes and remains valid
  const auditRes = await mcpCall(token, 'list_finance_audit', { limit: 50 });
  assert.equal(auditRes.isError, false, auditRes.text);
  assert.equal(auditRes.data.chain.valid, true);
  assert.ok(auditRes.data.events.some((e: { action: string }) => e.action === 'gastspiel.venue_conditions_updated'));
  assert.ok(auditRes.data.events.some((e: { action: string }) => e.action === 'gastspiel.royalties_updated'));
  assert.ok(auditRes.data.events.some((e: { action: string }) => e.action === 'gastspiel.scenario_created'));
});
