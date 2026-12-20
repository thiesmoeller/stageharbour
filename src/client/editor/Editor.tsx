import { TouchPlanHelp, TouchToolActions } from './TouchToolActions.js';
import { HistoryButtons } from './HistoryButtons.js';
import { usePlanGestures } from './usePlanGestures.js';
import { angleText, snapNotice, snapStatusText } from './snapText.js';
import { useLocale } from '../i18n.js';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import { z } from 'zod';
import { ApiError, request } from '../api.js';
import { askPrompt } from '../ConfirmDialog.js';
import { listStockCounts, listStockItems } from '../partsApi.js';
import type { StockItem } from '../../shared/parts/catalog.js';
import { isHingeConnectable } from '../../shared/parts/definition.js';
import { STARTER_PART_IDS } from '../../shared/parts/starter/index.js';
import { canonicalPartCategory } from '../../shared/parts/starter/names.js';
import { supportingSurfaces } from '../../shared/levels.js';
import { history, redo, undo } from '../../shared/history.js';
import type { Asset } from '../../shared/assets.js';
import {
  DEFAULT_HINGES_PER_JOINT, DEFAULT_JOINT_HARDWARE, DEFAULT_JOINT_HINGE_VARIANT,
  layoutObjectSchema, renameSceneSchema, type Joint, type Layout, type LayoutObject, type Scene, type VenueGeometry,
} from '../../shared/layout.js';
import { newPlaceholder } from '../../shared/placeholders.js';
import { layoutSupportOptions, resolveLayoutObjectDetails, type ResolvedLayoutObject } from '../../shared/layoutObjects.js';
import { overlappingResolvedObjectIds } from '../../shared/overlap.js';
import { planRotationAt, type SnapGuide } from '../../shared/snapping.js';
import { paintObjectFace, selectionPivot } from '../../shared/editing.js';
import { objectSnapShapes, transformLayoutGesture, type GestureConnection, type TransformOperation } from '../../shared/plannerTransforms.js';
import { resizedScene, sceneResizeDocument } from '../../shared/sceneResize.js';
import { clipboardPivot, copySelection, cutSelection, pasteClipboard, removeSelection, type ClipboardMember, type LayoutClipboard } from '../../shared/clipboard.js';
import { canFormGroup, formGroup, groupContaining, ungroup } from '../../shared/groups.js';
import { membersInBounds, normalizeBounds } from '../../shared/selection.js';
import { defaultPlanDisplay, type PlanDisplayOptions } from '../../shared/planDisplay.js';
import { useStageDocument } from '../workbench/stageDocument.js';
import { ObjectList } from '../workbench/ObjectList.js';
import { inventoryOf, sceneLists } from '../../shared/partLists.js';
import { SpatialFocusRestore, SpatialSplitOptions, SpatialViewportToggle, SpatialViewOptions, useSpatialPresentation, useSpatialSplit } from '../workbench/SpatialPresentation.js';
import { projectSceneIssues } from '../workbench/sceneIssues.js';
import { SceneIssueList } from '../workbench/SceneIssueList.js';
import { previewPartPlacement } from '../workbench/placement.js';
import { isTypingTarget, modalOwnsKeyboard } from '../keyboard.js';
import { documentSlot, useDocumentMemory } from '../workbench/documentMemory.js';
import { useDocumentTab } from '../workbench/DocumentTabs.js';
import { CommandButton, CommandPalette } from '../workbench/CommandPalette.js';
import { dispatchCommand, historyCommands, type WorkbenchCommand } from '../workbench/commands.js';
import { CommandContextMenu, useCommandContextMenu } from '../workbench/CommandContextMenu.js';
import { workbenchEditShortcut } from './interactionKeys.js';
import { EditorDock, EditorDockContext, readWorkspacePreference, useEditorDock, writeWorkspacePreference } from './EditorDock.js';
import { EditorMenu } from './EditorMenu.js';
import { EditorMenuBar } from './EditorMenuBar.js';
import { PlanDisplayToggles } from './PlanDisplayToggles.js';
import { PlanJoints, PlanObjects, PlanVenue } from './PlanDrawingLayers.js';
import { PlaceholderLayer } from './PlaceholderLayer.js';
import { RequisitenPanel, useWorkspaceAssets } from './RequisitenPanel.js';
import { GroupInspector } from './GroupInspector.js';
import { InsertionCatalogue, insertChoices, type InsertChoice } from '../workbench/InsertionCatalogue.js';
import { StockBatchPanel } from '../workbench/StockBatchPanel.js';
import { PartInspector } from './PartInspector.js';
import { StageView } from './StageView.js';
import { InfrastructureMarks, VenuePanel } from './VenuePanel.js';
import { PlatformLayer } from './PlatformLayer.js';
import { CableRunMarks, CableRunsPanel } from './CableRuns.js';
import { CurtainMarks, OverheadMarks, TrussMarks } from './VenueOverhead.js';
import { KeepClearMarks } from './KeepClearZones.js';
import { AlignmentGuides, CentrelineMark, SnapToggle } from './SnapGuides.js';
import { RotationHandle } from './RotationHandle.js';
import { navigatePlan } from './planNavigation.js';
import { useViewportWheel } from './viewportWheel.js';
import { useEditorMediaQuery, useNarrowEditor, useTouchControls } from './useNarrowEditor.js';
import { SpatialPreferenceScope } from '../workbench/spatialPreferenceScope.js';
import type { StageEditing } from './StageEditing.js';
import { localCapabilities } from '../local/mode.js';
import { scopedStorageKey } from '../local/storageScope.js';
import { MeasureLayer } from './MeasureLayer.js';
import { DimensionLayer } from './DimensionLayer.js';
import { RecipientDocumentWorkspace } from './RecipientDocumentWorkspace.js';
import { downloadExchangeFile } from './exchangeDownload.js';
import type { ExchangeFormat } from '../../shared/exchange/formats.js';
import { SurfaceRegistryPanel } from './SurfaceRegistryPanel.js';
import { SurfaceRegistryProvider } from './SurfaceRegistryContext.js';
import { ToolIcon } from './ToolIcon.js';
import { useEditingLease } from './useEditingLease.js';
import { useLayoutParts } from './useLayoutParts.js';
import { adjustPendingCount, usePendingApplyForm } from './usePendingApplyForm.js';
import { effectiveCurtains, effectiveVenueDoorOpen, setCurtainOpenPercent, setVenueDoorOpenPercent, venueDooredWalls } from '../../shared/venueFixtures.js';
import { dimensionFromPlacement, dimensionSnapPoints, dimensionValue, nearestSnap, resolveDimension, type SnapAnchor } from '../../shared/dimensions.js';
import { insertCableRunVertex, nearestCableRunInsert, newCableRun, removeCableRunVertex, setCableRunVertex } from '../../shared/infrastructure.js';
import type { PlanPoint } from '../../shared/venue.js';
import { FeedbackButton, useFeedbackAdapter } from '../feedback/Feedback.js';
import { captureWorkView } from '../feedback/capture.js';
import { recordFeedbackActivity } from '../feedback/activity.js';
import type { StageCaptureHandle } from './StageCapture.js';

const saveLabels = {
  saved: ['Saved', 'Gespeichert'],
  pending: ['Changes pending…', 'Änderungen ausstehend …'],
  saving: ['Saving…', 'Speichert …'],
  failed: ['Save failed', 'Speichern fehlgeschlagen'],
  conflict: ['A newer revision is available', 'Neuere Fassung vorhanden'],
} as const;

type ViewMode = 'plan' | 'stage' | 'split';
const SCENE_TASKS = ['Bühnenbild', 'Technik', 'Licht', 'Bestand', 'Prüfung'] as const;
type SceneTask = typeof SCENE_TASKS[number];
const PLACEMENT_KEYS = new Map([
  ['ArrowLeft', { x: -1, y: 0 }], ['ArrowRight', { x: 1, y: 0 }],
  ['ArrowUp', { x: 0, y: 1 }], ['ArrowDown', { x: 0, y: -1 }],
]);
const sceneViewport = documentSlot<{
  mode: ViewMode; task: SceneTask; zoom: number; pan: { x: number; y: number }; snap: boolean; display: PlanDisplayOptions;
}>();
type Member = { kind: 'object'; id: string };
/** One pointer gesture in the plan: the layout it began from, what moves, and the latest snapped result. */
type PlanGesture = {
  start: Layout;
  resolved: readonly ResolvedLayoutObject[];
  members: Member[];
  point: { x: number; y: number };
  pivot: { x: number; y: number };
  operation: TransformOperation;
  latest: Layout;
  connection?: GestureConnection;
};
type ToolGroup = { category: string; choices: InsertChoice[] };
type VenueFixtureSelection = { kind: 'curtain' | 'door'; id: string };
type DimensionGesture = { a?: SnapAnchor; b?: SnapAnchor; cursor?: PlanPoint; hover?: SnapAnchor };
type ObjectPlacement = {
  start: Layout;
  latest: Layout;
  members: ClipboardMember[];
  origin: PlanPoint;
  consumed: boolean;
};

const PLAN_MARGIN_MM = 700;
const CATALOGUE_DRAG_TYPE = 'application/x-stageharbour-bauteil';
const VIEW_PREFERENCE = scopedStorageKey('stage-planner.editor.view');
const VIEW_LABELS: Record<ViewMode, string> = { plan: 'Grundriss', stage: 'Raumsicht', split: 'Geteilt' };
const ENGLISH_VIEWS: Record<ViewMode, string> = { plan: 'Floor plan', stage: '3D view', split: 'Split view' };
const ENGLISH_TASKS: Record<SceneTask, string> = { Bühnenbild: 'Stage layout', Technik: 'Technical', Licht: 'Lighting', Bestand: 'Inventory', Prüfung: 'Review' };
const CATEGORY_ORDER = ['Wände', 'Stützen', 'Podeste', 'Möbel', 'Requisite', 'Darsteller', 'Technik'];
const CATEGORY_ICONS: Record<string, Parameters<typeof ToolIcon>[0]['name']> = {
  Wände: 'wall', Stützen: 'brace', Podeste: 'platform', Möbel: 'table', Requisite: 'box', Darsteller: 'person', Technik: 'speaker',
};
/** The part a category offers first: the everyday one, not the alphabetically first. */
const PRIMARY_PARTS: string[] = [
  STARTER_PART_IDS.wall, STARTER_PART_IDS.brace, STARTER_PART_IDS.deck, STARTER_PART_IDS.audienceChair, STARTER_PART_IDS.table,
  STARTER_PART_IDS.box, STARTER_PART_IDS.mannequinMale, STARTER_PART_IDS.mannequinFemale,
  STARTER_PART_IDS.mannequinChild, STARTER_PART_IDS.person, STARTER_PART_IDS.speaker,
];
const choiceKey = (choice: InsertChoice) => `${choice.partId}:${choice.variant ?? ''}`;

function savedView(): ViewMode {
  try {
    const saved = window.localStorage.getItem(VIEW_PREFERENCE);
    return saved === 'plan' || saved === 'stage' || saved === 'split' ? saved : 'plan';
  } catch { return 'plan'; }
}

function withConnection(
  layout: Layout,
  moving: string,
  connection: GestureConnection | undefined,
  resolved: readonly ResolvedLayoutObject[],
): Layout {
  if (!connection) return layout;
  const movingItem = resolved.find(item => item.object.id === moving);
  const targetItem = resolved.find(item => item.object.id === connection.targetObject);
  const hingeCapable = (!movingItem || isHingeConnectable(movingItem.definition))
    && (!targetItem || isHingeConnectable(targetItem.definition));
  const movingConn = movingItem?.connectors.find(c => c.id === connection.moving);
  const targetConn = targetItem?.connectors.find(c => c.id === connection.target);
  const isHingeConnector = movingConn?.kind === 'hinge-edge' || targetConn?.kind === 'hinge-edge';
  if (isHingeConnector && !hingeCapable) return layout;
  const jointMeta = hingeCapable
    ? {
        hardware: DEFAULT_JOINT_HARDWARE,
        variant: DEFAULT_JOINT_HINGE_VARIANT,
        count: DEFAULT_HINGES_PER_JOINT,
      }
    : { count: 0 };
  const added: Joint[] = [{
    id: crypto.randomUUID(),
    a: { object: moving, connector: connection.moving },
    b: { object: connection.targetObject, connector: connection.target },
    ...jointMeta,
  }];
  // Special case: two walls placed back-to-back (180° opposed) align on both side edges — hinge both sides.
  if (isHingeConnector && hingeCapable && movingItem && targetItem) {
    const radA = (movingItem.object.rotation * Math.PI) / 180;
    const radB = (targetItem.object.rotation * Math.PI) / 180;
    const backDot = Math.sin(radA) * Math.sin(radB) + Math.cos(radA) * Math.cos(radB);
    if (backDot < -0.7) {
      const otherMoving = movingItem.connectors.find(c => c.path.length === 0 && c.kind === 'hinge-edge' && c.id !== connection.moving);
      const otherTarget = targetItem.connectors.find(c => c.path.length === 0 && c.kind === 'hinge-edge' && c.id !== connection.target);
      if (otherMoving && otherTarget) {
        const dist = Math.hypot(otherMoving.position.x - otherTarget.position.x, otherMoving.position.z - otherTarget.position.z);
        if (dist <= 100) {
          added.push({
            id: crypto.randomUUID(),
            a: { object: moving, connector: otherMoving.id },
            b: { object: connection.targetObject, connector: otherTarget.id },
            ...jointMeta,
          });
        }
      }
    }
  }
  const replaced = new Set(added.map(j => `${j.a.object}:${j.a.connector}`));
  return {
    ...layout,
    joints: [
      ...layout.joints.filter(joint => !replaced.has(`${joint.a.object}:${joint.a.connector}`)),
      ...added,
    ],
  };
}

function findBestHingeEndpoints(a: ResolvedLayoutObject, b: ResolvedLayoutObject): { aConn: string; bConn: string } {
  const aTop = a.connectors.filter(c => c.path.length === 0);
  const bTop = b.connectors.filter(c => c.path.length === 0);
  const aHinges = aTop.filter(c => c.kind === 'hinge-edge');
  const bHinges = bTop.filter(c => c.kind === 'hinge-edge');
  const aPool = aHinges.length && bHinges.length ? aHinges : aTop;
  const bPool = aHinges.length && bHinges.length ? bHinges : bTop;
  let bestDist = Infinity;
  let aConn = 'kulissenscharnier';
  let bConn = 'kulissenscharnier';
  for (const ca of aPool) {
    for (const cb of bPool) {
      if (ca.kind !== cb.kind) continue;
      const d = Math.hypot(ca.position.x - cb.position.x, ca.position.y - cb.position.y, ca.position.z - cb.position.z);
      if (d < bestDist) { bestDist = d; aConn = ca.id; bConn = cb.id; }
    }
  }
  return { aConn, bConn };
}

function pairHasJoint(joints: readonly Joint[], aId: string, bId: string): boolean {
  return joints.some(j =>
    (j.a.object === aId && j.b.object === bId) || (j.a.object === bId && j.b.object === aId),
  );
}

/** Order 2+ selected objects into a spatial nearest-neighbour chain and connect adjacent unconnected pairs. */
function connectHingeChain(
  layout: Layout,
  selected: readonly ResolvedLayoutObject[],
  variant = DEFAULT_JOINT_HINGE_VARIANT,
  count = DEFAULT_HINGES_PER_JOINT,
): { layout: Layout; added: number } {
  if (selected.length < 2) return { layout, added: 0 };
  const remaining = [...selected].sort((a, b) => a.object.x - b.object.x || a.object.y - b.object.y);
  const ordered: ResolvedLayoutObject[] = [remaining.shift()!];
  while (remaining.length) {
    const prev = ordered[ordered.length - 1]!;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i]!;
      const d = Math.hypot(cand.object.x - prev.object.x, cand.object.y - prev.object.y);
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    }
    ordered.push(remaining.splice(bestIdx, 1)[0]!);
  }
  const nextJoints = [...layout.joints];
  let added = 0;
  for (let i = 0; i < ordered.length - 1; i++) {
    const a = ordered[i]!;
    const b = ordered[i + 1]!;
    if (pairHasJoint(nextJoints, a.object.id, b.object.id)) continue;
    const { aConn, bConn } = findBestHingeEndpoints(a, b);
    nextJoints.push({
      id: crypto.randomUUID(),
      a: { object: a.object.id, connector: aConn },
      b: { object: b.object.id, connector: bConn },
      hardware: DEFAULT_JOINT_HARDWARE,
      variant,
      count,
    });
    added++;
  }
  return added > 0 ? { layout: { ...layout, joints: nextJoints }, added } : { layout, added: 0 };
}

type MarqueeState = {
  start: { x: number; y: number };
  current: { x: number; y: number };
  additive: boolean;
};

function stockAssignments(objects: Layout['objects'], exceptId: string) {
  const labels = new Map<string, string[]>();
  for (const object of objects) {
    if (object.id === exceptId || !object.stockItemId) continue;
    labels.set(object.stockItemId, [...labels.get(object.stockItemId) ?? [], object.label]);
  }
  return labels;
}

function uniqueRefs(layout: Layout) {
  return [...new Map(layout.objects.map(object => [`${object.part.id}@${object.part.revision}`, object.part])).values()];
}

export function Editor({ initial, workspaceId, readOnly: permissionReadOnly, canRename = false, onClose, onDirty, onSaved, onRequestEditing, workbench = false }: {
  initial: Scene;
  workspaceId: string;
  readOnly: boolean;
  canRename?: boolean;
  onClose: () => void;
  onDirty: (value: boolean) => void;
  onSaved: (sceneId: string) => void;
  onRequestEditing?: () => void;
  workbench?: boolean;
}) {
  const { t } = useLocale();
  const { state, setState, selectedIds, setSelectedIds, saver, saveState, transact } = useStageDocument(workspaceId, initial, workbench);
  const memory = useDocumentMemory(workbench);
  const rememberedView = sceneViewport.read(memory);
  const [preview, setPreview] = useState<Layout>();
  const shown = preview ?? state.present;
  const [clipboard, setClipboard] = useState<LayoutClipboard>();
  const [insertChoice, setInsertChoice] = useState<InsertChoice>();
  const [requisite, setRequisite] = useState<Asset>();
  const workspaceAssets = useWorkspaceAssets(workspaceId);
  const [stockItems, setStockItems] = useState<StockItem[]>([]);
  const [stockStatus, setStockStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [stockCounts, setStockCounts] = useState<Awaited<ReturnType<typeof listStockCounts>>>();
  const [stockAttempt, setStockAttempt] = useState(0);
  const [stageFrame, setStageFrame] = useState(0);
  const [sceneName, setSceneName] = useState(initial.name);
  const [venue, setVenue] = useState<VenueGeometry>(initial.venue);
  const [venueName, setVenueName] = useState(initial.venueName);
  const [venueVersionId, setVenueVersionId] = useState(initial.venueVersionId);
  const [venueUpdateAvailable, setVenueUpdateAvailable] = useState(!!initial.venueUpdateAvailable);
  const [venueOpen, setVenueOpen] = useState(false);
  const [venueDirty, setVenueDirty] = useState(false);
  const [exportsOpen, setExportsOpen] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(() => workbench ? rememberedView?.mode ?? 'plan' : savedView());
  const presentation = useSpatialPresentation(workbench, 'scene');
  const { focused } = presentation;
  const wideEditor = useEditorMediaQuery('(min-width: 1440px) and (min-height: 640px)');
  const spatialScope = useContext(SpatialPreferenceScope);
  const sideLibraryKey = `workbench-v3.${spatialScope}.scene.side-library-v1`;
  const [libraryBesideViewport, setLibraryBesideViewport] = useState(() => workbench && readWorkspacePreference(sideLibraryKey) === 'open');
  const sideLibraryOpen = workbench && wideEditor && libraryBesideViewport;
  const [issuesOpen, setIssuesOpen] = useState(() => rememberedView?.task === 'Prüfung');
  const [objectListOpen, setObjectListOpen] = useState(false);
  const objectListToggle = useRef<HTMLButtonElement>(null);
  const [task, setTask] = useState(() => rememberedView?.task ?? 'Bühnenbild');
  const [stageVisited, setStageVisited] = useState(false);
  const split = useSpatialSplit(workbench, 'scene');
  const narrowEditor = useNarrowEditor();
  const touch = useTouchControls();
  const view = split.view(viewMode, narrowEditor);
  function setView(mode: ViewMode) {
    split.setMaximized(undefined);
    setViewMode(mode);
  }
  useEffect(() => { if (workbench && view !== 'plan') setStageVisited(true); }, [view, workbench]);
  useEffect(() => { if (workbench) return; try { window.localStorage.setItem(VIEW_PREFERENCE, viewMode); } catch { /* private mode */ } }, [viewMode]);
  const [snapEnabled, setSnapEnabled] = useState(() => rememberedView?.snap ?? true);
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const [snapStatus, setSnapStatus] = useState<string>();
  const [helpOpen, setHelpOpen] = useState(false);
  const [lastUsed, setLastUsed] = useState<Record<string, string>>({});
  const [toolMenu, setToolMenu] = useState<{ category: string; left: number; top: number }>();
  const root = useRef<HTMLElement>(null);
  const [planDisplay, setPlanDisplay] = useState<PlanDisplayOptions>(() => rememberedView?.display ?? defaultPlanDisplay);
  const [viewZoom, setViewZoom] = useState(() => rememberedView?.zoom ?? 1);
  const [viewPan, setViewPan] = useState(() => rememberedView?.pan ?? { x: 0, y: 0 });
  useLayoutEffect(() => {
    sceneViewport.write(memory, { mode: viewMode, task, zoom: viewZoom, pan: viewPan, snap: snapEnabled, display: planDisplay });
  }, [memory, viewMode, task, viewZoom, viewPan, snapEnabled, planDisplay]);
  const [catalogMessage, setCatalogMessage] = useState('');
  const [pendingForms, setPendingForms] = useState(0);
  const [cablesOpen, setCablesOpen] = useState(false);
  const [cableDrawing, setCableDrawing] = useState<{ points: PlanPoint[]; cursor?: PlanPoint } | null>(null);
  const [selectedCableRunId, setSelectedCableRunId] = useState<string>();
  const [selectedCableVertex, setSelectedCableVertex] = useState<number>();
  const [dimensioning, setDimensioning] = useState<DimensionGesture | null>(null);
  const [selectedDimension, setSelectedDimension] = useState<string>();
  const [fixtureSelection, setFixtureSelection] = useState<VenueFixtureSelection>();
  const [placingGhost, setPlacingGhost] = useState(false);
  const lastPlanPoint = useRef<PlanPoint>({ x: initial.venue.width / 2, y: initial.venue.depth / 2 });
  const objectPlacement = useRef<ObjectPlacement | undefined>(undefined);
  const cableVertexDrag = useRef<{ runId: string; index: number; start: Layout; latest: Layout } | undefined>(undefined);
  const [recoveryMessage, setRecoveryMessage] = useState('');
  const [recovering, setRecovering] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const feedbackCapture = useRef<StageCaptureHandle | null>(null);
  const setFeedbackCapture = useCallback((handle: StageCaptureHandle | null) => { feedbackCapture.current = handle; }, []);
  const drag = useRef<PlanGesture | undefined>(undefined);
  const stageGesture = useRef<{ layout: Layout; members: Member[]; resolved: readonly ResolvedLayoutObject[] } | undefined>(undefined);
  const resizeGesture = useRef<Layout | undefined>(undefined);
  const panDrag = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | undefined>(undefined);
  const marquee = useRef<MarqueeState | undefined>(undefined);
  const [marqueePreview, setMarqueePreview] = useState<MarqueeState>();
  const dock = useEditorDock(workbench ? 'workbench-v3' : 'scene');
  useEffect(() => {
    if (workbench) writeWorkspacePreference(sideLibraryKey, libraryBesideViewport ? 'open' : 'closed');
  }, [workbench, sideLibraryKey, libraryBesideViewport]);
  const insertion = useRef<{ id: string; rotation: number }>(undefined);
  const catalogueDrag = useRef<InsertChoice>(undefined);
  const catalog = useLayoutParts(workspaceId, state.present);
  const supports = useMemo(() => supportingSurfaces(venue), [venue]);
  const supportOptionsForLayout = useMemo(() => layoutSupportOptions(venue), [venue]);
  const committedResolution = useMemo(
    () => resolveLayoutObjectDetails(state.present, catalog.index, supportOptionsForLayout),
    [state.present, catalog.index, supportOptionsForLayout],
  );
  const resolution = useMemo(
    () => shown === state.present ? committedResolution : resolveLayoutObjectDetails(shown, catalog.index, supportOptionsForLayout),
    [shown, state.present, committedResolution, catalog.index, supportOptionsForLayout],
  );
  const objects = resolution.objects;
  const selected = objects.find(object => object.object.id === selectedIds[0]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedMembers: Member[] = selectedIds.map(id => ({ kind: 'object' as const, id }));
  const snapShapes = useMemo(() => objectSnapShapes(objects), [objects]);
  const selectedGroup = selectedMembers[0] ? groupContaining(shown, selectedMembers[0]) : undefined;
  const overlapIds = useMemo(() => overlappingResolvedObjectIds(objects), [objects]);
  const committedObjects = committedResolution.objects;
  const stockReview = useMemo(() => {
    if (!workbench || stockStatus !== 'ready' || !stockCounts || catalog.loading) return undefined;
    return sceneLists({
      objects: committedObjects, context: catalog.index.context, stock: inventoryOf(stockItems, stockCounts),
      scene: { id: initial.id, name: sceneName }, joints: state.present.joints,
    }).stock;
  }, [workbench, stockStatus, stockCounts, stockItems, catalog.loading, catalog.index, committedObjects, initial.id, sceneName, state.present.joints]);
  const stockCheckFailed = workbench && stockStatus !== 'loading' && (stockStatus === 'failed' || !stockCounts);
  const stockWarnings = stockReview?.warnings;
  const warnings = useMemo(() => projectSceneIssues(venue, resolution, stockWarnings, catalog.error, stockCheckFailed),
    [venue, resolution, stockWarnings, catalog.error, stockCheckFailed]);
  const sceneCurtains = useMemo(() => effectiveCurtains(venue, shown), [venue, shown]);
  const venueDoors = useMemo(() => venueDooredWalls(venue), [venue]);
  const selectedCurtain = fixtureSelection?.kind === 'curtain'
    ? sceneCurtains.find(item => item.id === fixtureSelection.id) : undefined;
  const selectedVenueDoor = fixtureSelection?.kind === 'door'
    ? venueDoors.find(wall => wall.id === fixtureSelection.id) : undefined;
  const resolvedDimensions = useMemo(() => (shown.dimensions ?? []).flatMap(dimension => {
    const resolved = resolveDimension(dimension, venue, shown, objects);
    return resolved ? [resolved] : [];
  }), [shown, venue, objects]);
  const dimensionPreview = dimensioning?.a && dimensioning.b && dimensioning.cursor ? (() => {
    const placed = dimensionFromPlacement(dimensioning.a.point, dimensioning.b.point, dimensioning.cursor);
    return {
      id: 'preview', orientation: placed.orientation,
      a: dimensioning.a.point, b: dimensioning.b.point, offset: placed.offset,
      valueMm: dimensionValue(placed.orientation, dimensioning.a.point, dimensioning.b.point),
    };
  })() : undefined;
  const cableDraftPath = cableDrawing ? (() => {
    const { points, cursor } = cableDrawing;
    if (!cursor) return points;
    const last = points.at(-1);
    if (last && last.x === cursor.x && last.y === cursor.y) return points;
    return [...points, cursor];
  })() : undefined;
  const latestById = useMemo(() => new Map(catalog.summaries.map(part => [part.id, part.latestRevision])), [catalog.summaries]);
  const summaryById = useMemo(() => new Map(catalog.summaries.map(part => [part.id, part])), [catalog.summaries]);
  const supportOptions = useMemo(() => [
    ...supports.map(surface => ({ id: surface.id, label: surface.label })),
    ...objects.filter(object => object.resolved.surfaces.length > 0).map(object => ({ id: object.object.id, label: `${object.object.label} · Bauteilfläche` })),
  ], [supports, objects]);

  const readOnly = permissionReadOnly || saveState.status === 'conflict';
  useDocumentTab(workbench ? sceneName : undefined, `Bühnenbild · ${initial.productionName}`, readOnly, saveState.status === 'saving');
  const exchangeBlocked = saveState.dirty || venueDirty || pendingForms > 0;
  const sceneLease = useEditingLease(`/api/workspaces/${workspaceId}/scenes/${initial.id}`, !permissionReadOnly, workbench);

  useEffect(() => { recordFeedbackActivity({ action: `save.${saveState.status}`, area: 'plans' }); }, [saveState.status]);
  useEffect(() => {
    if (!permissionReadOnly && !workbench) void sceneLease.acquire();
  }, [permissionReadOnly, workbench]);
  useEffect(() => {
    if (workbench && !permissionReadOnly && !sceneLease.holding && sceneLease.message) saver.markConflict('lease');
  }, [workbench, permissionReadOnly, sceneLease.holding, sceneLease.message, saver]);
  useEffect(() => {
    let active = true;
    setStockStatus('loading');
    const itemsRequest = listStockItems(workspaceId, workbench ? { includeArchived: true } : undefined);
    const countsRequest = workbench ? listStockCounts(workspaceId) : Promise.resolve(undefined);
    void Promise.allSettled([itemsRequest, countsRequest]).then(([items, counts]) => {
      if (!active) return;
      setStockStatus(items.status === 'fulfilled' ? 'ready' : 'failed');
      setStockItems(items.status === 'fulfilled' ? items.value : []);
      setStockCounts(counts.status === 'fulfilled' ? counts.value : undefined);
    });
    return () => { active = false; };
  }, [workspaceId, workbench, stockAttempt]);
  useEffect(() => () => saver.dispose(), [saver]);
  useEffect(() => { onDirty(saveState.dirty || venueDirty || pendingForms > 0); }, [saveState.dirty, venueDirty, pendingForms, onDirty]);
  useEffect(() => {
    if (saveState.status === 'saved' && saveState.revision > initial.revision) onSaved(initial.id);
  }, [saveState.status, saveState.revision, initial.id, initial.revision, onSaved]);
  useEffect(() => {
    setSelectedIds(ids => ids.filter(id => state.present.objects.some(object => object.id === id)));
  }, [state.present.objects]);

  function commit(layout: Layout) {
    if (workbench && readOnly) return;
    setPreview(undefined);
    transact(layout);
    recordFeedbackActivity({ action: 'editor.change', area: 'plans' });
  }
  function commitObject(object: LayoutObject) {
    commit({ ...state.present, objects: state.present.objects.map(item => item.id === object.id ? object : item) });
  }
  function removeSelected() {
    if (readOnly || !selectedIds.length) return;
    commit(removeSelection(state.present, selectedIds.map(id => ({ kind: 'object', id }))));
    setSelectedIds([]);
  }
  function removeCurrentSelection() {
    if (readOnly) return;
    if (selectedCableRunId) {
      const run = state.present.cableRuns?.find(item => item.id === selectedCableRunId);
      if (run && selectedCableVertex !== undefined && selectedCableVertex > 0 && selectedCableVertex < run.path.length - 1 && run.path.length > 2) {
        commit({
          ...state.present,
          cableRuns: (state.present.cableRuns ?? []).map(item => item.id === selectedCableRunId
            ? removeCableRunVertex(item, selectedCableVertex) : item),
        });
        setSelectedCableVertex(undefined);
      } else {
        commit({ ...state.present, cableRuns: (state.present.cableRuns ?? []).filter(item => item.id !== selectedCableRunId) });
        setSelectedCableRunId(undefined);
        setSelectedCableVertex(undefined);
      }
    } else if (selectedDimension) {
      commit({ ...state.present, dimensions: (state.present.dimensions ?? []).filter(item => item.id !== selectedDimension) });
      setSelectedDimension(undefined);
    } else if ((state.present.placeholders ?? []).some(item => selectedIds.includes(item.id))) {
      commit({ ...state.present, placeholders: (state.present.placeholders ?? []).filter(item => !selectedIds.includes(item.id)) });
      setSelectedIds([]);
    } else removeSelected();
  }
  function performUndo() {
    const next = undo(state);
    setState(next);
    saver.queue(next.present);
    recordFeedbackActivity({ action: 'editor.undo', area: 'plans' });
  }
  function performRedo() {
    const next = redo(state);
    setState(next);
    saver.queue(next.present);
    recordFeedbackActivity({ action: 'editor.redo', area: 'plans' });
  }
  function planPoint(event: Pick<PointerEvent<SVGSVGElement | SVGGElement>, 'clientX' | 'clientY'>) {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return { x: venue.width / 2, y: venue.depth / 2 };
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: -point.y };
  }
  const busyGesture = () => !!(drag.current || stageGesture.current || resizeGesture.current || marquee.current || panDrag.current || objectPlacement.current || cableVertexDrag.current);
  function clearGestureFeedback() { setPreview(undefined); setGuides([]); setSnapStatus(undefined); }
  function clearPlanSelection() {
    setSelectedDimension(undefined);
    setSelectedCableRunId(undefined);
    setSelectedCableVertex(undefined);
    setFixtureSelection(undefined);
  }
  function cancelPlacement() {
    const active = !!objectPlacement.current;
    objectPlacement.current = undefined;
    setPlacingGhost(false);
    if (!active) return;
    setPreview(undefined);
    setGuides([]);
    setSnapStatus(undefined);
    setSelectedIds([]);
  }
  function cancelGesture() {
    const placing = !!objectPlacement.current;
    drag.current = undefined; stageGesture.current = undefined; marquee.current = undefined; panDrag.current = undefined;
    cableVertexDrag.current = undefined;
    objectPlacement.current = undefined;
    setPlacingGhost(false);
    setMarqueePreview(undefined);
    clearGestureFeedback();
    if (placing) setSelectedIds([]);
    resizeGesture.current = undefined;
  }
  function beginGesture(event: PointerEvent<SVGGElement>, ids: string[], operation: TransformOperation) {
    const members: Member[] = ids.map(id => ({ kind: 'object', id }));
    const point = planPoint(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      start: state.present, resolved: objects, members, point, operation, latest: state.present,
      pivot: selectionPivot(state.present, members) ?? point,
    };
  }
  function beginObjectDrag(event: PointerEvent<SVGGElement>, object: (typeof objects)[number]) {
    if (event.button !== 0 || busyGesture()) return;
    event.stopPropagation();
    if (workbench && pendingForms > 0) {
      event.preventDefault();
      setSnapStatus(t('Apply or discard pending property changes first.', 'Offene Eigenschaften zuerst übernehmen oder verwerfen.'));
      return;
    }
    const group = groupContaining(shown, { kind: 'object', id: object.object.id });
    const targetIds = group?.members.map(member => member.id) ?? [object.object.id];
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    const allSelected = targetIds.every(id => selectedIds.includes(id));
    const ids = additive
      ? allSelected ? selectedIds.filter(id => !targetIds.includes(id)) : [...new Set([...selectedIds, ...targetIds])]
      : selectedIds.includes(object.object.id) ? selectedIds : targetIds;
    setSelectedIds(ids);
    clearPlanSelection();
    if (workbench) svg.current?.focus({ preventScroll: true });
    if (readOnly || preview || (additive && allSelected)) return;
    beginGesture(event, ids, 'translate');
  }
  function beginRotation(event: PointerEvent<SVGGElement>) {
    if (event.button !== 0 || readOnly || preview || busyGesture() || !selectedIds.length) return;
    event.stopPropagation();
    beginGesture(event, selectedIds, 'rotate');
  }
  function updatePlacement(position: PlanPoint, bypass: boolean) {
    const placing = objectPlacement.current;
    if (!placing) return;
    const result = transformLayoutGesture(placing.start, venue, placing.members, {
      x: position.x - placing.origin.x, y: position.y - placing.origin.y, rotation: 0,
    }, 'translate', bypass);
    placing.latest = result.layout;
    setPreview(result.layout);
    setGuides(result.guides);
    setSnapStatus(snapStatusText(t, { guides: result.guides }) ?? t('Click to place · Esc cancels', 'Klicken zum Platzieren · Escape bricht ab'));
  }
  function commitPlacement() {
    const placing = objectPlacement.current;
    if (!placing) return;
    objectPlacement.current = undefined;
    setPlacingGhost(false);
    setGuides([]);
    setSnapStatus(undefined);
    commit(placing.latest);
    setSelectedIds(placing.members.map(member => member.id));
    if (placing.consumed) setClipboard(undefined);
    else {
      const copied = copySelection(placing.latest, placing.members);
      if (copied) setClipboard(copied);
    }
  }
  function moveDrag(event: PointerEvent<SVGSVGElement>) {
    const point = planPoint(event);
    lastPlanPoint.current = point;
    const panning = panDrag.current;
    if (panning) {
      const scale = 1 / (svg.current?.getScreenCTM()?.a || 1);
      setViewPan({ x: panning.panX - (event.clientX - panning.clientX) * scale, y: panning.panY + (event.clientY - panning.clientY) * scale });
      return;
    }
    if (insertion.current && insertChoice && !readOnly) {
      const next = placementAt(point, event.altKey || !snapEnabled);
      if (next) {
        setPreview(next.layout);
        setGuides(next.guides);
        setSnapStatus(snapStatusText(t, next) ?? t(`Rotation ${angleText(t, insertion.current.rotation)} · R rotates · Enter places · Esc cancels`, `Drehung ${angleText(t, insertion.current.rotation)} · R dreht · Enter platziert · Esc bricht ab`));
      }
      return;
    }
    if (objectPlacement.current) {
      updatePlacement(point, event.altKey || !snapEnabled);
      return;
    }
    const cableVertex = cableVertexDrag.current;
    if (cableVertex) {
      const layout = {
        ...cableVertex.start,
        cableRuns: (cableVertex.start.cableRuns ?? []).map(run => run.id === cableVertex.runId
          ? setCableRunVertex(run, cableVertex.index, { x: Math.round(point.x), y: Math.round(point.y) }) : run),
      };
      cableVertex.latest = layout;
      setPreview(layout);
      return;
    }
    if (cableDrawing) {
      setCableDrawing(current => current ? { ...current, cursor: point } : current);
      return;
    }
    const current = drag.current;
    if (!current) {
      const box = marquee.current;
      if (box) {
        box.current = point;
        setMarqueePreview({ ...box });
      }
      return;
    }
    const bypass = event.altKey || !snapEnabled;
    let rotation = 0;
    if (current.operation === 'rotate') {
      rotation = planRotationAt(current.pivot, point) - planRotationAt(current.pivot, current.point);
      rotation = ((rotation + 540) % 360) - 180;
    }
    const delta = current.operation === 'rotate'
      ? { x: 0, y: 0, rotation }
      : { x: point.x - current.point.x, y: point.y - current.point.y, rotation: 0 };
    const result = transformLayoutGesture(current.start, venue, current.members, delta, current.operation, bypass, current.resolved);
    current.latest = result.layout;
    current.connection = result.connection;
    setPreview(result.layout);
    setGuides(result.guides);
    const turned = current.operation === 'rotate' ? result.layout.objects.find(item => item.id === current.members[0]?.id) : undefined;
    setSnapStatus(turned && current.members.length === 1
      ? `${t('Rotation', 'Drehung')} ${angleText(t, turned.rotation)}${bypass ? '' : t(' · snaps in 15° steps', ' · rastet in 15°-Schritten')}`
      : snapStatusText(t, { guides: result.guides }));
  }
  function endDrag(event: PointerEvent<SVGSVGElement>) {
    if (panDrag.current) { panDrag.current = undefined; return; }
    if (cableVertexDrag.current) {
      const latest = cableVertexDrag.current.latest;
      const moved = latest !== cableVertexDrag.current.start;
      cableVertexDrag.current = undefined;
      setPreview(undefined);
      setGuides([]);
      setSnapStatus(undefined);
      if (event.type !== 'pointercancel' && moved) commit(latest);
      return;
    }
    const current = drag.current;
    if (!current) {
      const box = marquee.current;
      if (!box) return;
      marquee.current = undefined;
      setMarqueePreview(undefined);
      const point = planPoint(event);
      const moved = Math.hypot(point.x - box.start.x, point.y - box.start.y) > 10;
      if (!moved) {
        if (!box.additive) { setSelectedIds([]); clearPlanSelection(); }
        return;
      }
      clearPlanSelection();
      const hits = membersInBounds(objects, normalizeBounds(box.start, point)).flatMap(member => {
        const group = groupContaining(shown, member);
        return group?.members.map(item => item.id) ?? [member.id];
      });
      setSelectedIds(currentIds => box.additive
        ? [...new Set([...currentIds, ...hits])]
        : [...new Set(hits)]);
      return;
    }
    drag.current = undefined;
    setGuides([]); setSnapStatus(undefined);
    const point = planPoint(event);
    if (event.type === 'pointercancel' || Math.hypot(point.x - current.point.x, point.y - current.point.y) <= 1) {
      setPreview(undefined);
      return;
    }
    commit(current.members.length === 1 ? withConnection(current.latest, current.members[0]!.id, current.connection, current.resolved) : current.latest);
  }
  const stageTransform: StageEditing['onTransform'] = (phase, delta, bypass, operation = 'translate') => {
    if (readOnly) return;
    if (phase === 'begin') {
      if (!busyGesture() && selectedMembers.length) {
        stageGesture.current = { layout: state.present, members: selectedMembers, resolved: objects };
        setPreview(state.present);
      }
      return;
    }
    const held = stageGesture.current;
    if (phase === 'cancel') { stageGesture.current = undefined; clearGestureFeedback(); return; }
    if (!held) return;
    const result = transformLayoutGesture(held.layout, venue, held.members, delta, operation, bypass, held.resolved);
    setGuides(result.guides);
    if (phase === 'preview') { setPreview(result.layout); return; }
    stageGesture.current = undefined;
    clearGestureFeedback();
    if (JSON.stringify(result.layout) !== JSON.stringify(held.layout)) {
      commit(held.members.length === 1 ? withConnection(result.layout, held.members[0]!.id, result.connection, held.resolved) : result.layout);
    }
  };
  const stageResize: StageEditing['onPushPull'] = (phase, next) => {
    if (readOnly) return;
    if (phase === 'begin') {
      if (!busyGesture()) { resizeGesture.current = state.present; setPreview(state.present); }
      return;
    }
    if (phase === 'cancel') { resizeGesture.current = undefined; setPreview(undefined); return; }
    const held = resizeGesture.current;
    if (!held) return;
    const result = resizedScene(held, next, catalog.index);
    if (phase === 'preview') { setPreview(result); return; }
    resizeGesture.current = undefined;
    setPreview(undefined);
    if (JSON.stringify(result) !== JSON.stringify(held)) commit(result);
  };
  const resizeDocument = useMemo(
    () => sceneResizeDocument(shown, venue, catalog.index),
    [shown, venue, catalog.index],
  );
  function cancelTool() {
    cancelGesture();
    cancelInsertion();
    setDimensioning(null);
    setCableDrawing(null);
    setRequisite(undefined);
    setToolMenu(undefined);
  }
  function cancelInsertion() {
    catalogueDrag.current = undefined;
    setInsertChoice(undefined);
    if (!insertion.current) return;
    insertion.current = undefined;
    clearGestureFeedback();
  }
  useEffect(() => {
    if (readOnly && insertion.current) cancelInsertion();
  }, [readOnly]);

  function hasInsertionRevision(choice: InsertChoice) {
    const definition = catalog.index.part({ id: choice.partId, revision: choice.revision });
    return !!definition && (choice.variant === undefined || definition.variants?.some(variant => variant.key === choice.variant));
  }

  function beginInsertion(choice: InsertChoice, category?: string) {
    if (readOnly || busyGesture()) return;
    if (workbench) {
      if (pendingForms > 0) {
        setSnapStatus(t('Apply or discard pending property changes first.', 'Offene Eigenschaften zuerst übernehmen oder verwerfen.'));
        return;
      }
      if (!hasInsertionRevision(choice)) {
        setSnapStatus(t('Part revision or variant unavailable.', 'Bauteilrevision oder Variante nicht verfügbar.'));
        return;
      }
    }
    cancelPlacement();
    cancelInsertion();
    setDimensioning(null);
    setCableDrawing(null);
    setRequisite(undefined);
    setSnapStatus(undefined);
    setToolMenu(undefined);
    if (category) setLastUsed(used => ({ ...used, [category]: choiceKey(choice) }));
    setInsertChoice(choice);
    if (workbench) insertion.current = { id: crypto.randomUUID(), rotation: 0 };
    return true;
  }
  function chooseInsert(choice: InsertChoice, category?: string) {
    if (!beginInsertion(choice, category)) return;
    if (workbench) {
      if (view === 'stage') setView('plan');
      if (dock.active === 'library' && !dock.pinned) dock.setActive('properties');
      requestAnimationFrame(() => svg.current?.focus({ preventScroll: true }));
    } else dock.closeAfterPlacement();
  }
  function placementAt(point: PlanPoint, bypass: boolean, choice = insertChoice) {
    if (!choice || readOnly || (workbench && !hasInsertionRevision(choice))) return;
    const object: LayoutObject = {
      id: insertion.current?.id ?? crypto.randomUUID(),
      label: choice.label,
      part: { id: choice.partId, revision: choice.revision },
      ...(choice.variant ? { variant: choice.variant } : {}),
      x: Math.max(-100000, Math.min(100000, Math.round(point.x))),
      y: Math.max(-100000, Math.min(100000, Math.round(point.y))),
      rotation: insertion.current?.rotation ?? 0,
    };
    return insertion.current
      ? previewPartPlacement(state.present, object, venue, catalog.index, bypass)
      : { layout: { ...state.present, objects: [...state.present.objects, object] }, guides: [] };
  }
  function placeAt(point: PlanPoint, bypass = true, choice = insertChoice) {
    const next = placementAt(point, bypass, choice);
    const object = next?.layout.objects.at(-1);
    if (!next || !object) return;
    cancelInsertion();
    const placedLayout = 'connection' in next && next.connection
      ? withConnection(
          next.layout,
          object.id,
          next.connection,
          resolveLayoutObjectDetails(next.layout, catalog.index, layoutSupportOptions(venue)).objects,
        )
      : next.layout;
    commit(placedLayout);
    clearPlanSelection();
    setSelectedIds([object.id]);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    svg.current?.focus({ preventScroll: true });
  }
  function startCatalogueDrag(choice: InsertChoice, category: string, event: DragEvent<HTMLButtonElement>) {
    if (view === 'stage' || !beginInsertion(choice, category)) { event.preventDefault(); return; }
    catalogueDrag.current = choice;
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setData(CATALOGUE_DRAG_TYPE, 'catalogue');
  }

  function endCatalogueDrag() {
    if (catalogueDrag.current) cancelInsertion();
  }

  function acceptCatalogueDrag(event: DragEvent<SVGSVGElement>) {
    const choice = catalogueDrag.current;
    if (!choice || !insertion.current || !event.dataTransfer.types.includes(CATALOGUE_DRAG_TYPE)) return;
    if (readOnly || pendingForms > 0 || busyGesture()) { endCatalogueDrag(); return; }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    return choice;
  }

  function catalogueDragOver(event: DragEvent<SVGSVGElement>) {
    const choice = acceptCatalogueDrag(event);
    if (!choice) return;
    const point = planPoint(event);
    lastPlanPoint.current = point;
    const next = placementAt(point, event.altKey || !snapEnabled, choice);
    if (!next) return;
    setPreview(next.layout);
    setGuides(next.guides);
    setSnapStatus(t('Drop on the plan · Esc cancels', 'Im Grundriss ablegen · Escape bricht ab'));
  }

  function catalogueDrop(event: DragEvent<SVGSVGElement>) {
    const choice = acceptCatalogueDrag(event);
    if (!choice) return;
    placeAt(planPoint(event), event.altKey || !snapEnabled, choice);
    if (dock.active === 'library' && !dock.pinned) dock.setActive('properties');
  }

  function placeRequisite(point: { x: number; y: number }) {
    const definition = requisite?.definition;
    if (!requisite || definition?.kind !== 'model' || readOnly) return;
    const item = {
      ...newPlaceholder('box', crypto.randomUUID(), Math.round(point.x), Math.round(point.y)),
      label: requisite.name,
      assetId: requisite.id,
      modelRotation: definition.rotation,
      width: definition.width,
      depth: definition.depth,
      height: definition.height,
    };
    commit({ ...state.present, placeholders: [...(state.present.placeholders ?? []), item] });
    setSelectedIds([item.id]);
    setRequisite(undefined);
  }
  function backgroundPointer(event: PointerEvent<SVGSVGElement>) {
    if (busyGesture()) return;
    if (event.button === 1) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      panDrag.current = { clientX: event.clientX, clientY: event.clientY, panX: viewPan.x, panY: viewPan.y };
      return;
    }
    if (event.button !== 0) return;
    if (dimensioning || cableDrawing) return;
    if (insertChoice) {
      placeAt(planPoint(event));
      clearPlanSelection();
      return;
    }
    if (requisite) {
      placeRequisite(planPoint(event));
      return;
    }
    const point = planPoint(event);
    const box = { start: point, current: point, additive: event.shiftKey || event.ctrlKey || event.metaKey };
    event.currentTarget.setPointerCapture(event.pointerId);
    marquee.current = box;
    setMarqueePreview(box);
  }
  function copy() {
    const copied = copySelection(state.present, selectedIds.map(id => ({ kind: 'object', id })));
    if (copied) setClipboard(copied);
  }
  function cut() {
    if (readOnly) return;
    const result = cutSelection(state.present, selectedIds.map(id => ({ kind: 'object', id })));
    if (result.clipboard) setClipboard(result.clipboard);
    commit(result.layout);
    setSelectedIds([]);
  }
  function beginObjectPlacement(layout: Layout, members: ClipboardMember[], origin: PlanPoint, consumed: boolean) {
    if (readOnly || busyGesture()) return;
    setDimensioning(null);
    setCableDrawing(null);
    cancelInsertion();
    clearPlanSelection();
    objectPlacement.current = { start: layout, latest: layout, members, origin, consumed };
    setPlacingGhost(true);
    setPreview(layout);
    setGuides([]);
    setSelectedIds(members.map(member => member.id));
    setSnapStatus(t('Click to place · Esc cancels', 'Klicken zum Platzieren · Escape bricht ab'));
    if (consumed) setClipboard(undefined);
  }
  function paste() {
    if (readOnly || !clipboard || busyGesture()) return;
    if (view === 'stage') setView('plan');
    const cursor = lastPlanPoint.current;
    const pivot = clipboardPivot(clipboard) ?? cursor;
    const result = pasteClipboard(state.present, clipboard, () => crypto.randomUUID(), {
      x: cursor.x - pivot.x, y: cursor.y - pivot.y,
    });
    if (!result.pasted.length) return;
    beginObjectPlacement(result.layout, result.pasted, cursor, result.consumed);
  }
  async function renameScene() {
    const next = await askPrompt({
      title: t("Rename scene", "Bühnenbild umbenennen"),
      inputLabel: 'Name des Bühnenbilds',
      defaultValue: sceneName,
      confirmLabel: t("Rename", "Umbenennen"),
    });
    if (!next || next === sceneName || (workbench && !renameSceneAllowed.current())) return;
    const input = renameSceneSchema.safeParse({ name: next });
    if (!input.success) { setSnapStatus(t('Enter a valid scene name.', 'Bitte einen gültigen Namen für das Bühnenbild eingeben.')); return; }
    try {
      const result = await request(`/api/workspaces/${workspaceId}/scenes/${initial.id}`, input.data, 'PATCH');
      setSceneName(z.object({ name: z.string() }).parse(result).name);
      onSaved(initial.id);
    } catch {
      setCatalogMessage('Der Name konnte nicht gespeichert werden.');
    }
  }
  async function renameObject() {
    if (!selected || selectedIds.length !== 1) return;
    const { id, label } = selected.object;
    const next = await askPrompt({
      title: 'Bauteil umbenennen', inputLabel: 'Bezeichnung', defaultValue: label, confirmLabel: t("Rename", "Umbenennen"),
    });
    if (!next || next === label) return;
    const parsed = layoutObjectSchema.shape.label.safeParse(next);
    if (!parsed.success) { setSnapStatus(t('Enter a valid part label.', 'Bitte eine gültige Bezeichnung für das Bauteil eingeben.')); return; }
    applyObjectName.current(id, label, parsed.data);
  }
  async function exportExchange(format: ExchangeFormat) {
    setCatalogMessage('');
    try {
      await downloadExchangeFile(workspaceId, initial.id, sceneName, format);
    } catch (error) {
      setCatalogMessage(error instanceof ApiError ? error.message : 'Der Export konnte nicht erstellt werden.');
    }
  }
  function downloadDraft() {
    const url = URL.createObjectURL(new Blob([
      JSON.stringify({ ...initial, name: sceneName, revision: saveState.revision, layout: state.present }, null, 2),
    ], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `buehnenentwurf-${initial.id}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function recoverDraft() {
    const name = await askPrompt({
      title: 'Entwurf als Bühnenbildvorlage sichern',
      message: 'Unter diesem Namen erscheint die Vorlage in der Übersicht.',
      defaultValue: `${sceneName} – gesicherter Entwurf`,
      inputLabel: 'Name der Bühnenbildvorlage',
      confirmLabel: 'Sichern',
    });
    if (!name) return;
    setRecovering(true);
    setRecoveryMessage('');
    try {
      await request(`/api/workspaces/${workspaceId}/scenes/${initial.id}/recover`, {
        name,
        layout: state.present,
        sourceSurfaces: (venue.platforms ?? []).map(({ id, label }) => ({ id, label })),
      });
      setRecoveryMessage('Entwurf als Bühnenbildvorlage gesichert. Sie finden ihn in der Übersicht.');
    } catch (error) {
      setRecoveryMessage(error instanceof ApiError ? error.message : 'Entwurf konnte nicht gesichert werden. Bitte herunterladen.');
    } finally {
      setRecovering(false);
    }
  }

  function dimensionReach(pixels = 16) {
    const rect = svg.current?.getBoundingClientRect();
    const width = (venue.width + 2 * PLAN_MARGIN_MM) / viewZoom;
    return rect && rect.width ? (width / rect.width) * pixels : pixels * 20;
  }
  function finishCableDrawing(path: PlanPoint[]) {
    const rounded = path.map(point => ({ x: Math.round(point.x), y: Math.round(point.y) }));
    const distinct = rounded.filter((point, index) => index === 0 || point.x !== rounded[index - 1]!.x || point.y !== rounded[index - 1]!.y);
    if (distinct.length < 2 || (state.present.cableRuns ?? []).length >= 250) {
      setCableDrawing(null);
      setSnapStatus(distinct.length < 2 ? t('A cable run needs at least two points.', 'Kabelweg braucht mindestens zwei Punkte.') : undefined);
      return;
    }
    const run = newCableRun(crypto.randomUUID(), distinct);
    const end = distinct.at(-1)!;
    const pin = (venue.connectionPoints ?? []).find(item => Math.hypot(item.x - end.x, item.y - end.y) <= 250);
    const finished = pin
      ? setCableRunVertex({ ...run, end: { ...run.end, label: pin.label, connectionPointId: pin.id } }, run.path.length - 1, { x: pin.x, y: pin.y })
      : run;
    commit({ ...state.present, cableRuns: [...state.present.cableRuns ?? [], finished] });
    setSelectedIds([]);
    setSelectedDimension(undefined);
    setFixtureSelection(undefined);
    setSelectedCableRunId(finished.id);
    setSelectedCableVertex(undefined);
    setCablesOpen(true);
    setCableDrawing(null);
    setSnapStatus(undefined);
  }
  function pickDimension(event: PointerEvent<SVGRectElement>) {
    if (event.button !== 0 || !dimensioning || readOnly) return;
    event.stopPropagation();
    const at = planPoint(event);
    lastPlanPoint.current = at;
    const hit = nearestSnap(dimensionSnapPoints(venue, state.present, objects), at, dimensionReach());
    if (!dimensioning.a) {
      if (!hit) return;
      setDimensioning({ a: hit, hover: hit });
      setSnapStatus(t('Choose the second point. Snaps to corners and edge midpoints.', 'Zweiten Punkt wählen. Es rastet an Ecken und Kantenmitten ein.'));
      return;
    }
    if (!dimensioning.b) {
      if (!hit || (hit.point.x === dimensioning.a.point.x && hit.point.y === dimensioning.a.point.y)) return;
      setDimensioning({ ...dimensioning, b: hit, cursor: at, hover: hit });
      setSnapStatus(t('Drag the dimension line to one side, then click to place it.', 'Maßlinie zur Seite ziehen, dann klicken zum Ablegen.'));
      return;
    }
    const placed = dimensionFromPlacement(dimensioning.a.point, dimensioning.b.point, at);
    commit({
      ...state.present,
      dimensions: [...(state.present.dimensions ?? []), {
        id: crypto.randomUUID(), ...placed, a: dimensioning.a.anchor, b: dimensioning.b.anchor,
      }],
    });
    setDimensioning(null);
    setSnapStatus(undefined);
  }
  function hoverDimension(event: PointerEvent<SVGRectElement>) {
    if (!dimensioning) return;
    const at = planPoint(event);
    lastPlanPoint.current = at;
    const hover = nearestSnap(dimensionSnapPoints(venue, state.present, objects), at, dimensionReach());
    setDimensioning({ ...dimensioning, cursor: at, hover });
    if (dimensioning.a && dimensioning.b) {
      const placed = dimensionFromPlacement(dimensioning.a.point, dimensioning.b.point, at);
      setSnapStatus(`${Math.round(dimensionValue(placed.orientation, dimensioning.a.point, dimensioning.b.point))} mm · ${t('click to place', 'klicken zum Ablegen')}`);
    } else if (hover) setSnapStatus(dimensioning.a ? t('Choose the second point.', 'Zweiten Punkt wählen.') : t('Choose the first point.', 'Ersten Punkt wählen.'));
  }
  function selectDimension(id: string) {
    setDimensioning(null);
    setSnapStatus(undefined);
    setSelectedIds([]);
    setSelectedCableRunId(undefined);
    setSelectedCableVertex(undefined);
    setFixtureSelection(undefined);
    setSelectedDimension(id);
  }
  function pickVenueFixture(fixture: VenueFixtureSelection) {
    if (busyGesture()) return;
    setSelectedIds([]);
    setSelectedDimension(undefined);
    setSelectedCableRunId(undefined);
    setSelectedCableVertex(undefined);
    setFixtureSelection(fixture);
    dock.setActive('properties');
  }
  function focusPlan() {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    svg.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (workbench && (event.defaultPrevented || event.isComposing || venueOpen || exportsOpen || menu.anchor || modalOwnsKeyboard())) return;
      if (workbench && event.target instanceof Node && !root.current?.contains(event.target) &&
        event.target !== document.body) return;
      const target = event.target as HTMLElement | null;
      const typing = !!target?.closest('input, textarea, select, [contenteditable="true"]');
      if (!typing && presentation.handleFocusKey(event, busyGesture() || !!(insertion.current || dimensioning || cableDrawing || requisite))) return;
      if (cableDrawing && (event.key === 'Enter' || event.key === 'NumpadEnter') && !typing) {
        event.preventDefault();
        finishCableDrawing(cableDrawing.points);
        return;
      }
      if (typing) return;
      const modifier = (event.ctrlKey || event.metaKey) && (!workbench || !event.altKey);
      if (workbench && insertion.current && !event.ctrlKey && !event.metaKey && !isTypingTarget(event.target)) {
        if (event.key === 'Escape') {
          event.preventDefault();
          cancelInsertion();
          return;
        }
        if (event.key === 'Enter' && (event.target === svg.current || event.target === document.body)) {
          event.preventDefault();
          runStageCommand('place', event.altKey);
          return;
        }
        const direction = PLACEMENT_KEYS.get(event.key);
        if (direction && !event.altKey && event.target === svg.current) {
          event.preventDefault();
          const step = event.shiftKey ? 500 : 100;
          const point = lastPlanPoint.current;
          lastPlanPoint.current = {
            x: Math.max(-100000, Math.min(100000, point.x + step * direction.x)),
            y: Math.max(-100000, Math.min(100000, point.y + step * direction.y)),
          };
          previewInsertion(lastPlanPoint.current, false);
          return;
        }
        if (event.key.toLowerCase() === 'r') {
          event.preventDefault();
          runStageCommand('rotate-placement', event.altKey);
          return;
        }
      }
      if (workbench && insertion.current) {
        if (workbenchEditShortcut(event) === 'save' && dispatchCommand(saveCommand)) event.preventDefault();
        return;
      }
      if (busyGesture()) {
        // A running gesture owns the document: Escape cancels it and keeps the selection, everything else waits.
        if (event.key === 'Escape') { event.preventDefault(); cancelGesture(); }
        else if ((!workbench && modifier) || event.key === 'Delete' || event.key === 'Backspace') event.preventDefault();
        return;
      }
      if (workbench && event.key !== 'Escape') {
        if (menu.handleKey(event, svg.current ?? menu.trigger.ref.current)) return;
        const key = workbenchEditShortcut(event);
        if (!key || key === 'cancel') return;
        if (key === 'copy' && window.getSelection()?.isCollapsed === false) return;
        const command = key === 'rename'
          ? selectedIds.length ? editCommands.renameObject : editCommands.renameScene
          : key === 'group' && selectedGroup ? editCommands.ungroup : editCommands[key];
        if (dispatchCommand(command)) event.preventDefault();
        return;
      }
      if (modifier && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        runStageCommand(event.shiftKey ? 'redo' : 'undo');
      } else if (modifier && event.key.toLowerCase() === 'y') {
        event.preventDefault(); runStageCommand('redo');
      } else if (modifier && event.key.toLowerCase() === 'c') {
        event.preventDefault(); copy();
      } else if (modifier && event.key.toLowerCase() === 'x') {
        event.preventDefault(); cut();
      } else if (modifier && event.key.toLowerCase() === 'v') {
        event.preventDefault(); paste();
      } else if (modifier && event.key.toLowerCase() === 's') {
        event.preventDefault(); runStageCommand('save');
      } else if (!event.altKey && event.key.toLowerCase() === 'g') {
        // Bare G matches Designer; Ctrl/Cmd+G is the same action.
        event.preventDefault();
        const members = selectedIds.map(id => ({ kind: 'object' as const, id }));
        const group = members[0] ? groupContaining(state.present, members[0]) : undefined;
        if (group) commit(ungroup(state.present, group.id));
        else if (canFormGroup(state.present, members)) commit(formGroup(state.present, members, crypto.randomUUID()));
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        removeCurrentSelection();
      } else if (event.key === 'Escape') {
        // The room view has just left its move/rotate tool with this key press; keep the selection.
        if ((event as KeyboardEvent & { stageToolExitHandled?: boolean }).stageToolExitHandled) return;
        if (cableDrawing) { setCableDrawing(null); setSnapStatus(undefined); }
        else if (dimensioning) { setDimensioning(null); setSnapStatus(undefined); }
        else if (placingGhost) cancelPlacement();
        else if (selectedCableVertex !== undefined) setSelectedCableVertex(undefined);
        else if (selectedCableRunId) { setSelectedCableRunId(undefined); setSelectedCableVertex(undefined); }
        else if (selectedDimension) setSelectedDimension(undefined);
        else if (fixtureSelection) setFixtureSelection(undefined);
        else if (toolMenu) setToolMenu(undefined);
        else if (helpOpen) setHelpOpen(false);
        else if (insertChoice) cancelInsertion();
        else if (requisite) setRequisite(undefined);
        else setSelectedIds([]);
      }
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  });

  const essentialIds = new Set<string>(Object.values(STARTER_PART_IDS));
  const allParts = catalog.summaries.filter(part => !part.archived);
  const toolGroups = useMemo<ToolGroup[]>(() => {
    const rank = (id: string) => { const at = PRIMARY_PARTS.indexOf(id); return at < 0 ? PRIMARY_PARTS.length : at; };
    const byCategory = new Map<string, InsertChoice[]>();
    const essentials = catalog.summaries
      .filter(part => !part.archived && (part.favourite || essentialIds.has(part.id)))
      .map((part, index) => ({ part, index }))
      .sort((a, b) => rank(a.part.id) - rank(b.part.id) || a.index - b.index);
    for (const { part } of essentials) {
      const group = canonicalPartCategory(part.category);
      byCategory.set(group, [...byCategory.get(group) ?? [], ...insertChoices(part)]);
    }
    const order = (category: string) => { const at = CATEGORY_ORDER.indexOf(category); return at < 0 ? CATEGORY_ORDER.length : at; };
    return [...byCategory].map(([category, choices]) => ({ category, choices }))
      .sort((a, b) => order(a.category) - order(b.category) || a.category.localeCompare(b.category, 'de'));
  }, [catalog.summaries]);
  const openGroup = toolMenu && toolGroups.find(group => group.category === toolMenu.category);
  // Room around the stage for its dimension labels and the audience note.
  const viewWidth = (venue.width + 2 * PLAN_MARGIN_MM) / viewZoom;
  const viewHeight = (venue.depth + 2 * PLAN_MARGIN_MM) / viewZoom;
  const viewCx = venue.width / 2 + viewPan.x;
  const viewCy = venue.depth / 2 + viewPan.y;
  const planGestures = usePlanGestures({ zoom: viewZoom, pan: viewPan }, next => {
    setViewZoom(next.zoom); setViewPan(next.pan);
  }, { disabled: !!(insertChoice || requisite || placingGhost || dimensioning || cableDrawing), cancelEdit: cancelGesture });
  useViewportWheel(svg, event => {
    const next = navigatePlan(event, { zoom: viewZoom, pan: viewPan, centre: { x: venue.width / 2, y: venue.depth / 2 } }, planPoint(event));
    event.preventDefault();
    setViewZoom(next.zoom); setViewPan(next.pan);
  }, view !== 'stage' && !venueOpen && !exportsOpen);
  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen(); else void root.current?.requestFullscreen();
  }
  const rotationHandle = (() => {
    if (readOnly || insertChoice || dimensioning || cableDrawing || placingGhost || !selectedIds.length) return null;
    if (selectedIds.length === 1) {
      if (!selected) return null;
      const shape = snapShapes.get(selected.object.id);
      return <RotationHandle centre={selected.object} rotation={selected.object.rotation} width={Math.max(shape?.width ?? 0, 600)}
        testId={`rotate-${selected.object.id}`} label={`${selected.object.label} drehen`} onPointerDown={beginRotation} />;
    }
    const pivot = selectionPivot(shown, selectedMembers);
    const points = objects.filter(item => selectedSet.has(item.object.id)).flatMap(item => item.footprint);
    if (!pivot || !points.length) return null;
    const reach = Math.max(...points.map(point => Math.abs(point.x - pivot.x)));
    return <RotationHandle centre={pivot} rotation={0} width={Math.max(reach * 2, 600)}
      testId="rotate-selection" label="Auswahl drehen" onPointerDown={beginRotation} />;
  })();

  useFeedbackAdapter(() => ({
    work: {
      productionId: initial.productionId, sceneId: initial.id, venueId: initial.venueId,
      production: initial.productionName, layout: sceneName, venue: venueName,
      revision: saveState.revision, venueVersionId, view,
      tool: insertChoice || placingGhost ? 'place-part' : dimensioning ? 'dimension' : cableDrawing ? 'cable' : 'select', saveStatus: saveState.status,
      dirty: saveState.dirty, unappliedInputs: pendingForms > 0, readOnly,
      selection: selectedIds.slice(0, 200),
      display: { ...planDisplay, snapEnabled, zoom: viewZoom, panX: viewPan.x, panY: viewPan.y, panel: dock.active ?? '' },
    },
    snapshot: JSON.stringify({ version: 1, kind: 'layout', layout: state.present, venue }),
    capture: exportsOpen ? undefined : () => captureWorkView(view, svg.current, feedbackCapture.current),
  }), 2);

  function previewInsertion(point: PlanPoint, bypass: boolean) {
    const next = placementAt(point, bypass || !snapEnabled);
    if (!next || !insertion.current) return;
    setPreview(next.layout);
    setGuides(next.guides);
    setSnapStatus(t(`Rotation ${angleText(t, insertion.current.rotation)} · Arrow keys move · Enter places · Esc cancels`, `Drehung ${angleText(t, insertion.current.rotation)} · Pfeiltasten verschieben · Enter platziert · Esc bricht ab`));
  }
  function runStageCommand(command: 'undo' | 'redo' | 'save' | 'rotate-placement' | 'place', bypass = false) {
    if (readOnly || busyGesture()) return;
    if (command === 'save') {
      saver.saveNow();
      return;
    }
    if (command === 'rotate-placement' && insertion.current) {
      insertion.current.rotation = (insertion.current.rotation + 15) % 360;
      previewInsertion(lastPlanPoint.current, bypass);
      return;
    }
    if (command === 'place' && insertion.current) {
      placeAt(lastPlanPoint.current, bypass || !snapEnabled);
      return;
    }
    if (insertion.current) return;
    if (command === 'undo' && state.past.length) performUndo();
    if (command === 'redo' && state.future.length) performRedo();
  }
  function gestureBlocked() {
    if (busyGesture() || preview || insertion.current || dimensioning || cableDrawing || requisite || placingGhost) {
      return 'Laufendes Werkzeug zuerst abschließen.';
    }
  }
  function toolBlocked() {
    return pendingForms > 0 ? t('Apply or discard pending property changes first.', 'Offene Eigenschaften zuerst übernehmen oder verwerfen.') : gestureBlocked();
  }
  const editingBlocked = () => readOnly ? t("Read only", "Nur Ansicht") : toolBlocked();
  const renameSceneAllowed = useRef<() => boolean>(() => false);
  renameSceneAllowed.current = () => !!root.current && canRename && !editingBlocked();
  const applyObjectName = useRef<(id: string, before: string, label: string) => void>(() => {});
  applyObjectName.current = (id, before, label) => {
    if (!root.current || editingBlocked() || selectedIds.length !== 1 || selectedIds[0] !== id) return;
    const object = state.present.objects.find(item => item.id === id);
    if (object?.label === before) commitObject({ ...object, label });
  };
  const saveCommand: WorkbenchCommand = {
    id: 'save', label: t("Save", "Speichern"), shortcut: 'Strg/⌘+S',
    unavailable: () => readOnly ? t("Read only", "Nur Ansicht") : pendingForms > 0 || busyGesture() ? 'Laufende Eingabe zuerst abschließen'
      : !saveState.dirty ? 'Keine ungespeicherten Änderungen' : undefined,
    run: () => runStageCommand('save'),
  };
  const editCommands = {
    ...historyCommands(t,
      { run: () => runStageCommand('undo'), unavailable: () => editingBlocked() ?? (state.past.length ? undefined : 'Keine Änderung') },
      { run: () => runStageCommand('redo'), unavailable: () => editingBlocked() ?? (state.future.length ? undefined : 'Keine Änderung') },
    ),
    save: saveCommand,
    copy: { id: 'copy', label: 'Kopieren', shortcut: 'Strg/⌘+C', run: copy,
      unavailable: () => toolBlocked() ?? (!selectedIds.length ? 'Kein Bauteil ausgewählt' : undefined) },
    cut: { id: 'cut', label: 'Ausschneiden', shortcut: 'Strg/⌘+X', run: cut,
      unavailable: () => editingBlocked() ?? (!selectedIds.length ? 'Kein Bauteil ausgewählt' : undefined) },
    paste: { id: 'paste', label: t("Insert", "Einfügen"), shortcut: 'Strg/⌘+V', run: paste,
      unavailable: () => editingBlocked() ?? (!clipboard ? 'Zwischenablage leer' : undefined) },
    delete: { id: 'delete', label: 'Löschen', shortcut: 'Entf', run: removeCurrentSelection,
      unavailable: () => editingBlocked() ?? (!selectedIds.length && !selectedCableRunId && !selectedDimension ? 'Nichts ausgewählt' : undefined) },
    group: { id: 'group', label: 'Gruppieren', shortcut: 'G', run: () => commit(formGroup(state.present, selectedMembers, crypto.randomUUID())),
      unavailable: () => editingBlocked() ?? (!canFormGroup(state.present, selectedMembers) ? 'Auswahl kann nicht gruppiert werden' : undefined) },
    ungroup: { id: 'ungroup', label: 'Gruppe auflösen', shortcut: 'G', run: () => { if (selectedGroup) commit(ungroup(state.present, selectedGroup.id)); },
      unavailable: () => editingBlocked() ?? (!selectedGroup ? 'Keine Gruppe ausgewählt' : undefined) },
    connectHinges: {
      id: 'connect-hinges',
      label: t("Connect with hinges (DIN 56923)", "Mit Kulissenscharnier verbinden (DIN 56923)"),
      run: () => {
        const connectable = objects.filter(item => selectedSet.has(item.object.id) && isHingeConnectable(item.definition));
        const res = connectHingeChain(state.present, connectable);
        if (res.added > 0) {
          commit(res.layout);
          setSnapStatus(t(
            `Added ${res.added} loose-pin hinge connection(s) (DIN 56923).`,
            `${res.added} Kulissenscharnier-Verbindung(en) (DIN 56923) hinzugefügt.`,
          ));
        }
      },
      unavailable: () => {
        const blocked = editingBlocked();
        if (blocked) return blocked;
        const connectable = objects.filter(item => selectedSet.has(item.object.id) && isHingeConnectable(item.definition));
        if (connectable.length < 2) {
          return t("Select at least two hinge-connectable elements", "Mindestens zwei mit Scharnier verbindbare Bauteile wählen");
        }
        const previewRes = connectHingeChain(state.present, connectable);
        if (previewRes.added === 0) {
          return t("Selected elements are already connected", "Ausgewählte Bauteile sind bereits verbunden");
        }
      },
    },
    disconnectHinges: {
      id: 'disconnect-hinges',
      label: t("Disconnect hinges", "Scharnier-Verbindung trennen"),
      run: () => {
        const nextJoints = selectedIds.length >= 2
          ? state.present.joints.filter(j => !(selectedSet.has(j.a.object) && selectedSet.has(j.b.object)))
          : state.present.joints.filter(j => !(selectedSet.has(j.a.object) || selectedSet.has(j.b.object)));
        const removed = state.present.joints.length - nextJoints.length;
        if (removed > 0) {
          commit({ ...state.present, joints: nextJoints });
          setSnapStatus(t(
            `Removed ${removed} hinge connection(s).`,
            `${removed} Scharnier-Verbindung(en) getrennt.`,
          ));
        }
      },
      unavailable: () => {
        const blocked = editingBlocked();
        if (blocked) return blocked;
        if (!selectedIds.length) return t("No element selected", "Kein Bauteil ausgewählt");
        const hasJoint = selectedIds.length >= 2
          ? state.present.joints.some(j => selectedSet.has(j.a.object) && selectedSet.has(j.b.object))
          : state.present.joints.some(j => selectedSet.has(j.a.object) || selectedSet.has(j.b.object));
        if (!hasJoint) return t("No hinge connection on selection", "Keine Scharnier-Verbindung an der Auswahl");
      },
    },
    renameObject: { id: 'rename-object', label: 'Bauteil umbenennen', shortcut: 'F2', run: () => void renameObject(),
      unavailable: () => editingBlocked() ?? (!selected || selectedIds.length !== 1 ? 'Ein einzelnes Bauteil auswählen' : undefined) },
    renameScene: { id: 'rename-scene', label: t("Rename scene", "Bühnenbild umbenennen"), shortcut: 'F2', run: () => void renameScene(),
      unavailable: () => editingBlocked() ?? (!canRename ? 'Umbenennen nicht verfügbar' : undefined) },
  } satisfies Record<string, WorkbenchCommand>;
  const propertiesCommand: WorkbenchCommand = { id: 'properties', label: t("Show properties", "Eigenschaften anzeigen"), run: () => dock.setActive('properties') };
  const removeInspectedObject = useRef<(id: string) => void>(() => {});
  removeInspectedObject.current = id => {
    if (!root.current || readOnly || gestureBlocked() || selectedIds.length !== 1 || selectedIds[0] !== id) return;
    // PartInspector confirms discarding its pending fields before invoking this action.
    editCommands.delete.run();
  };
  const selectionCommands = [editCommands.connectHinges, editCommands.disconnectHinges, editCommands.renameObject,
    editCommands.copy, editCommands.cut, editCommands.paste, editCommands.group, editCommands.ungroup, editCommands.delete];
  const menu = useCommandContextMenu(workbench, toolBlocked);
  function contextInPlan(event: MouseEvent<SVGSVGElement>) {
    if (!workbench || !menu.open(event.currentTarget, { x: event.clientX, y: event.clientY })) return;
    event.preventDefault();
    lastPlanPoint.current = planPoint(event);
    const id = (event.target instanceof Element ? event.target.closest('[data-layout-object]') : null)?.getAttribute('data-layout-object');
    if (id && !selectedSet.has(id)) {
      const group = groupContaining(state.present, { kind: 'object', id });
      setSelectedIds(group?.members.map(member => member.id) ?? [id]);
      clearPlanSelection();
    }
  }
  function stockBatchBlocked() {
    if (readOnly) return t("Read only", "Nur Ansicht");
    if (pendingForms > 0) return t('Apply or discard pending property changes first.', 'Offene Eigenschaften zuerst übernehmen oder verwerfen.');
    if (busyGesture() || preview || insertion.current || dimensioning || cableDrawing || requisite) return 'Laufendes Werkzeug zuerst abschließen.';
    if (catalog.loading) return 'Bauteilrevisionen werden geladen …';
  }
  function capturePlanPointer(event: PointerEvent<SVGSVGElement>) {
    if (insertion.current && event.button === 0 && !readOnly) {
      lastPlanPoint.current = planPoint(event);
      runStageCommand('place', event.altKey);
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (cableDrawing !== null && event.button === 0 && !readOnly) {
      const at = planPoint(event);
      const rounded = { x: Math.round(at.x), y: Math.round(at.y) };
      lastPlanPoint.current = rounded;
      const last = cableDrawing.points.at(-1);
      if (last && last.x === rounded.x && last.y === rounded.y) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const points = [...cableDrawing.points, rounded];
      setCableDrawing({ points, cursor: rounded });
      setSnapStatus(points.length < 2
        ? t('Place the next point · Esc cancels.', 'Nächsten Punkt setzen · Escape bricht ab.')
        : t(`${points.length} points · Enter or double-click to finish · Esc cancels.`, `${points.length} Punkte · Enter oder Doppelklick beendet · Escape bricht ab.`));
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (objectPlacement.current && event.button === 0 && !readOnly) {
      const at = planPoint(event);
      lastPlanPoint.current = at;
      updatePlacement(at, event.altKey || !snapEnabled);
      commitPlacement();
      event.preventDefault();
      event.stopPropagation();
    }
  }
  function finishCableOnDoubleClick(event: { preventDefault(): void; clientX: number; clientY: number }) {
    if (cableDrawing === null || readOnly) return;
    event.preventDefault();
    const at = planPoint(event);
    const rounded = { x: Math.round(at.x), y: Math.round(at.y) };
    const last = cableDrawing.points.at(-1);
    const path = last && last.x === rounded.x && last.y === rounded.y ? cableDrawing.points : [...cableDrawing.points, rounded];
    finishCableDrawing(path);
  }

  const cablePanel = <CableRunsPanel runs={state.present.cableRuns ?? []} selectedId={selectedCableRunId}
    onSelect={id => {
      setSelectedCableRunId(id);
      setSelectedCableVertex(undefined);
      if (id) { setSelectedIds([]); setSelectedDimension(undefined); setFixtureSelection(undefined); }
    }}
    onClose={touch ? undefined : () => setCablesOpen(false)}
    onChange={cableRuns => { if (!readOnly && !busyGesture()) commit({ ...state.present, cableRuns }); }} />;
  const placing = !!(insertChoice || requisite || placingGhost);
  const touchHint = placing
    ? insertChoice && insertion.current ? t(`Tap to place · ${angleText(t, insertion.current.rotation)}`, `Zum Platzieren tippen · ${angleText(t, insertion.current.rotation)}`)
      : t('Tap to place', 'Zum Platzieren tippen')
    : cableDrawing ? t(`Tap to add a point · ${cableDrawing.points.length}`, `Punkt setzen · ${cableDrawing.points.length}`)
    : dimensioning ? dimensioning.b ? t('Tap to place the dimension', 'Maßlinie durch Tippen setzen')
      : dimensioning.a ? t('Tap the second point', 'Zweiten Punkt antippen') : t('Tap the first point', 'Ersten Punkt antippen')
    : selectedCableRunId ? t('Cable settings under Details', 'Kabelweg über „Details“ bearbeiten')
    : snapStatus ?? (selectedIds.length || selectedDimension
      ? t('Selection options under Actions', 'Auswahl über „Aktionen“ bearbeiten')
      : t('Tap to select · Pinch to zoom', 'Antippen wählt aus · Zwei Finger zoomen'));
  const auxiliaryOpen = venueOpen || exportsOpen;
  const auxiliaryWorkspace = venueOpen
    ? <section className="editor scene-editor"><VenuePanel workbench={workbench} workspaceId={workspaceId} sceneId={initial.id} venue={venue} venueId={initial.venueId}
      venueName={venueName} venueUpdateAvailable={venueUpdateAvailable} readOnly={readOnly}
      sceneLayout={state.present} onDirty={setVenueDirty} onClose={() => setVenueOpen(false)}
      onVenueRenamed={update => { setVenueName(update.name); setVenueVersionId(update.venueVersionId); }}
      onSaved={result => {
        setVenue(result.venue);
        setVenueVersionId(result.venueVersionId ?? venueVersionId);
        setVenueUpdateAvailable(result.venueUpdateAvailable);
        setState(history(result.layout));
        saver.adopt(result.layout, result.revision);
        setVenueDirty(false);
      }} /></section>
    : exportsOpen ? <section className="editor scene-editor"><RecipientDocumentWorkspace workspaceId={workspaceId} productionId={initial.productionId}
      seedSceneId={initial.id} seedVenueId={initial.venueId}
      liveScene={{ ...initial, name: sceneName, venueName, venueVersionId, venue, layout: state.present, revision: saveState.revision }}
      freezeDisabled={saveState.dirty} onClose={() => setExportsOpen(false)} /></section> : null;

  function locateIssue(ids: readonly string[]) {
    if (pendingForms > 0) {
      dock.setActive('properties');
      setSnapStatus(t('Apply or discard pending property changes first.', 'Offene Eigenschaften zuerst übernehmen oder verwerfen.'));
      return;
    }
    cancelGesture();
    cancelInsertion();
    clearPlanSelection();
    const affected = state.present.objects.filter(object => ids.includes(object.id));
    if (!affected.length) return;
    setSelectedIds(affected.map(object => object.id));
    if (view !== 'plan') setStageFrame(value => value + 1);
    if (view === 'stage') return;
    setViewZoom(1.5);
    setViewPan({
      x: affected.reduce((sum, object) => sum + object.x, 0) / affected.length - venue.width / 2,
      y: affected.reduce((sum, object) => sum + object.y, 0) / affected.length - venue.depth / 2,
    });
  }
  function changeTask(next: SceneTask) {
    cancelGesture();
    cancelInsertion();
    setDimensioning(null);
    setCableDrawing(null);
    setRequisite(undefined);
    setToolMenu(undefined);
    setTask(next);
    setIssuesOpen(next === 'Prüfung');
    if (next === 'Licht') { setView('stage'); dock.setActive('lighting'); }
    else if (next === 'Prüfung') setView('plan');
    else { setView('plan'); dock.setActive('properties'); }
    if (next === 'Technik') setPlanDisplay({ ...defaultPlanDisplay, showObjectNames: false });
    else if (next === 'Bestand') setPlanDisplay({ ...defaultPlanDisplay, showTrusses: false, showLightingFixtures: false });
    else setPlanDisplay(defaultPlanDisplay);
  }
  const taskCommands = SCENE_TASKS.map((name): WorkbenchCommand => ({
    id: `task-${name}`, label: t(`Task · ${ENGLISH_TASKS[name]}`, `Arbeitsplatz · ${name}`),
    unavailable: () => task === name ? t("Already active", "Bereits aktiv") : undefined,
    run: () => changeTask(name),
  }));
  const viewCommands = (['plan', 'stage', 'split'] as const).map(mode => ({
    mode,
    command: {
      id: `view-${mode}`, label: t(`View · ${ENGLISH_VIEWS[mode]}`, `Ansicht · ${VIEW_LABELS[mode]}`),
      unavailable: () => mode === 'split' && narrowEditor ? t("Not enough room for two views", "Nicht genug Platz für zwei Ansichten") : undefined,
      run: () => {
        if (mode === 'stage') cancelInsertion();
        setView(mode);
      },
    } satisfies WorkbenchCommand,
  }));
  function resetWorkbench() {
    changeTask('Bühnenbild');
    presentation.reset();
    setObjectListOpen(false);
    setLibraryBesideViewport(false);
    split.reset();
    setViewZoom(1);
    setViewPan({ x: 0, y: 0 });
  }
  const showViewportToggle = workbench && viewMode === 'split' && (!narrowEditor || !!split.maximized);
  const viewportToggleDisabled = busyGesture() || !!(insertion.current || dimensioning || cableDrawing || requisite);
  const plan = <div className="plan-workspace" hidden={workbench && view === 'stage'}>
    <div className="plan-canvas">
      <div className="plan-viewbar"><h3>Grundriss <span>2D</span></h3>
        <div className="plan-zoom">
          <button type="button" className="quiet" onClick={() => setViewZoom(zoom => Math.min(8, zoom * 1.25))} title={t("Zoom in on the plan", "Grundriss vergrößern")} aria-label={t("Zoom in", "Vergrößern")}><ToolIcon name="plus" /></button>
          <button type="button" className="quiet" onClick={() => setViewZoom(zoom => Math.max(0.4, zoom / 1.25))} title={t("Zoom out on the plan", "Grundriss verkleinern")} aria-label={t("Zoom out", "Verkleinern")}><ToolIcon name="minus" /></button>
          <button type="button" className="quiet" title="Ganze Bühne zeigen" onClick={() => { setViewZoom(1); setViewPan({ x: 0, y: 0 }); }}>Passend</button>
          <span className="muted">{Math.round(viewZoom * 100)} %</span>
          {showViewportToggle && <SpatialViewportToggle split={split} viewport="plan" disabled={viewportToggleDisabled} />}
        </div>
      </div>
      <svg ref={svg} tabIndex={-1} data-testid="plan-canvas" role="img" aria-label={t("Venue floor plan", "Grundriss der Spielstätte")}
      className={insertChoice || requisite || placingGhost || dimensioning || cableDrawing ? 'placing-cursor' : undefined}
      viewBox={`${viewCx - viewWidth / 2} ${-(viewCy + viewHeight / 2)} ${viewWidth} ${viewHeight}`}
      {...planGestures} onPointerDownCapture={event => {
        planGestures.onPointerDownCapture(event);
        if (!event.isPropagationStopped()) capturePlanPointer(event);
      }} onDoubleClick={finishCableOnDoubleClick}
      onContextMenu={workbench ? contextInPlan : undefined}
      onDragOver={workbench ? catalogueDragOver : undefined} onDrop={workbench ? catalogueDrop : undefined}
      onDragLeave={workbench ? event => {
        if (catalogueDrag.current && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
          clearGestureFeedback();
        }
      } : undefined}
      onPointerDown={backgroundPointer} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={event => {
        if (insertion.current) cancelInsertion();
        endDrag(event);
      }}>
      <defs><pattern id="metre-grid" width="1000" height="1000" patternUnits="userSpaceOnUse">
        <path d="M 1000 0 L 0 0 0 1000" fill="none" stroke="#d8dfd2" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </pattern></defs>
      <PlanVenue venue={venue} shown={shown} readOnly={readOnly} planDisplay={planDisplay}
        fixtureSelection={fixtureSelection} pickVenueFixture={pickVenueFixture} />
      <PlatformLayer venuePlatforms={venue.platforms ?? []} layoutPlatforms={[]}
        venueStairs={venue.stairs ?? []} layoutStairs={[]} readOnly display={planDisplay}
        onSelect={() => {}} />
      <PlanObjects objects={objects} selectedIds={selectedSet} overlapIds={overlapIds} readOnly={readOnly}
        planDisplay={planDisplay} previewId={insertion.current?.id} start={beginObjectDrag} />
      <PlanJoints joints={shown.joints} objects={objects} selectedIds={selectedSet} planDisplay={planDisplay} />
      <PlaceholderLayer placeholders={shown.placeholders ?? []} selectedId={selectedIds[0]} readOnly={readOnly}
        groupedIds={new Set()} display={planDisplay}
        onPointerDown={(event, item) => {
          if (event.button !== 0 || busyGesture()) return;
          event.stopPropagation();
          setSelectedIds([item.id]);
          setFixtureSelection(undefined);
          setSelectedDimension(undefined);
          setSelectedCableRunId(undefined);
        }} />
      <InfrastructureMarks pins={venue.connectionPoints ?? []} corridors={venue.cableRoutingCorridors ?? []} display={planDisplay} />
      <CableRunMarks runs={shown.cableRuns ?? []} selectedId={selectedCableRunId} selectedVertexIndex={selectedCableVertex}
        draftPath={cableDraftPath} readOnly={readOnly || !!cableDrawing}
        onPathPointerDown={readOnly || cableDrawing ? undefined : (event, runId) => {
          if (busyGesture()) return;
          const at = planPoint(event);
          if (selectedCableRunId === runId) {
            const run = state.present.cableRuns?.find(item => item.id === runId);
            const insert = run && run.path.length < 500 ? nearestCableRunInsert(run, at, Number.POSITIVE_INFINITY) : undefined;
            if (run && insert) {
              commit({
                ...state.present,
                cableRuns: (state.present.cableRuns ?? []).map(item => item.id === runId
                  ? insertCableRunVertex(item, insert.afterIndex, insert.point) : item),
              });
              setSelectedCableVertex(insert.afterIndex + 1);
              setCablesOpen(true);
              focusPlan();
              return;
            }
          }
          setSelectedIds([]);
          setSelectedDimension(undefined);
          setFixtureSelection(undefined);
          setSelectedCableRunId(runId);
          setSelectedCableVertex(undefined);
          setCablesOpen(true);
          focusPlan();
        }}
        onVertexPointerDown={readOnly || cableDrawing ? undefined : (event, runId, index) => {
          if (event.button !== 0 || busyGesture()) return;
          event.stopPropagation();
          event.preventDefault();
          setSelectedIds([]);
          setSelectedDimension(undefined);
          setFixtureSelection(undefined);
          setSelectedCableRunId(runId);
          setSelectedCableVertex(index);
          setCablesOpen(true);
          focusPlan();
          const start = state.present;
          cableVertexDrag.current = { runId, index, start, latest: start };
          setPreview(start);
          svg.current?.setPointerCapture(event.pointerId);
        }} />
      <OverheadMarks boxes={venue.overheadBoxes ?? []} display={planDisplay} />
      <TrussMarks trusses={venue.trusses ?? []} display={planDisplay} hangPlan={venue.hangPlan} />
      <CurtainMarks curtains={sceneCurtains} selectedIds={fixtureSelection?.kind === 'curtain' ? [fixtureSelection.id] : []}
        display={planDisplay}
        onPointerDown={readOnly ? undefined : (event, id) => {
          event.stopPropagation();
          if (event.button !== 0 || busyGesture()) return;
          pickVenueFixture({ kind: 'curtain', id });
        }} />
      <KeepClearMarks zones={venue.keepClearZones ?? []} display={planDisplay} />
      <CentrelineMark centreline={venue.stageCentreline} showLabel={planDisplay.showTexts} />
      <MeasureLayer lines={shown.measureLines ?? []} />
      <AlignmentGuides guides={guides} />
      {rotationHandle}
      {marqueePreview && (() => {
        const box = normalizeBounds(marqueePreview.start, marqueePreview.current);
        return <rect data-testid="selection-marquee" className="selection-marquee"
          x={box.minX} y={-box.maxY} width={box.maxX - box.minX} height={box.maxY - box.minY}
          pointerEvents="none" vectorEffect="non-scaling-stroke" />;
      })()}
      {dimensioning && <rect data-testid="dimension-target" x={viewCx - viewWidth / 2} y={-(viewCy + viewHeight / 2)} width={viewWidth} height={viewHeight}
        fill="white" fillOpacity={0} pointerEvents="all" onPointerDown={pickDimension} onPointerMove={hoverDimension} />}
      <DimensionLayer dimensions={resolvedDimensions} preview={dimensionPreview} selectedId={selectedDimension}
        passPointer={dimensioning !== null} snapRadius={dimensionReach(16)}
        snaps={dimensioning ? [dimensioning.a?.point, dimensioning.b?.point, dimensioning.hover?.point].flatMap(item => item ? [item] : []) : []}
        onSelect={selectDimension} />
    </svg></div>
    {!touch && (insertChoice || requisite || placingGhost) && <p className="plan-placement-hint" role="status">{requisite
      ? t(`Click the plan to place “${requisite.name}” · Esc cancels.`, `„${requisite.name}“: Position im Grundriss anklicken · Escape bricht ab.`)
      : insertChoice
      ? t(`Click the plan to place “${insertChoice.label}” · Esc cancels.`, `„${insertChoice.label}“: Position im Grundriss anklicken · Escape bricht ab.`)
      : t('Click to place · Esc cancels.', 'Klicken zum Platzieren · Escape bricht ab.')}</p>}
    {!workbench && <div className="plan-status" aria-live="polite">
      {warnings.map(issue => <p key={issue.key} className="warning" data-testid={issue.category === 'overlap' ? 'object-overlap' : undefined}>{issue.message}</p>)}
    </div>}
  </div>;

  const stage = <StageView viewportScope={workbench ? venueVersionId : undefined} layout={shown} venue={venue} assets={workspaceAssets.assets} workspaceId={workspaceId} selectedIds={selectedIds}
    viewportAction={showViewportToggle && <SpatialViewportToggle split={split} viewport="stage" disabled={viewportToggleDisabled} />}
    pivot={selectionPivot(state.present, selectedMembers)} frameSelectionRequest={stageFrame} snapEnabled={snapEnabled} planDisplay={planDisplay}
    onFeedbackCaptureReady={setFeedbackCapture}
    onSelect={(id, additive) => { if (!busyGesture()) setSelectedIds(current => additive ? [...new Set([...current, id])] : [id]); }}
    onClearSelection={() => { if (!busyGesture()) setSelectedIds([]); }}
    onTransform={readOnly ? undefined : stageTransform}
    onPushPull={readOnly ? undefined : stageResize}
    onPaintFace={readOnly ? undefined : (objectId, face, finish, options) => {
      if (!busyGesture()) commit(paintObjectFace(state.present, objectId, face, finish, options));
    }}
    resizeScope="scene" resizeDocument={resizeDocument}
    onLightingChange={readOnly ? undefined : lighting => { if (!busyGesture()) commit({ ...state.present, lighting }); }}
    onLightLooksChange={readOnly ? undefined : patch => { if (!busyGesture()) commit({ ...state.present, ...patch }); }}
    onHangPlanChange={readOnly ? undefined : hangPlan => {
      if (busyGesture()) return;
      setVenue(current => ({ ...current, hangPlan }));
      setVenueDirty(true);
    }} />;

  return <>{auxiliaryWorkspace}<SurfaceRegistryProvider workspaceId={workspaceId} productionId={initial.productionId}>
    <EditorDockContext value={dock}>
      <section ref={root} className="editor editor-shell scene-editor" data-v3={workbench || undefined} {...presentation.attributes}
        hidden={auxiliaryOpen} data-focus={focused && !auxiliaryOpen || undefined}
        aria-label={t("Edit stage layout", "Bühnenbild bearbeiten")}>
        {!auxiliaryOpen && <EditorMenuBar>
          <EditorMenu label={t("File", "Datei")}>
            {workbench && <CommandButton command={saveCommand} />}
            <button type="button" onClick={() => { if (workbench) cancelInsertion(); setExportsOpen(true); }}>Ausgabe erstellen</button>
            <button type="button" data-testid="export-gltf" disabled={exchangeBlocked} title={exchangeBlocked ? 'Erst speichern, dann exportieren.' : 'Bühnenbild und Spielstätte als glTF-Datei (.glb) für Visualisierungen'}
              onClick={() => void exportExchange('gltf')}>Export als glTF (.glb)</button>
            <button type="button" data-testid="export-mvr" disabled={exchangeBlocked} title={exchangeBlocked ? 'Erst speichern, dann exportieren.' : 'Bühnenbild als MVR-Datei (DIN SPEC 15801) für Lichtpulte und Visualisierer'}
              onClick={() => void exportExchange('mvr')}>Export als MVR</button>
            <button type="button" onClick={onClose}>Bühnenbild schließen</button>
          </EditorMenu>
          <EditorMenu label={t("Edit", "Bearbeiten")}>
            {workbench ? <>
              <CommandButton command={editCommands.undo} />
              <CommandButton command={editCommands.redo} />
              {selectionCommands.map(command => <CommandButton command={command} key={command.id} />)}
              <CommandButton command={editCommands.renameScene} />
            </> : <>
              <button type="button" disabled={!selectedIds.length} onClick={copy}>Kopieren</button>
              <button type="button" disabled={readOnly || !selectedIds.length} onClick={cut}>Ausschneiden</button>
              <button type="button" disabled={readOnly || !clipboard} onClick={paste}>{t("Insert", "Einfügen")}</button>
              <button type="button" disabled={readOnly || !selectedIds.length} onClick={removeSelected}>Löschen</button>
              <button type="button" disabled={readOnly || !canFormGroup(state.present, selectedMembers)}
                title="Gruppieren (G oder Strg+G)" aria-keyshortcuts="G Control+G"
                onClick={() => commit(formGroup(state.present, selectedMembers, crypto.randomUUID()))}>Gruppieren</button>
              <button type="button" disabled={readOnly || !selectedGroup}
                title="Gruppe auflösen (G oder Strg+G)" aria-keyshortcuts="G Control+G"
                onClick={() => selectedGroup && commit(ungroup(state.present, selectedGroup.id))}>Gruppe auflösen</button>
            </>}
          </EditorMenu>
          <EditorMenu label={t("View", "Ansicht")}>
            {workbench && <SpatialViewOptions presentation={presentation} onReset={resetWorkbench} showWidth={!!dock.active} canMoveDock disabled={busyGesture()} />}
            {workbench && wideEditor && <label className="split-control">
              <input type="checkbox" checked={libraryBesideViewport} onChange={event => {
                if (event.target.checked && dock.active === 'library') dock.setActive('properties');
                setLibraryBesideViewport(event.target.checked);
              }} /> Bibliothek links anzeigen
            </label>}
            <button type="button" onClick={() => dock.setOpen('properties', open => !open)}>{dock.active === 'properties' ? 'Eigenschaften ausblenden' : 'Eigenschaften einblenden'}</button>
            <button type="button" onClick={() => dock.setActive('display')}>Anzeige einstellen</button>
            <button type="button" onClick={() => dock.setActive('lighting')}>Licht einstellen</button>
            <SpatialSplitOptions split={split} visible={viewMode === 'split' && !narrowEditor} canStack={workbench} />
            <button type="button" onClick={toggleFullscreen}>Vollbild umschalten</button>
            <button type="button" onClick={() => { if (workbench) cancelInsertion(); setVenueOpen(true); }}>Spielstätte bearbeiten</button>
          </EditorMenu>
          <EditorMenu label={t("Insert", "Einfügen")}>
            <button type="button" onClick={() => { if (!sideLibraryOpen) dock.setActive('library'); }}>{t("Open library", "Bibliothek öffnen")}</button>
          </EditorMenu>
          <EditorMenu label={t("Help", "Hilfe")}>
            {!localCapabilities.local && <FeedbackButton />}
            <button type="button" onClick={() => setHelpOpen(open => !open)}>{helpOpen ? 'Bedienung ausblenden' : 'Bedienung anzeigen'}</button>
            <a href="#/hilfe">Zur vollständigen Hilfe</a>
          </EditorMenu>
          {workbench && <CommandPalette canOpen={() => !busyGesture() && !insertion.current && !dimensioning && !cableDrawing}
            commands={[...Object.values(editCommands),
              { id: 'catalogue', label: 'Bauteilbibliothek im Bühnenbild öffnen', run: () => { if (!sideLibraryOpen) dock.setActive('library'); } },
              propertiesCommand, presentation.focusCommand, ...taskCommands, ...viewCommands.map(entry => entry.command),
              { id: 'stock-batch', label: t("Assign stock", "Bestand zuordnen"), keywords: 'Bestandsstücke Materialbedarf', unavailable: stockBatchBlocked, run: () => {
                if (task !== 'Bestand') changeTask('Bestand');
                dock.setActive('properties');
              } },
            ]} />}
        </EditorMenuBar>}
        <header className="editor-toolbar editor-heading compact-editor-heading">
          <button type="button" className="quiet back-button" onClick={onClose} title={t("Back to overview", "Zur Übersicht")} aria-label={t("Back to overview", "Zur Übersicht")}><ToolIcon name="back" /></button>
          <div className="scene-title"><h2 title={sceneName}>{sceneName}</h2><span className="scene-context"
            title={workbench ? `${initial.productionName} · ${venueName} · Spielstättenfassung ${venueVersionId}` : undefined}>{initial.productionName} · {venueName}</span></div>
          {!readOnly && <HistoryButtons
            canUndo={workbench ? !editCommands.undo.unavailable() : !preview && state.past.length > 0}
            canRedo={workbench ? !editCommands.redo.unavailable() : !preview && state.future.length > 0}
            onUndo={() => workbench ? dispatchCommand(editCommands.undo) : runStageCommand('undo')}
            onRedo={() => workbench ? dispatchCommand(editCommands.redo) : runStageCommand('redo')} />}
          {workbench && <label className="workbench-task"><span>{t("Task", "Arbeitsplatz")}</span>
            <select aria-label={t("Task", "Arbeitsplatz")} value={task} onChange={event => {
              const index = event.target.selectedIndex;
              const command = taskCommands[index];
              if (command) dispatchCommand(command);
            }}>
              {SCENE_TASKS.map(name => <option key={name} value={name}>{t(ENGLISH_TASKS[name], name)}</option>)}
            </select>
          </label>}
          {workbench && <SpatialFocusRestore presentation={presentation} />}
          {workbench && focused && !touch && (insertion.current || busyGesture() || dimensioning || cableDrawing || requisite) &&
            <button type="button" className="quiet focus-restore" onClick={cancelTool}>{t("Cancel tool", "Werkzeug abbrechen")}</button>}
          {canRename && !readOnly && <button type="button" className="quiet"
            disabled={workbench && !!editCommands.renameScene.unavailable()} title={workbench ? 'Bühnenbild umbenennen (F2)' : undefined}
            onClick={() => workbench ? dispatchCommand(editCommands.renameScene) : void renameScene()}>{t("Rename", "Umbenennen")}</button>}
          {!readOnly && <SnapToggle enabled={snapEnabled} onChange={setSnapEnabled} />}
          <span className={`save-state save-status save-${saveState.status}`} role="status">
            {pendingForms > 0
              ? t("Unapplied input", "Nicht übernommene Eingaben")
              : saveState.status === 'conflict' && saveState.conflictKind === 'lease'
                ? t("Editing lease expired", "Bearbeitung abgelaufen")
                : workbench && permissionReadOnly ? t("Read only", "Nur Ansicht") : t(saveLabels[saveState.status][0], saveLabels[saveState.status][1])}
          </span>
          {saveState.status === 'failed' && <button type="button" onClick={() => saver.retry()}>{t("Retry save", "Erneut speichern")}</button>}
          {permissionReadOnly && onRequestEditing && <button type="button" onClick={onRequestEditing}>{t("Request editing", "Bearbeitung anfordern")}</button>}
          <div className="workspace-viewbar" role="toolbar" aria-label={t("Views", "Ansichten")}>
            <div className="view-modes">{viewCommands.filter(entry => !entry.command.unavailable()).map(({ mode, command }) =>
              <button key={mode} type="button" className="quiet" aria-pressed={(narrowEditor ? view : viewMode) === mode}
                onClick={() => dispatchCommand(command)}>{t(ENGLISH_VIEWS[mode], VIEW_LABELS[mode])}</button>)}</div>
            <button type="button" className="quiet" onClick={toggleFullscreen} title={t("Full screen", "Vollbild")} aria-label={t("Full screen", "Vollbild")}><ToolIcon name="expand" /></button>
          </div>
        </header>
        {['failed', 'conflict'].includes(saveState.status) && <div className="error" role="alert">
          <p>{saveState.status === 'conflict'
            ? saveState.conflictKind === 'lease'
              ? 'Die Bearbeitungsberechtigung ist abgelaufen. Ihre Änderungen bleiben hier erhalten und werden nicht überschrieben.'
              : 'Eine neuere Fassung ist gespeichert. Ihre Änderungen bleiben hier erhalten und werden nicht darübergeschrieben.'
            : 'Ihre Änderungen sind noch nicht gespeichert. Prüfen Sie die Verbindung.'}</p>
          <button type="button" onClick={downloadDraft}>Lokalen Entwurf herunterladen</button>
          <button type="button" disabled={recovering} onClick={() => void recoverDraft()}>Entwurf als Bühnenbildvorlage sichern</button>
          {recoveryMessage && <p role="status">{recoveryMessage}</p>}
        </div>}
        {catalogMessage && <p role="alert" className="error">{catalogMessage}</p>}
        <div className="tool-rail" role="toolbar" aria-label={t("Tools", "Werkzeuge")}>
          <button type="button" aria-pressed={!insertChoice && !dimensioning && !cableDrawing && !placingGhost} className={insertChoice || dimensioning || cableDrawing || placingGhost ? '' : 'active'}
            onClick={() => {
              cancelInsertion(); setToolMenu(undefined); setDimensioning(null); setCableDrawing(null);
              setSelectedDimension(undefined); setSelectedCableRunId(undefined); setSelectedCableVertex(undefined);
              cancelPlacement(); setSnapStatus(undefined);
            }} title={t("Select, move, rotate (Esc)", "Auswählen, verschieben, drehen (Esc)")} aria-label={t("Select", "Auswahl")}>
            <ToolIcon name="select" /><span>{t("Select", "Auswahl")}</span>
          </button>
          <button type="button" aria-pressed={dimensioning !== null} disabled={readOnly || !!preview || (state.present.dimensions ?? []).length >= 200}
            onClick={() => {
              cancelPlacement(); cancelInsertion(); setToolMenu(undefined); setCableDrawing(null); setSelectedDimension(undefined);
              if (dimensioning) { setDimensioning(null); setSnapStatus(undefined); }
              else {
                setDimensioning({});
                setSnapStatus(t('Choose the first point. The red dot marks a corner or edge midpoint. Esc cancels.', 'Ersten Punkt wählen. Der rote Punkt zeigt Ecke oder Kantenmitte. Escape bricht ab.'));
              }
            }} title={t("Measure between two points, then drag the dimension line", "Maß zwischen zwei Punkten, dann die Maßlinie zur Seite ziehen")} aria-label={t("Measure between two points", "Maß hinzufügen")}>
            <ToolIcon name="measure" /><span>{t("Measure", "Maß")}</span>
          </button>
          <button type="button" aria-pressed={cableDrawing !== null} disabled={readOnly || !!preview || (state.present.cableRuns ?? []).length >= 250}
            onClick={() => {
              cancelPlacement(); cancelInsertion(); setToolMenu(undefined); setDimensioning(null);
              setSelectedCableRunId(undefined); setSelectedCableVertex(undefined); setCablesOpen(true);
              if (cableDrawing) { setCableDrawing(null); setSnapStatus(undefined); }
              else {
                if (touch && narrowEditor) dock.setActive(null);
                setCableDrawing({ points: [] });
                setSnapStatus(t('Click to add cable points · Enter or double-click to finish · Esc cancels.', 'Kabel-Polylinie: Punkte im Grundriss setzen · Enter oder Doppelklick beendet · Escape bricht ab.'));
              }
            }} title={t("Draw actual cable route as a polyline", "Tatsächlichen Kabelweg als Polylinie zeichnen")} aria-label={t("Draw cable", "Kabel zeichnen")}>
            <ToolIcon name="line" /><span>{t("Cable", "Kabel")}</span>
          </button>
          {toolGroups.map(group => {
            const primary = group.choices.find(choice => choiceKey(choice) === lastUsed[group.category]) ?? group.choices[0]!;
            const placing = !!insertChoice && group.choices.some(choice => choiceKey(choice) === choiceKey(insertChoice));
            return <div key={group.category} className="wall-tool">
              <button type="button" className={`wall-tool-primary${placing ? ' active' : ''}`} aria-pressed={placing}
                disabled={readOnly || catalog.loading} onClick={() => chooseInsert(primary, group.category)}
                title={t(`Insert ${primary.label}`, `${primary.label} einsetzen`)} aria-label={t(`${group.category} · Insert ${primary.label}`, `${group.category} · ${primary.label} einsetzen`)}>
                <ToolIcon name={CATEGORY_ICONS[group.category] ?? 'plus'} /><span>{group.category}</span>
              </button>
              {group.choices.length > 1 && <button type="button" className="wall-tool-menu" disabled={readOnly || catalog.loading}
                aria-haspopup="dialog" aria-expanded={toolMenu?.category === group.category}
                title={`${group.category}: alle Bauteile und Größen`} aria-label={t(`${group.category}: more parts`, `${group.category}: weitere Bauteile`)}
                onClick={event => {
                  const box = event.currentTarget.getBoundingClientRect();
                  setToolMenu(open => open?.category === group.category ? undefined
                    : { category: group.category, left: box.right + 6, top: Math.max(8, Math.min(box.top, window.innerHeight - 360)) });
                }}><span aria-hidden="true">▸</span></button>}
            </div>;
          })}
          {workbench && <button type="button" className="quiet" ref={objectListToggle} aria-expanded={objectListOpen}
            aria-controls={objectListOpen ? 'workbench-object-list' : undefined} onClick={() => setObjectListOpen(value => !value)}>
            <ToolIcon name="tray" /><span>{t("Objects", "Objekte")}</span>
          </button>}
          <button type="button" onClick={() => { setToolMenu(undefined); if (!sideLibraryOpen) dock.setActive('library'); }} title={t("All parts in the library", "Alle Bauteile in der Bibliothek")} aria-label={t("More… Open library", "Mehr … Bibliothek öffnen")}>
            <ToolIcon name="library" /><span>{t("More…", "Mehr …")}</span>
          </button>
        </div>
        {!touch && cablesOpen && cablePanel}
        {openGroup && toolMenu && <>
          <div className="tool-menu-backdrop" onPointerDown={() => setToolMenu(undefined)} />
          <div className="wall-type-dialog tool-menu" role="dialog" aria-label={openGroup.category} style={{ left: toolMenu.left, top: toolMenu.top }}>
            <header><strong>{openGroup.category} einsetzen</strong>
              <button type="button" className="quiet" aria-label={t("Close", "Schließen")} onClick={() => setToolMenu(undefined)}>×</button></header>
            <div className="wall-type-choices">{openGroup.choices.map(choice => {
              const [name, size] = choice.label.split(' · ');
              return <button key={choiceKey(choice)} type="button" aria-label={choice.label} onClick={() => chooseInsert(choice, openGroup.category)}>
                <strong>{name}</strong>{size && <span>{size}</span>}
              </button>;
            })}</div>
          </div>
        </>}
        <div className="workspace-main editor-grid dock-grid" data-dock-open={!!dock.active && !(sideLibraryOpen && dock.active === 'library')}
          data-object-list={objectListOpen || undefined} data-side-library={sideLibraryOpen && !focused || undefined}>
          {workbench && objectListOpen && !focused && <ObjectList objects={state.present.objects} groups={state.present.groups ?? []}
            batchSelection={task === 'Bestand'} selected={selectedSet} onSelect={(ids, keepOpen) => {
              if (pendingForms > 0) { dock.setActive('properties'); return; }
              cancelGesture();
              cancelInsertion();
              clearPlanSelection();
              setSelectedIds(ids);
              dock.setActive('properties');
              if (narrowEditor && !keepOpen) { setObjectListOpen(false); objectListToggle.current?.focus(); }
            }} onClose={() => {
              setObjectListOpen(false);
              objectListToggle.current?.focus();
            }} />}
          <div className={`editor-canvas editor-views editor-view-${view}`} data-mode={view}
            style={view === 'split' ? split.style : undefined}>
            {(workbench || view !== 'stage') && plan}
            {workbench
              ? (stageVisited || view !== 'plan') && <div className="workbench-stage-host" hidden={view === 'plan'}
                {...menu.canvasHandlers}>{stage}</div>
              : view !== 'plan' && stage}
          </div>
          <EditorDock dock={dock} stageVisible={view !== 'plan'} onShowStage={() => setView('stage')}
            sideLibrary={sideLibraryOpen ? { close: () => {
              if (dock.active === 'library') dock.setActive(null);
              setLibraryBesideViewport(false);
            } } : undefined}
            display={<PlanDisplayToggles value={planDisplay} onChange={setPlanDisplay} />}
            library={<div className="part-library"><h3>Bauteile</h3>
              {workbench ? <InsertionCatalogue parts={catalog.summaries} index={catalog.index} objects={state.present.objects}
                stock={stockItems} stockStatus={stockStatus} counts={stockCounts} loading={catalog.loading}
                readOnly={readOnly} onInsert={chooseInsert}
                onDrag={view !== 'stage' ? { start: startCatalogueDrag, end: endCatalogueDrag } : undefined} /> : <>
                <p className="muted">Die gängigen Bauteile stehen links in der Werkzeugleiste, nach Art sortiert.</p>
                {allParts.map(part => <div key={part.id} className="library-row"><div><strong>{part.name}</strong><br /><span className="muted">{part.category}</span></div>
                  <button type="button" disabled={readOnly} onClick={() => chooseInsert({ partId: part.id, revision: part.latestRevision, label: part.name })}>Einsetzen</button></div>)}
              </>}
              <SurfaceRegistryPanel readOnly={readOnly} />
              <RequisitenPanel workspaceId={workspaceId} readOnly={readOnly} assets={workspaceAssets.assets}
                onChanged={() => void workspaceAssets.reload()}
                onPlace={asset => { cancelInsertion(); setRequisite(asset); dock.closeAfterPlacement(); }} />
            </div>}
            properties={<>
              {workbench && task === 'Bestand' && <StockBatchPanel layout={state.present}
                resolved={committedObjects} selected={selectedSet} stock={stockItems} stockStatus={stockStatus} demand={stockReview?.rows}
                reason={stockBatchBlocked()} onCommit={layout => { if (!stockBatchBlocked()) commit(layout); }} />}
              {selectedCurtain
              ? <aside className="wall-inspector"><h3>Molton-Vorhang</h3>
                <FixtureChoices curtains={sceneCurtains} doors={venueDoors} selected={fixtureSelection} onPick={pickVenueFixture} />
                <VenueCurtainOpenForm key={selectedCurtain.id} openPercent={selectedCurtain.openPercent} readOnly={readOnly}
                  onPendingChange={pending => setPendingForms(count => adjustPendingCount(count, pending))}
                  onApply={openPercent => { if (!busyGesture()) commit(setCurtainOpenPercent(state.present, selectedCurtain.id, openPercent)); }} />
              </aside>
              : selectedVenueDoor
              ? <aside className="wall-inspector"><h3>Spielstättentür</h3>
                <FixtureChoices curtains={sceneCurtains} doors={venueDoors} selected={fixtureSelection} onPick={pickVenueFixture} />
                <VenueDoorOpenForm key={selectedVenueDoor.id} openPercent={effectiveVenueDoorOpen(selectedVenueDoor, shown)} readOnly={readOnly}
                  onPendingChange={pending => setPendingForms(count => adjustPendingCount(count, pending))}
                  onApply={doorOpenPercent => { if (!busyGesture()) commit(setVenueDoorOpenPercent(state.present, selectedVenueDoor.id, doorOpenPercent)); }} />
              </aside>
              : selectedDimension
              ? <aside className="wall-inspector"><h3>Maß</h3><p className="muted">{touch ? t('Use Actions to delete the selected dimension.', 'Ausgewähltes Maß über „Aktionen“ löschen.') : 'Ausgewähltes Maß ist orange hervorgehoben. Entf löscht es · Escape hebt die Auswahl auf.'}</p></aside>
              : selectedCableRunId
              ? touch && !readOnly ? cablePanel : <aside className="wall-inspector"><h3>Kabelweg</h3>
                {!readOnly && <p className="muted">Kabelweg orange. Nochmal auf die Linie klicken fügt einen Zwischenpunkt ein · Zwischenpunkt + Entf entfernt ihn · Entf ohne Punktwahl löscht den Weg · Endpunkte nur verschieben.</p>}
              </aside>
              : selectedGroup
              ? <GroupInspector layout={state.present} picked={selectedMembers} readOnly={readOnly}
                onPendingChange={pending => setPendingForms(count => adjustPendingCount(count, pending))}
                onChange={commit} />
              : selected
              ? <PartInspector item={selected} summary={summaryById.get(selected.object.part.id)}
                latestRevision={latestById.get(selected.object.part.id)} stockItems={stockItems}
                assignedElsewhere={stockAssignments(shown.objects, selected.object.id)}
                supports={supportOptions} readOnly={readOnly}
                joints={shown.joints}
                otherObjects={shown.objects
                  .filter(other => other.id !== selected.object.id)
                  .map(other => {
                    const resolvedOther = objects.find(item => item.object.id === other.id);
                    return {
                      id: other.id,
                      label: other.label || other.id.slice(0, 8),
                      hingeConnectable: resolvedOther ? isHingeConnectable(resolvedOther.definition) : false,
                    };
                  })}
                onConnect={(targetId, variant, count) => {
                  const targetResolved = objects.find(o => o.object.id === targetId);
                  let { aConn, bConn } = targetResolved
                    ? findBestHingeEndpoints(selected, targetResolved)
                    : { aConn: 'kulissenscharnier', bConn: 'kulissenscharnier' };
                  const samePair = (j: Joint) =>
                    (j.a.object === selected.object.id && j.a.connector === aConn && j.b.object === targetId && j.b.connector === bConn)
                    || (j.b.object === selected.object.id && j.b.connector === aConn && j.a.object === targetId && j.a.connector === bConn);
                  if (state.present.joints.some(samePair)) {
                    let n = 2;
                    while (state.present.joints.some(j =>
                      (j.a.object === selected.object.id && j.a.connector === `kulissenscharnier-${n}`)
                      || (j.b.object === selected.object.id && j.b.connector === `kulissenscharnier-${n}`),
                    )) n++;
                    aConn = `kulissenscharnier-${n}`;
                    bConn = `kulissenscharnier-${n}`;
                  }
                  commit({
                    ...state.present,
                    joints: [
                      ...state.present.joints,
                      {
                        id: crypto.randomUUID(),
                        a: { object: selected.object.id, connector: aConn },
                        b: { object: targetId, connector: bConn },
                        hardware: DEFAULT_JOINT_HARDWARE,
                        variant,
                        count,
                      },
                    ],
                  });
                }}
                onUpdateJoint={(targetJoint, patch) => {
                  commit({
                    ...state.present,
                    joints: state.present.joints.map(joint =>
                      (joint.id && targetJoint.id ? joint.id === targetJoint.id : joint === targetJoint)
                        ? { ...joint, hardware: joint.hardware ?? DEFAULT_JOINT_HARDWARE, ...patch }
                        : joint,
                    ),
                  });
                }}
                onDisconnect={targetJoint => {
                  commit({
                    ...state.present,
                    joints: state.present.joints.filter(joint =>
                      joint.id && targetJoint.id ? joint.id !== targetJoint.id : joint !== targetJoint,
                    ),
                  });
                }}
                onApply={commitObject} onRemove={() => removeInspectedObject.current(selected.object.id)}
                onPendingChange={pending => setPendingForms(count => adjustPendingCount(count, pending))}
                onUpdateRevision={() => {
                  const revision = latestById.get(selected.object.part.id);
                  if (revision) commitObject({ ...selected.object, part: { ...selected.object.part, revision } });
                }} />
              : <aside className="wall-inspector"><h3>Keine Auswahl</h3><p className="muted">Bauteil im Grundriss oder in der Raumsicht wählen.</p>
                <FixtureChoices curtains={sceneCurtains} doors={venueDoors} onPick={pickVenueFixture} />
                <p>{shown.objects.length} Bauteile · {shown.joints.length} Verbindungen</p>
                {uniqueRefs(shown).length > 0 && <p className="muted">{uniqueRefs(shown).length} verwendete Bauteilrevisionen</p>}</aside>}
            </>} />
        </div>
        {workbench && issuesOpen && !focused && <section className="workbench-issues" id="workbench-issues" aria-label={t("Review issues", "Prüfhinweise")}>
          {stockCheckFailed && <button type="button" onClick={() => setStockAttempt(value => value + 1)}>Bestandsprüfung wiederholen</button>}
          <SceneIssueList issues={warnings} empty={stockStatus === 'loading' || catalog.loading ? 'Prüfhinweise werden geladen …' : 'Keine Prüfhinweise.'}
            locate={{ available: new Set(state.present.objects.map(object => object.id)), run: locateIssue }} />
        </section>}
        {menu.anchor && <CommandContextMenu id={menu.id} label="Bühnenbild-Aktionen" anchor={menu.anchor}
          commands={[propertiesCommand, editCommands.paste,
            ...(selectedIds.length || selectedCableRunId || selectedDimension
              ? selectionCommands.filter(command => command !== editCommands.paste)
              : [editCommands.renameScene, editCommands.undo, editCommands.redo])]}
          onClose={menu.close} />}
        <div className="workspace-statusbar">
          {workbench && <button type="button" className="quiet" {...menu.trigger}>{t("Actions", "Aktionen")}</button>}
          {workbench && <button type="button" className="quiet workbench-issue-toggle" aria-expanded={issuesOpen && !focused}
            aria-controls={issuesOpen && !focused ? 'workbench-issues' : undefined}
            onClick={() => setIssuesOpen(open => !open)}>{t('Review notes', 'Prüfhinweise')} ({warnings.length})</button>}
          <span><span className="status-dot" />{t(`Scene · Parts: ${shown.objects.length}`, `Bühnenbild · ${shown.objects.length} Bauteile`)}</span>
          <span className="selection-count" hidden={!selectedIds.length && !selectedDimension && !selectedCableRunId} data-testid="selection-count">{selectedCableRunId && selectedCableVertex !== undefined && selectedCableVertex > 0 && selectedCableVertex < ((shown.cableRuns ?? []).find(run => run.id === selectedCableRunId)?.path.length ?? 0) - 1
            ? t('1 intermediate point selected', '1 Zwischenpunkt ausgewählt')
            : selectedCableRunId ? t('1 cable run selected', '1 Kabelweg ausgewählt')
            : selectedDimension ? t('1 dimension selected', '1 Maß ausgewählt')
            : t(`${selectedIds.length} selected`, `${selectedIds.length} ausgewählt`)}</span>
          {touch && (placing || dimensioning || cableDrawing) && <TouchToolActions onCancel={cancelTool}
            onRotate={insertion.current ? () => runStageCommand('rotate-placement') : undefined}
            onFinish={cableDrawing && cableDrawing.points.length >= 2 ? () => finishCableDrawing(cableDrawing.points) : undefined} />}
          <span className="status-hint" role="status" title={touch ? undefined : snapStatus}
            data-placement={placing || undefined}>{touch ? touchHint : snapStatus
            ?? (requisite ? t(`Place “${requisite.name}” · Esc cancels`, `„${requisite.name}“ platzieren · Escape bricht ab`)
              : insertChoice ? t(`Place “${insertChoice.label}” · Arrow keys, R, Enter · Esc cancels`, `„${insertChoice.label}“ platzieren · Pfeiltasten, R, Enter · Escape bricht ab`)
              : placingGhost ? t('Click to place · Esc cancels', 'Klicken zum Platzieren · Escape bricht ab')
              : selectedIds.length ? t('Drag to move · Orange handle ↻ rotates · Alt suspends snapping · Delete removes', 'Ziehen verschiebt · Oranger Griff ↻ dreht · Alt hält das Einrasten an · Entf löscht')
                : t('Click to select · Drag across empty space to select several · Ctrl+Z undoes', 'Klicken wählt aus · Ziehen auf freier Fläche wählt mehrere · Strg+Z macht rückgängig'))}</span>
          {sceneLease.message && !permissionReadOnly && <span className="lease-status">{sceneLease.message}</span>}
          <button type="button" className="quiet" aria-expanded={helpOpen} onClick={() => setHelpOpen(open => !open)}><ToolIcon name="help" /> {t('Controls', 'Bedienung')}</button>
          <span>{t('Dimensions in mm', 'Maße in mm')}</span>
        </div>
        {helpOpen && <div className="workspace-help"><h3>{t('Plan controls', 'Arbeiten im Grundriss')}</h3>
          {touch ? <TouchPlanHelp /> : <>
            <p className="muted viewport-hint">{t('Grid spacing is 1 m. Pan with two fingers or the middle mouse button. Pinch or use Ctrl+scroll to zoom. Fit shows the full stage.', 'Raster: 1 m · Zwei-Finger-Scroll oder Mittelklick verschiebt den Ausschnitt · Pinch oder Strg+Scroll zoomt · „Passend“ zeigt wieder die ganze Bühne.')}</p>
            <p>{t('Select a part on the left and click the plan to place it. Drag to move it or use the orange handle to rotate in 15° steps. Drag on empty space to select all parts inside the rectangle.', 'Bauteil links wählen und im Grundriss anklicken. Ziehen verschiebt, der orange Griff ↻ dreht in 15°-Schritten. Ziehen auf freier Fläche wählt alle vollständig umschlossenen Bauteile.')}</p>
            <p>{t('In 3D, press Space to select, M to move, Q to rotate or P to resize walls and platforms. Stage elements snap to a 0.5 m grid. Seams show the stock sizes (2×1, 2×0.5, 1×1 and 1×0.5 m).', 'In der Raumsicht: Leertaste auswählen, M verschieben, Q drehen, P Größe ziehen an Wänden und Podesten. Ein Bühnenelement bleibt ein Umriss, rastet auf 0,5 m, und die Fugen zeigen die Lagerstücke (2×1, 2×0,5, 1×1, 1×0,5 m).')}</p>
            <p>{snapNotice(t)} {t('Use the snapping switch to turn snapping off or hold Alt for one move.', 'Der Schalter „Einrasten“ oben stellt es ab, die Alt-Taste setzt es für eine Bewegung aus.')}</p>
            <p>{t('Ctrl+C copies. Press Ctrl+V and click to place the copy. G or Ctrl+G groups the selection. Measure between two points or draw a cable run and finish with Enter or a double-click. Delete removes the selection. Esc cancels placement or movement. Red marks overlaps.', 'Strg+C kopiert, Strg+V hängt die Kopie an den Zeiger — Klick setzt sie, Escape bricht ab. G oder Strg+G gruppiert. Maß misst zwischen zwei Punkten, Kabel zeichnet einen Weg (Enter oder Doppelklick beendet). Entf löscht, Esc bricht Einsetzen und Bewegungen ab. Überschneidungen erscheinen rot.')}</p>
          </>}
          <p><a href="#/hilfe">{t('Open full help', 'Zur vollständigen Hilfe')}</a></p>
        </div>}
      </section>
    </EditorDockContext>
  </SurfaceRegistryProvider></>;
}

function FixtureChoices({ curtains, doors, selected, onPick }: {
  curtains: readonly { id: string; label: string }[];
  doors: readonly { id: string; label: string }[];
  selected?: VenueFixtureSelection;
  onPick: (fixture: VenueFixtureSelection) => void;
}) {
  if (!curtains.length && !doors.length) return null;
  const value = selected ? `${selected.kind}:${selected.id}` : '';
  return <>
    <label htmlFor="fixture-selection">Vorhang oder Tür</label>
    <select id="fixture-selection" value={value} onChange={event => {
      const [kind, id] = event.target.value.split(':');
      if ((kind === 'curtain' || kind === 'door') && id) onPick({ kind, id });
    }}>
      <option value="">Im Plan wählen</option>
      {curtains.map((curtain, index) => <option key={curtain.id} value={`curtain:${curtain.id}`}>V{index + 1}. {curtain.label}</option>)}
      {doors.map((door, index) => <option key={door.id} value={`door:${door.id}`}>Tür{index + 1}. {door.label}</option>)}
    </select>
  </>;
}

function VenueCurtainOpenForm({ openPercent, readOnly, onPendingChange, onApply }: {
  openPercent: number; readOnly: boolean; onPendingChange?: (pending: boolean) => void; onApply: (openPercent: number) => void;
}) {
  const { pending, resetKey, clearPending, discard, formProps } = usePendingApplyForm(onPendingChange);
  return <form key={resetKey} onSubmit={event => {
    event.preventDefault();
    const value = Number(new FormData(event.currentTarget).get('openPercent'));
    if (!Number.isFinite(value) || value < 0 || value > 100) return;
    clearPending(); onApply(value);
  }} {...formProps}><fieldset disabled={readOnly}>
    <p className="muted">Position und Spur kommen von der Spielstätte. Nur die Öffnung gilt für dieses Bühnenbild.</p>
    <label htmlFor="venue-curtain-open">Öffnung (%)</label>
    <input id="venue-curtain-open" name="openPercent" type="number" min={0} max={100} step={1} defaultValue={openPercent} data-testid="venue-curtain-open" />
    <p className="muted">0 % geschlossen, 100 % vollständig geöffnet / gerafft.</p>
    {!readOnly && <div className="form-actions">
      <button type="submit">Übernehmen</button>
      {pending && <button className="quiet" type="button" onClick={discard}>Verwerfen</button>}
    </div>}
  </fieldset></form>;
}

function VenueDoorOpenForm({ openPercent, readOnly, onPendingChange, onApply }: {
  openPercent: number; readOnly: boolean; onPendingChange?: (pending: boolean) => void; onApply: (openPercent: number) => void;
}) {
  const { pending, resetKey, clearPending, discard, formProps } = usePendingApplyForm(onPendingChange);
  return <form key={resetKey} onSubmit={event => {
    event.preventDefault();
    const value = Number(new FormData(event.currentTarget).get('doorOpenPercent'));
    if (!Number.isFinite(value) || value < 0 || value > 100) return;
    clearPending(); onApply(value);
  }} {...formProps}><fieldset disabled={readOnly}>
    <p className="muted">Feste Spielstättenwand — nur die Türöffnung ist pro Bühnenbild änderbar.</p>
    <label htmlFor="venue-door-open">Türöffnung (%)</label>
    <input id="venue-door-open" name="doorOpenPercent" type="number" min={0} max={100} step={1} defaultValue={openPercent} data-testid="venue-door-open" />
    <p className="muted">0 % geschlossen, 100 % = 90° offen.</p>
    {!readOnly && <div className="form-actions">
      <button type="submit">Übernehmen</button>
      {pending && <button className="quiet" type="button" onClick={discard}>Verwerfen</button>}
    </div>}
  </fieldset></form>;
}
