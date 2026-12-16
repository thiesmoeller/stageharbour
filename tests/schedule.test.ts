import assert from 'node:assert/strict';
import test from 'node:test';
import { samplePlan } from '../src/client/productionPlanning/sample.js';
import {
  berlinInstant, exportScheduleIcs, findAvailabilityConflicts, findHolidayOverlaps,
  HAMBURG_HOLIDAYS, importTerminPlanerJson, projectBookingEvents, scheduleEventSchema,
  type ScheduleEvent, type ScheduleMember,
} from '../src/shared/schedule.js';

const members: ScheduleMember[] = [
  { id: 'ada', name: 'Ada', color: '#c96a5b' },
  { id: 'ben', name: 'Ben', color: '#4d82b8' },
  { id: 'cleo', name: 'Cleo', color: '#4f9a6b' },
];

test('berlinInstant resolves winter/summer times and rejects DST gaps and folds', () => {
  // Winter CET (+01:00)
  assert.equal(berlinInstant('2027-02-20T19:30:00').toISOString(), '2027-02-20T18:30:00.000Z');
  // Summer CEST (+02:00)
  assert.equal(berlinInstant('2027-06-05T19:30:00').toISOString(), '2027-06-05T17:30:00.000Z');
  // Spring-forward gap in Europe/Berlin (2027-03-28 02:30 does not exist)
  assert.throws(() => berlinInstant('2027-03-28T02:30:00'), /DST/);
  // Autumn-fallback fold in Europe/Berlin (2027-10-31 02:30 happens twice)
  assert.throws(() => berlinInstant('2027-10-31T02:30:00'), /DST/);
});

test('scheduleEventSchema validates nicht_da person requirement and date bounds', () => {
  assert.equal(scheduleEventSchema.safeParse({
    id: 'e1', eventType: 'nicht_da', title: 'Urlaub', allDay: true,
    start: '2027-02-20', end: '2027-02-22',
  }).success, false);

  assert.equal(scheduleEventSchema.safeParse({
    id: 'e2', eventType: 'nicht_da', title: 'Urlaub', allDay: true,
    start: '2027-02-20', end: '2027-02-20', personId: 'ada',
  }).success, false);

  assert.equal(scheduleEventSchema.safeParse({
    id: 'e3', eventType: 'probentermin', title: 'Generalprobe', allDay: false,
    start: '2027-02-18T18:30:00', end: '2027-02-18T21:30:00',
  }).success, true);
});

test('projectBookingEvents turns confirmed bookings into auffuehrung and options into auffuehrung_plan', () => {
  const plan = samplePlan('Beispielproduktion');
  plan.bookings.push({
    ...plan.bookings[0]!,
    id: 'cancelled-booking',
    label: 'Abgesagt',
    status: 'cancelled',
  });
  const projected = projectBookingEvents(plan, 'prod-1');
  assert.equal(projected.length, 2);

  const feb = projected.find(e => e.start === '2027-02-20');
  assert.ok(feb);
  assert.equal(feb.eventType, 'auffuehrung');
  assert.match(feb.title, /\(2×\)/);
  assert.equal(feb.location, 'Saal A');
  assert.equal(feb.source, 'booking');

  const jun = projected.find(e => e.start === '2027-06-05');
  assert.ok(jun);
  assert.equal(jun.eventType, 'auffuehrung_plan');
  assert.equal(jun.location, 'Saal B');
});

test('findAvailabilityConflicts detects multi-day absences overlapping show or rehearsal dates', () => {
  const events: ScheduleEvent[] = [
    {
      id: 'vac-ada', eventType: 'nicht_da', title: 'Ada nicht da', allDay: true,
      start: '2027-06-03', end: '2027-06-08', personId: 'ada', comment: 'Familienurlaub',
    },
    {
      id: 'vac-ben', eventType: 'nicht_da', title: 'Ben nicht da', allDay: true,
      start: '2027-06-10', end: '2027-06-12', personId: 'ben',
    },
  ];
  const conflicts = findAvailabilityConflicts(events, members, {
    start: '2027-06-05', end: '2027-06-06', allDay: true,
  });
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0]!.memberName, 'Ada');
  assert.equal(conflicts[0]!.comment, 'Familienurlaub');

  // Non-overlapping date has zero conflicts
  assert.equal(findAvailabilityConflicts(events, members, {
    start: '2027-02-20', end: '2027-02-21', allDay: true,
  }).length, 0);
});

test('findHolidayOverlaps detects Hamburg school and public holidays', () => {
  const overlaps = findHolidayOverlaps(HAMBURG_HOLIDAYS, {
    start: '2027-03-04', end: '2027-03-05', allDay: true,
  });
  assert.equal(overlaps.length, 1);
  assert.match(overlaps[0]!.name, /Frühjahrsferien/);
});

test('importTerminPlanerJson migrates legacy calendar.json events and maps new people', () => {
  const legacy = {
    version: 4,
    events: [
      { id: 'tp-1', eventType: 'nicht_da', person: 'Dani', title: 'Dani Urlaub', allDay: true, start: '2027-02-19', end: '2027-02-21' },
      { id: 'tp-2', eventType: 'probentermin', title: 'Durchlaufprobe', allDay: false, start: '2027-02-15T19:00:00', end: '2027-02-15T21:30:00', location: 'Proberaum' },
      { id: 'bad-1', eventType: 'unknown_type', allDay: true, start: '2027-02-01', end: '2027-02-02' },
    ],
  };
  const imported = importTerminPlanerJson(legacy, members);
  assert.equal(imported.importedCount, 2);
  assert.equal(imported.skippedCount, 1);
  assert.equal(imported.members.some(m => m.name === 'Dani'), true);
  assert.equal(imported.events[0]!.personId, 'Dani');
  assert.equal(imported.events[1]!.location, 'Proberaum');
});

test('exportScheduleIcs excludes private nicht_da events by default and emits valid VEVENTs', () => {
  const events: ScheduleEvent[] = [
    { id: 'u1', eventType: 'nicht_da', title: 'Ada nicht da', allDay: true, start: '2027-02-10', end: '2027-02-12', personId: 'ada' },
    { id: 'p1', eventType: 'probentermin', title: 'Generalprobe', allDay: false, start: '2027-02-18T19:00:00', end: '2027-02-18T21:30:00', location: 'Saal A' },
    { id: 'b1', eventType: 'aufbautermin', title: 'Aufbau & LKW', allDay: true, start: '2027-02-19', end: '2027-02-20', location: 'Saal A' },
  ];
  const ics = exportScheduleIcs(events, { now: new Date('2027-01-01T12:00:00Z') });
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.doesNotMatch(ics, /Ada nicht da/);
  assert.match(ics, /SUMMARY:Generalprobe/);
  assert.match(ics, /DTSTART:20270218T180000Z/);
  assert.match(ics, /SUMMARY:Aufbau & LKW/);
  assert.match(ics, /DTSTART;VALUE=DATE:20270219/);
  assert.match(ics, /END:VCALENDAR/);
});

test('holiday import handles multi-day breaks, unfolded names and skips duplicate, invalid, timed and repeating dates', async () => {
  const { importHolidayIcs } = await import('../src/client/schedule/holidayImport.js');
  const date = 'DTSTART;VALUE=DATE:20270220';
  const event = (fields: string) => 'BEGIN:VEVENT\r\nSUMMARY:Winter\\, school\r\n  break\r\n' + fields + '\r\nEND:VEVENT';
  const file = ['BEGIN:VCALENDAR', 'VERSION:2.0',
    event(date + '\r\nDTEND;VALUE=DATE:20270224'),
    event(date + '\r\nDURATION:P4D'),
    event('DTSTART;VALUE=DATE:20270401'),
    event('DTSTART;VALUE=DATE:20270230'),
    event('DTSTART:20270220T100000Z'),
    event(date + '\r\nRRULE:FREQ=YEARLY'),
    event(date + '\r\nSTATUS:CANCELLED'),
    event(date + '\r\nDTEND;VALUE=DATE:20270219'),
    'END:VCALENDAR'].join('\r\n');
  const { holidays, skipped } = importHolidayIcs(file, 'school');
  assert.equal(skipped, 6);
  assert.deepEqual(holidays.map(({ name, start, end, kind }) => ({ name, start, end, kind })), [
    { name: 'Winter, school break', start: '2027-02-20', end: '2027-02-24', kind: 'school' },
    { name: 'Winter, school break', start: '2027-04-01', end: '2027-04-02', kind: 'school' },
  ]);
  assert.throws(() => importHolidayIcs('not a calendar', 'public'));
});
