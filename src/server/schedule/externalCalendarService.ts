import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import {
  buildPushEventsForExternalCalendar,
  parseExternalCalendarConfigInput,
  reconcilePullFromExternalCalendar,
  type ExternalCalendarPerson,
} from '../../shared/externalCalendarSync.js';
import type { Database } from '../db/connection.js';
import { workspace, workspaceExternalCalendar, workspaceSchedule } from '../db/schema.js';
import { AccessError } from '../identity/access.js';
import { loadManagementRecords } from '../management/routes.js';

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export interface ExternalCalendarStatus {
  featureEnabled: boolean;
  allowedOrigins: string[];
  configured: boolean;
  enabled: boolean;
  baseUrl: string;
  hasToken: boolean;
  lastSyncedAt: string | null;
  lastStatus: 'ok' | 'error' | null;
  lastError: string | null;
  lastPulledCount: number | null;
  lastPushedCount: number | null;
}

export interface ExternalCalendarSyncResult {
  status: ExternalCalendarStatus;
  pulledCount: number;
  pushedCount: number;
  skippedCount: number;
  scheduleVersion: number;
}

interface RemoteCalendarPayload {
  events: unknown[];
  version: number;
}

function deriveKey(secret: string): Buffer {
  return crypto.createHash('sha256').update('stageharbour:external-calendar-token:').update(secret).digest();
}

export function encryptShareToken(token: string, secret: string): string {
  const key = deriveKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptShareToken(ciphertext: string, secret: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Ungültiges gespeichertes Token-Format.');
  }
  const key = deriveKey(secret);
  const iv = Buffer.from(parts[1]!, 'base64url');
  const tag = Buffer.from(parts[2]!, 'base64url');
  const data = Buffer.from(parts[3]!, 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function sanitizeError(err: unknown, token?: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  const cleaned = token ? raw.split(token).join('[REDACTED]') : raw;
  return cleaned.slice(0, 500);
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error('Antwort des externen Kalenders ist zu groß.');
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new Error('Antwort des externen Kalenders ist zu groß.');
  }
  return text;
}

export type ExternalCalendarSyncService = ReturnType<typeof createExternalCalendarSync>;

export function createExternalCalendarSync(
  db: Database,
  secret: string,
  allowedOrigins: readonly string[],
  options: {
    fetchImpl?: typeof fetch;
    clock?: () => Date;
  } = {},
) {
  const normalizedAllowed = [...new Set(allowedOrigins)];
  const featureEnabled = normalizedAllowed.length > 0;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const clock = options.clock ?? (() => new Date());
  const inFlight = new Map<string, Promise<ExternalCalendarSyncResult>>();
  const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();

  function rowToStatus(row?: typeof workspaceExternalCalendar.$inferSelect): ExternalCalendarStatus {
    if (!featureEnabled || !row) {
      return {
        featureEnabled,
        allowedOrigins: normalizedAllowed,
        configured: false,
        enabled: false,
        baseUrl: '',
        hasToken: false,
        lastSyncedAt: null,
        lastStatus: null,
        lastError: null,
        lastPulledCount: null,
        lastPushedCount: null,
      };
    }
    return {
      featureEnabled,
      allowedOrigins: normalizedAllowed,
      configured: true,
      enabled: row.enabled,
      baseUrl: row.baseUrl,
      hasToken: Boolean(row.tokenCiphertext),
      lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
      lastStatus: row.lastStatus ?? null,
      lastError: row.lastError ?? null,
      lastPulledCount: row.lastPulledCount ?? null,
      lastPushedCount: row.lastPushedCount ?? null,
    };
  }

  function assertFeatureEnabled() {
    if (!featureEnabled) {
      throw new AccessError(403, 'Externe Kalendersynchronisierung ist für diese Instanz deaktiviert.');
    }
  }

  function assertAllowedUrl(baseUrl: string) {
    let origin: string;
    try {
      origin = new URL(baseUrl).origin;
    } catch {
      throw new AccessError(400, 'Ungültige externe Kalender-URL.');
    }
    if (!normalizedAllowed.includes(origin)) {
      throw new AccessError(403, 'Der konfigurierte Kalender-Host ist nicht mehr in EXTERNAL_CALENDAR_ALLOWED_ORIGINS freigegeben.');
    }
  }

  async function remoteJson<T>(
    url: string,
    token: string,
    init?: { method?: string; body?: unknown },
  ): Promise<{ status: number; data: T | null; errorText?: string }> {
    const response = await fetchImpl(url, {
      method: init?.method ?? 'GET',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      let errorText = `HTTP ${response.status}`;
      try {
        const text = await readBoundedText(response, 64 * 1024);
        const parsed = JSON.parse(text) as { error?: string };
        if (parsed?.error) errorText = `${errorText}: ${String(parsed.error).slice(0, 200)}`;
      } catch { /* ignore body parse failure */ }
      return { status: response.status, data: null, errorText };
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType && !contentType.toLowerCase().includes('application/json')) {
      throw new Error('Unerwarteter Content-Type vom externen Kalender.');
    }

    const text = await readBoundedText(response, MAX_RESPONSE_BYTES);
    const data = JSON.parse(text) as T;
    return { status: response.status, data };
  }

  async function fetchRemoteState(baseUrl: string, token: string): Promise<{
    persons: ExternalCalendarPerson[];
    calendar: RemoteCalendarPayload;
  }> {
    assertAllowedUrl(baseUrl);
    const [personsRes, calRes] = await Promise.all([
      remoteJson<unknown>(`${baseUrl}/api/shared/persons`, token),
      remoteJson<unknown>(`${baseUrl}/api/shared/calendar`, token),
    ]);

    if (personsRes.status === 401 || personsRes.status === 403 || calRes.status === 401 || calRes.status === 403) {
      throw new AccessError(400, 'Der externe Kalender hat den Freigabe-Token abgelehnt. Bitte einen „Kalender bearbeiten“-Link verwenden.');
    }
    if (!personsRes.data || !Array.isArray(personsRes.data)) {
      throw new Error(`Personen konnten nicht vom externen Kalender geladen werden (${personsRes.errorText ?? 'ungültige Antwort'}).`);
    }
    if (
      !calRes.data
      || typeof calRes.data !== 'object'
      || !Array.isArray((calRes.data as { events?: unknown }).events)
      || typeof (calRes.data as { version?: unknown }).version !== 'number'
    ) {
      throw new Error(`Kalender konnte nicht vom externen Kalender geladen werden (${calRes.errorText ?? 'ungültige Antwort'}).`);
    }

    return {
      persons: personsRes.data as ExternalCalendarPerson[],
      calendar: {
        events: (calRes.data as { events: unknown[] }).events,
        version: (calRes.data as { version: number }).version,
      },
    };
  }

  async function getStatus(workspaceId: string): Promise<ExternalCalendarStatus> {
    if (!featureEnabled) return rowToStatus(undefined);
    const [row] = await db.select().from(workspaceExternalCalendar)
      .where(eq(workspaceExternalCalendar.workspaceId, workspaceId));
    return rowToStatus(row);
  }

  async function saveConfig(
    workspaceId: string,
    actorId: string,
    input: { baseUrl: string; token?: string; enabled?: boolean },
  ): Promise<ExternalCalendarStatus> {
    assertFeatureEnabled();
    let parsed: { baseUrl: string; token?: string };
    try {
      parsed = parseExternalCalendarConfigInput(input.baseUrl, input.token, normalizedAllowed);
    } catch (err) {
      throw new AccessError(400, err instanceof Error ? err.message : 'Ungültige Kalender-Konfiguration.');
    }

    const [existing] = await db.select().from(workspaceExternalCalendar)
      .where(eq(workspaceExternalCalendar.workspaceId, workspaceId));

    const tokenCiphertext = parsed.token
      ? encryptShareToken(parsed.token, secret)
      : existing?.tokenCiphertext;

    if (!tokenCiphertext) {
      throw new AccessError(400, 'Bitte einen Freigabe-Token („Kalender bearbeiten“) angeben.');
    }

    const now = clock();
    const enabled = input.enabled ?? existing?.enabled ?? true;

    const [saved] = await db.insert(workspaceExternalCalendar).values({
      workspaceId,
      baseUrl: parsed.baseUrl,
      tokenCiphertext,
      enabled,
      updatedBy: actorId,
      createdAt: now,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: workspaceExternalCalendar.workspaceId,
      set: {
        baseUrl: parsed.baseUrl,
        tokenCiphertext,
        enabled,
        updatedBy: actorId,
        updatedAt: now,
      },
    }).returning();

    return rowToStatus(saved);
  }

  async function deleteConfig(workspaceId: string): Promise<void> {
    assertFeatureEnabled();
    const timer = pendingTimers.get(workspaceId);
    if (timer) {
      clearTimeout(timer);
      pendingTimers.delete(workspaceId);
    }
    await db.delete(workspaceExternalCalendar).where(eq(workspaceExternalCalendar.workspaceId, workspaceId));
  }

  async function runSync(workspaceId: string, actorId: string | null = null): Promise<ExternalCalendarSyncResult> {
    assertFeatureEnabled();
    const [configRow] = await db.select().from(workspaceExternalCalendar)
      .where(eq(workspaceExternalCalendar.workspaceId, workspaceId));
    if (!configRow) {
      throw new AccessError(404, 'Für diesen Arbeitsbereich ist kein externer Kalender konfiguriert.');
    }

    let token: string | undefined;
    try {
      assertAllowedUrl(configRow.baseUrl);
      token = decryptShareToken(configRow.tokenCiphertext, secret);

      // 1. Pull remote persons & calendar
      const initialRemote = await fetchRemoteState(configRow.baseUrl, token);

      // 2. Reconcile pulled events & members into StageHarbour's workspace_schedule
      const localState = await db.transaction(async tx => {
        await tx.select({ id: workspace.id }).from(workspace)
          .where(eq(workspace.id, workspaceId)).for('no key update');

        const [scheduleRow] = await tx.select({
          version: workspaceSchedule.version,
          members: workspaceSchedule.members,
          events: workspaceSchedule.events,
          holidayCalendars: workspaceSchedule.holidayCalendars,
        }).from(workspaceSchedule).where(eq(workspaceSchedule.workspaceId, workspaceId));

        const currentMembers = scheduleRow?.members ?? [];
        const currentEvents = scheduleRow?.events ?? [];
        const currentVersion = scheduleRow?.version ?? 0;

        const pull = reconcilePullFromExternalCalendar(
          currentMembers,
          currentEvents,
          initialRemote.persons,
          initialRemote.calendar.events,
        );

        let nextVersion = currentVersion;
        if (pull.changed) {
          nextVersion = currentVersion + 1;
          if (!scheduleRow) {
            await tx.insert(workspaceSchedule).values({
              workspaceId,
              version: nextVersion,
              members: pull.members,
              events: pull.events,
              holidayCalendars: [],
              updatedBy: actorId,
            });
          } else {
            await tx.update(workspaceSchedule).set({
              version: nextVersion,
              members: pull.members,
              events: pull.events,
              updatedBy: actorId,
              updatedAt: clock(),
            }).where(eq(workspaceSchedule.workspaceId, workspaceId));
          }
        }

        const managementRecords = await loadManagementRecords(tx, workspaceId);
        return {
          version: nextVersion,
          members: pull.members,
          events: pull.events,
          pulledCount: pull.pulledCount,
          skippedCount: pull.skippedCount,
          managementRecords,
        };
      });

      // 3. Push StageHarbour-owned events (management sessions, shows, manual events)
      let remote = initialRemote;
      let pushedCount = 0;

      for (let attempt = 0; attempt < 3; attempt++) {
        const push = buildPushEventsForExternalCalendar(
          localState.events,
          localState.managementRecords,
          remote.persons,
          remote.calendar.events,
          localState.members,
        );
        pushedCount = push.pushedCount;
        if (!push.changed) break;

        const res = await remoteJson<{ success?: boolean; version?: number }>(
          `${configRow.baseUrl}/api/shared/calendar`,
          token,
          {
            method: 'POST',
            body: { version: remote.calendar.version, events: push.events },
          },
        );

        if (res.status >= 200 && res.status < 300) break;

        if (res.status === 401 || res.status === 403) {
          throw new AccessError(400, 'Der Freigabe-Token hat keine Schreibrechte (Scope „Kalender bearbeiten“ erforderlich).');
        }
        if ((res.status === 409 || res.status === 503) && attempt < 2) {
          if (res.status === 503) {
            await new Promise(resolve => setTimeout(resolve, 250));
          }
          remote = await fetchRemoteState(configRow.baseUrl, token);
          continue;
        }
        throw new Error(`Push zum externen Kalender fehlgeschlagen (${res.errorText ?? `HTTP ${res.status}`}).`);
      }

      const now = clock();
      const [updated] = await db.update(workspaceExternalCalendar).set({
        lastSyncedAt: now,
        lastStatus: 'ok',
        lastError: null,
        lastPulledCount: localState.pulledCount,
        lastPushedCount: pushedCount,
        updatedAt: now,
      }).where(eq(workspaceExternalCalendar.workspaceId, workspaceId)).returning();

      return {
        status: rowToStatus(updated),
        pulledCount: localState.pulledCount,
        pushedCount,
        skippedCount: localState.skippedCount,
        scheduleVersion: localState.version,
      };
    } catch (err) {
      const message = sanitizeError(err, token);
      const now = clock();
      await db.update(workspaceExternalCalendar).set({
        lastSyncedAt: now,
        lastStatus: 'error',
        lastError: message,
        updatedAt: now,
      }).where(eq(workspaceExternalCalendar.workspaceId, workspaceId));
      throw err;
    }
  }

  function syncWorkspace(workspaceId: string, actorId: string | null = null): Promise<ExternalCalendarSyncResult> {
    const existing = inFlight.get(workspaceId);
    if (existing) return existing;
    const promise = runSync(workspaceId, actorId).finally(() => {
      inFlight.delete(workspaceId);
    });
    inFlight.set(workspaceId, promise);
    return promise;
  }

  function scheduleSync(workspaceId: string, delayMs = 1500): void {
    if (!featureEnabled) return;
    const existingTimer = pendingTimers.get(workspaceId);
    if (existingTimer) clearTimeout(existingTimer);
    const timer = setTimeout(() => {
      pendingTimers.delete(workspaceId);
      void db.select({ enabled: workspaceExternalCalendar.enabled })
        .from(workspaceExternalCalendar)
        .where(eq(workspaceExternalCalendar.workspaceId, workspaceId))
        .then(([row]) => {
          if (!row?.enabled) return;
          return syncWorkspace(workspaceId, null);
        })
        .catch(() => { /* Error is persisted in workspace_external_calendar.lastError */ });
    }, delayMs);
    timer.unref?.();
    pendingTimers.set(workspaceId, timer);
  }

  async function syncAllEnabled(): Promise<void> {
    if (!featureEnabled) return;
    const rows = await db.select({ workspaceId: workspaceExternalCalendar.workspaceId })
      .from(workspaceExternalCalendar)
      .where(eq(workspaceExternalCalendar.enabled, true));
    for (const row of rows) {
      try {
        await syncWorkspace(row.workspaceId, null);
      } catch {
        // Error recorded in workspace_external_calendar.lastError
      }
    }
  }

  function close(): void {
    for (const timer of pendingTimers.values()) clearTimeout(timer);
    pendingTimers.clear();
  }

  return {
    featureEnabled,
    getStatus,
    saveConfig,
    deleteConfig,
    syncWorkspace,
    scheduleSync,
    syncAllEnabled,
    close,
  };
}
