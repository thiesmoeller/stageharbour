import { useState } from 'react';
import { newRow, sessionTypes, type Row } from '../../shared/management.js';
import { addDaysIso, berlinInstant, isValidIsoDate } from '../../shared/schedule.js';
import { materials, openRequirements, readyWork, scheduledSessions, sessionImpact, staffing, suggestDates, suggestPeople } from '../../shared/work.js';
import { useLocale } from '../i18n.js';
import { useManagement, type ManagementContextValue } from './context.js';
import {
  Checks, dateLabel, IssuedDrawings, scopeChoices, scopeFor, scopeId, ScopeSelect, spanLabel, TaskLinks, workLabels,
} from './WorkCommon.js';
import { TaskStatus } from './WorkTasks.js';

type Session = Row<'session'>;
type Invitation = Session['invitations'][number];
type Resource = Row<'resource'>;

function createSession(context: ManagementContextValue, scope?: string): Session {
  const { productionId, today, rows } = context;
  const show = rows('performance').find(p => p.id === scope);
  const booking = rows('booking').find(b => b.id === (show?.bookingId ?? scope));
  return {
    ...newRow(), productionId, ...scopeFor(context, scope ?? ''), kind: 'session', title: '', notes: '',
    type: show ? 'performance' : booking ? 'loadIn' : 'workshop', allDay: show?.allDay ?? false,
    start: show?.start ?? today + 'T09:00:00', end: show?.end ?? today + 'T13:00:00',
    location: show?.location || booking?.venueName || '', headcount: 1, resourceIds: [], taskIds: [], skills: [], invitations: [],
  };
}

function ResourceEditor() {
  const { rows, busy, save } = useManagement();
  const { t } = useLocale();
  const [item, setItem] = useState<Resource>();
  const names = { workshop: t('Workshop', 'Werkstatt'), vehicle: t('Vehicle', 'Fahrzeug') };
  return <details className="pm-panel">
    <summary>{t('Workshops & vehicles', 'Werkstätten und Fahrzeuge')} · {rows('resource').length}</summary>
    <div className="pm-actions">
      {rows('resource').map(resource => <button key={resource.id} className="quiet" onClick={() => setItem(resource)}>
        {names[resource.type]} · {resource.name}
      </button>)}
      <button className="quiet" onClick={() => setItem({ ...newRow(), kind: 'resource', type: 'workshop', name: '' })}>
        {t('Add resource', 'Ressource hinzufügen')}
      </button>
    </div>
    {item && <form className="pm-fields" onSubmit={async e => {
      e.preventDefault();
      if (await save([item])) setItem(undefined);
    }}>
      <label>{t('Resource type', 'Ressourcentyp')}
        <select value={item.type} onChange={e => setItem({ ...item, type: e.target.value as Resource['type'] })}>
          <option value="workshop">{names.workshop}</option><option value="vehicle">{names.vehicle}</option>
        </select>
      </label>
      <label>{t('Resource name', 'Bezeichnung')}<input required maxLength={200} value={item.name} onChange={e => setItem({ ...item, name: e.target.value })} /></label>
      <div className="pm-actions">
        <button className="primary" disabled={busy}>{t('Save resource', 'Ressource speichern')}</button>
        {!!item.revision && <button className="quiet" type="button" disabled={busy} onClick={async () => {
          if (await save([], [item])) setItem(undefined);
        }}>{t('Delete', 'Löschen')}</button>}
        <button className="quiet" type="button" onClick={() => setItem(undefined)}>{t('Close', 'Schließen')}</button>
      </div>
    </form>}
  </details>;
}

export function Sessions() {
  const context = useManagement();
  const { canManage, rows, productionId, focusId, go } = context;
  const { t } = useLocale();
  const sessions = rows('session').filter(s => s.productionId === productionId).sort((a,b) => a.start.localeCompare(b.start));
  const [draft, setDraft] = useState<Session | undefined>(() => {
    if (!focusId || !canManage) return;
    if ([...rows('booking'), ...rows('performance')].some(s => s.id === focusId && s.productionId === productionId)) {
      return createSession(context, focusId);
    }
    return sessions.find(s => s.id === focusId);
  });
  const selected = sessions.find(s => s.id === focusId);
  if (draft && canManage) return <SessionEditor initial={draft} close={() => {
    setDraft(undefined);
    if (focusId) go('sessions');
  }} />;
  return <>
    <section className="pm-panel">
      <div className="pm-toolbar">
        <h3>{t('Work sessions', 'Arbeitstermine')} · {sessions.length}</h3>
        {selected && <button className="quiet" onClick={() => go('sessions')}>{t('All sessions', 'Alle Termine')}</button>}
        {canManage && <button className="primary" onClick={() => setDraft(createSession(context))}>
          {t('New session', 'Neuer Arbeitstermin')}
        </button>}
      </div>
      {sessions.length ? <SessionList sessions={selected ? [selected] : sessions} />
        : <p className="pm-empty">{t('No work sessions scheduled', 'Noch keine Arbeitstermine geplant')}</p>}
    </section>
    {canManage && <ResourceEditor />}
  </>;
}

export function SessionWarnings({ session }: { session: Session }) {
  const { records, rows, schedule, holidays } = useManagement();
  const { t } = useLocale();
  const impact = sessionImpact(session, records, schedule, holidays);
  return <>
    {impact.conflicts.map((c, i) => <div key={i} className="work-alert">
      {t('Conflict', 'Konflikt')} · {c.personId ? rows('person').find(p => p.id === c.personId)?.name
        : rows('resource').find(r => r.id === c.resourceId)?.name} · {c.title}
    </div>)}
    {impact.holidays.length > 0 && <div className="pm-warning">
      {t('Regional holidays', 'Feiertage und Ferien')} · {impact.holidays.map(h => h.name).join(', ')}
    </div>}
  </>;
}

function Coverage({ session }: { session: Session }) {
  const { rows } = useManagement();
  const { t } = useLocale();
  const people = rows('person');
  const { confirmed, vacancies, missingSkills } = staffing(session, people);
  const names = people.filter(p => confirmed.includes(p.id)).map(p => p.name);
  return <div>
    <strong>{confirmed.length}/{session.headcount} {t('confirmed', 'zugesagt')}</strong>
    {vacancies > 0 && <span className="work-alert">{' · '}{vacancies === 1 ? t('1 vacancy', '1 Platz offen') :
      t(`${vacancies} vacancies`, `${vacancies} Plätze offen`)}</span>}
    {!!names.length && <span> · {names.join(', ')}</span>}
    {!!missingSkills.length && <div className="work-alert">{t('Missing skills', 'Fehlende Fähigkeiten')} · {missingSkills.join(', ')}</div>}
  </div>;
}

function SessionJobs({ session }: { session: Session }) {
  const { rows, records } = useManagement();
  const { t, locale } = useLocale();
  const labels = workLabels(t);
  const tasks = rows('task').filter(job => session.taskIds.includes(job.id));
  const blocked = tasks.some(task => task.state === 'waiting' || openRequirements(task, records).tasks.length
    || materials(task, records).some(s => s.status !== 'received'));
  const alternatives = blocked ? readyWork(session, records) : [];
  return <>
    {tasks.map(task => <div className="work-job" key={task.id}>
      <strong>{task.title}</strong> · {labels.state[task.state]}
      {task.criteria && <div>{task.criteria}</div>}
      {task.notes && <div className="work-notes">{task.notes}</div>}
      <TaskStatus task={task} />
      {materials(task, records).map(s => <div key={s.id} className={s.status === 'received' ? '' : 'work-alert'}>
        {s.quantity} × {s.title} · {labels.supply[s.status]}
        {s.expected && ` · ${dateLabel(s.expected, locale)}`}
      </div>)}
      <TaskLinks task={task} />
    </div>)}
    {blocked && !!alternatives.length && <div>
      {t('Other ready work', 'Andere startklare Aufgaben')} · {alternatives.map(job => job.title).join(', ')}
    </div>}
  </>;
}

export function SessionList({ sessions, personal = false }: { sessions: readonly Session[]; personal?: boolean }) {
  const context = useManagement();
  const { rows, go, canManage, productions, records } = context;
  const { t, locale } = useLocale();
  const labels = workLabels(t);
  const jobs = new Set(sessions.flatMap(s => s.taskIds));
  const scheduled = new Set(scheduledSessions(records).map(s => s.id));
  return <IssuedDrawings tasks={rows('task').filter(job => jobs.has(job.id))}>
    {sessions.map(s => {
      const show = rows('performance').find(p => p.id === s.performanceId);
      const scope = scopeChoices(context, s.productionId, t).find(c => c.id === scopeId(s));
      const resources = rows('resource').filter(r => s.resourceIds.includes(r.id));
      return <article className="pm-card work-shift" key={s.id}>
        <div className="pm-toolbar">
          <strong>{spanLabel(s, locale)} · {s.title}</strong>
          <span className="pm-chip">{labels.type[s.type]}</span>
          {canManage && !personal && <button type="button" className="quiet" onClick={() => go('sessions', s.id, s.productionId)}>
            {t('Edit session', 'Arbeitstermin bearbeiten')}
          </button>}
        </div>
        <div>{scopeId(s) !== s.productionId && `${productions.find(p => p.id === s.productionId)?.name} · `}{scope?.name}
          {s.location && ' · ' + s.location}{!!resources.length && ' · ' + resources.map(r => r.name).join(', ')}
        </div>
        {show?.crewCall && <strong>{t('Crew call', 'Treffpunkt Team')} · {show.crewCall.replace('T', ' ')}</strong>}
        {show?.runningOrder && <div className="work-notes">{show.runningOrder}</div>}
        {s.notes && <div className="work-notes">{s.notes}</div>}
        {scheduled.has(s.id) ? <><Coverage session={s} /><SessionWarnings session={s} /></>
          : <div className="work-alert">{t('Booking cancelled or declined · check commitments', 'Gastspiel abgesagt oder abgelehnt · Zusagen prüfen')}</div>}
        <SessionJobs session={s} />
      </article>;
    })}
  </IssuedDrawings>;
}

function validRange(session: Session) {
  if (session.allDay) return isValidIsoDate(session.start) && isValidIsoDate(session.end) && session.start < session.end;
  try { return berlinInstant(session.start) < berlinInstant(session.end); }
  catch { return false; }
}

type Change = (changes: Partial<Session>) => void;

function TimeFields({ session: s, change }: { session: Session; change: Change }) {
  const { t } = useLocale();
  function field(key: 'start'|'end') {
    const value = s[key];
    return <label>{key === 'start' ? t('Start', 'Beginn') : s.allDay ? t('Last day', 'Letzter Tag') : t('End', 'Ende')}
      <input type={s.allDay ? 'date' : 'datetime-local'} required
        value={!s.allDay ? value.slice(0, 16) : key === 'end' && value ? addDaysIso(value, -1) : value}
        onChange={e => {
          const raw = e.target.value;
          const next = !raw ? '' : !s.allDay ? raw + ':00' : key === 'end' ? addDaysIso(raw, 1) : raw;
          if (key === 'start' && next && s.end && next >= s.end) {
            const day = next.slice(0, 10);
            const end = s.allDay ? addDaysIso(day, 1) : (next.slice(10) < s.end.slice(10) ? day : addDaysIso(day, 1)) + s.end.slice(10);
            change({ start: next, end });
          } else change({ [key]: next });
        }} />
    </label>;
  }
  return <div className="pm-fields">
    {field('start')}{field('end')}
    <label><input type="checkbox" checked={s.allDay} onChange={e => {
      const start = s.start.slice(0, 10);
      const end = s.end.slice(0, 10);
      change(e.target.checked ? { allDay: true, start, end: end && !s.end.endsWith('T00:00:00') ? addDaysIso(end, 1) : end }
        : { allDay: false, start: start && start + 'T09:00:00', end: end && addDaysIso(end, -1) + 'T13:00:00' });
    }} />{t('All day', 'Ganztägig')} · Europe/Berlin</label>
  </div>;
}

function Suggestions({ session, change }: { session: Session; change: Change }) {
  const { records, rows, schedule, holidays } = useManagement();
  const { t, locale } = useLocale();
  const dates = suggestDates(session, records, schedule, holidays);
  const parties = [...rows('person'), ...rows('resource')];
  return <div className="work-suggestions">
    {dates.map(d => <div key={d.start} className="work-proposal">
      <div>
        <strong>{spanLabel({ ...d, allDay: session.allDay }, locale)}</strong>
        <small>{d.available} {t('available', 'verfügbar')} · {d.effortHours} h {t('estimated', 'geschätzt')} · {d.capacityHours} h {t('capacity', 'Kapazität')}</small>
        {!!d.missingSkills.length && <small className="work-alert">{d.missingSkills.join(', ')}</small>}
        {d.conflicts.map((c,i) => <small key={i} className="work-alert">{parties.find(p => p.id === (c.personId || c.resourceId))?.name} · {c.title}</small>)}
        {!!d.outsidePlan.length && <small>{t('Outside plan', 'Außerhalb der Planung')} · {d.outsidePlan.map(j => j.title).join(', ')}</small>}
        {!!d.late.length && <small>{t('Check delivery', 'Lieferung prüfen')} · {d.late.map(j => j.title).join(', ')}</small>}
        {!!d.holidays.length && <small>{d.holidays.map(h => h.name).join(', ')}</small>}
      </div>
      <button type="button" className="quiet" disabled={d.blocked || d.start === session.start}
        onClick={() => change({ start: d.start, end: d.end })}>
        {d.blocked ? t('Blocked', 'Blockiert') : d.start === session.start ? t('Selected', 'Gewählt') : t('Propose', 'Vorschlagen')}
      </button>
    </div>)}
  </div>;
}

function Roster({ session, change }: { session: Session; change: Change }) {
  const { records, schedule, rows } = useManagement();
  const { t } = useLocale();
  const labels = workLabels(t);
  const proposals = validRange(session) ? suggestPeople(session, records, schedule) : [];
  function setReply(personId: string, reply: Invitation['reply'] | '') {
    const invitations = session.invitations.filter(i => i.personId !== personId);
    if (reply) invitations.push({ personId, reply });
    change({ invitations });
  }
  return <>
    <Coverage session={session} />
    {!!proposals.length && <details>
      <summary>{t('Suggested helpers', 'Vorgeschlagene Helfer')}</summary>
      <p className="pm-muted">{t('Available team members ranked by missing skills and confirmed hours within ±3 days.',
        'Verfügbare Personen nach fehlenden Fähigkeiten und zugesagten Stunden innerhalb von ±3 Tagen.')}</p>
      {proposals.slice(0, 5).map(({ person, skills, hours }) => <div key={person.id} className="work-proposal">
        <span>{person.name} · {hours} h {skills.join(', ')}</span>
        <button type="button" className="quiet" onClick={() => setReply(person.id, 'invited')}>{t('Add invitation', 'Einladung vormerken')}</button>
      </div>)}
    </details>}
    <fieldset><legend>{t('Invitations & replies', 'Einladungen und Antworten')}</legend>
      <div className="work-roster">
        {rows('person').map(p => <label key={p.id}><span>{p.name}<small>{p.skills.join(', ')}</small></span>
          <select value={session.invitations.find(i => i.personId === p.id)?.reply ?? ''}
            onChange={e => setReply(p.id, e.target.value as Invitation['reply'] | '')}>
            <option value="">{t('No invitation', 'Nicht eingeladen')}</option>
            {Object.entries(labels.reply).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select>
        </label>)}
      </div>
      {!rows('person').length && <p className="pm-muted">{t('Add team members first.', 'Zuerst Teammitglieder anlegen.')}</p>}
    </fieldset>
  </>;
}

function SessionEditor({ initial, close }: { initial: Session; close: () => void }) {
  const { rows, busy, save } = useManagement();
  const { t, locale } = useLocale();
  const labels = workLabels(t);
  const [item, setItem] = useState(initial);
  const [preview, setPreview] = useState(false);
  const [dates, setDates] = useState(false);
  const [skills, setSkills] = useState(initial.skills.join(', '));
  const tasks = rows('task').filter(job => job.productionId === item.productionId);
  const valid = validRange(item);
  const change: Change = patch => {
    const next = { ...item, ...patch };
    if (next.start !== item.start || next.end !== item.end) {
      next.invitations = item.invitations.map(i => ({ ...i, reply: 'invited' }));
    }
    setItem(next);
    setPreview(false);
  };
  const shift = initial.revision > 0 && (initial.start !== item.start || initial.end !== item.end);
  const people = rows('person');
  return <IssuedDrawings tasks={tasks.filter(job => item.taskIds.includes(job.id))}>
    <form className="pm-panel work-form" onSubmit={async e => {
      e.preventDefault();
      if (!valid) return;
      if (!preview) { setPreview(true); return; }
      if (await save([item])) close();
    }}>
      <h3>{initial.revision ? initial.title : t('New session', 'Neuer Arbeitstermin')}</h3>
      <div className="pm-fields">
        <label>{t('Session title', 'Termintitel')}<input required maxLength={200} value={item.title} onChange={e => change({ title: e.target.value })} /></label>
        <ScopeSelect scope={item} change={change} />
        <label>{t('Session type', 'Terminart')}<select value={item.type} onChange={e => change({ type: e.target.value as Session['type'] })}>
          {sessionTypes.map(type => <option key={type} value={type}>{labels.type[type]}</option>)}
        </select></label>
        <label>{t('Meeting point', 'Treffpunkt')}<input maxLength={200} value={item.location} onChange={e => change({ location: e.target.value })} /></label>
      </div>
      <TimeFields session={item} change={change} />
      {!valid && <div className="work-alert">{t('Check the time range and daylight saving change.', 'Zeitraum und Zeitumstellung prüfen.')}</div>}
      {shift && !!initial.invitations.length && <div className="pm-warning">{t('Date changed. Record fresh replies for this time.',
        'Termin geändert. Zusagen für diesen Zeitraum neu erfassen.')}</div>}
      <Checks label={t('Workshops & vehicles', 'Werkstätten und Fahrzeuge')} selected={item.resourceIds} change={resourceIds => change({ resourceIds })}
        choices={rows('resource').map(r => ({ id: r.id, name: `${r.name} · ${r.type === 'vehicle' ? t('Vehicle', 'Fahrzeug') : t('Workshop', 'Werkstatt')}` }))} />
      <Checks label={t('Jobs for this session', 'Aufgaben für diesen Termin')} selected={item.taskIds} change={taskIds => change({ taskIds })}
        choices={tasks.map(job => ({ id: job.id, name: `${job.title} · ${labels.state[job.state]}` }))} />
      <div className="pm-fields">
        <label>{t('Helpers required', 'Benötigte Helfer')}<input type="number" min="0" max="5000" required
          value={item.headcount} onChange={e => change({ headcount: Number(e.target.value) })} /></label>
        <label>{t('Required skills (comma separated)', 'Benötigte Fähigkeiten (kommagetrennt)')}<input value={skills} onChange={e => {
          setSkills(e.target.value);
          change({ skills: e.target.value.split(',').map(s => s.trim()).filter(Boolean) });
        }} /></label>
      </div>
      <Roster session={item} change={change} />
      <label>{t('Bring along / notes', 'Mitbringen / Hinweise')}<textarea value={item.notes} maxLength={4000} onChange={e => change({ notes: e.target.value })} /></label>
      {valid && <details open={dates} onToggle={e => setDates(e.currentTarget.open)}>
        <summary>{t('Compare dates over 14 days', 'Termine über 14 Tage vergleichen')}</summary>
        {dates && <Suggestions session={item} change={change} />}
      </details>}
      {valid && <SessionWarnings session={item} />}
      <SessionJobs session={item} />
      {preview && <div className="pm-warning" role="status">
        <strong>{t('Review time & staffing', 'Termin und Besetzung prüfen')}</strong>
        <div>{shift && spanLabel(initial, locale) + ' → '}{spanLabel(item, locale)} · {item.location}</div>
        {people.map(p => {
          const former = initial.invitations.find(i => i.personId === p.id)?.reply;
          const reply = item.invitations.find(i => i.personId === p.id)?.reply;
          if (!former && !reply) return null;
          return <div key={p.id}>{p.name} · {former && labels.reply[former] + ' → '}{reply ? labels.reply[reply] : '—'}</div>;
        })}
        <div>{t('Invitations appear in My tasks. No messages will be sent.',
          'Einladungen erscheinen unter Meine Aufgaben. Es werden keine Nachrichten verschickt.')}</div>
      </div>}
      <div className="pm-actions">
        <button disabled={busy || !valid} className="primary">{preview ? t('Confirm session', 'Arbeitstermin bestätigen') : t('Preview session', 'Arbeitstermin prüfen')}</button>
        <button type="button" className="quiet" onClick={close}>{t('Close', 'Schließen')}</button>
        {!!initial.revision && <button type="button" className="quiet" disabled={busy} onClick={async () => {
          if (await save([], [initial])) close();
        }}>{t('Delete session', 'Arbeitstermin löschen')}</button>}
      </div>
    </form>
  </IssuedDrawings>;
}
