import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { createApp } from '../../src/server/app.js';
import { account, membership, production, user } from '../../src/server/db/schema.js';
import { bootstrapAdministrator } from '../../src/server/identity/bootstrap.js';
import { testAdministrator, testDatabase } from '../helpers/database.js';

interface FakeRemoteState {
  token: string;
  persons: Array<{ id: string; name: string; color: string }>;
  version: number;
  events: Array<Record<string, unknown>>;
  postCount: number;
  conflictOnce: boolean;
  sawRedirectError: boolean;
}

const ALLOWED_ORIGIN = 'https://calendar.example.test';

function createFakeExternalCalendarFetch(state: FakeRemoteState): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (init?.redirect === 'error') state.sawRedirectError = true;
    const headers = new Headers(init?.headers);
    if (headers.get('authorization') !== `Bearer ${state.token}`) {
      return new Response(JSON.stringify({ error: 'Freigabe ungültig oder widerrufen.' }), { status: 401 });
    }

    if (url.endsWith('/api/shared/persons') && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify(state.persons), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (url.endsWith('/api/shared/calendar') && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify({ version: state.version, events: state.events }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (url.endsWith('/api/shared/calendar') && init?.method === 'POST') {
      state.postCount++;
      const body = JSON.parse(String(init.body)) as { version: number; events: Array<Record<string, unknown>> };
      if (state.conflictOnce) {
        state.conflictOnce = false;
        state.version += 1;
        state.events.push({
          id: 'remote-concurrent-1',
          eventType: 'nicht_da',
          title: 'Spontan weg',
          allDay: true,
          start: '2026-12-01',
          end: '2026-12-02',
          person: state.persons[1]!.id,
        });
        return new Response(JSON.stringify({ code: 'VERSION_CONFLICT', currentVersion: state.version }), { status: 409 });
      }
      if (body.version !== state.version) {
        return new Response(JSON.stringify({ code: 'VERSION_CONFLICT', currentVersion: state.version }), { status: 409 });
      }
      state.version += 1;
      state.events = body.events;
      return new Response(JSON.stringify({ success: true, version: state.version }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  }) as typeof fetch;
}

let fixture: Awaited<ReturnType<typeof testDatabase>>;
let disabledApp: Awaited<ReturnType<typeof createApp>>;
let enabledApp: Awaited<ReturnType<typeof createApp>>;
let base: string;
let disabledAdminHeaders: { cookie: string; origin: string };
let adminHeaders: { cookie: string; origin: string };
let editorHeaders: { cookie: string; origin: string };
let remoteState: FakeRemoteState;

async function loginAs(app: Awaited<ReturnType<typeof createApp>>, email: string, password: string) {
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    payload: { email, password },
  });
  assert.equal(login.statusCode, 200, login.body);
  return {
    cookie: login.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
    origin: fixture.config.APP_ORIGIN,
  };
}

before(async () => {
  fixture = await testDatabase();
  await bootstrapAdministrator(fixture.db, fixture.config, testAdministrator);
  base = `/api/workspaces/${fixture.config.WORKSPACE_ID}`;

  remoteState = {
    token: 'test-ext-share-token-12345',
    persons: [
      { id: 'ext-user-a', name: 'Member A', color: '#1eff00' },
      { id: 'ext-user-b', name: 'Member B', color: '#ff1100' },
    ],
    version: 10,
    events: [
      {
        id: 'ext-evt-1',
        eventType: 'nicht_da',
        title: 'Urlaub',
        allDay: true,
        start: '2026-11-12',
        end: '2026-11-15',
        person: 'ext-user-a',
      },
    ],
    postCount: 0,
    conflictOnce: false,
    sawRedirectError: false,
  };

  // Default config has EXTERNAL_CALENDAR_ALLOWED_ORIGINS = [] (feature disabled)
  disabledApp = await createApp(fixture.db, fixture.config);
  disabledAdminHeaders = await loginAs(disabledApp, testAdministrator.email, testAdministrator.password);

  // Opt-in config with explicit origin allowlist
  enabledApp = await createApp(
    fixture.db,
    { ...fixture.config, EXTERNAL_CALENDAR_ALLOWED_ORIGINS: [ALLOWED_ORIGIN] },
    { externalCalendarFetch: createFakeExternalCalendarFetch(remoteState) },
  );
  adminHeaders = await loginAs(enabledApp, testAdministrator.email, testAdministrator.password);

  const editorId = randomUUID();
  await fixture.db.insert(user).values({ id: editorId, email: 'sync-editor@example.test', name: 'Editor' });
  await fixture.db.insert(account).values({
    id: randomUUID(),
    userId: editorId,
    accountId: editorId,
    providerId: 'credential',
    password: await hashPassword(testAdministrator.password),
  });
  await fixture.db.insert(membership).values({
    workspaceId: fixture.config.WORKSPACE_ID,
    userId: editorId,
    role: 'editor',
  });
  editorHeaders = await loginAs(enabledApp, 'sync-editor@example.test', testAdministrator.password);
});

after(async () => {
  await disabledApp?.close();
  await enabledApp?.close();
  await fixture?.dispose();
});

test('external calendar sync is disabled by default when EXTERNAL_CALENDAR_ALLOWED_ORIGINS is empty', async () => {
  const status = await disabledApp.inject({ url: `${base}/schedule/external-calendar`, headers: disabledAdminHeaders });
  assert.equal(status.statusCode, 200, status.body);
  assert.equal(status.json().featureEnabled, false);
  assert.equal(status.json().configured, false);

  const put = await disabledApp.inject({
    method: 'PUT',
    url: `${base}/schedule/external-calendar`,
    headers: disabledAdminHeaders,
    payload: { baseUrl: ALLOWED_ORIGIN, token: remoteState.token },
  });
  assert.equal(put.statusCode, 403);

  const sync = await disabledApp.inject({
    method: 'POST',
    url: `${base}/schedule/external-calendar/sync`,
    headers: disabledAdminHeaders,
    payload: {},
  });
  assert.equal(sync.statusCode, 403);
});

test('two-way external calendar sync enforces origin allowlist, encrypts token, pulls absences, pushes truck sessions, and retries 409', async () => {
  const initial = await enabledApp.inject({ url: `${base}/schedule/external-calendar`, headers: adminHeaders });
  assert.equal(initial.statusCode, 200, initial.body);
  assert.equal(initial.json().featureEnabled, true);
  assert.equal(initial.json().configured, false);

  // SSRF attempt to non-allowlisted origin is rejected with 400
  const ssrf = await enabledApp.inject({
    method: 'PUT',
    url: `${base}/schedule/external-calendar`,
    headers: adminHeaders,
    payload: { baseUrl: 'http://169.254.169.254', token: remoteState.token },
  });
  assert.equal(ssrf.statusCode, 400);

  // Editors cannot save config (admin only)
  const forbidden = await enabledApp.inject({
    method: 'PUT',
    url: `${base}/schedule/external-calendar`,
    headers: editorHeaders,
    payload: { baseUrl: ALLOWED_ORIGIN, token: remoteState.token },
  });
  assert.equal(forbidden.statusCode, 403);

  // Admin saves config using a pasted #share=... URL for the allowlisted origin
  const saved = await enabledApp.inject({
    method: 'PUT',
    url: `${base}/schedule/external-calendar`,
    headers: adminHeaders,
    payload: { baseUrl: `${ALLOWED_ORIGIN}/#share=${remoteState.token}`, enabled: true },
  });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(saved.json().configured, true);
  assert.equal(saved.json().baseUrl, ALLOWED_ORIGIN);
  assert.equal(saved.json().hasToken, true);
  assert.equal(saved.body.includes(remoteState.token), false);

  // Create a production + a management travel session ("LKW abholen") in StageHarbour
  const prodId = randomUUID();
  await fixture.db.insert(production).values({
    id: prodId,
    workspaceId: fixture.config.WORKSPACE_ID,
    name: 'Herbsttour',
  });
  const truckSessionId = randomUUID();
  const mgmtPut = await enabledApp.inject({
    method: 'PUT',
    url: `${base}/management`,
    headers: adminHeaders,
    payload: {
      put: [{
        id: truckSessionId,
        kind: 'session',
        revision: 0,
        productionId: prodId,
        title: 'LKW abholen',
        type: 'travel',
        allDay: false,
        start: '2026-11-18T08:00:00',
        end: '2026-11-18T10:00:00',
        location: 'Sixt Altona',
        invitations: [],
        resourceIds: [],
        taskIds: [],
        skills: [],
        headcount: 1,
        notes: '',
      }],
      remove: [],
    },
  });
  assert.equal(mgmtPut.statusCode, 200, mgmtPut.body);

  // Simulate a 409 conflict on first push attempt to verify automatic retry preserves concurrent remote edits
  remoteState.conflictOnce = true;

  const synced = await enabledApp.inject({
    method: 'POST',
    url: `${base}/schedule/external-calendar/sync`,
    headers: editorHeaders,
    payload: {},
  });
  assert.equal(synced.statusCode, 200, synced.body);
  assert.equal(synced.json().pulledCount, 1);
  assert.equal(synced.json().pushedCount, 1);
  assert.equal(synced.json().status.lastStatus, 'ok');
  assert.equal(remoteState.sawRedirectError, true);

  // Verify StageHarbour schedule now contains Member A & their nicht_da event
  const schedule = await enabledApp.inject({ url: `${base}/schedule`, headers: adminHeaders });
  assert.equal(schedule.statusCode, 200);
  assert.equal(schedule.json().members.some((m: { name: string }) => m.name === 'Member A'), true);
  assert.equal(schedule.json().events.some((e: { id: string; source: string }) => e.id === 'ext-evt-1' && e.source === 'termin_planer'), true);

  // Verify remote calendar now contains: original ext-evt-1 + concurrent remote-concurrent-1 + pushed truck session
  assert.equal(remoteState.events.some(e => e.id === 'ext-evt-1'), true);
  assert.equal(remoteState.events.some(e => e.id === 'remote-concurrent-1'), true);
  const pushedTruck = remoteState.events.find(e => e.id === `sh-managed-${truckSessionId}`);
  assert.equal(pushedTruck?.eventType, 'probentermin');
  assert.equal(pushedTruck?.title, '[Fahrt] LKW abholen');

  // Second sync pulls the concurrent event and does NOT POST again since sh-* slice is unchanged
  const postsBefore = remoteState.postCount;
  const syncedAgain = await enabledApp.inject({
    method: 'POST',
    url: `${base}/schedule/external-calendar/sync`,
    headers: adminHeaders,
    payload: {},
  });
  assert.equal(syncedAgain.statusCode, 200, syncedAgain.body);
  assert.equal(syncedAgain.json().pulledCount, 2);
  assert.equal(remoteState.postCount, postsBefore);

  // Disconnect cleans up config
  const deleted = await enabledApp.inject({
    method: 'DELETE',
    url: `${base}/schedule/external-calendar`,
    headers: adminHeaders,
  });
  assert.equal(deleted.statusCode, 204);
  const afterDelete = await enabledApp.inject({ url: `${base}/schedule/external-calendar`, headers: adminHeaders });
  assert.equal(afterDelete.json().configured, false);
});
