import { useState } from 'react';
import { departments, newRow, type Row } from '../../shared/management.js';
import { planTemplate } from '../../shared/managementTemplates.js';
import { addDaysIso, findHolidayOverlaps } from '../../shared/schedule.js';
import { overlaps } from '../../shared/work.js';
import { useLocale } from '../i18n.js';
import { useManagement } from './context.js';
import { Checks, workLabels } from './WorkCommon.js';

type Template = Row<'template'>;
type Item = Template['items'][number];
function newItem(): Item {
  return { id: crypto.randomUUID(), title: '', department: 'construction', role: '', offsetDays: 0, requires: [] };
}

export function Templates() {
  const { t } = useLocale();
  const { rows, focusId, productionId, save, busy } = useManagement();
  const [editing, setEditing] = useState<Template>();
  const templates = rows('template');
  const focus = rows('booking').some(b => b.id === focusId) ? 'booking'
    : rows('performance').some(p => p.id === focusId) ? 'performance' : 'production';
  const anchored = rows('task').filter(r => r.productionId === productionId && focusId && r.anchorId === focusId);
  const [selected, setSelected] = useState(() => templates.find(tpl =>
    tpl.items.some(i => anchored.some(job => job.templateItemId === i.id)))?.id ?? templates.find(tpl => tpl.scope === focus)?.id);
  const current = templates.find(r => r.id === selected);
  const scopes = { production: t('Production', 'Produktion'), booking: t('Booking', 'Gastspiel'), performance: t('Performance', 'Vorstellung') };
  if (editing) {
    const form = editing;
    function update(id: string, patch: Partial<Item>) {
      setEditing({ ...form, items: form.items.map(i => i.id === id ? { ...i, ...patch } : i) });
    }
    return <form className="pm-panel" onSubmit={async e => {
      e.preventDefault();
      if (await save([form])) { setSelected(form.id); setEditing(undefined); }
    }}>
      <h3>{t('Task template', 'Aufgabenvorlage')}</h3>
      <div className="pm-fields">
        <label>{t('Template name', 'Vorlagenname')}<input required maxLength={200} value={form.title} onChange={e => setEditing({...form, title: e.target.value})} /></label>
        <label>{t('Scope', 'Zuordnung')}<select value={form.scope} disabled={form.revision > 0}
          onChange={e => setEditing({...form, scope: e.target.value as Template['scope']})}>
          {(['production','booking','performance'] as const).map(s => <option key={s} value={s}>{scopes[s]}</option>)}
        </select></label>
        <label>{t('Reference milestone', 'Bezugsmeilenstein')}<input required maxLength={200} value={form.anchor}
          onChange={e => setEditing({...form, anchor: e.target.value})} /></label>
      </div>
      {form.items.map((item, index) => <fieldset className="pm-list" key={item.id}>
        <legend>{t('Task', 'Aufgabe')} {index + 1}</legend>
        <div className="pm-fields">
          <label>{t('Title', 'Titel')}<input value={item.title} required maxLength={200} onChange={e => update(item.id,{title:e.target.value})} /></label>
          <label>{t('Department', 'Bereich')}<select value={item.department} onChange={e => update(item.id,{department:e.target.value as Item['department']})}>
            {departments.map(d => <option key={d} value={d}>{workLabels(t).department[d]}</option>)}
          </select></label>
          <label>{t('Suggested role', 'Vorgeschlagene Rolle')}<input value={item.role} maxLength={200} onChange={e => update(item.id,{role:e.target.value})} /></label>
          <label>{t('Days before (−) or after (+)', 'Tage vorher (−) oder nachher (+)')}<input type="number" min={-3650} max={3650}
            defaultValue={item.offsetDays} required onChange={e => update(item.id,{offsetDays:Number(e.target.value)})} /></label>
        </div>
        {form.items.length > 1 && <>
          <Checks label={t('Requires', 'Voraussetzungen')} choices={form.items.filter(i => i !== item).map(i => ({id:i.id, name:i.title || '…'}))}
            selected={item.requires} change={requires => update(item.id,{requires})} />
          <button type="button" className="quiet" onClick={() => setEditing({...form, items: form.items.filter(i => i !== item)
            .map(i => ({...i, requires: i.requires.filter(id => id !== item.id)}))})}>{t('Remove item', 'Eintrag entfernen')}</button>
        </>}
      </fieldset>)}
      <div className="pm-actions">
        <button type="button" className="quiet" disabled={form.items.length >= 100} onClick={() => setEditing({...form, items:[...form.items,newItem()]})}>
          {t('Add item', 'Eintrag hinzufügen')}</button>
        <button disabled={busy}>{t('Save template', 'Vorlage speichern')}</button>
        <button className="quiet" type="button" onClick={() => setEditing(undefined)}>{t('Cancel', 'Abbrechen')}</button>
      </div>
    </form>;
  }

  return <>
    <section className="pm-panel">
      <div className="pm-toolbar"><h3>{t('Workspace templates', 'Vorlagen im Arbeitsbereich')}</h3>
        <button onClick={() => setEditing({...newRow(),kind:'template',scope:focus,title:'',anchor:'',items:[newItem()]})}>{t('New template', 'Neue Vorlage')}</button>
      </div>
      {templates.map(tpl => <div key={tpl.id} className="pm-toolbar">
        <button className="quiet" aria-pressed={tpl.id === selected} onClick={() => setSelected(tpl.id)}>{tpl.title} · {scopes[tpl.scope]}</button>
        <button className="quiet" onClick={() => setEditing(tpl)}>{t('Edit', 'Bearbeiten')}</button>
        <button className="quiet" disabled={busy} onClick={() => void save([], [tpl])}>{t('Remove', 'Entfernen')}</button>
      </div>)}
      {!templates.length && <p className="pm-muted">{t('Plan backwards from a milestone. For example, schedule a trial build 14 days before the first rehearsal.',
        'Planen Sie vom Meilenstein rückwärts, etwa den Probeaufbau 14 Tage vor der ersten Probe.')}</p>}
    </section>
    {current && <Preview key={current.id + current.revision} template={current} />}
  </>;
}

function Preview({ template }: { template: Template }) {
  const { t } = useLocale();
  const { rows, focusId, productionId, save, schedule, holidays, busy, go } = useManagement();
  const tasks = rows('task').filter(r => r.productionId === productionId);
  const anchors = rows('milestone').filter(m => m.productionId === productionId);
  const stops = rows('booking').filter(b => b.productionId === productionId && b.status !== 'cancelled' && b.status !== 'declined');
  const targets = template.scope === 'production' ? [] : template.scope === 'booking' ? stops :
    rows('performance').filter(p => stops.some(b => b.id === p.bookingId)).map(p => ({id:p.id, title:p.title + ' · ' + p.start}));
  const linked = tasks.find(task => task.anchorId === focusId && template.items.some(i => i.id === task.templateItemId));
  const [anchorId, setAnchorId] = useState(() => anchors.find(m => m.id === focusId)?.id ?? anchors.find(m => m.title === template.anchor)?.id ?? '');
  const [targetId, setTargetId] = useState(() => targets.find(r => r.id === focusId)?.id ?? linked?.bookingId ?? linked?.performanceId ?? '');
  const [approved, setApproved] = useState(false);
  const anchor = anchors.find(m => m.id === anchorId);
  const target = template.scope === 'production' ? productionId : targets.find(r => r.id === targetId)?.id;
  const preview = anchor && target ? planTemplate(template, anchor, target, tasks) : [];
  const changes = preview.filter(p => p.action !== 'keep').map(p => p.task);
  const actions = { keep:t('Keep', 'Beibehalten'), create:t('Create', 'Anlegen'), move:t('Move', 'Verschieben') };
  return <section className="pm-panel">
    <h3>{t('Preview', 'Vorschau')} · {template.title}</h3>
    <div className="pm-fields">
      <label>{t('Milestone', 'Meilenstein')} · {template.anchor}<select value={anchorId} onChange={e => { setApproved(false); setAnchorId(e.target.value); }}>
        <option value="">{t('Choose milestone', 'Meilenstein wählen')}</option>
        {anchors.map(m => <option key={m.id} value={m.id}>{m.title} · {m.date}</option>)}
      </select></label>
      {template.scope !== 'production' && <label>{t('Apply to', 'Anwenden auf')}<select value={targetId} onChange={e => { setTargetId(e.target.value); setApproved(false); }}>
        <option value="">{t('Choose scope', 'Zuordnung wählen')}</option>
        {targets.map(r => <option key={r.id} value={r.id}>{r.title}</option>)}
      </select></label>}
    </div>
    {!anchors.length && <button className="quiet" onClick={() => go('tasks')}>{t('Create a milestone in Tasks', 'Meilenstein unter Aufgaben anlegen')}</button>}
    {preview.map(({task, action, previous, role}) => {
      const owner = rows('person').find(p => p.id === task.ownerId);
      const span = task.due && {start: task.due, end: addDaysIso(task.due,1), allDay:true};
      const absent = span && owner?.scheduleMemberId && schedule.events.some(e => e.eventType === 'nicht_da' && e.personId === owner.scheduleMemberId && overlaps(span,e));
      const warnings = span ? findHolidayOverlaps(holidays,span).map(h => h.name) : [];
      if (absent) warnings.push(t('Owner unavailable', 'Zuständige Person fehlt'));
      if (task.fixed) warnings.push(t('Fixed date', 'Fester Termin'));
      if (task.due && task.start && task.start > task.due) warnings.push(t('Starts after deadline', 'Start nach Frist'));
      return <div className="pm-row" key={task.templateItemId}>
        <span><strong>{task.title}</strong><small>{owner?.name || role || t('Unassigned','Nicht zugewiesen')}</small>
          {warnings.length > 0 && <span className="pm-warning">{warnings.join(' · ')}</span>}</span>
        <span>{actions[action]} · {action === 'move' && previous + ' → '}{task.due}</span>
      </div>;
    })}
    {changes.length > 0 && <>
      <label><input type="checkbox" checked={approved} onChange={e => setApproved(e.target.checked)} />
        {t('I reviewed these changes. Fixed and completed work will stay in place.', 'Änderungen geprüft. Fixierte und erledigte Aufgaben bleiben unverändert.')}</label>
      <button disabled={busy || !approved} onClick={async () => { if (await save(changes)) setApproved(false); }}>
        {t(`Apply ${changes.length} changes`, `${changes.length} Änderungen übernehmen`)}</button>
    </>}
  </section>;
}
