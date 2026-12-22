import { useState, type FormEvent } from 'react';
import { blankTask, bookingStates, departments, newRow, type Row } from '../../shared/management.js';
import {
  affectedBookingCalls, bookingCloseoutIssues, bookingCommitments, bookingPerformances, bookingQuestions,
  bookingSessions, bookingTasks, openTourTask, tourReviewTask,
} from '../../shared/tour.js';
import { useLocale } from '../i18n.js';
import { workspaceHash } from '../workspaceRoutes.js';
import { useManagement } from './context.js';
import { TourChangedCalls, TourFacts, bookingStateName, settlementStateName, technicalStateName, value } from './TourFields.js';
import { Correspondence, TechnicalCoordination } from './TourCoordination.js';
import { Performances } from './TourPerformance.js';
import { SessionList } from './Work.js';
import { dateLabel, workLabels } from './WorkCommon.js';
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
  const current = focusedBooking ?? bookings.find(booking => booking.id === focusedPerformance?.bookingId);
  const listed = [...bookings].sort((a, b) => Number(a.status === 'cancelled' || a.status === 'declined')
    - Number(b.status === 'cancelled' || b.status === 'declined') || a.title.localeCompare(b.title, 'de'));
  return <section className="management-tour" aria-label={t('Tour and venue coordination', 'Tournee und Spielstättenkoordination')}>
    <div className="pm-toolbar">
      <h2>{current ? current.title : t('Tour and venues', 'Tournee und Spielstätten')}</h2>
      <div className="pm-actions">
        {current && <button className="quiet" type="button" onClick={() => go('tour')}>
          {t('All bookings', 'Alle Gastspiele')}
        </button>}
        {canManage && <button className={current ? 'quiet' : 'primary'} type="button" onClick={() => setCreating(creating ? undefined : blankBooking(productionId))}
          aria-expanded={!!creating}>
          {creating ? t('Close form', 'Formular schließen') : t('New booking', 'Neues Gastspiel')}
        </button>}
      </div>
    </div>
    {creating && <section className="pm-panel"><BookingIdentity booking={creating} onSaved={id => {
      setCreating(undefined);
      go('tour', id);
    }} /></section>}
    {bookings.length === 0 && <p className="pm-empty">{t('No bookings yet.', 'Noch keine Gastspiele.')}</p>}
    {!current && listed.length > 0 && <div className="pm-grid" aria-label={t('Tour stops', 'Tourneestationen')}>
      {listed.map(booking => {
        const shows = bookingPerformances(records, booking.id);
        const questions = bookingQuestions(records, booking.id);
        return <article className="pm-card" key={booking.id}>
          <div className="management-tour-heading">
            <button type="button" className="quiet"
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

function jumpTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function BookingDetail({ booking }: { booking: Row<'booking'> }) {
  const { t } = useLocale();
  const { canManage, canCoordinate, records, go, today } = useManagement();
  const shows = bookingPerformances(records, booking.id);
  const sessions = bookingSessions(records, booking.id).filter(session => !session.performanceId);
  const questions = bookingQuestions(records, booking.id);
  const allTasks = bookingTasks(records, booking.id);
  const openTasksCount = allTasks.filter(openTourTask).length;
  const reviews = allTasks.filter(task =>
    (task.purpose === 'crewChange' || task.purpose === 'cancellationReview') && openTourTask(task));
  const commitments = bookingCommitments(records, booking.id);
  const offset = canCoordinate ? 1 : 0;
  const steps = [
    ...(canCoordinate ? [{ id: 'tour-step-comm', label: t('1. Communication', '1. Kommunikation') }] : []),
    { id: 'tour-step-results', label: t(`${offset + 1}. Agreements`, `${offset + 1}. Ergebnisse`) },
    { id: 'tour-step-tasks', label: t(`${offset + 2}. Tasks`, `${offset + 2}. Aufgaben`) },
    { id: 'tour-step-schedule', label: t(`${offset + 3}. Shows & dates`, `${offset + 3}. Termine`) },
    { id: 'tour-step-closeout', label: t(`${offset + 4}. Close-out`, `${offset + 4}. Nachbereitung`) },
  ];
  return <article className="management-tour" aria-label={booking.title}>
    <div className="management-tour-flow-bar">
      <div className="management-tour-badges">
        <span className="pm-chip">{bookingStateName(booking.status, t)}</span>
        <span className="pm-chip">{t('Tech', 'Technik')}: {technicalStateName(booking.technical, t)}</span>
        {questions.length > 0 && <span className="pm-warning">{questions.length} {t('open questions', 'Rückfragen')}</span>}
        {openTasksCount > 0 && <span className="pm-chip">{openTasksCount} {t('open tasks', 'offene Aufgaben')}</span>}
        {shows.length > 0 && <span className="pm-chip">{shows.length} {t('shows', 'Vorstellungen')}</span>}
      </div>
      <div className="pm-actions">
        <nav className="management-tour-steps" aria-label={t('Booking workflow', 'Ablauf dieses Gastspiels')}>
          {steps.map(step => <button key={step.id} type="button" onClick={() => jumpTo(step.id)}>{step.label}</button>)}
        </nav>
        {booking.venueId && <a href={workspaceHash({ section: 'venues', venueId: booking.venueId, workbench: true })}>
          {t('Open venue layout', 'Spielstättenplan öffnen')}
        </a>}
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
    {canCoordinate && <Correspondence booking={booking} step={1} />}
    <section id="tour-step-results" className="management-tour">
      <div className="management-tour-step">
        <span className="management-tour-step-num">{offset + 1}</span>
        <div>
          <h3>{t('Agreements & venue setup', 'Ergebnisse & Absprachen')}</h3>
          <p className="management-tour-step-sub">{t(
            'Confirmed status, technical agreements, access, load-in and local crew.',
            'Was mit der Spielstätte feststeht: Terminstatus, Technik, Zugang, Aufbau und Personal.',
          )}</p>
        </div>
      </div>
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
      </div>
    </section>
    <BookingTasks booking={booking} step={offset + 2} />
    <section id="tour-step-schedule" className="management-tour">
      <div className="management-tour-step">
        <span className="management-tour-step-num">{offset + 3}</span>
        <div>
          <h3>{t('Performances & dates', 'Vorstellungen & Termine')}</h3>
          <p className="management-tour-step-sub">{t(
            'Show times, crew calls, load-in, travel and strike.',
            'Konkrete Spieltermine, Vorstellungseinsätze, Aufbau, Fahrt und Abbau.',
          )}</p>
        </div>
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
    </section>
    <BookingCloseout key={`${booking.id}:${booking.revision}`} booking={booking} step={offset + 4} />
  </article>;
}

function BookingTasks({ booking, step }: { booking: Row<'booking'>; step: number }) {
  const { t, locale } = useLocale();
  const { canManage, records, rows, go, busy, save } = useManagement();
  const people = rows('person');
  const labels = workLabels(t);
  const questions = bookingQuestions(records, booking.id);
  const questionIds = new Set(questions.map(q => q.id));
  const otherTasks = bookingTasks(records, booking.id)
    .filter(task => !questionIds.has(task.id) && !(openTourTask(task) && (task.purpose === 'crewChange' || task.purpose === 'cancellationReview')))
    .sort((a, b) => Number(!openTourTask(a)) - Number(!openTourTask(b))
      || (a.due ?? 'z').localeCompare(b.due ?? 'z') || a.title.localeCompare(b.title, 'de'));
  const ownerName = (id?: string) => people.find(p => p.id === id)?.name ?? t('Unassigned', 'Nicht zugewiesen');
  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const kind = value(fields, 'kind');
    const next: Row<'task'> = {
      ...blankTask(booking.productionId),
      bookingId: booking.id,
      title: value(fields, 'title'),
      department: value(fields, 'department') as Row<'task'>['department'],
      ownerId: value(fields, 'ownerId') || undefined,
      due: value(fields, 'due') || undefined,
      notes: value(fields, 'notes'),
      purpose: kind === 'venueQuestion' ? 'venueQuestion' : undefined,
    };
    if (await save([next])) form.reset();
  }
  return <section id="tour-step-tasks" className="pm-panel management-tour">
    <div className="management-tour-heading">
      <div className="management-tour-step">
        <span className="management-tour-step-num">{step}</span>
        <div>
          <h4>{t('Tasks & open questions', 'Aufgaben & Rückfragen')}</h4>
          <p className="management-tour-step-sub">{t(
            'Open questions for the venue and concrete tasks for this booking.',
            'Offene Fragen an die Spielstätte und konkrete Aufgaben für dieses Gastspiel.',
          )}</p>
        </div>
      </div>
      {canManage && !booking.closed && booking.status !== 'cancelled' && booking.status !== 'declined' && <button type="button" className="quiet"
        onClick={() => go('templates', booking.id)}>{t('Apply booking template', 'Gastspielvorlage anwenden')}</button>}
    </div>
    {questions.length > 0 && <div className="pm-warning">
      <p><strong>{t('Unanswered venue questions', 'Unbeantwortete Spielstättenfragen')}</strong></p>
      <ul className="management-tour-list">{questions.map(question => <li key={question.id}>
        <div className="management-tour-task-row">
          <button type="button" className="quiet" onClick={() => go('tasks', question.id)}>{question.title}</button>
          <span className="pm-muted">
            {ownerName(question.ownerId)}{question.due ? ` · ${dateLabel(question.due, locale)}` : ''}
          </span>
        </div>
        {question.notes && <p className="pm-muted">{question.notes}</p>}
      </li>)}</ul>
    </div>}
    {otherTasks.length > 0 && <ul className="management-tour-list">{otherTasks.map(task => <li key={task.id}>
      <div className="management-tour-task-row">
        <button type="button" className="quiet" onClick={() => go('tasks', task.id)}>{task.title}</button>
        <div className="management-tour-badges">
          <span className="pm-chip" data-state={task.state}>{labels.state[task.state]}</span>
          <span className="pm-muted">
            {labels.department[task.department]} · {ownerName(task.ownerId)}{task.due ? ` · ${dateLabel(task.due, locale)}` : ''}
          </span>
        </div>
      </div>
      {task.notes && <p className="pm-muted">{task.notes}</p>}
    </li>)}</ul>}
    {!questions.length && !otherTasks.length && <p className="pm-muted">
      {t('No tasks for this booking yet.', 'Noch keine Aufgaben für dieses Gastspiel.')}
    </p>}
    {canManage && <details className="management-tour-details"><summary>{t('Add task for this booking', 'Aufgabe für dieses Gastspiel anlegen')}</summary>
      <form onSubmit={event => void createTask(event)}><fieldset className="management-tour-form" disabled={busy}>
        <legend>{t('New booking task', 'Neue Gastspielaufgabe')}</legend>
        <label className="management-tour-wide">{t('Task title', 'Aufgabentitel')}<input name="title" maxLength={200} required /></label>
        <label>{t('Type', 'Art')}<select name="kind" defaultValue="task">
          <option value="task">{t('Task', 'Aufgabe')}</option>
          <option value="venueQuestion">{t('Venue question', 'Rückfrage an Spielstätte')}</option>
        </select></label>
        <label>{t('Department', 'Bereich')}<select name="department" defaultValue="technical">
          {departments.map(dept => <option key={dept} value={dept}>{labels.department[dept]}</option>)}
        </select></label>
        <label>{t('Owner', 'Zuständig')}<select name="ownerId" defaultValue="">
          <option value="">{t('Unassigned', 'Nicht zugewiesen')}</option>
          {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select></label>
        <label>{t('Due date', 'Fällig am')}<input name="due" type="date" /></label>
        <label className="management-tour-wide">{t('Notes', 'Notizen')}<textarea name="notes" maxLength={4000} /></label>
        <div className="management-tour-wide pm-actions"><button type="submit" className="primary">{t('Save task', 'Aufgabe speichern')}</button></div>
      </fieldset></form>
    </details>}
  </section>;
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

function BookingCloseout({ booking, step }: { booking: Row<'booking'>; step: number }) {
  const { t } = useLocale();
  const { records, canManage, busy, save } = useManagement();
  const [error, setError] = useState('');
  const issues = bookingCloseoutIssues(booking, records);
  const shows = bookingPerformances(records, booking.id);
  const showDetails = booking.closed || booking.delivered || booking.returned || booking.settlement !== 'pending'
    || !!booking.retrospective || booking.status === 'cancelled' || booking.status === 'declined';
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
  return <section id="tour-step-closeout" className="pm-panel">
    <div className="management-tour-heading">
      <div className="management-tour-step">
        <span className="management-tour-step-num">{step}</span>
        <div>
          <h4>{t('Close-out', 'Nachbereitung')}</h4>
          <p className="management-tour-step-sub">{t(
            'Delivery, returns, settlement and lessons learned after the show.',
            'Durchführung, Rückgaben, Abrechnung und Erkenntnisse nach dem Gastspiel.',
          )}</p>
        </div>
      </div>
      <div className="management-tour-badges">
        <span className="pm-chip">{booking.closed ? t('Closed out', 'Abgeschlossen') : t('Open', 'Offen')}</span>
        <span className="pm-chip">{shows.filter(show => show.delivered).length}/{shows.length} {t('shows delivered', 'Vorstellungen durchgeführt')}</span>
      </div>
    </div>
    {showDetails && <TourFacts entries={[
      [t('Settlement', 'Abrechnung'), settlementStateName(booking.settlement, t)],
      [t('Returns', 'Rückgaben'), booking.returned ? t('Complete', 'Erledigt') : t('Pending', 'Ausstehend')],
      [t('Lessons for the next visit', 'Erkenntnisse für das nächste Gastspiel'), booking.retrospective],
      [t('Still open', 'Noch offen'), pendingReasons(issues)],
    ]} />}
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
