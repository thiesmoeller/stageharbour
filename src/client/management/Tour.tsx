import { useState, type FormEvent } from 'react';
import { bookingStates, newRow, type Row } from '../../shared/management.js';
import {
  affectedBookingCalls, bookingCloseoutIssues, bookingCommitments, bookingPerformances, bookingQuestions,
  bookingSessions, bookingTasks, openTourTask, tourReviewTask,
} from '../../shared/tour.js';
import { useLocale } from '../i18n.js';
import { workspaceHash } from '../workspaceRoutes.js';
import { useManagement } from './context.js';
import { TourChangedCalls, TourFacts, bookingStateName, settlementStateName, value } from './TourFields.js';
import { Correspondence, TechnicalCoordination } from './TourCoordination.js';
import { Performances } from './TourPerformance.js';
import { SessionList } from './Work.js';
import './tour.css';

export { Procurement } from './TourProcurement.js';

function blankBooking(productionId: string): Row<'booking'> {
  return { ...newRow(), kind: 'booking', productionId, title: '', venueName: '', status: 'enquiry',
    technical: 'open', access: '', equipment: '', staffing: '', parking: '', loadIn: '', loadOut: '',
    settlement: 'pending', delivered: false, returned: false, retrospective: '', closed: false };
}

export function Tour() {
  const { t } = useLocale();
  const { productionId, canManage, rows, records, focusId, go } = useManagement();
  const [creating, setCreating] = useState<Row<'booking'>>();
  const bookings = rows('booking').filter(booking => booking.productionId === productionId);
  const performances = rows('performance');
  const focusedBooking = bookings.find(booking => booking.id === focusId);
  const focusedPerformance = performances.find(show => show.id === focusId);
  const current = focusedBooking ?? bookings.find(booking => booking.id === focusedPerformance?.bookingId) ?? bookings[0];
  return <section className="management-tour" aria-label={t('Tour and venue coordination', 'Tournee und Spielstättenkoordination')}>
    <div className="pm-toolbar">
      <h2>{t('Tour and venues', 'Tournee und Spielstätten')}</h2>
      {canManage && <button className="primary" type="button" onClick={() => setCreating(creating ? undefined : blankBooking(productionId))}
        aria-expanded={!!creating}>
        {creating ? t('Close form', 'Formular schließen') : t('New booking', 'Neues Gastspiel')}
      </button>}
    </div>
    {creating && <section className="pm-panel"><BookingIdentity booking={creating} onSaved={id => {
      setCreating(undefined);
      go('tour', id);
    }} /></section>}
    {bookings.length === 0 && <p className="pm-empty">{t('No bookings yet.', 'Noch keine Gastspiele.')}</p>}
    {bookings.length > 0 && <div className="pm-grid" aria-label={t('Tour stops', 'Tourneestationen')}>
      {bookings.map(booking => {
        const shows = bookingPerformances(records, booking.id);
        const questions = bookingQuestions(records, booking.id);
        return <article className="pm-card" key={booking.id}>
          <div className="management-tour-heading">
            <button type="button" className="quiet" aria-pressed={current?.id === booking.id}
              onClick={() => { setCreating(undefined); go('tour', booking.id); }}>{booking.title}</button>
            <span className="pm-chip">{bookingStateName(booking.status, t)}</span>
          </div>
          <p>{booking.venueName}</p>
          <div className="management-tour-badges">
            {shows.length > 0 && <span className="pm-chip">{shows[0]!.start.slice(0, 10)} · {shows.length} {t('shows', 'Vorstellungen')}</span>}
            {questions.length > 0 && <span className="pm-warning">{questions.length} {t('unanswered', 'unbeantwortet')}</span>}
            {booking.closed && <span className="pm-chip">{t('Closed out', 'Abgeschlossen')}</span>}
          </div>
        </article>;
      })}
    </div>}
    {current && <BookingDetail key={current.id} booking={current} />}
  </section>;
}

function BookingDetail({ booking }: { booking: Row<'booking'> }) {
  const { t } = useLocale();
  const { canManage, canCoordinate, records, go, today } = useManagement();
  const shows = bookingPerformances(records, booking.id);
  const sessions = bookingSessions(records, booking.id).filter(session => !session.performanceId);
  const reviews = bookingTasks(records, booking.id).filter(task =>
    (task.purpose === 'crewChange' || task.purpose === 'cancellationReview') && openTourTask(task));
  const commitments = bookingCommitments(records, booking.id);
  return <article className="management-tour" aria-label={booking.title}>
    <div className="management-tour-heading"><h3>{booking.title}</h3>
      <div className="pm-actions">
        {booking.venueId && <a href={workspaceHash({ section: 'venues', venueId: booking.venueId, workbench: true })}>
          {t('Open venue layout', 'Spielstättenplan öffnen')}
        </a>}
        {canManage && !booking.closed && booking.status !== 'cancelled' && booking.status !== 'declined' && <button type="button" className="quiet"
          onClick={() => go('templates', booking.id)}>{t('Apply booking template', 'Gastspielvorlage anwenden')}</button>}
      </div>
    </div>
    {reviews.length > 0 && <section className="pm-panel" aria-label={t('Changes to review', 'Änderungen zur Prüfung')}>
      <h4>{t('Changes to review', 'Änderungen zur Prüfung')}</h4>
      <ul className="pm-list">{reviews.map(task => <li key={task.id}>
        <button type="button" className="quiet" onClick={() => go('tasks', task.id)}>{task.title}</button>
        <span className="pm-muted"> {task.due}</span>
      </li>)}</ul>
      {booking.status === 'cancelled' && <TourFacts entries={[
        [t('Scoped tasks', 'Aufgaben dieses Gastspiels'), commitments.tasks.map(task => task.title).join(', ')],
        [t('Sessions and transport', 'Termine und Transport'), commitments.sessions.map(session => session.title).join(', ')],
        [t('Orders and returns', 'Bestellungen und Rückgaben'), commitments.supplies.map(supply => supply.title).join(', ')],
      ]} />}
    </section>}
    <div className="management-tour-branches">
      <section className="pm-panel">
        <h4>{t('Date and venue', 'Termin und Spielstätte')}</h4>
        <TourFacts entries={[
          [t('Venue', 'Spielstätte'), booking.venueName],
          [t('Date status', 'Terminstatus'), bookingStateName(booking.status, t)],
          [t('Option expires', 'Option bis'), booking.status === 'option' ? booking.optionUntil : ''],
        ]} />
        {booking.status === 'option' && booking.optionUntil && booking.optionUntil < today &&
          <p className="pm-warning">{t('The option has expired.', 'Die Option ist abgelaufen.')}</p>}
        {canManage && <details className="management-tour-details"><summary>{t('Edit date and venue', 'Termin und Spielstätte bearbeiten')}</summary>
          <BookingIdentity key={booking.revision} booking={booking} />
        </details>}
      </section>
      <TechnicalCoordination booking={booking} />
      <BookingCloseout key={`${booking.id}:${booking.revision}`} booking={booking} />
    </div>
    <Performances booking={booking} performances={shows} />
    <section className="pm-panel">
      <div className="management-tour-heading">
        <h4>{t('Booking sessions and transport', 'Termine und Transport')}</h4>
        {canManage && <button className="quiet" type="button" onClick={() => go('sessions', booking.id)}>
          {t('Plan a booking session', 'Gastspieltermin planen')}
        </button>}
      </div>
      {sessions.length ? <SessionList sessions={sessions} /> : <p className="pm-muted">
        {t('No booking sessions, load-in, travel or strike planned.', 'Noch keine Termine für Aufbau, Fahrt oder Abbau geplant.')}
      </p>}
    </section>
    {canCoordinate && <Correspondence booking={booking} />}
  </article>;
}

function BookingIdentity({ booking, onSaved }: { booking: Row<'booking'>; onSaved?: (id: string) => void }) {
  const { t } = useLocale();
  const { venues, records, rows, busy, save, today } = useManagement();
  const [status, setStatus] = useState(booking.status);
  const [venueId, setVenueId] = useState(booking.venueId ?? '');
  const [proposed, setProposed] = useState<Row<'booking'>>();
  const creating = booking.revision === 0;
  const cancelling = !!proposed && proposed.status === 'cancelled' && booking.status !== 'cancelled';
  const affected = proposed && !creating ? affectedBookingCalls(booking, proposed, records) : [];
  const commitments = bookingCommitments(records, booking.id);
  async function apply(next: Row<'booking'>, reviewCancellation: boolean) {
    const calls = affectedBookingCalls(booking, next, records);
    const changes: (Row<'booking'> | Row<'task'>)[] = [next];
    if (reviewCancellation) changes.push(tourReviewTask(next, 'cancellationReview',
      t(`Review cancelled booking: ${next.title}`, `Gastspielabsage prüfen: ${next.title}`).slice(0, 200),
      [
        t('Review rentals, orders, returns, transport, calls and other commitments for this stop.',
          'Mieten, Bestellungen, Rückgaben, Transport, Einsätze und weitere Zusagen dieses Gastspiels prüfen.'),
        ...[...commitments.tasks, ...commitments.sessions, ...commitments.supplies].map(row => row.title),
      ].join('\n').slice(0, 4000), records, today));
    if (!reviewCancellation && calls.length) changes.push(tourReviewTask(next, 'crewChange',
      t(`Review crew calls: ${next.title}`, `Einsatzzeiten prüfen: ${next.title}`).slice(0, 200),
      calls.map(call => call.title).join('\n').slice(0, 4000), records, today));
    if (await save(changes)) {
      setProposed(undefined);
      onSaved?.(next.id);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const venueName = venues.find(venue => venue.id === venueId)?.name ?? value(fields, 'venueName');
    const next = { ...booking, title: value(fields, 'title'), venueId: venueId || undefined, venueName,
      status, optionUntil: status === 'option' ? value(fields, 'optionUntil') : undefined,
      closed: status === booking.status ? booking.closed : false };
    const cancellation = status === 'cancelled' && booking.status !== 'cancelled';
    if (cancellation || !creating && affectedBookingCalls(booking, next, records).length) setProposed(next);
    else void apply(next, false);
  }
  return <form onSubmit={submit}><fieldset className="management-tour-form" disabled={busy || !!proposed}>
    <legend>{creating ? t('Booking enquiry', 'Gastspielanfrage') : t('Booking details', 'Gastspieldaten')}</legend>
    <label>{t('Booking name', 'Name des Gastspiels')}<input name="title" defaultValue={booking.title} maxLength={200} required /></label>
    <label>{t('Venue layout', 'Spielstättenplan')}<select value={venueId} onChange={event => setVenueId(event.target.value)}>
      <option value="">{t('No layout linked', 'Kein Plan verknüpft')}</option>
      {venues.map(venue => <option value={venue.id} key={venue.id}>{venue.name}</option>)}
    </select></label>
    {!venueId && <label>{t('Venue name', 'Name der Spielstätte')}<input name="venueName" defaultValue={booking.venueName} maxLength={200} required /></label>}
    <label>{t('Date status', 'Terminstatus')}<select value={status} onChange={event => setStatus(event.target.value as Row<'booking'>['status'])}>
      {bookingStates.map(state => <option value={state} key={state}>{bookingStateName(state, t)}</option>)}
    </select></label>
    {status === 'option' && <label>{t('Option expires', 'Option bis')}<input type="date" name="optionUntil" defaultValue={booking.optionUntil} required /></label>}
    <div className="management-tour-wide pm-actions"><button className="primary" type="submit">
      {creating ? t('Create booking', 'Gastspiel anlegen') : t('Save booking', 'Gastspiel speichern')}
    </button></div>
  </fieldset>
    {proposed && <div className="management-tour-changes">
      {cancelling && <p className="pm-warning">{t('Cancelling this stop creates a review of its commitments.',
        'Für die Absage dieses Gastspiels wird eine Aufgabe zur Prüfung seiner Zusagen angelegt.')}</p>}
      {cancelling && <TourFacts entries={[
        [t('Scoped tasks', 'Aufgaben dieses Gastspiels'), commitments.tasks.map(task => task.title).join(', ')],
        [t('Sessions and transport', 'Termine und Transport'), commitments.sessions.map(session => session.title).join(', ')],
        [t('Orders and returns', 'Bestellungen und Rückgaben'), commitments.supplies.map(supply => supply.title).join(', ')],
      ]} />}
      <TourChangedCalls calls={affected} people={rows('person')} label={t('Crew calls to review', 'Einsatzzeiten zur Prüfung')} />
      <div className="pm-actions">
        <button type="button" className="primary" disabled={busy} onClick={() => void apply(proposed, cancelling)}>
          {cancelling ? t('Confirm cancellation', 'Absage bestätigen') : t('Confirm change', 'Änderung bestätigen')}
        </button>
        <button type="button" className="quiet" onClick={() => setProposed(undefined)}>{t('Back to editing', 'Zurück zur Bearbeitung')}</button>
      </div>
    </div>}
  </form>;
}

function BookingCloseout({ booking }: { booking: Row<'booking'> }) {
  const { t } = useLocale();
  const { records, canManage, busy, save } = useManagement();
  const [error, setError] = useState('');
  const issues = bookingCloseoutIssues(booking, records);
  const shows = bookingPerformances(records, booking.id);
  const pendingReasons = (pending: typeof issues) => [
    pending.performances && t('Performance delivery', 'Durchführung der Vorstellungen'),
    pending.returns && t('Equipment returns', 'Rückgaben'),
    pending.settlement && t('Settlement follow-up', 'Abrechnungsnachverfolgung'),
    pending.cancellation && t('Cancellation review', 'Prüfung der Absage'),
  ].filter(Boolean).join(' · ');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next = { ...booking, delivered: fields.has('delivered'), returned: fields.has('returned'), closed: fields.has('closed'),
      settlement: value(fields, 'settlement') as Row<'booking'>['settlement'], retrospective: value(fields, 'retrospective') };
    const pending = bookingCloseoutIssues(next, records);
    if (next.closed && Object.values(pending).some(Boolean)) {
      setError(pendingReasons(pending));
      return;
    }
    setError('');
    await save([next]);
  }
  return <section className="pm-panel">
    <h4>{t('Close-out', 'Nachbereitung')}</h4>
    <div className="management-tour-badges">
      <span className="pm-chip">{booking.closed ? t('Closed out', 'Abgeschlossen') : t('Open', 'Offen')}</span>
      <span className="pm-chip">{shows.filter(show => show.delivered).length}/{shows.length} {t('shows delivered', 'Vorstellungen durchgeführt')}</span>
    </div>
    <TourFacts entries={[
      [t('Settlement', 'Abrechnung'), settlementStateName(booking.settlement, t)],
      [t('Returns', 'Rückgaben'), booking.returned ? t('Complete', 'Erledigt') : t('Pending', 'Ausstehend')],
      [t('Lessons for the next visit', 'Erkenntnisse für das nächste Gastspiel'), booking.retrospective],
      [t('Still open', 'Noch offen'), pendingReasons(issues)],
    ]} />
    {canManage && <details className="management-tour-details"><summary>{t('Edit close-out', 'Nachbereitung bearbeiten')}</summary>
      <form onSubmit={event => void submit(event)}><fieldset className="management-tour-form" disabled={busy}>
        <legend>{t('Delivery and returns', 'Durchführung und Rückgaben')}</legend>
        <label><input name="delivered" type="checkbox" defaultChecked={booking.delivered} />{t('Performances delivered', 'Vorstellungen durchgeführt')}</label>
        <label><input name="returned" type="checkbox" defaultChecked={booking.returned} />{t('Returns resolved', 'Rückgaben erledigt')}</label>
        <label className="management-tour-wide">{t('Settlement status', 'Status der Abrechnung')}<select name="settlement" defaultValue={booking.settlement}>
          {(['pending', 'followUp', 'complete'] as const).map(state => <option key={state} value={state}>{settlementStateName(state, t)}</option>)}
        </select></label>
        <label className="management-tour-wide">{t('Lessons for the next visit', 'Erkenntnisse für das nächste Gastspiel')}
          <textarea name="retrospective" defaultValue={booking.retrospective} maxLength={4000} /></label>
        <label><input name="closed" type="checkbox" defaultChecked={booking.closed} />{t('Close booking', 'Gastspiel abschließen')}</label>
        {error && <p className="management-tour-wide pm-warning" role="alert">{t('Still open', 'Noch offen')} · {error}</p>}
        <div className="management-tour-wide pm-actions"><button type="submit" className="primary">{t('Save close-out', 'Nachbereitung speichern')}</button></div>
      </fieldset></form>
    </details>}
  </section>;
}
