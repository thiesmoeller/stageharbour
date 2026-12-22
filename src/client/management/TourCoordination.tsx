import { useState, type FormEvent } from 'react';
import { blankTask, newRow, type Row } from '../../shared/management.js';
import { affectedBookingCalls, contactsForVenue, openTourTask, tourReviewTask } from '../../shared/tour.js';
import { useLocale, type Translate } from '../i18n.js';
import { useManagement } from './context.js';
import { TourChangedCalls, TourFacts, formatCall, localTimeInput, technicalStateName, value } from './TourFields.js';

type Booking = Row<'booking'>;
type Conversation = Row<'conversation'>;

function accessChange(booking: Booking, fields: FormData): Booking {
  return { ...booking, access: value(fields, 'access'), loadIn: localTimeInput(fields, 'loadIn'), loadOut: localTimeInput(fields, 'loadOut') };
}

function AccessFields({ booking }: { booking: Booking }) {
  const { t } = useLocale();
  return <>
    <label className="management-tour-wide">{t('Agreed access', 'Vereinbarter Zugang')}<textarea name="access" maxLength={4000} defaultValue={booking.access} /></label>
    <label>{t('Load-in time', 'Aufbauzeit')}<input type="datetime-local" name="loadIn" defaultValue={booking.loadIn.slice(0, 16)} /></label>
    <label>{t('Load-out time', 'Abbauzeit')}<input type="datetime-local" name="loadOut" defaultValue={booking.loadOut.slice(0, 16)} /></label>
  </>;
}

export function TechnicalCoordination({ booking }: { booking: Booking }) {
  const { t } = useLocale();
  const { records, rows, canManage, busy, today, save } = useManagement();
  const [proposed, setProposed] = useState<Booking>();
  const affected = proposed ? affectedBookingCalls(booking, proposed, records) : [];
  async function apply(next: Booking) {
    const calls = affectedBookingCalls(booking, next, records);
    const changes: (Booking | Row<'task'>)[] = [next];
    if (calls.length > 0) changes.push(tourReviewTask(next, 'crewChange',
      t(`Review crew calls: ${next.title}`, `Einsatzzeiten prüfen: ${next.title}`).slice(0, 200),
      calls.map(call => call.title).join('\n').slice(0, 4000), records, today));
    if (await save(changes)) setProposed(undefined);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next = { ...accessChange(booking, fields), stageChecks: value(fields, 'stageChecks'),
      technical: value(fields, 'technical') as Booking['technical'], equipment: value(fields, 'equipment'),
      staffing: value(fields, 'staffing'), parking: value(fields, 'parking') };
    if (affectedBookingCalls(booking, next, records).length) setProposed(next);
    else void apply(next);
  }
  return <section className="pm-panel">
    <div className="management-tour-heading">
      <h4>{t('Technical coordination', 'Technische Abstimmung')}</h4>
      <span className="pm-chip">{technicalStateName(booking.technical, t)}</span>
    </div>
    <TourFacts entries={[
      [t('Stage checks', 'Bühnenprüfung'), booking.stageChecks],
      [t('Access', 'Zugang'), booking.access],
      [t('Equipment', 'Ausstattung'), booking.equipment],
      [t('Local crew', 'Personal vor Ort'), booking.staffing],
      [t('Parking', 'Parken'), booking.parking],
      [t('Load-in', 'Aufbau'), formatCall(booking.loadIn)],
      [t('Load-out', 'Abbau'), formatCall(booking.loadOut)],
    ]} />
    {canManage && <details className="management-tour-details"><summary>{t('Edit technical coordination', 'Technische Abstimmung bearbeiten')}</summary>
      <form key={booking.revision} onSubmit={submit}><fieldset disabled={busy || !!proposed} className="management-tour-form">
        <legend>{t('Technical checks and agreements', 'Technische Prüfung und Absprachen')}</legend>
        <label>{t('Technical status', 'Technischer Status')}<select name="technical" defaultValue={booking.technical}>
          {(['open', 'checking', 'confirmed'] as const).map(state => <option key={state} value={state}>{technicalStateName(state, t)}</option>)}
        </select></label>
        <label className="management-tour-wide">{t('Stage checks', 'Bühnenprüfung')}<textarea name="stageChecks" maxLength={4000} defaultValue={booking.stageChecks} /></label>
        <AccessFields booking={booking} />
        <label className="management-tour-wide">{t('Equipment', 'Ausstattung')}<textarea name="equipment" maxLength={4000} defaultValue={booking.equipment} /></label>
        <label className="management-tour-wide">{t('Local crew', 'Personal vor Ort')}<textarea name="staffing" maxLength={4000} defaultValue={booking.staffing} /></label>
        <label className="management-tour-wide">{t('Parking', 'Parken')}<textarea name="parking" maxLength={4000} defaultValue={booking.parking} /></label>
        <div className="management-tour-wide pm-actions"><button className="primary" type="submit">{t('Save technical details', 'Technische Angaben speichern')}</button></div>
      </fieldset>
      {proposed && <div className="management-tour-changes">
        <TourChangedCalls calls={affected} people={rows('person')} label={t('Crew calls to review', 'Einsatzzeiten zur Prüfung')} />
        <div className="pm-actions">
          <button type="button" className="primary" disabled={busy} onClick={() => void apply(proposed)}>{t('Confirm change', 'Änderung bestätigen')}</button>
          <button type="button" className="quiet" onClick={() => setProposed(undefined)}>{t('Back to editing', 'Zurück zur Bearbeitung')}</button>
        </div>
      </div>}
      </form>
    </details>}
  </section>;
}

const channelName = (channel: Conversation['channel'], t: Translate) => ({
  call: t('Call', 'Telefonat'), email: t('Email', 'E-Mail'), meeting: t('Meeting', 'Besprechung'),
})[channel];

export function Correspondence({ booking, step }: { booking: Booking; step?: number }) {
  const { t } = useLocale();
  const { rows, canManage, canCoordinate, go } = useManagement();
  if (!canCoordinate) return null;
  const contacts = contactsForVenue(rows('contact'), booking);
  const history = rows('conversation').filter(entry => entry.bookingId === booking.id)
    .sort((a, b) => b.date.localeCompare(a.date));
  const tasks = rows('task');
  return <section id="tour-step-comm" className="pm-panel management-tour">
    <div className="management-tour-heading">
      <div className="management-tour-step">
        {step !== undefined && <span className="management-tour-step-num">{step}</span>}
        <div>
          <h4>{t('Venue contacts and correspondence', 'Spielstättenkontakte und Schriftverkehr')}</h4>
          <p className="management-tour-step-sub">{t(
            'Emails, calls and contacts for this venue — record outcomes and follow-up tasks directly.',
            'E-Mails, Telefonate und Ansprechpersonen — Ergebnisse und Folgeaufgaben direkt daraus festhalten.',
          )}</p>
        </div>
      </div>
      <span className="pm-chip">{t('Coordinator access', 'Zugriff für die Koordination')}</span>
    </div>
    <section className="pm-list">
      <div className="management-tour-heading">
        <h5>{t('Reusable venue contacts', 'Kontakte der Spielstätte')}</h5>
      </div>
      {!contacts.length && <p className="pm-muted">{t('No contacts recorded for this venue.', 'Für diese Spielstätte sind noch keine Kontakte hinterlegt.')}</p>}
      {contacts.length > 0 && <ul className="management-tour-contacts">{contacts.map(contact => <li key={contact.id}>
        <strong>{contact.name}</strong>{contact.role && ` · ${contact.role}`}
        <p className="management-tour-note">{contact.details}</p>
        {canManage && <details className="management-tour-details"><summary>{t('Edit contact', 'Kontakt bearbeiten')}</summary>
          <ContactEditor key={contact.revision} booking={booking} contact={contact} />
        </details>}
      </li>)}</ul>}
      {canManage && <details className="management-tour-details"><summary>{t('Add venue contact', 'Spielstättenkontakt hinzufügen')}</summary>
        <ContactEditor booking={booking} />
      </details>}
    </section>
    <section className="pm-list">
      <h5>{t('Email & conversation history', 'E-Mail- & Gesprächsverlauf')}</h5>
      {canManage && <details className="management-tour-details"><summary>{t('Log call, email or meeting', 'Telefonat, E-Mail oder Besprechung erfassen')}</summary>
        <ConversationEditor booking={booking} contacts={contacts} />
      </details>}
      {!history.length && <p className="pm-muted">{t('No conversations recorded.', 'Noch keine Gespräche erfasst.')}</p>}
      <ul className="management-tour-list">{history.map((entry, index) => {
        const task = tasks.find(candidate => candidate.id === entry.taskId);
        const contact = rows('contact').find(candidate => candidate.id === entry.contactId);
        const preview = entry.summary.replace(/\s+/g, ' ').trim();
        const awaitingReply = !entry.reply && (!task || openTourTask(task));
        return <li key={entry.id}>
          <details className="management-tour-details" open={index === 0 || !entry.reply}>
            <summary>
              <span className="management-tour-summary-line">
                <strong>{entry.date} · {channelName(entry.channel, t)}</strong>
                {contact && <span>{contact.name}</span>}
                {entry.reply
                  ? <span className="pm-chip" data-state="done">{t('Replied', 'Beantwortet')}</span>
                  : awaitingReply && <span className="pm-chip" data-state="waiting">{t('Open', 'Offen')}</span>}
                {preview && <span className="pm-muted">{preview.length > 110 ? `${preview.slice(0, 107)}…` : preview}</span>}
              </span>
            </summary>
            <TourFacts entries={[
              [t('Participants', 'Beteiligte'), [contact?.name, entry.participants].filter(Boolean).join(' · ')],
              [t('Outcome', 'Ergebnis'), entry.summary],
              [t('Decision', 'Entscheidung'), entry.decision],
              [entry.repliedOn ? `${t('Reply', 'Antwort')} · ${entry.repliedOn}` : t('Reply', 'Antwort'), entry.reply],
              [t('Follow-up', 'Nachverfolgung'), task && <button className="quiet" type="button" onClick={() => go('tasks', task.id)}>{task.title}{task.due ? ` · ${task.due}` : ''}</button>],
            ]} />
            {canManage && <>
              <details className="management-tour-details"><summary>{entry.reply ? t('Edit reply', 'Antwort bearbeiten') : t('Record reply', 'Antwort erfassen')}</summary>
                <ReplyEditor key={entry.revision} booking={booking} entry={entry} task={task} />
              </details>
              <details className="management-tour-details"><summary>{t('Edit conversation', 'Gespräch bearbeiten')}</summary>
                <ConversationEditor key={entry.revision} booking={booking} contacts={contacts} entry={entry} />
              </details>
            </>}
          </details>
        </li>;
      })}</ul>
    </section>
  </section>;
}

function ContactEditor({ booking, contact }: { booking: Booking; contact?: Row<'contact'> }) {
  const { t } = useLocale();
  const { busy, save } = useManagement();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const next = { ...contact ?? newRow(), kind: 'contact' as const, venueId: booking.venueId, venueName: booking.venueName,
      name: value(fields, 'name'), role: value(fields, 'role'), details: value(fields, 'details') };
    if (await save([next]) && !contact) form.reset();
  }
  return <form onSubmit={event => void submit(event)}><fieldset className="management-tour-form" disabled={busy}>
    <legend>{t('Venue contact', 'Spielstättenkontakt')}</legend>
    <label>{t('Name', 'Name')}<input name="name" defaultValue={contact?.name} maxLength={200} required /></label>
    <label>{t('Role', 'Rolle')}<input name="role" defaultValue={contact?.role} maxLength={200}
      placeholder={t('e.g. Technical lead', 'z. B. Technische Leitung')} /></label>
    <label className="management-tour-wide">{t('Contact details and notes', 'Kontaktdaten und Notizen')}
      <textarea name="details" defaultValue={contact?.details} maxLength={4000} /></label>
    <div className="management-tour-wide pm-actions"><button className="primary" type="submit">{t('Save contact', 'Kontakt speichern')}</button></div>
  </fieldset></form>;
}

function ConversationEditor({ booking, contacts, entry }: { booking: Booking; contacts: Row<'contact'>[]; entry?: Conversation }) {
  const { t } = useLocale();
  const { busy, today, save, rows } = useManagement();
  const [followUp, setFollowUp] = useState('');
  const [channel, setChannel] = useState<Conversation['channel']>(entry?.channel ?? 'email');
  const existingContact = rows('contact').find(contact => contact.id === entry?.contactId);
  const options = existingContact && !contacts.some(contact => contact.id === existingContact.id) ? [...contacts, existingContact] : contacts;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const task: Row<'task'> | undefined = !entry?.taskId && followUp ? {
      ...blankTask(booking.productionId), bookingId: booking.id, title: value(fields, 'taskTitle'),
      ownerId: value(fields, 'ownerId'), due: value(fields, 'due'),
      department: followUp === 'question' ? 'technical' : 'administration',
      purpose: followUp === 'question' ? 'venueQuestion' : channel === 'meeting' ? 'meetingDecision' : undefined,
    } : undefined;
    const next: Conversation = { ...entry ?? newRow(), kind: 'conversation', productionId: booking.productionId, bookingId: booking.id,
      date: value(fields, 'date'), channel, contactId: value(fields, 'contactId') || undefined,
      participants: value(fields, 'participants'), summary: value(fields, 'summary'), decision: value(fields, 'decision'),
      taskId: entry?.taskId ?? task?.id, reply: entry?.reply ?? '' };
    if (await save(task ? [next, task] : [next]) && !entry) {
      setFollowUp('');
      setChannel('email');
      form.reset();
    }
  }
  return <form onSubmit={event => void submit(event)}><fieldset className="management-tour-form" disabled={busy}>
    <legend>{t('Conversation record', 'Gesprächsnotiz')}</legend>
    <label>{t('Date', 'Datum')}<input type="date" name="date" defaultValue={entry?.date ?? today} required /></label>
    <label>{t('Channel', 'Kanal')}<select value={channel} onChange={event => setChannel(event.target.value as Conversation['channel'])}>
      {(['call', 'email', 'meeting'] as const).map(option => <option key={option} value={option}>{channelName(option, t)}</option>)}
    </select></label>
    {options.length > 0 && <label>{t('Venue contact', 'Spielstättenkontakt')}<select name="contactId" defaultValue={entry?.contactId ?? ''}>
      <option value="">{t('Choose contact', 'Kontakt auswählen')}</option>
      {options.map(contact => <option value={contact.id} key={contact.id}>{contact.name}{contact.role && ` · ${contact.role}`}</option>)}
    </select></label>}
    <label>{t('Participants', 'Beteiligte')}<input name="participants" defaultValue={entry?.participants} maxLength={200} /></label>
    <label className="management-tour-wide">{t('Outcome or summary', 'Ergebnis oder Zusammenfassung')}
      <textarea name="summary" defaultValue={entry?.summary} maxLength={4000} required /></label>
    <label className="management-tour-wide">{t('Decision', 'Entscheidung')}<textarea name="decision" defaultValue={entry?.decision} maxLength={4000} /></label>
    {!entry?.taskId && <label>{t('Follow-up', 'Nachverfolgung')}<select value={followUp} onChange={event => setFollowUp(event.target.value)}>
      <option value="">{t('No follow-up', 'Keine Nachverfolgung')}</option>
      <option value="question">{t('Unanswered question', 'Unbeantwortete Frage')}</option>
      <option value="action">{t('Agreed action', 'Vereinbarte Aufgabe')}</option>
    </select></label>}
    {followUp && <>
      <label className="management-tour-wide">{t('Shared task title', 'Aufgabentitel für das Team')}<input name="taskTitle" maxLength={200} required /></label>
      <label>{t('Internal owner', 'Intern zuständig')}<select name="ownerId" defaultValue="" required>
        <option value="">{t('Choose person', 'Person auswählen')}</option>
        {rows('person').map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select></label>
      <label>{t('Follow-up date', 'Nachfassen am')}<input name="due" type="date" min={valueOnOrAfter(entry?.date, today)} required /></label>
      <p className="management-tour-wide pm-muted">{t('The task title, owner and due date are visible to the crew.',
        'Aufgabentitel, Zuständigkeit und Frist sind für das Team sichtbar.')}</p>
    </>}
    <div className="management-tour-wide pm-actions"><button type="submit" className="primary">
      {followUp ? t('Save conversation and follow-up', 'Gespräch und Aufgabe speichern') : t('Save conversation', 'Gespräch speichern')}
    </button></div>
  </fieldset></form>;
}

const valueOnOrAfter = (date: string | undefined, today: string) => date && date > today ? date : today;

function ReplyEditor({ booking, entry, task }: { booking: Booking; entry: Conversation; task?: Row<'task'> }) {
  const { t } = useLocale();
  const { busy, today, records, rows, save } = useManagement();
  const [shareAccess, setShareAccess] = useState(false);
  const [proposed, setProposed] = useState<{ reply: Conversation; access: Booking; complete: boolean }>();
  const affected = proposed ? affectedBookingCalls(booking, proposed.access, records) : [];
  async function apply(reply: Conversation, access: Booking | undefined, complete: boolean) {
    const changes: (Conversation | Booking | Row<'task'>)[] = [reply];
    if (task && complete) changes.push({ ...task, state: 'done' });
    if (access) {
      changes.push(access);
      const calls = affectedBookingCalls(booking, access, records);
      if (calls.length) {
        const review = tourReviewTask(booking, 'crewChange',
          t(`Review crew calls: ${booking.title}`, `Einsatzzeiten prüfen: ${booking.title}`).slice(0, 200),
          calls.map(call => call.title).join('\n').slice(0, 4000), records, today);
        changes.push({ ...review, ownerId: review.ownerId ?? task?.ownerId });
      }
    }
    if (await save(changes)) setProposed(undefined);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next = { ...entry, reply: value(fields, 'reply'), repliedOn: value(fields, 'repliedOn') };
    const access = shareAccess ? accessChange(booking, fields) : undefined;
    const complete = fields.has('complete');
    if (access && affectedBookingCalls(booking, access, records).length) setProposed({ reply: next, access, complete });
    else void apply(next, access, complete);
  }
  return <form onSubmit={submit}><fieldset className="management-tour-form" disabled={busy || !!proposed}>
    <legend>{t('Reply and agreed changes', 'Antwort und vereinbarte Änderungen')}</legend>
    <label>{t('Reply date', 'Antwortdatum')}<input type="date" name="repliedOn" defaultValue={entry.repliedOn ?? today} min={entry.date} required /></label>
    <label className="management-tour-wide">{t('Reply', 'Antwort')}<textarea name="reply" defaultValue={entry.reply} maxLength={4000} required /></label>
    {task && openTourTask(task) && <label className="management-tour-wide">
      <input type="checkbox" name="complete" defaultChecked={task.purpose === 'venueQuestion'} />{t('Complete linked follow-up', 'Verknüpfte Aufgabe erledigen')}
    </label>}
    <label className="management-tour-wide"><input type="checkbox" checked={shareAccess} onChange={event => setShareAccess(event.target.checked)} />
      {t('Update the crew’s access and loading times', 'Zugang und Ladezeiten für das Team aktualisieren')}
    </label>
    {shareAccess && <AccessFields booking={booking} />}
    <div className="management-tour-wide pm-actions"><button className="primary" type="submit">{t('Save reply', 'Antwort speichern')}</button></div>
  </fieldset>
  {proposed && <div className="management-tour-changes">
    <TourChangedCalls calls={affected} people={rows('person')} label={t('Crew calls to review', 'Einsatzzeiten zur Prüfung')} />
    <div className="pm-actions">
      <button type="button" className="primary" disabled={busy} onClick={() => void apply(proposed.reply, proposed.access, proposed.complete)}>
        {t('Confirm reply and access change', 'Antwort und Zugangsänderung bestätigen')}
      </button>
      <button type="button" className="quiet" onClick={() => setProposed(undefined)}>{t('Back to editing', 'Zurück zur Bearbeitung')}</button>
    </div>
  </div>}
  </form>;
}
