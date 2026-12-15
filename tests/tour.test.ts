import assert from 'node:assert/strict';
import test from 'node:test';
import { blankTask, newRow, type Row } from '../src/shared/management.js';
import {
  affectedBookingCalls, affectedPerformanceCalls, bookingCloseoutIssues, bookingCommitments, bookingPerformances,
  bookingQuestions, contactsForVenue, overlappingPerformances, tourReviewTask,
} from '../src/shared/tour.js';

const productionId = crypto.randomUUID();
const showDate = '2027-02-18';

function booking(title = 'First stop'): Row<'booking'> {
  return { ...newRow(), kind: 'booking', productionId, title, venueName: title, status: 'confirmed',
    technical: 'open', access: '', equipment: '', staffing: '', parking: '', loadIn: '', loadOut: '',
    settlement: 'pending', delivered: false, returned: false, retrospective: '', closed: false };
}

function performance(stop: Row<'booking'>, title: string, start: string, end: string): Row<'performance'> {
  return { ...newRow(), kind: 'performance', productionId, bookingId: stop.id, title, allDay: false,
    start: `${showDate}T${start}:00`, end: `${showDate}T${end}:00`, crewCall: '', runningOrder: '',
    location: stop.venueName, delivered: false };
}

function session(scope: Row<'booking'> | Row<'performance'>, type: Row<'session'>['type']): Row<'session'> {
  return { ...newRow(), kind: 'session', productionId, type, taskIds: [], resourceIds: [], skills: [],
    headcount: 1, allDay: false, start: `${showDate}T10:00:00`, end: `${showDate}T11:00:00`,
    title: type, location: '', notes: '', invitations: [],
    ...(scope.kind === 'booking' ? { bookingId: scope.id } : { performanceId: scope.id }) };
}

test('one booking retains both performances and their separate crew calls on the same day', () => {
  const stop = booking();
  const matinee = performance(stop, 'Matinée', '14:00', '16:00');
  const evening = performance(stop, 'Evening', '19:00', '21:00');
  const matineeCall = session(matinee, 'performance');
  const eveningCall = session(evening, 'performance');
  const records = [stop, evening, matinee, matineeCall, eveningCall];
  assert.deepEqual(bookingPerformances(records, stop.id).map(show => show.id), [matinee.id, evening.id]);
  assert.deepEqual(affectedPerformanceCalls(evening, { ...evening, start: `${showDate}T20:00:00` }, records), [eveningCall]);
  assert.deepEqual(affectedPerformanceCalls(evening, { ...evening, runningOrder: 'Curtain call' }, records), []);
  assert.deepEqual(overlappingPerformances({ ...evening, start: matinee.end }, records), []);
  assert.deepEqual(overlappingPerformances({ ...evening, start: matinee.start }, records), [matinee]);
});

test('an agreed access change flags the scoped crew without changing booking confirmation or other venues', () => {
  const stop = booking();
  const other = booking('Next stop');
  const loadIn = session(stop, 'loadIn');
  const strike = session(stop, 'strike');
  const otherLoadIn = session(other, 'loadIn');
  const questions = { ...blankTask(productionId), bookingId: stop.id, purpose: 'venueQuestion' as const };
  const records = [stop, loadIn, strike, other, otherLoadIn, questions];
  const amended = { ...stop, loadIn: `${showDate}T14:00:00` };
  assert.deepEqual(affectedBookingCalls(stop, amended, records), [loadIn]);
  assert.deepEqual(bookingQuestions(records, stop.id), [questions]);
  assert.equal(amended.status, 'confirmed');
  assert.deepEqual(bookingQuestions([...records.slice(0, -1), { ...questions, state: 'done' }], stop.id), []);
  const review = tourReviewTask(stop, 'crewChange', 'Review calls', 'Old plan', records, showDate);
  const same = tourReviewTask(stop, 'crewChange', 'Review calls', 'Latest plan', [...records, review], showDate);
  assert.equal(same.id, review.id);
  assert.equal(same.criteria, 'Latest plan');
  assert.equal(same.bookingId, stop.id);
});

test('cancellation review keeps shared construction out of the stop’s commitments and close-out requires returns', () => {
  const stop = { ...booking(), status: 'cancelled' as const, returned: true, settlement: 'complete' as const };
  const shared = { ...blankTask(productionId), title: 'Build door walls' };
  const rental = { ...blankTask(productionId), title: 'Rent truck', bookingId: stop.id };
  const review = tourReviewTask(stop, 'cancellationReview', 'Review cancellation', '', [], showDate);
  const supply: Row<'supply'> = { ...newRow(), kind: 'supply', productionId, title: 'Truck',
    supplier: '', taskIds: [rental.id], status: 'received', quantity: 1, returnRequired: true, notes: '' };
  const records = [stop, shared, rental, review, supply];
  assert.deepEqual(bookingCommitments(records, stop.id).tasks, [rental]);
  assert.deepEqual(bookingCommitments(records, stop.id).supplies, [supply]);
  assert.deepEqual(bookingCloseoutIssues(stop, records), { performances: false, returns: true, settlement: false, cancellation: true });
  assert.deepEqual(bookingCloseoutIssues(stop, [stop, shared, rental, { ...review, state: 'done' },
    { ...supply, status: 'returned' }]), { performances: false, returns: false, settlement: false, cancellation: false });
});

test('an enquiry’s contact remains available when the measured venue is linked later', () => {
  const stop = booking('Hall');
  const venueId = crypto.randomUUID();
  const enquiryContact: Row<'contact'> = { ...newRow(), kind: 'contact', venueName: 'Hall', name: 'Technician', role: 'Technical lead', details: '' };
  const sameNameOtherVenue = { ...enquiryContact, id: crypto.randomUUID(), venueId: crypto.randomUUID() };
  assert.deepEqual(contactsForVenue([enquiryContact, sameNameOtherVenue], { ...stop, venueId }), [enquiryContact]);
});
