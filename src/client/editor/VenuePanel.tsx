import { TouchPlanHelp, TouchToolActions } from './TouchToolActions.js';
import { HistoryButtons } from './HistoryButtons.js';
import { usePlanGestures } from './usePlanGestures.js';
import { snapNotice, snapStatusText } from './snapText.js';
import { useLocale } from '../i18n.js';
import { FeedbackButton, useFeedbackAdapter } from '../feedback/Feedback.js';
import { captureWorkView } from '../feedback/capture.js';
import { recordFeedbackActivity } from '../feedback/activity.js';
import type { StageCaptureHandle } from './StageCapture.js';
import { EditorDock, EditorDockContext, useEditorDock, readWorkspacePreference, writeWorkspacePreference } from './EditorDock.js';
import { RequisitenPanel, useWorkspaceAssets } from './RequisitenPanel.js';
import { documentSlot, useDocumentMemory } from '../workbench/documentMemory.js';
import { useDocumentTab } from '../workbench/DocumentTabs.js';
import { CommandButton, CommandPalette } from '../workbench/CommandPalette.js';
import { dispatchCommand, historyCommands, type WorkbenchCommand } from '../workbench/commands.js';
import { CommandContextMenu, useCommandContextMenu } from '../workbench/CommandContextMenu.js';
import { isDocumentNavigation, modalOwnsKeyboard } from '../keyboard.js';
import { EditorMenuBar } from './EditorMenuBar.js';
import { SpatialFocusRestore, SpatialSplitOptions, SpatialViewportToggle, SpatialViewOptions, useSpatialPresentation, useSpatialSplit } from '../workbench/SpatialPresentation.js';
import { EditorMenu } from './EditorMenu.js';
import { BufferedNumberInput } from './BufferedNumberInput.js';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, lazy, Suspense, type DragEvent, type FormEvent, type PointerEvent } from 'react';
import type { Asset } from '../../shared/assets.js';
import { wallFromDrawnSegment, applyVenueResultSchema, saveVenueResultSchema, venueGeometrySchema, type Layout, type VenueGeometry } from '../../shared/layout.js';
import { emptyGeometryDocument, type GeometryDocument } from '../../shared/parts/modelGeometry/document.js';
import { placementOf } from '../../shared/parts/modelGeometry/placement.js';
import { addCurvedWallWithKernel } from '../../shared/parts/modelGeometry/solidcoreBridge.js';
import { addCurvedWall } from '../../shared/venueShell.js';
import { getSolidcoreWorkerKernel } from '../kernel/solidcoreClient.js';
import { renameVenueSchema, venueRecordSchema } from '../../shared/venueLibrary.js';
import {
  newCableRoutingCorridor, newConnectionPoint, type CableRoutingCorridor, type ConnectionKind, type ConnectionPoint,
} from '../../shared/infrastructure.js';
import { venueReferenceSchema, type VenueReference } from '../../shared/contracts.js';
import { VenueLevels } from './VenueLevels.js';
import { CurtainMarks, OverheadMarks, TrussMarks, VenueOverhead } from './VenueOverhead.js';
import { KeepClearMarks, KeepClearZones } from './KeepClearZones.js';
import { commitDrawnKeepClear, nearFirstVertex, type KeepClearZone } from '../../shared/keepClear.js';
import { calibrationSchema, defaultAudienceViewpoint, insertOutlineVertex, measuredOutline, millimetresPerUnit, nearestOutlineEdge, offsetOutlineEdge, outlineEdgeOutwardNormal, underlaySourceToPlan, type AudienceViewpoint, type Calibration, type PlanPoint } from '../../shared/venue.js';
import { defaultPlanDisplay, type PlanDisplayOptions } from '../../shared/planDisplay.js';
import { PlanDisplayToggles } from './PlanDisplayToggles.js';
import { VenueUnderlayDialog } from './VenueUnderlayDialog.js';
import { prepareUnderlayFile, prepareUnderlayFromDataTransfer, prepareUnderlayFromClipboardRead } from './underlayImport.js';
import { type Platform, type StairUnit, AUDIENCE_FLOOR_ID, PLATFORM_DECK_GRAIN_LABELS, PLATFORM_STYLE_LABELS, axisAlignedPlatformOutline, newPlatform, newStair, orientedPlatformBox, platformCentroid, platformSurfaceFinish, reassignVenueSupports, stairCorners, type PlatformDeckGrain, type PlatformStyle, type PlatformSurfaces } from '../../shared/levels.js';
import { clipPlatformToStageDeck, layoutStageDeckModules, snapStageDeckElevation, snapStageDeckSize } from '../../shared/stageDeck.js';
import { type OverheadBox, newOverheadBox, EXAMPLE_CEILING_HEIGHT } from '../../shared/overhead.js';
import { objectOverlapWarnings, overlappingObjectIds } from '../../shared/overlap.js';
import { newPlaceholder, type Placeholder, type PlaceholderKind } from '../../shared/placeholders.js';
import {
  chairColsForWidth, chairDepthForRows, chairRowFromDrawnSegment, chairWidthForCols, layoutChairGrid,
} from '../../shared/audienceSeating.js';
import { nearestTrussForHang, trussFromSegment, trussHangWorld, type Truss } from '../../shared/truss.js';
import {
  builtInFixtureTypes, defaultFocusTowardCentre, emptyHangPlan, newLightingFixture, nextFixtureLabel, type BuiltInFixtureTypeId, type HangPlan, type LightingFixture,
} from '../../shared/hangPlan.js';
import { clampCurtainDrop, curtainFromSegment, type Curtain } from '../../shared/curtains.js';
import { defaultCentreline, planRotationAt, snapDrawSegment, type SnapGuide, type StageCentreline } from '../../shared/snapping.js';
import { CentrelineMark, AlignmentGuides, SnapToggle } from './SnapGuides.js';
import { AudienceViewpointMark } from './AudienceViewpointMark.js';
import { RotationHandle } from './RotationHandle.js';
import { PlaceholderLayer } from './PlaceholderLayer.js';
import {
  copyVenueSelection, cutVenueSelection, pasteVenueSelection, pruneHangPlan, removeVenueSelection,
  venueObjects, venueObjectsInBounds, venueSelectionPivot, type VenueClipboard,
} from '../../shared/venueEditing.js';
import { normalizeBounds, type PlanBounds } from '../../shared/selection.js';
import { navigatePlan } from './planNavigation.js';
import { editingText, editorCommand, workbenchEditShortcut } from './interactionKeys.js';
import { transformVenueGesture } from '../../shared/plannerTransforms.js';
import type { History } from '../../shared/history.js';
import { useDocumentDraft } from './useDocumentDraft.js';
import { StageView } from './StageView.js';
import { ClipboardPanel } from './ClipboardPanel.js';
import { WallTypePanel } from './WallTypePanel.js';
import { doorOpenAngleDegrees, isDoorOpening, openingFromWallSpan, resolveWall, typesOf, wallAlongFromPlanPoint, type Opening, type WallElementType } from '../../shared/wall-types.js';
import type { StageEditing } from './StageEditing.js';
import { useViewportWheel } from './viewportWheel.js';
import { ApiError, request, upload } from '../api.js';
import { localCapabilities } from '../local/mode.js';
import { ReportSheetEditor } from './ReportSheetEditor.js';
import { type ReportTemplate } from '../../shared/reportTemplate.js';
import { HangToolButton } from './HangToolButton.js';
import { ToolIcon } from './ToolIcon.js';
import { defaultLighting, type StageLightingSettings } from '../../shared/lighting.js';
import { useNarrowEditor, useTouchControls } from './useNarrowEditor.js';
import { FinishEditor, WallSurfaceEditor } from './WallSurfaceEditor.js';
import { SurfaceRegistryProvider } from './SurfaceRegistryContext.js';
import { SurfaceRegistryPanel } from './SurfaceRegistryPanel.js';

const MaterialPicker = lazy(() => import('./MaterialPicker.js'));
type ClickMode = 'select' | 'vertex' | 'edge-parallel' | 'draw-opening' | 'pin' | 'corridor' | 'draw-zone' | 'zone-vertex' | 'place' | 'draw-wall' | 'draw-chair-row' | 'draw-truss' | 'draw-curtain' | 'place-hang';
type PlaceKind = 'platform' | 'stair' | 'chair' | 'table' | 'person' | 'speaker' | 'box' | 'overhead' | 'power' | 'audio';
const CENTRELINE_SELECTION = 'stage-centreline';
const AUDIENCE_VIEWPOINT_SELECTION = 'audience-viewpoint';
type ViewMode = 'split' | 'plan' | 'stage';
type VenueDraft = {
  lighting: StageLightingSettings;
  walls: NonNullable<VenueGeometry['walls']>; wallTypes: WallElementType[]; vertices: PlanPoint[]; platforms: Platform[]; stairs: StairUnit[];
  placeholders: Placeholder[];
  /** Hallenschale (ADR 0016); empty document until the first freehand body. */
  shell: GeometryDocument;
  ceilingHeight: number | ''; maxSeats: number | ''; overheadBoxes: OverheadBox[]; trusses: Truss[]; curtains: Curtain[];
  hangPlan: HangPlan;
  fileId: string | undefined; page: number; rotationDeg: number; calibration: Calibration;
  pins: ConnectionPoint[]; corridors: CableRoutingCorridor[]; zones: KeepClearZone[]; centreline: StageCentreline;
  audienceViewpoint: AudienceViewpoint;
  floorFinish: string | undefined;
  reportTemplates: ReportTemplate[];
};

const publishedVenue = documentSlot<History<VenueDraft>>();
const venueViewport = documentSlot<{
  mode: ViewMode; zoom: number; pan: { x: number; y: number }; snap: boolean; display: PlanDisplayOptions;
  selection?: { version: string; ids: string[] };
}>();

function draftFromVenue(venue: VenueGeometry, draft: VenueDraft): VenueDraft {
  const trusses = venue.trusses ?? [];
  return {
    ...draft,
    walls: venue.walls ?? [], wallTypes: typesOf(venue), platforms: venue.platforms ?? [], stairs: venue.stairs ?? [],
    placeholders: venue.placeholders ?? [],
    shell: venue.shell ?? draft.shell ?? emptyGeometryDocument(),
    overheadBoxes: venue.overheadBoxes ?? [], trusses, curtains: venue.curtains ?? [],
    hangPlan: pruneHangPlan(venue.hangPlan ?? draft.hangPlan, trusses),
    pins: venue.connectionPoints ?? [],
    corridors: venue.cableRoutingCorridors ?? [], zones: venue.keepClearZones ?? [],
    reportTemplates: venue.reportTemplates ?? draft.reportTemplates,
  };
}

function outlineRotation(outline: { x: number; y: number }[]) {
  const a = outline[0], b = outline[1];
  if (!a || !b) return 0;
  return Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
}

function optionalNotes(value?: string) {
  const notes = value?.trim();
  return notes ? notes : undefined;
}

type VenuePersistence = {
  sceneId: string;
  onSaved: (result: { venueVersionId?: string; venue: VenueGeometry; layout: Layout; revision: number; venueUpdateAvailable: boolean }) => void;
  onPublish?: never;
} | {
  sceneId?: never;
  onSaved?: never;
  onPublish: (venue: VenueGeometry) => Promise<void>;
};

export function VenuePanel({ workspaceId, sceneId, venue, venueId, venueVersionId, venueName, venueUpdateAvailable = false, readOnly, onSaved, onDirty, onPublish, onVenueRenamed, sceneLayout, openSheetEditor = false, onClose, closeDisabled = false, closeLabel = 'Zur Spielstättenübersicht', workbench = false }: {
  onClose?: () => void; closeDisabled?: boolean; closeLabel?: string; workbench?: boolean;
  workspaceId: string; venue: VenueGeometry; venueUpdateAvailable?: boolean; readOnly: boolean;
  venueId?: string; venueVersionId?: string; venueName?: string; onVenueRenamed?: (update: { name: string; venueVersionId: string }) => void;
  onDirty?: (dirty: boolean) => void;
  /** Current scene Bühnenbild — used as live source for Blatt-Layout views. */
  sceneLayout?: Layout;
  /** Open the TechDraw-style sheet editor immediately (e.g. from Konstruktionsplan). */
  openSheetEditor?: boolean;
} & VenuePersistence) {
  const { t } = useLocale();
  const memory = useDocumentMemory(workbench && !sceneId);
  const rememberedView = venueViewport.read(memory);
  const retention = useMemo(() => memory && ({
    read: () => publishedVenue.read(memory),
    write: (state: History<VenueDraft>) => publishedVenue.write(memory, state),
  }), [memory]);
  const draft = useDocumentDraft({
    lighting: venue.lighting ?? defaultLighting,
    walls: venue.walls ?? [], wallTypes: typesOf(venue), vertices: measuredOutline(venue), platforms: venue.platforms ?? [], stairs: venue.stairs ?? [],
    placeholders: venue.placeholders ?? [],
    shell: venue.shell ?? emptyGeometryDocument(),
    ceilingHeight: (venue.ceilingHeight ?? '') as number | '',
    maxSeats: (venue.maxSeats ?? '') as number | '',
    overheadBoxes: venue.overheadBoxes ?? [], trusses: venue.trusses ?? [],
    curtains: venue.curtains ?? [],
    hangPlan: venue.hangPlan ?? emptyHangPlan,
    fileId: venue.trace?.fileId, page: venue.trace?.page ?? 1,
    rotationDeg: venue.trace?.rotationDeg ?? 0,
    calibration: venue.trace?.calibration ?? { pointA: { x: 0, y: 0 }, pointB: { x: 0, y: 0 }, distanceMm: 1000 },
    pins: venue.connectionPoints ?? [], corridors: venue.cableRoutingCorridors ?? [], zones: venue.keepClearZones ?? [],
    centreline: venue.stageCentreline ?? defaultCentreline(venue),
    audienceViewpoint: venue.audienceViewpoint ?? defaultAudienceViewpoint(venue),
    floorFinish: venue.floorFinish,
    reportTemplates: venue.reportTemplates ?? [],
  }, retention);
  const [lighting, setLighting] = draft.field('lighting');
  const [walls, setWalls] = draft.field('walls');
  const [wallTypes, setWallTypes] = draft.field('wallTypes');
  const [vertices, setVertices] = draft.field('vertices');
  const [platforms, setPlatforms] = draft.field('platforms');
  const [stairs, setStairs] = draft.field('stairs');
  const [placeholders, setPlaceholders] = draft.field('placeholders');
  const [shell, setShell] = draft.field('shell');
  const [ceilingHeight, setCeilingHeight] = draft.field('ceilingHeight');
  const [maxSeats, setMaxSeats] = draft.field('maxSeats');
  const [overheadBoxes, setOverheadBoxes] = draft.field('overheadBoxes');
  const [trusses, setTrusses] = draft.field('trusses');
  const [curtains, setCurtains] = draft.field('curtains');
  const [hangPlan, setHangPlan] = draft.field('hangPlan');
  const [fileId, setFileId] = draft.field('fileId');
  const [page, setPage] = draft.field('page');
  const [rotationDeg, setRotationDeg] = draft.field('rotationDeg');
  const [calibration, setCalibration] = draft.field('calibration');
  const [pins, setPins] = draft.field('pins');
  const [corridors, setCorridors] = draft.field('corridors');
  const [zones, setZones] = draft.field('zones');
  const [centreline, setCentreline] = draft.field('centreline');
  const [audienceViewpoint, setAudienceViewpoint] = draft.field('audienceViewpoint');
  const [floorFinish, setFloorFinish] = draft.field('floorFinish');
  const [reportTemplates, setReportTemplates] = draft.field('reportTemplates');
  const [sheetEditorOpen, setSheetEditorOpen] = useState(openSheetEditor);
  useEffect(() => { if (openSheetEditor) setSheetEditorOpen(true); }, [openSheetEditor]);
  const [nameDraft, setNameDraft] = useState(venueName ?? '');
  const namePending = nameDraft !== (venueName ?? '');
  const [numberPending, setNumberPending] = useState(0);
  const [numberFormKey, setNumberFormKey] = useState(0);
  const reportNumberPending = useCallback((pending: boolean) => setNumberPending(count => Math.max(0, count + (pending ? 1 : -1))), []);
  const dirty = draft.dirty || namePending || numberPending > 0;
  const [click, setClick] = useState<ClickMode>('select');
  const [placeKind, setPlaceKind] = useState<PlaceKind>('platform');
  const [pendingModel, setPendingModel] = useState<Asset>();
  const workspaceAssets = useWorkspaceAssets(workspaceId);
  const [pinKind, setPinKind] = useState<ConnectionKind>('power');
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const selection = rememberedView?.selection;
    return selection?.version === venueVersionId ? selection?.ids ?? [] : [];
  });
  const [selectedTypeId, setSelectedTypeId] = useState<string | undefined>();
  const [placeTypeId, setPlaceTypeId] = useState<string | undefined>();
  const [hangFixtureTypeId, setHangFixtureTypeId] = useState<BuiltInFixtureTypeId>('fresnel');
  const [hangHover, setHangHover] = useState<{
    trussId: string; offsetMm: number; pointer: PlanPoint; snap: PlanPoint;
  } | undefined>();
  const [clipboard, setClipboard] = useState<VenueClipboard>();
  const [marqueeBox, setMarqueeBox] = useState<PlanBounds>();
  const [drawingZone, setDrawingZone] = useState<PlanPoint[]>([]);
  const [wallDrawStart, setWallDrawStart] = useState<PlanPoint | undefined>();
  const [wallDrawHover, setWallDrawHover] = useState<PlanPoint | undefined>();
  const [chairDrawStart, setChairDrawStart] = useState<PlanPoint | undefined>();
  const [chairDrawHover, setChairDrawHover] = useState<PlanPoint | undefined>();
  const [trussDrawStart, setTrussDrawStart] = useState<PlanPoint | undefined>();
  const [trussDrawHover, setTrussDrawHover] = useState<PlanPoint | undefined>();
  const [curtainDrawStart, setCurtainDrawStart] = useState<PlanPoint | undefined>();
  const [curtainDrawHover, setCurtainDrawHover] = useState<PlanPoint | undefined>();
  const selected = selectedIds[0];
  const vertexDrag = useRef<number | undefined>(undefined);
  const edgeOffsetDrag = useRef<{ edgeIndex: number; origin: PlanPoint; start: PlanPoint[] } | undefined>(undefined);
  const [hoverEdgeIndex, setHoverEdgeIndex] = useState<number | undefined>(undefined);
  const openingDraw = useRef<{ wallId: string; startAlong: number; endAlong: number } | undefined>(undefined);
  const [openingPreview, setOpeningPreview] = useState<{ wallId: string; left: number; width: number } | undefined>();
  /** Hover/start cut position along the selected wall while drawing an Ausschnitt (mm from left). */
  const [openingCutAlong, setOpeningCutAlong] = useState<number | undefined>();
  const zoneVertexDrag = useRef<{ zoneId: string; index: number } | undefined>(undefined);
  const corridorVertexDrag = useRef<{ corridorId: string; index: number } | undefined>(undefined);
  const centrelineDrag = useRef<{ x: number; y: number; start: StageCentreline } | undefined>(undefined);
  const audienceOriginDrag = useRef<{ x: number; y: number; start: AudienceViewpoint } | undefined>(undefined);
  const audienceTargetDrag = useRef<{ x: number; y: number; start: AudienceViewpoint } | undefined>(undefined);
  const transformStart = useRef<{ draft: VenueDraft; ids: string[] } | undefined>(undefined);
  const gestureSelection = useRef<string[]>([]);
  const objectDrag = useRef<{ ids: string[]; x: number; y: number; start: VenueDraft } | undefined>(undefined);
  const pastePlacement = useRef<{ ids: string[]; origin: PlanPoint; start: VenueDraft; cut: boolean } | undefined>(undefined);
  const lastPlanPoint = useRef<PlanPoint>({ x: venue.width / 2, y: venue.depth / 2 });
  const [pastePlacing, setPastePlacing] = useState(false);
  const marqueeDrag = useRef<{ x: number; y: number; endX: number; endY: number; additive: boolean } | undefined>(undefined);
  const panDrag = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | undefined>(undefined);
  const [zoom, setZoom] = useState(() => rememberedView?.zoom ?? 1);
  const [pan, setPan] = useState(() => rememberedView?.pan ?? { x: 0, y: 0 });
  const presentation = useSpatialPresentation(workbench, 'venue');
  const dock = useEditorDock(workbench ? 'workbench-v3-venue' : 'venue');
  const panelRoot = useRef<HTMLElement>(null);
  const renameFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(renameFrame.current), []);
  const [viewMode, updateViewMode] = useState<ViewMode>(() => {
    const saved = workbench ? rememberedView?.mode : readWorkspacePreference('venue.view');
    return saved === 'stage' || saved === 'split' ? saved : 'plan';
  });
  useEffect(() => { if (!workbench) writeWorkspacePreference('venue.view', viewMode); }, [viewMode, workbench]);
  const [stageVisited, setStageVisited] = useState(false);
  const split = useSpatialSplit(workbench, 'venue');
  const narrowEditor = useNarrowEditor();
  const touch = useTouchControls();
  const activeView = split.view(viewMode, narrowEditor);
  function setViewMode(mode: ViewMode) {
    split.setMaximized(undefined);
    updateViewMode(mode);
  }
  useEffect(() => {
    if (workbench && !sheetEditorOpen && activeView !== 'plan') setStageVisited(true);
  }, [workbench, activeView, sheetEditorOpen]);
  const [helpOpen, setHelpOpen] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(() => rememberedView?.snap ?? true);
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const [snapStatus, setSnapStatus] = useState<string>();
  const objectRotate = useRef<{
    ids: string[]; hinge: { x: number; y: number }; startAngle: number; startRotation: number; start: VenueDraft;
  } | undefined>(undefined);
  useEffect(() => { setNameDraft(venueName ?? ''); }, [venueName]);
  useEffect(() => { onDirty?.(dirty); return () => onDirty?.(false); }, [dirty, onDirty]);
  const [meta, setMeta] = useState<VenueReference>();
  const [overlay, setOverlay] = useState<{ href: string; pixelWidth: number; pixelHeight: number }>();
  const [underlayDialogOpen, setUnderlayDialogOpen] = useState(false);
  const [planDisplay, setPlanDisplay] = useState<PlanDisplayOptions>(() => rememberedView?.display ?? defaultPlanDisplay);
  useLayoutEffect(() => {
    const selection = !dirty && venueVersionId ? { version: venueVersionId, ids: selectedIds } : venueViewport.read(memory)?.selection;
    venueViewport.write(memory, { mode: viewMode, zoom, pan, snap: snapEnabled, display: planDisplay, selection });
  }, [memory, viewMode, zoom, pan, snapEnabled, planDisplay, selectedIds, venueVersionId, dirty]);
  const [underlayDrag, setUnderlayDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const svg = useRef<SVGSVGElement>(null);
  const feedbackCapture = useRef<StageCaptureHandle | null>(null);
  const setFeedbackCapture = useCallback((handle: StageCaptureHandle | null) => { feedbackCapture.current = handle; }, []);
  const parsed = calibrationSchema.safeParse(calibration);
  const unit = parsed.success ? millimetresPerUnit(parsed.data) : 1;
  useEffect(() => {
    if (!fileId) { setMeta(undefined); setOverlay(undefined); return; }
    let cancelled = false;
    const base = `/api/workspaces/${workspaceId}/venue-references/${fileId}`;
    request(base).then(async data => {
      const record = venueReferenceSchema.parse(data);
      const response = await fetch(`${base}/file`, { credentials: 'same-origin' });
      if (!response.ok) throw new ApiError(response.status, 'Vorlage fehlgeschlagen.');
      const bytes = await response.arrayBuffer();
      const image = record.kind === 'pdf'
        ? await pdfPageImage(bytes, page)
        : { href: URL.createObjectURL(new Blob([bytes], { type: record.mediaType })), pixelWidth: record.pixelWidth ?? 1, pixelHeight: record.pixelHeight ?? 1 };
      if (!cancelled) { setMeta(record); setOverlay(image); }
    }).catch(() => { if (!cancelled) setError('Die Vorlage konnte nicht geladen werden.'); });
    return () => { cancelled = true; };
  }, [fileId, page, workspaceId]);
  function planPoint(event: { clientX: number; clientY: number }) {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const value = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: Math.round(value.x), y: Math.round(-value.y) };
  }
  function busyGesture() {
    return draft.isActive() || !!panDrag.current || !!marqueeDrag.current || !!pastePlacement.current || !!openingDraw.current;
  }
  function cancelPastePlacement() {
    if (!pastePlacement.current) return;
    pastePlacement.current = undefined;
    setPastePlacing(false);
    draft.finish(true);
    setGuides([]);
    setSnapStatus(undefined);
    setSelectedIds([]);
  }
  function commitPastePlacement() {
    const held = pastePlacement.current;
    if (!held) return;
    const placed = sourceFromDraft(draft.value);
    pastePlacement.current = undefined;
    setPastePlacing(false);
    draft.finish();
    setGuides([]);
    setSnapStatus(undefined);
    setSelectedIds(held.ids);
    if (held.cut) setClipboard(undefined);
    else setClipboard(copyVenueSelection(placed, held.ids));
  }
  function updatePasteAt(point: PlanPoint, bypass: boolean) {
    const held = pastePlacement.current;
    if (!held) return;
    const moved = transformVenueGesture(
      sourceFromDraft(held.start), held.ids,
      { x: point.x - held.origin.x, y: point.y - held.origin.y, rotation: 0 },
      'translate', bypass,
    );
    draft.preview(draftFromVenue(moved.venue, held.start));
    setGuides(moved.guides);
    const overlaps = objectOverlapWarnings({
      schemaVersion: 1, walls: moved.venue.walls ?? [], braces: [],
      platforms: moved.venue.platforms, stairs: moved.venue.stairs, placeholders: moved.venue.placeholders,
    });
    setSnapStatus(snapStatusText(t, { guides: moved.guides })
      ?? (overlaps.length
        ? t('Overlap · Choose placement', 'Überschneidung · Position wählen')
        : t('Choose placement', 'Position wählen')));
  }
  function placeAt(point: PlanPoint) {
    if (placeKind === 'platform') {
      const platform = newPlatform(crypto.randomUUID(), point.x, point.y);
      setPlatforms(items => [...items, platform]); setSelectedIds([platform.id]);
    } else if (placeKind === 'stair') {
      const raised = platforms[0]; if (!raised) return;
      const stair = newStair(crypto.randomUUID(), AUDIENCE_FLOOR_ID, raised.id, point.x, point.y);
      setStairs(items => [...items, stair]); setSelectedIds([stair.id]);
    } else if (placeKind === 'overhead') {
      const box = { ...newOverheadBox(crypto.randomUUID(), point.x, point.y), label: 'Lüftungskanal' };
      setOverheadBoxes(current => [...current, box]);
      if (ceilingHeight === '') setCeilingHeight(EXAMPLE_CEILING_HEIGHT);
      setSelectedIds([box.id]);
    } else if (placeKind === 'power' || placeKind === 'audio') {
      const kind = placeKind;
      setPinKind(kind);
      const pin = newConnectionPoint(crypto.randomUUID(), kind, point.x, point.y);
      setPins(current => current.length >= 250 ? current : [...current, pin]); setSelectedIds([pin.id]);
    } else {
      const kind = placeKind as PlaceholderKind;
      const definition = pendingModel?.definition;
      const item = newPlaceholder(kind, crypto.randomUUID(), point.x, point.y);
      if (definition?.kind === 'model') {
        item.label = pendingModel!.name;
        item.assetId = pendingModel!.id;
        item.modelRotation = definition.rotation;
        item.width = definition.width;
        item.depth = definition.depth;
        item.height = definition.height;
      }
      setPlaceholders(items => [...items, item]); setSelectedIds([item.id]);
      setPendingModel(undefined);
    }
    setClick('select');
  }
  function onPlan(event: PointerEvent) {
    if (event.button === 1) {
      event.preventDefault();
      panDrag.current = { clientX: event.clientX, clientY: event.clientY, panX: pan.x, panY: pan.y };
      if (svg.current) svg.current.style.cursor = 'grabbing';
      (event.currentTarget as Element).setPointerCapture(event.pointerId);
      return;
    }
    if (pastePlacement.current) {
      if (event.button === 0 && !readOnly) {
        updatePasteAt(planPoint(event), event.altKey || !snapEnabled);
        commitPastePlacement();
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (busyGesture()) return;
    if (readOnly || event.button !== 0) return;
    // Letterboxed empty SVG chrome / select mode: start rubberband anywhere in the 2D view.
    if (click === 'select') {
      if (event.target === event.currentTarget) startMarquee(event);
      return;
    }
    const point = planPoint(event);
    if (click === 'vertex') {
      const next = insertOutlineVertex(vertices, point);
      if (next) setVertices(next);
      return;
    }
    if (click === 'edge-parallel') {
      const hit = nearestOutlineEdge(vertices, point);
      if (!hit || readOnly) return;
      edgeOffsetDrag.current = { edgeIndex: hit.index, origin: point, start: vertices.map(v => ({ ...v })) };
      draft.begin();
      setHoverEdgeIndex(hit.index);
      setSnapStatus(t('Move edge in parallel', 'Kante parallel verschieben'));
      svg.current?.setPointerCapture(event.pointerId);
      return;
    }
    if (click === 'draw-opening') {
      const wall = walls.find(item => item.id === selected);
      if (!wall || wall.typeId || readOnly) return;
      const along = wallAlongFromPlanPoint(wall, point);
      openingDraw.current = { wallId: wall.id, startAlong: along, endAlong: along };
      setOpeningPreview({ wallId: wall.id, left: along, width: 1 });
      setOpeningCutAlong(along);
      draft.begin();
      setSnapStatus(t(`Drag opening · Start ${Math.round(along)} mm`, `Ausschnitt ziehen · Start ${Math.round(along)} mm`));
      svg.current?.setPointerCapture(event.pointerId);
      return;
    }
    if (click === 'place') { placeAt(point); return; }
    if (click === 'draw-wall') {
      const bypass = event.altKey || !snapEnabled;
      if (!wallDrawStart) {
        setWallDrawStart(point); setWallDrawHover(point);
        setSnapStatus(t('Set end point · 15° snap', 'Endpunkt setzen · 15°-Winkel'));
        return;
      }
      const type = placeTypeId ? wallTypes.find(item => item.id === placeTypeId) : undefined;
      const wall = wallFromDrawnSegment(crypto.randomUUID(), wallDrawStart, point, { bypass, type });
      setWallDrawStart(undefined); setWallDrawHover(undefined);
      if (!wall || walls.length >= 250) return;
      setWalls(items => [...items, wall]); setSelectedIds([wall.id]);
      setPlaceTypeId(undefined);
      setClick('select');
      setSnapStatus(undefined);
      return;
    }
    if (click === 'draw-chair-row') {
      const bypass = event.altKey || !snapEnabled;
      if (!chairDrawStart) {
        setChairDrawStart(point); setChairDrawHover(point);
        setSnapStatus(t("Set end point · 15° snap", "Endpunkt setzen · 15°-Winkel"));
        return;
      }
      const row = chairRowFromDrawnSegment(crypto.randomUUID(), chairDrawStart, point, { bypass });
      setChairDrawStart(undefined); setChairDrawHover(undefined);
      if (!row || placeholders.length >= 250) return;
      setPlaceholders(items => [...items, row]); setSelectedIds([row.id]);
      setClick('select');
      setSnapStatus(undefined);
      return;
    }
    if (click === 'pin') setPins(current => current.length >= 250 ? current : [...current, newConnectionPoint(crypto.randomUUID(), pinKind, point.x, point.y)]);
    else if (click === 'corridor') setCorridors(current => {
      if (!current.length) return [newCableRoutingCorridor(crypto.randomUUID(), [point, { x: point.x + 1000, y: point.y }])];
      const last = current[current.length - 1]!;
      if (last.path.length >= 500) return current;
      return current.map((corridor, index) => index === current.length - 1 ? { ...corridor, path: [...corridor.path, point] } : corridor);
    });
    else if (click === 'draw-zone') {
      setDrawingZone(current => {
        if (nearFirstVertex(current, point)) {
          const zone = commitDrawnKeepClear(crypto.randomUUID(), current);
          if (zone) { setZones(zones => [...zones, zone]); setSelectedIds([zone.id]); setClick('select'); }
          return [];
        }
        return [...current, point];
      });
    }
    else if (click === 'zone-vertex') {
      const target = zones.find(zone => selectedIds.includes(zone.id)) ?? zones[zones.length - 1];
      if (!target) return;
      const next = insertOutlineVertex(target.polygon, point);
      if (next) setZones(current => current.map(zone => zone.id === target.id ? { ...zone, polygon: next } : zone));
    }
    else if (click === 'draw-truss') {
      if (!trussDrawStart) { setTrussDrawStart(point); setTrussDrawHover(point); return; }
      const truss = trussFromSegment(crypto.randomUUID(), trussDrawStart, point);
      setTrussDrawStart(undefined); setTrussDrawHover(undefined);
      if (!truss || trusses.length >= 250) return;
      setTrusses(current => [...current, truss]); setSelectedIds([truss.id]); setClick('select');
    }
    else if (click === 'draw-curtain') {
      if (!curtainDrawStart) { setCurtainDrawStart(point); setCurtainDrawHover(point); return; }
      const curtain = curtainFromSegment(crypto.randomUUID(), curtainDrawStart, point);
      setCurtainDrawStart(undefined); setCurtainDrawHover(undefined);
      if (!curtain || curtains.length >= 250) return;
      const clamped = clampCurtainDrop(curtain, { ceilingHeight: Number(ceilingHeight) || undefined, platforms, trusses });
      setCurtains(current => [...current, clamped]); setSelectedIds([clamped.id]); setClick('select');
    }
    else if (click === 'place-hang') {
      const hit = nearestTrussForHang(trusses, point);
      if (!hit) {
        setSnapStatus(t('No truss available', 'Keine Traverse vorhanden'));
        return;
      }
      if (hit.truss.hangPoints.length >= 250) return;
      const hangPointId = crypto.randomUUID();
      const hangPoint = { id: hangPointId, offsetMm: hit.offsetMm };
      const world = trussHangWorld(hit.truss, hangPoint);
      const focus = defaultFocusTowardCentre(
        { x: world.x, y: hit.truss.bottomHeight, z: world.y },
        venue.width, venue.depth,
      );
      setTrusses(items => items.map(item => item.id !== hit.truss.id ? item : {
        ...item,
        hangPoints: [...item.hangPoints, hangPoint],
      }));
      setHangPlan(plan => ({
        fixtures: [
          ...plan.fixtures,
          newLightingFixture(crypto.randomUUID(), hit.truss.id, hangPointId, hangFixtureTypeId, {
            focus,
            label: nextFixtureLabel(plan),
          }),
        ],
      }));
      setSelectedIds([hit.truss.id]);
      setSnapStatus(t(`${builtInFixtureTypes[hangFixtureTypeId].label} at offset ${hit.offsetMm} mm · Aim towards centre · Click again or switch to selection`, `${builtInFixtureTypes[hangFixtureTypeId].label} bei Offset ${hit.offsetMm} mm · Grundausrichtung Mitte · weiter klicken oder Auswahl`));
    }

  }
  function startMarquee(event: PointerEvent) {
    if (readOnly || busyGesture() || event.button !== 0 || click !== 'select') return;
    gestureSelection.current = selectedIds;
    event.stopPropagation();
    const point = planPoint(event);
    marqueeDrag.current = { ...point, additive: event.shiftKey, endX: point.x, endY: point.y };
    if (!event.shiftKey) setSelectedIds([]);
    setMarqueeBox(normalizeBounds(point, point));
    svg.current?.setPointerCapture(event.pointerId);
  }
  function beginObjectDrag(event: PointerEvent, id: string) {
    // Placement and draw modes own the click; existing objects must not steal it.
    if (click !== 'select') return;
    event.stopPropagation();
    if (event.button !== 0 || busyGesture()) return;
    gestureSelection.current = selectedIds;
    const ids = event.shiftKey
      ? (selectedIds.includes(id) ? selectedIds.filter(value => value !== id) : [id, ...selectedIds])
      : (selectedIds.includes(id) ? selectedIds : [id]);
    setSelectedIds(ids);
    setClick('select');
    if (event.shiftKey || readOnly || !ids.length) return;
    const point = planPoint(event);
    objectDrag.current = { ids, x: point.x, y: point.y, start: draft.value };
    draft.begin();
    setGuides([]);
    setSnapStatus(undefined);
    svg.current?.setPointerCapture(event.pointerId);
  }
  function beginObjectRotate(event: PointerEvent, id: string, hinge: { x: number; y: number }, startRotation: number) {
    if (click !== 'select') return;
    event.stopPropagation();
    if (event.button !== 0 || readOnly || busyGesture()) return;
    gestureSelection.current = selectedIds;
    const ids = selectedIds.includes(id) ? selectedIds : [id];
    setSelectedIds(ids);
    hinge = venueSelectionPivot(previewVenue, ids) ?? hinge;
    setClick('select');
    const point = planPoint(event);
    objectRotate.current = {
      ids, hinge, startAngle: planRotationAt(hinge, point), startRotation, start: draft.value,
    };
    draft.begin();
    setGuides([]);
    svg.current?.setPointerCapture(event.pointerId);
  }
  async function chooseFile(file?: File) {
    if (!file || readOnly) return;
    setBusy(true); setError('');
    try {
      const prepared = await prepareUnderlayFile(file, file.name);
      const stored = venueReferenceSchema.parse(await upload(`/api/workspaces/${workspaceId}/venue-references`, prepared));
      setFileId(stored.id); setMeta(stored); setPage(1); setRotationDeg(0);
      setCalibration({ pointA: { x: 0, y: 0 }, pointB: { x: 0, y: 0 }, distanceMm: 1000 });
      setUnderlayDialogOpen(true);
    } catch { setError('Die Vorlage konnte nicht übernommen werden. PNG, JPEG, PDF oder ein Screenshot.'); }
    finally { setBusy(false); setUnderlayDrag(false); }
  }
  async function acceptUnderlayTransfer(transfer: DataTransfer) {
    if (readOnly || busy || busyGesture()) return;
    try {
      const prepared = await prepareUnderlayFromDataTransfer(transfer);
      if (!prepared) { setError('Keine Bild- oder PDF-Vorlage erkannt.'); return; }
      await chooseFile(prepared);
    } catch { setError('Die Vorlage konnte nicht übernommen werden. PNG, JPEG, PDF oder ein Screenshot.'); }
  }
  async function pasteUnderlayFromSystemClipboard() {
    if (readOnly || busy || busyGesture()) return;
    try {
      const prepared = await prepareUnderlayFromClipboardRead();
      if (!prepared) {
        setError('Kein Screenshot in der Zwischenablage. In Spectacle „In die Zwischenablage kopieren“, dann „Aus Zwischenablage“.');
        return;
      }
      await chooseFile(prepared);
    } catch {
      setError('Zwischenablage nicht lesbar. Screenshot in Spectacle kopieren und „Aus Zwischenablage“ nutzen — oder Datei wählen.');
    }
  }
  function underlayDragOver(event: DragEvent) {
    if (readOnly || busy) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setUnderlayDrag(true);
  }
  function underlayDragLeave(event: DragEvent) {
    if (event.currentTarget.contains(event.relatedTarget as Node)) return;
    setUnderlayDrag(false);
  }
  useEffect(() => {
    if (readOnly) return;
    // Block browser / Linux middle-click primary paste from dumping into the page.
    // In-app Einfügen is only via keydown (Strg+V) or the Zwischenablage button — otherwise
    // orbiting the 3D view with the middle button would stamp another copy.
    function onPaste(event: ClipboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable=true]')) return;
      event.preventDefault();
    }
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [readOnly]);
  async function renameVenue() {
    if (!venueId || readOnly) return;
    const parsedName = renameVenueSchema.safeParse({ name: nameDraft });
    if (!parsedName.success) { setError('Bitte geben Sie einen gültigen Namen ein.'); return; }
    setBusy(true); setError('');
    try {
      const result = venueRecordSchema.parse(await request(`/api/workspaces/${workspaceId}/venues/${venueId}`, parsedName.data, 'PATCH'));
      onVenueRenamed?.({ name: result.name, venueVersionId: result.venueVersionId });
      setNameDraft(result.name);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Die Spielstätte konnte nicht umbenannt werden.');
    } finally { setBusy(false); }
  }
  async function save(event?: FormEvent) {
    recordFeedbackActivity({ action: 'editor.save', area: 'venues' });
    event?.preventDefault();
    const trace = fileId ? {
      fileId, ...(meta?.kind === 'pdf' ? { page } : {}),
      ...(rotationDeg ? { rotationDeg } : {}),
      ...(parsed.success ? { calibration: parsed.data } : {}),
    } : undefined;
    const result = venueGeometrySchema.safeParse({
      schemaVersion: 1, width: venue.width, depth: venue.depth, outline: vertices, trace,
      connectionPoints: pins.map(pin => ({ ...pin, notes: optionalNotes(pin.notes) })),
      cableRoutingCorridors: corridors.map(corridor => ({ ...corridor, notes: optionalNotes(corridor.notes) })),
      walls, wallTypes, platforms, stairs, placeholders, lighting,
      ...(shell.bodies.length ? { shell } : {}),
      ...(ceilingHeight === '' ? {} : { ceilingHeight }),
      ...(maxSeats === '' ? {} : { maxSeats }),
      overheadBoxes, trusses, curtains, keepClearZones: zones, stageCentreline: centreline,
      audienceViewpoint,
      hangPlan,
      ...(floorFinish ? { floorFinish } : {}),
      reportTemplates,
    });
    if (!result.success) { setError('Bitte prüfen Sie den Umriss, die Kalibrierung, die Anschlüsse und die Überbauungen.'); return; }
    const toSave = reassignVenueSupports(result.data);
    const acknowledged = structuredClone(draft.value);
    setBusy(true); setError('');
    try {
      if (onPublish) await onPublish(toSave);
      else {
        const body = saveVenueResultSchema.parse(await request(`/api/workspaces/${workspaceId}/scenes/${sceneId}/venue`, { venue: toSave }, 'PUT'));
        onSaved?.({ ...body, venueUpdateAvailable: false });
      }
      draft.markSaved(acknowledged);
    } catch (caught) {
      setError(caught instanceof ApiError && caught.status === 409 ? 'Eine neuere Spielstättenfassung ist vorhanden. Ihr Entwurf bleibt erhalten. Sichern Sie ihn vor dem Neuladen.'
        : caught instanceof ApiError && caught.status === 413 ? 'Die Spielstätte ist zu groß zum Speichern. Bitte prüfen Sie Vorlagen und Grundrissdaten.'
        : caught instanceof ApiError && caught.status === 400 ? 'Ungültiger Umriss oder ungültige Vorlage.'
        : 'Die Spielstätte konnte nicht gespeichert werden.');
    } finally { setBusy(false); }
  }
  async function applyUpdate() {
    if (!sceneId) return;
    setBusy(true); setError('');
    try {
      const body = applyVenueResultSchema.parse(await request(`/api/workspaces/${workspaceId}/scenes/${sceneId}/venue-apply`, {}));
      onSaved?.({ venueVersionId: body.venueVersionId, venue: body.venue, layout: body.layout, revision: body.revision, venueUpdateAvailable: !!body.venueUpdateAvailable });
    } catch { setError('Die Spielstättenfassung konnte nicht übernommen werden.'); }
    finally { setBusy(false); }
  }
  const overlayW = overlay ? overlay.pixelWidth * unit : 0;
  const overlayH = overlay ? overlay.pixelHeight * unit : 0;
  const overlayBounds = overlay ? (() => {
    const cx = overlayW / 2, cy = overlayH / 2, angle = rotationDeg * Math.PI / 180;
    const corners = [{ x: 0, y: 0 }, { x: overlayW, y: 0 }, { x: overlayW, y: overlayH }, { x: 0, y: overlayH }].map(p => {
      const dx = p.x - cx, dy = p.y - cy;
      return { x: cx + dx * Math.cos(angle) - dy * Math.sin(angle), y: cy + dx * Math.sin(angle) + dy * Math.cos(angle) };
    });
    return {
      maxX: Math.max(...corners.map(c => c.x)),
      maxY: Math.max(...corners.map(c => c.y)),
    };
  })() : undefined;
  const width = Math.max(venue.width, ...vertices.map(point => point.x), overlayBounds?.maxX ?? 0);
  const height = Math.max(venue.depth, ...vertices.map(point => point.y), overlayBounds?.maxY ?? 0);
  const hasMeasureSegment = Math.hypot(calibration.pointB.x - calibration.pointA.x, calibration.pointB.y - calibration.pointA.y) > 0;
  const measureA = overlay && hasMeasureSegment ? underlaySourceToPlan(calibration.pointA, overlay, unit, rotationDeg) : undefined;
  const measureB = overlay && hasMeasureSegment ? underlaySourceToPlan(calibration.pointB, overlay, unit, rotationDeg) : undefined;
  const planLeft = Math.min(0, ...vertices.map(p => p.x)) - 400;
  const planTop = -Math.max(height, ...vertices.map(p => p.y)) - 400;
  const planWidth = Math.max(width, ...vertices.map(p => p.x)) - planLeft + 400;
  const planHeight = Math.max(height, ...vertices.map(p => p.y)) + 1200;
  const viewX = planLeft + planWidth * (1 - 1 / zoom) / 2 + pan.x;
  const viewY = planTop + planHeight * (1 - 1 / zoom) / 2 - pan.y;
  const viewW = planWidth / zoom;
  const viewH = planHeight / zoom;
  const candidate = venueGeometrySchema.safeParse({ ...venue, lighting, outline: vertices, walls, wallTypes, platforms, stairs, placeholders, overheadBoxes, trusses, curtains,
    hangPlan,
    ...(shell.bodies.length ? { shell } : { shell: undefined }),
    ceilingHeight: ceilingHeight === '' ? undefined : ceilingHeight,
    maxSeats: maxSeats === '' ? undefined : maxSeats,
    keepClearZones: zones, connectionPoints: pins, cableRoutingCorridors: corridors, stageCentreline: centreline,
    audienceViewpoint,
    ...(floorFinish ? { floorFinish } : { floorFinish: undefined }),
    reportTemplates,
  });
  const previewVenue = candidate.success ? reassignVenueSupports(candidate.data) : venue;
  // Placeholders stay on the venue only; putting them on the layout too duplicates chairs in 3D.
  const liveLayout: Layout = { schemaVersion: 2, objects: [], joints: [] };
  const pivot = venueSelectionPivot(previewVenue, selectedIds);
  const objectOverlaps = objectOverlapWarnings({
    schemaVersion: 1, walls: previewVenue.walls ?? [], braces: [],
    platforms: previewVenue.platforms, stairs: previewVenue.stairs, placeholders: previewVenue.placeholders,
  });
  const overlapIds = overlappingObjectIds({
    schemaVersion: 1, walls: previewVenue.walls ?? [], braces: [],
    platforms: previewVenue.platforms, stairs: previewVenue.stairs, placeholders: previewVenue.placeholders,
  });
  function sourceFromDraft(start: VenueDraft): VenueGeometry {
    return {
      ...previewVenue, walls: start.walls, wallTypes: start.wallTypes, platforms: start.platforms, stairs: start.stairs, placeholders: start.placeholders,
      overheadBoxes: start.overheadBoxes, trusses: start.trusses, curtains: start.curtains, hangPlan: start.hangPlan,
      connectionPoints: start.pins,
      cableRoutingCorridors: start.corridors, keepClearZones: start.zones, stageCentreline: start.centreline,
      audienceViewpoint: start.audienceViewpoint,
      reportTemplates: start.reportTemplates,
    };
  }
  function applyWallType(type: WallElementType) {
    const known = wallTypes.some(item => item.id === type.id);
    setWallTypes(known ? wallTypes.map(item => item.id === type.id ? type : item) : [...wallTypes, type]);
    setWalls(items => items.map(wall => wall.typeId === type.id
      ? { ...wall, width: type.width, height: type.height, thickness: type.thickness, label: wall.label || type.name }
      : wall));
    setSelectedTypeId(type.id);
  }
  function removeWallType(id: string) {
    setWallTypes(wallTypes.filter(type => type.id !== id));
    setWalls(items => items.map(wall => wall.typeId === id ? { ...wall, typeId: undefined } : wall));
    if (selectedTypeId === id) setSelectedTypeId(undefined);
    if (placeTypeId === id) setPlaceTypeId(undefined);
  }
  function placeWallType(type: WallElementType) {
    if (readOnly || walls.length >= 250) return;
    if (!wallTypes.some(item => item.id === type.id)) setWallTypes([...wallTypes, type]);
    setSelectedTypeId(type.id);
    setPlaceTypeId(type.id);
    setWallDrawStart(undefined); setWallDrawHover(undefined);
    setClick('draw-wall');
    setSnapStatus(t('Draw wall type · Choose start and end points · 15° snap', 'Wandtyp zeichnen: Start und Ende · 15°-Winkel'));
  }
  function assignWallType(wallId: string, typeId: string | undefined) {
    const type = typeId ? wallTypes.find(item => item.id === typeId) : undefined;
    setWalls(items => items.map(item => {
      if (item.id !== wallId) return item;
      if (!type) {
        const { typeId: _removed, ...rest } = item;
        return rest;
      }
      const { openings: _openings, ...rest } = item;
      return { ...rest, typeId: type.id, width: type.width, height: type.height, thickness: type.thickness };
    }));
  }
  function updateWallOpening(wallId: string, openingId: string, patch: Partial<Omit<Opening, 'hinge'>> & { hinge?: Opening['hinge'] | null }) {
    setWalls(items => items.map(item => {
      if (item.id !== wallId || item.typeId) return item;
      const openings = (item.openings ?? []).map(opening => {
        if (opening.id !== openingId) return opening;
        if ('hinge' in patch && (patch.hinge === null || patch.hinge === undefined)) {
          const { hinge: _removed, ...base } = { ...opening, ...patch };
          return base;
        }
        return { ...opening, ...patch };
      });
      return { ...item, openings };
    }));
  }
  function removeWallOpening(wallId: string, openingId: string) {
    setWalls(items => items.map(item => {
      if (item.id !== wallId) return item;
      const openings = (item.openings ?? []).filter(opening => opening.id !== openingId);
      if (!openings.length) {
        const { openings: _removed, ...rest } = item;
        return rest;
      }
      return { ...item, openings };
    }));
  }
  function beginDrawOpening() {
    if (readOnly || !selectedWall || selectedWall.typeId) return;
    setOpeningCutAlong(undefined);
    setClick('draw-opening');
    setSnapStatus(t('Drag along the wall to draw an opening', 'Ausschnitt: Schnittkante auf der Wand · ziehen'));
  }
  function onPlanMove(event: PointerEvent) {
    const panning = panDrag.current;
    if (panning) {
      const scale = 1 / (svg.current?.getScreenCTM()?.a || 1);
      setPan({
        x: panning.panX - (event.clientX - panning.clientX) * scale,
        y: panning.panY + (event.clientY - panning.clientY) * scale,
      });
      return;
    }
    const point = planPoint(event);
    lastPlanPoint.current = point;
    const bypass = event.altKey || !snapEnabled;
    if (pastePlacement.current) { updatePasteAt(point, bypass); return; }
    const turning = objectRotate.current;
    if (turning) {
      const delta = planRotationAt(turning.hinge, point) - turning.startAngle;
      if (turning.ids.includes(CENTRELINE_SELECTION)) {
        draft.preview({ ...turning.start, centreline: { ...turning.start.centreline, rotation: turning.startRotation + delta } });
        setGuides([]); setSnapStatus(undefined);
        return;
      }
      const moved = transformVenueGesture(sourceFromDraft(turning.start), turning.ids, { x: 0, y: 0, rotation: delta }, 'rotate', bypass);
      draft.preview(draftFromVenue(moved.venue, turning.start));
      setGuides(moved.guides); setSnapStatus(undefined);
      return;
    }
    const marquee = marqueeDrag.current;
    if (marquee) {
      marquee.endX = point.x; marquee.endY = point.y;
      setMarqueeBox(normalizeBounds(marquee, point));
      return;
    }
    const dragging = objectDrag.current;
    if (dragging) {
      const moved = transformVenueGesture(sourceFromDraft(dragging.start), dragging.ids, { x: point.x - dragging.x, y: point.y - dragging.y, rotation: 0 }, 'translate', bypass);
      draft.preview(draftFromVenue(moved.venue, dragging.start));
      setGuides(moved.guides);
      setSnapStatus(snapStatusText(t, { guides: moved.guides }));
      return;
    }
    const zoneVert = zoneVertexDrag.current;
    if (zoneVert) {
      setZones(current => current.map(zone => zone.id === zoneVert.zoneId
        ? { ...zone, polygon: zone.polygon.map((entry, i) => i === zoneVert.index ? point : entry) } : zone));
      return;
    }
    const corridorVert = corridorVertexDrag.current;
    if (corridorVert) {
      setCorridors(current => current.map(corridor => corridor.id === corridorVert.corridorId
        ? { ...corridor, path: corridor.path.map((entry, i) => i === corridorVert.index ? point : entry) } : corridor));
      return;
    }
    const centreDrag = centrelineDrag.current;
    if (centreDrag) {
      setCentreline({ ...centreDrag.start, x: centreDrag.start.x + (point.x - centreDrag.x), y: centreDrag.start.y + (point.y - centreDrag.y) });
      return;
    }
    const originDrag = audienceOriginDrag.current;
    if (originDrag) {
      setAudienceViewpoint({
        ...originDrag.start,
        x: originDrag.start.x + (point.x - originDrag.x),
        y: originDrag.start.y + (point.y - originDrag.y),
      });
      return;
    }
    const targetDrag = audienceTargetDrag.current;
    if (targetDrag) {
      setAudienceViewpoint({
        ...targetDrag.start,
        targetX: targetDrag.start.targetX + (point.x - targetDrag.x),
        targetY: targetDrag.start.targetY + (point.y - targetDrag.y),
      });
      return;
    }
    if (click === 'draw-truss' && trussDrawStart) setTrussDrawHover(point);
    if (click === 'draw-curtain' && curtainDrawStart) setCurtainDrawHover(point);
    if (click === 'place-hang') {
      const hit = nearestTrussForHang(trusses, point);
      if (!hit) { setHangHover(undefined); return; }
      const snap = trussHangWorld(hit.truss, { id: 'preview', offsetMm: hit.offsetMm });
      setHangHover({ trussId: hit.truss.id, offsetMm: hit.offsetMm, pointer: point, snap });
      setSnapStatus(t(`${builtInFixtureTypes[hangFixtureTypeId].label} · Offset ${hit.offsetMm} mm · Click to hang`, `${builtInFixtureTypes[hangFixtureTypeId].label} · Offset ${hit.offsetMm} mm · klicken zum Hängen`));
      return;
    }
    if (click === 'draw-wall' && wallDrawStart) {
      const bypass = event.altKey || !snapEnabled;
      const segment = snapDrawSegment(wallDrawStart, point, { bypass });
      setWallDrawHover(segment.end);
      const degrees = Math.round(segment.rotation);
      setSnapStatus(`${t('Wall', 'Wand')} · ${Math.round(segment.length)} mm · ${degrees}°${segment.snapped ? t(' snapped', ' eingerastet') : ''}`);
    }
    if (click === 'draw-chair-row' && chairDrawStart) {
      const bypass = event.altKey || !snapEnabled;
      const segment = snapDrawSegment(chairDrawStart, point, { bypass });
      setChairDrawHover(segment.end);
      const preview = chairRowFromDrawnSegment('preview', chairDrawStart, segment.end, { bypass: true });
      const cols = preview ? chairColsForWidth(preview.width) : 0;
      const degrees = Math.round(segment.rotation);
      const chairs = cols === 1 ? t('chair', 'Stuhl') : t('chairs', 'Stühle');
      setSnapStatus(`${t('Chair row', 'Stuhlreihe')} · ${cols} ${chairs} · ${degrees}°${segment.snapped ? t(' snapped', ' eingerastet') : ''}`);
    }
    const edgeDrag = edgeOffsetDrag.current;
    if (edgeDrag) {
      const normal = outlineEdgeOutwardNormal(edgeDrag.start, edgeDrag.edgeIndex);
      if (!normal) return;
      const delta = (point.x - edgeDrag.origin.x) * normal.x + (point.y - edgeDrag.origin.y) * normal.y;
      const next = offsetOutlineEdge(edgeDrag.start, edgeDrag.edgeIndex, delta);
      if (next) {
        setVertices(next);
        setSnapStatus(`Parallel · ${Math.round(delta)} mm`);
      }
      return;
    }
    const opening = openingDraw.current;
    if (opening) {
      const wall = opening.wallId === selected ? walls.find(item => item.id === opening.wallId) : walls.find(item => item.id === opening.wallId);
      if (!wall) return;
      const along = wallAlongFromPlanPoint(wall, point);
      opening.endAlong = along;
      const left = Math.min(opening.startAlong, along);
      const width = Math.max(1, Math.abs(along - opening.startAlong));
      setOpeningPreview({ wallId: wall.id, left, width });
      setOpeningCutAlong(opening.startAlong);
      setSnapStatus(t(`Opening · ${Math.round(width)} mm · Start ${Math.round(opening.startAlong)} mm`, `Ausschnitt · ${Math.round(width)} mm · Start ${Math.round(opening.startAlong)} mm`));
      return;
    }
    if (click === 'draw-opening' && selected) {
      const wall = walls.find(item => item.id === selected);
      if (wall && !wall.typeId) {
        const along = wallAlongFromPlanPoint(wall, point);
        setOpeningCutAlong(along);
        setSnapStatus(t(`Cut edge · ${Math.round(along)} mm from left · Drag to draw`, `Schnittkante · ${Math.round(along)} mm von links · ziehen zum Zeichnen`));
      }
      return;
    }
    if (click === 'edge-parallel' && !busyGesture()) {
      const hit = nearestOutlineEdge(vertices, point);
      setHoverEdgeIndex(hit?.index);
      return;
    }
    if (vertexDrag.current === undefined) return;
    setVertices(current => current.map((v, i) => i === vertexDrag.current ? point : v));
  }
  function endPlanGesture(cancel = false) {
    if (cancel) setSelectedIds(gestureSelection.current);
    if (panDrag.current) {
      panDrag.current = undefined;
      if (svg.current) svg.current.style.cursor = '';
      return;
    }
    const marquee = marqueeDrag.current;
    marqueeDrag.current = undefined;
    if (marquee) {
      const ids = venueObjectsInBounds(previewVenue, normalizeBounds(marquee, { x: marquee.endX, y: marquee.endY }));
      if (!cancel) setSelectedIds(current => marquee.additive ? [...new Set([...current, ...ids])] : ids);
      setMarqueeBox(undefined);
      return;
    }
    if (objectRotate.current) { objectRotate.current = undefined; draft.finish(cancel); setGuides([]); setSnapStatus(undefined); return; }
    if (objectDrag.current) { objectDrag.current = undefined; draft.finish(cancel); setGuides([]); setSnapStatus(undefined); return; }
    if (edgeOffsetDrag.current) {
      edgeOffsetDrag.current = undefined;
      draft.finish(cancel);
      setSnapStatus(undefined);
      return;
    }
    if (openingDraw.current) {
      const gesture = openingDraw.current;
      openingDraw.current = undefined;
      setOpeningPreview(undefined);
      setOpeningCutAlong(undefined);
      if (cancel) { draft.finish(true); setSnapStatus(undefined); return; }
      const wall = draft.value.walls.find(item => item.id === gesture.wallId);
      const cut = wall ? openingFromWallSpan(crypto.randomUUID(), wall, gesture.startAlong, gesture.endAlong) : undefined;
      if (!wall || !cut || wall.typeId) { draft.finish(true); setSnapStatus(undefined); return; }
      setWalls(items => items.map(item => item.id === wall.id
        ? { ...item, openings: [...(item.openings ?? []), cut] }
        : item));
      draft.finish();
      setSnapStatus(undefined);
      setClick('select');
      return;
    }
    if (centrelineDrag.current) { centrelineDrag.current = undefined; draft.finish(cancel); return; }
    if (audienceOriginDrag.current) { audienceOriginDrag.current = undefined; draft.finish(cancel); return; }
    if (audienceTargetDrag.current) { audienceTargetDrag.current = undefined; draft.finish(cancel); return; }
    if (zoneVertexDrag.current) { zoneVertexDrag.current = undefined; draft.finish(cancel); return; }
    if (corridorVertexDrag.current) { corridorVertexDrag.current = undefined; draft.finish(cancel); return; }
    if (vertexDrag.current !== undefined) { vertexDrag.current = undefined; draft.finish(cancel); }
  }
  function copy() {
    if (busyGesture()) return;
    const taken = copyVenueSelection(previewVenue, selectedIds);
    if (taken) setClipboard(taken);
  }
  function cut() {
    if (busyGesture()) return;
    const result = cutVenueSelection(previewVenue, selectedIds);
    if (result.blocked) { setError('Abhängige Podestbezüge müssen mitgelöscht werden.'); return; }
    if (!result.clipboard) return;
    setClipboard(result.clipboard);
    draft.commit(draftFromVenue(result.venue, draft.value));
    setSelectedIds([]);
  }
  function paste() {
    if (busyGesture() || !clipboard) return;
    if (activeView === 'stage') setViewMode('plan');
    const cursor = lastPlanPoint.current;
    const pivot = venueSelectionPivot(clipboard.source, clipboard.ids) ?? cursor;
    const result = pasteVenueSelection(previewVenue, clipboard, () => crypto.randomUUID(), {
      x: cursor.x - pivot.x, y: cursor.y - pivot.y,
    });
    if (!result.ids.length) return;
    const start = draftFromVenue(result.venue, draft.value);
    draft.begin();
    draft.preview(start);
    pastePlacement.current = { ids: result.ids, origin: cursor, start, cut: clipboard.cut };
    setPastePlacing(true);
    setSelectedIds(result.ids);
    setClick('select');
    setGuides([]);
    setSnapStatus(t('Choose placement', 'Position wählen'));
    if (clipboard.cut) setClipboard(undefined);
  }
  function remove() {
    if (busyGesture()) return;
    const ids = selectedIds.filter(id => id !== CENTRELINE_SELECTION && id !== AUDIENCE_VIEWPOINT_SELECTION);
    if (!ids.length) { setSelectedIds([]); return; }
    const result = removeVenueSelection(previewVenue, ids);
    if (result.blocked) { setError('Abhängige Podestbezüge müssen mitgelöscht werden.'); return; }
    draft.commit(draftFromVenue(result.venue, draft.value));
    setSelectedIds([]);
  }
  const gestureActive = () => busyGesture() || drawingZone.length > 0 || !!(wallDrawStart || chairDrawStart || trussDrawStart || curtainDrawStart);
  const showViewportToggle = workbench && viewMode === 'split' && (!narrowEditor || !!split.maximized);
  const viewportToggleDisabled = click !== 'select' || gestureActive();
  function historyBlocked() {
    if (readOnly) return t("Read only", "Nur Ansicht");
    if (busy) return 'Wird gespeichert';
    if (gestureActive() || numberPending > 0 || namePending || sheetEditorOpen) return 'Laufende Eingabe zuerst abschließen';
  }
  const editCommands = historyCommands(t,
    { run: draft.undo, unavailable: () => historyBlocked() ?? (draft.canUndo ? undefined : 'Keine Änderung') },
    { run: draft.redo, unavailable: () => historyBlocked() ?? (draft.canRedo ? undefined : 'Keine Änderung') },
  );
  const saveCommand = {
    id: 'save', label: 'Spielstätte speichern', shortcut: 'Strg/⌘+S', keywords: 'Fassung veröffentlichen',
    unavailable: () => historyBlocked() ?? (draft.dirty ? undefined : 'Kein unveröffentlichter Entwurf'),
    run: () => void save(),
  };
  const venueOperations = {
    ...editCommands,
    save: saveCommand,
    copy: { id: 'copy', label: 'Kopieren', shortcut: 'Strg/⌘+C', run: copy,
      unavailable: () => historyBlocked() ?? (!selectedIds.length ? 'Nichts ausgewählt' : undefined) },
    cut: { id: 'cut', label: 'Ausschneiden', shortcut: 'Strg/⌘+X', run: cut,
      unavailable: () => historyBlocked() ?? (!selectedIds.length ? 'Nichts ausgewählt' : undefined) },
    paste: { id: 'paste', label: 'Einfügen', shortcut: 'Strg/⌘+V', run: paste,
      unavailable: () => historyBlocked() ?? (!clipboard ? 'Zwischenablage leer' : undefined) },
    delete: { id: 'delete', label: 'Löschen', shortcut: 'Entf', run: remove,
      unavailable: () => historyBlocked() ?? (!selectedIds.some(id => id !== CENTRELINE_SELECTION && id !== AUDIENCE_VIEWPOINT_SELECTION)
        ? 'Kein löschbares Element ausgewählt' : undefined) },
    rename: { id: 'rename-venue', label: 'Spielstätte umbenennen', shortcut: 'F2', run: () => {
      if (presentation.focused) presentation.toggle();
      dock.setActive('properties');
      cancelAnimationFrame(renameFrame.current);
      renameFrame.current = requestAnimationFrame(() => {
        const input = panelRoot.current?.querySelector<HTMLInputElement>('#venue-display-name');
        const details = input?.closest('details');
        if (details) details.open = true;
        input?.focus();
        input?.select();
      });
    }, unavailable: () => historyBlocked() ?? (!venueId ? 'Kein Spielstättenname verfügbar' : undefined) },
  } satisfies Record<string, WorkbenchCommand>;
  const menu = useCommandContextMenu(workbench, () => {
    if (click !== 'select' || gestureActive() || numberPending > 0 || namePending || sheetEditorOpen) return 'Laufende Eingabe zuerst abschließen';
  });
  const propertiesCommand: WorkbenchCommand = { id: 'properties', label: t("Show properties", "Eigenschaften anzeigen"), run: () => {
    if (presentation.focused) presentation.toggle();
    dock.setActive('properties');
  } };
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ''; } };
    const key = (event: KeyboardEvent) => {
      if (workbench && (sheetEditorOpen || event.defaultPrevented || event.isComposing || isDocumentNavigation(event.target) || menu.anchor || modalOwnsKeyboard())) return;
      if (workbench && event.target instanceof Node && event.target !== document.body && !panelRoot.current?.contains(event.target)) return;
      if (workbench && menu.handleKey(event)) return;
      if (presentation.handleFocusKey(event, gestureActive() || click !== 'select')) return;
      // Close a Freihaltezone with Enter before the editorCommand gate (Enter is not a command).
      if ((event.key === 'Enter' || event.key === 'NumpadEnter') && click === 'draw-zone' && drawingZone.length >= 3 && !editingText(event.target)) {
        event.preventDefault();
        finishZone();
        return;
      }
      const command = workbench ? workbenchEditShortcut(event) : editorCommand(event);
      if (!command || command === 'group') return;
      if (workbench && command !== 'cancel') {
        if (command === 'copy' && window.getSelection()?.isCollapsed === false) return;
        if (dispatchCommand(venueOperations[command])) event.preventDefault();
        return;
      }
      event.preventDefault();
      if (command === 'cancel') {
        if (pastePlacement.current) { cancelPastePlacement(); return; }
        if (objectDrag.current || objectRotate.current || edgeOffsetDrag.current || openingDraw.current || vertexDrag.current !== undefined || zoneVertexDrag.current || corridorVertexDrag.current || centrelineDrag.current || audienceOriginDrag.current || audienceTargetDrag.current || marqueeDrag.current || panDrag.current) endPlanGesture(true);
        else if (drawingZone.length || trussDrawStart || curtainDrawStart || wallDrawStart || chairDrawStart) {
          setDrawingZone([]); setTrussDrawStart(undefined); setTrussDrawHover(undefined);
          setCurtainDrawStart(undefined); setCurtainDrawHover(undefined);
          setWallDrawStart(undefined); setWallDrawHover(undefined); setPlaceTypeId(undefined);
          setChairDrawStart(undefined); setChairDrawHover(undefined);
          setSnapStatus(undefined);
        }
        else if (!transformStart.current) { setSelectedIds([]); setClick('select'); setHoverEdgeIndex(undefined); setOpeningCutAlong(undefined); setHangHover(undefined); }
        return;
      }
      if (readOnly || busyGesture()) return;
      if (command === 'undo') draft.undo();
      else if (command === 'redo') draft.redo();
      else if (command === 'copy') copy();
      else if (command === 'cut') cut();
      else if (command === 'paste') paste();
      else if (command === 'save') { if (draft.dirty && !busy) void save(); }
      else if (command === 'delete') remove();
    };
    window.addEventListener('beforeunload', warn); window.addEventListener('keydown', key);
    return () => { window.removeEventListener('beforeunload', warn); window.removeEventListener('keydown', key); };
  });
  const transform: StageEditing['onTransform'] = (phase, delta, bypass, operation = 'translate') => {
    if (readOnly) return;
    if (phase === 'begin') { if (!busyGesture()) { transformStart.current = { draft: draft.value, ids: selectedIds }; draft.begin(); } return; }
    if (phase === 'cancel') { draft.finish(true); transformStart.current = undefined; setGuides([]); return; }
    const start = transformStart.current;
    if (!start) return;
    const moved = transformVenueGesture(sourceFromDraft(start.draft), start.ids, delta, operation, bypass);
    draft.preview(draftFromVenue(moved.venue, start.draft)); setGuides(moved.guides);
    if (phase === 'commit') { draft.finish(); transformStart.current = undefined; setGuides([]); }
  };
  const pushPull: StageEditing['onPushPull'] = (phase, next) => {
    if (readOnly) return;
    if (phase === 'begin') { if (!busyGesture()) { transformStart.current = { draft: draft.value, ids: selectedIds }; draft.begin(); } return; }
    if (phase === 'cancel') { draft.finish(true); transformStart.current = undefined; return; }
    const start = transformStart.current;
    if (!start) return;
    draft.preview(draftFromVenue(next, start.draft));
    if (phase === 'commit') { draft.finish(); transformStart.current = undefined; }
  };
  const planGestures = usePlanGestures({ zoom, pan }, next => {
    setZoom(next.zoom); setPan(next.pan);
  }, { disabled: click !== 'select' || pastePlacing, cancelEdit: () => { if (busyGesture()) endPlanGesture(true); } });
  useViewportWheel(svg, event => {
    if (busyGesture()) return;
    const next = navigatePlan(event, { zoom, pan, centre: { x: planLeft + planWidth / 2, y: -(planTop + planHeight / 2) } }, planPoint(event));
    if (next) { event.preventDefault(); setZoom(next.zoom); setPan(next.pan); }
  });
  const selectedWall = walls.find(wall => wall.id === selected);
  const selectedWallIndex = selectedWall ? walls.findIndex(wall => wall.id === selectedWall.id) : -1;
  const selectedObject = venueObjects(previewVenue).find(item => item.id === selected);
  function finishZone() {
    const zone = commitDrawnKeepClear(crypto.randomUUID(), drawingZone);
    if (zone) { setZones(zones => [...zones, zone]); setSelectedIds([zone.id]); }
    setDrawingZone([]);
    setClick('select');
    setSnapStatus(undefined);
  }
  function resetVenueTool() {
    if (pastePlacement.current) cancelPastePlacement();
    else if (transformStart.current) { draft.finish(true); transformStart.current = undefined; }
    else if (busyGesture()) endPlanGesture(true);
    setClick('select'); setPendingModel(undefined); setDrawingZone([]);
    setTrussDrawStart(undefined); setTrussDrawHover(undefined);
    setCurtainDrawStart(undefined); setCurtainDrawHover(undefined);
    setWallDrawStart(undefined); setWallDrawHover(undefined); setPlaceTypeId(undefined);
    setChairDrawStart(undefined); setChairDrawHover(undefined);
    setOpeningCutAlong(undefined); setHoverEdgeIndex(undefined); setHangHover(undefined);
    setGuides([]); setSnapStatus(undefined);
  }
  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void panelRoot.current?.closest('.editor')?.requestFullscreen();
  }
  useDocumentTab(workbench && !sceneId ? venueName : undefined, t("Venue", "Spielstätte"), readOnly, busy);
  useFeedbackAdapter(() => ({
    work: {
      venueId, sceneId, venue: venueName, view: activeView, tool: click, dirty, unappliedInputs: numberPending > 0 || namePending, readOnly,
      saveStatus: busy ? 'saving' : error ? 'failed' : dirty ? 'pending' : 'saved',
      selection: selectedIds.slice(0, 200),
      display: { ...planDisplay, snapEnabled, zoom, panX: pan.x, panY: pan.y, panel: dock.active ?? '', sheetEditorOpen },
    },
    snapshot: candidate.success ? JSON.stringify({ version: 1, kind: 'venue', venue: { ...previewVenue, trace: fileId ? { fileId, ...(meta?.kind === 'pdf' ? { page } : {}), rotationDeg, ...(parsed.success ? { calibration: parsed.data } : {}) } : undefined } }) : undefined,
    capture: sheetEditorOpen ? undefined : () => captureWorkView(activeView, svg.current, feedbackCapture.current),
  }), 2);
  return <SurfaceRegistryProvider workspaceId={workspaceId}>
    <EditorDockContext value={dock}><section ref={panelRoot} className="venue-editor" {...presentation.attributes} aria-label={t("Venue", "Spielstätte")}>
    <EditorMenuBar>
      <EditorMenu label={t("File", "Datei")}>
        {!readOnly && (workbench ? <CommandButton command={saveCommand} />
          : <button type="button" disabled={!draft.dirty || busy} onClick={() => void save()}>Spielstätte speichern</button>)}
        {(!readOnly || draft.dirty) && <>
          <button type="button" className="quiet" disabled={!dirty || busy} onClick={() => {
            draft.discard(); setNameDraft(venueName ?? ''); setNumberFormKey(key => key + 1); setError('');
          }}>Spielstättenentwurf verwerfen</button>
          <button type="button" className="quiet" onClick={() => {
            const url = URL.createObjectURL(new Blob([JSON.stringify({ venue, draft: draft.value }, null, 2)], { type: 'application/json' }));
            const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'spielstaettenentwurf.json'; anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}>Entwurf herunterladen</button>
        </>}
        {venueUpdateAvailable && !readOnly && <button type="button" disabled={busy} onClick={() => void applyUpdate()}>Spielstättenfassung übernehmen</button>}
        <button type="button" className="quiet" aria-pressed={sheetEditorOpen} onClick={() => setSheetEditorOpen(open => !open)}>
          {sheetEditorOpen ? 'Blatt-Layout schließen' : 'Blatt-Layout'}
        </button>
        {onClose && <button type="button" disabled={closeDisabled} onClick={onClose}>{closeLabel}</button>}
      </EditorMenu>
      <EditorMenu label={t("Edit", "Bearbeiten")}>
        {workbench ? [venueOperations.undo, venueOperations.redo, venueOperations.copy, venueOperations.cut,
          venueOperations.paste, venueOperations.delete, venueOperations.rename].map(command => <CommandButton key={command.id} command={command} />) : <>
          <button type="button" disabled={readOnly || !selectedIds.length || busyGesture()} onClick={copy}>Kopieren</button>
          <button type="button" disabled={readOnly || !selectedIds.length || busyGesture()} onClick={cut}>Ausschneiden</button>
          <button type="button" disabled={readOnly || !clipboard || busyGesture()} onClick={paste}>Einfügen</button>
        </>}
      </EditorMenu>
      <EditorMenu label={t("View", "Ansicht")}>
        {workbench && <SpatialViewOptions presentation={presentation} showWidth={!!dock.active} canMoveDock disabled={sheetEditorOpen || busyGesture()}
          onReset={() => {
            resetVenueTool();
            presentation.reset();
            setViewMode('plan'); split.reset(); setZoom(1); setPan({ x: 0, y: 0 });
            setPlanDisplay(defaultPlanDisplay); dock.setActive('properties');
          }} />}
        <button type="button" onClick={() => dock.setOpen('properties', open => !open)}>Eigenschaften ein-/ausblenden</button>
        <button type="button" onClick={() => dock.setActive('library')}>Wandtypen / Öffnungen</button>
        <button type="button" onClick={() => dock.setActive('lighting')}>Licht einstellen</button>
        <button type="button" onClick={() => dock.setActive('display')}>Anzeige einstellen</button>
        <SpatialSplitOptions split={split} visible={viewMode === 'split' && !narrowEditor} canStack={workbench} />
        <button type="button" onClick={toggleFullscreen}>Vollbild umschalten</button>
      </EditorMenu>
      <EditorMenu label={t("Help", "Hilfe")}>{!localCapabilities.local && <FeedbackButton />}<button type="button" onClick={() => setHelpOpen(open => !open)}>Bedienung anzeigen</button><a href="#/hilfe">Zur vollständigen Hilfe</a></EditorMenu>
      {workbench && <CommandPalette canOpen={() => !sheetEditorOpen && !gestureActive()}
        commands={[...Object.values(venueOperations), propertiesCommand, presentation.focusCommand]} />}
    </EditorMenuBar>
    <div className="editor-heading compact-editor-heading venue-document-heading">
      {onClose && <button type="button" className="quiet back-button" disabled={closeDisabled} onClick={onClose} aria-label={closeLabel} title={closeLabel}><ToolIcon name="back" /></button>}
      <div className="venue-document-name"><h2>{venueName ?? t("Venue", "Spielstätte")}</h2><span className="document-kind">{readOnly && workbench ? t("Read only", "Nur Ansicht") : t("Venue", "Spielstätte")}</span></div>
      {!readOnly && <HistoryButtons scope="venue"
        canUndo={workbench ? !editCommands.undo.unavailable() : draft.canUndo && !busy && !busyGesture()}
        canRedo={workbench ? !editCommands.redo.unavailable() : draft.canRedo && !busy && !busyGesture()}
        onUndo={() => workbench ? dispatchCommand(editCommands.undo) : draft.undo()}
        onRedo={() => workbench ? dispatchCommand(editCommands.redo) : draft.redo()} />}
      {!readOnly && <SnapToggle enabled={snapEnabled} onChange={setSnapEnabled} />}
      <span className={`save-status ${dirty ? 'pending' : ''}`} role="status">{namePending ? t("Unsaved venue name", "Nicht gespeicherter Spielstättenname") : numberPending ? t("Unapplied input", "Nicht übernommene Eingaben") : draft.dirty ? t("Unpublished venue draft", "Unveröffentlichter Spielstättenentwurf") : t("Venue version saved", "Spielstättenfassung gespeichert")}</span>
      {workbench && <SpatialFocusRestore presentation={presentation} />}
      {workbench && presentation.focused && !touch && (click !== 'select' || busyGesture()) &&
        <button type="button" className="quiet focus-restore" onClick={resetVenueTool}>{t("Cancel tool", "Werkzeug abbrechen")}</button>}
      {!readOnly && <button type="button" disabled={workbench ? !!saveCommand.unavailable() : !draft.dirty || busy}
        onClick={() => workbench ? dispatchCommand(saveCommand) : void save()}>{t("Save", "Speichern")}</button>}
      {!sheetEditorOpen && <div className="workspace-viewbar" role="toolbar" aria-label={t("Views", "Ansichten")}>
        <div className="view-modes">{(narrowEditor ? (['plan', 'stage'] as const) : (['plan', 'stage', 'split'] as const)).map(mode => <button key={mode} type="button" className="quiet" aria-pressed={(narrowEditor ? activeView : viewMode) === mode} onClick={() => setViewMode(mode)}>{mode === 'split' ? '2D + 3D' : mode === 'plan' ? t("Floor plan", "Grundriss") : t("3D view", "Raumansicht")}</button>)}</div>
        <button type="button" className="quiet" onClick={toggleFullscreen} aria-label={t("Full screen", "Vollbild")} title={t("Full screen", "Vollbild")}><ToolIcon name="expand" /></button>
      </div>}
    </div>
    {!sheetEditorOpen && !readOnly && <div className="tool-rail" role="toolbar" aria-label={t("Venue tools", "Spielstättenwerkzeuge")} inert={busyGesture()}>
      <button type="button" className="quiet" aria-pressed={click === 'select'} onClick={() => { setClick('select'); setPendingModel(undefined); setDrawingZone([]); setTrussDrawStart(undefined); setCurtainDrawStart(undefined); setWallDrawStart(undefined); setWallDrawHover(undefined); setChairDrawStart(undefined); setChairDrawHover(undefined); setPlaceTypeId(undefined); setOpeningCutAlong(undefined); setHoverEdgeIndex(undefined); setHangHover(undefined); }} title={t("Select", "Auswählen")} aria-label={t("Select", "Auswählen")}><ToolIcon name="select" /><span>{t("Select", "Auswahl")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'vertex'} onClick={() => setClick('vertex')} title={t("Add a vertex along the outline", "Eckpunkt auf eine Umrisskante setzen")} aria-label={t("Add vertex", "Eckpunkt hinzufügen")}><ToolIcon name="plus" /><span>{t("Vertex", "Eckpunkt")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'edge-parallel'} onClick={() => { setHoverEdgeIndex(undefined); setClick('edge-parallel'); }} title={t("Offset an outline edge", "Umrisskante parallel verschieben")} aria-label={t("Offset edge", "Kante parallel")}><ToolIcon name="edge" /><span>{t("Edge", "Kante")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'draw-opening'} disabled={!selectedWall || !!selectedWall.typeId} onClick={() => beginDrawOpening()} title={t("Draw a cutout in a fixed wall", "Ausschnitt in feste Wand zeichnen")} aria-label={t("Draw cutout", "Ausschnitt zeichnen")}><ToolIcon name="pushPull" /><span>{t("Cutout", "Ausschnitt")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'draw-wall'} disabled={walls.length >= 250} onClick={() => { setPlaceTypeId(undefined); setWallDrawStart(undefined); setWallDrawHover(undefined); setClick('draw-wall'); setSnapStatus(t("Draw wall. Choose a start point. Snaps to 15°.", "Wand zeichnen: Startpunkt · 15°-Winkel")); }} title={t("Draw a fixed wall", "Feste Wand zeichnen")} aria-label={t("Add fixed wall", "Feste Wand setzen")}><ToolIcon name="wall" /><span>{t("Wall", "Wand")}</span></button>
      <button type="button" className="quiet" disabled={readOnly || shell.bodies.length >= 200} data-testid="venue-add-curved-wall"
        title={t("Add a 120° curved wall with a doorway upstage", "Bogenwand in die Hallenschale (Vorschau ADR 0016): 120°-Bogen mit Türöffnung hinten auf der Bühne")}
        aria-label={t("Add curved wall", "Bogenwand setzen")}
        onClick={() => {
          setError('');
          const spec = {
            center: { x: venue.width / 2, y: venue.depth * 0.72 },
            radius: Math.min(venue.width, venue.depth) * 0.35,
            startDeg: -60,
            endDeg: 60,
            thickness: 200,
            height: 4000,
            segments: 24,
            opening: { startDeg: -8, endDeg: 8, height: 2200 },
          };
          const baseShell = shell.bodies.length ? shell : emptyGeometryDocument();
          const applyCurvedWall = (built: ReturnType<typeof addCurvedWall>) => {
            if (!built.ok) { setError(built.message); return; }
            const check = venueGeometrySchema.safeParse({
              ...venue, lighting, outline: vertices, walls, wallTypes, platforms, stairs, placeholders,
              overheadBoxes, trusses, curtains, hangPlan, shell: built.document,
              ceilingHeight: ceilingHeight === '' ? undefined : ceilingHeight,
              keepClearZones: zones, connectionPoints: pins, cableRoutingCorridors: corridors,
              stageCentreline: centreline, audienceViewpoint,
              ...(floorFinish ? { floorFinish } : {}), reportTemplates,
            });
            if (!check.success) {
              setError(t("The curved wall could not be added. Report the issue.", "Bogenwand passt nicht ins Spielstätten-Schema. Bitte melden."));
              return;
            }
            setShell(built.document);
            setClick('select');
            setViewMode(activeView === 'plan' ? 'stage' : activeView);
            setSnapStatus(t("Check the curved wall in the 3D view, then save.", "Bogenwand in der Hallenschale — in der Raumansicht sichtbar, dann Speichern"));
          };
          setSnapStatus(t("Building curved wall with Solidcore…", "Erzeuge Bogenwand mit Solidcore…"));
          void addCurvedWallWithKernel(baseShell, {
            center: spec.center,
            radius: spec.radius,
            startDeg: spec.startDeg,
            endDeg: spec.endDeg,
            thickness: spec.thickness,
            height: spec.height,
            openings: [{ start_deg: spec.opening.startDeg, end_deg: spec.opening.endDeg, sill: 0, head: 2200 }],
          }, getSolidcoreWorkerKernel()).then(
            res => applyCurvedWall(res.ok ? res : addCurvedWall(baseShell, spec)),
            () => applyCurvedWall(addCurvedWall(baseShell, spec)),
          );
        }}><ToolIcon name="wall" /><span>{t("Curved wall", "Bogenwand")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'place' && placeKind === 'platform'} disabled={platforms.length >= 250} onClick={() => { setPlaceKind('platform'); setClick('place'); }} title={t("Place platform", "Podest setzen")} aria-label={t("Place platform", "Podest setzen")}><ToolIcon name="platform" /><span>{t("Platform", "Podest")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'place' && placeKind === 'stair'} disabled={!platforms[0] || stairs.length >= 250} onClick={() => { setPlaceKind('stair'); setClick('place'); }} title={t("Place stairs", "Treppe setzen")} aria-label={t("Place stairs", "Treppe setzen")}><ToolIcon name="stairs" /><span>{t("Stairs", "Treppe")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'place' && placeKind === 'chair'} disabled={placeholders.length >= 250} onClick={() => { setPlaceKind('chair'); setClick('place'); }} title={t("Place chair", "Stuhl setzen")} aria-label={t("Place chair", "Stuhl setzen")}><ToolIcon name="box" /><span>{t("Chair", "Stuhl")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'draw-chair-row'} disabled={placeholders.length >= 250} onClick={() => { setChairDrawStart(undefined); setChairDrawHover(undefined); setClick('draw-chair-row'); setSnapStatus(t("Draw chair row. Choose a start point. Snaps to 15°.", "Stuhlreihe zeichnen: Startpunkt · 15°-Winkel")); }} title={t("Draw a row of audience chairs along a line", "Stuhlreihe entlang einer Linie zeichnen")} aria-label={t("Draw chair row", "Stuhlreihe zeichnen")}><ToolIcon name="chairRow" /><span>{t("Chair row", "Reihe")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'place' && placeKind === 'table'} disabled={placeholders.length >= 250} onClick={() => { setPlaceKind('table'); setClick('place'); }} title={t("Place table", "Tisch setzen")} aria-label={t("Place table", "Tisch setzen")}><ToolIcon name="table" /><span>{t("Table", "Tisch")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'place' && placeKind === 'person'} disabled={placeholders.length >= 250} onClick={() => { setPlaceKind('person'); setClick('place'); }} title={t("Place person", "Person setzen")} aria-label={t("Place person", "Person setzen")}><ToolIcon name="person" /><span>Person</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'place' && placeKind === 'speaker'} disabled={placeholders.length >= 250} onClick={() => { setPlaceKind('speaker'); setClick('place'); }} title={t("Place speaker", "Lautsprecher setzen")} aria-label={t("Place speaker", "Lautsprecher setzen")}><ToolIcon name="speaker" /><span>{t("Speaker", "Box")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'place' && placeKind === 'power'} disabled={pins.length >= 250} onClick={() => { setPlaceKind('power'); setPinKind('power'); setClick('place'); }} title={t("Place power point", "Strom setzen")} aria-label={t("Place power point", "Strom setzen")}><ToolIcon name="plus" /><span>{t("Power", "Strom")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'place' && placeKind === 'audio'} disabled={pins.length >= 250} onClick={() => { setPlaceKind('audio'); setPinKind('audio'); setClick('place'); }} title={t("Place audio point", "Audio setzen")} aria-label={t("Place audio point", "Audio setzen")}><ToolIcon name="plus" /><span>Audio</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'corridor'} disabled={corridors.length >= 250} onClick={() => setClick('corridor')} title={t("Draw cable route", "Kabelweg zeichnen")} aria-label={t("Draw cable route", "Kabelweg zeichnen")}><ToolIcon name="line" /><span>{t("Cable", "Kabel")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'draw-zone'} disabled={zones.length >= 250} onClick={() => { setDrawingZone([]); setClick('draw-zone'); }} title={t("Draw keep-clear zone", "Freihaltezone zeichnen")} aria-label={t("Draw keep-clear zone", "Freihaltezone zeichnen")}><ToolIcon name="polygon" /><span>{t("Exit", "Notausgang")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'place' && placeKind === 'overhead'} disabled={overheadBoxes.length >= 250} onClick={() => { setPlaceKind('overhead'); setClick('place'); }} title={t("Place ventilation duct", "Lüftungskanal setzen")} aria-label={t("Place ventilation duct", "Lüftungskanal setzen")}><ToolIcon name="box" /><span>{t("Ventilation", "Lüftung")}</span></button>
      <button type="button" className="quiet" aria-pressed={click === 'draw-truss'} disabled={trusses.length >= 250} onClick={() => { setTrussDrawStart(undefined); setTrussDrawHover(undefined); setCurtainDrawStart(undefined); setClick('draw-truss'); }} title={t("Draw truss (start and end)", "Traverse zeichnen (Start und Ende)")} aria-label={t("Draw truss", "Traverse zeichnen")}><ToolIcon name="edge" /><span>{t("Truss", "Traverse")}</span></button>
      <HangToolButton disabled={!trusses.length || readOnly} active={click === 'place-hang'} typeId={hangFixtureTypeId}
        onPlace={() => { setClick('place-hang'); setHangHover(undefined); setSnapStatus(t(`Fixture (${builtInFixtureTypes[hangFixtureTypeId].label}) follows the pointer and snaps to the nearest truss`, `Scheinwerfer (${builtInFixtureTypes[hangFixtureTypeId].label}): Zeiger folgt, rastet an nächster Traverse`)); }}
        onChooseType={typeId => {
          setHangFixtureTypeId(typeId);
          setClick('place-hang');
          setHangHover(undefined);
          setSnapStatus(t(`Fixture (${builtInFixtureTypes[typeId].label}) follows the pointer and snaps to the nearest truss`, `Scheinwerfer (${builtInFixtureTypes[typeId].label}): Zeiger folgt, rastet an nächster Traverse`));
        }} />
      <button type="button" className="quiet" aria-pressed={click === 'draw-curtain'} disabled={curtains.length >= 250} onClick={() => { setCurtainDrawStart(undefined); setCurtainDrawHover(undefined); setTrussDrawStart(undefined); setClick('draw-curtain'); }} title={t("Draw masking drape (start and end)", "Molton zeichnen (Start und Ende)")} aria-label={t("Draw drape", "Molton zeichnen")}><ToolIcon name="wall" /><span>{t("Drape", "Molton")}</span></button>
      <button type="button" className="quiet" aria-pressed={selectedIds.includes(CENTRELINE_SELECTION)} onClick={() => { setSelectedIds([CENTRELINE_SELECTION]); dock.setActive('properties'); }} title={t("Select centreline", "Mittellinie wählen")} aria-label={t("Select centreline", "Mittellinie wählen")}><ToolIcon name="measure" /><span>{t("Centre", "Mitte")}</span></button>
      <button type="button" className="quiet" aria-pressed={selectedIds.includes(AUDIENCE_VIEWPOINT_SELECTION)} onClick={() => { setSelectedIds([AUDIENCE_VIEWPOINT_SELECTION]); dock.setActive('properties'); }} title={t("Select audience viewpoint", "Zuschauer-Blickpunkt wählen")} aria-label={t("Select audience viewpoint", "Zuschauer-Blickpunkt wählen")}><ToolIcon name="audience" /><span>{t("Viewpoint", "Blick")}</span></button>
    </div>}
    {(workbench || !sheetEditorOpen) && <div className="editor-grid dock-grid" hidden={sheetEditorOpen} data-dock-open={!!dock.active} data-narrow={narrowEditor}>
      <div className="editor-views venue-editor-views" data-mode={activeView} style={activeView === 'split' ? split.style : { gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div className="plan-canvas venue-plan" hidden={activeView === 'stage'}
          data-underlay-drag={underlayDrag || undefined}
          onDragEnter={underlayDragOver} onDragOver={underlayDragOver} onDragLeave={underlayDragLeave}
          onDrop={event => { event.preventDefault(); setUnderlayDrag(false); void acceptUnderlayTransfer(event.dataTransfer); }}>
          <div className="plan-viewbar"><h3>Spielstättengrundriss <span>2D</span></h3>
            <div className="plan-zoom">
            <button type="button" className="quiet" onClick={() => setZoom(z => Math.min(8, z * 1.25))} title={t("Zoom in", "Vergrößern")} aria-label={t("Zoom in", "Vergrößern")}><ToolIcon name="plus" /></button>
            <button type="button" className="quiet" onClick={() => setZoom(z => Math.max(0.4, z / 1.25))} title={t("Zoom out", "Verkleinern")} aria-label={t("Zoom out", "Verkleinern")}><ToolIcon name="minus" /></button>
            <button type="button" className="quiet" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>{t("Fit venue", "Spielstätte einpassen")}</button>
            <span className="muted">{Math.round(zoom * 100)} %</span>
            {showViewportToggle && <SpatialViewportToggle split={split} viewport="plan" disabled={viewportToggleDisabled} />}
          </div></div>
          <svg ref={svg} role="img" aria-label={t("Venue outline", "Umriss der Spielstätte")} viewBox={`${viewX} ${viewY} ${viewW} ${viewH}`}
            tabIndex={workbench ? 0 : undefined}
            onContextMenu={workbench ? event => {
              if (!menu.open(event.currentTarget, { x: event.clientX, y: event.clientY })) return;
              event.preventDefault();
              lastPlanPoint.current = planPoint(event);
              const id = (event.target instanceof Element ? event.target.closest('[data-plan-item]') : null)?.getAttribute('data-plan-item');
              if (id && !selectedIds.includes(id)) setSelectedIds([id]);
            } : undefined}
            className={pastePlacing || click === 'place-hang' ? 'placing-cursor' : undefined}
            {...planGestures} onPointerDownCapture={event => {
              planGestures.onPointerDownCapture(event);
              if (event.isPropagationStopped() || !pastePlacement.current || event.button !== 0 || readOnly) return;
              updatePasteAt(planPoint(event), event.altKey || !snapEnabled);
              commitPastePlacement();
              event.preventDefault();
              event.stopPropagation();
            }}
            onPointerDown={onPlan}
            onPointerMove={onPlanMove}
            onPointerUp={() => endPlanGesture()}
            onPointerCancel={() => endPlanGesture(true)}
            onLostPointerCapture={() => { if (panDrag.current || objectDrag.current || objectRotate.current || edgeOffsetDrag.current || openingDraw.current || vertexDrag.current !== undefined || zoneVertexDrag.current || corridorVertexDrag.current || centrelineDrag.current || audienceOriginDrag.current || audienceTargetDrag.current || marqueeDrag.current) endPlanGesture(true); }}
            onAuxClick={event => event.preventDefault()}>
            <defs>
              <pattern id="venue-half-metre-grid" width="500" height="500" patternUnits="userSpaceOnUse">
                <path d="M 500 0 L 0 0 0 500" fill="none" stroke="#ebefe6" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              </pattern>
              <pattern id="venue-metre-grid" width="1000" height="1000" patternUnits="userSpaceOnUse">
                <rect width="1000" height="1000" fill="url(#venue-half-metre-grid)" />
                <path d="M 1000 0 L 0 0 0 1000" fill="none" stroke="#cfd6c6" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
              </pattern>
            </defs>
            {planDisplay.showUnderlay && overlay && <g data-testid="venue-underlay" opacity="0.55" pointerEvents="none"
              transform={`rotate(${rotationDeg} ${overlayW / 2} ${-overlayH / 2})`}>
              <image href={overlay.href} x="0" y={-overlayH} width={overlayW} height={overlayH} />
            </g>}
            {/* Empty SVG regions ignore pointers; place/draw modes and select marquee need a full-view hit target.
                fill=transparent is not hittable under SVG visiblePainted — use opacity 0 + pointer-events all. */}
            {(click !== 'select' || pastePlacing) && !readOnly && <rect data-testid="venue-place-target"
              x={viewX} y={viewY} width={viewW} height={viewH} fill="white" fillOpacity={0} pointerEvents="all"
              onPointerDown={event => { event.stopPropagation(); onPlan(event); }} />}
            {click === 'select' && !pastePlacing && !readOnly && <rect data-testid="venue-marquee-target"
              x={viewX} y={viewY} width={viewW} height={viewH} fill="white" fillOpacity={0} pointerEvents="all"
              onPointerDown={event => startMarquee(event)} />}
            {(measureA || measureB) && <g data-testid="underlay-measure-line" pointerEvents="none">
              {measureA && measureB && <line x1={measureA.x} y1={-measureA.y} x2={measureB.x} y2={-measureB.y}
                stroke="#b67c35" strokeWidth="4" strokeDasharray="60 40" vectorEffect="non-scaling-stroke" />}
              {measureA && <circle cx={measureA.x} cy={-measureA.y} r="70" fill="#b67c35" />}
              {measureB && <circle cx={measureB.x} cy={-measureB.y} r="70" fill="#b67c35" />}
            </g>}
            <path data-testid="venue-outline" d={`${vertices.map((point, index) => `${index ? 'L' : 'M'}${point.x} ${-point.y}`).join(' ')} Z`}
              fill="url(#venue-metre-grid)" stroke="#718469" strokeWidth="2" vectorEffect="non-scaling-stroke"
              onPointerDown={event => {
                if (click === 'select') { startMarquee(event); return; }
                event.stopPropagation();
                onPlan(event);
              }} />
            {click === 'edge-parallel' && hoverEdgeIndex !== undefined && (() => {
              const a = vertices[hoverEdgeIndex]!, b = vertices[(hoverEdgeIndex + 1) % vertices.length]!;
              return <line data-testid="venue-edge-highlight" x1={a.x} y1={-a.y} x2={b.x} y2={-b.y}
                stroke="#b67c35" strokeWidth="8" strokeLinecap="round" vectorEffect="non-scaling-stroke" pointerEvents="none" />;
            })()}
            <CentrelineMark centreline={centreline} selected={selectedIds.includes(CENTRELINE_SELECTION)} showLabel={planDisplay.showTexts}
              onPointerDown={readOnly ? undefined : event => {
                if (click !== 'select' || busyGesture() || event.button !== 0) return;
                event.stopPropagation(); gestureSelection.current = selectedIds; setSelectedIds([CENTRELINE_SELECTION]); setClick('select');
                const point = planPoint(event);
                centrelineDrag.current = { x: point.x, y: point.y, start: centreline }; draft.begin();
                svg.current?.setPointerCapture(event.pointerId);
              }} />
            <AudienceViewpointMark viewpoint={audienceViewpoint} selected={selectedIds.includes(AUDIENCE_VIEWPOINT_SELECTION)} showLabel={planDisplay.showTexts}
              onOriginPointerDown={readOnly ? undefined : event => {
                if (click !== 'select' || busyGesture() || event.button !== 0) return;
                event.stopPropagation(); gestureSelection.current = selectedIds; setSelectedIds([AUDIENCE_VIEWPOINT_SELECTION]); setClick('select');
                const point = planPoint(event);
                audienceOriginDrag.current = { x: point.x, y: point.y, start: audienceViewpoint }; draft.begin();
                svg.current?.setPointerCapture(event.pointerId);
              }}
              onTargetPointerDown={readOnly ? undefined : event => {
                if (click !== 'select' || busyGesture() || event.button !== 0) return;
                event.stopPropagation(); gestureSelection.current = selectedIds; setSelectedIds([AUDIENCE_VIEWPOINT_SELECTION]); setClick('select');
                const point = planPoint(event);
                audienceTargetDrag.current = { x: point.x, y: point.y, start: audienceViewpoint }; draft.begin();
                svg.current?.setPointerCapture(event.pointerId);
              }} />
            {vertices.map((point, index) => <circle key={index} data-testid={`venue-vertex-${index}`} cx={point.x} cy={-point.y} r="65" fill="#b67c35" onPointerDown={event => {
              if (click !== 'select' || readOnly || busyGesture() || event.button !== 0) return;
              gestureSelection.current = selectedIds; event.stopPropagation(); vertexDrag.current = index; draft.begin(); svg.current?.setPointerCapture(event.pointerId);
            }} />)}
            {platforms.map(platform => {
              const chosen = selectedIds.includes(platform.id);
              const overlap = overlapIds.has(platform.id);
              const style = platform.style ?? 'floating';
              const fill = style === 'solid'
                ? (chosen ? 'rgba(113,132,105,0.55)' : 'rgba(113,132,105,0.4)')
                : style === 'stageDeck'
                  ? (chosen ? 'rgba(182,124,53,0.35)' : 'rgba(197,208,184,0.55)')
                  : (chosen ? 'rgba(182,124,53,0.35)' : 'rgba(113,132,105,0.25)');
              const centre = platformCentroid(platform.outline);
              const rotation = outlineRotation(platform.outline);
              const box = orientedPlatformBox(platform.outline);
              const modules = style === 'stageDeck' ? layoutStageDeckModules(box.width, box.depth, platform.deckGrain) : [];
              return <g key={platform.id} className={overlap ? 'plan-overlap' : undefined}>
                <path data-testid={`venue-platform-${platform.id}`} data-plan-item={platform.id}
                  d={`${platform.outline.map((point, index) => `${index ? 'L' : 'M'}${point.x} ${-point.y}`).join(' ')} Z`}
                  fill={fill} stroke={chosen ? '#b67c35' : '#718469'} strokeWidth="2" vectorEffect="non-scaling-stroke"
                  onPointerDown={event => beginObjectDrag(event, platform.id)} />
                {modules.map((module, index) => <rect key={index} pointerEvents="none"
                  transform={`translate(${centre.x} ${-centre.y}) rotate(${-rotation})`}
                  x={module.x - module.width / 2} y={-(module.y + module.depth / 2)}
                  width={module.width} height={module.depth}
                  fill="none" stroke="#5a6e52" strokeWidth="1.5" strokeDasharray="40 30" vectorEffect="non-scaling-stroke" />)}
              </g>;
            })}
            {stairs.map(stair => {
              const corners = stairCorners(stair);
              const overlap = overlapIds.has(stair.id);
              return <g key={stair.id} className={overlap ? 'plan-overlap' : undefined}>
                <path data-testid={`venue-stair-${stair.id}`} data-plan-item={stair.id}
                  d={`${corners.map((point, index) => `${index ? 'L' : 'M'}${point.x} ${-point.y}`).join(' ')} Z`}
                  fill={selectedIds.includes(stair.id) ? 'rgba(182,124,53,0.35)' : 'rgba(90,110,138,0.3)'}
                  stroke={selectedIds.includes(stair.id) ? '#b67c35' : '#5a6e8a'} strokeWidth="2" vectorEffect="non-scaling-stroke"
                  onPointerDown={event => beginObjectDrag(event, stair.id)} />
              </g>;
            })}
            {shell.bodies.length > 0 && (() => {
              const outline = placementOf(shell).planOutline;
              if (outline.length < 3) return null;
              // planOutline y is world z; SVG plan uses −y upward.
              const d = `${outline.map((point, index) => `${index ? 'L' : 'M'}${point.x} ${-point.y}`).join(' ')} Z`;
              return <path key="venue-shell-plan" data-testid="venue-shell-plan" d={d}
                fill="rgba(154,163,173,0.35)" stroke="#6a7380" strokeWidth="3" vectorEffect="non-scaling-stroke" pointerEvents="none" />;
            })()}
            {walls.map(wall => {
              const resolved = resolveWall(wall, wallTypes);
              const preview = openingPreview?.wallId === wall.id ? openingPreview : undefined;
              const openings = preview
                ? [...resolved.openings, { id: 'preview', left: preview.left, sill: 0, width: preview.width, height: Math.max(1, resolved.height - 400) }]
                : resolved.openings;
              const cutGuideAlong = click === 'draw-opening' && selectedIds.includes(wall.id) && openingCutAlong !== undefined
                ? openingCutAlong
                : undefined;
              const cutEndAlong = preview && preview.width > 1 && cutGuideAlong !== undefined
                ? (Math.abs(preview.left - cutGuideAlong) < 0.5 ? preview.left + preview.width : preview.left)
                : undefined;
              const halfT = resolved.thickness / 2 + 80;
              return <g key={wall.id} data-testid={`venue-wall-${wall.id}`} data-plan-item={wall.id}
                className={[readOnly ? '' : 'draggable-wall', overlapIds.has(wall.id) ? 'plan-overlap' : ''].filter(Boolean).join(' ') || undefined}
                transform={`translate(${wall.x} ${-wall.y}) rotate(${-wall.rotation})`} onPointerDown={event => beginObjectDrag(event, wall.id)}>
                <line x1={-resolved.width / 2} x2={resolved.width / 2} stroke="transparent" strokeWidth="18" vectorEffect="non-scaling-stroke" />
                <rect x={-resolved.width / 2} y={-resolved.thickness / 2} width={resolved.width} height={resolved.thickness}
                  fill={selectedIds.includes(wall.id) ? '#b67c35' : '#315d49'} stroke="#315d49" strokeWidth="5" vectorEffect="non-scaling-stroke" />
                {openings.map(opening => {
                  const x0 = -resolved.width / 2 + opening.left;
                  const open = isDoorOpening(opening) ? doorOpenAngleDegrees(wall.doorOpenPercent ?? 0) * Math.PI / 180 : 0;
                  const hingeX = isDoorOpening(opening)
                    ? (opening.hinge === 'left' ? x0 : x0 + opening.width)
                    : x0;
                  const dir = isDoorOpening(opening) && opening.hinge === 'right' ? -1 : 1;
                  const leafEndX = hingeX + dir * opening.width * Math.cos(open);
                  const leafEndY = opening.width * Math.sin(open);
                  return <g key={opening.id}>
                    <rect data-testid={opening.id === 'preview' ? 'venue-opening-preview' : `venue-plan-opening-${opening.id}`}
                      data-width={opening.width} data-height={opening.height}
                      data-left={opening.left} data-sill={opening.sill} data-hinge={opening.hinge ?? ''}
                      x={x0} y={-resolved.thickness / 2} width={opening.width} height={resolved.thickness}
                      fill={opening.id === 'preview' ? 'rgba(248,250,245,0.7)' : '#f8faf5'} stroke="#315d49" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                    {isDoorOpening(opening) && <>
                      <line x1={hingeX} y1={0} x2={leafEndX} y2={leafEndY}
                        stroke="#c8c4b8" strokeWidth="28" strokeLinecap="square" vectorEffect="non-scaling-stroke" />
                      <circle cx={hingeX} cy={0} r={18} fill="#986122" />
                    </>}
                  </g>;
                })}
                {cutGuideAlong !== undefined && (() => {
                  const x = -resolved.width / 2 + cutGuideAlong;
                  const guideW = Math.max(28, resolved.thickness * 0.08);
                  return <g pointerEvents="none">
                    <rect data-testid="venue-opening-cut-guide" x={x - guideW / 2} y={-halfT} width={guideW} height={halfT * 2}
                      fill="#b67c35" fillOpacity="0.85" stroke="#f8faf5" strokeWidth="2" vectorEffect="non-scaling-stroke" />
                  </g>;
                })()}
                {cutEndAlong !== undefined && preview && preview.width > 1 && (() => {
                  const x = -resolved.width / 2 + cutEndAlong;
                  const guideW = Math.max(16, resolved.thickness * 0.05);
                  return <rect data-testid="venue-opening-cut-end" pointerEvents="none"
                    x={x - guideW / 2} y={-halfT} width={guideW} height={halfT * 2}
                    fill="#b67c35" fillOpacity="0.45" stroke="#f8faf5" strokeWidth="1" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />;
                })()}
              </g>;
            })}
            {wallDrawStart && wallDrawHover && (Math.hypot(wallDrawHover.x - wallDrawStart.x, wallDrawHover.y - wallDrawStart.y) >= 1) && (() => {
              const type = placeTypeId ? wallTypes.find(item => item.id === placeTypeId) : undefined;
              const preview = wallFromDrawnSegment('preview', wallDrawStart, wallDrawHover, { bypass: true, type });
              if (!preview) {
                return <line data-testid="venue-wall-draw-preview" pointerEvents="none"
                  x1={wallDrawStart.x} y1={-wallDrawStart.y} x2={wallDrawHover.x} y2={-wallDrawHover.y}
                  stroke="#b67c35" strokeWidth="3" strokeDasharray="12 8" vectorEffect="non-scaling-stroke" />;
              }
              const resolved = resolveWall(preview, wallTypes);
              return <g data-testid="venue-wall-draw-preview" pointerEvents="none">
                <line x1={wallDrawStart.x} y1={-wallDrawStart.y} x2={wallDrawHover.x} y2={-wallDrawHover.y}
                  stroke="#b67c35" strokeWidth="3" strokeDasharray="12 8" vectorEffect="non-scaling-stroke" />
                <g transform={`translate(${preview.x} ${-preview.y}) rotate(${-preview.rotation})`}>
                  <rect x={-resolved.width / 2} y={-resolved.thickness / 2} width={resolved.width} height={resolved.thickness}
                    fill="rgba(182,124,53,0.4)" stroke="#b67c35" strokeWidth="2" vectorEffect="non-scaling-stroke" />
                </g>
              </g>;
            })()}
            {chairDrawStart && chairDrawHover && (Math.hypot(chairDrawHover.x - chairDrawStart.x, chairDrawHover.y - chairDrawStart.y) >= 1) && (() => {
              const preview = chairRowFromDrawnSegment('preview', chairDrawStart, chairDrawHover, { bypass: true });
              if (!preview) {
                return <line data-testid="venue-chair-row-draw-preview" pointerEvents="none"
                  x1={chairDrawStart.x} y1={-chairDrawStart.y} x2={chairDrawHover.x} y2={-chairDrawHover.y}
                  stroke="#5a6e52" strokeWidth="3" strokeDasharray="12 8" vectorEffect="non-scaling-stroke" />;
              }
              const grid = layoutChairGrid(preview.width, preview.depth);
              return <g data-testid="venue-chair-row-draw-preview" pointerEvents="none">
                <line x1={chairDrawStart.x} y1={-chairDrawStart.y} x2={chairDrawHover.x} y2={-chairDrawHover.y}
                  stroke="#5a6e52" strokeWidth="3" strokeDasharray="12 8" vectorEffect="non-scaling-stroke" />
                <g transform={`translate(${preview.x} ${-preview.y}) rotate(${-preview.rotation})`}>
                  {grid.chairs.map((seat, idx) => <g key={idx}>
                    <rect x={seat.x - grid.chairWidth / 2} y={-seat.y - grid.chairDepth / 2}
                      width={grid.chairWidth} height={grid.chairDepth * 0.55}
                      fill="rgba(143,160,122,0.55)" stroke="#5a6e52" strokeWidth="2" vectorEffect="non-scaling-stroke" />
                    <rect x={seat.x - grid.chairWidth / 2} y={-seat.y - grid.chairDepth / 2}
                      width={grid.chairWidth} height={grid.chairDepth * 0.18}
                      fill="rgba(111,128,95,0.75)" stroke="#5a6e52" strokeWidth="2" vectorEffect="non-scaling-stroke" />
                  </g>)}
                  <text y={-grid.chairDepth / 2 - 140} textAnchor="middle" fontSize="150" fill="#2c3e26">
                    {grid.cols} {grid.cols === 1 ? 'Stuhl' : 'Stühle'}
                  </text>
                </g>
              </g>;
            })()}
            <PlaceholderLayer placeholders={placeholders} selectedId={selectedIds.length === 1 ? selected : undefined} readOnly={readOnly}
              overlappingIds={overlapIds}
              groupedIds={new Set(selectedIds.map(id => `placeholder:${id}`))} display={planDisplay}
              onPointerDown={(event, item) => beginObjectDrag(event, item.id)} />
            <InfrastructureMarks pins={pins} corridors={corridors} selectedIds={selectedIds} display={planDisplay} onPointerDown={beginObjectDrag}
              onVertexPointerDown={(event, corridorId, index) => {
                if (click !== 'select' || readOnly || busyGesture() || event.button !== 0) return;
                event.stopPropagation(); gestureSelection.current = selectedIds; setSelectedIds([corridorId]);
                corridorVertexDrag.current = { corridorId, index }; draft.begin(); svg.current?.setPointerCapture(event.pointerId);
              }} />
            <OverheadMarks boxes={overheadBoxes} selectedIds={selectedIds} display={planDisplay} onPointerDown={beginObjectDrag} />
            <TrussMarks trusses={trusses} selectedIds={selectedIds}
              display={click === 'place-hang' ? { ...planDisplay, showTrusses: true, showLightingFixtures: true } : planDisplay}
              hangPlan={hangPlan}
              highlightTrussId={click === 'place-hang' ? hangHover?.trussId : undefined}
              hangPreview={click === 'place-hang' && hangHover ? {
                pointer: hangHover.pointer, snap: hangHover.snap,
                label: builtInFixtureTypes[hangFixtureTypeId].label,
              } : undefined}
              onPointerDown={click === 'place-hang' ? undefined : beginObjectDrag}
              drawing={trussDrawStart ? { start: trussDrawStart, end: trussDrawHover } : undefined} />
            <CurtainMarks curtains={curtains} selectedIds={selectedIds} display={planDisplay} onPointerDown={beginObjectDrag}
              drawing={curtainDrawStart ? { start: curtainDrawStart, end: curtainDrawHover } : undefined} />
            <KeepClearMarks zones={zones} selectedIds={selectedIds} drawing={drawingZone} display={planDisplay} onPointerDown={beginObjectDrag}
              onVertexPointerDown={(event, zoneId, index) => {
                if (click !== 'select' || readOnly || busyGesture() || event.button !== 0) return;
                event.stopPropagation(); gestureSelection.current = selectedIds; setSelectedIds([zoneId]);
                zoneVertexDrag.current = { zoneId, index }; draft.begin(); svg.current?.setPointerCapture(event.pointerId);
              }} />
            <AlignmentGuides guides={guides} />
            {!readOnly && pivot && (selectedIds.length > 1 || ['zone', 'corridor'].includes(selectedObject?.kind ?? '')) &&
              <RotationHandle centre={pivot} rotation={0} width={1200} testId="rotate-venue-selection" label="Auswahl drehen"
                onPointerDown={event => beginObjectRotate(event, selected!, pivot, 0)} />}
            {selectedIds.includes(CENTRELINE_SELECTION) && !readOnly &&
              <RotationHandle centre={centreline} rotation={centreline.rotation} width={1200} testId="rotate-venue-centreline" label="Mittellinie drehen"
                onPointerDown={event => {
                  event.stopPropagation();
                  if (event.button !== 0 || busyGesture()) return;
                  gestureSelection.current = selectedIds;
                  const point = planPoint(event);
                  objectRotate.current = {
                    ids: [CENTRELINE_SELECTION], hinge: centreline, startAngle: planRotationAt(centreline, point),
                    startRotation: centreline.rotation, start: draft.value,
                  };
                  draft.begin(); setGuides([]); svg.current?.setPointerCapture(event.pointerId);
                }} />}
            {selectedWall && !readOnly && selectedIds.length === 1 && <RotationHandle centre={selectedWall} rotation={selectedWall.rotation} width={selectedWall.width}
              testId={`rotate-venue-wall-${selectedWall.id}`} label="Feste Wand drehen" onPointerDown={event => beginObjectRotate(event, selectedWall.id, selectedWall, selectedWall.rotation)} />}
            {selectedIds.length === 1 && !readOnly && (() => {
              const platform = platforms.find(item => item.id === selected);
              if (!platform) return null;
              const centre = platformCentroid(platform.outline);
              return <RotationHandle centre={centre} rotation={outlineRotation(platform.outline)} width={orientedPlatformBox(platform.outline).width}
                testId={`rotate-venue-platform-${platform.id}`} label="Podest drehen"
                onPointerDown={event => beginObjectRotate(event, platform.id, centre, outlineRotation(platform.outline))} />;
            })()}
            {selectedIds.length === 1 && !readOnly && (() => {
              const stair = stairs.find(item => item.id === selected);
              if (!stair) return null;
              return <RotationHandle centre={stair} rotation={stair.rotation} width={stair.width}
                testId={`rotate-venue-stair-${stair.id}`} label="Treppe drehen"
                onPointerDown={event => beginObjectRotate(event, stair.id, stair, stair.rotation)} />;
            })()}
            {selectedIds.length === 1 && !readOnly && (() => {
              const item = placeholders.find(entry => entry.id === selected);
              if (!item) return null;
              return <RotationHandle centre={item} rotation={item.rotation} width={item.width}
                testId={`rotate-venue-placeholder-${item.id}`} label="Platzhalter drehen"
                onPointerDown={event => beginObjectRotate(event, item.id, item, item.rotation)} />;
            })()}
            {selectedIds.length === 1 && !readOnly && (() => {
              const box = overheadBoxes.find(item => item.id === selected);
              if (!box) return null;
              return <RotationHandle centre={box} rotation={box.rotation} width={box.length}
                testId={`rotate-venue-overhead-${box.id}`} label="Überbauung drehen"
                onPointerDown={event => beginObjectRotate(event, box.id, box, box.rotation)} />;
            })()}
            {selectedIds.length === 1 && !readOnly && (() => {
              const truss = trusses.find(item => item.id === selected);
              if (!truss) return null;
              return <RotationHandle centre={truss} rotation={truss.rotation} width={truss.length}
                testId={`rotate-venue-truss-${truss.id}`} label="Traverse drehen"
                onPointerDown={event => beginObjectRotate(event, truss.id, truss, truss.rotation)} />;
            })()}
            {selectedIds.length === 1 && !readOnly && (() => {
              const curtain = curtains.find(item => item.id === selected);
              if (!curtain) return null;
              return <RotationHandle centre={curtain} rotation={curtain.rotation} width={curtain.length}
                testId={`rotate-venue-curtain-${curtain.id}`} label="Molton drehen"
                onPointerDown={event => beginObjectRotate(event, curtain.id, curtain, curtain.rotation)} />;
            })()}
            {marqueeBox && <rect data-testid="venue-selection-marquee" className="selection-marquee"
              x={marqueeBox.minX} y={-marqueeBox.maxY} width={marqueeBox.maxX - marqueeBox.minX} height={marqueeBox.maxY - marqueeBox.minY} />}
          </svg>
          <div className="plan-status" aria-live="polite">
            {objectOverlaps.length === 1 && <p className="warning" role="status" data-testid="object-overlap">{objectOverlaps[0]!.message}</p>}
            {objectOverlaps.length > 1 && <p className="warning" role="status" data-testid="object-overlap">
              {objectOverlaps.length} Überschneidungen — betroffene Objekte sind rot markiert.
            </p>}
          </div>
        </div>
        {(!sheetEditorOpen && activeView !== 'plan' || workbench && stageVisited) && <div
          className="workbench-stage-host" hidden={activeView === 'plan'} {...menu.canvasHandlers}><StageView viewportScope={memory ? `venue:${venueVersionId}` : undefined} onFeedbackCaptureReady={setFeedbackCapture} onLightingChange={readOnly ? undefined : setLighting}
          viewportAction={showViewportToggle && <SpatialViewportToggle split={split} viewport="stage" disabled={viewportToggleDisabled} />}
          onHangPlanChange={readOnly ? undefined : setHangPlan}
          layout={liveLayout} venue={previewVenue} assets={workspaceAssets.assets} venueEditable workspaceId={workspaceId} planDisplay={planDisplay}
          selectedIds={selectedIds} pivot={pivot}
          onSelect={(id, additive) => { if (!busyGesture()) setSelectedIds(ids => additive ? ids.includes(id) ? ids.filter(value => value !== id) : [id, ...ids] : [id]); }}
          onClearSelection={() => { if (!busyGesture()) setSelectedIds([]); }}
          onTransform={readOnly ? undefined : transform} onPushPull={readOnly ? undefined : pushPull} snapEnabled={snapEnabled} /></div>}
      </div>
      <EditorDock dock={dock} stageVisible={activeView !== 'plan'} onShowStage={() => setViewMode('stage')}
        library={<><SurfaceRegistryPanel readOnly={readOnly} />
          <RequisitenPanel workspaceId={workspaceId} readOnly={readOnly} assets={workspaceAssets.assets}
            onChanged={() => void workspaceAssets.reload()}
            onPlace={asset => { setPendingModel(asset); setPlaceKind('box'); setClick('place'); dock.closeAfterPlacement(); }} />
          <details className="inspector-section" open><summary>Wandtypen / Öffnungen</summary><div className="inspector-section-body">
          <WallTypePanel types={wallTypes} selectedId={selectedTypeId} readOnly={readOnly}
            onSelect={setSelectedTypeId}
            onCreate={type => { applyWallType(type); }}
            onApply={applyWallType}
            onPlace={type => { dock.closeAfterPlacement(); placeWallType(type); }}
            onRemove={removeWallType} />
        </div></details></>}
        display={<PlanDisplayToggles value={planDisplay} onChange={setPlanDisplay} includeUnderlay={!!overlay || !!fileId} />}
        properties={<aside className="wall-inspector" inert={busyGesture()}>
        <div className="selection-properties">
          <h3>{selectedWall ? `Feste Wand ${selectedWallIndex + 1}` : selectedIds.includes(CENTRELINE_SELECTION) ? 'Bühnenmittellinie' : selectedIds.includes(AUDIENCE_VIEWPOINT_SELECTION) ? 'Zuschauer-Blickpunkt' : selectedObject?.label ?? 'Keine Auswahl'}</h3>
          <label htmlFor="venue-selection">Spielstättenobjekt auswählen</label>
          <select id="venue-selection" value={selected ?? ''} onChange={event => setSelectedIds(event.target.value ? [event.target.value] : [])}>
            <option value="">Objekt auswählen</option>
            {walls.map((wall, index) => <option key={wall.id} value={wall.id}>Feste Wand {index + 1}</option>)}
            {venueObjects(previewVenue).filter(item => !walls.some(wall => wall.id === item.id)).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          {selectedWall && selectedWallIndex >= 0 ? <fieldset disabled={readOnly || busy || busyGesture()}>
            <label>Bezeichnung<input value={selectedWall.label} onChange={event => setWalls(items => items.map(item => item.id === selectedWall.id ? { ...item, label: event.target.value } : item))} /></label>
            <label htmlFor="venue-wall-type">Wandtyp
              <select id="venue-wall-type" aria-label={`Feste Wand ${selectedWallIndex + 1} Wandtyp`}
                value={selectedWall.typeId ?? ''}
                onChange={event => assignWallType(selectedWall.id, event.target.value || undefined)}>
                <option value="">Ohne Typ (volle Platte)</option>
                {wallTypes.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
              </select>
            </label>
            {selectedWall.typeId && <p className="muted">Außenmaße und Öffnungen kommen vom Wandtyp.</p>}
            {!selectedWall.typeId && <>
              <h4>Ausschnitte</h4>
              <p className="muted">Rechteckige Durchgänge/Fenster in dieser Wand. Im Grundriss mit „Ausschnitt“ entlang der Wand ziehen.</p>
              {(selectedWall.openings ?? []).map((opening, index) => <div key={opening.id} className="opening-fields" data-testid={`venue-wall-opening-fields-${opening.id}`}>
                <p>{index + 1}. Ausschnitt</p>
                {([
                  ['left', 'von links (mm)'], ['sill', 'von unten (mm)'],
                  ['width', 'Breite (mm)'], ['height', 'Höhe (mm)'],
                ] as const).map(([key, label]) => <label key={key}>{label}
                  <input aria-label={`Feste Wand ${selectedWallIndex + 1} Ausschnitt ${index + 1} ${key}`} type="number" min={key === 'width' || key === 'height' ? 1 : 0}
                    value={opening[key]}
                    onChange={event => updateWallOpening(selectedWall.id, opening.id, { [key]: Number(event.target.value) })} />
                </label>)}
                <label>Türscharnier
                  <select aria-label={`Feste Wand ${selectedWallIndex + 1} Ausschnitt ${index + 1} hinge`} value={opening.hinge ?? ''}
                    onChange={event => {
                      const value = event.target.value;
                      if (value === 'left' || value === 'right') updateWallOpening(selectedWall.id, opening.id, { hinge: value });
                      else updateWallOpening(selectedWall.id, opening.id, { hinge: null });
                    }}>
                    <option value="">Kein Türblatt (nur Ausschnitt)</option>
                    <option value="left">Scharnier links</option>
                    <option value="right">Scharnier rechts</option>
                  </select>
                </label>
                <button type="button" className="quiet" onClick={() => removeWallOpening(selectedWall.id, opening.id)}>Ausschnitt entfernen</button>
              </div>)}
              <div className="form-actions">
                <button type="button" className="quiet" aria-pressed={click === 'draw-opening'} onClick={() => beginDrawOpening()}>Ausschnitt zeichnen</button>
              </div>
            </>}
            <div className="numeric-fields">
              {(['x', 'y', 'rotation', 'width', 'height', 'thickness'] as const).map(key => <label key={key}>{key}<input aria-label={`Feste Wand ${selectedWallIndex + 1} ${key}`} type="number" value={selectedWall[key]}
                disabled={!!selectedWall.typeId && (key === 'width' || key === 'height' || key === 'thickness')}
                onChange={event => setWalls(items => items.map(item => item.id === selectedWall.id ? { ...item, [key]: Number(event.target.value) } : item))} /></label>)}
              <label>Bodenfreiheit<input aria-label={`Feste Wand ${selectedWallIndex + 1} Bodenfreiheit`} type="number" min={0}
                value={selectedWall.bottomClearance ?? 0}
                onChange={event => setWalls(items => items.map(item => {
                  if (item.id !== selectedWall.id) return item;
                  const clearance = Math.max(0, Number(event.target.value));
                  if (!(clearance > 0)) {
                    const { bottomClearance: _cleared, ...rest } = item;
                    return rest;
                  }
                  return { ...item, bottomClearance: clearance };
                }))} /></label>
            </div>
            <p className="muted">Bodenfreiheit: Unterkante der Wand über der Auflage. In der Raumsicht die Unterseite nach oben ziehen (Orbit unter die Wand).</p>
            <WallSurfaceEditor key={selectedWall.id} surfaces={selectedWall.surfaces} panelHeight={selectedWall.height} readOnly={readOnly || busy || busyGesture()}
              onChange={next => {
                const targets = selectedIds.filter(id => walls.some(wall => wall.id === id));
                const ids = targets.length > 1 ? targets : [selectedWall.id];
                setWalls(items => items.map(item => {
                  if (!ids.includes(item.id)) return item;
                  const { finish: _f, frontRal: _fr, backRal: _br, surfaces: _old, ...rest } = item as typeof item & {
                    finish?: string; frontRal?: string; backRal?: string;
                  };
                  if (!next) return rest;
                  return { ...rest, surfaces: next };
                }));
              }} />
            {selectedIds.filter(id => walls.some(wall => wall.id === id)).length > 1 && <p className="muted">Oberflächen gelten für alle ausgewählten festen Wände.</p>}
            <div className="form-actions">
              <button type="button" className="quiet" onClick={() => { setWalls(items => items.filter(item => item.id !== selectedWall.id)); setSelectedIds([]); }}>Feste Wand entfernen</button>
              <button type="button" className="quiet" onClick={() => remove()}>Löschen</button>
            </div>
          </fieldset> : selectedIds.length ? <fieldset disabled={readOnly || busy || busyGesture()}>
            <p className="muted">{selectedIds.length} Objekt{selectedIds.length === 1 ? '' : 'e'} ausgewählt. Ziehen zum Verschieben · Orange ↻ dreht · Über „Aktionen“ löschen.</p>
            {selectedObject?.kind === 'platform' && (() => {
              const platform = platforms.find(item => item.id === selected)!;
              const box = orientedPlatformBox(platform.outline);
              const centre = { x: box.x, y: box.y };
              const width = box.width, depth = box.depth;
              const rotation = box.rotation;
              function updatePlatform(patch: {
                label?: string; elevation?: number; width?: number; depth?: number; x?: number; y?: number; rotation?: number;
                style?: PlatformStyle; deckGrain?: PlatformDeckGrain;
              }) {
                setPlatforms(items => items.map(item => {
                  if (item.id !== platform.id) return item;
                  const style = patch.style ?? item.style ?? 'floating';
                  let nextWidth = patch.width ?? width;
                  let nextDepth = patch.depth ?? depth;
                  let nextElevation = patch.elevation ?? item.elevation;
                  if (style === 'stageDeck') {
                    const snapped = snapStageDeckSize(nextWidth, nextDepth);
                    nextWidth = snapped.width; nextDepth = snapped.depth;
                    nextElevation = snapStageDeckElevation(nextElevation);
                  }
                  const next = {
                    label: patch.label ?? item.label,
                    elevation: nextElevation,
                    width: nextWidth,
                    depth: nextDepth,
                    x: patch.x ?? centre.x,
                    y: patch.y ?? centre.y,
                    rotation: patch.rotation ?? rotation,
                  };
                  const deckGrain = style === 'stageDeck'
                    ? (patch.deckGrain ?? item.deckGrain ?? 0)
                    : undefined;
                  let base: Platform = {
                    ...item, label: next.label, elevation: next.elevation, style,
                    outline: axisAlignedPlatformOutline(next.x, next.y, next.width, next.depth, next.rotation),
                  };
                  if (deckGrain !== undefined) base = { ...base, deckGrain };
                  else {
                    const { deckGrain: _grain, ...withoutGrain } = base;
                    base = withoutGrain;
                  }
                  if (style === 'stageDeck') base = clipPlatformToStageDeck(base);
                  return base;
                }));
              }
              function updatePlatformSurface(face: keyof PlatformSurfaces, finish: PlatformSurfaces[typeof face]) {
                const ids = selectedIds.filter(id => platforms.some(item => item.id === id));
                const targets = new Set(ids.length > 1 ? ids : [platform.id]);
                setPlatforms(items => items.map(item => {
                  if (!targets.has(item.id)) return item;
                  const current = {
                    top: platformSurfaceFinish(item, 'top'),
                    sides: platformSurfaceFinish(item, 'sides'),
                  };
                  const surfaces = { ...current, [face]: finish };
                  const { finish: _legacy, surfaces: _old, ...rest } = item;
                  return { ...rest, surfaces };
                }));
              }
              return <>
                <label>Bauweise<select aria-label={`${platform.label} Bauweise`} value={platform.style ?? 'floating'}
                  onChange={event => updatePlatform({ style: event.target.value as PlatformStyle })}>
                  {(Object.keys(PLATFORM_STYLE_LABELS) as PlatformStyle[]).map(key =>
                    <option key={key} value={key}>{PLATFORM_STYLE_LABELS[key]}</option>)}
                </select></label>
                {(platform.style ?? 'floating') === 'stageDeck' && <label>Verlegerichtung<select
                  aria-label={`${platform.label} Verlegerichtung`} value={platform.deckGrain ?? 0}
                  onChange={event => updatePlatform({ deckGrain: Number(event.target.value) as PlatformDeckGrain })}>
                  {([0, 90] as const).map(key =>
                    <option key={key} value={key}>{PLATFORM_DECK_GRAIN_LABELS[key]}</option>)}
                </select></label>}
                <p className="muted">Bühnenelement: 2×1 / 2×0,5 / 1×1 / 1×0,5&nbsp;m mit Beinen. Größe ziehen rastet auf nächstes 0,5&nbsp;m. Massiv bis Boden. Schwebend wie bisher.</p>
                <div className="numeric-fields" key={`${platform.id}-${numberFormKey}`}>
                  <label>Bezeichnung<input value={platform.label} onChange={event => updatePlatform({ label: event.target.value })} /></label>
                  {([
                    ['elevation', 'Höhe über Fußboden', platform.elevation],
                    ['width', 'Breite', width], ['depth', 'Tiefe', depth],
                    ['x', 'X', centre.x], ['y', 'Y', centre.y], ['rotation', 'Drehung', rotation],
                  ] as const).map(([key, label, value]) =>
                    <label key={key}>{label}<BufferedNumberInput label={`${platform.label} ${label}`} value={value}
                      onPendingChange={reportNumberPending} onCommit={next => updatePlatform({ [key]: next })} /></label>)}
                </div>
                <fieldset className="platform-surface-editor">
                  <legend>Oberflächen</legend>
                  <details open><summary>Oberseite</summary>
                    <FinishEditor id="surface-podium-top" finish={platformSurfaceFinish(platform, 'top')}
                      faceHeightMm={depth} onChange={finish => updatePlatformSurface('top', finish)} />
                  </details>
                  {(platform.style ?? 'floating') !== 'stageDeck' && <details open><summary>Seiten und Unterseite</summary>
                    <FinishEditor id="surface-podium-sides" finish={platformSurfaceFinish(platform, 'sides')}
                      faceHeightMm={platform.elevation} onChange={finish => updatePlatformSurface('sides', finish)} />
                  </details>}
                </fieldset>
                {selectedIds.filter(id => platforms.some(item => item.id === id)).length > 1
                  && <p className="muted">Oberfläche gilt für alle ausgewählten Podeste.</p>}
              </>;
            })()}
            {selectedObject?.kind === 'stair' && (() => {
              const stair = stairs.find(item => item.id === selected)!;
              function updateStairSurface(face: keyof PlatformSurfaces, finish: PlatformSurfaces[typeof face]) {
                const ids = selectedIds.filter(id => stairs.some(item => item.id === id));
                const targets = new Set(ids.length > 1 ? ids : [stair.id]);
                setStairs(items => items.map(item => {
                  if (!targets.has(item.id)) return item;
                  const surfaces = { ...item.surfaces, [face]: finish };
                  if (!surfaces.top && !surfaces.sides) {
                    const { surfaces: _old, ...rest } = item;
                    return rest;
                  }
                  return { ...item, surfaces };
                }));
              }
              return <>
                <div className="numeric-fields">
                  <label>Bezeichnung<input value={stair.label} onChange={event => setStairs(items => items.map(item => item.id === stair.id ? { ...item, label: event.target.value } : item))} /></label>
                  {([['width', 'Breite'], ['run', 'Lauflänge'], ['riserHeight', 'Steigung'], ['x', 'X'], ['y', 'Y'], ['rotation', 'Drehung']] as const).map(([key, label]) =>
                    <label key={key}>{label}<input aria-label={`${stair.label} ${label}`} type="number" value={stair[key]}
                      onChange={event => setStairs(items => items.map(item => item.id === stair.id ? { ...item, [key]: Number(event.target.value) } : item))} /></label>)}
                </div>
                <fieldset className="platform-surface-editor">
                  <legend>Oberflächen</legend>
                  <details open><summary>Trittflächen</summary>
                    <FinishEditor id="surface-stair-top" finish={stair.surfaces?.top}
                      faceHeightMm={stair.run} onChange={finish => updateStairSurface('top', finish)} />
                  </details>
                  <details open><summary>Seiten und Setzstufen</summary>
                    <FinishEditor id="surface-stair-sides" finish={stair.surfaces?.sides}
                      faceHeightMm={stair.riserHeight} onChange={finish => updateStairSurface('sides', finish)} />
                  </details>
                </fieldset>
                {selectedIds.filter(id => stairs.some(item => item.id === id)).length > 1
                  && <p className="muted">Oberfläche gilt für alle ausgewählten Treppen.</p>}
              </>;
            })()}
            {selectedObject?.kind === 'pin' && (() => {
              const pin = pins.find(item => item.id === selected)!;
              return <div className="numeric-fields">
                <label>Bezeichnung<input value={pin.label} onChange={event => setPins(items => items.map(item => item.id === pin.id ? { ...item, label: event.target.value } : item))} /></label>
                <label>X<input aria-label={`${pin.label} X`} type="number" value={pin.x} onChange={event => setPins(items => items.map(item => item.id === pin.id ? { ...item, x: Number(event.target.value) } : item))} /></label>
                <label>Y<input aria-label={`${pin.label} Y`} type="number" value={pin.y} onChange={event => setPins(items => items.map(item => item.id === pin.id ? { ...item, y: Number(event.target.value) } : item))} /></label>
              </div>;
            })()}
            {selectedObject?.kind === 'overhead' && (() => {
              const box = overheadBoxes.find(item => item.id === selected)!;
              return <>
                <div className="numeric-fields">
                  <label>Bezeichnung<input value={box.label} onChange={event => setOverheadBoxes(items => items.map(item => item.id === box.id ? { ...item, label: event.target.value } : item))} /></label>
                  {([['x', 'X'], ['y', 'Y'], ['rotation', 'Drehung'], ['bottomHeight', 'Unterkante'], ['thickness', 'Dicke'], ['length', 'Länge'], ['width', 'Breite']] as const).map(([key, label]) =>
                    <label key={key}>{label}<input aria-label={`${box.label} ${label}`} type="number" value={box[key]}
                      onChange={event => setOverheadBoxes(items => items.map(item => item.id === box.id ? { ...item, [key]: Number(event.target.value) } : item))} /></label>)}
                </div>
                <div><label htmlFor="venue-ceiling-selected">Deckenhöhe über Fußboden (mm)</label>
                  <input id="venue-ceiling-selected" type="number" min={1} step="any" value={ceilingHeight}
                    placeholder={`${EXAMPLE_CEILING_HEIGHT}`}
                    onChange={event => setCeilingHeight(event.target.value === '' ? '' : Number(event.target.value))} /></div>
              </>;
            })()}
            {selectedObject?.kind === 'placeholder' && (() => {
              const item = placeholders.find(entry => entry.id === selected)!;
              const chairGrid = item.kind === 'chair' ? layoutChairGrid(item.width, item.depth) : undefined;
              return <div className="numeric-fields">
                <label>Bezeichnung<input value={item.label} onChange={event => setPlaceholders(items => items.map(entry => entry.id === item.id ? { ...entry, label: event.target.value } : entry))} /></label>
                {chairGrid && <>
                  <label>Plätze / Reihe<input aria-label={`${item.label} Plätze pro Reihe`} type="number" min={1} max={200} value={chairGrid.cols}
                    onChange={event => {
                      const cols = Math.max(1, Math.min(200, Math.round(Number(event.target.value) || 1)));
                      setPlaceholders(items => items.map(entry => entry.id === item.id ? { ...entry, width: chairWidthForCols(cols) } : entry));
                    }} /></label>
                  <label>Reihen<input aria-label={`${item.label} Reihen`} type="number" min={1} max={100} value={chairGrid.rows}
                    onChange={event => {
                      const rows = Math.max(1, Math.min(100, Math.round(Number(event.target.value) || 1)));
                      setPlaceholders(items => items.map(entry => entry.id === item.id ? { ...entry, depth: chairDepthForRows(rows) } : entry));
                    }} /></label>
                  <p className="muted">{chairGrid.count} {chairGrid.count === 1 ? 'Stuhl' : 'Stühle'} · In 3D mit Größe ziehen (P) Stühle oder Reihen hinzufügen/entfernen.</p>
                </>}
                {([['x', 'X'], ['y', 'Y'], ['rotation', 'Drehung'], ['width', 'Breite'], ['depth', 'Tiefe'], ['height', 'Höhe']] as const).map(([key, label]) =>
                  <label key={key}>{label}<input aria-label={`${item.label} ${label}`} type="number" value={item[key]}
                    onChange={event => setPlaceholders(items => items.map(entry => entry.id === item.id ? { ...entry, [key]: Number(event.target.value) } : entry))} /></label>)}
                {item.kind === 'chair' && <label><input type="checkbox" checked={!!item.seatedFigure}
                  onChange={event => setPlaceholders(items => items.map(entry => entry.id === item.id ? { ...entry, seatedFigure: event.target.checked || undefined } : entry))} /> Sitzfigur</label>}
              </div>;
            })()}
            {selectedObject?.kind === 'truss' && (() => {
              const truss = trusses.find(item => item.id === selected)!;
              const half = truss.length / 2;
              function updateTruss(patch: Partial<Truss> | ((item: Truss) => Truss)) {
                setTrusses(items => items.map(item => {
                  if (item.id !== truss.id) return item;
                  const next = typeof patch === 'function' ? patch(item) : { ...item, ...patch };
                  if (next.length !== item.length) {
                    const limit = next.length / 2;
                    return {
                      ...next,
                      hangPoints: next.hangPoints.map(hang => ({
                        ...hang,
                        offsetMm: Math.max(-limit, Math.min(limit, hang.offsetMm)),
                      })),
                    };
                  }
                  return next;
                }));
              }
              function addHangPoint() {
                if (truss.hangPoints.length >= 250) return;
                updateTruss(item => ({
                  ...item,
                  hangPoints: [...item.hangPoints, { id: crypto.randomUUID(), offsetMm: 0 }],
                }));
              }
              function fixtureMatchesHangPoint(fixture: LightingFixture, hangPointId: string) {
                return fixture.trussId === truss.id && fixture.hangPointId === hangPointId;
              }
              function removeHangPoint(hangPointId: string) {
                updateTruss(item => ({
                  ...item,
                  hangPoints: item.hangPoints.filter(hang => hang.id !== hangPointId),
                }));
                setHangPlan(plan => ({
                  fixtures: plan.fixtures.filter(fixture => !fixtureMatchesHangPoint(fixture, hangPointId)),
                }));
              }
              function setHangOffset(hangPointId: string, offsetMm: number) {
                const clamped = Math.max(-half, Math.min(half, offsetMm));
                updateTruss(item => ({
                  ...item,
                  hangPoints: item.hangPoints.map(hang => hang.id === hangPointId ? { ...hang, offsetMm: clamped } : hang),
                }));
              }
              function assignLightingFixture(hangPointId: string, typeId: BuiltInFixtureTypeId | '') {
                setHangPlan(plan => {
                  const without = plan.fixtures.filter(fixture => !fixtureMatchesHangPoint(fixture, hangPointId));
                  if (!typeId) return { fixtures: without };
                  const existing = plan.fixtures.find(fixture => fixtureMatchesHangPoint(fixture, hangPointId));
                  const hang = truss.hangPoints.find(point => point.id === hangPointId);
                  const world = hang ? trussHangWorld(truss, hang) : null;
                  const focus = existing?.focus ?? (world
                    ? defaultFocusTowardCentre({ x: world.x, y: truss.bottomHeight, z: world.y }, venue.width, venue.depth)
                    : undefined);
                  const next: LightingFixture = existing && existing.typeId === typeId
                    ? existing
                    : newLightingFixture(
                      existing?.id ?? crypto.randomUUID(),
                      truss.id,
                      hangPointId,
                      typeId,
                      {
                        label: existing?.label ?? nextFixtureLabel({ fixtures: without }),
                        barnDoorsAttached: builtInFixtureTypes[typeId].barnDoorsCapable ? existing?.barnDoorsAttached : false,
                        focus,
                      },
                    );
                  return { fixtures: [...without, next] };
                });
              }
              function updateLightingFixture(hangPointId: string, patch: Partial<Pick<LightingFixture, 'label' | 'barnDoorsAttached'>>) {
                setHangPlan(plan => ({
                  fixtures: plan.fixtures.map(fixture => {
                    if (!fixtureMatchesHangPoint(fixture, hangPointId)) return fixture;
                    const barnDoorsAttached = patch.barnDoorsAttached ?? fixture.barnDoorsAttached;
                    return {
                      ...fixture,
                      ...patch,
                      barnDoorsAttached: builtInFixtureTypes[fixture.typeId].barnDoorsCapable ? barnDoorsAttached : false,
                    };
                  }),
                }));
              }
              return <>
                <div className="numeric-fields">
                  <label>Bezeichnung<input value={truss.label} onChange={event => updateTruss({ label: event.target.value })} /></label>
                  {([['x', 'X'], ['y', 'Y'], ['rotation', 'Drehung'], ['length', 'Länge'], ['sectionWidth', 'Querschnitt'], ['bottomHeight', 'Unterkante'], ['thickness', 'Höhe']] as const).map(([key, label]) =>
                    <label key={key}>{label}<input aria-label={`${truss.label} ${label}`} type="number" value={truss[key]}
                      onChange={event => updateTruss({ [key]: Number(event.target.value) })} /></label>)}
                </div>
                <h4>Aufhängepunkte</h4>
                <p className="muted">Offset von der Mitte entlang der Traverse (±Länge/2). Oder Werkzeug „Scheinwerfer“ und auf die Traverse klicken.</p>
                {truss.hangPoints.map((hang, index) => {
                  const lighting = hangPlan.fixtures.find(fixture => fixtureMatchesHangPoint(fixture, hang.id));
                  return <div key={hang.id} className="opening-fields" data-testid={`hang-point-fields-${hang.id}`}>
                    <p>{index + 1}. Aufhängepunkt</p>
                    <label>Offset (mm)
                      <input aria-label={`${truss.label} Aufhängepunkt ${index + 1} Offset`} type="number"
                        min={-half} max={half} value={hang.offsetMm}
                        onChange={event => setHangOffset(hang.id, Number(event.target.value))} />
                    </label>
                    <label>Scheinwerfer
                      <select aria-label={`${truss.label} Aufhängepunkt ${index + 1} Scheinwerfer`}
                        value={lighting?.typeId ?? ''}
                        onChange={event => assignLightingFixture(hang.id, event.target.value as BuiltInFixtureTypeId | '')}>
                        <option value="">Kein Scheinwerfer</option>
                        <option value="fresnel">Fresnel</option>
                        <option value="flood">Flood</option>
                        <option value="wash">Wash</option>
                      </select>
                    </label>
                    {lighting && <>
                      <label>Bezeichnung
                        <input aria-label={`${truss.label} Scheinwerfer ${index + 1} Bezeichnung`} maxLength={120}
                          value={lighting.label}
                          onChange={event => updateLightingFixture(hang.id, { label: event.target.value })} />
                      </label>
                      {builtInFixtureTypes[lighting.typeId].barnDoorsCapable && <label>
                        <input type="checkbox" checked={lighting.barnDoorsAttached}
                          onChange={event => updateLightingFixture(hang.id, { barnDoorsAttached: event.target.checked })} />
                        Flügelblenden
                      </label>}
                    </>}
                    <button type="button" className="quiet" onClick={() => removeHangPoint(hang.id)}>Aufhängepunkt entfernen</button>
                  </div>;
                })}
                <div className="form-actions">
                  <button type="button" className="quiet" disabled={truss.hangPoints.length >= 250}
                    onClick={addHangPoint}>Aufhängepunkt hinzufügen</button>
                </div>
              </>;
            })()}
            {selectedObject?.kind === 'curtain' && (() => {
              const curtain = curtains.find(item => item.id === selected)!;
              return <div className="numeric-fields">
                <label>Bezeichnung<input value={curtain.label} onChange={event => setCurtains(items => items.map(item => item.id === curtain.id ? { ...item, label: event.target.value } : item))} /></label>
                {([['x', 'X'], ['y', 'Y'], ['rotation', 'Drehung'], ['length', 'Länge'], ['height', 'Fallhöhe'], ['bottomClearance', 'Bodenfreiheit']] as const).map(([key, label]) =>
                  <label key={key}>{label}<input aria-label={`${curtain.label} ${label}`} type="number" value={curtain[key]}
                    onChange={event => {
                      const value = Number(event.target.value);
                      setCurtains(items => items.map(item => {
                        if (item.id !== curtain.id) return item;
                        return clampCurtainDrop({ ...item, [key]: value }, {
                          ceilingHeight: Number(ceilingHeight) || undefined, platforms, trusses,
                        });
                      }));
                    }} /></label>)}
                <p className="muted">Fallhöhe hängt an Traverse/Decke und endet auf dem höchsten berührten Podest.</p>
                <label>Öffnung %
                  <input aria-label={`${curtain.label} Öffnung`} type="number" min={0} max={100} value={curtain.openPercent}
                    onChange={event => setCurtains(items => items.map(item => item.id === curtain.id ? { ...item, openPercent: Number(event.target.value) } : item))} />
                </label>
                <label>Öffnungsart
                  <select aria-label={`${curtain.label} Öffnungsart`} value={curtain.opening}
                    onChange={event => setCurtains(items => items.map(item => item.id === curtain.id ? { ...item, opening: event.target.value as Curtain['opening'] } : item))}>
                    <option value="traveler">Traveler (Mitte)</option>
                    <option value="stackLeft">Stapel links</option>
                    <option value="stackRight">Stapel rechts</option>
                  </select>
                </label>
              </div>;
            })()}
            {selectedIds.includes(CENTRELINE_SELECTION) && <CentrelineFields centreline={centreline} onChange={setCentreline} />}
            {selectedIds.includes(AUDIENCE_VIEWPOINT_SELECTION) && <AudienceViewpointFields
              viewpoint={audienceViewpoint} placeholders={placeholders} venue={previewVenue}
              onChange={setAudienceViewpoint} />}
            <div className="form-actions"><button type="button" className="quiet" onClick={() => remove()}>Auswahl löschen</button></div>
          </fieldset> : <p className="muted">Objekt im Grundriss wählen oder links Wand, Podest, Stuhl, Strom, Notausgang oder Lüftung hinzufügen.</p>}
        </div>
        <details className="inspector-section"><summary>Zwischenablage</summary><div className="inspector-section-body">
          <ClipboardPanel selection={selectedIds.map(id => ({ kind: 'wall', id }))} canPaste={!!clipboard} busy={busy} readOnly={readOnly}
            onCopy={copy} onCut={cut} onPaste={paste} />
        </div></details>
        <details className="inspector-section"><summary>Umriss</summary><div className="inspector-section-body">
          <fieldset disabled={readOnly || busy || busyGesture()}>
            {venueId && <>
              <label htmlFor="venue-display-name">Name der Spielstätte</label>
              <input id="venue-display-name" value={nameDraft} maxLength={120} disabled={readOnly || busy}
                onChange={event => setNameDraft(event.target.value)} />
              {!readOnly && <div className="form-actions">
                <button type="button" disabled={busy || !nameDraft.trim() || nameDraft.trim() === (venueName ?? '')}
                  onClick={() => void renameVenue()}>Namen speichern</button>
              </div>}
              <p className="muted">Der Name gilt für alle Produktionen, die diese Spielstätte verwenden.</p>
            </>}
            <Suspense fallback={<p>Materialbibliothek wird geladen …</p>}>
              <MaterialPicker id="venue-floor-finish" value={floorFinish} onChange={value => setFloorFinish(value || undefined)} />
            </Suspense>
            <p className="muted">Oberfläche des Zuschauerbodens in der Raumsicht.</p>
            {vertices.map((point, index) => <div className="numeric-fields" key={index}>
              <div><label htmlFor={`vertex-x-${index}`}>Eckpunkt {index + 1} X (mm)</label>
                <input id={`vertex-x-${index}`} type="number" step="any" value={point.x} onChange={event => setVertices(current => current.map((item, i) => i === index ? { ...item, x: Number(event.target.value) } : item))} /></div>
              <div><label htmlFor={`vertex-y-${index}`}>Eckpunkt {index + 1} Y (mm)</label>
                <input id={`vertex-y-${index}`} type="number" step="any" value={point.y} onChange={event => setVertices(current => current.map((item, i) => i === index ? { ...item, y: Number(event.target.value) } : item))} /></div>
            </div>)}
            <div className="form-actions">
              <button type="button" className="quiet" aria-pressed={click === 'vertex'} onClick={() => setClick('vertex')}>Eckpunkt auf Kante setzen</button>
              <button type="button" className="quiet" aria-pressed={click === 'edge-parallel'} onClick={() => { setHoverEdgeIndex(undefined); setClick('edge-parallel'); }}>Kante parallel verschieben</button>
              <button type="button" className="quiet" disabled={vertices.length <= 3} onClick={() => setVertices(current => current.slice(0, -1))}>Letzten Eckpunkt entfernen</button>
            </div>
          </fieldset>
        </div></details>
        <details className="inspector-section" open={!!fileId || underlayDialogOpen}><summary>Planunterlage & Maßstab</summary><div className="inspector-section-body">
          <fieldset disabled={readOnly || busy || busyGesture()}>
            {localCapabilities.uploads ? <div className={`underlay-dropzone${underlayDrag ? ' underlay-dropzone--active' : ''}`}
              data-testid="underlay-dropzone"
              onDragEnter={underlayDragOver} onDragOver={underlayDragOver} onDragLeave={underlayDragLeave}
              onDrop={event => { event.preventDefault(); setUnderlayDrag(false); void acceptUnderlayTransfer(event.dataTransfer); }}>
              <p className="muted">Screenshot (z.&nbsp;B. Spectacle → In Zwischenablage) hierher ziehen oder über „Aus Zwischenablage“. WebP/GIF werden als PNG übernommen.</p>
              <div className="form-actions">
                <button type="button" className="quiet" disabled={readOnly || busy} onClick={() => void pasteUnderlayFromSystemClipboard()}>
                  Aus Zwischenablage
                </button>
              </div>
              <label htmlFor="venue-file">Planunterlage hochladen</label>
              <input id="venue-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
                onChange={event => void chooseFile(event.currentTarget.files?.[0])} />
            </div> : <p className="muted" title="Im lokalen Demo-Modus nicht verfügbar.">Planunterlagen-Upload ist im lokalen Demo-Modus nicht verfügbar.</p>}
            <div className="form-actions">
              <button type="button" disabled={!fileId} onClick={() => setUnderlayDialogOpen(true)}>Planunterlage einrichten …</button>
            </div>
            {fileId && <p className="muted">
              {rotationDeg ? `Drehung ${Math.round(rotationDeg)}° · ` : ''}
              {parsed.success ? `Maßstab ${millimetresPerUnit(parsed.data).toFixed(3)} mm/Einheit` : 'Maßstab noch nicht gesetzt'}
            </p>}
            {fileId && <div className="numeric-fields">
              {([['pointA', 'Punkt A'], ['pointB', 'Punkt B']] as const).flatMap(([key, label]) => (
                [['x', `${label} X`], ['y', `${label} Y`]] as const).map(([axis, name]) => <div key={name}>
                  <label htmlFor={`cal-${key}-${axis}`}>{name}</label>
                  <input id={`cal-${key}-${axis}`} type="number" step="any" value={calibration[key][axis]}
                    onChange={event => setCalibration(current => ({ ...current, [key]: { ...current[key], [axis]: Number(event.target.value) } }))} />
                </div>))}
              <div><label htmlFor="cal-distance">Bekannte Strecke (mm)</label>
                <input id="cal-distance" type="number" min={1} step="any" value={calibration.distanceMm}
                  onChange={event => setCalibration(current => ({ ...current, distanceMm: Number(event.target.value) }))} /></div>
            </div>}
            {parsed.success && <p className="muted">Maßstab: {millimetresPerUnit(parsed.data)} mm je Vorlagen-Einheit</p>}
          </fieldset>
        </div></details>
        <details className="inspector-section"><summary>Anschlüsse & Kabelwege</summary><div className="inspector-section-body">
          <fieldset disabled={readOnly || busy || busyGesture()}>
            <InfrastructureFields venue={venue} pins={pins} corridors={corridors} click={click}
              onClick={setClick} onPinKind={setPinKind} onPins={setPins} onCorridors={setCorridors} />
          </fieldset>
        </div></details>
        <details className="inspector-section"><summary>Podeste & Treppen</summary><div className="inspector-section-body">
          <VenueLevels venue={venue} platforms={platforms} stairs={stairs} readOnly={readOnly} onPlatforms={setPlatforms} onStairs={setStairs} />
        </div></details>
        <details className="inspector-section"><summary>Überbauung</summary><div className="inspector-section-body">
          <VenueOverhead venue={venue} ceilingHeight={ceilingHeight} boxes={overheadBoxes} readOnly={readOnly}
            onCeilingHeight={setCeilingHeight} onBoxes={setOverheadBoxes} />
        </div></details>
        <details className="inspector-section"><summary>Kapazität &amp; Sitzplätze</summary><div className="inspector-section-body">
          <fieldset disabled={readOnly || busy || busyGesture()}>
            <label htmlFor="venue-max-seats">Maximale Sitzplätze</label>
            <input
              id="venue-max-seats"
              type="number"
              min={1}
              max={20000}
              step={1}
              placeholder="z. B. 120"
              value={maxSeats}
              onChange={event => {
                const raw = event.target.value.trim();
                if (!raw) { setMaxSeats(''); return; }
                const parsedSeats = Math.round(Number(raw));
                if (Number.isFinite(parsedSeats) && parsedSeats >= 1 && parsedSeats <= 20000) setMaxSeats(parsedSeats);
              }}
            />
            <p className="muted">Wird automatisch im Gastspiel-Finanzplaner für Auslastung und Break-even verwendet.</p>
          </fieldset>
        </div></details>
        <details className="inspector-section"><summary>Freihaltezonen</summary><div className="inspector-section-body">
          <KeepClearZones venue={venue} zones={zones} click={click} readOnly={readOnly} onClick={value => setClick(value)} onZones={setZones} />
        </div></details>
        <details className="inspector-section"><summary>Bühnenmittellinie</summary><div className="inspector-section-body">
          <fieldset disabled={readOnly || busy || busyGesture()}><CentrelineFields centreline={centreline} onChange={setCentreline} /></fieldset>
        </div></details>
        {!selectedIds.includes(AUDIENCE_VIEWPOINT_SELECTION) && <details className="inspector-section"><summary>Zuschauer-Blickpunkt</summary><div className="inspector-section-body">
          <fieldset disabled={readOnly || busy || busyGesture()}>
            <AudienceViewpointFields viewpoint={audienceViewpoint} placeholders={placeholders} venue={previewVenue}
              onChange={setAudienceViewpoint} />
          </fieldset>
        </div></details>}
      </aside>} />
    </div>}
    {sheetEditorOpen && <ReportSheetEditor
      templates={reportTemplates}
      layout={sceneLayout ?? liveLayout}
      venue={previewVenue}
      readOnly={readOnly}
      onChange={setReportTemplates}
      onClose={() => setSheetEditorOpen(false)}
    />}
    <VenueUnderlayDialog
      open={underlayDialogOpen} overlay={overlay} page={page} pageCount={meta?.pageCount ?? null}
      rotationDeg={rotationDeg} calibration={calibration} busy={busy}
      onClose={() => setUnderlayDialogOpen(false)}
      onRotation={setRotationDeg} onPage={setPage} onCalibration={setCalibration}
      onConfirm={() => { setUnderlayDialogOpen(false); setZoom(1); setPan({ x: 0, y: 0 }); }}
    />
    {error && <p className="error" role="alert">{error}</p>}
    {menu.anchor && <CommandContextMenu id={menu.id} label={t("Venue actions", "Spielstätten-Aktionen")} anchor={menu.anchor} onClose={menu.close}
      commands={[propertiesCommand, venueOperations.paste, ...(selectedIds.length
        ? [venueOperations.copy, venueOperations.cut, venueOperations.delete]
        : [venueOperations.rename, venueOperations.undo, venueOperations.redo])]} />}
    {!sheetEditorOpen && <div className="workspace-statusbar">
      {workbench && <button type="button" className="quiet" {...menu.trigger}>{t("Actions", "Aktionen")}</button>}
      <span><span className="status-dot" />{t(`Venue draft · Fixed walls: ${walls.length}`, `Spielstättenentwurf · ${walls.length} feste Wände`)}</span>
      {touch && (click !== 'select' || pastePlacing) && <TouchToolActions onCancel={resetVenueTool}
        onFinish={click === 'draw-zone' && drawingZone.length >= 3 ? finishZone : undefined} />}
      <span className="status-hint" role="status" title={touch ? undefined : snapStatus}>{snapStatus ?? (touch
        ? click === 'draw-zone' ? t(`Tap to add a corner · ${drawingZone.length}`, `Eckpunkt setzen · ${drawingZone.length}`)
          : click !== 'select' ? t('Tap the plan', 'Im Plan antippen')
          : selectedIds.length ? t('Selection options under Actions', 'Auswahl über „Aktionen“ bearbeiten')
          : t('Tap to select · Pinch to zoom', 'Antippen wählt aus · Zwei Finger zoomen')
        : `${t('Drag to move · Orange ↻ rotates · Delete removes', 'Ziehen zum Verschieben · Orange ↻ dreht · Entf löscht')} · ${snapNotice(t)}`)}</span>
      <button type="button" className="quiet" aria-expanded={helpOpen} onClick={() => setHelpOpen(open => !open)}><ToolIcon name="help" /> {t('Controls', 'Bedienung')}</button>
      <span>{t('Dimensions in mm', 'Maße in mm')}</span>
    </div>}
    {helpOpen && !sheetEditorOpen && <div className="workspace-help"><h3>{t('Venue controls', 'Spielstätte gestalten')}</h3>
      {touch ? <TouchPlanHelp /> : <>
        <p className="muted">{t('Choose a tool on the left and click to place an object. Draw keep-clear zones corner by corner and trusses from start to end. Click the fixture tool or hold it to choose a type, then click a truss. Drag zone corners to adjust them. Hold Alt to bypass snapping. Pan with two fingers or the middle mouse button. Pinch or use Ctrl+scroll to zoom.', 'Werkzeuge links setzen Objekte per Klick. Freihaltezonen und Traversen werden gezeichnet (Eckpunkte bzw. Start/Ende). Scheinwerfer: kurz klicken zum Setzen, lang drücken oder ▾ für Gerätetyp (Fresnel / Flood / Wash), dann auf die Traverse klicken. Zoneneckpunkte ziehen. Einrasten wie im Bühnenbild (Alt umgeht). Zwei-Finger-Scroll oder Mittelklick verschieben · Pinch / Strg+Scroll zoomen.')}</p>
        <p>{t('Delete removes the selection. The venue stores the truss and fixture layout. The scene stores light intensity and colour. Saving creates a new venue version.', 'Entf entfernt die Auswahl. Traversen tragen den Hängeplan der Spielstätte; Lichtlooks (Intensität, Farbe) gehören zum Bühnenbild. Speichern schreibt eine neue Spielstättenfassung.')}</p>
      </>}
      <p><a href="#/hilfe">{t('Open full help', 'Zur vollständigen Hilfe')}</a> {t('for tools, shortcuts and wall finishes.', 'für Werkzeuge, Tastatur und Wandoberflächen.')}</p>
    </div>}
  </section></EditorDockContext></SurfaceRegistryProvider>;
}

function CentrelineFields({ centreline, onChange }: {
  centreline: StageCentreline; onChange: (value: StageCentreline) => void;
}) {
  return <div className="venue-centreline">
    <h4>Bühnenmittellinie</h4>
    <p className="muted">Ein Punkt auf der Linie und die Richtung in Grad. 90° verläuft vom Publikum weg. Beispielwerte, keine gemessene Spielstätte. Spiegeln ist nicht vorgesehen.</p>
    <div className="numeric-fields">
      <div><label htmlFor="centreline-x">Mittellinie X (mm)</label>
        <input id="centreline-x" type="number" step="any" value={centreline.x}
          onChange={event => onChange({ ...centreline, x: Number(event.target.value) })} /></div>
      <div><label htmlFor="centreline-y">Mittellinie Y (mm)</label>
        <input id="centreline-y" type="number" step="any" value={centreline.y}
          onChange={event => onChange({ ...centreline, y: Number(event.target.value) })} /></div>
      <div><label htmlFor="centreline-rotation">Mittellinie Drehung (°)</label>
        <input id="centreline-rotation" type="number" step="any" min={-360} max={360} value={centreline.rotation}
          onChange={event => onChange({ ...centreline, rotation: Number(event.target.value) })} /></div>
    </div>
  </div>;
}

function AudienceViewpointFields({ viewpoint, placeholders, venue, onChange }: {
  viewpoint: AudienceViewpoint;
  placeholders: Placeholder[];
  venue: Pick<VenueGeometry, 'width' | 'depth'>;
  onChange: (value: AudienceViewpoint) => void;
}) {
  return <div className="venue-audience-viewpoint" data-testid="audience-viewpoint-fields">
    <h4>Zuschauer-Blickpunkt (Publikumssicht)</h4>
    <p className="muted">Kamera und Zielpunkt für die Raumsicht „Publikumssicht“. Im Grundriss Kamerasymbol und Ziel ziehen.</p>
    <div className="numeric-fields">
      <div><label htmlFor="audience-x">Blickpunkt X (mm)</label>
        <input id="audience-x" type="number" step="any" value={viewpoint.x}
          onChange={event => onChange({ ...viewpoint, x: Number(event.target.value) })} /></div>
      <div><label htmlFor="audience-y">Blickpunkt Y (mm)</label>
        <input id="audience-y" type="number" step="any" value={viewpoint.y}
          onChange={event => onChange({ ...viewpoint, y: Number(event.target.value) })} /></div>
      <div><label htmlFor="audience-height">Augenhöhe (mm)</label>
        <input id="audience-height" type="number" step="any" min={300} max={10000} value={viewpoint.heightMm}
          onChange={event => onChange({ ...viewpoint, heightMm: Number(event.target.value) })} /></div>
      <div><label htmlFor="audience-target-x">Ziel X (mm)</label>
        <input id="audience-target-x" type="number" step="any" value={viewpoint.targetX}
          onChange={event => onChange({ ...viewpoint, targetX: Number(event.target.value) })} /></div>
      <div><label htmlFor="audience-target-y">Ziel Y (mm)</label>
        <input id="audience-target-y" type="number" step="any" value={viewpoint.targetY}
          onChange={event => onChange({ ...viewpoint, targetY: Number(event.target.value) })} /></div>
      <div><label htmlFor="audience-target-height">Zielhöhe (mm)</label>
        <input id="audience-target-height" type="number" step="any" min={0} max={10000} value={viewpoint.targetHeightMm}
          onChange={event => onChange({ ...viewpoint, targetHeightMm: Number(event.target.value) })} /></div>
      <div><label htmlFor="audience-label">Bezeichnung</label>
        <input id="audience-label" maxLength={80} value={viewpoint.label ?? ''}
          onChange={event => onChange({ ...viewpoint, label: event.target.value || undefined })} /></div>
    </div>
    <div className="form-actions">
      <button type="button" className="quiet" onClick={() => onChange(defaultAudienceViewpoint({
        width: venue.width, depth: venue.depth, placeholders,
      }))}>Vor Stühlen platzieren</button>
    </div>
  </div>;
}

export function InfrastructureMarks({ pins, corridors, selectedIds = [], display = defaultPlanDisplay, onPointerDown, onVertexPointerDown }: {
  pins: ConnectionPoint[]; corridors: CableRoutingCorridor[]; selectedIds?: readonly string[];
  display?: PlanDisplayOptions;
  onPointerDown?: (event: PointerEvent, id: string) => void;
  onVertexPointerDown?: (event: PointerEvent<SVGCircleElement>, corridorId: string, index: number) => void;
}) {
  return <g>
    {corridors.map(corridor => <g key={corridor.id} data-plan-item={corridor.id} data-print-layer="infrastructure" data-print-name={corridor.label} data-testid={`cable-corridor-${corridor.id}`} className={onPointerDown ? 'draggable-wall' : undefined}
      onPointerDown={onPointerDown ? event => onPointerDown(event, corridor.id) : undefined}>
      <path d={corridor.path.map((point, index) => `${index ? 'L' : 'M'}${point.x} ${-point.y}`).join(' ')}
        fill="none" stroke={selectedIds.includes(corridor.id) ? '#b67c35' : '#5a6e8a'} strokeWidth="3" strokeDasharray="80 50" vectorEffect="non-scaling-stroke" />
      {corridor.path.map((point, index) => <circle key={index} data-testid={`cable-corridor-vertex-${corridor.id}-${index}`}
        cx={point.x} cy={-point.y} r="55" fill="#5a6e8a"
        pointerEvents={onVertexPointerDown ? undefined : 'none'}
        onPointerDown={onVertexPointerDown ? event => onVertexPointerDown(event, corridor.id, index) : undefined} />)}
      {display.showObjectNames && <text x={corridor.path[0]?.x} y={-(corridor.path[0]?.y ?? 0) - 80} fontSize="140" pointerEvents="none">{corridor.label}</text>}
    </g>)}
    {pins.map(pin => <g key={pin.id} data-plan-item={pin.id} data-print-layer="infrastructure" data-print-name={pin.label} data-testid={`connection-point-${pin.id}`} data-kind={pin.kind} className={onPointerDown ? 'draggable-wall' : undefined}
      onPointerDown={onPointerDown ? event => onPointerDown(event, pin.id) : undefined}>
      <circle cx={pin.x} cy={-pin.y} r="90" fill="transparent" />
      <circle cx={pin.x} cy={-pin.y} r="55" fill={selectedIds.includes(pin.id) ? '#b67c35' : '#d9c6a1'} stroke="#986122" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      {display.showObjectNames && <text x={pin.x} y={-pin.y - 80} textAnchor="middle" fontSize="140" pointerEvents="none">{pin.label}</text>}
    </g>)}
  </g>;
}

function InfrastructureFields({ venue, pins, corridors, click, onClick, onPinKind, onPins, onCorridors }: {
  venue: VenueGeometry; pins: ConnectionPoint[]; corridors: CableRoutingCorridor[];
  click: ClickMode;
  onClick: (value: ClickMode) => void;
  onPinKind: (kind: ConnectionKind) => void;
  onPins: (value: ConnectionPoint[] | ((current: ConnectionPoint[]) => ConnectionPoint[])) => void;
  onCorridors: (value: CableRoutingCorridor[] | ((current: CableRoutingCorridor[]) => CableRoutingCorridor[])) => void;
}) {
  const centre = { x: Math.round(venue.width / 2), y: Math.round(venue.depth / 2) };
  return <div className="infrastructure">
    <h4>Anschlüsse und Kabelwege</h4>
    <p className="muted">Bekannte Strom- und Audioanschlüsse und mögliche Kabelwege. Keine Lastberechnung und keine Kabelstückliste.</p>
    <div className="form-actions">
      <button type="button" className="quiet" disabled={pins.length >= 250} onClick={() => {
        onPinKind('power'); onClick('select');
        onPins(current => [...current, newConnectionPoint(crypto.randomUUID(), 'power', centre.x, centre.y)]);
      }}>Stromanschluss hinzufügen</button>
      <button type="button" className="quiet" disabled={pins.length >= 250} onClick={() => {
        onPinKind('audio'); onClick('select');
        onPins(current => [...current, newConnectionPoint(crypto.randomUUID(), 'audio', centre.x, centre.y)]);
      }}>Audioanschluss hinzufügen</button>
      <button type="button" className="quiet" disabled={corridors.length >= 250} onClick={() => {
        onClick('select');
        onCorridors(current => [...current, newCableRoutingCorridor(crypto.randomUUID(), [
          { x: 0, y: centre.y }, { x: venue.width, y: centre.y },
        ])]);
      }}>Kabelkorridor hinzufügen</button>
      <button type="button" className={click === 'pin' ? '' : 'quiet'} onClick={() => onClick('pin')}>Anschluss in der Zeichnung setzen</button>
      <button type="button" className={click === 'corridor' ? '' : 'quiet'} onClick={() => onClick('corridor')}>Korridorpunkt in der Zeichnung setzen</button>
    </div>
    {pins.map((pin, index) => <div className="opening-fields" key={pin.id}>
      <p>{index + 1}. Anschluss</p>
      <div><label htmlFor={`pin-kind-${pin.id}`}>Anschluss {index + 1} Art</label>
        <select id={`pin-kind-${pin.id}`} value={pin.kind} onChange={event => {
          const kind = event.target.value as ConnectionKind;
          onPinKind(kind);
          onPins(current => current.map(item => item.id === pin.id ? { ...item, kind, label: item.label === 'Strom' || item.label === 'Audio' ? (kind === 'power' ? 'Strom' : 'Audio') : item.label } : item));
        }}>
          <option value="power">Strom</option>
          <option value="audio">Audio</option>
        </select></div>
      <div><label htmlFor={`pin-label-${pin.id}`}>Anschluss {index + 1} Bezeichnung</label>
        <input id={`pin-label-${pin.id}`} maxLength={120} value={pin.label} onChange={event => onPins(current => current.map(item => item.id === pin.id ? { ...item, label: event.target.value } : item))} /></div>
      <div><label htmlFor={`pin-x-${pin.id}`}>Anschluss {index + 1} X (mm)</label>
        <input id={`pin-x-${pin.id}`} type="number" step="any" value={pin.x} onChange={event => onPins(current => current.map(item => item.id === pin.id ? { ...item, x: Number(event.target.value) } : item))} /></div>
      <div><label htmlFor={`pin-y-${pin.id}`}>Anschluss {index + 1} Y (mm)</label>
        <input id={`pin-y-${pin.id}`} type="number" step="any" value={pin.y} onChange={event => onPins(current => current.map(item => item.id === pin.id ? { ...item, y: Number(event.target.value) } : item))} /></div>
      <div><label htmlFor={`pin-notes-${pin.id}`}>Anschluss {index + 1} Notiz</label>
        <input id={`pin-notes-${pin.id}`} maxLength={500} value={pin.notes ?? ''} onChange={event => onPins(current => current.map(item => item.id === pin.id ? { ...item, notes: event.target.value } : item))} /></div>
      <button type="button" className="quiet" onClick={() => onPins(current => current.filter(item => item.id !== pin.id))}>Anschluss entfernen</button>
    </div>)}
    {corridors.map((corridor, index) => <div className="opening-fields" key={corridor.id}>
      <p>{index + 1}. Kabelkorridor</p>
      <div><label htmlFor={`corridor-label-${corridor.id}`}>Kabelkorridor {index + 1} Bezeichnung</label>
        <input id={`corridor-label-${corridor.id}`} maxLength={120} value={corridor.label} onChange={event => onCorridors(current => current.map(item => item.id === corridor.id ? { ...item, label: event.target.value } : item))} /></div>
      <div><label htmlFor={`corridor-notes-${corridor.id}`}>Kabelkorridor {index + 1} Notiz</label>
        <input id={`corridor-notes-${corridor.id}`} maxLength={500} value={corridor.notes ?? ''} onChange={event => onCorridors(current => current.map(item => item.id === corridor.id ? { ...item, notes: event.target.value } : item))} /></div>
      {corridor.path.map((point, pointIndex) => [
        <div key={`x-${pointIndex}`}><label htmlFor={`corridor-${corridor.id}-p${pointIndex}-x`}>Kabelkorridor {index + 1} Punkt {pointIndex + 1} X (mm)</label>
          <input id={`corridor-${corridor.id}-p${pointIndex}-x`} type="number" step="any" value={point.x}
            onChange={event => onCorridors(current => current.map(item => item.id === corridor.id ? { ...item, path: item.path.map((entry, i) => i === pointIndex ? { ...entry, x: Number(event.target.value) } : entry) } : item))} /></div>,
        <div key={`y-${pointIndex}`}><label htmlFor={`corridor-${corridor.id}-p${pointIndex}-y`}>Kabelkorridor {index + 1} Punkt {pointIndex + 1} Y (mm)</label>
          <input id={`corridor-${corridor.id}-p${pointIndex}-y`} type="number" step="any" value={point.y}
            onChange={event => onCorridors(current => current.map(item => item.id === corridor.id ? { ...item, path: item.path.map((entry, i) => i === pointIndex ? { ...entry, y: Number(event.target.value) } : entry) } : item))} /></div>,
      ])}
      <button type="button" className="quiet" onClick={() => onCorridors(current => current.map(item => item.id === corridor.id ? { ...item, path: [...item.path, { x: centre.x, y: centre.y }] } : item))}>Punkt hinzufügen</button>
      <button type="button" className="quiet" disabled={corridor.path.length <= 2} onClick={() => onCorridors(current => current.map(item => item.id === corridor.id ? { ...item, path: item.path.slice(0, -1) } : item))}>Letzten Punkt entfernen</button>
      <button type="button" className="quiet" onClick={() => onCorridors(current => current.filter(item => item.id !== corridor.id))}>Kabelkorridor entfernen</button>
    </div>)}
  </div>;
}

async function pdfPageImage(bytes: ArrayBuffer, pageNumber: number) {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
  try {
    const pdfPage = await pdf.getPage(pageNumber);
    const viewport = pdfPage.getViewport({ scale: 1 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const canvasContext = canvas.getContext('2d');
    if (!canvasContext) throw new Error('canvas');
    await pdfPage.render({ canvas, canvasContext, viewport }).promise;
    return { href: canvas.toDataURL('image/png'), pixelWidth: canvas.width, pixelHeight: canvas.height };
  } finally { await pdf.cleanup(); }
}
