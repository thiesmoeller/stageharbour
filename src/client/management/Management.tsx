import { ScrollableNavStrip } from '../workbench/ScrollableNavStrip.js';
import { useEffect, useRef, useState } from 'react';
import { type Me } from '../../shared/contracts.js';
import { sceneListSchema } from '../../shared/layout.js';
import { venueListSchema } from '../../shared/venueLibrary.js';
import { managementChangeSchema, managementViewSchema, type ManagementRecord, type Row } from '../../shared/management.js';
import { schedulePayloadSchema } from '../../shared/schedule.js';
import { ApiError, request } from '../api.js';
import { askConfirm } from '../ConfirmDialog.js';
import { useLocale } from '../i18n.js';
import { listParts, listStockCounts, listStockItems } from '../partsApi.js';
import { workspaceHash, managementTabs, type ManagementTab } from '../workspaceRoutes.js';
import { ManagementContext, type ManagementContextValue } from './context.js';
import { Overview } from './Overview.js';
import { MyWork, Tasks, Sessions } from './Work.js';
import { Procurement, Tour } from './Tour.js';
import { People } from './People.js';
import { Templates } from './Templates.js';
import { Transfer } from './Transfer.js';
import './management.css';

const pages = { overview: Overview, tasks: Tasks, sessions: Sessions, tour: Tour, procurement: Procurement,
  people: People, templates: Templates, mine: MyWork, transfer: Transfer };
type Props = { me: Me; productionId?: string; tab: ManagementTab; focusId?: string };

async function load(workspaceId: string) {
  const base = '/api/workspaces/' + workspaceId;
  const [management, calendar, list, venueData, parts, items, counts] = await Promise.all([
    request(base + '/management'), request(base + '/schedule'), request(base + '/scenes'), request(base + '/venues'),
    listParts(workspaceId), listStockItems(workspaceId), listStockCounts(workspaceId),
  ]);
  const scenes = sceneListSchema.parse(list);
  const schedule = schedulePayloadSchema.parse(calendar);
  const names = new Map(scenes.map(s => [s.productionId, s.productionName]));
  return {
    ...managementViewSchema.parse(management), schedule,
    holidays: (schedule.holidayCalendars ?? []).flatMap(c => c.holidays),
    scenes: scenes.map(({id, name, revision, productionId}) => ({ id, name, revision, productionId })),
    productions: Array.from(names, ([id, name]) => ({ id, name })),
    venues: venueListSchema.parse(venueData).map(({id, name}) => ({id, name})),
    parts: parts.map(p => ({id: p.id, name: p.name, revision: p.latestRevision})),
    stock: items.map(i => ({id: i.id, name: i.label + ' · ' + i.partName, partId: i.partId})),
    counts: counts.map(c => ({id: c.id, name: [c.name, c.variantLabel, c.quantity].filter(x => x != null).join(' · ')})),
  };
}

function destination(productionId: string, tab: ManagementTab, focusId?: string) {
  return workspaceHash({ section: 'plans', workbench: true, productionId, page: 'management',
    tab: tab === 'overview' ? undefined : tab, focusId });
}

export default function Management({ me, tab, productionId, focusId }: Props) {
  const { t } = useLocale();
  const workspaceId = me.workspace.id;
  const [data, setData] = useState<Awaited<ReturnType<typeof load>>>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  useEffect(() => {
    let current = true;
    setError(''); setData(undefined); setNotice('');
    void load(workspaceId).then(next => { if (current) setData(next); })
      .catch(() => { if (current) setError(t('Could not load production data.', 'Produktionsdaten konnten nicht geladen werden.')); });
    return () => { current = false; };
  }, [workspaceId, me.user.id, attempt, t]);

  const labels = {
    overview: t('Overview', 'Überblick'), tasks: t('Tasks', 'Aufgaben'), sessions: t('Work sessions', 'Arbeitstermine'),
    tour: t('Bookings & shows', 'Gastspiele & Vorstellungen'), procurement: t('Procurement', 'Beschaffung'),
    people: t('People & access', 'Team & Zugriff'), templates: t('Task templates', 'Aufgabenvorlagen'),
    mine: t('My tasks', 'Meine Aufgaben'), transfer: t('Transfer', 'Übernahme'),
  };
  const problem = error && <div role="alert" className="pm-warning pm-toolbar">{error}
    <button className="quiet" type="button" disabled={busy} onClick={() => setAttempt(n => n + 1)}>
      {t('Reload saved version', 'Gespeicherten Stand laden')}</button></div>;
  if (!data) return problem || <p role="status">{t('Loading the plan…', 'Plan wird geladen …')}</p>;
  const selected = productionId ?? data.productions[0]?.id ?? '';
  async function save(put: ManagementRecord[], remove: ManagementRecord[] = []) {
    if (locked.current) return false;
    locked.current = true;
    setError(''); setNotice('');
    try {
      if (remove.length && !await askConfirm({ title: t('Remove from plan?', 'Aus dem Plan entfernen?'),
        message: t('This change affects the shared workspace.', 'Diese Änderung gilt für den gesamten Arbeitsbereich.'),
        confirmLabel: t('Remove', 'Entfernen'), danger: true })) return false;
      setBusy(true);
      const change = managementChangeSchema.safeParse({put, remove: remove.map(({id, revision}) => ({id, revision}))});
      if (!change.success) {
        const bad = change.error.issues[0]!;
        setError(t('Check the input', 'Eingabe prüfen') + ' · ' + bad.path.slice(2).join(' / ') + ' · ' + bad.message);
        return false;
      }
      const result = managementViewSchema.parse(await request('/api/workspaces/' + workspaceId + '/management', change.data, 'PUT'));
      setData(d => d && ({ ...d, ...result, personId: result.personId }));
      setNotice(t('Changes saved', 'Änderungen gespeichert'));
      if (put.some(r => r.kind === 'supply' && r.countId)) {
        try {
          const counts = await listStockCounts(workspaceId);
          setData(d => d && ({...d, counts: counts.map(c => ({id: c.id, name: [c.name, c.variantLabel, c.quantity].filter(x => x != null).join(' · ')}))}));
        } catch { setError(t('Saved. Reload to update inventory totals.', 'Gespeichert. Für aktuelle Mengen bitte neu laden.')); }
      }
      return true;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('Could not save. Reload to check the latest data.', 'Speichern fehlgeschlagen. Aktuellen Stand neu laden.'));
      return false;
    } finally { locked.current = false; setBusy(false); }
  }
  const value: ManagementContextValue = {
    ...data, admin: me.workspace.role === 'administrator', workspaceId, productionId: selected, busy, focusId,
    today: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date()),
    rows: <K extends ManagementRecord['kind'],>(kind: K) => data.records.filter((row): row is Row<K> => row.kind === kind),
    save, go: (next, id, scope = selected) => { if (scope) window.location.hash = destination(scope, next, id); },
  };
  const managementNavItems = managementTabs
    .filter(k => data.canManage || !['templates','transfer'].includes(k))
    .map(k => ({
      key: k,
      href: destination(selected, k),
      label: labels[k],
      current: k === tab,
    }));
  const Page = pages[tab];
  return <ManagementContext.Provider value={value}>
    <div className="pm">
      <div className="pm-bar">
        {productionId ? (
          <ScrollableNavStrip
            items={managementNavItems}
            navClassName="pm-nav"
            ariaLabel={t('Production management', 'Produktionsleitung')}
            moreLabel={t('All management sections', 'Alle Leitungsbereiche')}
          />
        ) : <h2>{labels.mine}</h2>}
        <div className="pm-sync">
          <span role="status">{busy ? t('Saving…', 'Wird gespeichert …') : notice}</span>
          <button type="button" className="quiet pm-refresh" disabled={busy} onClick={() => setAttempt(n => n + 1)}>{t('Refresh', 'Aktualisieren')}</button>
        </div>
      </div>
      {problem}
      {data.canManage || !['templates','transfer'].includes(tab) ? <Page key={[selected, tab, focusId].join("/")} /> : <p>{t('Read only', 'Nur Ansicht')}</p>}
    </div>
  </ManagementContext.Provider>;
}
