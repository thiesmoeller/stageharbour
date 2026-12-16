import { ScrollableNavStrip, type NavStripItem } from '../workbench/ScrollableNavStrip.js';
import { ToolIcon } from './ToolIcon.js';
import { useLocale } from '../i18n.js';
import { useDocumentTab } from '../workbench/DocumentTabs.js';
import { MaterialRequirements } from './MaterialRequirements.js';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { captureTemplateSchema, copySceneSchema, createSceneSchema, instantiateTemplateSchema, renameProductionSchema, renameSceneSchema, renameSceneTemplateSchema, sceneListSchema, sceneSchema, sceneTemplateListSchema, sceneTemplateSchema, sceneTemplateSummarySchema, type Scene, type SceneTemplate, type VenueGeometry } from '../../shared/layout.js';
import { venueListSchema, venueRecordSchema } from '../../shared/venueLibrary.js';
import { acquireResourceWriter, withResourceReservation } from '../workbench/resourceWriter.js';
import { AUDIENCE_FLOOR_ID } from '../../shared/levels.js';
import { copiedSceneName } from '../../shared/scenes.js';
import type { Me } from '../../shared/contracts.js';
import { can } from '../../shared/permissions.js';
import { ApiError, request } from '../api.js';
import { askConfirm } from '../ConfirmDialog.js';
import { Editor } from './Editor.js';
import { readWorkspacePreference, writeWorkspacePreference } from './EditorDock.js';
import { PlanPreview } from './PlanPreview.js';
import { workspaceHash, writeWorkspaceLocation, type ProductionPage, type WorkbenchLocation } from '../workspaceRoutes.js';

import { CrewWorkspace } from '../workbench/CrewWorkspace.js';
import { ProductionReview } from '../workbench/ProductionReview.js';
import { ProductionDocuments } from '../workbench/ProductionDocuments.js';

const Management = lazy(() => import('../management/Management.js'));
const ProductionDemo = import.meta.env.VITE_LOCAL_MODE === '1' || import.meta.env.VITE_LOCAL_MODE === 'true'
  ? lazy(() => import('../productionPlanning/ProductionDemo.js').then(module => ({ default: module.ProductionDemo })))
  : null;

const productionSections = [
  { english: 'Stage layouts', german: 'Bühnenbilder', page: undefined },
  { english: 'Production management', german: 'Produktionsleitung', page: 'management' },
  { english: 'Production planning', german: 'Produktionsplanung', page: 'planning' },
  { english: 'Venue adaptations', german: 'Spielstättenanpassungen', page: 'adaptations' },
  { english: 'Setup & review', german: 'Aufbau & Prüfung', page: 'review' },
  { english: 'Documents', german: 'Dokumente', page: 'documents' },
  { english: 'Crew view', german: 'Crew-Ansicht', page: 'crew' },
] as const satisfies readonly { english: string; german: string; page: ProductionPage | 'crew' | undefined }[];


type LocalizedMessage = readonly [english: string, german: string];

function privateProductionLink(productionId: string): string | undefined {
  try {
    const url = new URL(import.meta.env.VITE_PRIVATE_FINANCE_ORIGIN);
    if (url.protocol === 'https:' && url.href === url.origin + '/') {
      return url.origin + '/#/production/' + encodeURIComponent(productionId);
    }
  } catch { /* The private workspace is optional. */ }
}

function prefersCrewView() {
  return window.matchMedia('(pointer: coarse) and (max-width: 760px), (pointer: coarse) and (max-width: 1100px) and (max-height: 500px)').matches;
}

function uniqueBy<T>(items: T[], key: (item: T) => string) {
  const seen = new Set<string>();
  return items.filter(item => { const value = key(item); if (seen.has(value)) return false; seen.add(value); return true; });
}

const workbenchRequests = new Map<string, Promise<void>>();

function queueWorkbenchRequest(base: string, operation: () => Promise<void>) {
  const request = (workbenchRequests.get(base) ?? Promise.resolve()).then(operation);
  const completed = request.catch(() => {});
  workbenchRequests.set(base, completed);
  void completed.then(() => {
    if (workbenchRequests.get(base) === completed) workbenchRequests.delete(base);
  });
}

export function Plans({ me, onDirty, location }: { me: Me; onDirty: (value: boolean) => void; location: WorkbenchLocation }) {
  const { t, language } = useLocale();
  const { sceneId, productionId } = location;
  const productionFilter = productionId ?? '';
  const [search, setSearch] = useState('');
  const [scenes, setScenes] = useState<ReturnType<typeof sceneListSchema.parse>>([]);
  const recentPreference = `workbench-v3.recent-scenes-v1.${me.workspace.id}:${me.user.id}`;
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(readWorkspacePreference(recentPreference) ?? '[]');
      if (Array.isArray(saved)) return saved.filter((item): item is string => typeof item === 'string').slice(0, 6);
    } catch { /* An invalid preference is equivalent to an empty list. */ }
    return [];
  });
  const recordEdit = useCallback((id: string) => {
    setRecent(current => current[0] === id ? current : [id, ...current.filter(value => value !== id)].slice(0, 6));
  }, []);
  useEffect(() => { writeWorkspacePreference(recentPreference, JSON.stringify(recent)); }, [recent, recentPreference]);
  const recentScenes = recent.flatMap(id => scenes.find(scene => scene.id === id && (!productionId || scene.productionId === productionId)) ?? []);
  const scopedScenes = useMemo(() => scenes.filter(scene => scene.productionId === productionId),
    [scenes, productionId]);
  const [templates, setTemplates] = useState<ReturnType<typeof sceneTemplateListSchema.parse>>([]);
  const [opened, setOpened] = useState<{ scene: Scene; writer?: Awaited<ReturnType<typeof acquireResourceWriter>> }>();
  const [creating, setCreating] = useState(false);
  const [addingScene, setAddingScene] = useState<{ productionId: string; venueVersionId: string; productionName: string; venueName: string }>();
  const [addingVenue, setAddingVenue] = useState<{ productionId: string; productionName: string }>();
  const [availableVenues, setAvailableVenues] = useState<ReturnType<typeof venueListSchema.parse>>([]);
  const [selectedVenueVersion, setSelectedVenueVersion] = useState('');
  const [copying, setCopying] = useState<{ source: Scene }>();
  const [destinationVersion, setDestinationVersion] = useState('');
  const [destination, setDestination] = useState<{ version: string; venue: VenueGeometry }>();
  const [destinationFailed, setDestinationFailed] = useState(false);
  const [destinationAttempt, setDestinationAttempt] = useState(0);
  const [capturing, setCapturing] = useState<{ id: string; name: string }>();
  const [instantiating, setInstantiating] = useState<{ template: SceneTemplate }>();
  const [busy, setBusy] = useState(true);
  const [failure, setError] = useState<LocalizedMessage | string>('');
  const error = typeof failure === 'string' ? failure : t(...failure);
  const [documentError, setDocumentError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [renaming, setRenaming] = useState<{ kind: 'scene' | 'production' | 'template'; id: string }>();
  const openedIdRef = useRef<string | undefined>(undefined);
  const openingRef = useRef<string | undefined>(undefined);
  openedIdRef.current = opened?.scene.id;
  const openedRef = useRef(opened);
  openedRef.current = opened;
  const readOnly = !can(me.workspace.role, 'scenes');
  const base = `/api/workspaces/${me.workspace.id}/scenes`;
  useEffect(() => () => {
    const held = openedRef.current;
    if (held?.writer) queueWorkbenchRequest(base, held.writer.release);
  }, [base]);
  const templatesBase = `/api/workspaces/${me.workspace.id}/scene-templates`;
  const editingForm = creating || addingScene || addingVenue || copying || capturing || instantiating || renaming;
  const formOpen = !!editingForm;
  useEffect(() => {
    if (formOpen) return () => onDirty(false);
  }, [formOpen, onDirty]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (sceneId) return;
    let cancelled = false;
    setBusy(true); setError('');
    Promise.all([request(base), request(templatesBase), request(`/api/workspaces/${me.workspace.id}/venues`)]).then(([sceneData, templateData, venueData]) => {
      if (cancelled) return;
      setScenes(sceneListSchema.parse(sceneData));
      setAvailableVenues(venueListSchema.parse(venueData));
      setTemplates(sceneTemplateListSchema.parse(templateData));
    }).catch(() => { if (!cancelled) setError(['Could not load stage layouts.', 'Bühnenbilder konnten nicht geladen werden.']); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [base, templatesBase, attempt, sceneId]);
  function sceneLocation(scene: Pick<Scene, 'id' | 'productionId'>) {
    return { section: 'plans', workbench: true, productionId: scene.productionId, sceneId: scene.id } as const;
  }
  function productionLocation(productionId: string) {
    return productionId
      ? { section: 'plans', workbench: true, productionId } as const
      : { section: 'plans', workbench: true } as const;
  }
  function selectProduction(productionId: string) {
    const crew = productionId && prefersCrewView();
    writeWorkspaceLocation(crew
      ? { section: 'plans', workbench: true, productionId, page: 'crew' }
      : productionLocation(productionId));
  }
  async function enter(scene: Scene, current = () => true) {
    if (!current()) return;
    function show(scene: Scene, writer?: Awaited<ReturnType<typeof acquireResourceWriter>>) {
      openedRef.current = { scene, writer };
      setOpened(openedRef.current);
    }
    openingRef.current = scene.id;
    openedIdRef.current = scene.id;
    if (readOnly) {
      show(scene);
      openingRef.current = undefined;
      return;
    }
    let writer: Awaited<ReturnType<typeof acquireResourceWriter>> | undefined;
    try {
      writer = await acquireResourceWriter(`${base}/${scene.id}`);
      const latest = sceneSchema.parse(await request(`${base}/${scene.id}`));
      if (current()) {
        show({ ...latest, lease: writer.holder }, writer);
        writer = undefined;
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 423) {
        if (current()) show(scene);
      } else {
        openedIdRef.current = undefined;
        throw error;
      }
    } finally {
      await writer?.release();
      openingRef.current = undefined;
    }
  }
  async function open(id: string, current = () => true) {
    if (openingRef.current === id) return;
    // Same scene already writable — skip. Read-only viewers must fall through to re-acquire.
    if (openedIdRef.current === id && openedRef.current?.writer) return;
    setBusy(true);
    setDocumentError(false);
    try {
      const scene = sceneSchema.parse(await request(`${base}/${id}`));
      if (productionId && scene.productionId !== location.productionId) {
        throw new Error(t('This stage layout belongs to a different production.', 'Das Bühnenbild gehört zu einer anderen Produktion.'));
      }
      if (!productionId) {
        if (current()) window.location.replace(workspaceHash(sceneLocation(scene)));
        return;
      }
      await enter(scene, current);
    } catch {
      if (!current()) return;
      setDocumentError(true);
    } finally { if (current()) setBusy(false); }
  }
  const retryOpen = useRef<() => void>(undefined);
  useEffect(() => {
    let active = true;
    setDocumentError(false);
    const held = openedRef.current;
    openedRef.current = undefined;
    openedIdRef.current = undefined;
    setOpened(undefined);
    onDirty(false);
    queueWorkbenchRequest(base, async () => {
      await held?.writer?.release();
      if (active && sceneId) await open(sceneId, () => active);
    });
    retryOpen.current = () => {
      if (!sceneId) return;
      queueWorkbenchRequest(base, async () => {
        if (active) await open(sceneId, () => active);
      });
    };
    return () => { active = false; retryOpen.current = undefined; };
  }, [productionId, sceneId, base]);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const input = createSceneSchema.safeParse(selectedVenueVersion ? { productionName: data.get('productionName'), sceneName: data.get('sceneName'), venueVersionId: selectedVenueVersion } : { productionName: data.get('productionName'), venueName: data.get('venueName'), sceneName: data.get('sceneName'), width: Number(data.get('width')), depth: Number(data.get('depth')) });
    if (!input.success) { setError(['Enter valid names and dimensions.', 'Bitte geben Sie gültige Namen und Maße ein.']); return; }
    setBusy(true); setError('');
    try {
      const scene = sceneSchema.parse(await request(base, input.data));
      if (!mounted.current) return;
      onDirty(false);
      writeWorkspaceLocation(sceneLocation(scene));
      setCreating(false);
      setSelectedVenueVersion('');
    }
    catch { setError(['Could not create the production. Check the overview before trying again.', 'Die Produktion konnte nicht angelegt werden. Prüfen Sie vor einem erneuten Versuch die Übersicht.']); }
    finally { setBusy(false); }
  }
  async function createBlankScene(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const productionId = addingScene?.productionId ?? addingVenue?.productionId;
    const venueVersionId = addingScene?.venueVersionId ?? String(data.get('venueVersionId') ?? '');
    const input = createSceneSchema.safeParse({ productionId, venueVersionId, sceneName: data.get('sceneName') });
    if (!input.success) { setError(['Enter a valid stage layout name.', 'Bitte geben Sie einen gültigen Bühnenbildnamen ein.']); return; }
    setBusy(true); setError('');
    try {
      await request(base, input.data);
      setAddingScene(undefined); setAddingVenue(undefined); setAttempt(value => value + 1);
    } catch { setError(['Could not create the stage layout.', 'Das Bühnenbild konnte nicht angelegt werden.']); setBusy(false); }
  }
  async function duplicate(scene: { id: string; name: string }) {
    setBusy(true); setError('');
    try {
      const input = language === 'en' ? { sceneName: copiedSceneName(scene.name, ' (Copy)') } : {};
      await request(`${base}/${scene.id}/duplicate`, input);
      setAttempt(value => value + 1);
    }
    catch { setError(['Could not duplicate the stage layout.', 'Das Bühnenbild konnte nicht dupliziert werden.']); setBusy(false); }
  }
  function dismissForms() {
    setCreating(false); setSelectedVenueVersion(''); setAddingScene(undefined); setAddingVenue(undefined);
    setCopying(undefined); setCapturing(undefined); setInstantiating(undefined); setRenaming(undefined);
  }
  async function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!renaming) return;
    const parsed = (renaming.kind === 'scene' ? renameSceneSchema
      : renaming.kind === 'production' ? renameProductionSchema
        : renameSceneTemplateSchema).safeParse({ name: new FormData(event.currentTarget).get('name') });
    if (!parsed.success) { setError(['Enter a valid name.', 'Bitte geben Sie einen gültigen Namen ein.']); return; }
    setBusy(true); setError('');
    try {
      if (renaming.kind === 'scene') {
        const scenePath = `${base}/${renaming.id}`;
        const result = sceneSchema.parse(await withResourceReservation(scenePath, () => request(scenePath, parsed.data, 'PATCH')));
        setScenes(current => current.map(item => item.id === renaming.id
          ? { ...item, name: result.name } : item));
      } else if (renaming.kind === 'production') {
        const result = sceneTemplateSummarySchema.parse(await request(
          `/api/workspaces/${me.workspace.id}/productions/${renaming.id}`, parsed.data, 'PATCH'));
        setScenes(current => current.map(item => item.productionId === renaming.id
          ? { ...item, productionName: result.name } : item));
      } else {
        const result = sceneTemplateSummarySchema.parse(
          await request(`${templatesBase}/${renaming.id}`, parsed.data, 'PATCH'));
        setTemplates(current => current.map(item => item.id === renaming.id ? { ...item, name: result.name } : item)
          .sort((a, b) => a.name.localeCompare(b.name, language)));
      }
      setRenaming(undefined);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : ['Could not change the name.', 'Der Name konnte nicht geändert werden.']);
    } finally { setBusy(false); }
  }
  function startCreatingProduction() {
    dismissForms();
    setSelectedVenueVersion(availableVenues[0]?.venueVersionId ?? '');
    setCreating(true);
  }
  async function startCopy(id: string) {
    setBusy(true); setError(''); dismissForms();
    try {
      const source = sceneSchema.parse(await request(`${base}/${id}`));
      setDestinationVersion(source.venueVersionId);
      setCopying({ source });
    } catch { setError(['Could not load the stage layout.', 'Das Bühnenbild konnte nicht geladen werden.']); }
    finally { setBusy(false); }
  }
  const sourceVenue = copying?.source.venueVersionId === destinationVersion ? copying.source.venue : undefined;
  const destVenue = sourceVenue ?? (destination?.version === destinationVersion ? destination.venue : undefined);
  const needsDestination = !!(copying || instantiating);
  useEffect(() => {
    if (!needsDestination || !destinationVersion || sourceVenue) return;
    let active = true;
    setDestination(undefined);
    setDestinationFailed(false);
    const available = availableVenues.find(venue => venue.venueVersionId === destinationVersion);
    if (!available) { setDestinationFailed(true); return; }
    void request(`/api/workspaces/${me.workspace.id}/venues/${available.id}/versions/${destinationVersion}`)
      .then(value => {
        if (active) setDestination({ version: destinationVersion, venue: venueRecordSchema.parse(value).venue });
      }).catch(() => { if (active) setDestinationFailed(true); });
    return () => { active = false; };
  }, [me.workspace.id, availableVenues, needsDestination, destinationVersion, sourceVenue, destinationAttempt]);

  async function copy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!copying || !destVenue) return;
    const data = new FormData(event.currentTarget);
    const surfaceMap = Object.fromEntries((copying.source.venue.platforms ?? []).flatMap(platform => {
      const dest = String(data.get(`surface-${platform.id}`) ?? '');
      return dest ? [[platform.id, dest]] : [];
    }));
    const sceneName = String(data.get('sceneName') ?? '').trim();
    const input = copySceneSchema.safeParse({
      productionId: data.get('productionId'), venueVersionId: data.get('venueVersionId'),
      ...(sceneName ? { sceneName } : {}),
      ...(Object.keys(surfaceMap).length ? { surfaceMap } : {}),
    });
    if (!input.success) { setError(['Select a destination production and venue.', 'Bitte wählen Sie Zielproduktion und Zielspielstätte.']); return; }
    setBusy(true); setError('');
    try { await request(`${base}/${copying.source.id}/copy`, input.data); setCopying(undefined); setAttempt(value => value + 1); }
    catch { setError(['Could not copy the stage layout to the destination venue.', 'Das Bühnenbild konnte nicht in die Zielspielstätte kopiert werden.']); setBusy(false); }
  }
  async function capture(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!capturing) return;
    const input = captureTemplateSchema.safeParse({ name: new FormData(event.currentTarget).get('name') });
    if (!input.success) { setError(['Enter a name for the stage layout template.', 'Bitte geben Sie einen Namen für die Bühnenbildvorlage ein.']); return; }
    setBusy(true); setError('');
    try { await request(`${base}/${capturing.id}/templates`, input.data); setCapturing(undefined); setAttempt(value => value + 1); }
    catch { setError(['Could not save the stage layout template.', 'Die Bühnenbildvorlage konnte nicht gespeichert werden.']); setBusy(false); }
  }
  async function startInstantiate(id: string) {
    setBusy(true); setError(''); dismissForms();
    try {
      const template = sceneTemplateSchema.parse(await request(`${templatesBase}/${id}`));
      setDestinationVersion(availableVenues[0]?.venueVersionId ?? '');
      setInstantiating({ template });
    } catch { setError(['Could not load the stage layout template.', 'Die Bühnenbildvorlage konnte nicht geladen werden.']); }
    finally { setBusy(false); }
  }
  async function instantiate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!instantiating || !destVenue) return;
    const data = new FormData(event.currentTarget);
    const surfaceMap = Object.fromEntries(instantiating.template.sourceSurfaces.flatMap(surface => {
      const dest = String(data.get(`surface-${surface.id}`) ?? '');
      return dest ? [[surface.id, dest]] : [];
    }));
    const sceneName = String(data.get('sceneName') ?? '').trim();
    const input = instantiateTemplateSchema.safeParse({
      productionId: data.get('productionId'), venueVersionId: data.get('venueVersionId'),
      ...(sceneName ? { sceneName } : {}),
      ...(Object.keys(surfaceMap).length ? { surfaceMap } : {}),
    });
    if (!input.success) { setError(['Select a destination production and venue.', 'Bitte wählen Sie Zielproduktion und Zielspielstätte.']); return; }
    setBusy(true); setError('');
    try {
      await request(`${templatesBase}/${instantiating.template.id}/instantiate`, input.data);
      setInstantiating(undefined); setAttempt(value => value + 1);
    } catch { setError(['Could not add the stage layout template to the production.', 'Die Bühnenbildvorlage konnte nicht in die Produktion eingefügt werden.']); setBusy(false); }
  }
  async function applyVenue(id: string) {
    setBusy(true); setError('');
    try {
      const scenePath = `${base}/${id}`;
      const writer = await acquireResourceWriter(scenePath);
      try { await request(`${scenePath}/venue-apply`, {}); }
      finally { await writer.release(); }
      setAttempt(value => value + 1);
    } catch (caught) { setError(caught instanceof ApiError ? caught.message : ['Could not apply the venue revision.', 'Die Spielstättenfassung konnte nicht übernommen werden.']); setBusy(false); }
  }
  async function removeScene(id: string, label: string) {
    if (!await askConfirm({
      title: t('Delete stage layout?', 'Bühnenbild löschen?'),
      message: t(`Delete “${label}”? This removes the stage layout and its exports.`, `„${label}“ wirklich löschen? Dieses Bühnenbild und abhängige Exporte werden entfernt.`),
      confirmLabel: t('Delete stage layout', 'Bühnenbild löschen'),
      danger: true,
    })) return;
    setBusy(true); setError('');
    const scenePath = `${base}/${id}`;
    try { await withResourceReservation(scenePath, () => request(scenePath, undefined, 'DELETE')); setAttempt(value => value + 1); }
    catch (caught) { setError(caught instanceof ApiError ? caught.message : ['Could not delete the stage layout.', 'Das Bühnenbild konnte nicht gelöscht werden.']); setBusy(false); }
  }
  async function removeTemplate(id: string, label: string) {
    if (!await askConfirm({
      title: t('Delete stage layout template?', 'Bühnenbildvorlage löschen?'),
      message: `Bühnenbildvorlage „${label}“ wirklich löschen?`,
      confirmLabel: t('Delete template', 'Vorlage löschen'),
      danger: true,
    })) return;
    setBusy(true); setError('');
    try { await request(`${templatesBase}/${id}`, undefined, 'DELETE'); setAttempt(value => value + 1); }
    catch (caught) { setError(caught instanceof ApiError ? caught.message : ['Could not delete the stage layout template.', 'Die Bühnenbildvorlage konnte nicht gelöscht werden.']); setBusy(false); }
  }
  function leave() {
    writeWorkspaceLocation(sceneId && productionId && prefersCrewView()
      ? { section: 'plans', workbench: true, productionId, page: 'crew', crewSceneId: sceneId }
      : productionLocation(productionId ?? ''));
  }
  const productions = uniqueBy(scenes, scene => scene.productionId);
  const searchTerm = search.trim().toLocaleLowerCase(language);
  function matchesSearch(scene: Pick<Scene, 'productionName' | 'name' | 'venueName'>) {
    return `${scene.productionName} ${scene.name} ${scene.venueName}`.toLocaleLowerCase(language).includes(searchTerm);
  }
  const visibleCount = scenes.filter(scene => (!productionFilter || scene.productionId === productionFilter) && matchesSearch(scene)).length;
  const destinationStatus = needsDestination && !destVenue && (destinationFailed
    ? <p role="alert">{t('Could not load the destination venue.', 'Die Zielspielstätte konnte nicht geladen werden.')}{' '}
      <button type="button" className="quiet" onClick={() => setDestinationAttempt(value => value + 1)}>{t('Try again', 'Erneut versuchen')}</button></p>
    : <p role="status">{t('Loading destination venue …', 'Zielspielstätte wird geladen …')}</p>);
  const venues = availableVenues.map(item => ({ venueId: item.id, venueVersionId: item.venueVersionId, venueName: item.name }));
  if (copying && !venues.some(item => item.venueVersionId === copying.source.venueVersionId)) {
    venues.unshift({ venueId: copying.source.venueId, venueVersionId: copying.source.venueVersionId, venueName: t(`${copying.source.venueName} (source layout revision)`, `${copying.source.venueName} (Fassung der Quellszene)`) });
  }
  const destSurfaces = [
    { id: AUDIENCE_FLOOR_ID, label: t('Audience floor', 'Zuschauerboden') },
    ...(destVenue?.platforms ?? []).map(platform => ({ id: platform.id, label: platform.label })),
  ];
  const currentProduction = productions.find(item => item.productionId === productionFilter);
  useDocumentTab(location.page === 'adaptations' && currentProduction ? currentProduction.productionName : undefined,
    t('Compare venues', 'Spielstätten vergleichen'), true);
  if (sceneId && documentError) return <section className="plans">
    <a href={workspaceHash(productionLocation(location.productionId ?? ''))}>{t('Back to production', 'Zur Produktion')}</a>
    <p role="alert">{t('Could not load the stage layout.', 'Das Bühnenbild konnte nicht geladen werden.')}</p>
    <button type="button" onClick={() => retryOpen.current?.()}>{t('Try again', 'Erneut versuchen')}</button>
  </section>;
  if (opened && opened.scene.id === sceneId && opened.scene.productionId === productionId) return <><Editor workbench key={`${opened.scene.id}:${!!opened.writer}`} initial={opened.scene} workspaceId={me.workspace.id} readOnly={readOnly || !opened.writer} canRename={!readOnly} onDirty={onDirty} onClose={leave} onSaved={recordEdit}
    onRequestEditing={readOnly ? undefined : () => retryOpen.current?.()} />{error && <p role="alert">{error}</p>}</>;
  const privateLink = productionId && !ProductionDemo ? privateProductionLink(productionId) : undefined;
  const productionNavItems: NavStripItem[] = productionId && currentProduction ? [
    ...productionSections
      .filter(item => item.page !== 'planning' || !!ProductionDemo)
      .map(({ english, german, page }) => ({
        key: page ?? 'layouts',
        href: workspaceHash({ section: 'plans', workbench: true, productionId: location.productionId, page }),
        label: t(english, german),
        current: page === location.page,
      })),
    ...(privateLink ? [{
      key: 'private-planning',
      href: privateLink,
      label: t('Production planning', 'Produktionsplanung'),
      rel: 'noreferrer',
    }] : []),
  ] : [];
  const productionNavigation = productionNavItems.length > 0 && (
    <ScrollableNavStrip
      items={productionNavItems}
      navClassName="production-navigation"
      ariaLabel={t('Production', 'Produktion')}
      moreLabel={t('All production sections', 'Alle Produktionsbereiche')}
    />
  );
  if (location.page === 'crew' && currentProduction) return <section className="plans crew-page">
    <nav className="crew-destinations" aria-label={t('Crew navigation', 'Crew-Navigation')}>
      <a href="#/next/productions">{t('Productions', 'Produktionen')}</a>
      <a href={workspaceHash(productionLocation(location.productionId))}>{t('Production overview', 'Produktionsübersicht')}</a>
    </nav>
    <h2>{currentProduction.productionName}</h2>
    <CrewWorkspace workspaceId={me.workspace.id} productionId={location.productionId}
      scenes={scopedScenes} sceneId={location.crewSceneId} canEdit={!readOnly} />
  </section>;
  if (location.page && currentProduction) return <section className="plans">
    <a href="#/next/productions">{t('All productions', 'Alle Produktionen')}</a>
    <h2>{currentProduction.productionName}</h2>
    {productionNavigation}
    {location.page === 'management'
      ? <Suspense fallback={<p role="status">{t('Loading…', 'Wird geladen …')}</p>}>
          <Management me={me} productionId={location.productionId} tab={location.tab ?? 'overview'} focusId={location.focusId} />
        </Suspense>
      : location.page === 'planning' && ProductionDemo
      ? <Suspense fallback={<p role="status">{t('Loading production plan…', 'Produktionsplanung wird geladen …')}</p>}>
          <ProductionDemo key={location.productionId} productionId={location.productionId}
            name={currentProduction.productionName} venues={availableVenues} scenes={scopedScenes} />
        </Suspense>
      : location.page === 'documents'
      ? <ProductionDocuments key={location.productionId} workspaceId={me.workspace.id} productionId={location.productionId}
          scenes={scopedScenes} canIssue={can(me.workspace.role, 'exports')} onDirty={onDirty} />
      : <ProductionReview key={`${location.productionId}:${location.page}`} workspaceId={me.workspace.id}
          scenes={scopedScenes} compare={location.page === 'adaptations'} />}
  </section>;
  if (sceneId) return <p className="loading" role="status">{t('Loading stage layout …', 'Bühnenbild wird geladen …')}</p>;
  return <section className="plans" onChangeCapture={event => {
    if (event.target instanceof HTMLElement && event.target.closest('form.create-plan')) onDirty(true);
  }}><div className="section-heading production-page-heading">
    {productionId && <a href="#/next/productions">{t('All productions', 'Alle Produktionen')}</a>}
    <div><h2>{currentProduction?.productionName ?? t('Productions', 'Produktionen')}</h2>
      {!productionId && <p className="muted">{t('Open a production to work on its stage layouts, venues, and crew documents.', 'Öffnen Sie eine Produktion für Bühnenbilder, Spielstätten und Crew-Dokumente.')}</p>}</div>
    {!readOnly && !editingForm && !productionId && <button onClick={startCreatingProduction} disabled={busy}><ToolIcon name="plus" />{t('New production', 'Neue Produktion')}</button>}</div>
    {productionNavigation}
    {!editingForm && !search && recentScenes.length > 0 && <section className="workbench-recent" aria-label={t('Recently edited', 'Zuletzt bearbeitet')}>
      <h3>{t('Recently edited', 'Zuletzt bearbeitet')}</h3>
      <ul>{recentScenes.map(scene => <li key={scene.id}>
        <a href={workspaceHash(sceneLocation(scene))}>{scene.name} · {scene.venueName}</a>
        {!productionId && <span>{scene.productionName}</span>}
      </li>)}</ul>
    </section>}
    {productionId && !currentProduction && !busy && !error && <p role="status">{t('Production not found.', 'Produktion nicht gefunden.')}</p>}
    {error && <div className="error" role="alert">{error} <button className="quiet" onClick={() => setAttempt(value => value + 1)} disabled={busy}>{t('Reload overview', 'Übersicht neu laden')}</button></div>}
    {creating && <form className="create-plan" onSubmit={event => void create(event)}><fieldset disabled={busy}>
      <h3>{t('Create production', 'Produktion anlegen')}</h3><p className="muted">{t('Choose an existing venue or create a new space.', 'Wählen Sie eine vorhandene Spielstätte oder legen Sie einen neuen Raum an.')}</p>
      <label htmlFor="production-name">{t('Production', 'Produktion')}</label><input id="production-name" name="productionName" required maxLength={120} />
      <label htmlFor="existing-venue">{t('Existing venue', 'Vorhandene Spielstätte')}</label><select id="existing-venue" value={selectedVenueVersion} onChange={event => setSelectedVenueVersion(event.target.value)}><option value="">{t('Create new venue', 'Neue Spielstätte anlegen')}</option>{availableVenues.map(item => <option key={item.id} value={item.venueVersionId}>{item.name}</option>)}</select>
      {!selectedVenueVersion && <><label htmlFor="venue-name">{t('Venue', 'Spielstätte')}</label><input id="venue-name" name="venueName" required maxLength={120} /></>}
      <label htmlFor="scene-name">{t('Stage layout', 'Bühnenbild')}</label><input id="scene-name" name="sceneName" defaultValue={t('Stage layout 1', 'Bühnenbild 1')} required maxLength={120} />
      {!selectedVenueVersion && <div className="numeric-fields"><div><label htmlFor="venue-width">{t('Venue width (mm)', 'Spielstättenbreite (mm)')}</label><input id="venue-width" name="width" type="number" min="1" max="100000" step="any" required /></div><div><label htmlFor="venue-depth">{t('Venue depth (mm)', 'Spielstättentiefe (mm)')}</label><input id="venue-depth" name="depth" type="number" min="1" max="100000" step="any" required /></div></div>}
      <div className="form-actions"><button type="submit">{t('Create production', 'Produktion anlegen')}</button><button className="quiet" type="button" onClick={() => { setCreating(false); setSelectedVenueVersion(''); }}>{t('Cancel', 'Abbrechen')}</button></div>
    </fieldset></form>}
    {addingScene && <form className="create-plan" onSubmit={event => void createBlankScene(event)}><fieldset disabled={busy}>
      <h3>{t('New stage layout', 'Neues Bühnenbild')}</h3>
      <p className="muted">{t(`${addingScene.productionName} · ${addingScene.venueName}. The new stage layout starts empty.`, `${addingScene.productionName} · ${addingScene.venueName}. Das neue Bühnenbild beginnt ohne Anordnung.`)}</p>
      <label htmlFor="blank-scene-name">{t('Stage layout', 'Bühnenbild')}</label>
      <input id="blank-scene-name" name="sceneName" required maxLength={120} autoFocus />
      <div className="form-actions"><button type="submit">{t('Create stage layout', 'Bühnenbild anlegen')}</button>
        <button className="quiet" type="button" onClick={() => setAddingScene(undefined)}>{t('Cancel', 'Abbrechen')}</button></div>
    </fieldset></form>}
    {addingVenue && <form className="create-plan" onSubmit={event => void createBlankScene(event)}><fieldset disabled={busy}>
      <h3>{t('Add venue', 'Weitere Spielstätte')}</h3>
      <p className="muted">{t(`${addingVenue.productionName}. Choose an existing venue for the new empty stage layout.`, `${addingVenue.productionName}. Wählen Sie eine vorhandene Spielstätte für ein neues leeres Bühnenbild.`)}</p>
      <label htmlFor="add-venue-version">{t('Venue', 'Spielstätte')}</label>
      <select id="add-venue-version" name="venueVersionId" required defaultValue={availableVenues[0]?.venueVersionId ?? ''}>
        {availableVenues.map(item => <option key={item.id} value={item.venueVersionId}>{item.name}</option>)}
      </select>
      <label htmlFor="add-venue-scene-name">{t('Stage layout', 'Bühnenbild')}</label>
      <input id="add-venue-scene-name" name="sceneName" defaultValue={t('Stage layout 1', 'Bühnenbild 1')} required maxLength={120} />
      <div className="form-actions"><button type="submit">{t('Create stage layout', 'Bühnenbild anlegen')}</button>
        <button className="quiet" type="button" onClick={() => setAddingVenue(undefined)}>{t('Cancel', 'Abbrechen')}</button></div>
    </fieldset></form>}
    {copying && <form className="create-plan" onSubmit={event => void copy(event)}><fieldset disabled={busy}>
      <h3>{t('Create venue adaptation', 'Spielstättenanpassung anlegen')}</h3>
      <p className="muted">{t('Only movable parts are copied. Stock panel assignments are cleared. The destination keeps its outline, permanent fixtures and constraints. The source is read-only and requires no edit access.', 'Nur bewegliche Teile werden übernommen. Plattenzuweisungen entfallen. Die Zielspielstätte behält Umriss, permanente Einrichtungen und Vorgaben. Die Quelle wird nur gelesen, eine Bearbeitungsberechtigung dort ist nicht nötig.')}</p>
      <label htmlFor="copy-production">{t('Destination production', 'Zielproduktion')}</label>
      <select id="copy-production" name="productionId" required defaultValue={copying.source.productionId}>
        {productions.map(item => <option key={item.productionId} value={item.productionId}>{item.productionName}</option>)}
      </select>
      <label htmlFor="copy-venue">{t('Destination venue', 'Zielspielstätte')}</label>
      <select id="copy-venue" name="venueVersionId" required value={destinationVersion}
        onChange={event => setDestinationVersion(event.target.value)}>
        {venues.map(item => <option key={item.venueVersionId} value={item.venueVersionId}>{item.venueName}</option>)}
      </select>
      {destinationStatus}
      <label htmlFor="copy-scene-name">{t('Stage layout', 'Bühnenbild')}</label>
      <input id="copy-scene-name" name="sceneName" defaultValue={copiedSceneName(copying.source.name, t(' (Copy)', ' (Kopie)'))} required maxLength={120} />
      {copying.source.venue.platforms && copying.source.venue.platforms.length > 0 && <>
        <h4>{t('Map support surfaces', 'Auflageflächen zuordnen')}</h4>
        <p className="muted">{t('Copied parts keep their relative positions. Select new support surfaces in the destination venue for any parts without a mapping.', 'Übertragene Teile behalten ihre relative Anordnung. Nicht zugeordnete Auflageflächen müssen in der Zielspielstätte neu gewählt werden.')}</p>
        {copying.source.venue.platforms.map(platform => <div key={platform.id}>
          <label htmlFor={`copy-surface-${platform.id}`}>{t(`Map “${platform.label}”`, `„${platform.label}“ zuordnen`)}</label>
          <select key={destinationVersion} id={`copy-surface-${platform.id}`} name={`surface-${platform.id}`} defaultValue="">
            <option value="">{t('Leave unmapped', 'Nicht zuordnen')}</option>
            {destSurfaces.map(surface => <option key={surface.id} value={surface.id}>{surface.label}</option>)}
          </select>
        </div>)}
      </>}
      <div className="form-actions"><button type="submit" disabled={!destVenue}>{t('Create as venue adaptation', 'Als Spielstättenanpassung anlegen')}</button>
        <button className="quiet" type="button" onClick={() => setCopying(undefined)}>{t('Cancel', 'Abbrechen')}</button></div>
    </fieldset></form>}
    {capturing && <form className="create-plan" onSubmit={event => void capture(event)}><fieldset disabled={busy}>
      <h3>{t('Save stage layout template', 'Bühnenbildvorlage speichern')}</h3>
      <p className="muted">{t('A stage layout template is an independent, read-only copy of the layout. Later changes to the source do not affect it. No edit access is needed for the source.', 'Die Bühnenbildvorlage ist eine unabhängige, schreibgeschützte Kopie der Anordnung. Spätere Änderungen an der Quelle ändern sie nicht. Die Quelle wird nur gelesen, eine Bearbeitungsberechtigung dort ist nicht nötig.')}</p>
      <label htmlFor="template-name">{t('Stage layout template name', 'Name der Bühnenbildvorlage')}</label>
      <input id="template-name" name="name" defaultValue={capturing.name} required maxLength={120} />
      <div className="form-actions"><button type="submit">{t('Save stage layout template', 'Bühnenbildvorlage speichern')}</button>
        <button className="quiet" type="button" onClick={() => setCapturing(undefined)}>{t('Cancel', 'Abbrechen')}</button></div>
    </fieldset></form>}
    {instantiating && <form className="create-plan" onSubmit={event => void instantiate(event)}><fieldset disabled={busy}>
      <h3>{t('Add stage layout template to production', 'Bühnenbildvorlage in Produktion einfügen')}</h3>
      <p className="muted">{t('This creates an independent, editable copy. Stock panel assignments are cleared. The destination provides the outline, permanent fixtures and constraints. The template is unchanged.', 'Es entsteht eine unabhängige, bearbeitbare Kopie. Plattenzuweisungen entfallen. Die Zielspielstätte liefert Umriss, permanente Einrichtungen und Vorgaben. Die Bühnenbildvorlage bleibt unverändert.')}</p>
      <label htmlFor="template-production">{t('Destination production', 'Zielproduktion')}</label>
      <select id="template-production" name="productionId" required defaultValue={productionId ?? productions[0]?.productionId}>
        {productions.map(item => <option key={item.productionId} value={item.productionId}>{item.productionName}</option>)}
      </select>
      <label htmlFor="template-venue">{t('Destination venue', 'Zielspielstätte')}</label>
      <select id="template-venue" name="venueVersionId" required value={destinationVersion}
        onChange={event => setDestinationVersion(event.target.value)}>
        {venues.map(item => <option key={item.venueVersionId} value={item.venueVersionId}>{item.venueName}</option>)}
      </select>
      {destinationStatus}
      <label htmlFor="template-scene-name">{t('Stage layout', 'Bühnenbild')}</label>
      <input id="template-scene-name" name="sceneName" defaultValue={instantiating.template.name} required maxLength={120} />
      {instantiating.template.sourceSurfaces.length > 0 && <>
        <h4>{t('Map support surfaces', 'Auflageflächen zuordnen')}</h4>
        <p className="muted">{t('Copied parts keep their relative positions. Select new support surfaces in the destination venue for any parts without a mapping.', 'Übertragene Teile behalten ihre relative Anordnung. Nicht zugeordnete Auflageflächen müssen in der Zielspielstätte neu gewählt werden.')}</p>
        {instantiating.template.sourceSurfaces.map(surface => <div key={surface.id}>
          <label htmlFor={`template-surface-${surface.id}`}>{t(`Map “${surface.label}”`, `„${surface.label}“ zuordnen`)}</label>
          <select key={destinationVersion} id={`template-surface-${surface.id}`} name={`surface-${surface.id}`} defaultValue="">
            <option value="">{t('Leave unmapped', 'Nicht zuordnen')}</option>
            {destSurfaces.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </div>)}
      </>}
      <div className="form-actions"><button type="submit" disabled={!destVenue}>{t('Add stage layout template', 'Bühnenbildvorlage einfügen')}</button>
        <button className="quiet" type="button" onClick={() => setInstantiating(undefined)}>{t('Cancel', 'Abbrechen')}</button></div>
    </fieldset></form>}
    {busy && <p role="status">{t('Loading stage layouts …', 'Bühnenbilder werden geladen …')}</p>}
    {!busy && !scenes.length && !editingForm && !error && <p className="muted">{t('There are no stage layouts yet.', 'Noch keine Bühnenbilder vorhanden.')}{!readOnly && t(' Create your first production with a venue and stage layout.', ' Legen Sie Ihre erste Produktion mit Spielstätte und Bühnenbild an.')}</p>}
    {scenes.length > 0 && <div className="production-browser" data-scoped={!!productionId}>
      <div className="overview-tools"><label htmlFor="scene-search">{t('Search productions and stage layouts', 'Produktionen & Bühnenbilder suchen')}<input id="scene-search" type="search" disabled={formOpen} value={search} onChange={event => setSearch(event.target.value)} placeholder={t('Production, stage layout or venue', 'Produktion, Bühnenbild oder Spielstätte')} /></label>
        <button type="button" className="quiet" aria-pressed={!productionFilter} onClick={() => { if (productionId) selectProduction(''); else setSearch(''); }}>{t(`All productions (${productions.length})`, `Alle Produktionen (${productions.length})`)}</button></div>
      <div className="production-gallery" aria-label={t('Choose a production', 'Produktionen auswählen')}>{productions.map(production => {
        const items = scenes.filter(scene => scene.productionId === production.productionId);
        const venueCount = new Set(items.map(scene => scene.venueId)).size;
        return <button key={production.productionId} type="button" className="quiet production-tile" aria-pressed={productionFilter === production.productionId} onClick={() => selectProduction(productionFilter === production.productionId ? '' : production.productionId)}>
          {production.preview && <PlanPreview preview={production.preview} label={t(`Stage layout for ${production.productionName}`, `Bühnenbild ${production.productionName}`)} />}
          <strong>{production.productionName}<ToolIcon name="forward" /></strong><span>{t(`${items.length} ${items.length === 1 ? 'stage layout' : 'stage layouts'} · ${venueCount} ${venueCount === 1 ? 'venue' : 'venues'}`,
            `${items.length} Bühnenbilder · ${venueCount} Spielstätten`)}</span>
        </button>;
      })}</div>
      <p className="muted" role="status">{t(`${visibleCount} ${visibleCount === 1 ? 'stage layout' : 'stage layouts'} found`, `${visibleCount} Bühnenbilder gefunden`)}</p>
    </div>}
    <div className={`production-details${productionFilter ? ' focused' : ''}`}>{productions.filter(item => (!productionFilter || item.productionId === productionFilter) && scenes.some(scene => scene.productionId === item.productionId && matchesSearch(scene))).map(item => {
      const productionScenes = scenes.filter(scene => scene.productionId === item.productionId);
      const venueNames = uniqueBy(productionScenes, scene => scene.venueId);
      return <section className="production-block" key={item.productionId} aria-label={t(`Production ${item.productionName}`, `Produktion ${item.productionName}`)}>
        <div className="section-heading">
          {!productionId && <h2>{item.productionName}</h2>}
          {!readOnly && !editingForm && availableVenues.length > 0 && <button className="quiet" type="button" onClick={() => { dismissForms(); setAddingVenue({ productionId: item.productionId, productionName: item.productionName }); }} disabled={busy}>{t('Add venue', 'Weitere Spielstätte')}</button>}
          {!readOnly && !editingForm && <button className="quiet" type="button" disabled={busy} onClick={() => { dismissForms(); setRenaming({ kind: 'production', id: item.productionId }); }}>{t('Rename', 'Umbenennen')}</button>}
        </div>
        {renaming?.kind === 'production' && renaming.id === item.productionId && <form className="create-plan" onSubmit={event => void rename(event)}>
          <label htmlFor={`rename-production-${item.productionId}`}>{t('New name', 'Neuer Name')}</label>
          <input id={`rename-production-${item.productionId}`} name="name" required maxLength={120} defaultValue={item.productionName} autoFocus />
          <div className="form-actions">
            <button type="submit" disabled={busy}>{t('Rename', 'Umbenennen')}</button>
            <button type="button" className="quiet" disabled={busy} onClick={() => setRenaming(undefined)}>{t('Cancel', 'Abbrechen')}</button>
          </div>
        </form>}
        {venueNames.map(venue => {
          const venueScenes = productionScenes.filter(scene => scene.venueId === venue.venueId && matchesSearch(scene));
          if (!venueScenes.length) return null;
          return <div className="venue-block" key={venue.venueId}>
            <div className="section-heading venue-block-heading">
              <h3 className="venue-block-title">{t(`Venue · ${venue.venueName}`, `Spielstätte · ${venue.venueName}`)}</h3>
              {!readOnly && !editingForm && <button className="quiet" type="button" onClick={() => { dismissForms(); setAddingScene({ productionId: item.productionId, venueVersionId: venue.venueVersionId, productionName: item.productionName, venueName: venue.venueName }); }} disabled={busy}>{t('New stage layout', 'Neues Bühnenbild')}</button>}
            </div>
            <MaterialRequirements workspaceId={me.workspace.id} productionId={item.productionId} venueId={venue.venueId}
              revisionKey={productionScenes.filter(scene => scene.venueId === venue.venueId).map(scene => scene.id).join(',')} />
            <div className="scene-list">{venueScenes.map(scene => <div className="scene-card" key={scene.id}>
              <button className="quiet scene-open" aria-labelledby={`scene-open-${scene.id}`} onClick={() => writeWorkspaceLocation(sceneLocation(scene))} disabled={busy}>
                {scene.preview && <PlanPreview preview={scene.preview} label={t(`Floor plan for ${scene.name}`, `Grundriss ${scene.name}`)} />}
                <span className="scene-open-copy" id={`scene-open-${scene.id}`}>
                  <span className="sr-only">{scene.productionName} · </span>
                  <strong>{scene.name}</strong>
                  <span>{scene.venueName}</span>
                  <span>{scene.venueUpdateAvailable ? t('Update available · ', 'Aktualisierung verfügbar · ') : ''}{scene.lease ? t(`Being edited by ${scene.lease.holderName}`, `Bearbeitung durch ${scene.lease.holderName}`) : t('Open stage layout', 'Bühnenbild öffnen')} →</span>
                </span>
              </button>
              {!readOnly && !editingForm && scene.venueUpdateAvailable && <button className="quiet" type="button" onClick={() => void applyVenue(scene.id)} disabled={busy}>{t('Apply venue revision', 'Spielstättenfassung übernehmen')}</button>}
              {!readOnly && !editingForm && <button className="quiet" type="button" onClick={() => void duplicate(scene)} disabled={busy}>{t('Duplicate stage layout', 'Bühnenbild duplizieren')}</button>}
              {!readOnly && !editingForm && <button className="quiet" type="button" disabled={busy} onClick={() => { dismissForms(); setRenaming({ kind: 'scene', id: scene.id }); }}>{t('Rename', 'Umbenennen')}</button>}
              {!readOnly && renaming?.kind === 'scene' && renaming.id === scene.id && <form className="create-plan" onSubmit={event => void rename(event)}>
                <label htmlFor={`rename-scene-${scene.id}`}>{t('New name', 'Neuer Name')}</label>
                <input id={`rename-scene-${scene.id}`} name="name" required maxLength={120} defaultValue={scene.name} autoFocus />
                <div className="form-actions">
                  <button type="submit" disabled={busy}>{t('Rename', 'Umbenennen')}</button>
                  <button type="button" className="quiet" disabled={busy} onClick={() => setRenaming(undefined)}>{t('Cancel', 'Abbrechen')}</button>
                </div>
              </form>}
              {!readOnly && !editingForm && <details className="scene-actions">
                <summary>{t('More actions', 'Weitere Aktionen')}</summary>
                <button className="quiet" type="button" onClick={() => void startCopy(scene.id)} disabled={busy}>{t('Copy to another venue', 'In andere Spielstätte kopieren')}</button>
                <button className="quiet" type="button" onClick={() => { dismissForms(); setCapturing({ id: scene.id, name: scene.name }); }} disabled={busy}>{t('Save as stage layout template', 'Als Bühnenbildvorlage speichern')}</button>
                <button className="quiet" type="button" onClick={() => void removeScene(scene.id, `${scene.productionName} · ${scene.name}`)} disabled={busy}>{t('Delete', 'Löschen')}</button>
              </details>}
            </div>)}</div>
          </div>;
        })}
      </section>;
    })}
    </div>
    <div className="section-heading"><h2>{t('Stage layout templates', 'Bühnenbildvorlagen')}</h2></div>
    {!busy && !templates.length && !capturing && !instantiating && !error && <p className="muted">{t('There are no stage layout templates yet.', 'Noch keine Bühnenbildvorlagen vorhanden.')}{!readOnly && t(' Save a stage layout as a read-only template.', ' Speichern Sie ein Bühnenbild als schreibgeschützte Bühnenbildvorlage.')}</p>}
    <div className="scene-list">{templates.map(template => <div className="scene-card" key={template.id}>
      <div className="scene-open"><strong>{template.name}</strong><span>{t('Read-only', 'schreibgeschützt')}</span></div>
      {!readOnly && renaming?.kind === 'template' && renaming.id === template.id && <form className="create-plan" onSubmit={event => void rename(event)}>
        <label htmlFor={`rename-template-${template.id}`}>{t('New name', 'Neuer Name')}</label>
        <input id={`rename-template-${template.id}`} name="name" required maxLength={120} defaultValue={template.name} autoFocus />
        <div className="form-actions">
          <button type="submit" disabled={busy}>{t('Rename', 'Umbenennen')}</button>
          <button type="button" className="quiet" disabled={busy} onClick={() => setRenaming(undefined)}>{t('Cancel', 'Abbrechen')}</button>
        </div>
      </form>}
      {!readOnly && !editingForm && <button className="quiet" type="button" onClick={() => void startInstantiate(template.id)} disabled={busy}>{t('Add to production', 'In Produktion einfügen')}</button>}
      {!readOnly && !editingForm && <button className="quiet" type="button" disabled={busy} onClick={() => { dismissForms(); setRenaming({ kind: 'template', id: template.id }); }}>{t('Rename', 'Umbenennen')}</button>}
      {!readOnly && !editingForm && <button className="quiet" type="button" onClick={() => void removeTemplate(template.id, template.name)} disabled={busy}>{t('Delete', 'Löschen')}</button>}
    </div>)}</div>
  </section>;
}
