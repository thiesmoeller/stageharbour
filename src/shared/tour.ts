import { blankTask, type ManagementRecord, type Row } from './management.js';

type Booking = Row<'booking'>;
type Performance = Row<'performance'>;
type Session = Row<'session'>;
type Task = Row<'task'>;

export function bookingPerformances(records: readonly ManagementRecord[], bookingId: string): Performance[] {
  return records.filter((row): row is Performance => row.kind === 'performance' && row.bookingId === bookingId)
    .sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

export function bookingTasks(records: readonly ManagementRecord[], bookingId: string): Task[] {
  const performances = new Set(bookingPerformances(records, bookingId).map(row => row.id));
  return records.filter((row): row is Task => row.kind === 'task' &&
    (row.bookingId === bookingId || !!row.performanceId && performances.has(row.performanceId)));
}

export function bookingSessions(records: readonly ManagementRecord[], bookingId: string): Session[] {
  const performances = new Set(bookingPerformances(records, bookingId).map(row => row.id));
  return records.filter((row): row is Session => row.kind === 'session' &&
    (row.bookingId === bookingId || !!row.performanceId && performances.has(row.performanceId)));
}

export const openTourTask = (task: Task): boolean => task.state !== 'done' && task.state !== 'cancelled';

export function bookingQuestions(records: readonly ManagementRecord[], bookingId: string): Task[] {
  return bookingTasks(records, bookingId).filter(task => task.purpose === 'venueQuestion' && openTourTask(task));
}

export function bookingCommitments(records: readonly ManagementRecord[], bookingId: string) {
  const tasks = bookingTasks(records, bookingId);
  const taskIds = new Set(tasks.map(task => task.id));
  return {
    tasks: tasks.filter(task => openTourTask(task) && task.purpose !== 'cancellationReview'),
    sessions: bookingSessions(records, bookingId),
    supplies: records.filter((row): row is Row<'supply'> =>
      row.kind === 'supply' && row.taskIds.some(id => taskIds.has(id)) &&
      (row.status === 'ordered' || row.status === 'received' && row.returnRequired)),
  };
}

export function bookingCloseoutIssues(booking: Booking, records: readonly ManagementRecord[]) {
  const performances = bookingPerformances(records, booking.id);
  const commitments = bookingCommitments(records, booking.id);
  const cancelled = booking.status === 'cancelled' || booking.status === 'declined';
  return {
    performances: !cancelled && (!booking.delivered || !performances.length || performances.some(show => !show.delivered)),
    returns: !booking.returned || commitments.supplies.some(supply => supply.returnRequired || cancelled && supply.status === 'ordered'),
    settlement: booking.settlement !== 'complete',
    cancellation: cancelled && bookingTasks(records, booking.id)
      .some(task => task.purpose === 'cancellationReview' && task.state !== 'done'),
  };
}

export function affectedBookingCalls(before: Booking, after: Booking, records: readonly ManagementRecord[]) {
  const loadInChanged = before.loadIn !== after.loadIn;
  const loadOutChanged = before.loadOut !== after.loadOut;
  const accessChanged = before.access !== after.access || before.venueId !== after.venueId || before.venueName !== after.venueName;
  if (!loadInChanged && !loadOutChanged && !accessChanged) return [];
  return [
    ...bookingSessions(records, before.id).filter(session => accessChanged ||
      loadInChanged && (session.type === 'loadIn' || session.type === 'travel') ||
      loadOutChanged && (session.type === 'strike' || session.type === 'travel')),
    ...bookingPerformances(records, before.id).filter(show => show.crewCall && !show.delivered),
  ];
}

export function affectedPerformanceCalls(before: Performance, after: Performance, records: readonly ManagementRecord[]) {
  if (before.start === after.start && before.end === after.end && before.allDay === after.allDay &&
      before.location === after.location && before.crewCall === after.crewCall) return [];
  return [
    ...records.filter((row): row is Session => row.kind === 'session' && row.performanceId === before.id),
    ...(before.crewCall ? [before] : []),
  ];
}

export function overlappingPerformances(show: Performance, records: readonly ManagementRecord[]) {
  const active = new Set(records.filter(row => row.kind === 'booking' && row.status !== 'cancelled' &&
    row.status !== 'declined').map(row => row.id));
  const start = (item: Performance) => item.allDay ? `${item.start}T00:00:00` : item.start;
  const end = (item: Performance) => item.allDay ? `${item.end}T00:00:00` : item.end;
  return records.filter((row): row is Performance => row.kind === 'performance' && row.id !== show.id &&
    row.productionId === show.productionId && active.has(row.bookingId) && start(show) < end(row) && start(row) < end(show));
}

/** Reuse an unresolved review in this exact scope so subsequent changes are visible in the same task. */
export function tourReviewTask(
  scope: Booking | Performance, purpose: 'crewChange' | 'cancellationReview',
  title: string, criteria: string, records: readonly ManagementRecord[], due: string,
): Task {
  const scopeFields = scope.kind === 'booking' ? { bookingId: scope.id } : { performanceId: scope.id };
  const existing = records.find((row): row is Task => row.kind === 'task' && row.purpose === purpose &&
    row.bookingId === ('bookingId' in scopeFields ? scopeFields.bookingId : undefined) &&
    row.performanceId === ('performanceId' in scopeFields ? scopeFields.performanceId : undefined) && openTourTask(row));
  return { ...existing ?? blankTask(scope.productionId), ...scopeFields, purpose,
    title, criteria, due: existing?.due ?? due, department: purpose === 'crewChange' ? 'technical' : 'administration' };
}

export function contactsForVenue(
  contacts: readonly Row<'contact'>[], venue: Pick<Row<'contact'>, 'venueId' | 'venueName'>,
): Row<'contact'>[] {
  const name = venue.venueName.trim().toLowerCase();
  return contacts.filter(contact => venue.venueId && contact.venueId
    ? contact.venueId === venue.venueId
    : contact.venueName.trim().toLowerCase() === name);
}
