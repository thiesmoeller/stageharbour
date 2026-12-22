import { type FormEvent } from 'react';
import { blankTask, departments } from '../../shared/management.js';
import { isActiveTask, isOverdue, openRequirements, sessionImpact, staffing } from '../../shared/work.js';
import { useLocale } from '../i18n.js';
import { useManagement } from './context.js';
import { dateLabel, spanLabel, workLabels } from './WorkCommon.js';

export function Overview() {
  const { t, locale } = useLocale();
  const { productionId, rows, records, schedule, today, go, canManage, busy, save } = useManagement();
  const people = rows('person');
  const tasks = rows('task').filter(r => r.productionId === productionId);
  const active = tasks.filter(isActiveTask).sort((a,b) => (a.due ?? 'z').localeCompare(b.due ?? 'z'));
  const questions = active.filter(r => r.purpose === 'venueQuestion');
  const decisions = tasks.filter(r => r.purpose === 'meetingDecision');
  const bookings = rows('booking').filter(b => b.productionId === productionId && !b.closed
    && b.status !== 'cancelled' && b.status !== 'declined');
  const sessions = rows('session').filter(s => s.productionId === productionId && s.end > today)
    .sort((a,b) => a.start.localeCompare(b.start));
  const staffingNeeds = sessions.map(s => ({ s, ...staffing(s, people), ...sessionImpact(s, records, schedule) }))
    .filter(x => x.vacancies || x.missingSkills.length || x.conflicts.length);
  const milestones = rows('milestone').filter(m => m.productionId === productionId)
    .sort((a,b) => a.date.localeCompare(b.date));
  const next = milestones.find(m => m.date >= today || openRequirements(m, records).tasks.length);
  const pending = active.filter(r => !r.ownerId || !r.due || isOverdue(r, today) || r.state === 'waiting'
    || r.purpose || openRequirements(r, records).tasks.length);
  const { department } = workLabels(t);
  const name = (id?: string) => people.find(p => p.id === id)?.name ?? t('Unassigned', 'Nicht zugewiesen');
  const late = active.filter(r => isOverdue(r, today));
  const supplies = rows('supply').filter(s => s.productionId === productionId &&
    (s.status === 'ordered' || s.status === 'requested' || (s.status === 'received' && s.returnRequired)));

  async function recordDecision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = new FormData(form);
    const action = String(input.get('action')).trim();
    const entry = { ...blankTask(productionId), title: String(input.get('decision')).trim(),
      purpose: 'meetingDecision' as const, state: 'done' as const, due: String(input.get('date')) };
    const followUp = { ...blankTask(productionId), title: action, ownerId: String(input.get('owner')) || undefined,
      due: String(input.get('due')) || undefined, requires: [entry.id] };
    if (await save(action ? [entry, followUp] : [entry])) form.reset();
  }

  return <>
    <div className="pm-metrics">
      <button onClick={() => go('tasks')}><strong>{active.length}</strong>{t('Open tasks', 'Offene Aufgaben')}</button>
      <button data-attention={!!late.length} onClick={() => go('tasks', late[0]?.id)}><strong>{late.length}</strong>{t('Overdue', 'Überfällig')}</button>
      <button data-attention={!!questions.length} onClick={() => go('tour', questions[0]?.bookingId)}><strong>{questions.length}</strong>{t('Venue questions', 'Rückfragen')}</button>
      <button data-attention={!!staffingNeeds.length} onClick={() => go('sessions', staffingNeeds[0]?.s.id)}>
        <strong>{staffingNeeds.length}</strong>{t('Shifts to review', 'Einsätze prüfen')}</button>
      <button onClick={() => go('procurement')}><strong>{supplies.length}</strong>{t('Orders & returns', 'Bestellungen & Rückgaben')}</button>
    </div>
    {!tasks.length && !bookings.length && !sessions.length && <section className="pm-panel">
      <h3>{t('Plan your first engagement', 'Das erste Gastspiel planen')}</h3>
      <p>{t('Start with your crew, an enquiry or the first rehearsal deadline. Work shared across the tour belongs to the production.',
        'Beginnen Sie mit dem Team, einer Anfrage oder dem ersten Probentermin. Gemeinsame Aufgaben der Tour gehören zur Produktion.')}</p>
      {canManage && <div className="pm-actions">
        <button onClick={() => go('people')}>{t('Set up crew', 'Team einrichten')}</button>
        <button className="quiet" onClick={() => go('tour')}>{t('Plan a booking', 'Gastspiel planen')}</button>
        <button className="quiet" onClick={() => go('tasks')}>{t('Plan work', 'Aufgaben planen')}</button>
      </div>}
    </section>}
    <div className="pm-grid">
      <div className="pm-list">
        <section className="pm-panel">
          <h3>{t('Next milestone', 'Nächster Meilenstein')}</h3>
          {next ? <>
            <button className="pm-row" onClick={() => go('tasks', next.id)}><strong>{next.title}</strong><time>{dateLabel(next.date, locale)}</time></button>
            {openRequirements(next, records).tasks.map(job => <button key={job.id} className="pm-row" onClick={() => go('tasks', job.id)}>
              <span>{job.title}<small>{name(job.ownerId)} · {workLabels(t).state[job.state]}</small></span></button>)}
          </> : <button className="quiet" onClick={() => go('tasks')}>{t('View milestones', 'Meilensteine ansehen')}</button>}
        </section>
        <section className="pm-panel">
          <h3>{t('Needs attention', 'Handlungsbedarf')}</h3>
          {!pending.length && <p className="pm-muted">{t('No outstanding issues.', 'Keine offenen Punkte.')}</p>}
          {departments.map(d => {
            const issues = pending.filter(task => task.department === d);
            return issues.length > 0 && <div key={d}>
              <span className="pm-chip">{department[d]} · {issues.length}</span>
              <div className="pm-list">{issues.map(job => <button key={job.id} className="pm-row" onClick={() => go('tasks', job.id)}>
                <span>{job.title}<small>{name(job.ownerId)} · {job.waitingReason || workLabels(t).state[job.state]}</small></span>
                <time className={isOverdue(job, today) ? 'pm-warning' : undefined}>
                  {job.due ? dateLabel(job.due, locale) : t('No deadline', 'Ohne Frist')}</time>
              </button>)}</div>
            </div>;
          })}
        </section>
      </div>
      <div className="pm-list">
        <section className="pm-panel">
          <h3>{t('Crew coverage', 'Besetzung')}</h3>
          {!staffingNeeds.length && <p className="pm-muted">{t('No upcoming gaps.', 'Keine bevorstehenden Engpässe.')}</p>}
          {staffingNeeds.map(({s, vacancies, missingSkills, conflicts}) => <button key={s.id} className="pm-row" onClick={() => go('sessions', s.id)}>
            <span>{s.title}<small>{spanLabel(s, locale)} · {missingSkills.join(', ')}</small></span>
            <span className="pm-warning">{t(`${vacancies} open · ${conflicts.length} conflicts`, `${vacancies} frei · ${conflicts.length} Konflikte`)}</span>
          </button>)}
          <a href="#/next/schedule">{t('Open team schedule', 'Teamkalender öffnen')}</a>
        </section>
        <section className="pm-panel">
          <h3>{t('Venue coordination', 'Spielstätten abstimmen')}</h3>
          {bookings.map(b => <button key={b.id} className="pm-row" onClick={() => go('tour', b.id)}>
            <span>{b.title}<small>{b.venueName} · {b.technical === 'confirmed' ? t('Technical plan confirmed', 'Technik bestätigt') : t('Review technical plan', 'Technik prüfen')}</small></span>
            <span>{b.optionUntil && b.status === 'option' ? dateLabel(b.optionUntil,locale) : t('Open', 'Öffnen')}</span>
          </button>)}
          {!bookings.length && <p className="pm-muted">{t('No current engagements.', 'Keine laufenden Gastspiele.')}</p>}
        </section>
        <section className="pm-panel">
          <h3>{t('Weekly meeting', 'Wochenbesprechung')}</h3>
          {canManage && <form className="pm-list" onSubmit={recordDecision}>
            <label>{t('Team decision', 'Teambeschluss')}<input name="decision" required maxLength={200} /></label>
            <label>{t('Meeting date', 'Sitzungsdatum')}<input name="date" type="date" required defaultValue={today} /></label>
            <label>{t('Follow-up task (optional)', 'Folgeaufgabe (optional)')}<input name="action" maxLength={200} /></label>
            <div className="pm-fields">
              <label>{t('Owner', 'Zuständig')}<select name="owner"><option value="">{name()}</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              <label>{t('Due', 'Fällig')}<input name="due" type="date" /></label>
            </div>
            <button disabled={busy}>{t('Record decision', 'Beschluss festhalten')}</button>
          </form>}
          {decisions.sort((a,b) => (b.due ?? '').localeCompare(a.due ?? '')).map(d => <button className="pm-row" key={d.id} onClick={() => go('tasks', d.id)}>
            {d.title}<time>{d.due}</time></button>)}
        </section>
      </div>
    </div>
  </>;
}
