import { addDaysIso, type ScheduleEvent } from './schedule.js';
import type { ManagementRecord, Row } from './management.js';

export type ManagedEvent = ScheduleEvent & {
  recordId: string;
  productionId: string;
  tab: 'tasks' | 'sessions' | 'tour';
  activity: Row<'session'>['type'] | 'deadline' | 'show';
};

/** One event per source, independent of dates. Never spread a private record into a calendar. */
export function projectManagement(records: readonly ManagementRecord[], deadlines = false): ManagedEvent[] {
  const bookings = new Map(records.filter(r => r.kind === 'booking').map(b => [b.id, b]));
  const performances = new Map(records.filter(r => r.kind === 'performance').map(p => [p.id, p]));
  const events: ManagedEvent[] = [];
  for (const r of records) {
    if (r.kind !== 'session' && r.kind !== 'performance' && r.kind !== 'task') continue;
    const bookingId = r.bookingId ?? (r.kind !== 'performance' && r.performanceId ? performances.get(r.performanceId)?.bookingId : undefined);
    const booking = bookingId ? bookings.get(bookingId) : undefined;
    if (bookingId && (!booking || booking.status === 'cancelled' || booking.status === 'declined')) continue;
    const base = { id: 'managed-' + r.id, recordId: r.id, productionId: r.productionId, title: r.title, bookingId };
    if (r.kind === 'task') {
      if (deadlines && r.due && r.state !== 'done' && r.state !== 'cancelled') events.push({
        ...base, tab: 'tasks', activity: 'deadline', eventType: 'aufbautermin', allDay: true,
        start: r.due, end: addDaysIso(r.due, 1),
      });
      continue;
    }
    const span = { allDay: r.allDay, start: r.start, end: r.end, location: r.location || booking?.venueName };
    if (r.kind === 'performance') {
      if (!booking || booking.status === 'enquiry') continue;
      events.push({ ...base, ...span, tab: 'tour', activity: 'show',
        eventType: booking.status === 'confirmed' ? 'auffuehrung' : 'auffuehrung_plan' });
    } else {
      events.push({ ...base, ...span, tab: 'sessions', activity: r.type,
        eventType: r.type === 'rehearsal' ? 'probentermin' : 'aufbautermin' });
    }
  }
  return events;
}

/** Once a reviewed demo booking has become operational, only its new source owns the appointments. */
export function combineSchedule(events: ScheduleEvent[], records: ManagementRecord[], deadlines: boolean) {
  const transferred = new Set(records.filter(r => r.kind === 'booking' && r.sourceId)
    .map(r => r.kind === 'booking' ? r.productionId + '/' + r.sourceId : ''));
  const base = events.filter(e => e.source !== 'booking' || !transferred.has(e.productionId + '/' + e.bookingId));
  return [...base, ...projectManagement(records, deadlines)].sort((a, b) => a.start.localeCompare(b.start));
}
