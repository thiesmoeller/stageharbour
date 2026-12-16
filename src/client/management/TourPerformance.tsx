import { useState, type FormEvent } from 'react';
import { managementRecordSchema, newRow, type Row } from '../../shared/management.js';
import { addDaysIso } from '../../shared/schedule.js';
import { affectedPerformanceCalls, overlappingPerformances, tourReviewTask } from '../../shared/tour.js';
import { useLocale } from '../i18n.js';
import { useManagement } from './context.js';
import { TourChangedCalls, TourFacts, formatCall, localTimeInput, value } from './TourFields.js';
import { SessionList } from './Work.js';

type Performance = Row<'performance'>;
type Booking = Row<'booking'>;

export function Performances({ booking, performances }: { booking: Booking; performances: Performance[] }) {
  const { t } = useLocale();
  const { canManage, rows, focusId, go, today } = useManagement();
  const [creating, setCreating] = useState<Performance>();
  const sessions = rows('session');
  function create() {
    setCreating({ ...newRow(), kind: 'performance', bookingId: booking.id, productionId: booking.productionId,
      title: '', allDay: false, start: `${today}T19:00:00`, end: `${today}T21:00:00`,
      location: booking.venueName, crewCall: '', runningOrder: '', delivered: false });
  }
  return <section className="pm-panel management-tour">
    <div className="management-tour-heading">
      <h4>{t('Performances', 'Vorstellungen')}</h4>
      {canManage && !booking.closed && booking.status !== 'cancelled' && booking.status !== 'declined' && <button type="button" className="primary"
        onClick={() => creating ? setCreating(undefined) : create()} aria-expanded={!!creating}>
        {creating ? t('Close form', 'Formular schließen') : t('New performance', 'Neue Vorstellung')}
      </button>}
    </div>
    {creating && <PerformanceEditor show={creating} onSaved={id => { setCreating(undefined); go('tour', id); }} />}
    {!performances.length && <p className="pm-muted">{t('No performances planned.', 'Noch keine Vorstellungen geplant.')}</p>}
    <ul className="management-tour-list">{performances.map(show => {
      const crew = sessions.filter(session => session.performanceId === show.id);
      return <li key={show.id} data-performance-id={show.id}>
        <div className="management-tour-heading">
          <strong>{show.title}</strong>
          <span className="pm-chip">{show.delivered ? t('Delivered', 'Durchgeführt') : t('Planned', 'Geplant')}</span>
        </div>
        <TourFacts entries={[
          [t('Start', 'Beginn'), formatCall(show.start)],
          [show.allDay ? t('End date (exclusive)', 'Enddatum (exklusiv)') : t('End', 'Ende'), formatCall(show.end)],
          [t('Location', 'Ort'), show.location],
          [t('Crew call', 'Einsatzbeginn'), formatCall(show.crewCall)],
          [t('Running order', 'Ablauf'), show.runningOrder],
        ]} />
        <div className="management-tour-actions">
          {canManage && !booking.closed && booking.status !== 'cancelled' && booking.status !== 'declined' && <>
            <button type="button" className="quiet" onClick={() => go('sessions', show.id)}>
              {t('Plan a performance crew call', 'Vorstellungseinsatz planen')}
            </button>
            <button type="button" className="quiet" onClick={() => go('templates', show.id)}>
              {t('Apply performance template', 'Vorstellungsvorlage anwenden')}
            </button>
          </>}
        </div>
        {crew.length > 0 && <SessionList sessions={crew} />}
        {canManage && <details className="management-tour-details" open={focusId === show.id ? true : undefined}>
          <summary>{t('Edit performance', 'Vorstellung bearbeiten')}</summary>
          <PerformanceEditor key={show.revision} show={show} />
        </details>}
      </li>;
    })}</ul>
  </section>;
}

function PerformanceEditor({ show, onSaved }: { show: Performance; onSaved?: (id: string) => void }) {
  const { t } = useLocale();
  const { records, rows, today, busy, save } = useManagement();
  const [allDay, setAllDay] = useState(show.allDay);
  const [error, setError] = useState('');
  const [proposed, setProposed] = useState<Performance>();
  const creating = show.revision === 0;
  const affected = proposed && !creating ? affectedPerformanceCalls(show, proposed, records) : [];
  const overlaps = proposed ? overlappingPerformances(proposed, records) : [];
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next = {
      ...show, title: value(fields, 'title'), allDay, start: localTimeInput(fields, 'start'), end: localTimeInput(fields, 'end'),
      location: value(fields, 'location'), crewCall: value(fields, 'crewCall'), runningOrder: value(fields, 'runningOrder'),
      delivered: fields.has('delivered'),
    };
    if (!managementRecordSchema.safeParse(next).success) {
      setError(t('Check the title and the start and end times in Europe/Berlin.', 'Titel sowie Beginn und Ende in der Zeitzone Europe/Berlin prüfen.'));
      return;
    }
    setError('');
    if ((!creating && (next.start !== show.start || next.end !== show.end || affectedPerformanceCalls(show, next, records).length)) ||
        overlappingPerformances(next, records).length) setProposed(next);
    else void apply(next);
  }
  async function apply(next: Performance) {
    const changes: (Performance | Row<'task'>)[] = [next];
    const calls = !creating ? affectedPerformanceCalls(show, next, records) : [];
    if (calls.length > 0) changes.push(tourReviewTask(next, 'crewChange',
      t(`Review crew calls: ${next.title}`, `Einsatzzeiten prüfen: ${next.title}`).slice(0, 200),
      [
        `${formatCall(show.start)} → ${formatCall(next.start)}`,
        ...calls.map(call => call.title),
      ].join('\n').slice(0, 4000), records, today));
    if (await save(changes)) {
      setProposed(undefined);
      onSaved?.(next.id);
    }
  }
  return <form onSubmit={submit}><fieldset disabled={busy || !!proposed} className="management-tour-form">
    <legend>{creating ? t('New performance details', 'Daten der neuen Vorstellung') : t('Performance details', 'Vorstellungsdaten')}</legend>
    <label>{t('Performance name', 'Name der Vorstellung')}<input name="title" defaultValue={show.title} maxLength={200} required /></label>
    <label>{t('Location', 'Ort')}<input name="location" defaultValue={show.location} maxLength={200} /></label>
    <label className="management-tour-wide"><input type="checkbox" checked={allDay} onChange={event => setAllDay(event.target.checked)} />
      {t('All day', 'Ganztägig')}
    </label>
    <label>{t('Performance start', 'Vorstellungsbeginn')}
      <input key={`start-${allDay}`} name="start" type={allDay ? 'date' : 'datetime-local'}
        defaultValue={allDay ? show.start.slice(0, 10) : show.allDay ? `${show.start}T19:00` : show.start.slice(0, 16)} required />
    </label>
    <label>{allDay ? t('End date (exclusive)', 'Enddatum (exklusiv)') : t('Performance end', 'Vorstellungsende')}
      <input key={`end-${allDay}`} name="end" type={allDay ? 'date' : 'datetime-local'}
        defaultValue={allDay ? show.allDay ? show.end : addDaysIso(show.end.slice(0, 10), 1)
          : show.allDay ? `${addDaysIso(show.end, -1)}T21:00` : show.end.slice(0, 16)} required />
    </label>
    <label>{t('Crew call', 'Einsatzbeginn')}<input name="crewCall" defaultValue={show.crewCall} maxLength={200} /></label>
    <label className="management-tour-wide">{t('Running order', 'Ablauf')}<textarea name="runningOrder" defaultValue={show.runningOrder} maxLength={4000} /></label>
    <label className="management-tour-wide"><input type="checkbox" name="delivered" defaultChecked={show.delivered} />
      {t('Performance delivered', 'Vorstellung durchgeführt')}
    </label>
    {error && <p role="alert" className="pm-warning management-tour-wide">{error}</p>}
    <div className="management-tour-wide pm-actions"><button type="submit" className="primary">{t('Save performance', 'Vorstellung speichern')}</button></div>
  </fieldset>
  {proposed && <div className="management-tour-changes">
    <p>{creating ? formatCall(proposed.start) : `${formatCall(show.start)} → ${formatCall(proposed.start)}`}</p>
    {overlaps.length > 0 && <p className="pm-warning">{t('Overlapping performances', 'Überschneidende Vorstellungen')} · {overlaps.map(item => item.title).join(', ')}</p>}
    <TourChangedCalls calls={affected} people={rows('person')} label={t('Crew calls to review', 'Einsatzzeiten zur Prüfung')} />
    <div className="pm-actions">
      <button type="button" className="primary" disabled={busy} onClick={() => void apply(proposed)}>{t('Confirm performance change', 'Vorstellungsänderung bestätigen')}</button>
      <button type="button" className="quiet" onClick={() => setProposed(undefined)}>{t('Back to editing', 'Zurück zur Bearbeitung')}</button>
    </div>
  </div>}
  </form>;
}
