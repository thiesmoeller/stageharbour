import { z } from 'zod';
import type { ProductionPlan } from './productionPlanning.js';

export const scheduleEventTypes = [
  'nicht_da',
  'probentermin',
  'aufbautermin',
  'auffuehrung_plan',
  'auffuehrung',
] as const;

export type ScheduleEventType = (typeof scheduleEventTypes)[number];

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
const berlinDateTimeRegex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00$/;

export function isValidIsoDate(value: string): boolean {
  if (!isoDateRegex.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

const berlinFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * Resolves a local Europe/Berlin wall-clock timestamp (YYYY-MM-DDTHH:MM:00) to a UTC Date.
 * Rejects DST spring-forward gaps and autumn-fallback ambiguous times instead of guessing.
 */
export function berlinInstant(value: string): Date {
  if (!berlinDateTimeRegex.test(value) || !isValidIsoDate(value.slice(0, 10))) {
    throw new Error('Invalid Europe/Berlin date and time.');
  }
  const base = Date.parse(`${value}Z`);
  const candidates = [1, 2]
    .map(hours => new Date(base - hours * 3_600_000))
    .filter(date => Number.isFinite(date.getTime()) && berlinFormatter.format(date).replace(' ', 'T') === value);
  if (candidates.length !== 1) {
    throw new Error('Ambiguous or non-existent Europe/Berlin wall-clock time due to DST transition.');
  }
  return candidates[0]!;
}

export function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const scheduleMemberSchema = z.object({
  id: z.string().min(1).max(150),
  name: z.string().trim().min(1).max(120),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  role: z.string().trim().max(80).optional(),
}).strict();

export type ScheduleMember = z.infer<typeof scheduleMemberSchema>;

export const scheduleEventSchema = z.object({
  id: z.string().regex(/^[\w-]{1,150}$/),
  eventType: z.enum(scheduleEventTypes),
  title: z.string().trim().max(300),
  allDay: z.boolean(),
  start: z.string().min(10).max(32),
  end: z.string().min(10).max(32),
  personId: z.string().min(1).max(150).optional(),
  productionId: z.string().min(1).max(150).optional(),
  bookingId: z.string().min(1).max(150).optional(),
  location: z.string().max(300).optional(),
  comment: z.string().max(5000).optional(),
  source: z.enum(['manual', 'booking', 'termin_planer']).optional(),
}).strict().superRefine((event, ctx) => {
  if (event.eventType === 'nicht_da' && !event.personId) {
    ctx.addIssue({ code: 'custom', path: ['personId'], message: 'Unavailability events require a member.' });
  }
  if (event.allDay) {
    if (!isValidIsoDate(event.start) || !isValidIsoDate(event.end)) {
      ctx.addIssue({ code: 'custom', path: ['start'], message: 'All-day events require valid YYYY-MM-DD dates.' });
    } else if (event.end <= event.start) {
      ctx.addIssue({ code: 'custom', path: ['end'], message: 'Exclusive end date must be after start date.' });
    }
  } else {
    try {
      const s = berlinInstant(event.start);
      const e = berlinInstant(event.end);
      if (e <= s) {
        ctx.addIssue({ code: 'custom', path: ['end'], message: 'End time must be after start time.' });
      }
    } catch (err) {
      ctx.addIssue({ code: 'custom', path: ['start'], message: err instanceof Error ? err.message : 'Invalid timestamp.' });
    }
  }
});

export type ScheduleEvent = z.infer<typeof scheduleEventSchema>;

export const holidaySpanSchema = z.strictObject({
  id: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(200),
  kind: z.enum(['public', 'school']),
  start: z.iso.date(),
  end: z.iso.date(),
}).refine(day => day.start < day.end);

export type HolidaySpan = z.infer<typeof holidaySpanSchema>;

export const holidayCalendarsSchema = z.array(z.strictObject({
  name: z.string().trim().min(1).max(150),
  holidays: z.array(holidaySpanSchema).min(1).max(2000),
})).max(20).refine(calendars =>
  new Set(calendars.map(c => c.name)).size === calendars.length
  && calendars.reduce((total, c) => total + c.holidays.length, 0) <= 2000);

export type HolidayCalendar = z.infer<typeof holidayCalendarsSchema>[number];

export const schedulePayloadSchema = z.object({
  version: z.int().nonnegative(),
  holidayCalendars: holidayCalendarsSchema.optional(),
  members: z.array(scheduleMemberSchema).max(200),
  events: z.array(scheduleEventSchema).max(10_000),
}).strict().superRefine((payload, ctx) => {
  const memberIds = new Set<string>();
  for (let i = 0; i < payload.members.length; i++) {
    const id = payload.members[i]!.id;
    if (memberIds.has(id)) {
      ctx.addIssue({ code: 'custom', path: ['members', i, 'id'], message: 'Doppelte Mitglieds-ID.' });
    }
    memberIds.add(id);
  }
  const eventIds = new Set<string>();
  for (let i = 0; i < payload.events.length; i++) {
    const event = payload.events[i]!;
    if (eventIds.has(event.id)) {
      ctx.addIssue({ code: 'custom', path: ['events', i, 'id'], message: 'Doppelte Termin-ID.' });
    }
    eventIds.add(event.id);
    if (event.personId && !memberIds.has(event.personId)) {
      ctx.addIssue({ code: 'custom', path: ['events', i, 'personId'], message: 'Unbekanntes Teammitglied.' });
    }
  }
});

export type SchedulePayload = z.infer<typeof schedulePayloadSchema>;

export interface ScheduleConflict {
  memberId: string;
  memberName: string;
  memberColor: string;
  eventId: string;
  start: string;
  end: string;
  comment?: string;
}

/** Extracts the inclusive YYYY-MM-DD start and exclusive YYYY-MM-DD end for date-level overlap checks. */
export function eventDateRange(span: { start: string; end: string; allDay: boolean }): { start: string; end: string } {
  const startDay = span.start.slice(0, 10);
  if (span.allDay) {
    return { start: startDay, end: span.end.slice(0, 10) };
  }
  const endDay = span.end.slice(0, 10);
  return { start: startDay, end: addDaysIso(endDay, 1) };
}

export function dateRangesOverlap(a: { start: string; end: string }, b: { start: string; end: string }): boolean {
  return a.start < b.end && b.start < a.end;
}

/** Projects non-cancelled production bookings onto the shared calendar as auffuehrung / auffuehrung_plan events. */
export function projectBookingEvents(
  plan: ProductionPlan,
  productionId: string,
  venueNames?: ReadonlyMap<string, string>,
): ScheduleEvent[] {
  const projected: ScheduleEvent[] = [];
  for (const booking of plan.bookings) {
    if (booking.status === 'cancelled') continue;
    const eventType: ScheduleEventType = booking.status === 'confirmed' ? 'auffuehrung' : 'auffuehrung_plan';
    const location = (booking.venueId ? venueNames?.get(booking.venueId) : undefined) ?? booking.venueName;
    const dates = [...new Set(booking.performances.map(p => p.date))].sort();
    for (const date of dates) {
      if (!isValidIsoDate(date)) continue;
      const showsOnDay = booking.performances.filter(p => p.date === date).length;
      const suffix = showsOnDay > 1 ? ` (${showsOnDay}×)` : '';
      projected.push({
        id: `booking-${booking.id}-${date}`,
        eventType,
        title: `${plan.name ? `${plan.name}: ` : ''}${booking.label}${suffix}`,
        allDay: true,
        start: date,
        end: addDaysIso(date, 1),
        productionId,
        bookingId: booking.id,
        ...(location ? { location } : {}),
        source: 'booking',
      });
    }
  }
  return projected;
}

/** Finds members who have a 'nicht_da' event overlapping the target date/time range. */
export function findAvailabilityConflicts(
  events: readonly ScheduleEvent[],
  members: readonly ScheduleMember[],
  target: { start: string; end: string; allDay: boolean },
): ScheduleConflict[] {
  const memberById = new Map(members.map(m => [m.id, m]));
  const targetRange = eventDateRange(target);
  const conflicts: ScheduleConflict[] = [];
  const seen = new Set<string>();

  for (const event of events) {
    if (event.eventType !== 'nicht_da' || !event.personId) continue;
    const range = eventDateRange(event);
    if (!dateRangesOverlap(targetRange, range)) continue;
    const dedupeKey = `${event.personId}:${event.id}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const member = memberById.get(event.personId);
    conflicts.push({
      memberId: event.personId,
      memberName: member?.name ?? event.personId,
      memberColor: member?.color ?? '#8b5e3c',
      eventId: event.id,
      start: event.start,
      end: event.end,
      ...(event.comment ? { comment: event.comment } : {}),
    });
  }
  return conflicts.sort((a, b) => a.memberName.localeCompare(b.memberName));
}

export function findHolidayOverlaps(
  holidays: readonly HolidaySpan[],
  target: { start: string; end: string; allDay: boolean },
): HolidaySpan[] {
  const range = eventDateRange(target);
  return holidays.filter(holiday => dateRangesOverlap(range, holiday));
}

const IMPORT_PALETTE = [
  '#c96a5b', '#4d82b8', '#4f9a6b', '#d18b38', '#8a63b8',
  '#3f9aa8', '#7d9b4a', '#c96d8e',
];

/**
 * Imports events from a legacy termin_planer `calendar.json` export ({ events: [...] }).
 * Preserves valid events, maps unknown person IDs to member records, and skips invalid entries safely.
 */
export function importTerminPlanerJson(
  raw: unknown,
  existingMembers: readonly ScheduleMember[],
): { members: ScheduleMember[]; events: ScheduleEvent[]; importedCount: number; skippedCount: number } {
  const rawEvents = Array.isArray(raw)
    ? raw
    : (raw && typeof raw === 'object' && Array.isArray((raw as { events?: unknown }).events))
      ? (raw as { events: unknown[] }).events
      : null;
  if (!rawEvents) {
    throw new Error('Expected a termin_planer calendar.json object with an events array.');
  }

  const members = [...existingMembers];
  const memberIds = new Set(members.map(m => m.id));
  const memberByName = new Map(members.map(m => [m.name.toLowerCase(), m.id]));
  const events: ScheduleEvent[] = [];
  let skippedCount = 0;

  for (const item of rawEvents) {
    if (!item || typeof item !== 'object') { skippedCount++; continue; }
    const e = item as Record<string, unknown>;
    const rawType = typeof e.eventType === 'string' ? e.eventType : '';
    if (!scheduleEventTypes.includes(rawType as ScheduleEventType)) { skippedCount++; continue; }
    const eventType = rawType as ScheduleEventType;

    let personId: string | undefined;
    const rawPerson = typeof e.person === 'string' ? e.person.trim() : (typeof e.personId === 'string' ? e.personId.trim() : '');
    if (rawPerson) {
      if (memberIds.has(rawPerson)) {
        personId = rawPerson;
      } else if (memberByName.has(rawPerson.toLowerCase())) {
        personId = memberByName.get(rawPerson.toLowerCase());
      } else {
        const id = rawPerson.slice(0, 150);
        const color = IMPORT_PALETTE[members.length % IMPORT_PALETTE.length]!;
        members.push({ id, name: rawPerson.slice(0, 120), color });
        memberIds.add(id);
        memberByName.set(rawPerson.toLowerCase(), id);
        personId = id;
      }
    }

    const allDay = typeof e.allDay === 'boolean' ? e.allDay : true;
    const start = typeof e.start === 'string' ? e.start : '';
    const end = typeof e.end === 'string'
      ? e.end
      : (allDay && isValidIsoDate(start) ? addDaysIso(start, 1) : '');
    const id = typeof e.id === 'string' && /^[\w-]{1,150}$/.test(e.id)
      ? e.id
      : `tp-${crypto.randomUUID()}`;
    const title = typeof e.title === 'string' ? e.title.trim() : '';
    const location = typeof e.location === 'string' && e.location.trim() ? e.location.trim().slice(0, 300) : undefined;
    const comment = typeof e.comment === 'string' && e.comment.trim() ? e.comment.trim().slice(0, 5000) : undefined;

    const candidate: ScheduleEvent = {
      id,
      eventType,
      title: title || (eventType === 'nicht_da' ? 'Nicht da' : eventType),
      allDay,
      start,
      end,
      ...(personId ? { personId } : {}),
      ...(location ? { location } : {}),
      ...(comment ? { comment } : {}),
      source: 'termin_planer',
    };

    const parsed = scheduleEventSchema.safeParse(candidate);
    if (!parsed.success) { skippedCount++; continue; }
    events.push(parsed.data);
  }

  return { members, events, importedCount: events.length, skippedCount };
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function formatIcsUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Exports schedule events as an RFC 5545 .ics calendar.
 * Matches termin_planer's privacy default: excludes personal `nicht_da` absences unless `includeUnavailable` is true.
 */
export function exportScheduleIcs(
  events: readonly ScheduleEvent[],
  options: { calendarName?: string; includeUnavailable?: boolean; now?: Date } = {},
): string {
  const { calendarName = 'StageHarbour Termine', includeUnavailable = false, now = new Date() } = options;
  const stamp = formatIcsUtc(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//StageHarbour//Theater Termine//DE',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    'X-WR-TIMEZONE:Europe/Berlin',
  ];

  for (const event of events) {
    if (!includeUnavailable && event.eventType === 'nicht_da') continue;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${escapeIcsText(event.id)}@stageharbour`);
    lines.push(`DTSTAMP:${stamp}`);
    if (event.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${event.start.replace(/-/g, '')}`);
      lines.push(`DTEND;VALUE=DATE:${event.end.replace(/-/g, '')}`);
    } else {
      lines.push(`DTSTART:${formatIcsUtc(berlinInstant(event.start))}`);
      lines.push(`DTEND:${formatIcsUtc(berlinInstant(event.end))}`);
    }
    lines.push(`SUMMARY:${escapeIcsText(event.title || event.eventType)}`);
    if (event.location) lines.push(`LOCATION:${escapeIcsText(event.location)}`);
    if (event.comment) lines.push(`DESCRIPTION:${escapeIcsText(event.comment)}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/** Built-in Hamburg public & school holidays (2026–2027) so holiday warnings work offline/locally. */
export const HAMBURG_HOLIDAYS: readonly HolidaySpan[] = [
  // 2026 public & school highlights
  { id: 'hh-2026-winter', name: 'Winterferien HH', kind: 'school', start: '2026-01-30', end: '2026-01-31' },
  { id: 'hh-2026-spring', name: 'Frühjahrsferien HH', kind: 'school', start: '2026-03-02', end: '2026-03-14' },
  { id: 'hh-2026-easter', name: 'Ostern (Karfreitag–Ostermontag)', kind: 'public', start: '2026-04-03', end: '2026-04-07' },
  { id: 'hh-2026-may1', name: 'Tag der Arbeit', kind: 'public', start: '2026-05-01', end: '2026-05-02' },
  { id: 'hh-2026-pfingsten', name: 'Pfingstferien HH', kind: 'school', start: '2026-05-11', end: '2026-05-16' },
  { id: 'hh-2026-summer', name: 'Sommerferien HH', kind: 'school', start: '2026-07-09', end: '2026-08-20' },
  { id: 'hh-2026-unity', name: 'Tag der Deutschen Einheit', kind: 'public', start: '2026-10-03', end: '2026-10-04' },
  { id: 'hh-2026-autumn', name: 'Herbstferien HH', kind: 'school', start: '2026-10-19', end: '2026-10-31' },
  { id: 'hh-2026-reformation', name: 'Reformationstag', kind: 'public', start: '2026-10-31', end: '2026-11-01' },
  { id: 'hh-2026-christmas', name: 'Weihnachtsferien HH', kind: 'school', start: '2026-12-21', end: '2027-01-02' },
  // 2027 public & school highlights
  { id: 'hh-2027-newyear', name: 'Neujahr', kind: 'public', start: '2027-01-01', end: '2027-01-02' },
  { id: 'hh-2027-winter', name: 'Winterferien HH', kind: 'school', start: '2027-01-29', end: '2027-01-30' },
  { id: 'hh-2027-spring', name: 'Frühjahrsferien HH', kind: 'school', start: '2027-03-01', end: '2027-03-13' },
  { id: 'hh-2027-easter', name: 'Ostern (Karfreitag–Ostermontag)', kind: 'public', start: '2027-03-26', end: '2027-03-30' },
  { id: 'hh-2027-may1', name: 'Tag der Arbeit', kind: 'public', start: '2027-05-01', end: '2027-05-02' },
  { id: 'hh-2027-ascension', name: 'Christi Himmelfahrt', kind: 'public', start: '2027-05-06', end: '2027-05-07' },
  { id: 'hh-2027-pfingsten', name: 'Pfingstferien HH', kind: 'school', start: '2027-05-18', end: '2027-05-22' },
  { id: 'hh-2027-summer', name: 'Sommerferien HH', kind: 'school', start: '2027-07-01', end: '2027-08-12' },
  { id: 'hh-2027-unity', name: 'Tag der Deutschen Einheit', kind: 'public', start: '2027-10-03', end: '2027-10-04' },
  { id: 'hh-2027-autumn', name: 'Herbstferien HH', kind: 'school', start: '2027-10-11', end: '2027-10-23' },
  { id: 'hh-2027-reformation', name: 'Reformationstag', kind: 'public', start: '2027-10-31', end: '2027-11-01' },
  { id: 'hh-2027-christmas', name: 'Weihnachtsferien HH', kind: 'school', start: '2027-12-20', end: '2028-01-01' },
];
