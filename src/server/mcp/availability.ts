import {
  addDaysIso,
  isValidIsoDate,
  type HolidayCalendar,
  type ScheduleEvent,
  type ScheduleMember,
} from '../../shared/schedule.js';

export type AvailabilityConflictReport = {
  from: string;
  to: string;
  hasConflicts: boolean;
  unavailableMembers: Array<{
    personId: string;
    name: string;
    role?: string;
    eventId: string;
    title: string;
    start: string;
    end: string;
    allDay: boolean;
  }>;
  availableMembers: Array<{ id: string; name: string; role?: string }>;
  conflictingEvents: Array<{
    id: string;
    eventType: ScheduleEvent['eventType'];
    title: string;
    start: string;
    end: string;
    allDay: boolean;
    location?: string;
    productionId?: string;
    bookingId?: string;
  }>;
  holidays: Array<{
    calendar: string;
    name: string;
    kind: 'public' | 'school';
    start: string;
    end: string;
  }>;
};

/**
 * Returns [inclusiveStartDate, exclusiveEndDate) in YYYY-MM-DD for any ScheduleEvent.
 */
export function eventDateRange(event: Pick<ScheduleEvent, 'allDay' | 'start' | 'end'>): [string, string] {
  if (event.allDay) {
    return [event.start.slice(0, 10), event.end.slice(0, 10)];
  }
  const startDay = event.start.slice(0, 10);
  const endDay = event.end.slice(0, 10);
  const endTime = event.end.slice(11);
  // If timed event ends exactly at 00:00:00 on endDay, endDay is exclusive; otherwise include endDay.
  const exclusiveEnd = endTime === '00:00:00' && endDay > startDay ? endDay : addDaysIso(endDay, 1);
  return [startDay, exclusiveEnd];
}

export function rangesOverlap(aStart: string, aEndExcl: string, bStart: string, bEndExcl: string): boolean {
  return aStart < bEndExcl && bStart < aEndExcl;
}

/**
 * Evaluates team availability, overlapping events, and holidays for an inclusive date window [from, to].
 */
export function checkDateRangeAvailability(
  from: string,
  to: string,
  members: readonly ScheduleMember[],
  events: readonly ScheduleEvent[],
  holidayCalendars: readonly HolidayCalendar[],
): AvailabilityConflictReport {
  if (!isValidIsoDate(from) || !isValidIsoDate(to) || to < from) {
    throw new Error('Invalid date range: expected YYYY-MM-DD with to >= from.');
  }
  const endExcl = addDaysIso(to, 1);
  const memberById = new Map(members.map(m => [m.id, m]));
  const unavailableIds = new Set<string>();
  const unavailableMembers: AvailabilityConflictReport['unavailableMembers'] = [];
  const conflictingEvents: AvailabilityConflictReport['conflictingEvents'] = [];

  for (const event of events) {
    const [evStart, evEndExcl] = eventDateRange(event);
    if (!rangesOverlap(from, endExcl, evStart, evEndExcl)) continue;

    if (event.eventType === 'nicht_da') {
      const personId = event.personId ?? '';
      const member = memberById.get(personId);
      if (personId) unavailableIds.add(personId);
      unavailableMembers.push({
        personId,
        name: member?.name ?? personId,
        ...(member?.role ? { role: member.role } : {}),
        eventId: event.id,
        title: event.title,
        start: event.start,
        end: event.end,
        allDay: event.allDay,
      });
    } else {
      conflictingEvents.push({
        id: event.id,
        eventType: event.eventType,
        title: event.title,
        start: event.start,
        end: event.end,
        allDay: event.allDay,
        ...(event.location ? { location: event.location } : {}),
        ...(event.productionId ? { productionId: event.productionId } : {}),
        ...(event.bookingId ? { bookingId: event.bookingId } : {}),
      });
    }
  }

  const holidays: AvailabilityConflictReport['holidays'] = [];
  for (const calendar of holidayCalendars) {
    for (const holiday of calendar.holidays) {
      if (rangesOverlap(from, endExcl, holiday.start, holiday.end)) {
        holidays.push({
          calendar: calendar.name,
          name: holiday.name,
          kind: holiday.kind,
          start: holiday.start,
          end: holiday.end,
        });
      }
    }
  }

  const availableMembers = members
    .filter(m => !unavailableIds.has(m.id))
    .map(m => ({ id: m.id, name: m.name, ...(m.role ? { role: m.role } : {}) }));

  return {
    from,
    to,
    hasConflicts: unavailableMembers.length > 0 || conflictingEvents.length > 0,
    unavailableMembers,
    availableMembers,
    conflictingEvents,
    holidays,
  };
}
