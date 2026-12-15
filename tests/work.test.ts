import assert from 'node:assert/strict';
import test from 'node:test';
import { blankTask, newRow, type Row } from '../src/shared/management.js';
import type { SchedulePayload } from '../src/shared/schedule.js';
import { isOverdue, openRequirements, readyWork, sessionImpact, staffing, suggestDates, suggestPeople } from '../src/shared/work.js';

const productionId = crypto.randomUUID();
const crew = ['Lee', 'Kim', 'Chris', 'Jan', 'Sam'].map((name, i): Row<'person'> => ({
  ...newRow(), kind: 'person', name, scheduleMemberId: name, skills: i === 3 ? ['Paint'] : ['Joinery'],
}));
const build: Row<'session'> = {
  ...newRow(), productionId, kind: 'session', title: 'Build door walls', type: 'workshop', location: 'Yard',
  start: '2027-01-16T09:00:00', end: '2027-01-16T12:00:00', allDay: false, taskIds: [], notes: '',
  headcount: 4, skills: ['paint', 'joinery'], resourceIds: [crypto.randomUUID()],
  invitations: crew.map(({ id }, index) => ({ personId: id, reply: index < 3 ? 'confirmed' : index === 3 ? 'invited' : 'declined' })),
};

test('a pending painter and a decline leave one vacancy and one missing skill', () => {
  const result = staffing(build, crew);
  assert.equal(result.vacancies, 1);
  assert.deepEqual(result.missingSkills, ['paint']);
  assert.deepEqual(result.confirmed, crew.slice(0, 3).map(p => p.id));
});

const walls = { ...blankTask(productionId), title: 'Assemble walls', effortHours: 9 };
const finish = { ...blankTask(productionId), title: 'Paint walls', requires: [walls.id] };

test('an unfinished milestone names cancelled prerequisites through other jobs', () => {
  const trial: Row<'milestone'> = { ...newRow(), kind: 'milestone', productionId, title: 'Trial', date: '2027-02-06', requires: [finish.id] };
  const cancel = { ...walls, state: 'cancelled' as const, due: '2027-01-01' };
  const check = { ...finish, due: '2027-01-30' };
  assert.deepEqual(openRequirements(trial, [cancel, check]).tasks.map(t => t.title), ['Paint walls', 'Assemble walls']);
  assert.equal(isOverdue(cancel, trial.date), false);
  assert.equal(isOverdue(check, trial.date), true);
  assert.equal(isOverdue(check, check.due), false);
});

test('a late order blocks the walls, leaving other ready work for the same production', () => {
  const order: Row<'supply'> = {
    ...newRow(), kind: 'supply', productionId, supplier: '', quantity: 1, title: 'Hinges', status: 'ordered',
    expected: '2027-01-11', notes: '', taskIds: [walls.id], returnRequired: false,
  };
  const posters = { ...blankTask(productionId), title: 'Posters' };
  const records = [order, walls, finish, posters, blankTask(crypto.randomUUID())];
  assert.deepEqual(readyWork(build, records), [posters]);
  order.status = 'received';
  assert.deepEqual(readyWork(build, records), [walls, posters]);
  assert.equal(walls.state, 'open');
});

const schedule: SchedulePayload = {
  members: crew.map(p => ({ id: p.scheduleMemberId!, name: p.name, color: '#338888' })), version: 1,
  events: [
    { id: 'later', title: 'After shift', eventType: 'nicht_da', personId: 'Kim', allDay: false, start: build.end, end: '2027-01-16T18:00:00' },
    { id: 'away', title: 'Away', eventType: 'nicht_da', personId: 'Lee', allDay: true, start: '2027-01-16', end: '2027-01-17' },
  ],
};
const tour = {
  ...build, ...newRow(), title: 'Transport', productionId: crypto.randomUUID(), invitations: build.invitations.slice(1),
};

test('a session checks people and resources across productions, respecting exact end times', () => {
  const { conflicts } = sessionImpact(build, [build, tour, ...crew], schedule);
  assert.deepEqual(conflicts.map(c => c.title).sort(), ['Away', 'Transport', 'Transport', 'Transport']);
  assert.ok(conflicts.some(c => c.resourceId === build.resourceIds[0]));
  assert.ok(!conflicts.some(c => c.personId === crew[3]!.id));
});

test('date and person suggestions explain feasibility and never change reservations or count candidates as confirmed', () => {
  const shift = { ...build, invitations: build.invitations.slice(0, 1), taskIds: [walls.id] };
  const records = [shift, tour, ...crew, walls];
  const before = structuredClone(records);
  const holidays = [{id: 'bank', kind: 'public' as const, name: 'Holiday', start: '2027-01-17', end: '2027-01-18'}];
  const dates = suggestDates(shift, records, schedule, holidays);
  assert.equal(dates[0]!.start, '2027-01-18T09:00:00');
  assert.equal(dates[0]!.effortHours, 9);
  assert.equal(dates[0]!.capacityHours, 12);
  assert.equal(dates.find(d => d.start === shift.start)?.blocked, true);
  assert.equal(dates.find(d => d.start.startsWith('2027-01-17'))?.blocked, false);
  assert.equal(suggestPeople(shift, records, schedule)[0]?.person.name, 'Jan');
  assert.deepEqual(records, before);
  assert.equal(staffing(shift, crew).vacancies, 3);
});

test('days across clock changes preserve wall times and skip nonexistent times', () => {
  const shift = { ...build, start: '2027-03-27T02:30:00', end: '2027-03-27T05:30:00' };
  const dates = suggestDates(shift, crew, schedule);
  assert.equal(dates.length, 13);
  assert.ok(!dates.some(day => day.start.startsWith('2027-03-28')));
  assert.ok(dates.some(day => day.start === '2027-03-29T02:30:00'));
});

test('cancelled bookings release the vehicle and confirmed crew even for a performance-specific call', () => {
  const booking: Row<'booking'> = {
    ...newRow(), kind: 'booking', productionId: tour.productionId, title: 'Tour', venueName: 'East',
    status: 'cancelled', technical: 'open', access: '', equipment: '', staffing: '', parking: '', loadIn: '',
    loadOut: '', settlement: 'pending', delivered: false, returned: false, retrospective: '', closed: false,
  };
  const show: Row<'performance'> = {
    ...newRow(), kind: 'performance', bookingId: booking.id, productionId: booking.productionId, title: 'Matinee',
    allDay: false, start: build.start, end: build.end, location: '', crewCall: '', runningOrder: '', delivered: false,
  };
  const call = { ...tour, performanceId: show.id };
  const records = [booking, show, call, build, ...crew];
  assert.deepEqual(sessionImpact(build, records, schedule).conflicts.map(c => c.title), ['Away']);
  booking.status = 'confirmed';
  const reassigned = { ...build, resourceIds: [], invitations: [build.invitations[3]!] };
  assert.deepEqual(sessionImpact(reassigned, records, schedule).conflicts, []);
});
