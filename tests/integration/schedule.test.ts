import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { createApp } from '../../src/server/app.js';
import { account, membership, user, workspace } from '../../src/server/db/schema.js';
import { bootstrapAdministrator } from '../../src/server/identity/bootstrap.js';
import { testAdministrator, testDatabase } from '../helpers/database.js';

let fixture: Awaited<ReturnType<typeof testDatabase>>;
let app: Awaited<ReturnType<typeof createApp>>;
let base: string;
let adminHeaders: { cookie: string; origin: string };

async function loginAs(email: string, password: string) {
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
  app = await createApp(fixture.db, fixture.config);
  base = `/api/workspaces/${fixture.config.WORKSPACE_ID}`;
  adminHeaders = await loginAs(testAdministrator.email, testAdministrator.password);
});

after(async () => {
  await app?.close();
  await fixture?.dispose();
});

test('schedule GET/PUT persists members and events with optimistic concurrency', async () => {
  const initial = await app.inject({ url: `${base}/schedule`, headers: adminHeaders });
  assert.equal(initial.statusCode, 200, initial.body);
  assert.deepEqual(initial.json(), { version: 0, members: [], events: [], holidayCalendars: [] });

  const member = { id: 'm-anna', name: 'Anna', color: '#2563eb', role: 'Technik' };
  const rehearsal = {
    id: 'ev-probe-1',
    title: 'Generalprobe',
    eventType: 'probentermin',
    start: '2026-10-12T18:00:00',
    end: '2026-10-12T21:00:00',
    allDay: false,
    location: 'Probebühne Altona',
    comment: 'Licht einleuchten',
  };
  const unavailable = {
    id: 'ev-unavail-1',
    title: 'Urlaub',
    eventType: 'nicht_da',
    start: '2026-10-14',
    end: '2026-10-16',
    allDay: true,
    personId: member.id,
  };

  const holidayCalendars = [{ name: 'Local.ics', holidays: Array.from({ length: 180 }, (_, i) => ({
    id: `day-${i}`, name: `Regional festival ${i}`, kind: 'public', start: '2026-10-12', end: '2026-10-13',
  })) }];
  const firstSave = await app.inject({
    method: 'PUT',
    url: `${base}/schedule`,
    headers: adminHeaders,
    payload: { version: 0, members: [member], events: [rehearsal, unavailable], holidayCalendars },
  });
  assert.equal(firstSave.statusCode, 200, firstSave.body);
  assert.equal(firstSave.json().version, 1);

  const reloaded = await app.inject({ url: `${base}/schedule`, headers: adminHeaders });
  assert.equal(reloaded.statusCode, 200, reloaded.body);
  assert.equal(reloaded.json().version, 1);
  assert.deepEqual(reloaded.json().holidayCalendars, holidayCalendars);
  assert.equal(reloaded.json().members.length, 1);
  assert.equal(reloaded.json().events.length, 2);

  // Stale version must fail with 409 Conflict
  const stale = await app.inject({
    method: 'PUT',
    url: `${base}/schedule`,
    headers: adminHeaders,
    payload: { version: 0, members: [member], events: [rehearsal] },
  });
  assert.equal(stale.statusCode, 409, stale.body);

  // Current version succeeds and increments to 2
  const setup = {
    id: 'ev-aufbau-1',
    title: 'Aufbau Hauptbühne',
    eventType: 'aufbautermin',
    start: '2026-10-13T09:00:00',
    end: '2026-10-13T14:00:00',
    allDay: false,
  };
  const secondSave = await app.inject({
    method: 'PUT',
    url: `${base}/schedule`,
    headers: adminHeaders,
    payload: { version: 1, members: [member], events: [rehearsal, unavailable, setup] },
  });
  assert.equal(secondSave.statusCode, 200, secondSave.body);
  assert.equal(secondSave.json().version, 2);
  assert.deepEqual(secondSave.json().holidayCalendars, holidayCalendars);
});

test('calendar subscription feeds serve RFC 5545 ICS without auth and stop working after revoke', async () => {
  const createDefaultFeed = await app.inject({
    method: 'POST',
    url: `${base}/schedule/feeds`,
    headers: adminHeaders,
    payload: { label: 'Ensemble Apple Calendar' },
  });
  assert.equal(createDefaultFeed.statusCode, 201, createDefaultFeed.body);
  const defaultFeed = createDefaultFeed.json();
  assert.equal(defaultFeed.label, 'Ensemble Apple Calendar');
  assert.equal(defaultFeed.includeUnavailable, false);
  assert.match(defaultFeed.feedPath, /^\/api\/schedule\/feeds\/[A-Za-z0-9_-]{20,128}\.ics$/);

  const createFullFeed = await app.inject({
    method: 'POST',
    url: `${base}/schedule/feeds`,
    headers: adminHeaders,
    payload: { label: 'Dispo inkl. Abwesenheiten', includeUnavailable: true },
  });
  assert.equal(createFullFeed.statusCode, 201, createFullFeed.body);
  const fullFeed = createFullFeed.json();
  assert.equal(fullFeed.includeUnavailable, true);

  // List active feeds does not expose token or tokenHash
  const list = await app.inject({ url: `${base}/schedule/feeds`, headers: adminHeaders });
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.json().feeds.length, 2);
  for (const item of list.json().feeds) {
    assert.equal('token' in item, false);
    assert.equal('tokenHash' in item, false);
    assert.equal('feedPath' in item, false);
  }

  // Unauthenticated default feed excludes nicht_da and includes probentermin + aufbautermin
  const defaultIcs = await app.inject({ url: defaultFeed.feedPath });
  assert.equal(defaultIcs.statusCode, 200, defaultIcs.body);
  assert.match(String(defaultIcs.headers['content-type']), /^text\/calendar;\s*charset=utf-8/i);
  assert.match(String(defaultIcs.headers['cache-control']), /no-store/);
  assert.match(defaultIcs.body, /BEGIN:VCALENDAR/);
  assert.match(defaultIcs.body, /Generalprobe/);
  assert.match(defaultIcs.body, /Aufbau Hauptbühne/);
  assert.doesNotMatch(defaultIcs.body, /Urlaub|Regional festival/);

  // Unauthenticated full feed includes nicht_da
  const fullIcs = await app.inject({ url: fullFeed.feedPath });
  assert.equal(fullIcs.statusCode, 200, fullIcs.body);
  assert.match(fullIcs.body, /Urlaub/);

  // Revoking the default feed returns 204 and immediately returns 404 on the .ics URL
  const revoked = await app.inject({
    method: 'DELETE',
    url: `${base}/schedule/feeds/${defaultFeed.id}`,
    headers: adminHeaders,
  });
  assert.equal(revoked.statusCode, 204, revoked.body);

  const afterRevoke = await app.inject({ url: defaultFeed.feedPath });
  assert.equal(afterRevoke.statusCode, 404);

  const listAfter = await app.inject({ url: `${base}/schedule/feeds`, headers: adminHeaders });
  assert.equal(listAfter.statusCode, 200);
  assert.equal(listAfter.json().feeds.length, 1);
  assert.equal(listAfter.json().feeds[0].id, fullFeed.id);
});

test('viewers can read schedule but cannot edit or manage feeds, and workspaces are isolated', async () => {
  const viewerId = randomUUID();
  await fixture.db.insert(user).values({ id: viewerId, email: 'schedule-viewer@example.test', name: 'Viewer' });
  await fixture.db.insert(account).values({
    id: randomUUID(),
    userId: viewerId,
    accountId: viewerId,
    providerId: 'credential',
    password: await hashPassword(testAdministrator.password),
  });
  await fixture.db.insert(membership).values({
    workspaceId: fixture.config.WORKSPACE_ID,
    userId: viewerId,
    role: 'viewer',
  });
  const viewerHeaders = await loginAs('schedule-viewer@example.test', testAdministrator.password);

  const read = await app.inject({ url: `${base}/schedule`, headers: viewerHeaders });
  assert.equal(read.statusCode, 200, read.body);

  const write = await app.inject({
    method: 'PUT',
    url: `${base}/schedule`,
    headers: viewerHeaders,
    payload: { version: read.json().version, members: [], events: [] },
  });
  assert.equal(write.statusCode, 403);

  const listFeeds = await app.inject({ url: `${base}/schedule/feeds`, headers: viewerHeaders });
  assert.equal(listFeeds.statusCode, 403);

  const createFeed = await app.inject({
    method: 'POST',
    url: `${base}/schedule/feeds`,
    headers: viewerHeaders,
    payload: { label: 'Unauthorized' },
  });
  assert.equal(createFeed.statusCode, 403);

  // Another workspace is isolated (admin is not a member of otherWorkspaceId)
  const otherWorkspaceId = randomUUID();
  await fixture.db.insert(workspace).values({ id: otherWorkspaceId, name: 'Other Theatre' });
  const crossWs = await app.inject({
    url: `/api/workspaces/${otherWorkspaceId}/schedule`,
    headers: adminHeaders,
  });
  assert.equal(crossWs.statusCode, 404);
});
