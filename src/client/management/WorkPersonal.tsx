import { useState } from 'react';
import type { Row } from '../../shared/management.js';
import { addDaysIso } from '../../shared/schedule.js';
import { isActiveTask, overlaps, scheduledSessions } from '../../shared/work.js';
import { useLocale } from '../i18n.js';
import { workspaceHash } from '../workspaceRoutes.js';
import { useManagement } from './context.js';
import { dateLabel, IssuedDrawings, spanLabel, TaskLinks, workLabels } from './WorkCommon.js';
import { SessionList, SessionWarnings } from './WorkSessions.js';
import { TaskEditor, TaskStatus } from './WorkTasks.js';

type Session = Row<'session'>;
type Task = Row<'task'>;

function Reply({ session, member }: { session: Session; member: string }) {
  const { t, locale } = useLocale();
  const { canManage, canParticipate, personId, busy, save, productions } = useManagement();
  const [proposal, setProposal] = useState<'confirmed'|'declined'>();
  const current = session.invitations.find(i => i.personId === member)?.reply;
  const labels = workLabels(t);
  return <article className="pm-card">
    <strong>{session.title} · {productions.find(p => p.id === session.productionId)?.name}</strong>
    <div>{spanLabel(session, locale)} · {session.location}</div>
    {session.notes && <div className="work-notes">{session.notes}</div>}
    <SessionWarnings session={session} />
    {current && <span className="pm-chip">{labels.reply[current]}</span>}
    {(canManage || canParticipate && member === personId) && <div className="pm-actions">
      {proposal ? <>
        <strong>{labels.reply[proposal]}</strong>
        <button className="primary" disabled={busy} onClick={async () => {
          const invitations = session.invitations.map(i => i.personId === member ? { ...i, reply: proposal } : i);
          if (await save([{ ...session, invitations }])) setProposal(undefined);
        }}>{t('Confirm reply', 'Antwort bestätigen')}</button>
        <button className="quiet" onClick={() => setProposal(undefined)}>{t('Cancel', 'Abbrechen')}</button>
      </> : <>
        {current !== 'confirmed' && <button className="primary" onClick={() => setProposal('confirmed')}>{t('Accept', 'Zusagen')}</button>}
        {current !== 'declined' && <button className="quiet" onClick={() => setProposal('declined')}>{t('Decline', 'Absagen')}</button>}
      </>}
    </div>}
  </article>;
}

export function MyWork() {
  const { rows, records, schedule, today, productions, canManage, personId, go } = useManagement();
  const { t, locale } = useLocale();
  const [date, setDate] = useState(today);
  const [selected, setSelected] = useState(personId);
  const [editing, setEditing] = useState<Task>();
  const people = rows('person');
  const person = people.find(p => p.id === (canManage ? selected : personId)) ?? (canManage ? people[0] : undefined);
  if (!person) return <div className="pm-panel">
    <p>{t('A coordinator can link your account to a crew member in People & access.',
      'Die Produktionsleitung kann dein Konto unter Team & Zugriff mit einem Teammitglied verknüpfen.')}</p>
    {canManage && !!productions.length &&
      <button className="quiet" onClick={() => go('people')}>{t('Set up crew', 'Team einrichten')}</button>}
  </div>;
  if (editing) return <TaskEditor initial={editing} close={() => setEditing(undefined)} />;
  const assignments = rows('task').filter(job => isActiveTask(job)
    && (job.ownerId === person.id || job.contributors.includes(person.id)))
    .sort((a,b) => (a.due ?? 'z').localeCompare(b.due ?? 'z'));
  const sessions = scheduledSessions(records).filter(s => s.invitations.some(i => i.personId === person.id))
    .sort((a,b) => a.start.localeCompare(b.start));
  const confirmed = (s: Session) => s.invitations.some(i => i.personId === person.id && i.reply === 'confirmed');
  const upcoming = sessions.filter(s => s.end > today + (s.allDay ? '' : 'T00:00:00'));
  const confirmedCalls = upcoming.filter(confirmed);
  const invitations = upcoming.filter(s => !confirmed(s));
  const day = { start: date, end: addDaysIso(date, 1) };
  const itinerary = sessions.filter(s => confirmed(s) && overlaps(s, day));
  const manual = schedule.events.filter(e => e.personId && e.personId === person.scheduleMemberId && overlaps(e, day));
  const reminders = assignments.filter(task => (task.due && task.due <= addDaysIso(today, 7))
    || task.state === 'waiting' && task.reviewOn && task.reviewOn <= today);
  const supplies = rows('supply').filter(s => s.ownerId === person.id &&
    (s.status === 'requested' || s.status === 'ordered' || s.status === 'received' && s.returnRequired));
  const labels = workLabels(t);
  return <div className="work-day">
    <div className="pm-toolbar">
      <h3>{t('Across all productions', 'Alle Produktionen')} · {person.name}</h3>
      {canManage && <label>{t('View for', 'Ansicht für')}
        <select value={person.id} onChange={e => setSelected(e.target.value)}>
          {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>}
    </div>
    <section className="pm-panel">
      <div className="pm-actions">
        <h3>{t('Itinerary', 'Tagesplan')}</h3>
        <label>{t('Day', 'Tag')}<input type="date" value={date} onChange={e => setDate(e.target.value || today)} /></label>
        <button className="quiet" onClick={() => setDate(today)}>{t('Today', 'Heute')}</button>
      </div>
      {manual.map(e => <div key={e.id} className="pm-card">{spanLabel(e, locale)} · {e.title} {e.location}</div>)}
      <SessionList sessions={itinerary} personal />
      {!!itinerary.length && <div className="pm-actions">
        {productions.filter(p => itinerary.some(s => s.productionId === p.id)).map(p =>
          <a key={p.id} href={workspaceHash({ section: 'plans', workbench: true, productionId: p.id, page: 'documents' })}>
            {p.name} · {t('Current documents', 'Aktuelle Dokumente')}
          </a>)}
      </div>}
      {!manual.length && !itinerary.length && <p className="pm-muted">{t('No calls for this day.', 'An diesem Tag keine Einsätze.')}</p>}
    </section>
    <div className="pm-grid">
      <section className="pm-panel">
        <h3>{t('Invitations', 'Einladungen')}</h3>
        {invitations.map(s => <Reply key={s.id + person.id} session={s} member={person.id} />)}
        {!invitations.length && <p className="pm-muted">{t('No open invitations', 'Keine offenen Einladungen')}</p>}
      </section>
      <section className="pm-panel">
        <h3>{t('Confirmed calls', 'Zugesagte Einsätze')}</h3>
        {confirmedCalls.map(s => <div key={s.id}>
          <Reply key={person.id} session={s} member={person.id} />
          <button className="quiet" onClick={() => setDate(s.start.slice(0, 10))}>{t('Show itinerary', 'Tagesplan anzeigen')}</button>
        </div>)}
        {!confirmedCalls.length && <p className="pm-muted">{t('No upcoming calls', 'Keine anstehenden Einsätze')}</p>}
      </section>
    </div>
    <section className="pm-panel">
      <h3>{t('Reminders', 'Erinnerungen')}</h3>
      {reminders.map(task => <button key={task.id} className="pm-row" onClick={() => setEditing(task)}>
        <span>{task.title} · {productions.find(p => p.id === task.productionId)?.name}</span>
        <span>{task.state === 'waiting' && task.reviewOn && task.reviewOn <= today ? t('Review now', 'Jetzt prüfen') :
          task.due && dateLabel(task.due, locale)}</span>
      </button>)}
      {supplies.map(s => <button key={s.id} className="pm-row" onClick={() => go('procurement', s.id, s.productionId)}>
        {s.title} · {s.status === 'received' ? t('Return required', 'Rückgabe nötig') : labels.supply[s.status]}
      </button>)}
      {!reminders.length && !supplies.length && <p className="pm-muted">{t('No reminders', 'Keine Erinnerungen')}</p>}
    </section>
    <section className="pm-panel">
      <h3>{t('Next actions', 'Nächste Schritte')} · {assignments.length}</h3>
      <IssuedDrawings tasks={assignments}>
        {assignments.map(job => <article key={job.id} className="pm-card">
          <strong>{job.title} · {productions.find(p => p.id === job.productionId)?.name}</strong>
          <div>{labels.state[job.state]} · {labels.department[job.department]}{job.due && ' · ' + dateLabel(job.due, locale)}</div>
          <TaskStatus task={job} />
          <TaskLinks task={job} />
          <button className="quiet" onClick={() => setEditing(job)}>{t('Open task', 'Aufgabe öffnen')}</button>
        </article>)}
      </IssuedDrawings>
    </section>
  </div>;
}
