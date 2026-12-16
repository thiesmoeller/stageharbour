import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { exportListSchema, type ExportRevision } from '../../shared/export.js';
import { type Row } from '../../shared/management.js';
import { addDaysIso } from '../../shared/schedule.js';
import { request } from '../api.js';
import { useLocale, type Translate } from '../i18n.js';
import { localCapabilities } from '../local/mode.js';
import { workspaceHash } from '../workspaceRoutes.js';
import { useManagement, type Choice, type ManagementContextValue } from './context.js';

export function workLabels(t: Translate) {
  return {
    state: {
      open: t('Open', 'Offen'), active: t('In progress', 'In Arbeit'), waiting: t('Waiting', 'Wartet'),
      done: t('Done', 'Erledigt'), cancelled: t('Cancelled', 'Abgesagt'),
    },
    department: {
      artistic: t('Artistic preparation', 'Künstlerische Vorbereitung'), rehearsal: t('Rehearsal planning', 'Probenplanung'),
      costumes: t('Costumes', 'Kostüme'), props: t('Props', 'Requisite'), construction: t('Construction', 'Bau'),
      publicity: t('Publicity', 'Öffentlichkeitsarbeit'), ticketing: t('Ticketing', 'Kartenverkauf'),
      transport: t('Transport', 'Transport'), administration: t('Administration', 'Verwaltung'), technical: t('Technical', 'Technik'),
    },
    type: {
      workshop: t('Build day', 'Bautag'), trial: t('Trial assembly', 'Probeaufbau'), rehearsal: t('Rehearsal', 'Probe'),
      travel: t('Travel', 'Fahrt'), loadIn: t('Load-in', 'Aufbau vor Ort'), performance: t('Performance call', 'Vorstellungsdienst'),
      strike: t('Strike', 'Abbau'), meeting: t('Meeting', 'Besprechung'), other: t('Other', 'Sonstiges'),
    },
    reply: {
      invited: t('Invited', 'Eingeladen'), confirmed: t('Confirmed', 'Zugesagt'), declined: t('Declined', 'Abgesagt'),
    },
    sourcing: {
      reuse: t('Reuse', 'Wiederverwenden'), adapt: t('Adapt', 'Anpassen'), borrow: t('Borrow', 'Ausleihen'),
      buy: t('Buy', 'Kaufen'), build: t('Build', 'Bauen'),
    },
    supply: {
      requested: t('Requested', 'Angefragt'), ordered: t('Ordered', 'Bestellt'), received: t('Received', 'Erhalten'),
      returned: t('Returned', 'Zurückgegeben'), cancelled: t('Cancelled', 'Storniert'),
    },
  };
}

export function dateLabel(iso: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso.slice(0, 10)));
}

export function spanLabel(span: Pick<Row<'session'>, 'allDay'|'start'|'end'>, locale: string) {
  const end = span.allDay ? addDaysIso(span.end, -1) : span.end;
  const secondDate = end.slice(0, 10) === span.start.slice(0, 10) ? '' : dateLabel(end, locale);
  const first = dateLabel(span.start, locale);
  if (span.allDay) return secondDate ? `${first} – ${secondDate}` : first;
  return `${first} · ${span.start.slice(11, 16)} – ${secondDate} ${end.slice(11, 16)}`;
}

type Scope = Pick<Row<'task'>, 'productionId'|'bookingId'|'performanceId'>;

export function scopeChoices({ rows, productions }: ManagementContextValue, productionId: string, t: Translate): Choice[] {
  const bookings = rows('booking').filter(b => b.productionId === productionId);
  return [
    { id: productionId, name: productions.find(p => p.id === productionId)?.name ?? t('Production', 'Produktion') },
    ...bookings.flatMap(b => [
      { id: b.id, name: `${t('Booking', 'Gastspiel')} · ${b.title}` },
      ...rows('performance').filter(p => p.bookingId === b.id).map(p => ({
        id: p.id, name: `${t('Performance', 'Vorstellung')} · ${b.title} · ${p.title} · ${p.start.slice(0, 16).replace('T', ' ')}`,
      })),
    ]),
  ];
}

export function scopeId(scope: Scope) {
  return scope.performanceId ?? scope.bookingId ?? scope.productionId;
}

export function scopeFor(context: ManagementContextValue, id: string) {
  return {
    bookingId: context.rows('booking').find(b => b.id === id)?.id,
    performanceId: context.rows('performance').find(p => p.id === id)?.id,
  };
}

export function ScopeSelect({ scope, change }: { scope: Scope; change: (scope: ReturnType<typeof scopeFor>) => void }) {
  const context = useManagement();
  const { t } = useLocale();
  return <label>{t('Scope', 'Zuordnung')}
    <select value={scopeId(scope)} onChange={e => change(scopeFor(context, e.target.value))}>
      {scopeChoices(context, scope.productionId, t).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
  </label>;
}

export function Checks({ label, selected, choices, change }: {
  label: string; selected: string[]; choices: Choice[]; change: (ids: string[]) => void;
}) {
  const { t } = useLocale();
  return <fieldset><legend>{label}</legend>
    {choices.length ? <div className="work-checks">{choices.map(c => <label key={c.id}>
      <input type="checkbox" checked={selected.includes(c.id)} onChange={e =>
        change(e.target.checked ? [...selected, c.id] : selected.filter(id => id !== c.id))} />
      {c.name}
    </label>)}</div> : <small className="pm-muted">{t('None available', 'Keine vorhanden')}</small>}
  </fieldset>;
}

const Drawings = createContext<Map<string, ExportRevision[] | null>>(new Map());

/** One request per linked stage layout, shared by every job on the page. */
export function IssuedDrawings({ tasks, children }: { tasks: Row<'task'>[]; children: ReactNode }) {
  const { workspaceId } = useManagement();
  const [results, setResults] = useState(new Map<string, ExportRevision[] | null>());
  const ids = [...new Set(tasks.map(job => job.sceneId).filter(Boolean))].sort().join(',');
  useEffect(() => {
    if (!localCapabilities.issuedDocuments || !ids) return;
    let active = true;
    const pending = ids.split(',').filter(id => !results.has(id));
    for (const id of pending) {
      void request(`/api/workspaces/${workspaceId}/scenes/${id}/exports`)
        .then(data => exportListSchema.parse(data).filter(r => r.status === 'ready'))
        .catch(() => null)
        .then(items => { if (active) setResults(current => new Map(current).set(id, items)); });
    }
    return () => { active = false; };
  }, [workspaceId, ids]);
  return <Drawings value={results}>{children}</Drawings>;
}

export function TaskLinksEditor({ task, change }: {task: Row<'task'>; change: (changes: Partial<Row<'task'>>) => void}) {
  const { scenes, parts, stock } = useManagement();
  const { t, locale } = useLocale();
  const scene = scenes.find(s => s.id === task.sceneId);
  const revisions = useContext(Drawings).get(task.sceneId ?? '');
  return <details open={!!(task.sceneId || task.partId || task.stockId || task.documents.length || task.sourcing)}>
    <summary>{t('Drawings, stock & photos', 'Zeichnungen, Bestand und Fotos')}</summary>
    <div className="pm-fields">
      <label>{t('How to obtain the item', 'Beschaffungsart')}
        <select value={task.sourcing ?? ''} onChange={e => change({ sourcing: (e.target.value || undefined) as Row<'task'>['sourcing'] })}>
          <option value="">—</option>
          {Object.entries(workLabels(t).sourcing).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      <label>{t('Stage layout', 'Bühnenbild')}
        <select value={task.sceneId ?? ''} onChange={e => {
          const selected = scenes.find(s => s.id === e.target.value);
          change({ sceneId: selected?.id, drawingRevision: selected?.revision, exportId: undefined });
        }}>
          <option value="">—</option>
          {scenes.filter(s => s.productionId === task.productionId).map(s =>
            <option key={s.id} value={s.id}>{s.name} · v{s.revision}</option>)}
        </select>
      </label>
      {scene && localCapabilities.issuedDocuments && <label>{t('Issued drawing', 'Herausgegebene Zeichnung')}
        <select value={task.exportId ?? ''} onChange={e => change({ exportId: e.target.value || undefined })}>
          <option value="">—</option>
          {revisions?.map(r => <option key={r.id} value={r.id}>{r.name} · {dateLabel(r.createdAt, locale)}</option>)}
        </select>
      </label>}
      <label>{t('Part', 'Bauteil')}
        <select value={task.partId ?? ''} onChange={e => change({ partId: e.target.value || undefined, stockId: undefined })}>
          <option value="">—</option>
          {parts.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label>{t('Stock item', 'Bestandsstück')}
        <select value={task.stockId ?? ''} onChange={e => change({ stockId: e.target.value || undefined })}>
          <option value="">—</option>
          {stock.filter(s => !task.partId || s.partId === task.partId).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
    </div>
    {scene && scene.revision !== task.drawingRevision && <button className="quiet" type="button"
      onClick={() => change({ drawingRevision: scene.revision })}>
      {t(`Use stage layout v${scene.revision}`, `Bühnenbild v${scene.revision} verwenden`)}
    </button>}
    <label>{t('Documents and photos (one HTTPS link per line)', 'Dokumente und Fotos (ein HTTPS-Link je Zeile)')}
      <textarea rows={2} value={task.documents.join('\n')} onChange={e => change({ documents: e.target.value.split('\n') })} />
    </label>
    <TaskLinks task={task} />
  </details>;
}

export function TaskLinks({ task }: { task: Row<'task'> }) {
  const { workspaceId, parts, stock, scenes } = useManagement();
  const { t } = useLocale();
  const scene = scenes.find(s => s.id === task.sceneId);
  const revisions = useContext(Drawings).get(task.sceneId ?? '');
  const issued = revisions?.find(r => r.id === task.exportId);
  const updated = issued && revisions?.some(r => r.createdAt > issued.createdAt);
  const changed = scene && task.drawingRevision != null && scene.revision > task.drawingRevision;
  if (!task.sceneId && !task.partId && !task.stockId && !task.documents.length && !task.sourcing) return null;
  return <div className="pm-toolbar work-links">
    {task.sourcing && <span className="pm-chip">{workLabels(t).sourcing[task.sourcing]}</span>}
    {scene && <a href={workspaceHash({ section: 'plans', workbench: true, productionId: task.productionId, page: 'crew', crewSceneId: scene.id })}>
      {scene.name} {task.drawingRevision != null && `· v${task.drawingRevision}`}
    </a>}
    {task.exportId && scene && localCapabilities.issuedDocuments &&
      <a href={`/api/workspaces/${workspaceId}/scenes/${scene.id}/exports/${task.exportId}/file`}>
        {issued?.name ?? t('Issued drawing', 'Herausgegebene Zeichnung')} · PDF
      </a>}
    {task.partId && <a href={workspaceHash({ section: 'designer', partId: task.partId, fromStock: true })}>
      {parts.find(p => p.id === task.partId)?.name ?? t('Part', 'Bauteil')}
    </a>}
    {task.stockId && <a href={workspaceHash({ section: 'bestand' })}>
      {stock.find(s => s.id === task.stockId)?.name ?? t('Stock item', 'Bestandsstück')}
    </a>}
    {task.documents.map((url, i) => /^https:\/\//i.test(url) && URL.canParse(url) &&
      <a key={i} href={url} target="_blank" rel="noopener noreferrer">{new URL(url).hostname} · {i + 1}</a>)}
    {(changed || updated) && <span className="work-alert">{t('Newer drawing available · review', 'Neuere Zeichnung vorhanden · prüfen')}</span>}
    {task.exportId && (revisions === null || (revisions && !issued)) &&
      <span className="work-alert">{t('Cannot verify issued drawing', 'Zeichnung nicht prüfbar')}</span>}
  </div>;
}
