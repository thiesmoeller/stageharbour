import type { ManagementRecord } from './management.js';
import { projectManagement, type ManagedEvent } from './managementCalendar.js';
import {
  addDaysIso,
  isValidIsoDate,
  scheduleEventSchema,
  type ScheduleEvent,
  type ScheduleMember,
} from './schedule.js';

export const SH_EVENT_PREFIX = 'sh-';

export type ExternalCalendarEventType = 'nicht_da' | 'probentermin' | 'auffuehrung_plan' | 'auffuehrung';

export interface ExternalCalendarPerson {
  id: string;
  name: string;
  color?: string;
}

export interface ExternalCalendarEvent {
  id: string;
  eventType: ExternalCalendarEventType;
  title: string;
  allDay: boolean;
  start: string;
  end: string;
  person?: string;
  location?: string;
  comment?: string;
}

const VALID_HEX = /^#[0-9a-fA-F]{6}$/;
const IMPORT_PALETTE = ['#2563eb', '#16a34a', '#dc2626', '#9333ea', '#ea580c', '#0891b2', '#4f46e5', '#b45309'];
const EXTERNAL_EVENT_TYPES: readonly ExternalCalendarEventType[] = ['nicht_da', 'probentermin', 'auffuehrung_plan', 'auffuehrung'];

const ACTIVITY_PREFIX: Record<string, string> = {
  travel: '[Fahrt]',
  loadIn: '[Aufbau]',
  strike: '[Abbau]',
  workshop: '[Werkstatt]',
  trial: '[Probeaufbau]',
  meeting: '[Besprechung]',
  other: '[Termin]',
};

/**
 * Normalizes an external calendar base URL, extracts a `#share=` token if pasted as a full link,
 * and verifies its origin against the server's explicit SSRF allowlist.
 */
export function parseExternalCalendarConfigInput(
  rawUrl: string,
  rawToken: string | undefined,
  allowedOrigins: readonly string[],
): {
  baseUrl: string;
  token?: string;
} {
  let token = rawToken?.trim() || undefined;
  let urlInput = rawUrl.trim();

  // Allow pasting a full share link into the token field (e.g. https://calendar.example.com/#share=TOKEN).
  if (token) {
    const shareInToken = token.match(/#share=([A-Za-z0-9_:-]+)/);
    if (shareInToken) {
      if (!urlInput && /^https?:\/\//i.test(token)) {
        urlInput = token;
      }
      token = shareInToken[1];
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(urlInput);
  } catch {
    throw new Error('Ungültige Kalender-URL. Bitte eine vollständige http(s)-Adresse angeben.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Nur http:// oder https:// URLs werden unterstützt.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Die URL darf keine Zugangsdaten enthalten.');
  }
  if (parsed.search) {
    throw new Error('Die URL darf keine Query-Parameter enthalten.');
  }

  if (!allowedOrigins.includes(parsed.origin)) {
    throw new Error('Dieser Kalender-Host ist für diese Instanz nicht freigegeben (EXTERNAL_CALENDAR_ALLOWED_ORIGINS).');
  }

  // Extract token from #share=... in the URL if token wasn't supplied separately.
  if (!token && parsed.hash) {
    const match = parsed.hash.match(/^#share=([A-Za-z0-9_:-]+)$/);
    if (match) token = match[1];
  }

  const basePath = parsed.pathname.replace(/\/+$/, '');
  const baseUrl = `${parsed.origin}${basePath}`;
  return { baseUrl, token };
}

function sanitizeExternalId(rawId: string): string {
  const safe = rawId.replace(/[^\w-]/g, '-');
  const prefixed = safe.startsWith(SH_EVENT_PREFIX) ? safe : `${SH_EVENT_PREFIX}${safe}`;
  return prefixed.slice(0, 150);
}

function toExternalEventType(eventType: ScheduleEvent['eventType']): ExternalCalendarEventType {
  if (eventType === 'aufbautermin') return 'probentermin';
  return eventType;
}

function formatPushedTitle(event: ScheduleEvent | ManagedEvent): string {
  const rawTitle = (event.title || '').trim();
  if (event.eventType !== 'aufbautermin') {
    return rawTitle.slice(0, 300);
  }
  const prefix = 'activity' in event
    ? (ACTIVITY_PREFIX[event.activity] ?? '[Aufbau]')
    : '[Aufbau]';
  if (rawTitle.startsWith('[')) return rawTitle.slice(0, 300);
  return (rawTitle ? `${prefix} ${rawTitle}` : prefix).slice(0, 300);
}

/**
 * Reconciles people & events pulled from an external calendar into StageHarbour's workspace schedule.
 * - Preserves all existing StageHarbour members (never deletes members referenced by management).
 * - Preserves all StageHarbour-owned events (`source !== 'termin_planer'`).
 * - Ignores `sh-*` events in `remoteEvents` so pushed events never echo back as duplicates.
 */
export function reconcilePullFromExternalCalendar(
  currentMembers: readonly ScheduleMember[],
  currentEvents: readonly ScheduleEvent[],
  remotePersons: readonly ExternalCalendarPerson[],
  remoteEvents: readonly unknown[],
): {
  members: ScheduleMember[];
  events: ScheduleEvent[];
  pulledCount: number;
  skippedCount: number;
  changed: boolean;
} {
  const members = currentMembers.map(m => ({ ...m }));
  const memberIndexById = new Map(members.map((m, idx) => [m.id, idx]));
  const memberIdByLowerName = new Map(members.map(m => [m.name.trim().toLowerCase(), m.id]));
  const remoteToLocalPersonId = new Map<string, string>();

  for (const person of remotePersons) {
    if (!person || typeof person.id !== 'string' || !person.id.trim()) continue;
    const id = person.id.trim().slice(0, 150);
    const name = (typeof person.name === 'string' && person.name.trim() ? person.name.trim() : id).slice(0, 120);
    const validColor = typeof person.color === 'string' && VALID_HEX.test(person.color) ? person.color : undefined;

    const existingIdx = memberIndexById.get(id);
    if (existingIdx !== undefined) {
      members[existingIdx] = {
        ...members[existingIdx]!,
        name,
        ...(validColor ? { color: validColor } : {}),
      };
      remoteToLocalPersonId.set(id, id);
      continue;
    }

    const byName = memberIdByLowerName.get(name.toLowerCase());
    if (byName && !Array.from(remoteToLocalPersonId.values()).includes(byName)) {
      remoteToLocalPersonId.set(id, byName);
      continue;
    }

    const color = validColor ?? IMPORT_PALETTE[members.length % IMPORT_PALETTE.length]!;
    members.push({ id, name, color });
    memberIndexById.set(id, members.length - 1);
    memberIdByLowerName.set(name.toLowerCase(), id);
    remoteToLocalPersonId.set(id, id);
  }

  const localOwned = currentEvents.filter(e => e.source !== 'termin_planer');
  const seenIds = new Set(localOwned.map(e => e.id));
  const pulled: ScheduleEvent[] = [];
  let skippedCount = 0;

  for (const item of remoteEvents) {
    if (!item || typeof item !== 'object') { skippedCount++; continue; }
    const e = item as Record<string, unknown>;
    const rawId = typeof e.id === 'string' ? e.id.trim() : '';
    if (!rawId) { skippedCount++; continue; }
    // StageHarbour owns `sh-*` events — never pull them back as external events.
    if (rawId.startsWith(SH_EVENT_PREFIX)) continue;

    const rawType = typeof e.eventType === 'string' ? e.eventType : '';
    if (!EXTERNAL_EVENT_TYPES.includes(rawType as ExternalCalendarEventType)) { skippedCount++; continue; }
    const eventType = rawType as ExternalCalendarEventType;

    let personId: string | undefined;
    const rawPerson = typeof e.person === 'string' ? e.person.trim() : '';
    if (rawPerson) {
      const mapped = remoteToLocalPersonId.get(rawPerson);
      if (mapped) {
        personId = mapped;
      } else if (memberIndexById.has(rawPerson)) {
        personId = rawPerson;
      } else {
        const id = rawPerson.slice(0, 150);
        const color = IMPORT_PALETTE[members.length % IMPORT_PALETTE.length]!;
        members.push({ id, name: rawPerson.slice(0, 120), color });
        memberIndexById.set(id, members.length - 1);
        remoteToLocalPersonId.set(rawPerson, id);
        personId = id;
      }
    }

    const allDay = typeof e.allDay === 'boolean' ? e.allDay : true;
    const start = typeof e.start === 'string' ? e.start : '';
    let end = typeof e.end === 'string' ? e.end : '';
    if (allDay && isValidIsoDate(start) && (!end || end === start)) {
      end = addDaysIso(start, 1);
    }

    const id = /^[\w-]{1,150}$/.test(rawId) ? rawId : `tp-${rawId.replace(/[^\w-]/g, '-').slice(0, 140)}`;
    if (seenIds.has(id)) { skippedCount++; continue; }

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
    seenIds.add(parsed.data.id);
    pulled.push(parsed.data);
  }

  const nextEvents = [...localOwned, ...pulled];
  const changed = JSON.stringify(currentMembers) !== JSON.stringify(members)
    || JSON.stringify(currentEvents) !== JSON.stringify(nextEvents);

  return {
    members,
    events: nextEvents,
    pulledCount: pulled.length,
    skippedCount,
    changed,
  };
}

/**
 * Builds the reconciled `events` array to push to the external calendar.
 * - Preserves all non-`sh-*` events currently in the remote calendar untouched.
 * - Replaces the `sh-*` slice with StageHarbour's management sessions, tour shows, and manual StageHarbour events.
 * - Maps StageHarbour's `aufbautermin` (truck pickup, load-in, workshop, strike) to `probentermin` with a clear prefix.
 */
export function buildPushEventsForExternalCalendar(
  localScheduleEvents: readonly ScheduleEvent[],
  managementRecords: readonly ManagementRecord[],
  remotePersons: readonly ExternalCalendarPerson[],
  remoteEvents: readonly unknown[],
  localMembers: readonly ScheduleMember[] = [],
): {
  events: unknown[];
  pushedCount: number;
  changed: boolean;
} {
  const remotePersonIds = new Set(remotePersons.map(p => p.id));
  const remotePersonIdByLowerName = new Map(remotePersons.map(p => [p.name.trim().toLowerCase(), p.id]));
  const localMemberById = new Map(localMembers.map(m => [m.id, m]));

  const managedEvents = projectManagement(managementRecords, false);
  const transferred = new Set(
    managementRecords
      .filter(r => r.kind === 'booking' && r.sourceId)
      .map(r => r.kind === 'booking' ? `${r.productionId}/${r.sourceId}` : ''),
  );
  const localOwned = localScheduleEvents.filter(e =>
    e.source !== 'termin_planer'
    && (e.source !== 'booking' || !transferred.has(`${e.productionId}/${e.bookingId}`)),
  );

  const stageHarbourEvents: (ScheduleEvent | ManagedEvent)[] = [...localOwned, ...managedEvents];
  const pushedEvents: ExternalCalendarEvent[] = [];
  const usedIds = new Set<string>();

  for (const evt of stageHarbourEvents) {
    let remotePersonId: string | undefined;
    if (evt.eventType === 'nicht_da') {
      if (!evt.personId) continue;
      if (remotePersonIds.has(evt.personId)) {
        remotePersonId = evt.personId;
      } else {
        const localMember = localMemberById.get(evt.personId);
        if (localMember) {
          remotePersonId = remotePersonIdByLowerName.get(localMember.name.trim().toLowerCase());
        }
      }
      if (!remotePersonId) continue;
    }

    const id = sanitizeExternalId(evt.id);
    if (usedIds.has(id)) continue;
    usedIds.add(id);

    const extEvent: ExternalCalendarEvent = {
      id,
      eventType: toExternalEventType(evt.eventType),
      title: formatPushedTitle(evt),
      allDay: evt.allDay,
      start: evt.start,
      end: evt.end,
      ...(remotePersonId ? { person: remotePersonId } : {}),
      ...(evt.location ? { location: evt.location.slice(0, 5000) } : {}),
      ...(evt.comment ? { comment: evt.comment.slice(0, 5000) } : {}),
    };
    pushedEvents.push(extEvent);
  }

  const preservedRemote = remoteEvents.filter(item => {
    if (!item || typeof item !== 'object') return false;
    const id = (item as { id?: unknown }).id;
    return typeof id !== 'string' || !id.startsWith(SH_EVENT_PREFIX);
  });

  const merged = [...preservedRemote, ...pushedEvents];

  const existingSh = remoteEvents.filter(item => {
    if (!item || typeof item !== 'object') return false;
    const id = (item as { id?: unknown }).id;
    return typeof id === 'string' && id.startsWith(SH_EVENT_PREFIX);
  });

  const changed = JSON.stringify(existingSh) !== JSON.stringify(pushedEvents);

  return {
    events: merged,
    pushedCount: pushedEvents.length,
    changed,
  };
}
