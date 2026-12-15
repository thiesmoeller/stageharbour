import ICAL from 'ical.js';
import { addDaysIso, holidaySpanSchema, isValidIsoDate, type HolidaySpan } from '../../shared/schedule.js';

function dateOnly(property: InstanceType<typeof ICAL.Property> | null): string | undefined {
  // Read the parsed date before ICAL.Time can normalize e.g. 30 February into March.
  const value: unknown = property?.jCal[3];
  return property?.type === 'date' && typeof value === 'string' && isValidIsoDate(value) ? value : undefined;
}

function readHoliday(event: InstanceType<typeof ICAL.Component>, kind: HolidaySpan['kind']) {
  if (['rrule', 'rdate', 'exdate', 'recurrence-id'].some(key => event.hasProperty(key))
    || String(event.getFirstPropertyValue('status')).toUpperCase() === 'CANCELLED') return;
  const start = dateOnly(event.getFirstProperty('dtstart'));
  if (!start) return;
  let end = dateOnly(event.getFirstProperty('dtend'));
  if (!event.hasProperty('dtend')) {
    const duration = event.getFirstProperty('duration')?.jCal[3] ?? 'P1D';
    const match = /^P(\d{1,4})(D|W)$/.exec(duration);
    if (!match) return;
    end = addDaysIso(start, Number(match[1]) * (match[2] === 'W' ? 7 : 1));
  } else if (event.hasProperty('duration')) return;
  const parsed = holidaySpanSchema.safeParse({
    id: crypto.randomUUID(), name: event.getFirstPropertyValue('summary'), kind, start, end,
  });
  return parsed.data;
}

export function importHolidayIcs(text: string, kind: HolidaySpan['kind']) {
  // Some exporters omit VALUE=DATE for eight-digit dates.
  const source = text.trim().replace(/^(DTSTART|DTEND):(\d{8})$/gim, '$1;VALUE=DATE:$2');
  const calendar = new ICAL.Component(ICAL.parse(source));
  if (calendar.name !== 'vcalendar' || String(calendar.getFirstPropertyValue('method')).toUpperCase() === 'CANCEL') {
    throw new Error('Expected a holiday calendar.');
  }
  const events = calendar.getAllSubcomponents('vevent');
  const unique = new Map<string, HolidaySpan>();
  for (const event of events) {
    const day = readHoliday(event, kind);
    if (day) unique.set(JSON.stringify([day.start, day.end, day.name]), day);
  }
  const holidays = [...unique.values()].sort((a, b) => a.start.localeCompare(b.start));
  return { holidays, skipped: events.length - holidays.length };
}
