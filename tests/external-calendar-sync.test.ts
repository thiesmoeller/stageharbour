import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPushEventsForExternalCalendar,
  parseExternalCalendarConfigInput,
  reconcilePullFromExternalCalendar,
  SH_EVENT_PREFIX,
  type ExternalCalendarPerson,
} from '../src/shared/externalCalendarSync.js';
import type { ManagementRecord } from '../src/shared/management.js';
import type { ScheduleEvent, ScheduleMember } from '../src/shared/schedule.js';

const ALLOWED = ['https://calendar.example.test'];

const remotePersons: ExternalCalendarPerson[] = [
  { id: 'ext-user-a', name: 'Member A', color: '#1eff00' },
  { id: 'ext-user-b', name: 'Member B', color: '#ff1100' },
];

test('parseExternalCalendarConfigInput enforces allowlist, normalizes URLs, and extracts #share= tokens', () => {
  assert.deepEqual(
    parseExternalCalendarConfigInput('https://calendar.example.test/', 'my-secret-token', ALLOWED),
    { baseUrl: 'https://calendar.example.test', token: 'my-secret-token' },
  );

  // Full share URL pasted into the URL field
  assert.deepEqual(
    parseExternalCalendarConfigInput('https://calendar.example.test/#share=abc_123-XYZ', undefined, ALLOWED),
    { baseUrl: 'https://calendar.example.test', token: 'abc_123-XYZ' },
  );

  // Full share URL pasted into the token field
  assert.deepEqual(
    parseExternalCalendarConfigInput('https://calendar.example.test', 'https://calendar.example.test/#share=tok_999', ALLOWED),
    { baseUrl: 'https://calendar.example.test', token: 'tok_999' },
  );

  // Reject unallowlisted / SSRF origins, non-http(s), credentials, and query strings
  assert.throws(() => parseExternalCalendarConfigInput('http://169.254.169.254/latest/meta-data', 'tok', ALLOWED));
  assert.throws(() => parseExternalCalendarConfigInput('http://127.0.0.1:5432', 'tok', ALLOWED));
  assert.throws(() => parseExternalCalendarConfigInput('https://evil.example.test', 'tok', ALLOWED));
  assert.throws(() => parseExternalCalendarConfigInput('ftp://calendar.example.test', 'tok', ALLOWED));
  assert.throws(() => parseExternalCalendarConfigInput('https://user:pass@calendar.example.test', 'tok', ALLOWED));
  assert.throws(() => parseExternalCalendarConfigInput('https://calendar.example.test/?a=1', 'tok', ALLOWED));
});

test('reconcilePullFromExternalCalendar maps opaque user IDs to real names/colors, ignores sh-* echoes, and keeps manual events', () => {
  const existingMembers: ScheduleMember[] = [
    { id: 'm-alex', name: 'Alex', color: '#2563eb' },
  ];
  const existingEvents: ScheduleEvent[] = [
    {
      id: 'evt-local-build',
      eventType: 'aufbautermin',
      title: 'Bühnenaufbau',
      allDay: false,
      start: '2026-11-10T09:00:00',
      end: '2026-11-10T14:00:00',
      source: 'manual',
    },
  ];
  const remoteEvents = [
    {
      id: '1752864093314',
      title: '',
      start: '2026-11-12',
      end: '2026-11-15',
      allDay: true,
      person: 'ext-user-a',
      eventType: 'nicht_da',
      comment: 'Urlaub',
    },
    // Legacy single-day all-day event where end === start
    {
      id: '1752864169908',
      title: '',
      start: '2026-11-20',
      end: '2026-11-20',
      allDay: true,
      person: 'ext-user-b',
      eventType: 'nicht_da',
    },
    // Echo of a StageHarbour-pushed event — must be ignored on pull
    {
      id: `${SH_EVENT_PREFIX}evt-local-build`,
      title: '[Aufbau] Bühnenaufbau',
      start: '2026-11-10T09:00:00',
      end: '2026-11-10T14:00:00',
      allDay: false,
      eventType: 'probentermin',
    },
  ];

  const first = reconcilePullFromExternalCalendar(existingMembers, existingEvents, remotePersons, remoteEvents);
  assert.equal(first.changed, true);
  assert.equal(first.pulledCount, 2);
  assert.equal(first.skippedCount, 0);

  assert.deepEqual(
    first.members.map(m => ({ id: m.id, name: m.name, color: m.color })),
    [
      { id: 'm-alex', name: 'Alex', color: '#2563eb' },
      { id: 'ext-user-a', name: 'Member A', color: '#1eff00' },
      { id: 'ext-user-b', name: 'Member B', color: '#ff1100' },
    ],
  );

  assert.equal(first.events.length, 3);
  const memberBAbsence = first.events.find(e => e.id === '1752864169908');
  assert.equal(memberBAbsence?.end, '2026-11-21');
  assert.equal(memberBAbsence?.personId, 'ext-user-b');
  assert.equal(memberBAbsence?.source, 'termin_planer');

  // Second pull with identical data is a no-op
  const second = reconcilePullFromExternalCalendar(first.members, first.events, remotePersons, remoteEvents);
  assert.equal(second.changed, false);
});

test('buildPushEventsForExternalCalendar pushes truck/travel sessions as probentermin with [Fahrt] prefix and preserves remote events', () => {
  const productionId = '11111111-1111-4111-8111-111111111111';
  const managementRecords: ManagementRecord[] = [
    {
      id: '22222222-2222-4222-8222-222222222222',
      kind: 'session',
      revision: 1,
      productionId,
      title: 'LKW abholen',
      type: 'travel',
      allDay: false,
      start: '2026-11-18T08:00:00',
      end: '2026-11-18T10:30:00',
      location: 'Sixt Altona',
      invitations: [],
      resourceIds: [],
      taskIds: [],
      skills: [],
      headcount: 1,
      notes: '',
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      kind: 'session',
      revision: 1,
      productionId,
      title: 'Durchlaufprobe',
      type: 'rehearsal',
      allDay: false,
      start: '2026-11-19T18:00:00',
      end: '2026-11-19T21:00:00',
      location: '',
      invitations: [],
      resourceIds: [],
      taskIds: [],
      skills: [],
      headcount: 1,
      notes: '',
    },
  ];

  const remoteEvents = [
    {
      id: '1752864093314',
      title: '',
      start: '2026-11-12',
      end: '2026-11-15',
      allDay: true,
      person: 'ext-user-a',
      eventType: 'nicht_da',
    },
  ];

  const push1 = buildPushEventsForExternalCalendar([], managementRecords, remotePersons, remoteEvents);
  assert.equal(push1.changed, true);
  assert.equal(push1.pushedCount, 2);
  assert.equal(push1.events.length, 3);

  const pushed = push1.events as Array<{ id: string; eventType: string; title: string; location?: string }>;
  assert.equal(pushed[0]?.id, '1752864093314');
  const truck = pushed.find(e => e.id === 'sh-managed-22222222-2222-4222-8222-222222222222');
  assert.equal(truck?.eventType, 'probentermin');
  assert.equal(truck?.title, '[Fahrt] LKW abholen');
  assert.equal(truck?.location, 'Sixt Altona');
  const rehearsal = pushed.find(e => e.id === 'sh-managed-33333333-3333-4333-8333-333333333333');
  assert.equal(rehearsal?.eventType, 'probentermin');
  assert.equal(rehearsal?.title, 'Durchlaufprobe');

  const push2 = buildPushEventsForExternalCalendar([], managementRecords, remotePersons, push1.events);
  assert.equal(push2.changed, false);
});
