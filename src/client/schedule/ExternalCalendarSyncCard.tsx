import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { request } from '../api.js';
import { useLocale } from '../i18n.js';

interface ExternalCalendarStatus {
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

interface SyncResult {
  status: ExternalCalendarStatus;
  pulledCount: number;
  pushedCount: number;
  skippedCount: number;
  scheduleVersion: number;
}

async function api<T>(path: string, body?: unknown, method?: string): Promise<T> {
  return await request(path, body, method) as T;
}

export function ExternalCalendarSyncCard({ workspaceId, isAdmin, onSynced }: {
  workspaceId: string;
  isAdmin: boolean;
  onSynced: () => Promise<void>;
}) {
  const { t, locale } = useLocale();
  const basePath = `/api/workspaces/${encodeURIComponent(workspaceId)}/schedule/external-calendar`;

  const [status, setStatus] = useState<ExternalCalendarStatus | null>(null);
  const [baseUrl, setBaseUrl] = useState('');
  const [token, setToken] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadStatus = useCallback(async () => {
    try {
      const data = await api<ExternalCalendarStatus>(basePath);
      setStatus(data);
      setBaseUrl(data.baseUrl || (data.allowedOrigins.length === 1 ? data.allowedOrigins[0]! : ''));
      setEnabled(data.configured ? data.enabled : true);
    } catch {
      // Non-fatal: card stays hidden if endpoint unavailable.
    }
  }, [basePath]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (!isAdmin || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await api<ExternalCalendarStatus>(
        basePath,
        { baseUrl: baseUrl.trim(), ...(token.trim() ? { token: token.trim() } : {}), enabled },
        'PUT',
      );
      setStatus(saved);
      setBaseUrl(saved.baseUrl);
      setEnabled(saved.enabled);
      setToken('');
      setNotice(t('External calendar connection saved.', 'Externe Kalenderverbindung gespeichert.'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Saving failed.', 'Speichern fehlgeschlagen.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleSync() {
    if (busy || !status?.configured) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api<SyncResult>(`${basePath}/sync`, {}, 'POST');
      setStatus(result.status);
      await onSynced();
      setNotice(t(
        `Synced with external calendar: ${result.pulledCount} pulled, ${result.pushedCount} pushed.`,
        `Mit externem Kalender synchronisiert: ${result.pulledCount} übernommen, ${result.pushedCount} übertragen.`,
      ));
    } catch (err) {
      await loadStatus();
      setError(err instanceof Error ? err.message : t('Sync failed.', 'Synchronisierung fehlgeschlagen.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    if (!isAdmin || busy || !status?.configured) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(basePath, undefined, 'DELETE');
      setStatus(prev => prev ? {
        ...prev,
        configured: false,
        enabled: false,
        baseUrl: '',
        hasToken: false,
        lastSyncedAt: null,
        lastStatus: null,
        lastError: null,
        lastPulledCount: null,
        lastPushedCount: null,
      } : null);
      setBaseUrl(status.allowedOrigins.length === 1 ? status.allowedOrigins[0]! : '');
      setToken('');
      setEnabled(true);
      setNotice(t('External calendar disconnected.', 'Externe Kalenderverbindung getrennt.'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not disconnect.', 'Verbindung konnte nicht getrennt werden.'));
    } finally {
      setBusy(false);
    }
  }

  if (!status || !status.featureEnabled) return null;
  if (!status.configured && !isAdmin) return null;

  return <article className="schedule-calendar-card">
    <div className="schedule-header">
      <div>
        <h3 style={{ margin: 0 }}>{t('External calendar two-way sync', 'Externer Kalender (Zwei-Wege-Sync)')}</h3>
        <p className="muted" style={{ margin: '.25rem 0 0' }}>
          {t(
            'Pulls team absences (Nicht da) and calendar entries from the connected calendar and pushes StageHarbour rehearsals, logistics/build sessions and shows back.',
            'Übernimmt Abwesenheiten (Nicht da) und Termine aus dem verbundenen Kalender und überträgt StageHarbour-Proben, Fahrten/Aufbautermine und Aufführungen zurück.',
          )}
        </p>
      </div>
      {status.configured && <div className="schedule-header-actions">
        <button type="button" disabled={busy} onClick={() => void handleSync()}>
          {busy ? t('Syncing…', 'Synchronisiere…') : t('Sync now', 'Jetzt synchronisieren')}
        </button>
      </div>}
    </div>

    {status.configured && <p className="schedule-timeline-meta" style={{ margin: '.5rem 0' }}>
      <strong>{status.baseUrl}</strong>
      {' · '}
      {status.enabled ? t('Auto-sync active', 'Auto-Sync aktiv') : t('Auto-sync paused', 'Auto-Sync pausiert')}
      {status.lastSyncedAt && <>
        {' · '}
        {t('Last sync:', 'Letzter Sync:')}{' '}
        {new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(status.lastSyncedAt))}
      </>}
      {status.lastPulledCount !== null && status.lastPushedCount !== null && <>
        {' · '}
        {t(`${status.lastPulledCount} pulled / ${status.lastPushedCount} pushed`, `${status.lastPulledCount} übernommen / ${status.lastPushedCount} übertragen`)}
      </>}
    </p>}

    {status.lastStatus === 'error' && status.lastError && !error && (
      <p className="error" role="alert" style={{ margin: '.5rem 0' }}>{status.lastError}</p>
    )}
    {notice && <p className="success" role="status" style={{ margin: '.5rem 0' }}>{notice}</p>}
    {error && <p className="error" role="alert" style={{ margin: '.5rem 0' }}>{error}</p>}

    {isAdmin && <details open={!status.configured} style={{ marginTop: '.5rem' }}>
      <summary>{status.configured ? t('Connection settings', 'Verbindungseinstellungen') : t('Connect external calendar', 'Externen Kalender verbinden')}</summary>
      <p className="muted" style={{ margin: '.5rem 0' }}>
        {t(
          'Create a scoped share link with edit permission ("Kalender bearbeiten") in your external calendar and paste its URL and token (or full #share=… link) below.',
          'Erstellen Sie im externen Kalender einen Freigabe-Link mit Recht „Kalender bearbeiten“ und fügen Sie unten URL sowie Token (oder den kompletten #share=…-Link) ein.',
        )}
      </p>
      <form className="schedule-form" onSubmit={event => void handleSave(event)}>
        <label>{t('Calendar URL', 'Kalender-URL')}
          <input
            type="url"
            required
            value={baseUrl}
            placeholder={status.allowedOrigins[0] ?? 'https://calendar.example.com'}
            onChange={event => setBaseUrl(event.target.value)}
          />
        </label>
        <label>{t('Share token (edit scope)', 'Freigabe-Token („Kalender bearbeiten“)')}
          <input
            type="password"
            required={!status.hasToken}
            value={token}
            placeholder={status.hasToken
              ? t('Leave blank to keep stored token', 'Leer lassen, um gespeicherten Token zu behalten')
              : t('Paste token or #share=… link', 'Token oder #share=…-Link einfügen')}
            onChange={event => setToken(event.target.value)}
          />
        </label>
        <label>
          <input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />{' '}
          {t('Sync automatically on changes and every 3 minutes', 'Automatisch bei Änderungen und alle 3 Minuten synchronisieren')}
        </label>
        <div className="schedule-header-actions">
          <button type="submit" disabled={busy}>{t('Save connection', 'Verbindung speichern')}</button>
          {status.configured && <button type="button" className="quiet" disabled={busy} onClick={() => void handleDisconnect()}>
            {t('Disconnect', 'Verbindung trennen')}
          </button>}
        </div>
      </form>
    </details>}
  </article>;
}
