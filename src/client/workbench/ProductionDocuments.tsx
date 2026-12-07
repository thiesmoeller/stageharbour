import { useLocale } from '../i18n.js';
import { useEffect, useState } from 'react';
import { exportListSchema, type ExportRevision } from '../../shared/export.js';
import { request } from '../api.js';
import { localCapabilities } from '../local/mode.js';
import { RecipientDocumentWorkspace } from '../editor/RecipientDocumentWorkspace.js';
import type { ProductionScene } from './sceneReview.js';
import { LocalConstructionPdf } from './LocalConstructionPdf.js';

type DocumentGroup = { label?: string; path: string; revisions?: ExportRevision[] };

export function ProductionDocuments({ workspaceId, productionId, scenes, canIssue, onDirty }: {
  workspaceId: string; productionId: string; scenes: readonly ProductionScene[];
  canIssue: boolean; onDirty: (dirty: boolean) => void;
}) {
  const { t, locale } = useLocale();
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
  const [studio, setStudio] = useState<ProductionScene | 'production'>();
  const [groups, setGroups] = useState<DocumentGroup[]>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!localCapabilities.issuedDocuments) return;
    let active = true;
    const base = `/api/workspaces/${workspaceId}`;
    const paths = [
      { path: `${base}/productions/${productionId}/packages` },
      ...scenes.map(scene => ({ label: `${scene.name} · ${scene.venueName}`, path: `${base}/scenes/${scene.id}/exports` })),
    ];
    void Promise.all(paths.map(async (group): Promise<DocumentGroup> => {
      try { return { ...group, revisions: exportListSchema.parse(await request(group.path)) }; }
      catch { return group; }
    })).then(next => { if (active) setGroups(next); });
    return () => { active = false; };
  }, [workspaceId, productionId, scenes, attempt]);

  const seed = studio === 'production' ? scenes[0] : studio;
  const documentStudio = studio && seed && <RecipientDocumentWorkspace workspaceId={workspaceId} productionId={productionId}
    seedSceneId={seed.id} seedVenueId={seed.venueId} defaultScope={studio === 'production' ? 'production' : 'scene'}
    onDirty={onDirty} onClose={() => { setStudio(undefined); setAttempt(value => value + 1); }} />;
  return <section className="production-documents" aria-label={t("Production documents", "Dokumente der Produktion")}>
    {localCapabilities.local && <LocalConstructionPdf key={productionId} workspaceId={workspaceId} productionId={productionId} scenes={scenes} />}
    {canIssue && scenes.length > 0 && <div className="document-actions">
      <button type="button" onClick={() => setStudio('production')}>{localCapabilities.local
        ? t('Open document studio', 'Dokumentstudio öffnen')
        : t('Design construction package', 'Konstruktionspaket gestalten')}</button>
      <label>{t("Open a stage layout in the document studio", "Bühnenbild im Dokumentstudio öffnen")}
        <select value="" onChange={event => {
          const selected = scenes.find(scene => scene.id === event.target.value);
          if (selected) setStudio(selected);
        }}>
          <option value="" disabled>{t("Choose stage layout", "Bühnenbild wählen")}</option>
          {scenes.map(scene => <option key={scene.id} value={scene.id}>{scene.name} · {scene.venueName}</option>)}
        </select>
      </label>
    </div>}
    {!localCapabilities.local && <><h3>{t("Issued revisions", "Herausgegebene Fassungen")}</h3>
    {!groups && <p role="status">{t("Loading revisions…", "Fassungen werden geladen …")}</p>}
    {groups?.some(group => !group.revisions) && <p role="alert">{t("Some revisions could not be loaded.", "Einige Fassungen konnten nicht geladen werden.")}{' '}
      <button type="button" onClick={() => setAttempt(value => value + 1)}>{t("Try again", "Erneut versuchen")}</button></p>}
    {groups?.map(group => {
      const issued = group.revisions?.filter(revision => revision.status === 'ready');
      return <section key={group.path}>
        <h4>{group.label ?? t("Construction packages", "Konstruktionspakete")}</h4>
        {!issued ? <p>{t("Revisions unavailable.", "Fassungen nicht verfügbar.")}</p> : issued.length === 0 ? <p>{t("No issued revisions.", "Keine herausgegebene Fassung.")}</p> :
          <ul>{issued.map(revision => <li key={revision.id}>
            <a href={`${group.path}/${revision.id}/file`}>{revision.name} · PDF</a>
            {' · '}{dateFormat.format(new Date(revision.createdAt))} · {revision.paper} · 1:{revision.scale}
          </li>)}</ul>}
      </section>;
    })}</>}
    {documentStudio}
  </section>;
}
