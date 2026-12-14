import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  addDaysIso, exportScheduleIcs, findAvailabilityConflicts, findHolidayOverlaps,
  HAMBURG_HOLIDAYS, importTerminPlanerJson, scheduleEventSchema,
  type ScheduleEvent, type ScheduleEventType,
} from '../../shared/schedule.js';
import { useLocale } from '../i18n.js';
import { DEMO_PRODUCTION_ID, useWorkspaceSchedule } from './scheduleStore.js';
import './schedule.css';

type FilterMode = 'all' | 'shows' | 'rehearsals' | 'unavailable';

export default function SchedulePage() {
  const { t, locale } = useLocale();
  const { members, events, addEvent, removeEvent, mergeImported } = useWorkspaceSchedule();

  const [month, setMonth] = useState({ year: 2027, month: 1 }); // Feb 2027 (0-indexed) where sample bookings live
  const [selectedDay, setSelectedDay] = useState('2027-02-20');
  const [filter, setFilter] = useState<FilterMode>('all');

  // Quick-add form state
  const [eventType, setEventType] = useState<ScheduleEventType>('probentermin');
  const [personId, setPersonId] = useState(members[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [startDate, setStartDate] = useState('2027-02-20');
  const [endDateInclusive, setEndDateInclusive] = useState('2027-02-20');
  const [location, setLocation] = useState('');
  const [comment, setComment] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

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
    const safeEnd = endDateInclusive >= startDate ? endDateInclusive : startDate;
    return { start: startDate, end: addDaysIso(safeEnd, 1), allDay: true };
  }, [startDate, endDateInclusive]);

  const draftConflicts = useMemo(
    () => eventType === 'nicht_da' ? [] : findAvailabilityConflicts(events, members, draftSpan),
    [eventType, events, members, draftSpan],
  );
  const draftHolidays = useMemo(
    () => findHolidayOverlaps(HAMBURG_HOLIDAYS, draftSpan),
    [draftSpan],
  );

  function shiftMonth(delta: number) {
    setMonth(prev => {
      const nextDate = new Date(Date.UTC(prev.year, prev.month + delta, 1));
      return { year: nextDate.getUTCFullYear(), month: nextDate.getUTCMonth() };
    });
  }

  function pickDay(iso: string) {
    setSelectedDay(iso);
    setStartDate(iso);
    setEndDateInclusive(iso);
    setError('');
  }

  function handleCreate(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    const safeEnd = endDateInclusive >= startDate ? endDateInclusive : startDate;
    const member = memberById.get(personId);
    const computedTitle = title.trim()
      || (eventType === 'nicht_da' && member ? t(`${member.name} unavailable`, `${member.name} nicht da`) : typeLabels[eventType]);

    const candidate: ScheduleEvent = {
      id: `evt-${crypto.randomUUID()}`,
      eventType,
      title: computedTitle,
      allDay: true,
      start: startDate,
      end: addDaysIso(safeEnd, 1),
      ...(eventType === 'nicht_da' ? { personId } : { productionId: DEMO_PRODUCTION_ID }),
      ...(location.trim() ? { location: location.trim() } : {}),
      ...(comment.trim() ? { comment: comment.trim() } : {}),
      source: 'manual',
    };

    const parsed = scheduleEventSchema.safeParse(candidate);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('Invalid event.', 'Ungültiger Termin.'));
      return;
    }
    addEvent(parsed.data);
    setTitle('');
    setComment('');
    setNotice(t('Event added to schedule.', 'Termin zum Kalender hinzugefügt.'));
  }

  function handleExportIcs() {
    const ics = exportScheduleIcs(events, { calendarName: 'StageHarbour Termine' });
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
    if (!file) return;
    setError('');
    setNotice('');
    try {
      const parsed = JSON.parse(await file.text());
      const result = importTerminPlanerJson(parsed, members);
      mergeImported(result.members, result.events);
      setNotice(t(
        `Imported ${result.importedCount} events from termin_planer (${result.skippedCount} skipped).`,
        `${result.importedCount} Termine aus termin_planer importiert (${result.skippedCount} übersprungen).`,
      ));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Import failed.', 'Import fehlgeschlagen.'));
    }
  }

  const timelineEvents = useMemo(
    () => events.filter(e => e.eventType !== 'nicht_da').sort((a, b) => a.start.localeCompare(b.start)),
    [events],
  );

  return <section className="schedule-page">
    <div className="schedule-header">
      <div>
        <h2>{t('Team Schedule & Availability', 'Termine & Verfügbarkeit')}</h2>
        <p className="muted" style={{ margin: '.25rem 0 0' }}>
          {t(
            'Rehearsals, build days, confirmed & option bookings, member absences (Nicht da) and Hamburg holidays in one place.',
            'Proben, Aufbautermine, bestätigte & geplante Gastspiele, Abwesenheiten (Nicht da) und Hamburger Ferien an einem Ort.',
          )}
        </p>
      </div>
      <div className="schedule-header-actions">
        <label className="schedule-import-label">
          {t('Import termin_planer JSON', 'termin_planer JSON importieren')}
          <input type="file" accept=".json,application/json" onChange={event => void handleImportJson(event)} />
        </label>
        <button type="button" onClick={handleExportIcs}>{t('Export .ics calendar', '.ics Kalender exportieren')}</button>
      </div>
    </div>

    {notice && <p className="success" role="status" style={{ margin: 0 }}>{notice}</p>}
    {error && <p className="error" role="alert" style={{ margin: 0 }}>{error}</p>}

    <div className="schedule-toolbar">
      <div className="schedule-month-nav">
        <button type="button" className="quiet" aria-label={t('Previous month', 'Vorheriger Monat')} onClick={() => shiftMonth(-1)}>◀</button>
        <strong>{monthLabel}</strong>
        <button type="button" className="quiet" aria-label={t('Next month', 'Nächster Monat')} onClick={() => shiftMonth(1)}>▶</button>
        <button type="button" className="quiet" onClick={() => { setMonth({ year: 2027, month: 1 }); pickDay('2027-02-20'); }}>Feb 2027</button>
        <button type="button" className="quiet" onClick={() => { setMonth({ year: 2027, month: 5 }); pickDay('2027-06-05'); }}>Jun 2027</button>
      </div>
      <div className="schedule-filters" role="group" aria-label={t('Filter events', 'Termine filtern')}>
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
              const endDay = e.allDay ? e.end.slice(0, 10) : addDaysIso(e.end.slice(0, 10), 1);
              return startDay < dayEnd && day.iso < endDay;
            });
            const dayHolidays = HAMBURG_HOLIDAYS.filter(h => h.start < dayEnd && day.iso < h.end);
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
                  style={evt.eventType === 'nicht_da' && member ? { background: member.color } : undefined}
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
          <span><i className="schedule-swatch" style={{ background: '#c96a5b' }} />{t('Unavailable (Nicht da)', 'Nicht da')}</span>
          <span><i className="schedule-swatch" style={{ background: '#e4f1fb' }} />{t('Hamburg holiday', 'Ferien / Feiertag HH')}</span>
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
          {eventType === 'nicht_da' && <label>{t('Team member', 'Mitglied')}
            <select value={personId} onChange={event => setPersonId(event.target.value)}>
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
          {eventType !== 'nicht_da' && <label>{t('Location', 'Ort')}
            <input value={location} maxLength={200} placeholder={t('e.g. Saal A / Rehearsal room', 'z. B. Saal A / Proberaum')}
              onChange={event => setLocation(event.target.value)} />
          </label>}
          <label>{t('Note', 'Notiz')}
            <input value={comment} maxLength={500} onChange={event => setComment(event.target.value)} />
          </label>

          {eventType !== 'nicht_da' && (draftConflicts.length > 0 ? (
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
              <strong>{t('Hamburg holiday:', 'Ferien / Feiertag HH:')}</strong>{' '}
              {draftHolidays.map(h => h.name).join(', ')}
            </div>
          )}

          <button type="submit">{t('Add to schedule', 'In Kalender eintragen')}</button>
        </form>
      </aside>
    </div>

    <article className="schedule-calendar-card">
      <h3 style={{ marginTop: 0 }}>{t('Production timeline & availability check', 'Projektzeitplan & Verfügbarkeitsprüfung')}</h3>
      <div className="schedule-timeline">
        {timelineEvents.map(evt => {
          const conflicts = findAvailabilityConflicts(events, members, evt);
          const holidays = findHolidayOverlaps(HAMBURG_HOLIDAYS, evt);
          return <div key={evt.id} className="schedule-timeline-row">
            <div className="schedule-timeline-main">
              <strong>{evt.title}</strong>
              <span className="schedule-timeline-meta">
                {formatEventDate(evt, locale)} · {typeLabels[evt.eventType]}
                {evt.location ? ` · ${evt.location}` : ''}
                {evt.comment ? ` · ${evt.comment}` : ''}
              </span>
            </div>
            <div className="schedule-timeline-badges">
              {evt.source === 'booking' && (
                <span className="schedule-badge-source">{t('Synced from booking', 'Aus Gastspiel')}</span>
              )}
              {holidays.map(h => (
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
              {evt.source !== 'booking' && (
                <button type="button" className="quiet" style={{ padding: '.25rem .55rem', fontSize: '.78rem' }}
                  onClick={() => removeEvent(evt.id)}>{t('Remove', 'Entfernen')}</button>
              )}
            </div>
          </div>;
        })}
      </div>
    </article>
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
  return `${fmt.format(new Date(`${startDay}T00:00:00Z`))} · ${event.start.slice(11, 16)}–${event.end.slice(11, 16)}`;
}
