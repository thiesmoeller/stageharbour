import { useState } from 'react';
import { blankTask, departments, newRow, taskStates, type Row } from '../../shared/management.js';
import { isActiveTask, isOverdue, openRequirements } from '../../shared/work.js';
import { useLocale } from '../i18n.js';
import { useManagement } from './context.js';
import {
  Checks, dateLabel, IssuedDrawings, scopeChoices, scopeId, ScopeSelect, TaskLinks, TaskLinksEditor, workLabels,
} from './WorkCommon.js';


type Task = Row<'task'>;
type Target = Row<'milestone'>;
type View = 'list'|'board'|'timeline';

export function Tasks() {
  const context = useManagement();
  const { rows, productionId, canManage, today, focusId, go } = context;
  const { t, locale } = useLocale();
  const labels = workLabels(t);
  const [view, setView] = useState<View>('list');
  const [department, setDepartment] = useState('');
  const [scope, setScope] = useState('');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Task | Target>();
  const scopes = scopeChoices(context, productionId, t);
  const tasks = rows('task').filter(r => r.productionId === productionId);
  const milestones = rows('milestone').filter(r => r.productionId === productionId).sort((a,b) => a.date.localeCompare(b.date));
  const jobs = [...milestones, ...tasks];
  const selection = editing ?? jobs.find(r => r.id === focusId);
  function close() {
    setEditing(undefined);
    if (focusId) go('tasks');
  }
  if (selection?.kind === 'task') return <TaskEditor key={selection.id} initial={selection} close={close} />;
  if (selection) return <MilestoneEditor key={selection.id} initial={selection} close={close} />;
  const matches = tasks.filter(task => (!scope || scopeId(task) === scope)
    && (!department || task.department === department)
    && task.title.toLocaleLowerCase(locale).includes(query.trim().toLocaleLowerCase(locale)));
  const sorted = matches.sort((a, b) => ((view === 'timeline' ? a.start : a.due) ?? a.due ?? 'z')
    .localeCompare((view === 'timeline' ? b.start : b.due) ?? b.due ?? 'z'));
  const dates = sorted.flatMap(task => [task.start, task.due]).filter((d): d is string => !!d).sort();
  const first = dates.at(0);
  const last = dates.at(-1);
  function entry(task: Task) {
    const owner = rows('person').find(person => person.id === task.ownerId);
    const start = task.start || task.due;
    const end = task.due || start;
    const span = first && last ? Date.parse(last) - Date.parse(first) + 86400000 : 1;
    return <article key={task.id} className="work-entry">
      <div>
        <strong>{task.title}</strong>
        <small>{labels.department[task.department]} · {scopes.find(s => s.id === scopeId(task))?.name}</small>
        {view === 'timeline' && !!task.requires.length && <small>
          {t('After', 'Nach')} {jobs.filter(j => task.requires.includes(j.id)).map(j => j.title).join(', ')}
        </small>}
        <TaskStatus task={task} />
        {view !== 'board' && <TaskLinks task={task} />}
      </div>
      {view === 'timeline' ? <div>
        {start && end && first && last ? <>
          <div className="work-scale"><span>{dateLabel(first, locale)}</span><span>{dateLabel(last, locale)}</span></div>
          <div className="work-rail" data-state={task.state}>
            <span style={{ marginInlineStart: `${100 * (Date.parse(start) - Date.parse(first)) / span}%`,
              width: `${100 * (Date.parse(end) - Date.parse(start) + 86400000) / span}%` }} />
          </div>
          <small>{dateLabel(start, locale)} – {dateLabel(end, locale)} · {labels.state[task.state]}</small>
        </> : t('Unscheduled', 'Ungeplant')}
      </div> : <>
        <div>{owner?.name ?? '—'}{task.effortHours > 0 && <small>{task.effortHours} h</small>}</div>
        <div>{view !== 'board' && <span className="pm-chip" data-state={task.state}>{labels.state[task.state]}</span>}
          {task.due && <small>{dateLabel(task.due, locale)}</small>}
        </div>
      </>}
      <button className="quiet" onClick={() => setEditing(task)}>{t('Open task', 'Aufgabe öffnen')}</button>
    </article>;
  }
  return <IssuedDrawings tasks={matches}>
    <section className="pm-panel work-tasks">
      <div className="pm-toolbar">
        <h3>{t('Tasks', 'Aufgaben')} · {matches.length}</h3>
        <div className="pm-actions">{(['list', 'board', 'timeline'] as const).map(key =>
          <button key={key} className="quiet" aria-pressed={view === key} onClick={() => setView(key)}>
            {{ list: t('List', 'Liste'), board: t('Board', 'Board'), timeline: t('Timeline', 'Zeitachse') }[key]}
          </button>)}</div>
        {canManage && <button className="primary" onClick={() => setEditing(blankTask(productionId))}>{t('New task', 'Neue Aufgabe')}</button>}
      </div>
      <div className="pm-fields">
        <label>{t('Search tasks', 'Aufgaben suchen')}<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
        <label>{t('Department', 'Bereich')}<select value={department} onChange={e => setDepartment(e.target.value)}>
          <option value="">{t('All departments', 'Alle Bereiche')}</option>
          {departments.map(d => <option key={d} value={d}>{labels.department[d]}</option>)}
        </select></label>
        <label>{t('Scope', 'Zuordnung')}<select value={scope} onChange={e => setScope(e.target.value)}>
          <option value="">{t('All scopes', 'Alle Zuordnungen')}</option>
          {scopes.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></label>
      </div>
      {view === 'board' ? <div className="work-board">{taskStates.map(state => {
        const group = sorted.filter(job => job.state === state);
        return <section key={state}><h4>{labels.state[state]}<span>{group.length}</span></h4>{group.map(entry)}</section>;
      })}</div> : <div className={view === 'timeline' ? 'work-timeline' : ''}>{sorted.map(entry)}</div>}
      {!matches.length && <p className="pm-empty">{t('No matching tasks', 'Keine passenden Aufgaben')}</p>}
    </section>
    <section className="pm-panel">
      <div className="pm-toolbar">
        <h3>{t('Milestones', 'Meilensteine')}</h3>
        {canManage && <button className="quiet" onClick={() => setEditing({
          ...newRow(), kind: 'milestone', title: '', date: today, requires: [], productionId,
        })}>{t('New milestone', 'Neuer Meilenstein')}</button>}
      </div>
      {milestones.map(m => <article key={m.id} className="pm-card">
        <div className="pm-toolbar">
          <strong>{dateLabel(m.date, locale)} · {m.title}</strong>
          <button className="quiet" onClick={() => setEditing(m)}>{t('Open milestone', 'Meilenstein öffnen')}</button>
        </div>
        <Dependencies job={m} />
      </article>)}
      {!milestones.length && <p className="pm-empty">{t('No milestones yet', 'Noch keine Meilensteine')}</p>}
    </section>
  </IssuedDrawings>;
}

function Dependencies({ job }: { job: Task | Target }) {
  const { records } = useManagement();
  const { t } = useLocale();
  const { tasks } = openRequirements(job, records);
  if (!tasks.length) return job.kind === 'milestone'
    ? <span className="pm-muted">{t('No open prerequisites', 'Keine offenen Voraussetzungen')}</span> : null;
  return <div className="work-alert">{t('Blocked by', 'Blockiert durch')} {tasks.map(task => task.state === 'cancelled'
    ? `${task.title} (${t('cancelled · review required', 'abgesagt · prüfen')})` : task.title).join(', ')}</div>;
}

function Prerequisites({ job, change }: { job: Task | Target; change: (ids: string[]) => void }) {
  const { rows } = useManagement();
  const { t } = useLocale();
  const choices = [...rows('task'), ...rows('milestone')].filter(item => item.productionId === job.productionId && item.id !== job.id)
    .map(item => ({ id: item.id, name: item.title + ' · ' + (item.kind === 'task'
      ? workLabels(t).state[item.state] : t('Milestone', 'Meilenstein')) }));
  return <Checks label={t('Prerequisites', 'Voraussetzungen')} selected={job.requires} choices={choices} change={change} />;
}

export function TaskStatus({ task }: { task: Task }) {
  const { today } = useManagement();
  const { t, locale } = useLocale();
  if (!isActiveTask(task)) return null;
  const flags = [
    !task.ownerId && t('No owner', 'Nicht zugeteilt'),
    !task.due && t('No deadline', 'Ohne Frist'),
    isOverdue(task, today) && t('Overdue', 'Überfällig'),
    task.state === 'waiting' && task.reviewOn && `${task.waitingReason} · ${t('Review', 'Prüfen')} ${dateLabel(task.reviewOn, locale)}`,
  ].filter(Boolean);
  return <>
    {!!flags.length && <div className="work-alert">{flags.join(' · ')}</div>}
    <Dependencies job={task} />
  </>;
}

export function TaskEditor({ initial, close }: { initial: Task; close: () => void }) {
  const context = useManagement();
  const { rows, busy, save, canManage, canParticipate, personId } = context;
  const { t } = useLocale();
  const labels = workLabels(t);
  const [task, setTask] = useState(initial);
  const [preview, setPreview] = useState(false);
  const change = (patch: Partial<Task>) => { setTask({ ...task, ...patch }); setPreview(false); };
  const allowed = canManage || (canParticipate && !!personId && (initial.ownerId === personId || initial.contributors.includes(personId)));
  const assignments = rows('person');
  const impacted = [...rows('milestone'), ...rows('task')].filter(row => row.requires.includes(task.id));
  const shifts = rows('session').filter(row => row.taskIds.includes(task.id));
  const changed = initial.revision > 0 && (initial.due !== task.due || initial.start !== task.start || initial.ownerId !== task.ownerId
    || task.contributors.join() !== initial.contributors.join() || (task.state === 'cancelled' && initial.state !== 'cancelled'));
  return <IssuedDrawings tasks={[task]}>
    <form className="pm-panel work-form" onSubmit={async e => {
      e.preventDefault();
      if (!allowed) return;
      if (changed && !preview) { setPreview(true); return; }
      const documents = canManage ? task.documents.map(d => d.trim()).filter(Boolean) : task.documents;
      if (await save([{ ...task, documents }])) close();
    }}>
      <h3>{initial.revision ? initial.title : t('New task', 'Neue Aufgabe')}</h3>
      <fieldset disabled={!canManage} className="work-form">
        <div className="pm-fields">
          <label>{t('Task title', 'Aufgabentitel')}<input required maxLength={200} value={task.title} onChange={e => change({ title: e.target.value })} /></label>
          <ScopeSelect scope={task} change={change} />
          <label>{t('Department', 'Bereich')}<select value={task.department} onChange={e => change({ department: e.target.value as Task['department'] })}>
            {departments.map(d => <option key={d} value={d}>{labels.department[d]}</option>)}
          </select></label>
          <label>{t('Owner', 'Verantwortlich')}<select value={task.ownerId ?? ''} onChange={e => change({
            ownerId: e.target.value || undefined, contributors: task.contributors.filter(id => id !== e.target.value),
          })}>
            <option value="">{t('Unassigned', 'Nicht zugeteilt')}</option>
            {assignments.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
          <label>{t('Effort (hours)', 'Aufwand (Stunden)')}<input type="number" min="0" max="100000" step="any"
            value={task.effortHours} onChange={e => change({ effortHours: Number(e.target.value) })} /></label>
          <label>{t('Planned start', 'Geplanter Beginn')}<input type="date" value={task.start ?? ''} onChange={e => change({ start: e.target.value || undefined })} /></label>
          <label>{t('Deadline', 'Frist')}<input type="date" min={task.start} value={task.due ?? ''} onChange={e => change({ due: e.target.value || undefined })} /></label>
          <label><input type="checkbox" checked={task.fixed} onChange={e => change({ fixed: e.target.checked })} />
            {t('Fixed date or external commitment', 'Fixtermin oder externe Zusage')}</label>
          {(!task.purpose || task.purpose === 'meetingDecision') && <label>
            <input type="checkbox" checked={task.purpose === 'meetingDecision'}
              onChange={e => change({ purpose: e.target.checked ? 'meetingDecision' : undefined })} />
            {t('Decision at production meeting', 'Entscheidung in der Produktionsbesprechung')}
          </label>}
        </div>
        <Checks label={t('Contributors', 'Mitwirkende')} choices={assignments.filter(p => p.id !== task.ownerId)}
          selected={task.contributors} change={contributors => change({ contributors })} />
        <Prerequisites job={task} change={requires => change({ requires })} />
        <label>{t('Completion criteria', 'Erledigt, wenn')}<textarea value={task.criteria} onChange={e => change({ criteria: e.target.value })} /></label>
        <TaskLinksEditor task={task} change={change} />
      </fieldset>
      <fieldset disabled={!allowed} className="pm-fields">
        <label>{t('Task state', 'Aufgabenstatus')}
          <select value={task.state} onChange={e => change({ state: e.target.value as Task['state'],
            ...(e.target.value !== 'waiting' && { waitingReason: '', reviewOn: undefined }) })}>
            {taskStates.map(state => <option key={state} value={state}>{labels.state[state]}</option>)}
          </select>
        </label>
        {task.state === 'waiting' && <>
          <label>{t('Waiting for', 'Wartet auf')}<input required maxLength={200} value={task.waitingReason}
            onChange={e => change({ waitingReason: e.target.value })} /></label>
          <label>{t('Review date', 'Wiedervorlage')}<input required type="date" value={task.reviewOn ?? ''}
            onChange={e => change({ reviewOn: e.target.value || undefined })} /></label>
        </>}
        <label>{t('Crew notes', 'Notizen für das Team')}<textarea maxLength={4000} value={task.notes} onChange={e => change({ notes: e.target.value })} /></label>
      </fieldset>
      <TaskStatus task={task} />
      {!!shifts.length && <div>{t('Work sessions', 'Arbeitstermine')} · {shifts.map(s => s.title).join(', ')}</div>}
      {preview && <div className="pm-warning" role="status">
        <strong>{t('Review changes', 'Änderungen prüfen')}</strong>
        {[initial, task].map((row, i) => <div key={i}>{i === 0 ? t('Before', 'Bisher') : t('Proposed', 'Vorschlag')} · {row.start ?? '—'} – {row.due ?? '—'}
          {' · '}{assignments.filter(p => p.id === row.ownerId || row.contributors.includes(p.id)).map(p => p.name).join(', ') || '—'} · {labels.state[row.state]}</div>)}
        {!!impacted.length && <div>{t('Dependent work', 'Abhängige Arbeiten')} · {impacted.map(row => row.title).join(', ')}</div>}
        {initial.fixed && <div>{t('Check the existing commitment.', 'Bestehende Zusage prüfen.')}</div>}
      </div>}
      <div className="pm-actions">
        {allowed && <button disabled={busy} type="submit" className="primary">{preview ? t('Confirm changes', 'Änderungen bestätigen')
          : changed ? t('Preview changes', 'Änderungen prüfen') : t('Save task', 'Aufgabe speichern')}</button>}
        <button type="button" className="quiet" onClick={close}>{t('Close', 'Schließen')}</button>
      </div>
    </form>
  </IssuedDrawings>;
}

function MilestoneEditor({ initial, close }: { initial: Target; close: () => void }) {
  const { rows, save, go, canManage, busy } = useManagement();
  const { t } = useLocale();
  const [item, setItem] = useState(initial);
  const [preview, setPreview] = useState(false);
  const moved = !!initial.revision && initial.date !== item.date;
  const anchored = rows('task').filter(task => task.anchorId === item.id);
  return <form className="pm-panel work-form" onChange={() => setPreview(false)} onSubmit={async e => {
    e.preventDefault();
    if (!canManage) return;
    if (moved && !preview) { setPreview(true); return; }
    if (await save([item])) close();
  }}>
    <h3>{t('Milestone', 'Meilenstein')}</h3>
    <fieldset disabled={!canManage} className="work-form">
      <div className="pm-fields">
        <label>{t('Milestone title', 'Meilensteintitel')}<input required maxLength={200} value={item.title}
          onChange={e => setItem({ ...item, title: e.target.value })} /></label>
        <label>{t('Target date', 'Zieldatum')}<input type="date" required value={item.date} onChange={e => setItem({ ...item, date: e.target.value })} /></label>
      </div>
      <Prerequisites job={item} change={requires => setItem({ ...item, requires })} />
    </fieldset>
    <Dependencies job={item} />
    {preview && <div className="pm-warning" role="status">
      <strong>{initial.date} → {item.date}</strong>
      <div>{t('Existing deadlines stay in place.', 'Bestehende Fristen bleiben erhalten.')}</div>
      {anchored.map(task => <div key={task.id}>{task.title} · {task.due ?? '—'}</div>)}
    </div>}
    <div className="pm-actions">
      {canManage && <button className="primary" disabled={busy}>{preview ? t('Confirm changes', 'Änderungen bestätigen')
        : moved ? t('Preview changes', 'Änderungen prüfen') : t('Save milestone', 'Meilenstein speichern')}</button>}
      {preview && !!anchored.length && <button type="button" className="quiet" disabled={busy} onClick={async () => {
        if (await save([item])) go('templates', item.id);
      }}>{t('Save & preview task shifts', 'Speichern und Verschiebungen prüfen')}</button>}
      <button type="button" className="quiet" onClick={close}>{t('Close', 'Schließen')}</button>
    </div>
  </form>;
}
