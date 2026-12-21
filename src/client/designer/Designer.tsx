import { useTouchControls } from '../editor/useNarrowEditor.js';
import { HistoryButtons } from '../editor/HistoryButtons.js';
import type { ModelMessage } from './modelling/tools.js';
import { useLocale } from '../i18n.js';
import { RequisitenPanel, useWorkspaceAssets } from '../editor/RequisitenPanel.js';
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { flushSync } from 'react-dom';
import type { Me } from '../../shared/contracts.js';
import { can } from '../../shared/permissions.js';
import type { ImportReport, PartDetail, PartSummary } from '../../shared/parts/catalog.js';
import { starterPartNames } from '../../shared/parts/starter/names.js';
import { canonicalJson } from '../../shared/parts/catalogPlans.js';
import {
  BODY_MATERIAL_KINDS, createPartContext, inlineGroup, partRefKey, type PartChild, type PartDefinition, type PartMaterial, type PartRef,
} from '../../shared/parts/definition.js';
import { bindFieldToParameter, bindMeasureToParameter } from '../../shared/parts/directEdit.js';
import { calculateFormula } from '../../shared/parts/formula.js';
import { explodeChild, makeChildFromBodies, makeGroup } from '../../shared/parts/grouping.js';
import { elementScope, type Handle } from '../../shared/parts/handles.js';
import { hasErrors, type PartIssue } from '../../shared/parts/issues.js';
import { add, rotate, quatMultiply, type RigidTransform } from '../../shared/parts/math.js';
import { resolvePartConfiguration, type ResolvedPart, type ResolvedSolid } from '../../shared/parts/resolve.js';
import { definitionDependencies } from '../../shared/parts/sites.js';
import { validateDefinition } from '../../shared/parts/validate.js';
import type { StageBounds } from '../stage/cameraFraming.js';
import { ApiError } from '../api.js';
import { askConfirm } from '../ConfirmDialog.js';
import { catalogIssues, createPart, duplicatePart, getPart, listMaterials, listParts, resolveParts, savePart, setPartFavourite } from '../partsApi.js';
import { EditorMenu } from '../editor/EditorMenu.js';
import { PaintPalette } from '../editor/PaintPalette.js';
import { SurfaceRegistryProvider } from '../editor/SurfaceRegistryContext.js';
import { ToolIcon } from '../editor/ToolIcon.js';
import { MATERIAL_LIBRARY, toLibraryRef } from '../stage/materialLibrary.js';
import type { SurfaceFinish } from '../../shared/surfaces.js';
import { applyPartPaint, type PartPaintTarget } from '../../shared/parts/modelGeometry/index.js';
import { workbenchEditShortcut } from '../editor/interactionKeys.js';
import { documentSlot, useDocumentMemory } from '../workbench/documentMemory.js';
import { useStageCameraMemory } from '../workbench/stageCameraMemory.js';
import { useDocumentTab } from '../workbench/DocumentTabs.js';
import { CommandButton, CommandPalette } from '../workbench/CommandPalette.js';
import { dispatchCommand, historyCommands, type WorkbenchCommand } from '../workbench/commands.js';
import { CommandContextMenu, useCommandContextMenu } from '../workbench/CommandContextMenu.js';
import { isDocumentNavigation, modalOwnsKeyboard } from '../keyboard.js';
import { EditorMenuBar } from '../editor/EditorMenuBar.js';
import { SpatialFocusRestore, SpatialViewOptions, useSpatialPresentation } from '../workbench/SpatialPresentation.js';
import { workspaceHash, writeWorkspaceLocation, type WorkspaceLocation } from '../workspaceRoutes.js';
import { BodyList } from './BodyList.js';
import { LibrarySidebar } from './LibrarySidebar.js';
import { PartEditor, type InspectorTab } from './PartEditor.js';
import { previewBounds } from './PartPreview3D.js';
import { deleteSelection, firstMaterialKey, newChild, newPartDefinition, type DesignerSelection } from './draft.js';
import { childFrame } from './modelling/childFrame.js';
import { emptyHistory, record, redo, undo, type History } from './modelling/history.js';
import { ModelCanvas, type ModelEdit, type ToolController, type ValueReadout } from './modelling/ModelCanvas.js';
import { ToolRail } from './modelling/ToolRail.js';
import { ToolPieMenu } from './modelling/ToolPieMenu.js';
import { DRAWING_TOOLS, isTypingTarget, toolForKey, VIEW_TOOLS, type ModelToolId } from './modelling/tools.js';
import { ValueBox, type ValueBoxHandle } from './modelling/ValueBox.js';
import './designer.css';

type PartFrame = { bounds: StageBounds; revision: number; fitted: boolean };
const partSession = documentSlot<{
  definition: PartDefinition; history: History<PartDefinition>; selection?: DesignerSelection; multi: string[];
  frame: PartFrame; variant?: string; inspector: InspectorTab; hierarchyOpen: boolean; inspectorOpen: boolean;
}>();

type Phase = { kind: 'idle' } | { kind: 'loading' } | { kind: 'missing'; partId: string } | { kind: 'failed'; message: string };
type SaveState =
  | { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved'; revision: number }
  | { kind: 'invalid' } | { kind: 'conflict'; message: string } | { kind: 'failed'; message: string };

/** A child part opened inside its parent. Leaving saves a new revision of the child. */
type InPlace = {
  parent?: InPlace;
  parentDefinition: PartDefinition;
  key: string;
  /** Absent while a Gruppe is edited: it is stored on the parent, not in the library. */
  detail?: PartDetail;
  original: PartDefinition;
  draft: PartDefinition;
  frame: RigidTransform;
  variant: string | undefined;
  values: Record<string, number>;
  parentHistory: History<PartDefinition>;
  parentSelection: DesignerSelection | undefined;
};

/** Only the live check runs while typing; saving checks every combination. */
const LIVE_CHECK = { maxCombinationsPerVariant: 8, maxCombinations: 48 } as const;
const MAX_CHILD_DEPTH = 8;
/** Working volume when no solids are on screen — wide enough for the 1 m ground handles. */
const EMPTY_FRAME: StageBounds = { min: [-2, 0, -2], max: [2, 1.5, 2] };

const childRefs = (definition: PartDefinition): PartRef[] => (definition.children ?? []).flatMap(child => {
  const nested = inlineGroup(child);
  return child.part ? [child.part, ...(nested ? childRefs(nested) : [])] : nested ? childRefs(nested) : [];
});
const message = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback;

/** Loads the definitions every child reference of `definition` needs, level by level. */
async function loadChildClosure(workspaceId: string, roots: readonly PartDefinition[], known: ReadonlyMap<string, PartDefinition>): Promise<Map<string, PartDefinition>> {
  const loaded = new Map(known);
  let frontier = roots.flatMap(childRefs);
  for (let depth = 0; depth < MAX_CHILD_DEPTH; depth++) {
    const wanted = [...new Map(frontier.filter(ref => !loaded.has(partRefKey(ref))).map(ref => [partRefKey(ref), ref])).values()];
    if (!wanted.length) break;
    const { definitions } = await resolveParts(workspaceId, wanted);
    for (const definition of definitions) loaded.set(partRefKey(definition), definition);
    frontier = definitions.flatMap(childRefs);
  }
  return loaded;
}

type Live = { issues: PartIssue[]; resolved: ResolvedPart | undefined };

function liveCheck(definition: PartDefinition, context: ReturnType<typeof createPartContext>, variant: string | undefined, values: Readonly<Record<string, number>>): Live {
  const check = validateDefinition(definition, context, LIVE_CHECK);
  if (!check.definition) return { issues: check.issues, resolved: undefined };
  const parsed = check.definition;
  const useVariant = parsed.variants?.some(item => item.key === variant) ? variant : parsed.variants?.[0]?.key;
  const free = Object.fromEntries(Object.entries(values).filter(([key]) =>
    parsed.parameters.some(parameter => parameter.key === key && (!parsed.variants?.length || parameter.scope !== 'variant'))));
  try {
    const resolved = resolvePartConfiguration(parsed, { variant: useVariant, values: free }, context);
    const known = new Set(check.issues.map(item => item.message));
    const adjusted = resolved.issues.filter(item => item.code === 'value-adjusted' && !known.has(item.message));
    return { issues: [...check.issues, ...adjusted], resolved };
  } catch (cause) {
    return { issues: [...check.issues, { severity: 'error', code: 'formula', message: message(cause, 'Die Vorschau konnte nicht berechnet werden.') }], resolved: undefined };
  }
}

const DESIGNER_LEFT_MIN = 180;
const DESIGNER_LEFT_MAX = 480;
const DESIGNER_LEFT_DEFAULT = 200;
const DESIGNER_RIGHT_MIN = 260;
const DESIGNER_RIGHT_MAX = 600;
const DESIGNER_RIGHT_DEFAULT = 280;

function readStoredPanelWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed)) return Math.min(max, Math.max(min, Math.round(parsed)));
  } catch { /* ignore storage restrictions */ }
  return fallback;
}

function writeStoredPanelWidth(key: string, value: number): void {
  try { window.localStorage.setItem(key, String(Math.round(value))); } catch { /* ignore */ }
}

/** Parameters whose default or variant values differ, so that preview overrides of them stop hiding the edit. */
function changedParameters(before: PartDefinition, after: PartDefinition): string[] {
  const changed: string[] = [];
  for (const parameter of after.parameters) {
    const old = before.parameters.find(item => item.key === parameter.key);
    const variantsDiffer = (before.variants ?? []).some(variant => {
      const next = after.variants?.find(item => item.key === variant.key);
      return next?.values[parameter.key] !== variant.values[parameter.key];
    });
    if (!old || old.default !== parameter.default || variantsDiffer) changed.push(parameter.key);
  }
  return changed;
}

function frameOf(resolved: ResolvedPart | undefined): StageBounds {
  if (!resolved) return EMPTY_FRAME;
  if (resolved.solids.length || resolved.placementMesh) return previewBounds(resolved);
  return EMPTY_FRAME;
}

/** Bühnentechnik-Designer: parametric parts of the workspace library, modelled directly with live preview. */
export function Designer({ me, onDirty, partId, fromStock = false, workbench = false }: {
  me: Me; onDirty: (dirty: boolean) => void; partId: string | undefined; fromStock?: boolean; workbench?: boolean;
}) {
  const workspaceId = me.workspace.id;
  const memory = useDocumentMemory(workbench && !!partId);
  const readOnly = !can(me.workspace.role, 'parts');
  const [parts, setParts] = useState<PartSummary[]>([]);
  const [materials, setMaterials] = useState<PartMaterial[]>([]);
  const [libraryError, setLibraryError] = useState('');
  const { language, t } = useLocale();
  const touch = useTouchControls();
  const namedParts = useMemo(() => parts.map(part => ({ ...part, ...starterPartNames(part, language) })), [parts, language]);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [saved, setSaved] = useState<PartDetail>();
  const [draft, setDraft] = useState<PartDefinition>();
  const [isNew, setIsNew] = useState(false);
  const [childDefinitions, setChildDefinitions] = useState<ReadonlyMap<string, PartDefinition>>(new Map());
  const [selection, setSelection] = useState<DesignerSelection>();
  const [multi, setMulti] = useState<string[]>([]);
  const [previewVariant, setPreviewVariant] = useState<string>();
  const [previewValues, setPreviewValues] = useState<Record<string, number>>({});
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'idle' });
  const [saveIssues, setSaveIssues] = useState<PartIssue[]>();
  const [busy, setBusy] = useState('');
  const [tool, setTool] = useState<ModelToolId>('select');
  const [paintBrush, setPaintBrush] = useState<SurfaceFinish | undefined>(() => {
    const first = MATERIAL_LIBRARY[0];
    return first ? { kind: 'library', ref: toLibraryRef(first.id) } : { kind: 'paint', ral: '9010' };
  });
  const [tab, setTab] = useState<InspectorTab>('options');
  const [history, setHistory] = useState<History<PartDefinition>>(emptyHistory);
  const [readout, setReadout] = useState<ValueReadout>();
  const [modelStatus, setModelStatus] = useState<ModelMessage>();
  const [promote, setPromote] = useState<Handle>();
  const [frame, setFrame] = useState<PartFrame>({ bounds: EMPTY_FRAME, revision: 0, fitted: false });
  const workspaceAssets = useWorkspaceAssets(workspaceId);
  const [inPlace, setInPlace] = useState<InPlace>();
  const cameraMemory = useStageCameraMemory(workbench && partId && partId === saved?.id && !inPlace ? partId : undefined, 'model');
  const presentation = useSpatialPresentation(workbench, 'part');
  const [hierarchyOpen, setHierarchyOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [leftWidth, setLeftWidth] = useState(() => readStoredPanelWidth('stageharbour.designer.leftWidth', DESIGNER_LEFT_DEFAULT, DESIGNER_LEFT_MIN, DESIGNER_LEFT_MAX));
  const [rightWidth, setRightWidth] = useState(() => readStoredPanelWidth('stageharbour.designer.rightWidth', DESIGNER_RIGHT_DEFAULT, DESIGNER_RIGHT_MIN, DESIGNER_RIGHT_MAX));
  const leftPanelRef = useRef<HTMLDivElement>(null);
  const rightPanelRef = useRef<HTMLDivElement>(null);
  const editorRoot = useRef<HTMLElement>(null);
  const renameFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(renameFrame.current), []);
  const loadToken = useRef(0);
  const pendingNew = useRef<PartDefinition | undefined>(undefined);
  const lastResolved = useRef<ResolvedPart | undefined>(undefined);
  const lastChildResolved = useRef<ResolvedPart | undefined>(undefined);
  const gestureStart = useRef<PartDefinition | undefined>(undefined);
  const controller = useRef<ToolController | null>(null);
  const valueBox = useRef<ValueBoxHandle>(null);
  const modelMainRef = useRef<HTMLDivElement>(null);

  const refreshLibrary = useCallback(async () => {
    try {
      const [summaries, stock] = await Promise.all([listParts(workspaceId, { includeArchived: true }), listMaterials(workspaceId)]);
      setParts(summaries); setMaterials(stock); setLibraryError('');
    } catch (error) { setLibraryError(message(error, 'Die Bauteilbibliothek konnte nicht geladen werden.')); }
  }, [workspaceId]);
  useEffect(() => { void refreshLibrary(); }, [refreshLibrary]);

  const startEditing = useCallback((definition: PartDefinition, detail: PartDetail | undefined, children: ReadonlyMap<string, PartDefinition>, restore = false) => {
    const retained = restore ? partSession.read(memory) : undefined;
    const previous = retained && retained.definition.revision === definition.revision
      && canonicalJson(retained.definition) === canonicalJson(definition) ? retained : undefined;
    lastResolved.current = undefined;
    gestureStart.current = undefined;
    setSaved(detail); setDraft(definition); setIsNew(!detail); setChildDefinitions(children);
    setSelection(previous ? previous.selection : definition.bodies[0] ? { kind: 'body', key: definition.bodies[0].key } : undefined);
    setMulti(previous?.multi ?? []); setInPlace(undefined); setPromote(undefined);
    setPreviewVariant(previous ? previous.variant : definition.variants?.[0]?.key); setPreviewValues({});
    setSaveState({ kind: 'idle' }); setSaveIssues(undefined);
    setHistory(previous?.history ?? emptyHistory()); setModelStatus(undefined);
    setFrame(current => previous?.frame ?? { ...current, fitted: false });
    if (previous) {
      setTab(previous.inspector);
      setHierarchyOpen(previous.hierarchyOpen);
      setInspectorOpen(previous.inspectorOpen);
    }
  }, [memory]);

  const load = useCallback(async (id: string, restore = false) => {
    const token = ++loadToken.current;
    setPhase({ kind: 'loading' });
    try {
      const detail = await getPart(workspaceId, id);
      const children = await loadChildClosure(workspaceId, [detail.definition], new Map());
      if (token !== loadToken.current) return;
      startEditing(detail.definition, detail, children, restore);
      setPhase({ kind: 'idle' });
    } catch (error) {
      if (token !== loadToken.current) return;
      setSaved(undefined); setDraft(undefined); setIsNew(false);
      if (error instanceof ApiError && (error.status === 404 || error.status === 400)) setPhase({ kind: 'missing', partId: id });
      else setPhase({ kind: 'failed', message: message(error, 'Das Bauteil konnte nicht geladen werden.') });
    }
  }, [workspaceId, startEditing]);

  useEffect(() => {
    if (!partId) {
      loadToken.current++;
      setPhase({ kind: 'idle' });
      const fresh = pendingNew.current;
      pendingNew.current = undefined;
      if (fresh) startEditing(fresh, undefined, new Map());
      else if (!isNew) { setDraft(undefined); setSaved(undefined); }
      return;
    }
    if (saved?.id === partId && draft?.id === partId) return;
    void load(partId, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partId]);

  const childDirty = !!inPlace && canonicalJson(inPlace.draft) !== canonicalJson(inPlace.original);
  let ancestorDirty = false;
  for (let current = inPlace?.parent; current; current = current.parent) ancestorDirty ||= canonicalJson(current.draft) !== canonicalJson(current.original);
  const dirty = !!draft && (isNew || !saved || childDirty || ancestorDirty || canonicalJson(draft) !== canonicalJson(saved.definition));
  useLayoutEffect(() => {
    if (!memory || !partId || saved?.id !== partId || phase.kind !== 'idle' || !draft || dirty || inPlace) return;
    partSession.write(memory, { definition: saved.definition, history, selection, multi, frame, variant: previewVariant,
      inspector: tab, hierarchyOpen, inspectorOpen });
  }, [memory, partId, saved, phase.kind, draft, dirty, inPlace, history, selection, multi, frame, previewVariant, tab, hierarchyOpen, inspectorOpen]);
  useEffect(() => { onDirty(dirty && !readOnly); }, [dirty, readOnly, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  useEffect(() => {
    if (!dirty || readOnly) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, readOnly]);

  const context = useMemo(() => createPartContext({ assets: workspaceAssets.assets, materials, parts: [...childDefinitions.values()] }), [materials, childDefinitions, workspaceAssets.assets]);
  const deferredDraft = useDeferredValue(draft);
  const deferredVariant = useDeferredValue(previewVariant);
  const deferredValues = useDeferredValue(previewValues);
  const deferredChild = useDeferredValue(inPlace?.draft);
  const inPlaceContext = useMemo(() => deferredChild
    ? createPartContext({ assets: workspaceAssets.assets, materials, parts: [...childDefinitions.values(), deferredChild] })
    : undefined, [materials, childDefinitions, deferredChild, workspaceAssets.assets]);
  const live = useMemo(() => deferredDraft && materials.length
    ? liveCheck(deferredDraft, inPlaceContext ?? context, deferredVariant, deferredValues) : undefined,
  [deferredDraft, context, inPlaceContext, deferredVariant, deferredValues, materials.length]);
  if (live?.resolved) lastResolved.current = live.resolved;
  const resolved = live?.resolved ?? lastResolved.current;
  const childLive = useMemo(() => inPlace && deferredChild && materials.length
    ? liveCheck(deferredChild, context, inPlace.variant, inPlace.values) : undefined,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [deferredChild, context, inPlace?.variant, inPlace?.values, materials.length]);
  if (childLive?.resolved) lastChildResolved.current = childLive.resolved;

  /** The definition the canvas and the tabs edit: the open part, or the child opened in place. */
  const model = inPlace?.draft ?? draft;
  const modelResolved = inPlace ? childLive?.resolved ?? lastChildResolved.current : resolved;
  const modelLive = inPlace ? childLive : live;
  const issues = inPlace ? childLive?.issues ?? [] : saveIssues ?? live?.issues ?? [];
  const stale = deferredDraft !== draft || (!!inPlace && deferredChild !== inPlace.draft);
  // Canvas must not lag behind a just-committed draft: deferred resolve would flash the
  // pre-gesture mesh when a mesh-only preview is cleared (Drücken/Ziehen finish click).
  const canvasResolved = useMemo(() => {
    if (!stale || !model || !materials.length) return modelResolved;
    const check = inPlace
      ? liveCheck(model, context, inPlace.variant, inPlace.values)
      : liveCheck(model, inPlaceContext ?? context, previewVariant, previewValues);
    return check.resolved ?? modelResolved;
  }, [stale, model, materials.length, modelResolved, inPlace, context, inPlaceContext, previewVariant, previewValues]);
  const blocking = hasErrors(live?.issues ?? []);
  const effectiveTool: ModelToolId = readOnly && !VIEW_TOOLS.includes(tool) ? 'select' : tool;

  useEffect(() => {
    if (frame.fitted || !resolved || inPlace) return;
    setFrame(current => ({ bounds: frameOf(resolved), revision: current.revision + 1, fitted: true }));
  }, [resolved, frame.fitted, inPlace]);
  function fit() {
    setFrame(current => ({ bounds: frameOf(resolved), revision: current.revision + 1, fitted: true }));
  }

  /** Shows `next` without an undo step: gesture previews and history moves. */
  function applyModel(next: PartDefinition) {
    if (inPlace) setInPlace(current => current && { ...current, draft: next });
    else setDraft(next);
    setSaveIssues(undefined);
    if (saveState.kind === 'saved' || saveState.kind === 'invalid') setSaveState({ kind: 'idle' });
  }

  /** One undo step: `before` (default: the model now) becomes undoable, `next` is shown. */
  function commitModel(next: PartDefinition, options: { before?: PartDefinition; tag?: string; select?: DesignerSelection | null } = {}) {
    if (readOnly || !model) return;
    const before = options.before ?? model;
    if (next === before) return;
    setHistory(current => record(current, before, options.tag));
    applyModel(next);
    const stalePreview = changedParameters(before, next);
    if (stalePreview.length) setPreviewValues(current => {
      const kept = { ...current };
      for (const key of stalePreview) delete kept[key];
      return kept;
    });
    if (options.select === null) { setSelection(undefined); setMulti([]); }
    else if (options.select) { setSelection(options.select); setMulti([]); }
  }

  function change(next: PartDefinition, select?: DesignerSelection) {
    commitModel(next, { tag: 'panel', select });
  }

  function stepHistory(direction: 'undo' | 'redo') {
    if (readOnly || !model) return;
    const step = (direction === 'undo' ? undo : redo)(history, model);
    if (!step) return;
    gestureStart.current = undefined;
    setHistory(step.history);
    applyModel(step.value);
    setModelStatus(direction === 'undo' ? 'Rückgängig gemacht.' : 'Wiederholt.');
  }

  function onPreview(next: PartDefinition) {
    if (readOnly || !model) return;
    gestureStart.current ??= model;
    applyModel(next);
  }
  function onCommit(edit: ModelEdit, amend: boolean) {
    const before = gestureStart.current;
    gestureStart.current = undefined;
    if (amend) {
      applyModel(edit.definition);
      if (edit.select === null) { setSelection(undefined); setMulti([]); }
      else if (edit.select) setSelection(edit.select);
    } else commitModel(edit.definition, { before, select: edit.select });
    setModelStatus(edit.label);
  }
  function onCancel() {
    if (gestureStart.current) applyModel(gestureStart.current);
    gestureStart.current = undefined;
  }

  function remember(next: DesignerSelection) {
    const key = next.kind === 'body' || next.kind === 'child' ? next.key : undefined;
    if (!key) return;
    setMulti(current => current.includes(key) ? current : [...current, key]);
  }
  function select(next: DesignerSelection | undefined, mode: 'replace' | 'add' | 'toggle' = 'replace') {
    if ((mode === 'add' || mode === 'toggle') && next && (next.kind === 'body' || next.kind === 'child')) {
      if (!selection) { setSelection(next); return; }
      const key = next.key;
      const selectedKey = selection.kind === 'body' || selection.kind === 'child' ? selection.key : undefined;
      if (mode === 'toggle' && selectedKey && (selectedKey === key || multi.includes(key))) {
        if (selectedKey === key) {
          const [first, ...rest] = multi;
          setSelection(first ? { kind: draft?.children?.some(child => child.key === first) ? 'child' : 'body', key: first } : undefined);
          setMulti(rest);
        } else setMulti(current => current.filter(item => item !== key));
        return;
      }
      remember(selection.kind === 'body' || selection.kind === 'child' ? selection : next);
      if (selectedKey !== key && !multi.includes(key)) setMulti(current => [...current, key]);
      return;
    }
    setSelection(next);
    setMulti([]);
  }
  function selectMany(keys: string[]) {
    const [first, ...rest] = keys;
    if (!first || !draft) { setSelection(undefined); setMulti([]); return; }
    const kind = draft.children?.some(child => child.key === first) ? 'child' as const : 'body' as const;
    setSelection({ kind, key: first });
    setMulti(rest);
  }
  function selectAll() {
    if (!draft) return;
    selectMany([
      ...draft.bodies.map(body => body.key),
      ...(draft.children ?? []).map(child => child.key),
    ]);
  }

  function promoteHandle(handle: Handle) {
    if (!model || !modelResolved) return;
    const result = bindMeasureToParameter(model, modelResolved, handle);
    if (!result.ok) { setModelStatus(result.message); return; }
    commitModel(result.definition);
    setPromote(undefined);
    setModelStatus(`„${handle.measure?.label}“ ist jetzt die Option ${result.parameter}.`);
    setTab('options');
  }
  function promoteField(target: DesignerSelection, path: (string | number)[], label: string) {
    if (!model || !modelResolved || (target.kind !== 'body' && target.kind !== 'child')) return;
    const result = bindFieldToParameter(model, modelResolved, target.kind === 'body' ? { body: target.key } : { child: target.key }, path, label);
    if (!result.ok) { setModelStatus(result.message); return; }
    commitModel(result.definition);
    setModelStatus(`„${label}“ ist jetzt die Option ${result.parameter}.`);
  }

  function interact(solid: ResolvedSolid) {
    if (!model || !modelResolved) return;
    const states = model.parameters.filter(parameter => parameter.scope === 'state');
    if (!states.length) { setModelStatus('Dieses Bauteil hat keine Zustände zum Ausprobieren.'); return; }
    const owner = solid.path.length ? `child:${solid.path[0]!.replace(/\[.*$/, '')}` : `body:${solid.body}`;
    const reads = definitionDependencies(model).get(owner) ?? [];
    const parameter = states.find(item => reads.includes(item.key)) ?? states[0]!;
    const current = previewValues[parameter.key] ?? modelResolved.values[parameter.key] ?? parameter.default;
    let next: number;
    if (parameter.type === 'toggle') next = current ? 0 : 1;
    else if (parameter.values?.length) next = parameter.values[(parameter.values.indexOf(current) + 1) % parameter.values.length]!;
    else if (parameter.range) next = current >= parameter.range.max ? parameter.range.min : parameter.range.max;
    else next = current ? 0 : 1;
    setPreviewValues(values => ({ ...values, [parameter.key]: next }));
    const shown = parameter.type === 'toggle' ? (parameter.valueLabels ?? ['Nein', 'Ja'])[next] : String(next);
    setModelStatus(`${parameter.label || parameter.key}: ${shown} (nur Vorschau)`);
  }

  const groupKeys = [...new Set([
    ...(selection?.kind === 'body' || selection?.kind === 'child' ? [selection.key] : []),
    ...multi,
  ])];
  async function makeChild() {
    if (readOnly || inPlace || !draft || !resolved || !groupKeys.length) return;
    const name = `${draft.name || 'Bauteil'} · Unterbauteil`;
    const bodyKeys = groupKeys.filter(key => draft.bodies.some(body => body.key === key));
    const result = makeChildFromBodies(draft, resolved, bodyKeys, { id: crypto.randomUUID(), name });
    if (!result.ok) { setModelStatus(result.message); return; }
    setBusy('Unterbauteil wird angelegt …');
    try {
      const created = await createPart(workspaceId, { ...result.child, category: draft.category });
      const ref = { id: created.id, revision: created.definition.revision };
      const parent: PartDefinition = {
        ...result.parent,
        children: (result.parent.children ?? []).map(child => child.key === result.childKey ? { ...child, part: ref } : child),
      };
      setChildDefinitions(current => new Map([...current, [partRefKey(created.definition), created.definition]]));
      commitModel(parent, { select: { kind: 'child', key: result.childKey } });
      setModelStatus(`„${created.definition.name}“ als Revision ${created.definition.revision} angelegt. Doppelklick öffnet es.`);
      void refreshLibrary();
    } catch (error) {
      setModelStatus(message(error, 'Das Unterbauteil konnte nicht angelegt werden.'));
    } finally { setBusy(''); }
  }
  function groupSelection() {
    if (readOnly || inPlace || !draft || !resolved || !groupKeys.length) return;
    const name = 'Gruppe';
    const result = makeGroup(draft, resolved, groupKeys, { id: crypto.randomUUID(), name });
    if (!result.ok) { setModelStatus(result.message); return; }
    commitModel(result.parent, { select: { kind: 'child', key: result.childKey } });
    setModelStatus('Gruppe angelegt. Doppelklick öffnet sie; alles darin bewegt sich mit.');
  }
  function explode(key: string) {
    if (readOnly || inPlace || !draft) return;
    const child = draft.children?.find(item => item.key === key);
    const definition = (child && inlineGroup(child)) ?? (child?.part ? childDefinitions.get(partRefKey(child.part)) : undefined);
    if (!definition) { setModelStatus('Das Unterbauteil ist nicht geladen.'); return; }
    const result = explodeChild(draft, key, definition);
    if (!result.ok) { setModelStatus(result.message); return; }
    commitModel(result.definition, { select: undefined });
    setSelection(undefined);
    setModelStatus(`„${definition.name}“ aufgelöst: seine Körper gehören jetzt zu diesem Bauteil.`);
  }

  async function enterChild(key: string) {
    if (readOnly || !model || !modelResolved) return;
    const child = model.children?.find(item => item.key === key);
    const definition = (child && inlineGroup(child)) ?? (child?.part ? childDefinitions.get(partRefKey(child.part)) : undefined);
    const localFrame = child && childFrame(model, modelResolved, key);
    const placement = localFrame && inPlace ? { rotation: quatMultiply(inPlace.frame.rotation, localFrame.rotation), translation: add(inPlace.frame.translation, rotate(inPlace.frame.rotation, localFrame.translation)) } : localFrame;
    if (!child || !definition || !placement) { setModelStatus('Dieses Unterbauteil lässt sich nicht öffnen.'); return; }
    if (inlineGroup(child)) {
      lastChildResolved.current = undefined;
      gestureStart.current = undefined;
      setInPlace({ parent: inPlace, parentDefinition: model, key, original: definition, draft: definition, frame: placement, variant: child.variant, values: Object.fromEntries(Object.entries(child.values ?? {}).map(([name, formula]) => [name, calculateFormula(formula, elementScope(modelResolved, child))])), parentHistory: history, parentSelection: selection });
      setHistory(emptyHistory());
      setSelection(definition.bodies[0] ? { kind: 'body', key: definition.bodies[0].key } : undefined);
      setMulti([]); setPromote(undefined); setTool('select');
      setModelStatus(`Gruppe „${definition.name}“ wird bearbeitet. Schließen übernimmt sie in dieses Bauteil.`);
      return;
    }
    setBusy('Unterbauteil wird geöffnet …');
    try {
      const detail = await getPart(workspaceId, child.part!.id);
      const scope = elementScope(modelResolved, child, child.repeat ? [0, 0, 0] : []);
      const values: Record<string, number> = {};
      for (const [name, formula] of Object.entries(child.values ?? {})) {
        try { values[name] = calculateFormula(formula, scope); } catch { /* the child's default applies */ }
      }
      lastChildResolved.current = undefined;
      gestureStart.current = undefined;
      setInPlace({ parent: inPlace, parentDefinition: model, key, detail, original: definition, draft: definition, frame: placement, variant: child.variant, values, parentHistory: history, parentSelection: selection });
      setHistory(emptyHistory());
      setSelection(definition.bodies[0] ? { kind: 'body', key: definition.bodies[0].key } : undefined);
      setMulti([]); setPromote(undefined); setTool('select');
      setModelStatus(`„${definition.name}“ wird bearbeitet. Schließen speichert eine neue Revision.`);
    } catch (error) {
      setModelStatus(message(error, 'Das Unterbauteil konnte nicht geladen werden.'));
    } finally { setBusy(''); }
  }

  function closeInPlace(current: InPlace, next?: InPlace) {
    setInPlace(next ?? current.parent);
    lastChildResolved.current = undefined;
    setHistory(current.parentHistory);
    setSelection(current.parentSelection ?? { kind: 'child', key: current.key });
    setMulti([]); setPromote(undefined);
    gestureStart.current = undefined;
  }
  /** Leave one nested level. Pass `node` when chaining several leaves without waiting for a re-render. */
  async function leaveChild(keep: boolean, node: InPlace | undefined = inPlace): Promise<InPlace | undefined> {
    if (!node || !draft) return undefined;
    const current = node;
    const parent = current.parentDefinition;
    const dirty = canonicalJson(current.draft) !== canonicalJson(current.original);
    const applyParent = (next: PartDefinition): InPlace | undefined => {
      if (!current.parent) { setDraft(next); return undefined; }
      return { ...current.parent, draft: next };
    };
    if (!keep || !dirty) {
      closeInPlace(current);
      setModelStatus(keep ? undefined : 'Änderungen am Unterbauteil verworfen.');
      return current.parent;
    }
    const check = validateDefinition(current.draft, context);
    if (!check.ok || !check.definition) {
      setModelStatus('Das Unterbauteil hat Fehler. Bitte zuerst beheben.');
      setTab('issues');
      return current;
    }
    if (!current.detail) {
      const next: PartDefinition = {
        ...parent,
        children: (parent.children ?? []).map(child => child.key === current.key ? { ...child, group: check.definition, part: undefined } : child),
      };
      const updated = applyParent(next);
      closeInPlace(current, updated);
      setHistory(record(current.parentHistory, parent));
      setSaveIssues(undefined);
      setModelStatus(`Gruppe „${check.definition.name}“ übernommen.`);
      return updated;
    }
    setBusy('Unterbauteil wird gespeichert …');
    try {
      const detail = await savePart(workspaceId, current.detail.id, current.detail.latestRevision, check.definition);
      const ref = { id: detail.id, revision: detail.definition.revision };
      setChildDefinitions(known => new Map([...known, [partRefKey(detail.definition), detail.definition]]));
      const next: PartDefinition = {
        ...parent,
        children: (parent.children ?? []).map(child =>
          child.part?.id === current.original.id && child.part.revision === current.original.revision ? { ...child, part: ref } : child),
      };
      const updated = applyParent(next);
      closeInPlace(current, updated);
      setHistory(record(current.parentHistory, parent));
      setSaveIssues(undefined);
      setModelStatus(`„${detail.definition.name}“ als Revision ${detail.definition.revision} gespeichert; dieses Bauteil verweist jetzt darauf.`);
      void refreshLibrary();
      return updated;
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) setModelStatus('Der Server lehnt das Unterbauteil ab: ' + catalogIssues(error).map(item => item.message).join(' '));
      else setModelStatus(message(error, 'Das Unterbauteil konnte nicht gespeichert werden.'));
      return current;
    } finally { setBusy(''); }
  }

  async function leaveToBreadcrumb(index: number) {
    const trail: InPlace[] = [];
    for (let node: InPlace | undefined = inPlace; node; node = node.parent) trail.unshift(node);
    let current = inPlace;
    for (let step = trail.length - 1; step > index && current; step -= 1) {
      const next = await leaveChild(true, current);
      if (next === current) break;
      current = next;
    }
  }

  useEffect(() => {
    if (!model || phase.kind !== 'idle') return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (workbench && (event.defaultPrevented || event.isComposing || isDocumentNavigation(event.target) || menu.anchor || modalOwnsKeyboard())) return;
      if (workbench && event.target instanceof Node && event.target !== document.body && !editorRoot.current?.contains(event.target)) return;
      if (workbench && menu.handleKey(event)) return;
      if (target?.closest?.('[role="dialog"]')) return;
      if (presentation.handleFocusKey(event, !!controller.current?.isActive())) return;
      const typing = isTypingTarget(event.target);
      const command = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (workbench) {
        const shortcut = workbenchEditShortcut(event);
        const action = shortcut && modelShortcuts[shortcut];
        if (action) {
          if (dispatchCommand(action)) event.preventDefault();
          return;
        }
      }
      if (!workbench && command && !event.altKey && (key === 'z' || key === 'y')) {
        if (typing) return;
        const direction = key === 'y' || event.shiftKey ? 'redo' : 'undo';
        event.preventDefault();
        stepHistory(direction);
        return;
      }
      if (command && !event.altKey && key === 'a' && !typing && (!workbench || !event.shiftKey && !event.repeat)) {
        event.preventDefault();
        selectAll();
        return;
      }
      if (!workbench && command && !event.altKey && key === 's' && !typing && !readOnly) {
        event.preventDefault();
        if ((dirty || isNew) && saveState.kind !== 'saving' && !inPlace) void save();
        return;
      }
      // Bare G (Designer) and Ctrl/Cmd+G (same chord as Bühnenbild).
      if (!workbench && !typing && !event.altKey && key === 'g' && !readOnly) {
        event.preventDefault();
        groupSelection();
        return;
      }
      if (typing || command || event.altKey || workbench && (event.shiftKey || event.repeat)) return;
      if (target?.closest?.('button, a, summary, [role="tab"]') && (event.key === ' ' || event.key === 'Enter')) return;
      const next = toolForKey(event.key);
      if (next) {
        if (readOnly && !VIEW_TOOLS.includes(next)) return;
        event.preventDefault();
        setTool(next);
        return;
      }
      if (/^[0-9.,;-]$/.test(event.key) && DRAWING_TOOLS.includes(effectiveTool) && !readOnly) {
        event.preventDefault();
        valueBox.current?.type(event.key);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  async function confirmLeave(): Promise<boolean> {
    if (!dirty || readOnly) return true;
    return askConfirm({
      title: 'Änderungen verwerfen?', message: 'Das geöffnete Bauteil hat nicht gespeicherte Änderungen. Verwerfen und fortfahren?',
      confirmLabel: t("Discard", "Verwerfen"), cancelLabel: 'Abbrechen', danger: true,
    });
  }
  function go(location: WorkspaceLocation) {
    flushSync(() => onDirty(false));
    if (location.section === 'designer' || location.section === 'bestand') {
      writeWorkspaceLocation({
        ...location,
        ...(workbench ? { workbench: true } : {}),
        ...(fromStock && location.section === 'designer' && location.partId ? { fromStock: true } : {}),
      });
    } else writeWorkspaceLocation(location);
  }
  async function open(id: string) {
    if (id === partId && !isNew) return;
    if (!(await confirmLeave())) return;
    go({ section: 'designer', partId: id });
  }
  async function createNew() {
    if (!(await confirmLeave())) return;
    const fresh = {
      ...newPartDefinition(crypto.randomUUID(), materials),
      name: t('New part', 'Neues Bauteil'),
      category: t('Custom parts', 'Eigene Bauteile'),
    };
    if (partId) { pendingNew.current = fresh; go({ section: 'designer' }); }
    else startEditing(fresh, undefined, new Map());
  }
  async function duplicate(id: string) {
    if (!(await confirmLeave())) return;
    setBusy(t('Creating copy…', 'Kopie wird angelegt …'));
    try {
      const copy = await duplicatePart(workspaceId, id, language);
      await refreshLibrary();
      go({ section: 'designer', partId: copy.id });
    } catch (error) { setSaveState({ kind: 'failed', message: message(error, 'Die Kopie konnte nicht angelegt werden.') }); }
    finally { setBusy(''); }
  }
  async function addChild(id: string) {
    if (!model) return;
    try {
      const detail = await getPart(workspaceId, id);
      const children = await loadChildClosure(workspaceId, [detail.definition], new Map([...childDefinitions, [partRefKey(detail.definition), detail.definition]]));
      setChildDefinitions(children);
      const child = newChild(model, detail.definition);
      commitModel({ ...model, children: [...(model.children ?? []), child] }, { select: { kind: 'child', key: child.key } });
    } catch (error) { setSaveState({ kind: 'failed', message: message(error, 'Das Unterbauteil konnte nicht geladen werden.') }); }
  }
  async function upgradeChild(key: string, id: string) {
    if (!model) return;
    try {
      const detail = await getPart(workspaceId, id);
      const children = await loadChildClosure(workspaceId, [detail.definition], new Map([...childDefinitions, [partRefKey(detail.definition), detail.definition]]));
      setChildDefinitions(children);
      commitModel({
        ...model,
        children: (model.children ?? []).map(child => child.key === key ? { ...child, part: { id, revision: detail.definition.revision } } : child),
      });
    } catch (error) { setSaveState({ kind: 'failed', message: message(error, 'Das Unterbauteil konnte nicht geladen werden.') }); }
  }

  async function save() {
    if (!draft || readOnly || inPlace) return;
    const check = validateDefinition(draft, context);
    if (!check.ok || !check.definition) {
      setSaveIssues(check.issues); setSaveState({ kind: 'invalid' });
      return;
    }
    setSaveState({ kind: 'saving' });
    try {
      const detail = isNew || !saved
        ? await createPart(workspaceId, check.definition)
        : await savePart(workspaceId, saved.id, saved.latestRevision, check.definition);
      const wasNew = isNew;
      setSaved(detail); setDraft(detail.definition); setIsNew(false); setSaveIssues(undefined);
      setSaveState({ kind: 'saved', revision: detail.latestRevision });
      void refreshLibrary();
      if (wasNew) go({ section: 'designer', partId: detail.id });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) setSaveState({ kind: 'conflict', message: error.message });
      else if (error instanceof ApiError && error.status === 422) {
        setSaveIssues(catalogIssues(error) as PartIssue[]); setSaveState({ kind: 'invalid' });
      } else setSaveState({ kind: 'failed', message: message(error, 'Speichern fehlgeschlagen.') });
    }
  }
  async function discard() {
    if (!draft) return;
    if (!(await confirmLeave())) return;
    if (isNew || !saved) { flushSync(() => onDirty(false)); setDraft(undefined); setIsNew(false); return; }
    startEditing(saved.definition, saved, childDefinitions);
  }
  async function reloadLatest() {
    if (!partId) return;
    if (!(await askConfirm({
      title: 'Neueste Revision laden?', message: 'Ihre nicht gespeicherten Änderungen gehen verloren.',
      confirmLabel: t("Reload", "Neu laden"), cancelLabel: 'Abbrechen', danger: true,
    }))) return;
    flushSync(() => onDirty(false));
    setSaved(undefined);
    await load(partId);
  }
  function imported(report: ImportReport) {
    if (partId && !dirty && report.revised.some(item => item.id === partId)) {
      setSaved(undefined);
      void load(partId);
    }
  }
  async function toggleFavourite(favourite: boolean) {
    if (!saved) return;
    try { await setPartFavourite(workspaceId, saved.id, favourite); await refreshLibrary(); }
    catch (error) { setSaveState({ kind: 'failed', message: message(error, 'Favorit konnte nicht gesetzt werden.') }); }
  }
  const childDefinition = useCallback((child: PartChild) => inlineGroup(child) ?? (child.part ? childDefinitions.get(partRefKey(child.part)) : undefined), [childDefinitions]);
  const summary = saved ? parts.find(part => part.id === saved.id) : undefined;
  const defaultMaterials = useMemo(() => ({
    box: firstMaterialKey(materials.filter(item => BODY_MATERIAL_KINDS.box.includes(item.kind)), 'hardware', 'gummifuss-50'),
    sheet: firstMaterialKey(materials, 'sheet', 'birch-12'),
  }), [materials]);
  const surrounding = useMemo(() => {
    if (!inPlace || !resolved) return undefined;
    const path: string[] = [];
    for (let current: InPlace | undefined = inPlace; current; current = current.parent) path.unshift(current.key);
    return { resolved, hide: (solid: ResolvedSolid) => path.every((key, index) => solid.path[index]?.replace(/\[.*$/, '') === key) };
  }, [inPlace, resolved]);

  const statusText = (() => {
    if (busy) return busy;
    switch (saveState.kind) {
      case 'saving': return t("Saving…", "Wird gespeichert …");
      case 'saved': return `Gespeichert als Revision ${saveState.revision}.`;
      case 'invalid': return 'Nicht gespeichert: Bitte die markierten Fehler beheben.';
      case 'conflict': return saveState.message;
      case 'failed': return saveState.message;
      default: return isNew ? t("New part, unsaved.", "Neues Bauteil, noch nicht gespeichert.") : dirty ? t("Unsaved changes.", "Ungespeicherte Änderungen.") : saved ? `Revision ${saved.latestRevision}` : '';
    }
  })();

  const selectedChild = selection?.kind === 'child' ? selection.key : undefined;
  const publishDisabled = (!dirty && !isNew) || saveState.kind === 'saving' || blocking || !!inPlace;
  const modellingBlocked = () => busy || (saveState.kind === 'saving' ? 'Wird gespeichert'
    : controller.current?.isActive() ? 'Werkzeug zuerst abschließen' : undefined);
  const historyBlocked = () => readOnly ? t("Read only", "Nur Ansicht") : modellingBlocked();
  const menu = useCommandContextMenu(workbench && phase.kind === 'idle' && !!model, modellingBlocked);
  const editCommands = historyCommands(t,
    { run: () => stepHistory('undo'), unavailable: () => historyBlocked() ?? (history.past.length ? undefined : 'Keine Änderung') },
    { run: () => stepHistory('redo'), unavailable: () => historyBlocked() ?? (history.future.length ? undefined : 'Keine Änderung') },
  );
  const saveCommand = {
    id: 'save', label: t("Save part", "Bauteil speichern"), shortcut: 'Strg/⌘+S', keywords: 'Revision',
    unavailable: () => historyBlocked() ?? (inPlace ? 'Unterbauteil zuerst schließen'
      : blocking ? 'Fehler verhindern das Speichern' : saveState.kind === 'saving' ? 'Wird gespeichert'
        : publishDisabled ? 'Keine ungespeicherten Änderungen' : undefined),
    run: () => void save(),
  };
  const propertiesCommand: WorkbenchCommand = { id: 'properties', label: t("Show properties", "Eigenschaften anzeigen"), run: () => {
    if (presentation.focused) presentation.toggle();
    setInspectorOpen(true);
  } };
  const renameCommand: WorkbenchCommand = {
    id: 'rename-part', label: 'Bauteil umbenennen', shortcut: 'F2', unavailable: historyBlocked,
    run: () => {
      propertiesCommand.run();
      setTab('options');
      cancelAnimationFrame(renameFrame.current);
      renameFrame.current = requestAnimationFrame(() => {
        const input = editorRoot.current?.querySelector<HTMLInputElement>('[data-testid="part-name"]');
        input?.focus();
        input?.select();
      });
    },
  };
  const groupCommand: WorkbenchCommand = {
    id: 'group', label: 'Gruppe erstellen', shortcut: 'G / Strg/⌘+G', run: groupSelection,
    unavailable: () => historyBlocked() ?? (inPlace || !resolved || !groupKeys.length ? 'Keine gruppierbare Auswahl' : undefined),
  };
  const explodeCommand: WorkbenchCommand = {
    id: 'ungroup', label: 'Auflösen', run: () => { if (selectedChild) explode(selectedChild); },
    unavailable: () => historyBlocked() ?? (inPlace || !selectedChild ? 'Kein Unterbauteil ausgewählt' : undefined),
  };
  const deleteCommand: WorkbenchCommand = {
    id: 'delete', label: 'Löschen', shortcut: 'Entf',
    unavailable: () => historyBlocked() ?? (!model || (!selection && !multi.length) ? 'Nichts ausgewählt' : undefined),
    run: () => {
      const removed = model && deleteSelection(model, selection, multi);
      if (removed) onCommit({ definition: removed.definition, select: null, label: 'Löschen' }, false);
    },
  };
  const fitCommand: WorkbenchCommand = { id: 'fit', label: 'Bauteil einpassen', run: fit };
  const modelCommands = [editCommands.undo, editCommands.redo, renameCommand, groupCommand, explodeCommand, deleteCommand];
  const modelShortcuts: Partial<Record<NonNullable<ReturnType<typeof workbenchEditShortcut>>, WorkbenchCommand>> = {
    ...editCommands, save: saveCommand, rename: renameCommand, group: groupCommand, delete: deleteCommand,
  };
  const grouping = !readOnly && model && <div className="designer-grouping" data-testid="designer-grouping">
    <button type="button" className="quiet" disabled={workbench ? !!groupCommand.unavailable?.() : !!inPlace || !groupKeys.length || !!busy} data-testid="designer-make-group"
      title="Die Auswahl wird eine Gruppe (G oder Strg+G). Alles darin bewegt und dreht sich gemeinsam."
      aria-keyshortcuts="G Control+G" onClick={() => workbench ? dispatchCommand(groupCommand) : groupSelection()}>
      Gruppe{groupKeys.length > 1 ? ` (${groupKeys.length})` : ''}
    </button>
    <button type="button" className="quiet" disabled={!!inPlace || !groupKeys.length || !!busy} data-testid="designer-make-child"
      title="Die ausgewählten Körper werden ein wiederverwendbares Bauteil der Bibliothek." onClick={() => void makeChild()}>
      In die Bibliothek{groupKeys.length > 1 ? ` (${groupKeys.length})` : ''}
    </button>
    <button type="button" className="quiet" disabled={!selectedChild} data-testid="designer-enter-child"
      onClick={() => selectedChild && void enterChild(selectedChild)}>Unterbauteil bearbeiten</button>
    <button type="button" className="quiet" disabled={workbench ? !!explodeCommand.unavailable?.() : !selectedChild} data-testid="designer-explode-child"
      onClick={() => workbench ? dispatchCommand(explodeCommand) : selectedChild && explode(selectedChild)}>Auflösen</button>
  </div>;

  /** Open-part modelling: lock the viewport like Bühnenbild; library browse keeps the page chrome. */
  const modelling = !!draft || phase.kind === 'loading' || phase.kind === 'missing' || phase.kind === 'failed';

  async function backToLibrary() {
    if (!(await confirmLeave())) return;
    flushSync(() => onDirty(false));
    setDraft(undefined); setSaved(undefined); setIsNew(false); setInPlace(undefined);
    go(fromStock ? { section: 'bestand', tab: 'parts' } : { section: 'designer' });
  }

  const hierarchyToggle = <button type="button" className="quiet" aria-expanded={hierarchyOpen} aria-controls="designer-hierarchy"
    data-testid="designer-hierarchy-toggle" onClick={() => setHierarchyOpen(value => !value)}>
    Bibliothek / Gliederung
  </button>;

  const leftColumn = <div ref={leftPanelRef} className="designer-left" id="designer-hierarchy" hidden={modelling && !hierarchyOpen}>
    <LibrarySidebar workspaceId={workspaceId} parts={parts} currentId={isNew ? undefined : saved?.id} readOnly={readOnly}
      onOpen={id => void open(id)} onNew={() => void createNew()} onDuplicate={id => void duplicate(id)}
      onChanged={() => void refreshLibrary()} onImported={imported} />
    {model && tab !== 'outline' && <details open><summary>{t("Outline", "Gliederung")} · {starterPartNames(model, language).name}</summary>
      {grouping}
      <BodyList definition={model} onChange={change} selection={selection} onSelect={select} materials={materials} library={namedParts} onAddChild={id => void addChild(id)} disabled={readOnly} />
    </details>}
    {model && <RequisitenPanel workspaceId={workspaceId} readOnly={readOnly} assets={workspaceAssets.assets} onChanged={workspaceAssets.reload} onPlace={asset => {
      if (asset.definition.kind !== 'model' || asset.definition.source.kind !== 'upload') return;
      const key = `mesh-${crypto.randomUUID().slice(0, 8)}`;
      change({ ...model, bodies: [...model.bodies, { kind: 'mesh', key, assetId: asset.id, label: asset.name.slice(0, 80), material: 'mesh', displayOnly: true,
        at: [0, asset.definition.height / 2, 0], rotation: asset.definition.rotation, size: [asset.definition.width, asset.definition.height, asset.definition.depth] }] }, { kind: 'body', key });
    }} nested />}
  </div>;

  const inspector = phase.kind === 'idle' && model && <PartEditor tab={tab} onTab={setTab} definition={model} onChange={change} resolved={modelResolved} issues={issues}
    materials={materials} disabled={readOnly} selection={selection} onSelect={select} library={namedParts} childDefinition={childDefinition}
    onUpgradeChild={(key, id) => void upgradeChild(key, id)} onAddChild={id => void addChild(id)}
    previewVariant={previewVariant} onPreviewVariant={setPreviewVariant}
    previewValues={previewValues} onPreviewValue={(key, value) => setPreviewValues(current => {
      const next = { ...current };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    })}
    favourite={inPlace ? undefined : summary?.favourite} onFavourite={readOnly || !summary || inPlace ? undefined : favourite => void toggleFavourite(favourite)}
    promote={promote} onPromote={promoteHandle} onPromoteField={promoteField} onDismissPromote={() => setPromote(undefined)}
    grouping={tab === 'outline' ? grouping : null} />;

  const openingHint = model && !model.geometry && model.bodies.some(body => body.kind === 'sheet');
  const openingInstructions = 'Loch schneiden: Vieleck oder Rechteck auf die Platte zeichnen, dann mit Drücken/Ziehen nach hinten durch die Platte ziehen. Der Umriss allein ist noch kein Loch.';
  useDocumentTab(workbench && partId && saved?.id === partId && phase.kind === 'idle' ? starterPartNames(saved.definition, language).name : undefined,
    t("Part", "Bauteil"), readOnly, saveState.kind === 'saving' || !!busy);
  function updatePanelWidth(side: 'left' | 'right', next: number) {
    if (side === 'left') {
      const clamped = Math.min(DESIGNER_LEFT_MAX, Math.max(DESIGNER_LEFT_MIN, Math.round(next)));
      setLeftWidth(clamped);
      writeStoredPanelWidth('stageharbour.designer.leftWidth', clamped);
    } else {
      const clamped = Math.min(DESIGNER_RIGHT_MAX, Math.max(DESIGNER_RIGHT_MIN, Math.round(next)));
      setRightWidth(clamped);
      writeStoredPanelWidth('stageharbour.designer.rightWidth', clamped);
    }
  }

  function startPanelResize(side: 'left' | 'right', event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = side === 'left' ? leftWidth : rightWidth;
    let latestWidth = startWidth;
    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const raw = side === 'left' ? startWidth + dx : startWidth - dx;
      const clamped = side === 'left'
        ? Math.min(DESIGNER_LEFT_MAX, Math.max(DESIGNER_LEFT_MIN, Math.round(raw)))
        : Math.min(DESIGNER_RIGHT_MAX, Math.max(DESIGNER_RIGHT_MIN, Math.round(raw)));
      latestWidth = clamped;
      if (side === 'left') setLeftWidth(clamped);
      else setRightWidth(clamped);
    };
    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
      writeStoredPanelWidth(side === 'left' ? 'stageharbour.designer.leftWidth' : 'stageharbour.designer.rightWidth', latestWidth);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  function autoFitPanel(side: 'left' | 'right') {
    const el = side === 'left' ? leftPanelRef.current : rightPanelRef.current;
    const fallback = side === 'left' ? DESIGNER_LEFT_DEFAULT : DESIGNER_RIGHT_DEFAULT;
    if (!el) { updatePanelWidth(side, fallback); return; }
    const needed = el.scrollWidth + 16;
    const current = side === 'left' ? leftWidth : rightWidth;
    if (needed > current + 4) updatePanelWidth(side, needed);
    else updatePanelWidth(side, fallback);
  }

  function resetWorkspace() {
    controller.current?.cancel();
    setTool('select');
    setHierarchyOpen(true);
    setInspectorOpen(true);
    updatePanelWidth('left', DESIGNER_LEFT_DEFAULT);
    updatePanelWidth('right', DESIGNER_RIGHT_DEFAULT);
    presentation.reset();
    fit();
  }

  return <SurfaceRegistryProvider workspaceId={workspaceId}><section
    ref={editorRoot}
    className={modelling ? 'editor designer-shell designer-page' : 'plans designer-page'}
    aria-label={t("Parts library", "Bühnentechnik")}
    data-testid="designer-page"
    data-mode={modelling ? 'modelling' : 'library'}
    data-inspector-open={workbench ? inspectorOpen : undefined}
    {...(modelling ? presentation.attributes : {})}
  >
    {!modelling && <div className="section-heading">
      <div>
        <h2>{t("Parts library", "Bühnentechnik")}</h2>
        <p className="muted">{t("Model parts in 3D. Set editable dimensions as options. Published revisions stay fixed.", "Bauteile direkt im 3D-Fenster modellieren. Maße, die sich ändern dürfen, werden Optionen. Gespeicherte Revisionen bleiben unverändert.")}</p>
      </div>
    </div>}
    {readOnly && <p className="designer-readonly" role="note" data-testid="designer-readonly">{t("Read only. Your role can view parts.", "Nur Ansicht: Mit Ihrer Rolle können Sie Bauteile ansehen, aber nicht ändern.")}</p>}
    {libraryError && <p className="error" role="alert">{libraryError}</p>}
    {workbench && modelling && draft && <EditorMenuBar>
      <EditorMenu label={t("File", "Datei")}>
        {!readOnly && <CommandButton command={saveCommand} />}
        {!readOnly && <button type="button" disabled={!dirty || saveState.kind === 'saving'} onClick={() => void discard()}>{t("Discard part draft", "Bauteilentwurf verwerfen")}</button>}
        <button type="button" onClick={() => void backToLibrary()}>{t("Close part", "Bauteil schließen")}</button>
      </EditorMenu>
      <EditorMenu label={t("Edit", "Bearbeiten")}>
        {modelCommands.map(command => <CommandButton key={command.id} command={command} />)}
      </EditorMenu>
      <EditorMenu label={t("View", "Ansicht")}>
        <SpatialViewOptions presentation={presentation} onReset={resetWorkspace} showWidth={inspectorOpen} />
        <button type="button" onClick={() => setHierarchyOpen(open => !open)}>{t("Library / hierarchy", "Bibliothek / Gliederung")}</button>
        <button type="button" onClick={() => setInspectorOpen(open => !open)}>{t("Toggle properties", "Eigenschaften ein-/ausblenden")}</button>
        <CommandButton command={fitCommand} />
      </EditorMenu>
      <EditorMenu label={t("Help", "Hilfe")}>
        {openingHint && <p data-testid="designer-opening-hint">{openingInstructions}</p>}
        <a href="#/hilfe/designer">{t("Parts library help", "Bühnentechnik-Hilfe")}</a>
      </EditorMenu>
      <CommandPalette canOpen={() => phase.kind === 'idle' && !controller.current?.isActive()}
        commands={[saveCommand, ...modelCommands, propertiesCommand, fitCommand, presentation.focusCommand]} />
    </EditorMenuBar>}
    {modelling && draft && <header className="designer-commandbar" data-testid="designer-savebar">
      <button type="button" className="quiet back-button" data-testid="designer-back" onClick={() => void backToLibrary()} title={fromStock ? t("Back to inventory", "Zurück zum Bestand") : t("Back to parts library", "Zur Bauteilbibliothek")}><ToolIcon name="back" /><span>{fromStock ? t("Inventory", "Bestand") : t("Library", "Bibliothek")}</span></button>
      <div className="designer-title">
        <strong data-testid="designer-title">{starterPartNames(draft, language).name || t("Untitled", "Ohne Namen")}</strong>
        <span className="muted-inline">{isNew ? t("New", "Neu") : `Revision ${saved?.latestRevision ?? draft.revision}`}{dirty ? t(" · edited", " · geändert") : ''}</span>
      </div>
      {!readOnly && <HistoryButtons
        canUndo={workbench ? !editCommands.undo.unavailable() : history.past.length > 0}
        canRedo={workbench ? !editCommands.redo.unavailable() : history.future.length > 0}
        onUndo={() => workbench ? dispatchCommand(editCommands.undo) : stepHistory('undo')}
        onRedo={() => workbench ? dispatchCommand(editCommands.redo) : stepHistory('redo')} />}
      <p className={saveState.kind === 'failed' || saveState.kind === 'conflict' || saveState.kind === 'invalid' ? 'designer-status error-text' : 'designer-status'}
        role="status" data-testid="designer-status">{statusText}{stale ? t(" · Updating preview…", " · Vorschau wird berechnet …") : ''}</p>
      {hierarchyToggle}
      {workbench && <button type="button" className="quiet" {...menu.trigger}>{t("Actions", "Aktionen")}</button>}
      {workbench && <button type="button" className="quiet" aria-expanded={inspectorOpen} aria-controls="designer-properties"
        onClick={() => setInspectorOpen(open => !open)}>{t("Properties", "Eigenschaften")}</button>}
      {workbench && <SpatialFocusRestore presentation={presentation} />}
      {workbench && (presentation.focused || (touch && effectiveTool !== 'select')) && !readOnly && <button type="button" className="quiet focus-restore" onClick={() => {
        controller.current?.cancel(); setTool('select');
      }}>{t("Cancel tool", "Werkzeug abbrechen")}</button>}
      {saveState.kind === 'conflict' && <button type="button" onClick={() => void reloadLatest()}>{t("Reload", "Neu laden")}</button>}
      {!readOnly && <>
        <button type="button" className="quiet" disabled={!dirty || saveState.kind === 'saving'} onClick={() => void discard()}>{t("Discard", "Verwerfen")}</button>
        <button type="button" className="primary" data-testid="designer-save" disabled={workbench ? !!saveCommand.unavailable() : publishDisabled}
          title={inPlace ? 'Erst das Unterbauteil schließen.' : blocking ? 'Fehler verhindern das Speichern.' : 'Speichern (Strg+S)'}
          aria-keyshortcuts="Control+S Meta+S" onClick={() => workbench ? dispatchCommand(saveCommand) : void save()}>{t("Save", "Speichern")}</button>
      </>}
    </header>}
    {menu.anchor && <CommandContextMenu id={menu.id} label={t("Part actions", "Bauteil-Aktionen")} anchor={menu.anchor} onClose={menu.close}
      commands={[propertiesCommand, fitCommand, renameCommand, ...(selection || multi.length
        ? [groupCommand, explodeCommand, deleteCommand] : [editCommands.undo, editCommands.redo])]} />}
    <div
      className={`designer-layout ${hierarchyOpen ? '' : 'hierarchy-collapsed'}`}
      style={modelling ? {
        '--designer-left-width': `${leftWidth}px`,
        '--designer-right-width': `${rightWidth}px`,
      } as CSSProperties : undefined}
    >
      {leftColumn}
      {modelling && <div
        className="designer-splitter designer-splitter-left"
        role="separator"
        aria-orientation="vertical"
        aria-label={t("Resize hierarchy panel", "Struktur-Leiste skalieren")}
        aria-valuemin={DESIGNER_LEFT_MIN}
        aria-valuemax={DESIGNER_LEFT_MAX}
        aria-valuenow={leftWidth}
        tabIndex={hierarchyOpen ? 0 : -1}
        hidden={!hierarchyOpen}
        title={t("Drag to resize · Double-click to fit content", "Ziehen zum Skalieren · Doppelklick passt Breite an Inhalt an")}
        onPointerDown={event => startPanelResize('left', event)}
        onDoubleClick={() => autoFitPanel('left')}
        onKeyDown={event => {
          if (event.key === 'ArrowLeft') { event.preventDefault(); updatePanelWidth('left', leftWidth - 16); }
          else if (event.key === 'ArrowRight') { event.preventDefault(); updatePanelWidth('left', leftWidth + 16); }
          else if (event.key === 'Home') { event.preventDefault(); updatePanelWidth('left', DESIGNER_LEFT_DEFAULT); }
        }}
      />}
      <div className="designer-centre">
        {phase.kind === 'loading' && <p className="muted" role="status">{t("Loading part…", "Bauteil wird geladen …")}</p>}
        {phase.kind === 'missing' && <div className="designer-missing" role="alert" data-testid="designer-missing">
          <h3>{t("Part not found", "Bauteil nicht gefunden")}</h3>
          <p>Dieses Bauteil gibt es in diesem Arbeitsbereich nicht (mehr).</p>
          <a href={workspaceHash({ section: 'designer', ...(workbench ? { workbench: true } : {}) })}>{t("Back to parts library", "Zur Bauteilbibliothek")}</a>
        </div>}
        {phase.kind === 'failed' && <div className="designer-missing" role="alert">
          <p>{phase.message}</p>
          {partId && <button type="button" onClick={() => void load(partId)}>Erneut versuchen</button>}
        </div>}
        {phase.kind === 'idle' && !draft && <div className="designer-empty" data-testid="designer-empty">
          <h3>{t("Open a part", "Kein Bauteil geöffnet")}</h3>
          <p className="muted">{readOnly
            ? t('Open a part from the library.', 'Links ein Bauteil der Bibliothek öffnen.')
            : t('Open a part from the library, create one, or copy a starter part.', 'Links ein Bauteil der Bibliothek öffnen, ein neues anlegen oder ein Beispiel als Kopie übernehmen.')}</p>
        </div>}
        {phase.kind === 'idle' && draft && model && <>
          {inPlace && (() => {
            const trail: { name: string; node?: InPlace }[] = [{ name: starterPartNames(draft, language).name }];
            const stack: InPlace[] = [];
            for (let node: InPlace | undefined = inPlace; node; node = node.parent) stack.unshift(node);
            for (const node of stack) trail.push({ name: starterPartNames(node.draft, language).name, node });
            return <div className="designer-inplace" role="note" data-testid="designer-inplace">
              <nav className="designer-breadcrumbs" aria-label="Bauteil-Hierarchie" data-testid="designer-breadcrumbs">
                <ol>{trail.map((crumb, index) => <li key={`${crumb.name}-${index}`}>
                  <button type="button" className="link-button" disabled={!!busy || index === trail.length - 1}
                    aria-current={index === trail.length - 1 ? 'page' : undefined}
                    onClick={() => { if (index === 0) void leaveToBreadcrumb(-1); else void leaveToBreadcrumb(index - 1); }}>
                    {crumb.name}
                  </button>
                </li>)}</ol>
              </nav>
              <span>Unterbauteil wird bearbeitet{childDirty ? t(" · edited", " · geändert") : ''}. Der Rest ist abgeblendet.</span>
              <button type="button" className="primary" disabled={!!busy} data-testid="designer-leave-child" onClick={() => void leaveChild(true)}>
                {childDirty ? inPlace.detail ? 'Zurück · neue Revision speichern' : 'Zurück · Gruppe übernehmen' : t("Close", "Schließen")}
              </button>
              {childDirty && <button type="button" className="quiet" disabled={!!busy} onClick={() => void leaveChild(false)}>Änderungen verwerfen</button>}
            </div>;
          })()}
          <div className="designer-model">
            <ToolRail tool={effectiveTool} onTool={setTool} readOnly={readOnly}
              canUndo={workbench ? !editCommands.undo.unavailable() : history.past.length > 0}
              canRedo={workbench ? !editCommands.redo.unavailable() : history.future.length > 0}
              onUndo={() => workbench ? dispatchCommand(editCommands.undo) : stepHistory('undo')}
              onRedo={() => workbench ? dispatchCommand(editCommands.redo) : stepHistory('redo')} />
            <div className="designer-model-main" ref={modelMainRef} {...menu.canvasHandlers}>
              <ModelCanvas workspaceId={workspaceId} assets={workspaceAssets.assets} definition={model} resolved={canvasResolved} surrounding={surrounding} frame={inPlace?.frame}
                activeVariant={inPlace ? inPlace.variant : previewVariant}
                materials={materials} selection={selection} multi={multi} tool={effectiveTool} readOnly={readOnly} workbench={workbench}
                frameBounds={frame.bounds} frameRevision={frame.revision} cameraMemory={cameraMemory} label={t(`3D model of ${starterPartNames(model, language).name}`, `3D-Modell von ${model.name}`)} controller={controller}
                onSelect={select} onSelectMany={selectMany} onEnterChild={key => void enterChild(key)} onPreview={onPreview} onCommit={onCommit} onCancel={onCancel}
                onStatus={setModelStatus} onReadout={setReadout}
                onDimension={handle => { setPromote(handle); setSelection({ kind: 'body', key: handle.body }); setMulti([]); setTab('attributes'); }}
                onInteract={interact}
                onPaintFace={(target: PartPaintTarget) => {
                  const res = applyPartPaint(model, target, paintBrush);
                  if (!res.ok) { setModelStatus(res.message); return; }
                  onCommit({ definition: res.definition, label: res.label }, false);
                }}
                defaultMaterials={defaultMaterials} />
              {effectiveTool === 'paint' && !readOnly && (
                <div className="designer-paint-palette" onPointerDown={event => event.stopPropagation()}>
                  <PaintPalette
                    brush={paintBrush}
                    status={t('Click a face · Shift+Click for whole body', 'Fläche anklicken · Umschalt+Klick für ganzen Körper')}
                    onBrushChange={setPaintBrush}
                    onClose={() => setTool('select')}
                  />
                </div>
              )}
              <ToolPieMenu hostRef={modelMainRef} tool={effectiveTool} readOnly={readOnly} onTool={setTool} />
              <div className="designer-model-footer">
                <ValueBox ref={valueBox} readout={readout} status={modelStatus} disabled={readOnly}
                  onApply={values => controller.current ? controller.current.applyValue(values) : 'Kein Werkzeug nimmt Maße an.'} />
                <button type="button" className="quiet" data-testid="designer-fit" onClick={() => dispatchCommand(fitCommand)} title={t("Fit the whole part in view", "Ansicht auf das ganze Bauteil einpassen")}>{t("Fit view", "Einpassen")}</button>
              </div>
            </div>
          </div>
          {modelLive && !modelLive.resolved && <p className="error-text" role="status">Die Vorschau zeigt den letzten gültigen Stand.</p>}
          {!workbench && openingHint && <p className="muted" data-testid="designer-opening-hint">{openingInstructions}</p>}
        </>}
      </div>
      {modelling && <div
        className="designer-splitter designer-splitter-right"
        role="separator"
        aria-orientation="vertical"
        aria-label={t("Resize inspector panel", "Eigenschaften-Leiste skalieren")}
        aria-valuemin={DESIGNER_RIGHT_MIN}
        aria-valuemax={DESIGNER_RIGHT_MAX}
        aria-valuenow={rightWidth}
        tabIndex={(!workbench || inspectorOpen) ? 0 : -1}
        hidden={workbench && !inspectorOpen}
        title={t("Drag to resize · Double-click to fit content", "Ziehen zum Skalieren · Doppelklick passt Breite an Inhalt an")}
        onPointerDown={event => startPanelResize('right', event)}
        onDoubleClick={() => autoFitPanel('right')}
        onKeyDown={event => {
          if (event.key === 'ArrowLeft') { event.preventDefault(); updatePanelWidth('right', rightWidth + 16); }
          else if (event.key === 'ArrowRight') { event.preventDefault(); updatePanelWidth('right', rightWidth - 16); }
          else if (event.key === 'Home') { event.preventDefault(); updatePanelWidth('right', DESIGNER_RIGHT_DEFAULT); }
        }}
      />}
      <div ref={rightPanelRef} id={workbench ? "designer-properties" : undefined} className="designer-right" hidden={workbench && !inspectorOpen}>{inspector}</div>
    </div>
  </section></SurfaceRegistryProvider>;
}
