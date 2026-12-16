import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  addDaysIso, berlinInstant, exportScheduleIcs, findAvailabilityConflicts, findHolidayOverlaps,
  importTerminPlanerJson, isValidIsoDate, scheduleEventSchema, type HolidayCalendar, type SchedulePayload,
  type ScheduleEvent, type ScheduleEventType, type ScheduleMember,
} from '../../shared/schedule.js';
import { ApiError, request } from '../api.js';
import { useLocale } from '../i18n.js';
import { localCapabilities } from '../local/mode.js';
import { HolidayCalendars } from './HolidayCalendars.js';
import { ExternalCalendarSyncCard } from './ExternalCalendarSyncCard.js';
import { sceneListSchema } from '../../shared/layout.js';
import { managementViewSchema, type ManagementRecord } from '../../shared/management.js';
import { combineSchedule, type ManagedEvent } from '../../shared/managementCalendar.js';
import { workspaceHash } from '../workspaceRoutes.js';
import { replaceWorkspaceSchedule, useWorkspaceSchedule } from './scheduleStore.js';
import './schedule.css';

async function api<T>(path: string, body?: unknown, method?: string): Promise<T> {
  return await request(path, body, method) as T;
}

type FilterMode = 'all' | 'shows' | 'rehearsals' | 'unavailable';
type FeedSummary = { id: string; label: string; includeUnavailable: boolean; createdAt: string };

export default function SchedulePage({ workspaceId, canEdit = true, isAdmin = false }: {
  workspaceId: string;
  canEdit?: boolean;
  isAdmin?: boolean;
}) {
  const { t, locale } = useLocale();
  const { members, manualEvents, events: baseEvents, holidays } = useWorkspaceSchedule();
  const [records, setRecords] = useState<ManagementRecord[]>([]);
  const [deadlines, setDeadlines] = useState(false);
  const events: (ScheduleEvent | ManagedEvent)[] = combineSchedule(baseEvents, records, deadlines);
  const hosted = !localCapabilities.local;
  const [productions, setProductions] = useState<{id: string; name: string}[]>([]);
  const [productionId, setProductionId] = useState(productions.length === 1 ? productions[0]!.id : '');

  const [version, setVersion] = useState<number>();
  const [calendars, setCalendars] = useState<HolidayCalendar[]>([]);
  const [saving, setSaving] = useState(false);
  const [conflicted, setConflicted] = useState(false);
  const [feeds, setFeeds] = useState<FeedSummary[]>([]);
  const [feedLabel, setFeedLabel] = useState('');
  const [newFeedUrl, setNewFeedUrl] = useState('');

  const [today] = useState(() => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date()));
  const [selectedDay, setSelectedDay] = useState(hosted ? today : '2027-02-20');
  const [month, setMonth] = useState(() => ({ year: Number(selectedDay.slice(0, 4)), month: Number(selectedDay.slice(5, 7)) - 1 }));
  const [filter, setFilter] = useState<FilterMode>('all');

  // Quick-add form state
  const [eventType, setEventType] = useState<ScheduleEventType>('probentermin');
  const [selectedPerson, setSelectedPerson] = useState('');
  const personId = members.some(m => m.id === selectedPerson) ? selectedPerson : members[0]?.id ?? '';
  const [title, setTitle] = useState('');
  const [startDate, setStartDate] = useState(selectedDay);
  const [endDateInclusive, setEndDateInclusive] = useState(selectedDay);
  const [allDay, setAllDay] = useState(true);
  const [fromTime, setFromTime] = useState('18:00');
  const [toTime, setToTime] = useState('20:00');
  const [location, setLocation] = useState('');
  const [comment, setComment] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadSchedule = useCallback(async () => {
    setError('');
    try {
      const base = `/api/workspaces/${encodeURIComponent(workspaceId)}`;
      const [data, management, scenes] = await Promise.all([
        api<SchedulePayload>(base + '/schedule'), request(base + '/management'), request(base + '/scenes'),
      ]);
      setRecords(managementViewSchema.parse(management).records);
      const names = new Map(sceneListSchema.parse(scenes).map(s => [s.productionId, s.productionName]));
      setProductions(Array.from(names, ([id, name]) => ({ id, name })));
      if (names.size === 1) setProductionId([...names.keys()][0]!);
      setVersion(data.version);
      setCalendars(data.holidayCalendars ?? []);
      setConflicted(false);
      replaceWorkspaceSchedule(data);
      if (hosted && canEdit) {
        const feedData = await api<{ feeds: FeedSummary[] }>(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/schedule/feeds`,
        );
        setFeeds(feedData.feeds);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to load schedule.', 'Kalender konnte nicht geladen werden.'));
    }
  }, [hosted, workspaceId, canEdit, t]);

  useEffect(() => {
    void loadSchedule();
  }, [loadSchedule]);

  async function persist(nextMembers: ScheduleMember[], nextManualEvents: ScheduleEvent[], holidayCalendars = calendars) {
    if (!canEdit || version === undefined || saving || conflicted) return false;
    setError('');
    setNotice('');
    setSaving(true);
    try {
      const saved = await api<SchedulePayload>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/schedule`,
        { version, members: nextMembers, events: nextManualEvents, holidayCalendars },
        'PUT',
      );
      setVersion(saved.version);
      setCalendars(saved.holidayCalendars ?? []);
      setConflicted(false);
      replaceWorkspaceSchedule(saved);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflicted(true);
        setError(t('Someone else updated the schedule. Reload to see the latest version.',
          'Jemand hat den Kalender geändert. Bitte aktuellen Stand neu laden.'));
      } else {
        setError(err instanceof Error ? err.message : t('Saving failed.', 'Speichern fehlgeschlagen.'));
      }
      return false;
    } finally {
      setSaving(false);
    }
  }

  const memberById = useMemo(() => new Map(members.map(m => [m.id, m])), [members]);

  const typeLabels: Record<ScheduleEventType, string> = {
    nicht_da: t('Unavailable (Nicht da)', 'Nicht da'),
    probentermin: t('Rehearsal', 'Probentermin'),
    aufbautermin: t('Build / Load-in', 'Aufbautermin'),
    auffuehrung_plan: t('Performance (Option)', 'Aufführung Plan'),
    auffuehrung: t('Performance (Confirmed)', 'Aufführung'),
  };

  const filteredEvents = useMemo(() => events.filter(e => {
    if (filter === 'all') return true;
    if (filter === 'shows') return e.eventType === 'auffuehrung' || e.eventType === 'auffuehrung_plan';
    if (filter === 'rehearsals') return e.eventType === 'probentermin' || e.eventType === 'aufbautermin';
    return e.eventType === 'nicht_da';
  }), [events, filter]);

  const calendarDays = useMemo(() => buildMonthGrid(month.year, month.month), [month]);

  const monthLabel = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(month.year, month.month, 1)));

  const weekdayLabels = locale.startsWith('de')
    ? ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
    : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const draftSpan = useMemo(() => {
    if (!isValidIsoDate(startDate) || !isValidIsoDate(endDateInclusive) || endDateInclusive < startDate) return null;
    if (allDay) return { start: startDate, end: addDaysIso(endDateInclusive, 1), allDay };
    const start = startDate + 'T' + fromTime + ':00';
    const end = endDateInclusive + 'T' + toTime + ':00';
    try {
      if (berlinInstant(start) < berlinInstant(end)) return { start, end, allDay };
    } catch { /* Invalid wall clock time, including a daylight saving transition. */ }
    return null;
  }, [startDate, endDateInclusive, allDay, fromTime, toTime]);

  const draftConflicts = useMemo(
    () => !draftSpan || eventType === 'nicht_da' ? [] : findAvailabilityConflicts(events, members, draftSpan),
    [eventType, events, members, draftSpan],
  );
  const draftHolidays = useMemo(
    () => draftSpan ? findHolidayOverlaps(holidays, draftSpan) : [],
    [holidays, draftSpan],
  );

  function shiftMonth(delta: number) {
    setMonth(prev => {
      const nextDate = new Date(Date.UTC(prev.year, prev.month + delta, 1));
      return { year: nextDate.getUTCFullYear(), month: nextDate.getUTCMonth() };
    });
  }

  function pickDay(iso: string) {
    setSelectedDay(iso);
    setMonth({ year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)) - 1 });
    setStartDate(iso);
    setEndDateInclusive(iso);
    if (!conflicted && version !== undefined) setError('');
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (!canEdit) return;
    setError('');
    setNotice('');
    if (!draftSpan) return;
    const member = memberById.get(personId);
    const computedTitle = title.trim()
      || (eventType === 'nicht_da' && member ? t(`${member.name} unavailable`, `${member.name} nicht da`) : typeLabels[eventType]);

    const candidate: ScheduleEvent = {
      id: `evt-${crypto.randomUUID()}`,
      eventType,
      title: computedTitle,
      ...draftSpan,
      ...(eventType === 'nicht_da' ? { personId } : productionId ? { productionId } : {}),
      ...(location.trim() ? { location: location.trim() } : {}),
      ...(comment.trim() ? { comment: comment.trim() } : {}),
      source: 'manual',
    };

    const parsed = scheduleEventSchema.safeParse(candidate);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('Invalid event.', 'Ungültiger Termin.'));
      return;
    }
    if (!await persist(members, [...manualEvents, parsed.data])) return;
    setTitle('');
    setComment('');
    setNotice(t('Event added to schedule.', 'Termin zum Kalender hinzugefügt.'));
  }

  async function handleRemove(id: string) {
    if (!canEdit) return;
    setError('');
    setNotice('');
    await persist(members, manualEvents.filter(e => e.id !== id));
  }

  function handleExportIcs() {
    const ics = exportScheduleIcs(combineSchedule(baseEvents, records, false), { calendarName: 'StageHarbour Termine' });
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'stageharbour-termine.ics';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(t('Exported rehearsals, build days & shows as .ics.', 'Proben, Aufbautermine & Aufführungen als .ics exportiert.'));
  }

  async function handleImportJson(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !canEdit) return;
    setError('');
    setNotice('');
    try {
      const parsed = JSON.parse(await file.text());
      const result = importTerminPlanerJson(parsed, members);
      const ids = new Set(manualEvents.map(e => e.id));
      const fresh = result.events.filter(e => {
        if (ids.has(e.id)) return false;
        ids.add(e.id);
        return true;
      });
      if (!await persist(result.members, [...manualEvents, ...fresh])) return;
      const skipped = result.skippedCount + result.events.length - fresh.length;
      setNotice(t(
        `Imported ${fresh.length} events from termin_planer (${skipped} skipped).`,
        `${fresh.length} Termine aus termin_planer importiert (${skipped} übersprungen).`,
      ));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Import failed.', 'Import fehlgeschlagen.'));
    }
  }

  async function handleCreateFeed(event: FormEvent) {
    event.preventDefault();
    if (!hosted || !workspaceId || !canEdit) return;
    const label = feedLabel.trim() || t('Team calendar subscription', 'Team Kalender-Abo');
    setError('');
    setNotice('');
    try {
      const created = await api<FeedSummary & { feedPath: string }>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/schedule/feeds`,
        { label, includeUnavailable: false },
        'POST',
      );
      setFeeds(prev => [created, ...prev]);
      setFeedLabel('');
      setNewFeedUrl(`${window.location.origin}${created.feedPath}`);
      setNotice(t('Calendar subscription link created. Copy it now — it is shown only once.',
        'Kalender-Abo-Link erstellt. Bitte jetzt kopieren — er wird nur einmal angezeigt.'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not create subscription link.', 'Abo-Link konnte nicht erstellt werden.'));
    }
  }

  async function handleRevokeFeed(feedId: string) {
    if (!hosted || !workspaceId || !canEdit) return;
    setError('');
    try {
      await api(`/api/workspaces/${encodeURIComponent(workspaceId)}/schedule/feeds/${encodeURIComponent(feedId)}`, undefined, 'DELETE');
      setFeeds(prev => prev.filter(f => f.id !== feedId));
      setNotice(t('Calendar subscription revoked.', 'Kalender-Abo widerrufen.'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not revoke subscription.', 'Abo konnte nicht widerrufen werden.'));
    }
  }

  const timelineEvents = useMemo(
    () => events.filter(e => e.eventType !== 'nicht_da'),
    [events],
  );

  const busy = saving || version === undefined || conflicted;
  const absences = events.filter(e => e.eventType === 'nicht_da');

  return <section className="schedule-page">
    <div className="schedule-header">
      <div>
        <h2>{t('Team Schedule & Availability', 'Termine & Verfügbarkeit')}</h2>
        <p className="muted" style={{ margin: '.25rem 0 0' }}>
          {t(
            'Rehearsals, build days, confirmed & option bookings, member absences (Nicht da) and regional holidays in one place.',
            'Proben, Aufbautermine, Gastspiele, Abwesenheiten und regionale Ferien und Feiertage im Überblick.',
          )}
        </p>
      </div>
      {!hosted && <small className="muted">{t(
        'Workspace files include team events, absences and imported holidays. Demo bookings from production planning last until reload.',
        'Teamtermine, Abwesenheiten und Ferienkalender werden lokal und in der Arbeitsbereichsdatei gespeichert. Gastspiele aus der Demoplanung gelten bis zum Neuladen.',
      )}</small>}
      <div className="schedule-header-actions">
        {canEdit && <label className="schedule-import-label">
          {t('Import termin_planer JSON', 'termin_planer JSON importieren')}
          <input className="sr-only" type="file" accept=".json,application/json" disabled={busy} onChange={event => void handleImportJson(event)} />
        </label>}
        <button type="button" disabled={version === undefined} onClick={handleExportIcs}>{t('Export .ics calendar', '.ics Kalender exportieren')}</button>
      </div>
    </div>

    {notice && <p className="success" role="status" style={{ margin: 0 }}>{notice}</p>}
    {(error || conflicted) && <div className="error" role="alert" style={{ margin: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '.75rem' }}>
      <span>{error || t('Reload before editing.', 'Vor dem Bearbeiten neu laden.')}</span>
      {(conflicted || version === undefined) && <button type="button" className="quiet" onClick={() => void loadSchedule()}>{t('Reload latest', 'Aktuellen Stand laden')}</button>}
    </div>}

    {canEdit && <details className="schedule-calendar-card">
      <summary>{t('Calendar members', 'Kalendermitglieder')} ({members.length})</summary>
      <p className="muted">{members.map(m => m.name).join(' · ')}</p>
      <form className="schedule-header-actions" onSubmit={async e => {
        e.preventDefault();
        const form = e.currentTarget;
        const name = String(new FormData(form).get('member')).trim();
        if (name && await persist([...members, { id: crypto.randomUUID(), name, color: '#286a62' }], manualEvents)) form.reset();
      }}>
        <label>{t('Name', 'Name')} <input name="member" required maxLength={120} /></label>
        <button disabled={busy || members.length >= 200}>{t('Add to calendar', 'In Kalender aufnehmen')}</button>
      </form>
    </details>}
    <HolidayCalendars calendars={calendars} canEdit={canEdit} saving={busy}
      onSave={next => persist(members, manualEvents, next)} />

    <div className="schedule-toolbar">
      <div className="schedule-month-nav">
        <button type="button" className="quiet" aria-label={t('Previous month', 'Vorheriger Monat')} onClick={() => shiftMonth(-1)}>◀</button>
        <strong>{monthLabel}</strong>
        <button type="button" className="quiet" aria-label={t('Next month', 'Nächster Monat')} onClick={() => shiftMonth(1)}>▶</button>
        <button type="button" className="quiet" onClick={() => pickDay(today)}>{t('Today', 'Heute')}</button>
        {!hosted && <>
          <button type="button" className="quiet" onClick={() => pickDay('2027-02-20')}>Feb 2027</button>
          <button type="button" className="quiet" onClick={() => pickDay('2027-06-05')}>Jun 2027</button>
        </>}
      </div>
      <label><input type="checkbox" checked={deadlines} onChange={e => setDeadlines(e.target.checked)} />
        {t('Task deadlines', 'Aufgabenfristen')}</label>
      <div className="schedule-filters"  role="group" aria-label={t('Filter events', 'Termine filtern')}>
        {([
          ['all', t('All', 'Alle')],
          ['shows', t('Shows', 'Aufführungen')],
          ['rehearsals', t('Rehearsals & Build', 'Proben & Aufbau')],
          ['unavailable', t('Unavailable', 'Nicht da')],
        ] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>
        ))}
      </div>
    </div>

    <div className="schedule-layout">
      <div className="schedule-calendar-card">
        <div className="schedule-weekdays">
          {weekdayLabels.map(day => <div key={day}>{day}</div>)}
        </div>
        <div className="schedule-grid">
          {calendarDays.map(day => {
            const dayEnd = addDaysIso(day.iso, 1);
            const dayEvents = filteredEvents.filter(e => {
              const startDay = e.start.slice(0, 10);
              const endDay = e.allDay || e.end.endsWith('T00:00:00') ? e.end.slice(0, 10) : addDaysIso(e.end.slice(0, 10), 1);
              return startDay < dayEnd && day.iso < endDay;
            });
            const dayHolidays = holidays.filter(h => h.start < dayEnd && day.iso < h.end);
            const hasGroupEvent = dayEvents.some(e => e.eventType !== 'nicht_da');
            const conflicts = hasGroupEvent ? findAvailabilityConflicts(events, members, { start: day.iso, end: dayEnd, allDay: true }) : [];

            return <button
              key={day.iso}
              type="button"
              className={`schedule-day${day.inMonth ? '' : ' is-outside'}${selectedDay === day.iso ? ' is-selected' : ''}`}
              onClick={() => pickDay(day.iso)}
            >
              <div className="schedule-day-head">
                <span>{day.day}</span>
                {conflicts.length > 0 && <span title={t(`${conflicts.length} unavailable`, `${conflicts.length} nicht da`)}>⚠</span>}
              </div>
              {dayHolidays.slice(0, 1).map(h => (
                <span key={h.id} className="schedule-holiday-pill" title={h.name}>{h.name}</span>
              ))}
              {dayEvents.slice(0, 3).map(evt => {
                const member = evt.personId ? memberById.get(evt.personId) : undefined;
                return <span
                  key={evt.id}
                  className={`schedule-event-pill type-${evt.eventType}`}
                  style={evt.eventType === 'nicht_da' && member ? { borderInlineStartColor: member.color } : undefined}
                  title={evt.title}
                >
                  {evt.title}
                </span>;
              })}
              {dayEvents.length > 3 && <span className="schedule-timeline-meta">+{dayEvents.length - 3}</span>}
            </button>;
          })}
        </div>

        <div className="schedule-legend">
          <span><i className="schedule-swatch type-auffuehrung" style={{ background: '#1f614c' }} />{t('Confirmed show', 'Aufführung')}</span>
          <span><i className="schedule-swatch type-auffuehrung_plan" style={{ background: '#f3e0b6', border: '1px dashed #d19b39' }} />{t('Option show', 'Aufführung Plan')}</span>
          <span><i className="schedule-swatch type-probentermin" style={{ background: '#d4e5f4', border: '1px solid #9cc0df' }} />{t('Rehearsal', 'Probentermin')}</span>
          <span><i className="schedule-swatch type-aufbautermin" style={{ background: '#fef3dc', border: '1px solid #e7c27b' }} />{t('Build / Load-in', 'Aufbautermin')}</span>
          <span><i className="schedule-swatch type-nicht_da" />{t('Unavailable (Nicht da)', 'Nicht da')}</span>
          <span><i className="schedule-swatch" style={{ background: '#e4f1fb' }} />{t('Holiday', 'Ferien / Feiertag')}</span>
        </div>
      </div>

      <aside className="schedule-side-card">
        <h3>{t('Add event or unavailability', 'Termin oder Abwesenheit eintragen')}</h3>
        <form className="schedule-form" onSubmit={handleCreate}>
          <label>{t('Type', 'Termintyp')}
            <select value={eventType} onChange={event => setEventType(event.target.value as ScheduleEventType)}>
              <option value="nicht_da">{typeLabels.nicht_da}</option>
              <option value="probentermin">{typeLabels.probentermin}</option>
              <option value="aufbautermin">{typeLabels.aufbautermin}</option>
              <option value="auffuehrung_plan">{typeLabels.auffuehrung_plan}</option>
              <option value="auffuehrung">{typeLabels.auffuehrung}</option>
            </select>
          </label>
          {eventType !== 'nicht_da' && productions.length > 0 && <label>{t('Production', 'Produktion')}
            <select value={productionId} onChange={event => setProductionId(event.target.value)}>
              <option value="">{t('Whole team', 'Gesamtes Team')}</option>
              {productions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>}
          {eventType === 'nicht_da' && <label>{t('Team member', 'Mitglied')}
            <select value={personId} onChange={event => setSelectedPerson(event.target.value)}>
              {members.map(m => <option key={m.id} value={m.id}>{m.name}{m.role ? ` (${m.role})` : ''}</option>)}
            </select>
          </label>}
          <label>{t('Title', 'Titel')}
            <input value={title} maxLength={200}
              placeholder={eventType === 'nicht_da' ? t('e.g. Vacation', 'z. B. Urlaub') : t('e.g. Dress rehearsal', 'z. B. Generalprobe')}
              onChange={event => setTitle(event.target.value)} />
          </label>
          <div className="schedule-form-row">
            <label>{t('From', 'Von')}
              <input type="date" required value={startDate} onChange={event => {
                setStartDate(event.target.value);
                if (event.target.value > endDateInclusive) setEndDateInclusive(event.target.value);
              }} />
            </label>
            <label>{t('To (incl.)', 'Bis (einschl.)')}
              <input type="date" required min={startDate} value={endDateInclusive} onChange={event => setEndDateInclusive(event.target.value)} />
            </label>
          </div>
          <label><input type="checkbox" checked={allDay} onChange={e => setAllDay(e.target.checked)} />
            {t('All day', 'Ganztägig')}</label>
          {!allDay && <>
            <div className="schedule-form-row">
              <label>{t('Start time', 'Beginn')}<input type="time" required value={fromTime} onChange={e => setFromTime(e.target.value)} /></label>
              <label>{t('End time', 'Ende')}<input type="time" required value={toTime} onChange={e => setToTime(e.target.value)} /></label>
            </div>
            <small>{draftSpan ? 'Europe/Berlin' : t('Check the times, including daylight saving changes.', 'Bitte Uhrzeiten und Zeitumstellung prüfen.')}</small>
          </>}
          {eventType !== 'nicht_da' && <label>{t('Location', 'Ort')}
            <input value={location} maxLength={200} placeholder={t('e.g. Saal A / Rehearsal room', 'z. B. Saal A / Proberaum')}
              onChange={event => setLocation(event.target.value)} />
          </label>}
          <label>{t('Note', 'Notiz')}
            <input value={comment} maxLength={500} onChange={event => setComment(event.target.value)} />
          </label>

          {draftSpan && eventType !== 'nicht_da' && (draftConflicts.length > 0 ? (
            <div className="schedule-conflict-box" role="status">
              <strong>{t('Availability conflict:', 'Verfügbarkeitskonflikt:')}</strong>{' '}
              {draftConflicts.map(c => `${c.memberName}${c.comment ? ` (${c.comment})` : ''}`).join(', ')}
            </div>
          ) : (
            <div className="schedule-ok-box">
              {t(`All ${members.length} team members available on these dates.`, `Alle ${members.length} Mitglieder an diesen Tagen verfügbar.`)}
            </div>
          ))}

          {draftHolidays.length > 0 && (
            <div className="schedule-conflict-box">
              <strong>{t('Holiday', 'Ferien / Feiertag')}</strong>{' '}
              {draftHolidays.map(h => h.name).join(', ')}
            </div>
          )}

          <button type="submit" disabled={!canEdit || busy || !draftSpan || (eventType === 'nicht_da' && !personId)}>{t('Add to schedule', 'In Kalender eintragen')}</button>
        </form>
      </aside>
    </div>

    <article className="schedule-calendar-card">
      <h3 style={{ marginTop: 0 }}>{t('Production timeline & availability check', 'Projektzeitplan & Verfügbarkeitsprüfung')}</h3>
      <div className="schedule-timeline">
        {timelineEvents.map(evt => {
          const conflicts = findAvailabilityConflicts(events, members, evt);
          const overlaps = findHolidayOverlaps(holidays, evt);
          return <div key={evt.id} className="schedule-timeline-row">
            <div className="schedule-timeline-main">
              {'recordId' in evt ? <a href={workspaceHash({ section: 'plans', workbench: true, productionId: evt.productionId,
                page: 'management', tab: evt.tab, focusId: evt.recordId })}><strong>{evt.title}</strong></a> : <strong>{evt.title}</strong>}
              <span className="schedule-timeline-meta">
                {formatEventDate(evt, locale)} · {'activity' in evt && evt.activity !== 'show'
                  ? evt.activity === 'deadline' ? t('Deadline', 'Frist') : t('Work session', 'Arbeitstermin')
                  : typeLabels[evt.eventType]}
                {evt.location ? ` · ${evt.location}` : ''}
                {evt.comment ? ` · ${evt.comment}` : ''}
              </span>
            </div>
            <div className="schedule-timeline-badges">
              {evt.source === 'booking' && (
                <span className="schedule-badge-source">{t('Synced from booking', 'Aus Gastspiel')}</span>
              )}
              {overlaps.map(h => (
                <span key={h.id} className="schedule-holiday-pill">{h.name}</span>
              ))}
              {conflicts.length > 0 ? (
                <span className="schedule-badge-warn">
                  ⚠ {t(
                    `${conflicts.length} unavailable: ${conflicts.map(c => c.memberName).join(', ')}`,
                    `${conflicts.length} nicht da: ${conflicts.map(c => c.memberName).join(', ')}`,
                  )}
                </span>
              ) : (
                <span className="schedule-badge-ok">{t('All available', 'Alle verfügbar')}</span>
              )}
              {!('recordId' in evt) && evt.source !== 'booking' && canEdit && (
                <button type="button" className="quiet" style={{ padding: '.25rem .55rem', fontSize: '.78rem' }}
                  disabled={busy} onClick={() => void handleRemove(evt.id)}>{t('Remove', 'Entfernen')}</button>
              )}
            </div>
          </div>;
        })}
      </div>
    </article>

    {absences.length > 0 && <details className="schedule-calendar-card">
      <summary>{t('Absences', 'Abwesenheiten')} ({absences.length})</summary>
      {absences.map(evt => <div key={evt.id} className="schedule-timeline-row">
        <span>{memberById.get(evt.personId ?? '')?.name} · {evt.title} · {formatEventDate(evt, locale)}</span>
        {canEdit && <button type="button" className="quiet" disabled={busy}
          onClick={() => void handleRemove(evt.id)}>{t('Remove absence', 'Abwesenheit entfernen')}</button>}
      </div>)}
    </details>}

    {hosted && canEdit && <ExternalCalendarSyncCard workspaceId={workspaceId} isAdmin={isAdmin} onSynced={loadSchedule} />}

    {hosted && canEdit && <article className="schedule-calendar-card">
      <h3 style={{ marginTop: 0 }}>{t('Live calendar subscriptions (.ics feed)', 'Live-Kalender-Abos (.ics-Feed)')}</h3>
      <p className="muted" style={{ marginTop: 0 }}>
        {t(
          'Create a revocable subscription link for Apple Calendar, Google Calendar or Nextcloud. Feeds expose rehearsals, build days and performances only (no private Nicht da entries).',
          'Erstellen Sie einen widerrufbaren Abo-Link für Apple Kalender, Google Kalender oder Nextcloud. Feeds enthalten nur Proben, Aufbautermine und Aufführungen (keine privaten Nicht-da-Einträge).',
        )}
      </p>
      <form className="schedule-header-actions" style={{ marginBottom: '.75rem' }} onSubmit={event => void handleCreateFeed(event)}>
        <input value={feedLabel} maxLength={120}
          placeholder={t('Feed label (e.g. Cast & Crew Calendar)', 'Bezeichnung (z. B. Team-Kalender)')}
          onChange={event => setFeedLabel(event.target.value)}
          style={{ padding: '.44rem .6rem', border: '1px solid #abbeb2', borderRadius: '.4rem', minWidth: '16rem' }} />
        <button type="submit">{t('Create subscription link', 'Abo-Link erstellen')}</button>
      </form>
      {newFeedUrl && <div className="schedule-ok-box" style={{ marginBottom: '.75rem', wordBreak: 'break-all' }}>
        <strong>{t('Subscription URL (shown once):', 'Abo-URL (wird nur einmal angezeigt):')}</strong>{' '}
        <code>{newFeedUrl}</code>
      </div>}
      {feeds.length > 0 && <div className="schedule-timeline">
        {feeds.map(feed => <div key={feed.id} className="schedule-timeline-row">
          <div className="schedule-timeline-main">
            <strong>{feed.label}</strong>
            <span className="schedule-timeline-meta">
              {new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(feed.createdAt))}
            </span>
          </div>
          <button type="button" className="quiet" onClick={() => void handleRevokeFeed(feed.id)}>
            {t('Revoke', 'Widerrufen')}
          </button>
        </div>)}
      </div>}
    </article>}
  </section>;
}

function buildMonthGrid(year: number, monthIndex: number): { iso: string; day: number; inMonth: boolean }[] {
  const first = new Date(Date.UTC(year, monthIndex, 1));
  const mondayOffset = (first.getUTCDay() + 6) % 7;
  const start = new Date(Date.UTC(year, monthIndex, 1 - mondayOffset));
  const cells: { iso: string; day: number; inMonth: boolean }[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getTime() + i * 86_400_000);
    cells.push({
      iso: d.toISOString().slice(0, 10),
      day: d.getUTCDate(),
      inMonth: d.getUTCMonth() === monthIndex,
    });
  }
  return cells;
}

function formatEventDate(event: ScheduleEvent, locale: string): string {
  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const startDay = event.start.slice(0, 10);
  if (event.allDay) {
    const lastInclusive = addDaysIso(event.end.slice(0, 10), -1);
    return lastInclusive > startDay
      ? `${fmt.format(new Date(`${startDay}T00:00:00Z`))} – ${fmt.format(new Date(`${lastInclusive}T00:00:00Z`))}`
      : fmt.format(new Date(`${startDay}T00:00:00Z`));
  }
  const endDay = event.end.slice(0, 10);
  const endLabel = startDay === endDay ? '' : fmt.format(new Date(endDay + 'T00:00:00Z')) + ' · ';
  return `${fmt.format(new Date(`${startDay}T00:00:00Z`))} · ${event.start.slice(11, 16)}–${endLabel}${event.end.slice(11, 16)}`;
}
