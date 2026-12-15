import type { ManagementRecord, Row } from './management.js';
import { projectManagement } from './managementCalendar.js';
import { addDaysIso, berlinInstant, type HolidaySpan, type SchedulePayload } from './schedule.js';

const skillKey = (name: string) => name.trim().toLowerCase();

export function staffing(session: Row<'session'>, people: readonly Row<'person'>[]) {
  const confirmed = session.invitations.filter(i => i.reply === 'confirmed').map(i => i.personId);
  const skills = new Set(people.filter(p => confirmed.includes(p.id)).flatMap(p => p.skills.map(skillKey)));
  return {
    confirmed,
    vacancies: Math.max(0, session.headcount - confirmed.length),
    missingSkills: session.skills.filter(s => !skills.has(skillKey(s))),
  };
}

export function isActiveTask(task: Row<'task'>) {
  return task.state !== 'done' && task.state !== 'cancelled';
}

export function isOverdue(task: Row<'task'>, today: string) {
  return isActiveTask(task) && !!task.due && task.due < today;
}

export function openRequirements(job: Row<'task'|'milestone'>, records: readonly ManagementRecord[]) {
  const tasks: Row<'task'>[] = [];
  if (job.requires.length) {
    const byId = new Map(records.map(row => [row.id, row]));
    const pending = new Set(job.requires);
    // Set iteration visits newly queued requirements and stops at shared ancestors.
    for (const id of pending) {
      const row = byId.get(id);
      if (row?.kind !== 'task' && row?.kind !== 'milestone') continue;
      if (row.kind === 'task' && row.state !== 'done') tasks.push(row);
      for (const required of row.requires) pending.add(required);
    }
  }
  return { tasks };
}

export function materials(task: Row<'task'>, records: readonly ManagementRecord[]) {
  return records.filter((s): s is Row<'supply'> => s.kind === 'supply' && s.taskIds.includes(task.id));
}

export function readyWork(session: Row<'session'>, records: readonly ManagementRecord[]) {
  return records.filter((t): t is Row<'task'> => t.kind === 'task' && t.productionId === session.productionId
    && !session.taskIds.includes(t.id) && (t.state === 'active' || t.state === 'open')
    && (!t.start || t.start <= session.start.slice(0, 10))
    && (!t.bookingId || t.bookingId === session.bookingId)
    && (!t.performanceId || t.performanceId === session.performanceId)
    && !openRequirements(t, records).tasks.length
    && materials(t, records).every(s => s.status === 'received'));
}

type Span = Pick<Row<'session'>, 'start'|'end'>;
const wallTime = (iso: string) => iso.length === 10 ? iso + 'T00:00:00' : iso;

/** All workspace timestamps are in the same time zone. Midnight is an exclusive boundary. */
export function overlaps(a: Span, b: Span) {
  return wallTime(a.start) < wallTime(b.end) && wallTime(b.start) < wallTime(a.end);
}

type Conflict = { personId?: string; resourceId?: string; title: string };

/** Retain cancelled calls for commitment review, but free the crew and resources just as the calendar does. */
export function scheduledSessions(records: readonly ManagementRecord[]) {
  const visible = new Set(projectManagement(records).map(event => event.recordId));
  return records.filter((row): row is Row<'session'> => row.kind === 'session' && visible.has(row.id));
}

export function sessionImpact(session: Row<'session'>, records: readonly ManagementRecord[], schedule: SchedulePayload,
  holidays = (schedule.holidayCalendars ?? []).flatMap(c => c.holidays)) {
  const people = records.filter((r): r is Row<'person'> => r.kind === 'person');
  const members = new Map(people.filter(p => p.scheduleMemberId).map(p => [p.scheduleMemberId, p.id]));
  const collisions: Conflict[] = [];
  for (const event of schedule.events) {
    const personId = members.get(event.personId);
    if (personId && overlaps(session, event)) collisions.push({ personId, title: event.title });
  }
  for (const other of scheduledSessions(records)) {
    if (other.id === session.id || !overlaps(session, other)) continue;
    for (const invitation of other.invitations) {
      if (invitation.reply === 'confirmed') collisions.push({ personId: invitation.personId, title: other.title });
    }
    for (const resourceId of other.resourceIds) {
      if (session.resourceIds.includes(resourceId)) collisions.push({ resourceId, title: other.title });
    }
  }
  const proposed = new Set(session.invitations.filter(i => i.reply !== 'declined').map(i => i.personId));
  const conflicts = collisions.filter(c => !c.personId || proposed.has(c.personId));
  return {
    conflicts,
    unavailable: new Set(collisions.map(c => c.personId).filter((id): id is string => !!id)),
    holidays: holidays.filter(h => overlaps(session, h)),
  };
}

function hours(span: Span) {
  return (+berlinInstant(wallTime(span.end)) - +berlinInstant(wallTime(span.start))) / 3_600_000;
}

export function suggestPeople(session: Row<'session'>, records: readonly ManagementRecord[], schedule: SchedulePayload) {
  const people = records.filter((r): r is Row<'person'> => r.kind === 'person');
  const { missingSkills } = staffing(session, people);
  const { unavailable } = sessionImpact(session, records, schedule);
  const week = { start: addDaysIso(session.start.slice(0, 10), -3), end: addDaysIso(session.start.slice(0, 10), 4) };
  const workloads = new Map<string, number>();
  for (const row of scheduledSessions(records)) {
    if (row.id === session.id || !overlaps(row, week)) continue;
    const duration = hours(row);
    for (const invitation of row.invitations) {
      if (invitation.reply !== 'confirmed') continue;
      const id = invitation.personId;
      workloads.set(id, (workloads.get(id) ?? 0) + duration);
    }
  }
  return people.filter(p => !unavailable.has(p.id) && !session.invitations.some(i => i.personId === p.id))
    .map(person => ({
      person, hours: workloads.get(person.id) ?? 0,
      skills: missingSkills.filter(skill => person.skills.some(s => skillKey(s) === skillKey(skill))),
    }))
    .sort((a, b) => b.skills.length - a.skills.length || a.hours - b.hours || a.person.name.localeCompare(b.person.name));
}

/** Compare a fortnight of local dates at the proposed wall time. Neither replies nor dates are written here. */
export function suggestDates(session: Row<'session'>, records: readonly ManagementRecord[], schedule: SchedulePayload,
  holidays?: HolidaySpan[]) {
  const people = records.filter((r): r is Row<'person'> => r.kind === 'person');
  const tasks = records.filter((r): r is Row<'task'> => r.kind === 'task' && session.taskIds.includes(r.id) && isActiveTask(r));
  const effortHours = tasks.reduce((sum, task) => sum + task.effortHours, 0);
  const supplies = records.filter((r): r is Row<'supply'> =>
    r.kind === 'supply' && r.status !== 'received' && r.taskIds.some(id => session.taskIds.includes(id)));
  return Array.from({ length: 14 }, (_, offset) => offset).flatMap(offset => {
    const shift = (value: string) => addDaysIso(value.slice(0, 10), offset) + value.slice(10);
    const proposed = { ...session, start: shift(session.start), end: shift(session.end) };
    let duration: number;
    try { duration = hours(proposed); }
    catch { return []; } // A wall time in a DST gap or fold cannot be scheduled.
    const impact = sessionImpact(proposed, records, schedule, holidays);
    const available = people.filter(p => !impact.unavailable.has(p.id) &&
      (offset > 0 || !session.invitations.some(i => i.personId === p.id && i.reply === 'declined')));
    const skills = new Set(available.flatMap(p => p.skills.map(skillKey)));
    const missingSkills = session.skills.filter(s => !skills.has(skillKey(s)));
    const capacityHours = duration * Math.min(session.headcount, available.length);
    const date = proposed.start.slice(0, 10);
    const outsidePlan = tasks.filter(task => (task.due && task.due < date) || (task.start && task.start > date));
    const late = supplies.filter(s => !s.expected || s.expected > date || s.status !== 'ordered');
    const blocked = impact.conflicts.length > 0 || missingSkills.length > 0 || available.length < session.headcount;
    return [{
      start: proposed.start, end: proposed.end, available: available.length, missingSkills, capacityHours, effortHours,
      outsidePlan, late, blocked, conflicts: impact.conflicts, holidays: impact.holidays,
    }];
  }).sort((a, b) => Number(a.blocked) - Number(b.blocked)
    || a.outsidePlan.length - b.outsidePlan.length || a.late.length - b.late.length
    || Math.max(0, effortHours - a.capacityHours) - Math.max(0, effortHours - b.capacityHours)
    || a.holidays.length - b.holidays.length || b.available - a.available || a.start.localeCompare(b.start));
}
