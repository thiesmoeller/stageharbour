import { useLocale, type Translate } from '../i18n.js';
import { useEffect, useId, useLayoutEffect, useMemo, useState } from 'react';
import type { Layout, LayoutObject, Scene } from '../../shared/layout.js';
import { layoutSupportOptions, resolveLayoutObjectDetails } from '../../shared/layoutObjects.js';
import { measuredOutline } from '../../shared/venue.js';
import { localCapabilities } from '../local/mode.js';
import { fullPlanPreview, PlanPreview, type PlanPreviewData } from '../editor/PlanPreview.js';
import { useLayoutParts } from '../editor/useLayoutParts.js';
import { workspaceHash } from '../workspaceRoutes.js';
import { documentSlot, useDocumentMemory } from './documentMemory.js';
import { matchAdaptationObjects, type AdaptationMatch } from './adaptationDiff.js';
import { loadSceneReview, type ProductionScene, type SceneReviewData } from './sceneReview.js';
import { projectSceneIssues } from './sceneIssues.js';
import { SceneIssueList } from './SceneIssueList.js';

const comparisonSelection = documentSlot<{ source: string; target: string }>();

function sceneHash(scene: ProductionScene) {
  return workspaceHash({ section: 'plans', workbench: true, productionId: scene.productionId, sceneId: scene.id });
}

function SceneSelect({ label, scenes, value, onChange }: {
  label: string; scenes: readonly ProductionScene[]; value: string; onChange: (id: string) => void;
}) {
  return <label>{label}
    <select value={value} onChange={event => onChange(event.target.value)}>
      {scenes.map(scene => <option key={scene.id} value={scene.id}>{scene.name} · {scene.venueName}</option>)}
    </select>
  </label>;
}

export function ProductionReview({ workspaceId, scenes, compare }: {
  workspaceId: string; scenes: readonly ProductionScene[]; compare: boolean;
}) {
  const { t } = useLocale();
  const memory = useDocumentMemory(compare);
  const [sourceId, setSourceId] = useState(() => comparisonSelection.read(memory)?.source ?? '');
  const [targetId, setTargetId] = useState(() => comparisonSelection.read(memory)?.target ?? '');
  const source = scenes.find(scene => scene.id === sourceId) ?? scenes[0];
  const targets = scenes.filter(scene => scene.id !== source?.id);
  const target = targets.find(scene => scene.id === targetId) ?? targets[0];
  useLayoutEffect(() => {
    if (source && target) comparisonSelection.write(memory, { source: source.id, target: target.id });
  }, [memory, source, target]);
  if (!source) return null;
  if (compare && !target) return <p>{t('You need two stage layouts to compare. Add another venue under Stage layouts or copy a stage layout.', 'Für den Vergleich sind zwei Bühnenbilder erforderlich. Legen Sie unter Bühnenbilder eine weitere Spielstätte an oder kopieren Sie ein Bühnenbild.')}</p>;
  return <section className="production-review" aria-label={compare ? t('Compare venue adaptations', 'Spielstättenanpassungen vergleichen') : t('Setup and review', 'Aufbau und Prüfung')}>
    <div className="review-selectors">
      <SceneSelect label={compare ? t('Source', 'Quelle') : t('Stage layout', 'Bühnenbild')} scenes={scenes} value={source.id} onChange={setSourceId} />
      {compare && target && <SceneSelect label={t('Destination', 'Ziel')} scenes={targets} value={target.id} onChange={setTargetId} />}
    </div>
    <ReviewSelection key={`${workspaceId}:${source.id}:${compare ? target?.id : ''}`}
      workspaceId={workspaceId} source={source} target={compare ? target : undefined} />
  </section>;
}

function ReviewSelection({ workspaceId, source, target }: {
  workspaceId: string; source: ProductionScene; target?: ProductionScene;
}) {
  const { t } = useLocale();
  const [data, setData] = useState<SceneReviewData[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(false);
    void Promise.all((target ? [source, target] : [source]).map(scene => loadSceneReview(workspaceId, scene)))
      .then(items => { if (current) setData(items); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [workspaceId, source.id, target?.id, attempt]);
  if (failed) return <p role="alert">{t('Could not load the stage layouts.', 'Bühnenbilder konnten nicht geladen werden.')}{' '}<button onClick={() => setAttempt(value => value + 1)}>{t('Try again', 'Erneut versuchen')}</button></p>;
  if (!data) return <p role="status">{t('Loading stage layouts …', 'Bühnenbilder werden geladen …')}</p>;
  return <LoadedReview workspaceId={workspaceId} data={data} />;
}

function sharedExtent(previews: readonly PlanPreviewData[]) {
  const x = Math.min(...previews.map(preview => preview.originX ?? 0));
  const y = Math.min(...previews.map(preview => preview.originY ?? 0));
  return {
    originX: x, originY: y,
    width: Math.max(...previews.map(preview => (preview.originX ?? 0) + preview.width)) - x,
    depth: Math.max(...previews.map(preview => (preview.originY ?? 0) + preview.depth)) - y,
  };
}

function LoadedReview({ workspaceId, data }: { workspaceId: string; data: readonly SceneReviewData[] }) {
  const { t, locale } = useLocale();
  const number = new Intl.NumberFormat(locale);
  const combined = useMemo<Layout>(() => ({
    schemaVersion: 2, joints: [], objects: data.flatMap(item => item.scene.layout.objects),
  }), [data]);
  const parts = useLayoutParts(workspaceId, combined);
  const views = useMemo(() => data.map(item => {
    const { scene } = item;
    const resolution = resolveLayoutObjectDetails(scene.layout, parts.index, layoutSupportOptions(scene.venue));
    const stock = item.lists?.stock;
    const warnings = projectSceneIssues(scene.venue, resolution, stock?.warnings);
    return { ...item, stock, warnings, preview: {
      ...fullPlanPreview(scene.venue, scene.layout, resolution.objects), outline: measuredOutline(scene.venue),
    } };
  }), [data, parts.index]);
  if (parts.loading) return <p role="status">{t('Loading part revisions …', 'Bauteilrevisionen werden geladen …')}</p>;
  const extent = sharedExtent(views.map(view => view.preview));
  const [source, target] = data;
  return <>
    {parts.error && <p role="alert">{parts.error}</p>}
    {target && <p className="review-scale">{t('Both floor plans share the same scale and origin.', 'Beide Grundrisse nutzen denselben Maßstab und Ursprung.')}</p>}
    <div className="review-plans" data-compare={!!target}>{views.map(view => {
      const { scene } = view;
      const issued = view.exports?.find(revision => revision.status === 'ready');
      return <article key={scene.id} aria-label={scene.name}>
        <h3>{scene.name} <span>· {scene.venueName}</span></h3>
        <dl className="review-metadata">
          <dt>{t('Venue revision', 'Spielstättenfassung')}</dt><dd><code>{scene.venueVersionId}</code>{scene.venueUpdateAvailable && t(' · Update available', ' · Aktualisierung verfügbar')}</dd>
          <dt>{t('Stage layout revision', 'Bühnenbildrevision')}</dt><dd>{scene.revision}</dd>
          {localCapabilities.issuedDocuments && <><dt>{t('Latest construction drawing', 'Letzter Konstruktionsplan')}</dt><dd>{issued
            ? <a href={`/api/workspaces/${workspaceId}/scenes/${scene.id}/exports/${issued.id}/file`}>{issued.name}</a>
            : view.exports ? t('No issued revision', 'Keine herausgegebene Fassung') : t('Could not load revisions', 'Fassungen konnten nicht geladen werden')}</dd></>}
        </dl>
        <PlanPreview preview={view.preview} extent={extent} label={t(`Floor plan for ${scene.name} · ${scene.venueName}`, `Grundriss ${scene.name} · ${scene.venueName}`)} />
        <a href={sceneHash(scene)}>{t('Open stage layout', 'Bühnenbild öffnen')}</a>
        <h4>{t('Review findings', 'Prüfhinweise')}</h4>
        {!view.stock && <p role="status">{t('Could not load the inventory check.', 'Bestandsprüfung konnte nicht geladen werden.')}</p>}
        <SceneIssueList issues={view.warnings}
          empty={view.stock ? t('The available checks found no issues.', 'Keine Prüfhinweise aus den verfügbaren Prüfungen.') : t('The geometry check found no issues.', 'Keine Hinweise aus der Geometrieprüfung.')} />
        <h4>{t('Inventory requirements', 'Bestandsbedarf')}</h4>
        {view.stock && (view.stock.rows.length > 0 ? <ul className="review-stock">
          {view.stock.rows.map(row => <li key={row.key}>{row.name}{row.variantLabel && ` · ${row.variantLabel}`}
            {t(` · ${number.format(row.required)} required`, ` · ${number.format(row.required)} benötigt`)}{row.shortage > 0 && t(` · ${number.format(row.shortage)} short`, ` · ${number.format(row.shortage)} fehlen`)}</li>)}
        </ul> : <p>{t('No inventory requirements recorded.', 'Kein Bestandsbedarf erfasst.')}</p>)}
      </article>;
    })}</div>
    {source && target && <PlacementComparison source={source.scene} target={target.scene} />}
  </>;
}

const comparisonFields: { id: string; label: (t: Translate) => string; isCoordinate?: boolean; value: (object: LayoutObject) => string | number | undefined }[] = [
  { id: 'x', label: () => 'X (mm)', isCoordinate: true, value: object => object.x },
  { id: 'y', label: () => 'Y (mm)', isCoordinate: true, value: object => object.y },
  { id: 'rotation', label: t => t('Rotation (°)', 'Drehung (°)'), isCoordinate: true, value: object => object.rotation },
  { id: 'label', label: t => t('Label', 'Bezeichnung'), value: object => object.label },
  { id: 'part', label: t => t('Part', 'Bauteil'), value: object => object.part.id },
  { id: 'revision', label: t => t('Part revision', 'Bauteilrevision'), value: object => object.part.revision },
  { id: 'variant', label: t => t('Variant', 'Variante'), value: object => object.variant },
  { id: 'support', label: t => t('Support surface', 'Auflage'), value: object => object.support },
];

function comparisonRows(match: AdaptationMatch) {
  return comparisonFields.flatMap(({ id, label, value, isCoordinate }) => {
    const source = match.source && value(match.source);
    const target = match.target && value(match.target);
    return source === target ? [] : [{ id, label, source, target, isCoordinate }];
  });
}

function coordinates(object: LayoutObject | undefined, millimetres: Intl.NumberFormat) {
  return object ? [object.x, object.y, object.rotation].map(value => millimetres.format(value)).join(' / ') : '—';
}

function PlacementComparison({ source, target }: { source: Scene; target: Scene }) {
  const { t, locale } = useLocale();
  const headingId = useId();
  const millimetres = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const changes = useMemo(() => matchAdaptationObjects(source.layout.objects, target.layout.objects)
    .map(match => ({ match, fields: comparisonRows(match) }))
    .filter(change => change.fields.length > 0), [source.layout.objects, target.layout.objects]);
  return <section aria-labelledby={headingId}>
    <h3 id={headingId}>{t('Part differences', 'Unterschiede der Bauteile')}</h3>
    <p>{t('For copied stage layouts, a unique combination of label, part and variant can identify a possible match.', 'Bei kopierten Bühnenbildern können eindeutige Bezeichnung, Bauteil und Variante auf eine Entsprechung hinweisen.')}</p>
    {!changes.length ? <p>{t('No differences in position, rotation or part reference.', 'Keine Unterschiede in Position, Drehung oder Bauteilreferenz gefunden.')}</p> :
      <div className="review-table" tabIndex={0} role="region" aria-labelledby={headingId}>
        <table>
          <caption>{t('X / Y position in mm and rotation in degrees, with changed part references', 'Positionen als X / Y in mm und Drehung in Grad, mit geänderten Bauteilreferenzen')}</caption>
          <thead><tr><th scope="col">{t('Part', 'Bauteil')}</th><th scope="col">{t('Match', 'Zuordnung')}</th><th scope="col">{t('Source', 'Quelle')}</th><th scope="col">{t('Destination', 'Ziel')}</th></tr></thead>
          <tbody>{changes.map(({ match, fields }) => <tr key={match.source?.id ?? match.target?.id}>
            <th scope="row">{match.source?.label ?? match.target?.label}</th>
            <td>{match.kind === 'identity' ? t('Same object ID', 'Gleiche Objekt-ID') : match.kind === 'inferred' ? t('Inferred', 'Abgeleitet') : match.source ? t('Only in source', 'Nur in Quelle') : t('Only in destination', 'Nur im Ziel')}</td>
            {(['source', 'target'] as const).map(side => <td key={side}>{coordinates(match[side], millimetres)}
              {match[side] && fields.filter(field => !field.isCoordinate).map(field =>
                <div key={field.id}>{field.label(t)} · {field[side] ?? '—'}</div>)}
            </td>)}
          </tr>)}</tbody>
        </table>
      </div>}
  </section>;
}
