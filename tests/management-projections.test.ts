import test from 'node:test';
import assert from 'node:assert/strict';
import { blankTask, newRow, type Row } from '../src/shared/management.js';
import { projectManagement } from '../src/shared/managementCalendar.js';
import { exportScheduleIcs } from '../src/shared/schedule.js';

const productionId = crypto.randomUUID();
const booking: Row<'booking'> = { ...newRow(), kind: 'booking', productionId, title: 'Winter tour', venueName: 'North Hall',
  status: 'confirmed', technical: 'open', access: 'confidential', equipment: '', staffing: '', parking: '', loadIn: '', loadOut: '',
  settlement: 'pending', delivered: false, returned: false, closed: false, retrospective: '' };
const show: Row<'performance'> = { ...newRow(), kind: 'performance', productionId, bookingId: booking.id, title: 'Matinée',
  start: '2027-02-20T14:00:00', end: '2027-02-20T16:30:00', allDay: false, location: 'Stage', crewCall: '', runningOrder: 'internal only', delivered: false };

test('same-day performances retain distinct calendar identities through moves and cancellation', () => {
  const evening = { ...show, ...newRow(), start: '2027-02-20T19:00:00', end: '2027-02-20T21:30:00' };
  const events = projectManagement([booking, show, evening]);
  assert.equal(new Set(events.map(e => e.id)).size, 2);
  assert.equal(projectManagement([booking, { ...show, start: '2027-02-20T13:00:00' }])[0]!.id, events[0]!.id);
  assert.equal(projectManagement([{ ...booking, status: 'cancelled' }, show]).length, 0);
  const ics = exportScheduleIcs(events);
  assert.match(ics, /DTSTART:20270220T130000Z/);
  assert.doesNotMatch(ics, /internal only|confidential/);
});

test('team feeds include work sessions without invitation details or deadline overlays', () => {
  const task = { ...blankTask(productionId), title: 'Secret deadline', due: '2027-02-01' };
  const session: Row<'session'> = { ...newRow(), productionId, kind: 'session', title: 'Workshop', type: 'workshop',
    start: '2027-01-03', end: '2027-01-04', allDay: true, location: 'Workshop A', taskIds: [task.id], resourceIds: [],
    headcount: 2, skills: [], invitations: [], notes: 'Do not publish' };
  assert.equal(projectManagement([task, session], true).length, 2);
  const feed = exportScheduleIcs(projectManagement([task, session]));
  assert.match(feed, /Workshop A/);
  assert.doesNotMatch(feed, /Secret deadline|Do not publish/);
});
