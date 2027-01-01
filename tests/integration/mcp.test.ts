import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { createApp } from '../../src/server/app.js';
import {
  account,
  apiToken,
  membership,
  production,
  user,
  venue,
  venueVersion,
} from '../../src/server/db/schema.js';
import { bootstrapAdministrator } from '../../src/server/identity/bootstrap.js';
import { hashApiToken } from '../../src/server/mcp/tokens.js';
import { venueGeometrySchema } from '../../src/shared/layout.js';
import { testAdministrator, testDatabase } from '../helpers/database.js';

let fixture: Awaited<ReturnType<typeof testDatabase>>;
let app: Awaited<ReturnType<typeof createApp>>;
let base: string;
let adminHeaders: { cookie: string; origin: string };
let seededProductionId: string;
let seededVenueId: string;

async function loginAs(email: string, password: string) {
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    payload: { email, password },
  });
  assert.equal(login.statusCode, 200, login.body);
  return {
    cookie: login.cookies.map(c => `${c.name}=${c.value}`).join('; '),
    origin: fixture.config.APP_ORIGIN,
  };
}

async function createUserWithRole(email: string, name: string, role: 'administrator' | 'editor' | 'viewer') {
  const id = randomUUID();
  const password = 'Test-Password-12345!';
  const passwordHash = await hashPassword(password);
  await fixture.db.insert(user).values({ id, email, name, emailVerified: true });
  await fixture.db.insert(account).values({
    id: randomUUID(),
    accountId: id,
    providerId: 'credential',
    userId: id,
    password: passwordHash,
  });
  await fixture.db.insert(membership).values({
    workspaceId: fixture.config.WORKSPACE_ID,
    userId: id,
    role,
  });
  return { id, email, password, headers: await loginAs(email, password) };
}

async function mcpRpc(token: string, method: string, params: Record<string, unknown> = {}, id = 1) {
  const res = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    },
    payload: { jsonrpc: '2.0', id, method, params },
  });
  return res;
}

async function callTool(token: string, name: string, args: Record<string, unknown> = {}) {
  const res = await mcpRpc(token, 'tools/call', { name, arguments: args });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.equal(body.error, undefined, JSON.stringify(body));
  const result = body.result as { isError?: boolean; content: Array<{ type: string; text: string }> };
  return {
    isError: Boolean(result.isError),
    text: result.content[0]?.text ?? '',
    json: () => JSON.parse(result.content[0]!.text),
  };
}

before(async () => {
  fixture = await testDatabase();
  await bootstrapAdministrator(fixture.db, fixture.config, testAdministrator);
  app = await createApp(fixture.db, fixture.config);
  base = `/api/workspaces/${fixture.config.WORKSPACE_ID}`;
  adminHeaders = await loginAs(testAdministrator.email, testAdministrator.password);

  // Seed one production and one venue with a geometry version
  seededProductionId = randomUUID();
  seededVenueId = randomUUID();
  await fixture.db.insert(production).values({
    id: seededProductionId,
    workspaceId: fixture.config.WORKSPACE_ID,
    name: 'Der zerbrochne Krug',
  });
  await fixture.db.insert(venue).values({
    id: seededVenueId,
    workspaceId: fixture.config.WORKSPACE_ID,
    name: 'Kulturhaus Eppendorf',
  });
  await fixture.db.insert(venueVersion).values({
    id: randomUUID(),
    workspaceId: fixture.config.WORKSPACE_ID,
    venueId: seededVenueId,
    geometry: venueGeometrySchema.parse({
      schemaVersion: 1,
      width: 8,
      depth: 6,
      ceilingHeight: 4.5,
    }),
  });

  // Seed a team schedule member with a nicht_da block on 2026-11-20
  const saveSchedule = await app.inject({
    method: 'PUT',
    url: `${base}/schedule`,
    headers: adminHeaders,
    payload: {
      version: 0,
      members: [
        { id: 'm-lisa', name: 'Lisa', color: '#2563eb', role: 'Technik' },
        { id: 'm-tom', name: 'Tom', color: '#16a34a', role: 'Regie' },
      ],
      events: [{
        id: 'ev-lisa-off',
        eventType: 'nicht_da',
        title: 'Fortbildung',
        allDay: true,
        start: '2026-11-20',
        end: '2026-11-21',
        personId: 'm-lisa',
      }],
      holidayCalendars: [],
    },
  });
  assert.equal(saveSchedule.statusCode, 200, saveSchedule.body);
});

after(async () => {
  await app?.close();
  await fixture?.dispose();
});

test('Personal Access Token lifecycle and 401 enforcement on /mcp', async () => {
  // Missing auth -> 401
  const unauth = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    payload: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
  });
  assert.equal(unauth.statusCode, 401);
  assert.match(String(unauth.headers['www-authenticate'] ?? ''), /^Bearer /);
  assert.equal(unauth.headers['cache-control'], 'no-store');

  // Create PAT
  const createRes = await app.inject({
    method: 'POST',
    url: `${base}/api-tokens`,
    headers: adminHeaders,
    payload: { label: 'Cursor Dev', scope: 'write', expiresInDays: 30 },
  });
  assert.equal(createRes.statusCode, 201, createRes.body);
  const created = createRes.json();
  assert.ok(created.token.startsWith('sh_pat_'));
  assert.equal(created.mcpUrl, `${fixture.config.APP_ORIGIN}/mcp`);

  // List PATs does not leak raw token
  const listRes = await app.inject({ url: `${base}/api-tokens`, headers: adminHeaders });
  assert.equal(listRes.statusCode, 200);
  const listed = listRes.json();
  assert.equal(listed.tokens.length, 1);
  assert.equal(listed.tokens[0].id, created.id);
  assert.equal(listed.tokens[0].token, undefined);

  // Revoke PAT -> immediately rejected on /mcp
  const delRes = await app.inject({
    method: 'DELETE',
    url: `${base}/api-tokens/${created.id}`,
    headers: adminHeaders,
  });
  assert.equal(delRes.statusCode, 200);

  const afterRevoke = await mcpRpc(created.token, 'initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'test', version: '1.0' },
  });
  assert.equal(afterRevoke.statusCode, 401);

  // Expired token -> 401
  const expiredRaw = `sh_pat_${randomUUID().replace(/-/g, '')}${randomUUID().replace(/-/g, '')}`;
  const meRes = await app.inject({ url: '/api/me', headers: adminHeaders });
  const adminUserId = meRes.json().user.id;
  await fixture.db.insert(apiToken).values({
    id: randomUUID(),
    workspaceId: fixture.config.WORKSPACE_ID,
    userId: adminUserId,
    label: 'Expired token',
    tokenPrefix: expiredRaw.slice(0, 14),
    tokenHash: hashApiToken(expiredRaw),
    scope: 'write',
    expiresAt: new Date(Date.now() - 60_000),
  });
  const expiredRes = await mcpRpc(expiredRaw, 'tools/list');
  assert.equal(expiredRes.statusCode, 401);
});

test('End-to-end /mcp venue-email workflow creates booking, performance, schedule projection, conversation, task & audit log', async () => {
  const createRes = await app.inject({
    method: 'POST',
    url: `${base}/api-tokens`,
    headers: adminHeaders,
    payload: { label: 'Venue Email Agent', scope: 'write' },
  });
  assert.equal(createRes.statusCode, 201);
  const token: string = createRes.json().token;

  // 1. Initialize & list tools
  const initRes = await mcpRpc(token, 'initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'stageharbour-test', version: '1.0' },
  });
  assert.equal(initRes.statusCode, 200, initRes.body);
  const initJson = initRes.json();
  assert.equal(initJson.result.serverInfo.name, 'stageharbour');
  assert.match(initJson.result.instructions, /Canonical Venue-Email Workflow/);

  const listToolsRes = await mcpRpc(token, 'tools/list');
  assert.equal(listToolsRes.statusCode, 200);
  const toolNames: string[] = listToolsRes.json().result.tools.map((t: { name: string }) => t.name);
  for (const expected of [
    'get_workspace_overview', 'check_availability', 'list_schedule', 'add_schedule_event',
    'upsert_booking', 'add_performance', 'log_conversation', 'update_conversation', 'upsert_contact', 'create_task',
    'get_inventory_summary',
  ]) {
    assert.ok(toolNames.includes(expected), `Missing tool ${expected}`);
  }

  // 2. Discover workspace context
  const overview = await callTool(token, 'get_workspace_overview');
  assert.equal(overview.isError, false, overview.text);
  const ovData = overview.json();
  assert.equal(ovData.productions.length, 1);
  assert.equal(ovData.venues.length, 1);
  assert.equal(ovData.teamMembers.length, 2);

  // 3. Check candidate dates from venue email
  const avail = await callTool(token, 'check_availability', {
    dates: ['2026-11-20', '2026-11-21'],
  });
  assert.equal(avail.isError, false, avail.text);
  assert.deepEqual(avail.json().conflictFreeDates, ['2026-11-21']);
  assert.equal(avail.json().checkedDates[0].unavailableMembers[0].name, 'Lisa');

  // 4. Create venue contact, confirmed booking, performance, email conversation, and follow-up task
  const contactRes = await callTool(token, 'upsert_contact', {
    venueId: seededVenueId,
    venueName: 'Kulturhaus Eppendorf',
    name: 'Frau Meier',
    role: 'Programmleitung',
    details: 'meier@kulturhaus.example · 040-123456',
  });
  assert.equal(contactRes.isError, false, contactRes.text);
  const contactId = contactRes.json().contact.id;

  const bookingRes = await callTool(token, 'upsert_booking', {
    productionId: seededProductionId,
    title: 'Gastspiel Eppendorf',
    venueId: seededVenueId,
    venueName: 'Kulturhaus Eppendorf',
    status: 'confirmed',
    loadIn: '15:00 Uhr über Hofeinfahrt',
    parking: '2 Sprinter-Plätze im Hof',
  });
  assert.equal(bookingRes.isError, false, bookingRes.text);
  const bookingId = bookingRes.json().booking.id;

  const perfRes = await callTool(token, 'add_performance', {
    bookingId,
    title: 'Abendvorstellung Eppendorf',
    allDay: false,
    start: '2026-11-21T19:30:00',
    end: '2026-11-21T22:00:00',
    crewCall: '15:00',
  });
  assert.equal(perfRes.isError, false, perfRes.text);

  const convRes = await callTool(token, 'log_conversation', {
    bookingId,
    contactId,
    date: '2026-11-01',
    channel: 'email',
    participants: 'Frau Meier <meier@kulturhaus.example>',
    summary: 'Termin 21.11. bestätigt, Aufbau ab 15 Uhr.',
    decision: 'Fest gebucht',
  });
  assert.equal(convRes.isError, false, convRes.text);
  const conversationId = convRes.json().conversation.id;

  const updatedConv = await callTool(token, 'update_conversation', {
    conversationId,
    summary: 'Termin 21.11. bestätigt, Aufbau ab 15 Uhr über die Hofeinfahrt.',
    decision: 'Fest gebucht, Zugang über den Hof.',
  });
  assert.equal(updatedConv.isError, false, updatedConv.text);
  assert.equal(updatedConv.json().conversation.summary, 'Termin 21.11. bestätigt, Aufbau ab 15 Uhr über die Hofeinfahrt.');
  assert.equal(updatedConv.json().conversation.decision, 'Fest gebucht, Zugang über den Hof.');

  const taskRes = await callTool(token, 'create_task', {
    productionId: seededProductionId,
    bookingId,
    title: 'Starkstromanschluss 16A klären',
    department: 'technical',
    due: '2026-11-10',
    purpose: 'venueQuestion',
  });
  assert.equal(taskRes.isError, false, taskRes.text);

  // 5. Verify performance projected into combined schedule as `auffuehrung`
  const sched = await callTool(token, 'list_schedule', { from: '2026-11-21', to: '2026-11-21' });
  assert.equal(sched.isError, false, sched.text);
  const showEvent = sched.json().events.find((e: { title: string }) => e.title === 'Abendvorstellung Eppendorf');
  assert.ok(showEvent, 'Expected projected performance in list_schedule');
  assert.equal(showEvent.eventType, 'auffuehrung');

  // 6. Verify manual schedule add / update / delete
  const added = await callTool(token, 'add_schedule_event', {
    eventType: 'probentermin',
    title: 'Durchlaufprobe',
    allDay: false,
    start: '2026-11-18T18:00:00',
    end: '2026-11-18T21:00:00',
    location: 'Probebühne',
  });
  assert.equal(added.isError, false, added.text);
  const evId = added.json().event.id;

  const updated = await callTool(token, 'update_schedule_event', {
    eventId: evId,
    title: 'Generalprobe',
  });
  assert.equal(updated.isError, false, updated.text);
  assert.equal(updated.json().event.title, 'Generalprobe');

  const deleted = await callTool(token, 'delete_schedule_event', { eventId: evId });
  assert.equal(deleted.isError, false, deleted.text);
  assert.equal(deleted.json().deleted, true);

  // 7. Verify inventory summary & audit log recorded MCP writes
  const inv = await callTool(token, 'get_inventory_summary');
  assert.equal(inv.isError, false, inv.text);
  assert.equal(typeof inv.json().ballast.slabs, 'number');

  const auditRes = await app.inject({ url: `${base}/audit`, headers: adminHeaders });
  assert.equal(auditRes.statusCode, 200);
  const actions: string[] = auditRes.json().map((row: { action: string }) => row.action);
  assert.ok(actions.includes('MCP upsert_booking'));
  assert.ok(actions.includes('MCP add_performance'));
  assert.ok(actions.includes('MCP log_conversation'));
  assert.ok(actions.includes('MCP update_conversation'));
});

test('MCP enforces read-only token scope, viewer role intersection, and coordination privacy', async () => {
  // Read-only token created by administrator cannot write
  const roRes = await app.inject({
    method: 'POST',
    url: `${base}/api-tokens`,
    headers: adminHeaders,
    payload: { label: 'ReadOnly Admin', scope: 'read' },
  });
  assert.equal(roRes.statusCode, 201);
  const roToken: string = roRes.json().token;

  const roWrite = await callTool(roToken, 'add_schedule_event', {
    eventType: 'probentermin',
    title: 'Blocked',
    allDay: true,
    start: '2026-12-01',
    end: '2026-12-02',
  });
  assert.equal(roWrite.isError, true);
  assert.match(roWrite.text, /read-only/i);

  // Viewer user with write-scoped token is still blocked from writing
  const viewerUser = await createUserWithRole('viewer-mcp@example.com', 'Viewer', 'viewer');
  const viewerTokenRes = await app.inject({
    method: 'POST',
    url: `${base}/api-tokens`,
    headers: viewerUser.headers,
    payload: { label: 'Viewer Write Request', scope: 'write' },
  });
  assert.equal(viewerTokenRes.statusCode, 201);
  const viewerToken: string = viewerTokenRes.json().token;

  const viewerWrite = await callTool(viewerToken, 'upsert_booking', {
    productionId: seededProductionId,
    title: 'Should Fail',
    venueName: 'Somewhere',
  });
  assert.equal(viewerWrite.isError, true);
  assert.match(viewerWrite.text, /viewer/i);

  // Editor without coordination grant cannot create/see private contacts or log conversations
  const editorUser = await createUserWithRole('editor-mcp@example.com', 'Editor', 'editor');
  const editorTokenRes = await app.inject({
    method: 'POST',
    url: `${base}/api-tokens`,
    headers: editorUser.headers,
    payload: { label: 'Editor Token', scope: 'write' },
  });
  assert.equal(editorTokenRes.statusCode, 201);
  const editorToken: string = editorTokenRes.json().token;

  const editorContact = await callTool(editorToken, 'upsert_contact', {
    venueName: 'Kulturhaus Eppendorf',
    name: 'Blocked Contact',
  });
  assert.equal(editorContact.isError, true);
  assert.match(editorContact.text, /coordination/i);

  const editorVenue = await callTool(editorToken, 'get_venue_details', { venueId: seededVenueId });
  assert.equal(editorVenue.isError, false, editorVenue.text);
  assert.equal(editorVenue.json().contacts.length, 0);
});

test('Production HTTP hardening allows Bearer /mcp without Origin while preserving CSRF protection on /api', async () => {
  const prodApp = await createApp(fixture.db, { ...fixture.config, NODE_ENV: 'production' });
  try {
    const createRes = await app.inject({
      method: 'POST',
      url: `${base}/api-tokens`,
      headers: adminHeaders,
      payload: { label: 'Prod Check', scope: 'read' },
    });
    const token: string = createRes.json().token;

    // Non-browser MCP POST without Origin header succeeds in production mode
    const mcpOk = await prodApp.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
      },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    });
    assert.equal(mcpOk.statusCode, 200, mcpOk.body);

    // Cookie-authenticated POST to /api without Origin is still blocked with 403
    const csrfBlocked = await prodApp.inject({
      method: 'POST',
      url: `${base}/api-tokens`,
      headers: { cookie: adminHeaders.cookie },
      payload: { label: 'CSRF', scope: 'read' },
    });
    assert.equal(csrfBlocked.statusCode, 403);
  } finally {
    await prodApp.close();
  }
});

test('MCP part authoring workflow validates, creates, and revises a parametric part ("Bild mit Rahmen")', async () => {
  const createRes = await app.inject({
    method: 'POST',
    url: `${base}/api-tokens`,
    headers: adminHeaders,
    payload: { label: 'Part Designer Agent', scope: 'write' },
  });
  assert.equal(createRes.statusCode, 201);
  const token: string = createRes.json().token;

  // 1. Inspect schema, materials, and starter parts
  const schemaRes = await callTool(token, 'get_part_schema');
  assert.equal(schemaRes.isError, false, schemaRes.text);
  assert.equal(schemaRes.json().conventions.units, 'millimetres (mm)');

  const matsRes = await callTool(token, 'list_materials');
  assert.equal(matsRes.isError, false, matsRes.text);
  const materials: Array<{ key: string; kind: string }> = matsRes.json().materials;
  const sheetMat = materials.find(m => m.kind === 'sheet');
  const beamMat = materials.find(m => m.kind === 'profile');
  assert.ok(sheetMat && beamMat, 'Expected starter sheet and profile materials');

  const partsList = await callTool(token, 'list_parts');
  assert.equal(partsList.isError, false, partsList.text);
  assert.ok(partsList.json().parts.length > 0, 'Expected starter parts in workspace');

  // 2. Dry-run invalid material key -> returns valid:false with structured issues
  const invalidDraft = {
    name: 'Bild mit Rahmen',
    category: 'requisite',
    parameters: [
      { key: 'B', label: 'Breite', type: 'length', scope: 'placement', default: 800, range: { min: 300, max: 2000 } },
      { key: 'H', label: 'Höhe', type: 'length', scope: 'placement', default: 600, range: { min: 300, max: 1600 } },
    ],
    bodies: [
      {
        kind: 'sheet',
        key: 'bild',
        material: 'does-not-exist',
        plane: 'xy',
        at: [0, 0, 0],
        outline: { shape: 'rect', x: '-B / 2', y: 0, width: 'B', height: 'H' },
      },
    ],
    traits: { stock: 'none' },
  };
  const badCheck = await callTool(token, 'validate_part', { definition: invalidDraft });
  assert.equal(badCheck.isError, false, badCheck.text);
  assert.equal(badCheck.json().valid, false);
  assert.ok(badCheck.json().issues.length > 0);

  // 3. Dry-run valid parametric "Bild mit Rahmen" -> returns bounds, weight, cutList
  const validDraft = {
    ...invalidDraft,
    bodies: [
      {
        kind: 'sheet',
        key: 'bild',
        material: sheetMat.key,
        plane: 'xy',
        at: [0, 0, 0],
        outline: { shape: 'rect', x: '-B / 2', y: 0, width: 'B', height: 'H' },
      },
      {
        kind: 'beam',
        key: 'rahmen_unten',
        material: beamMat.key,
        from: ['-B / 2', 20, 20],
        to: ['B / 2', 20, 20],
      },
      {
        kind: 'beam',
        key: 'rahmen_oben',
        material: beamMat.key,
        from: ['-B / 2', 'H - 20', 20],
        to: ['B / 2', 'H - 20', 20],
      },
    ],
  };
  const goodCheck = await callTool(token, 'validate_part', { definition: validDraft });
  assert.equal(goodCheck.isError, false, goodCheck.text);
  assert.equal(goodCheck.json().valid, true, goodCheck.text);
  assert.equal(goodCheck.json().summary.solidCount, 3);
  assert.ok(goodCheck.json().summary.weightKg > 0);

  // 4. Create part (revision 1) and verify it appears in REST /parts
  const created = await callTool(token, 'create_part', { definition: validDraft });
  assert.equal(created.isError, false, created.text);
  const part = created.json().part;
  assert.equal(part.name, 'Bild mit Rahmen');
  assert.equal(part.latestRevision, 1);

  const restParts = await app.inject({ url: `${base}/parts`, headers: adminHeaders });
  assert.equal(restParts.statusCode, 200);
  assert.ok(restParts.json().some((p: { id: string }) => p.id === part.id));

  // 5. Push revision 2 via save_part_revision
  const revised = await callTool(token, 'save_part_revision', {
    partId: part.id,
    baseRevision: 1,
    definition: { ...part.definition, name: 'Bild mit Goldrahmen' },
  });
  assert.equal(revised.isError, false, revised.text);
  assert.equal(revised.json().part.latestRevision, 2);
  assert.equal(revised.json().part.name, 'Bild mit Goldrahmen');

  // 6. Read-only token cannot create parts
  const roRes = await app.inject({
    method: 'POST',
    url: `${base}/api-tokens`,
    headers: adminHeaders,
    payload: { label: 'ReadOnly Parts', scope: 'read' },
  });
  const roCreate = await callTool(roRes.json().token, 'create_part', { definition: validDraft });
  assert.equal(roCreate.isError, true);
  assert.match(roCreate.text, /read-only/i);
});

test('Stateless /mcp returns 405 Method Not Allowed immediately for GET SSE and DELETE', async () => {
  const createRes = await app.inject({
    method: 'POST',
    url: `${base}/api-tokens`,
    headers: adminHeaders,
    payload: { label: 'Method Check', scope: 'read' },
  });
  assert.equal(createRes.statusCode, 201);
  const token: string = createRes.json().token;

  const getRes = await app.inject({
    method: 'GET',
    url: '/mcp',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'text/event-stream',
    },
  });
  assert.equal(getRes.statusCode, 405, getRes.body);
  assert.equal(getRes.headers.allow, 'POST');

  const deleteRes = await app.inject({
    method: 'DELETE',
    url: '/mcp',
    headers: {
      authorization: `Bearer ${token}`,
    },
  });
  assert.equal(deleteRes.statusCode, 405, deleteRes.body);
  assert.equal(deleteRes.headers.allow, 'POST');
});

test('MCP CORS preflight and responses allow cross-origin Cursor URL transport', async () => {
  const preflight = await app.inject({
    method: 'OPTIONS',
    url: '/mcp',
    headers: {
      origin: 'https://www.cursor.com',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization,content-type,mcp-protocol-version,accept',
    },
  });
  assert.equal(preflight.statusCode, 204, preflight.body);
  assert.equal(preflight.headers['access-control-allow-origin'], '*');
  assert.match(String(preflight.headers['access-control-allow-headers']), /authorization/i);
  assert.match(String(preflight.headers['access-control-allow-methods']), /POST/);
  assert.equal(preflight.headers['cross-origin-resource-policy'], 'cross-origin');

  const unauth = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      origin: 'https://www.cursor.com',
      'content-type': 'application/json',
      accept: 'application/json',
    },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
  });
  assert.equal(unauth.statusCode, 401);
  assert.equal(unauth.headers['access-control-allow-origin'], '*');
  assert.match(String(unauth.headers['access-control-expose-headers']), /WWW-Authenticate/i);
  assert.equal(unauth.headers['cross-origin-resource-policy'], 'cross-origin');

  const meta = await app.inject({ method: 'GET', url: '/.well-known/oauth-authorization-server' });
  assert.equal(meta.statusCode, 200);
  assert.equal(meta.headers['access-control-allow-origin'], '*');
  assert.equal(meta.headers['cross-origin-resource-policy'], 'cross-origin');
});

test('MCP OAuth 2.1 + PKCE + Dynamic Client Registration end-to-end flow', async () => {
  // 1. Unauthenticated /mcp advertises RFC 9728 resource_metadata
  const unauth = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
  });
  assert.equal(unauth.statusCode, 401);
  assert.match(String(unauth.headers['www-authenticate'] ?? ''), /resource_metadata=".*\/\.well-known\/oauth-protected-resource\/mcp"/);

  // 2. Discovery metadata endpoints
  const prm = await app.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource/mcp' });
  assert.equal(prm.statusCode, 200);
  assert.equal(prm.json().resource, `${fixture.config.APP_ORIGIN}/mcp`);
  assert.deepEqual(prm.json().authorization_servers, [fixture.config.APP_ORIGIN]);

  const asm = await app.inject({ method: 'GET', url: '/.well-known/oauth-authorization-server' });
  assert.equal(asm.statusCode, 200);
  assert.equal(asm.json().authorization_endpoint, `${fixture.config.APP_ORIGIN}/oauth/authorize`);
  assert.equal(asm.json().token_endpoint, `${fixture.config.APP_ORIGIN}/oauth/token`);
  assert.equal(asm.json().registration_endpoint, `${fixture.config.APP_ORIGIN}/oauth/register`);

  // 3. Dynamic Client Registration rejects forbidden redirect URIs and accepts Cursor/localhost URIs
  const badReg = await app.inject({
    method: 'POST',
    url: '/oauth/register',
    payload: { client_name: 'Bad', redirect_uris: ['javascript:alert(1)'] },
  });
  assert.equal(badReg.statusCode, 400);

  const redirectUri = 'cursor://anysphere.cursor-mcp/oauth/callback';
  const regRes = await app.inject({
    method: 'POST',
    url: '/oauth/register',
    payload: {
      client_name: 'Cursor Desktop',
      redirect_uris: [redirectUri, 'http://127.0.0.1:43210/callback'],
      token_endpoint_auth_method: 'none',
    },
  });
  assert.equal(regRes.statusCode, 201, regRes.body);
  const clientId: string = regRes.json().client_id;
  assert.ok(clientId.startsWith('sh_cli_'));

  // 4. PKCE S256 challenge & /oauth/authorize
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  const authQuery = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state: 'xyz-state-123',
    scope: 'mcp:write',
  }).toString();

  // Without session -> redirects to login with returnTo
  const noSessionAuth = await app.inject({ method: 'GET', url: `/oauth/authorize?${authQuery}` });
  assert.equal(noSessionAuth.statusCode, 302);
  assert.ok(String(noSessionAuth.headers.location).startsWith('/?returnTo=%2Foauth%2Fauthorize%3F'));

  // With session -> renders consent screen; CSP must allow the registered redirect for Chrome form-action
  const consentRes = await app.inject({
    method: 'GET',
    url: `/oauth/authorize?${authQuery}`,
    headers: { cookie: adminHeaders.cookie },
  });
  assert.equal(consentRes.statusCode, 200);
  assert.match(consentRes.body, /Authorize Cursor Desktop/);
  assert.match(String(consentRes.headers['content-security-policy']), /form-action 'self' cursor:/);

  // 5. Submit consent -> redirects back with authorization code
  const approveBody = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state: 'xyz-state-123',
    workspace_id: fixture.config.WORKSPACE_ID,
    scope: 'write',
    decision: 'allow',
  }).toString();

  const approveRes = await app.inject({
    method: 'POST',
    url: '/oauth/authorize',
    headers: {
      cookie: adminHeaders.cookie,
      origin: adminHeaders.origin,
      'content-type': 'application/x-www-form-urlencoded',
    },
    payload: approveBody,
  });
  assert.equal(approveRes.statusCode, 302, approveRes.body);
  assert.match(String(approveRes.headers['content-security-policy']), /form-action 'self' cursor:/);
  const callbackUrl = new URL(String(approveRes.headers.location));
  assert.equal(callbackUrl.searchParams.get('state'), 'xyz-state-123');
  const authCode = callbackUrl.searchParams.get('code');
  assert.ok(authCode && authCode.startsWith('sh_code_'));

  // 6. Exchange authorization code for OAuth access + refresh tokens
  const tokenRes = await app.inject({
    method: 'POST',
    url: '/oauth/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: authCode,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    }).toString(),
  });
  assert.equal(tokenRes.statusCode, 200, tokenRes.body);
  const tokens = tokenRes.json() as { access_token: string; refresh_token: string; token_type: string; scope: string };
  assert.equal(tokens.token_type, 'Bearer');
  assert.ok(tokens.access_token.startsWith('sh_oat_'));
  assert.ok(tokens.refresh_token.startsWith('sh_ort_'));
  assert.equal(tokens.scope, 'mcp:write mcp:read');

  // Replaying the same authorization code fails
  const replayRes = await app.inject({
    method: 'POST',
    url: '/oauth/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: authCode,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    }).toString(),
  });
  assert.equal(replayRes.statusCode, 400);

  // 7. Use OAuth access token directly against /mcp
  const overview = await callTool(tokens.access_token, 'get_workspace_overview');
  assert.equal(overview.isError, false, overview.text);
  assert.equal(overview.json().workspace.id, fixture.config.WORKSPACE_ID);

  // 8. Refresh token rotates access + refresh tokens
  const refreshRes = await app.inject({
    method: 'POST',
    url: '/oauth/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: tokens.refresh_token,
    }).toString(),
  });
  assert.equal(refreshRes.statusCode, 200, refreshRes.body);
  const refreshed = refreshRes.json() as { access_token: string; refresh_token: string };
  assert.notEqual(refreshed.access_token, tokens.access_token);

  // Old access token is now revoked
  const oldCall = await mcpRpc(tokens.access_token, 'tools/list');
  assert.equal(oldCall.statusCode, 401);

  // New access token works
  const newOverview = await callTool(refreshed.access_token, 'get_workspace_overview');
  assert.equal(newOverview.isError, false, newOverview.text);

  // 9. Revocation invalidates the refreshed access token
  const revokeRes = await app.inject({
    method: 'POST',
    url: '/oauth/revoke',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ token: refreshed.access_token }).toString(),
  });
  assert.equal(revokeRes.statusCode, 200);

  const afterRevoke = await mcpRpc(refreshed.access_token, 'tools/list');
  assert.equal(afterRevoke.statusCode, 401);

  // 10. Production CSRF: OAuth register/authorize work without Origin; Cursor-like cross-site consent POST succeeds.
  const prodApp = await createApp(fixture.db, { ...fixture.config, NODE_ENV: 'production' });
  try {
    const prodReg = await prodApp.inject({
      method: 'POST',
      url: '/oauth/register',
      payload: { client_name: 'Prod Client', redirect_uris: [redirectUri] },
    });
    assert.equal(prodReg.statusCode, 201, prodReg.body);

    const prodAuthCrossSite = await prodApp.inject({
      method: 'POST',
      url: '/oauth/authorize',
      headers: {
        cookie: adminHeaders.cookie,
        origin: fixture.config.APP_ORIGIN,
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: approveBody,
    });
    assert.equal(prodAuthCrossSite.statusCode, 302, prodAuthCrossSite.body);
    assert.match(String(prodAuthCrossSite.headers.location), /[?&]code=/);
  } finally {
    await prodApp.close();
  }
});

test('MCP venue design tools: schema, geometry read, validate, create, save version, rename & permissions', async () => {
  const adminWrite = await app.inject({
    method: 'POST',
    url: `${base}/api-tokens`,
    headers: adminHeaders,
    payload: { label: 'Venue Author Write', scope: 'write' },
  });
  assert.equal(adminWrite.statusCode, 201, adminWrite.body);
  const writeToken = (adminWrite.json() as { token: string }).token;

  const adminRead = await app.inject({
    method: 'POST',
    url: `${base}/api-tokens`,
    headers: adminHeaders,
    payload: { label: 'Venue Author Read', scope: 'read' },
  });
  assert.equal(adminRead.statusCode, 201, adminRead.body);
  const readToken = (adminRead.json() as { token: string }).token;

  const viewer = await createUserWithRole('venue-viewer@example.com', 'Venue Viewer', 'viewer');
  const viewerTokenRes = await app.inject({
    method: 'POST',
    url: `${base}/api-tokens`,
    headers: viewer.headers,
    payload: { label: 'Viewer Write Attempt', scope: 'write' },
  });
  assert.equal(viewerTokenRes.statusCode, 201, viewerTokenRes.body);
  const viewerToken = (viewerTokenRes.json() as { token: string }).token;

  // 1. get_venue_schema returns JSON Schema & conventions
  const schemaRes = await callTool(readToken, 'get_venue_schema');
  assert.equal(schemaRes.isError, false, schemaRes.text);
  const schemaPayload = schemaRes.json();
  assert.equal(schemaPayload.conventions.units, 'millimetres (mm)');
  assert.ok(schemaPayload.schema.properties?.platforms);
  assert.ok(schemaPayload.schema.properties?.overheadBoxes);

  // 2. get_venue_geometry reads seeded venue
  const seededGeom = await callTool(readToken, 'get_venue_geometry', { venueId: seededVenueId });
  assert.equal(seededGeom.isError, false, seededGeom.text);
  assert.equal(seededGeom.json().name, 'Kulturhaus Eppendorf');
  assert.equal(seededGeom.json().venue.ceilingHeight, 4.5);

  // 3. validate_venue_geometry rejects invalid and accepts valid geometry with outline bounds normalization
  const invalidVal = await callTool(readToken, 'validate_venue_geometry', {
    geometry: { schemaVersion: 1, width: -10, depth: 6000 },
  });
  assert.equal(invalidVal.isError, false);
  assert.equal(invalidVal.json().valid, false);
  assert.ok(invalidVal.json().issues.length > 0);

  const stagePlatformId = randomUUID();
  const pillarId = randomUUID();
  const ductId = randomUUID();
  const chairId = randomUUID();
  const candidateGeometry = {
    schemaVersion: 1,
    width: 1000,
    depth: 1000,
    ceilingHeight: 3933,
    outline: [
      { x: 0, y: 0 },
      { x: 8669, y: 0 },
      { x: 8669, y: 14015 },
      { x: 0, y: 14015 },
    ],
    platforms: [{
      id: stagePlatformId,
      label: 'Hauptbühne',
      elevation: 500,
      style: 'solid',
      outline: [
        { x: 1121, y: 10015 },
        { x: 7121, y: 10015 },
        { x: 7121, y: 14015 },
        { x: 1121, y: 14015 },
      ],
    }],
    walls: [{
      id: pillarId,
      label: 'Säule links',
      x: 730,
      y: 10220,
      rotation: -15,
      width: 800,
      height: 3000,
      thickness: 800,
    }],
    overheadBoxes: [{
      id: ductId,
      label: 'Lüftungskasten',
      x: 3334,
      y: 13182,
      rotation: 0,
      length: 1573,
      width: 1666,
      bottomHeight: 3210,
      thickness: 723,
    }],
    placeholders: [{
      id: chairId,
      kind: 'chair',
      label: 'Stuhl 1',
      x: 909,
      y: 8090,
      rotation: 0,
      width: 508,
      depth: 533,
      height: 795,
    }],
  };

  const validVal = await callTool(readToken, 'validate_venue_geometry', { geometry: candidateGeometry });
  assert.equal(validVal.isError, false, validVal.text);
  assert.equal(validVal.json().valid, true);
  assert.equal(validVal.json().summary.width, 8669);
  assert.equal(validVal.json().summary.depth, 14015);
  assert.equal(validVal.json().summary.platforms, 1);
  assert.equal(validVal.json().summary.walls, 1);
  assert.equal(validVal.json().summary.overheadBoxes, 1);
  assert.equal(validVal.json().summary.placeholders, 1);

  // 4. Read-only token and viewer role are denied write venue tools
  const deniedRead = await callTool(readToken, 'create_venue', { name: 'Denied Read' });
  assert.equal(deniedRead.isError, true);
  assert.match(deniedRead.text, /read-only/i);

  const deniedViewer = await callTool(viewerToken, 'create_venue', { name: 'Denied Viewer' });
  assert.equal(deniedViewer.isError, true);
  assert.match(deniedViewer.text, /venues/i);

  // 5. create_venue creates a new venue with full geometry
  const created = await callTool(writeToken, 'create_venue', {
    name: 'Honigfabrik Test',
    geometry: candidateGeometry,
  });
  assert.equal(created.isError, false, created.text);
  const createdData = created.json();
  assert.equal(createdData.width, 8669);
  assert.equal(createdData.depth, 14015);
  assert.ok(createdData.id);
  assert.ok(createdData.venueVersionId);

  // 6. save_venue_version checks optimistic concurrency and publishes a new version
  const conflict = await callTool(writeToken, 'save_venue_version', {
    venueId: createdData.id,
    expectedVersionId: randomUUID(),
    geometry: candidateGeometry,
  });
  assert.equal(conflict.isError, true);
  assert.match(conflict.text, /conflict/i);

  const updatedGeom = { ...candidateGeometry, ceilingHeight: 4200 };
  const saved = await callTool(writeToken, 'save_venue_version', {
    venueId: createdData.id,
    expectedVersionId: createdData.venueVersionId,
    geometry: updatedGeom,
  });
  assert.equal(saved.isError, false, saved.text);
  const savedData = saved.json();
  assert.notEqual(savedData.venueVersionId, createdData.venueVersionId);
  assert.equal(savedData.previousVersionId, createdData.venueVersionId);
  assert.equal(savedData.venue.ceilingHeight, 4200);

  // Old version is still retrievable by venueVersionId
  const oldRead = await callTool(readToken, 'get_venue_geometry', {
    venueId: createdData.id,
    venueVersionId: createdData.venueVersionId,
  });
  assert.equal(oldRead.isError, false, oldRead.text);
  assert.equal(oldRead.json().venue.ceilingHeight, 3933);

  // 7. rename_venue updates name
  const renamed = await callTool(writeToken, 'rename_venue', {
    venueId: createdData.id,
    name: 'Honigfabrik Wilhelmsburg',
  });
  assert.equal(renamed.isError, false, renamed.text);
  assert.equal(renamed.json().name, 'Honigfabrik Wilhelmsburg');
});


