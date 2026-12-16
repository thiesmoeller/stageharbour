import { useLocale } from '../i18n.js';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { layoutSupportOptions, resolveLayoutObjectDetails, type ResolvedLayoutObject } from '../../shared/layoutObjects.js';
import type { LayoutObject, Scene } from '../../shared/layout.js';
import type { ObjectListRow } from '../../shared/partLists.js';
import type { SurfaceFinish } from '../../shared/surfaces.js';
import { localCapabilities } from '../local/mode.js';
import { ToolIcon } from '../editor/ToolIcon.js';
import { usePlanGestures, type PlanView } from '../editor/usePlanGestures.js';
import { navigatePlan } from '../editor/planNavigation.js';
import { useViewportWheel } from '../editor/viewportWheel.js';
import { PlanObjects, PlanVenue } from '../editor/PlanDrawingLayers.js';
import { fullPlanPreview } from '../editor/PlanPreview.js';
import { StageView } from '../editor/StageView.js';
import { useLayoutParts } from '../editor/useLayoutParts.js';
import { useWorkspaceAssets } from '../editor/RequisitenPanel.js';
import { SurfaceRegistryProvider, useSurfaceRegistry } from '../editor/SurfaceRegistryContext.js';
import { finishLabel } from '../editor/WallTypePreview.js';
import { workspaceHash, writeWorkspaceLocation } from '../workspaceRoutes.js';
import { loadSceneReview, type ProductionScene, type SceneReviewData } from './sceneReview.js';
import { LocalConstructionPdf } from './LocalConstructionPdf.js';
import { projectSceneIssues } from './sceneIssues.js';
import { SceneIssueList } from './SceneIssueList.js';

const fittedPlan = { zoom: 1, pan: { x: 0, y: 0 } };

type CrewTask = 'plan' | 'objects' | 'issues' | 'documents';

export function CrewWorkspace({ workspaceId, productionId, scenes, sceneId, canEdit }: {
  workspaceId: string; productionId: string; scenes: readonly ProductionScene[]; sceneId?: string; canEdit: boolean;
}) {
  const { t } = useLocale();
  const adaptationId = useId();
  const selected = sceneId ? scenes.find(scene => scene.id === sceneId) : scenes[0];
  return <section className="crew-workspace" aria-label={t('Crew view', 'Crew-Ansicht')}>
    <div className="crew-adaptation">
      <label htmlFor={adaptationId}>{t('Stage layout and venue', 'Bühnenbild und Spielstätte')}</label>
      <select id={adaptationId} value={selected?.id ?? ''} onChange={event => writeWorkspaceLocation({
        section: 'plans', workbench: true, productionId, page: 'crew', crewSceneId: event.target.value,
      })}>
        {!selected && <option value="" disabled>{t('Choose stage layout', 'Bühnenbild wählen')}</option>}
        {scenes.map(scene => <option key={scene.id} value={scene.id}>{scene.name} · {scene.venueName}</option>)}
      </select>
    </div>
    {selected
      ? <CrewScene key={`${workspaceId}:${selected.id}`} workspaceId={workspaceId} summary={selected} canEdit={canEdit} />
      : <p role="alert">{t('This stage layout is unavailable in this production.', 'Dieses Bühnenbild ist in der Produktion nicht verfügbar.')}</p>}
  </section>;
}

function CrewScene({ workspaceId, summary, canEdit }: {
  workspaceId: string; summary: ProductionScene; canEdit: boolean;
}) {
  const { t } = useLocale();
  const [data, setData] = useState<SceneReviewData>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setError(false);
    void loadSceneReview(workspaceId, summary).then(result => { if (current) setData(result); })
      .catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [workspaceId, summary.id, summary.productionId, attempt]);

  if (error) return <p role="alert">{t('Could not load the stage layout.', 'Bühnenbild konnte nicht geladen werden.')}{' '}
    <button type="button" onClick={() => setAttempt(value => value + 1)}>{t('Try again', 'Erneut versuchen')}</button>
  </p>;
  if (!data) return <p role="status">{t('Loading stage layout …', 'Bühnenbild wird geladen …')}</p>;
  return <SurfaceRegistryProvider workspaceId={workspaceId} productionId={data.scene.productionId}>
    <CrewReview workspaceId={workspaceId} data={data} canEdit={canEdit} />
  </SurfaceRegistryProvider>;
}

function CrewReview({ workspaceId, data, canEdit }: {
  workspaceId: string; data: SceneReviewData; canEdit: boolean;
}) {
  const { t, language } = useLocale();
  const tasks: Record<CrewTask, string> = {
    plan: t('Plan', 'Plan'), objects: t('Inventory', 'Bestand'),
    issues: t('Review', 'Prüfung'), documents: t('Documents', 'Dokumente'),
  };
  const { scene, lists } = data;
  const [task, setTask] = useState<CrewTask>('plan');
  const [view, setView] = useState<'plan' | 'stage'>('plan');
  const [stageVisited, setStageVisited] = useState(false);
  const [plan, setPlan] = useState(fittedPlan);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const taskId = useId();
  const parts = useLayoutParts(workspaceId, scene.layout);
  const resolution = useMemo(() => resolveLayoutObjectDetails(scene.layout, parts.index, layoutSupportOptions(scene.venue)),
    [scene, parts.index]);
  const issues = useMemo(() => projectSceneIssues(scene.venue, resolution, lists?.stock.warnings, parts.error),
    [scene.venue, resolution, lists, parts.error]);
  const extent = useMemo(() => fullPlanPreview(scene.venue, scene.layout, resolution.objects), [scene, resolution]);
  const rows = new Map(lists?.objects.map(row => [row.objectId, row]));
  const selection = scene.layout.objects.find(object => object.id === selectedIds[0]);
  const normalizedQuery = query.trim().toLocaleLowerCase(language);
  const matchingObjects = scene.layout.objects.filter(object => {
    const row = rows.get(object.id);
    return [object.label, row?.stockItemLabel, row?.partName, row?.variantLabel, object.assemblyNumber]
      .some(value => value != null && String(value).toLocaleLowerCase(language).includes(normalizedQuery));
  });
  const scenePath = workspaceHash({ section: 'plans', workbench: true, productionId: scene.productionId, sceneId: scene.id });
  const selectedDetails = selection && <PlacedObjectDetails object={selection} row={rows.get(selection.id)}
    resolved={resolution.byId.get(selection.id)} />;

  function locate(ids: string[]) {
    const object = resolution.objects.find(item => ids.includes(item.object.id))?.object;
    setSelectedIds(ids);
    setPlan({ zoom: 2, pan: object ? {
      x: object.x - (extent.originX ?? 0) - extent.width / 2,
      y: object.y - (extent.originY ?? 0) - extent.depth / 2,
    } : fittedPlan.pan });
    setView('plan');
    show('plan');
  }

  function show(next: CrewTask) {
    setTask(next);
    if (next !== task) requestAnimationFrame(() => heading.current?.focus());
  }

  return <>
    <nav className="crew-tasks" data-task={task} aria-label={t('Crew tasks', 'Crew-Aufgaben')}>
      {(Object.keys(tasks) as CrewTask[]).map(item => <button key={item} type="button" className="quiet"
        aria-current={item === task ? 'true' : undefined} aria-controls={taskId} onClick={() => show(item)}>
        {tasks[item]}{item === 'issues' && !parts.loading && issues.length > 0 && ` (${issues.length})`}
      </button>)}
    </nav>
    <div id={taskId}>
      <h3 className={task === 'plan' ? 'sr-only' : undefined} ref={heading} tabIndex={-1}>{tasks[task]}</h3>
      <div hidden={task !== 'plan'}>
        <div className="crew-view-actions">
          <div role="group" aria-label={t('View', 'Ansicht')}>
            <button type="button" className="quiet" aria-pressed={view === 'plan'} onClick={() => setView('plan')}>{t('Floor plan', 'Grundriss')}</button>
            <button type="button" className="quiet" aria-pressed={view === 'stage'} onClick={() => { setView('stage'); setStageVisited(true); }}>{t('3D view', 'Raumsicht')}</button>
          </div>
          {view === 'plan' && <div role="group" aria-label={t('Zoom', 'Maßstab')}>
            <button type="button" className="quiet" aria-label={t('Zoom in', 'Vergrößern')} disabled={plan.zoom === 4}
              onClick={() => setPlan({ ...plan, zoom: Math.min(4, plan.zoom * 2) })}><ToolIcon name="plus" /></button>
            <button type="button" className="quiet" aria-label={t('Zoom out', 'Verkleinern')} disabled={plan.zoom === 1}
              onClick={() => setPlan(plan.zoom <= 2 ? fittedPlan : { ...plan, zoom: plan.zoom / 2 })}><ToolIcon name="minus" /></button>
            <button type="button" className="quiet" onClick={() => setPlan(fittedPlan)}>{t('Fit to view', 'Passend')}</button>
          </div>}
        </div>
        <div hidden={view !== 'plan'}>
          <CrewPlan scene={scene} extent={extent} objects={resolution.objects} selectedIds={selectedIds}
            onSelect={id => setSelectedIds([id])} plan={plan} onChange={setPlan} />
        </div>
        {stageVisited && <div className="crew-stage" hidden={view !== 'stage'}>
          <CrewStage workspaceId={workspaceId} scene={scene} selectedIds={selectedIds}
            onSelect={id => setSelectedIds([id])} onClearSelection={() => setSelectedIds([])} />
        </div>}
      </div>
      {(task === 'plan' || task === 'objects') && parts.loading && <p role="status">{t('Loading part revisions …', 'Bauteilrevisionen werden geladen …')}</p>}
      {task === 'plan' && selectedDetails}
      {task === 'objects' && <>
        <label htmlFor={`${taskId}-search`}>{t('Search by label or part', 'Etikett oder Bauteil suchen')}</label>
        <input id={`${taskId}-search`} type="search" value={query} onChange={event => setQuery(event.target.value)} />
        {!lists && <p role="status">{t('Could not load inventory labels.', 'Bestandsetiketten konnten nicht geladen werden.')}</p>}
        {matchingObjects.length > 0 ? <ul className="crew-results">
          {matchingObjects.map(object => {
            const row = rows.get(object.id);
            return <li key={object.id}><button type="button" className="quiet" aria-pressed={selectedIds.includes(object.id)}
              onClick={() => setSelectedIds([object.id])}>
              <strong>{row?.stockItemLabel ?? object.label}</strong>
              {row?.stockItemLabel ? <span>{object.label}</span> : null}
              {row?.variantLabel && <span>{row.variantLabel}</span>}
            </button></li>;
          })}
        </ul> : <p>{query ? t('No matching parts.', 'Keine passenden Bauteile.') : t('No parts in this stage layout.', 'Keine Bauteile im Bühnenbild.')}</p>}
        {selectedDetails}
        {selection && <button type="button" onClick={() => locate(selectedIds)}>{t('Show in floor plan', 'Im Grundriss zeigen')}</button>}
      </>}
      {task === 'issues' && <>
        {parts.loading && <p role="status">{t('Loading part revisions …', 'Bauteilrevisionen werden geladen …')}</p>}
        {!lists && <p role="status">{t('Could not load the inventory check.', 'Bestandsprüfung konnte nicht geladen werden.')}</p>}
        {!parts.loading && <SceneIssueList issues={issues} empty={t('The available checks found no issues.', 'Keine Hinweise aus den verfügbaren Prüfungen.')}
          locate={{ available: new Set(scene.layout.objects.map(object => object.id)),
            run: locate }} />}
      </>}
      {task === 'documents' && <CrewDocuments workspaceId={workspaceId} data={data} />}
    </div>
    <footer className="crew-status">
      <span>{t(`${scene.name} · Saved revision ${scene.revision}`, `${scene.name} · Gespeicherte Revision ${scene.revision}`)}</span>
      <a href={scenePath}>{canEdit ? t('Edit stage layout', 'Bühnenbild bearbeiten') : t('Open in editor', 'Im Editor ansehen')}</a>
    </footer>
  </>;
}

function CrewStage({ workspaceId, scene, selectedIds, onSelect, onClearSelection }: {
  workspaceId: string; scene: Scene; selectedIds: string[]; onSelect: (id: string) => void; onClearSelection: () => void;
}) {
  const { assets } = useWorkspaceAssets(workspaceId);
  return <StageView workspaceId={workspaceId} layout={scene.layout} venue={scene.venue} assets={assets}
    selectedIds={selectedIds} onSelect={onSelect} onClearSelection={onClearSelection} />;
}

function CrewPlan({ scene, extent, objects, selectedIds, onSelect, plan, onChange }: {
  scene: Scene; extent: ReturnType<typeof fullPlanPreview>; objects: readonly ResolvedLayoutObject[];
  selectedIds: string[]; onSelect: (id: string) => void; plan: PlanView; onChange: (view: PlanView) => void;
}) {
  const { t } = useLocale();
  const pattern = useId();
  const svg = useRef<SVGSVGElement>(null);
  const { zoom, pan } = plan;
  const centre = { x: (extent.originX ?? 0) + extent.width / 2, y: (extent.originY ?? 0) + extent.depth / 2 };
  function change(next: PlanView) {
    onChange(next.zoom <= 1 ? fittedPlan : next);
  }
  const planGestures = usePlanGestures(plan, change, { review: true });
  useViewportWheel(svg, event => {
    // At fit, ordinary scrolling should still reach the details below the plan.
    if (zoom === 1 && !event.ctrlKey && !event.metaKey) return;
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return;
    event.preventDefault();
    const cursor = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    change(navigatePlan(event, { zoom, pan, centre }, { x: cursor.x, y: -cursor.y }, { min: 1, max: 4 }));
  });
  const pad = Math.max(extent.width, extent.depth) * 0.06;
  const width = (extent.width + 2 * pad) / zoom;
  const height = (extent.depth + 2 * pad) / zoom;
  const x = centre.x + pan.x;
  const y = centre.y + pan.y;
  return <div className="crew-plan">
    <svg ref={svg} {...planGestures} style={{ touchAction: zoom === 1 ? 'pan-y' : 'none' }}
      role="img" aria-label={t(`Floor plan for ${scene.name} · ${scene.venueName}`, `Grundriss ${scene.name} · ${scene.venueName}`)}
      viewBox={`${x - width / 2} ${-y - height / 2} ${width} ${height}`}>
      <defs><pattern id={pattern} patternUnits="userSpaceOnUse" width="1000" height="1000">
        <path d="M1000 0 H0 V1000" fill="none" stroke="#d8dfd2" strokeWidth="7" />
      </pattern></defs>
      <PlanVenue venue={scene.venue} shown={scene.layout} gridId={pattern} />
      <PlanObjects objects={objects} selectedIds={new Set(selectedIds)} readOnly
        start={(_event, object) => onSelect(object.object.id)} />
    </svg>
    <div className="crew-dimensions">
      <span>{t('Venue', 'Spielstätte')} · {scene.venue.width} × {scene.venue.depth} mm</span>
      <span>{Math.round(zoom * 100)} %</span>
    </div>
  </div>;
}

function PlacedObjectDetails({ object, row, resolved }: {
  object: LayoutObject; row?: ObjectListRow; resolved?: ResolvedLayoutObject;
}) {
  const { t, locale } = useLocale();
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const registry = useSurfaceRegistry();
  function label(finish: SurfaceFinish) {
    return finish.kind === 'registry'
      ? registry.surfaces.find(item => item.id === finish.surfaceId)?.name ?? t('Custom finish', 'Eigene Oberfläche')
      : finishLabel(finish);
  }
  return <section className="crew-object-details" aria-label={t('Part details', 'Bauteildetails')}>
    <h4>{object.label}</h4>
    <dl>
      {row?.stockItemLabel && <><dt>{t('Inventory label', 'Bestandsetikett')}</dt><dd>{row.stockItemLabel}</dd></>}
      {row?.variantLabel && <><dt>{t('Variant', 'Variante')}</dt><dd>{row.variantLabel}</dd></>}
      <dt>{'Position X / Y'}</dt><dd>{number.format(object.x)} / {number.format(object.y)} mm</dd>
      <dt>{t('Rotation', 'Drehung')}</dt><dd>{number.format(object.rotation)}°</dd>
      {resolved && <><dt>{t('Support height', 'Auflagehöhe')}</dt><dd>{number.format(resolved.elevation)} mm</dd></>}
      {row && <><dt>{t('Width × depth × height', 'Breite × Tiefe × Höhe')}</dt><dd>{number.format(row.widthMm)} × {number.format(row.depthMm)} × {number.format(row.heightMm)} mm</dd></>}
    </dl>
    <h4>{t('Planned finishes', 'Geplante Oberflächen')}</h4>
    {Object.keys(object.finishes ?? {}).length > 0 ? <ul>{Object.entries(object.finishes ?? {}).map(([key, face]) => {
      const title = resolved?.resolved.faces.find(item => item.key === key)?.label ?? key;
      if ('kind' in face) return <li key={key}>{title} · {label(face)}</li>;
      return <li key={key}>{title}{face.full && ` · ${label(face.full)}`}
        {face.lower && t(` · lower ${label(face.lower)}`, ` · unten ${label(face.lower)}`)}{face.upper && t(` · upper ${label(face.upper)}`, ` · oben ${label(face.upper)}`)}</li>;
    })}</ul> : <p>{t('No planned finishes specified for this object.', 'Keine geplanten Oberflächen am Objekt angegeben.')}</p>}
  </section>;
}

function CrewDocuments({ workspaceId, data }: { workspaceId: string; data: SceneReviewData }) {
  const { t } = useLocale();
  if (localCapabilities.local) return <LocalConstructionPdf key={data.scene.id} workspaceId={workspaceId} productionId={data.scene.productionId} scenes={[data.scene]} />;
  if (!data.exports) return <p role="alert">{t('Could not load document revisions.', 'Die Dokumentfassungen konnten nicht geladen werden.')}</p>;
  const issued = data.exports.filter(revision => revision.status === 'ready');
  return <>
    {issued.length > 0 ? <ul className="crew-results">{issued.map(revision => <li key={revision.id}>
      <a href={`/api/workspaces/${workspaceId}/scenes/${data.scene.id}/exports/${revision.id}/file`}>{revision.name} · PDF</a>
    </li>)}</ul> : <p>{t('No construction drawing has been issued for this stage layout.', 'Für dieses Bühnenbild wurde noch kein Konstruktionsplan herausgegeben.')}</p>}
    <a className="crew-action" href={workspaceHash({ section: 'plans', workbench: true, productionId: data.scene.productionId, page: 'documents' })}>
      {t('All production documents', 'Alle Produktionsdokumente')}
    </a>
  </>;
}
