import { useTouchControls } from '../../editor/useNarrowEditor.js';
import { isCommandMenuTarget, isDocumentNavigation, modalOwnsKeyboard } from '../../keyboard.js';
import type { Asset } from '../../../shared/assets.js';
import { WorkspaceMesh } from '../../stage/WorkspaceMesh.js';
import { Component, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useFrame, useThree } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import {
  BufferGeometry, DoubleSide, EdgesGeometry, Float32BufferAttribute, Matrix4, MeshStandardMaterial, OrthographicCamera,
  PerspectiveCamera, Quaternion, Raycaster, Uint32BufferAttribute, Vector2, Vector3,
  type Group, type Intersection, type Material, type Object3D,
} from 'three';
import type { PartDefinition, PartFaceSide, PartMaterial } from '../../../shared/parts/definition.js';
import {
  addFaceFromCircle, addFaceFromRect, addSheetFromOutline, handleLocks, pushPullFace, pushPullNewBody,
  splitBody, type EditResult, type SelectionTargets,
} from '../../../shared/parts/directEdit.js';
import { BOX_SIDE_SLOTS, SHEET_SIDE_SLOTS, buildAuthoredGeometry, buildSolidGeometry } from '../../../shared/parts/geometry.js';
import { handleForGeometryFace, partHandles, type Handle } from '../../../shared/parts/handles.js';
import {
  addGeometryOutline, addGeometryRect, geometryBodyBounds, geometryDrawableCount, geometryExtrudePreview,
  geometryFaceBoundaryCandidates, geometryFaceLoop, geometryHandles, geometryInferenceCandidates,
  geometryPickSolids, moveGeometrySelection, pushPullGeometryFace, rotateGeometrySelection,
  splitGeometryBodyAt, splitGeometryFaceByPolyline, usesEditableGeometry,
} from '../../../shared/parts/modelGeometry/designerBridge.js';
import { pushPullGeometryFaceWithKernel, splitGeometryBodyAtWithKernel } from '../../../shared/parts/modelGeometry/solidcoreBridge.js';
import { getSolidcoreWorkerKernel } from '../../kernel/solidcoreClient.js';
import {
  AXIS_COLORS, AXIS_LABELS, AXIS_VECTORS, SNAP_LABELS, angleAbout, axisOf, closeToLoopStart, inferenceCandidates,
  pointOnAxis, rayPlane, sketchCornerPoints, sketchLoopCandidates, snapAlongAxis, snapAngle, snapPoint,
  type AxisName, type InferenceCandidates, type Ray, type Snap,
} from '../../../shared/parts/inference.js';
import { add, boundsOf, cross, dot, length, normalize, quatAxes, rotate, scale, sub, type RigidTransform, type Vec3 } from '../../../shared/parts/math.js';
import { solidFace, solidVertices, type ResolvedPart, type ResolvedSolid } from '../../../shared/parts/resolve.js';
import type { StageBounds } from '../../stage/cameraFraming.js';
import { stageMaterials } from '../../stage/stageAssets.js';
import { StageCanvas, startsCameraGesture, type StageCameraMemory } from '../../stage/StageCanvas.js';
import { deleteSelection, type DesignerSelection } from '../draft.js';
import { outlineOnPlate, outlinePushThrough } from '../faceSketchView.js';
import { resolvedGeometryKey } from '../geometryCache.js';
import { sameSelection, solidSelection } from '../views.js';
import {
  arcBulgeFromCursor, arcSegmentPoints, axisFromArrowKey, circlePreviewPoints, drawingPlaneLockLabel,
  drawingPlaneNormal, isPolygonSideCount, planeAxes, regularPolygonPoints, squareLockedExtents,
} from './drawHelpers.js';
import { moveEdit as rigidMove, pushPullNewBodyPreview, pushPullPreviewScale, rotateEdit as rigidRotate } from './selectionEdit.js';
import { isTypingTarget, MODEL_TOOLS, TOUCH_TOOL_HINTS, type ModelMessage, type ModelToolId } from './tools.js';

const MM = 0.001;
const FALLBACK_COLOR = '#c9cfd2';
const SNAP_PIXELS = 10;
/** Marquee / accidental-drag threshold. */
const CLICK_PIXELS = 4;
/** First click of a two-click tool: Ctrl+click is twitchy; 4 px silently dropped too many face picks. */
const TOOL_CLICK_PIXELS = 16;
const HIGHLIGHT = '#e59a2f';

/**
 * Ctrl+Neu needs a face handle. Exact side if we hit one; otherwise the face looking at the
 * camera (thin Tischplatte rims often raycast as `edge` even when the user aimed at the top).
 */
function handleForNewBody(
  handles: readonly Handle[],
  solidId: string,
  side: PartFaceSide,
  towardCamera: Vec3,
  point?: Vec3,
): Handle | undefined {
  const faces = handles.filter(item => item.solid === solidId && item.kind === 'face');
  const exact = faces.filter(item => item.side === side);
  if (exact.length === 1) return exact[0];
  // Geometry faces all use side `front`; pick the face whose centre is nearest the hit.
  if (exact.length > 1 && point) {
    return exact.reduce((best, item) =>
      (length(sub(item.position, point)) < length(sub(best.position, point)) ? item : best));
  }
  if (exact.length > 1) {
    return exact.reduce((best, item) =>
      (dot(item.axis, towardCamera) > dot(best.axis, towardCamera) ? item : best));
  }
  if (!faces.length) return undefined;
  return faces.reduce((best, item) =>
    (dot(item.axis, towardCamera) > dot(best.axis, towardCamera) ? item : best));
}

function geometryFaceIdOf(handle: Handle): string | undefined {
  return handle.name.startsWith('face:') ? handle.name.slice('face:'.length) : undefined;
}

const SIDE_OF_SLOT: Record<'box' | 'sheet', readonly PartFaceSide[]> = {
  box: Object.entries(BOX_SIDE_SLOTS).sort((a, b) => a[1] - b[1]).map(([side]) => side as PartFaceSide),
  sheet: Object.entries(SHEET_SIDE_SLOTS).sort((a, b) => a[1] - b[1]).map(([side]) => side as PartFaceSide),
};

export type ModelEdit = { definition: PartDefinition; select?: DesignerSelection | null; label: string };

/** What the value box shows and what typing into it changes. */
export type ValueReadout = { label: string; value?: string };

export type ToolController = {
  isActive: () => boolean;
  cancel(): boolean;
  /** Applies typed values to the running operation, else to the last one. Returns an error text, or nothing on success. */
  applyValue(values: number[]): string | undefined;
};

export type ModelCanvasProps = {
  workspaceId: string;
  assets: readonly Asset[];
  definition: PartDefinition;
  resolved: ResolvedPart | undefined;
  /** Surrounding part when a child is edited in place: drawn dimmed, not editable. */
  surrounding?: { resolved: ResolvedPart; hide: (solid: ResolvedSolid) => boolean };
  /** Placement of the edited model in the surrounding part. */
  frame?: RigidTransform;
  materials: readonly PartMaterial[];
  selection: DesignerSelection | undefined;
  multi: readonly string[];
  tool: ModelToolId;
  readOnly: boolean;
  workbench?: boolean;
  frameBounds: StageBounds;
  frameRevision: number;
  cameraMemory?: StageCameraMemory;
  label: string;
  controller: MutableRefObject<ToolController | null>;
  onSelect: (selection: DesignerSelection | undefined, mode: 'replace' | 'add' | 'toggle') => void;
  /** Replaces the selection with every body or group key inside a selection window. */
  onSelectMany: (keys: string[]) => void;
  onEnterChild: (key: string) => void;
  onPreview: (definition: PartDefinition) => void;
  /** `amend`: replaces the last committed step instead of adding one (typed values after a gesture). */
  onCommit: (edit: ModelEdit, amend: boolean) => void;
  onCancel: () => void;
  onStatus: (message: ModelMessage | undefined) => void;
  onReadout: (readout: ValueReadout | undefined) => void;
  onDimension: (handle: Handle) => void;
  onInteract: (solid: ResolvedSolid) => void;
  onPaintFace?: (target: { bodyKey: string; side?: PartFaceSide; faceId?: string; wholeBody: boolean }) => void;
  defaultMaterials: { box: string; sheet: string };
  /** Variante the 3D hole tool should bind to, when the part has named variants. */
  activeVariant?: string;
};

const vec = (v: Vector3): Vec3 => ({ x: v.x, y: v.y, z: v.z });
const three = (v: Vec3) => new Vector3(v.x, v.y, v.z);
const formatMm = (value: number) => `${Math.round(value * 10) / 10}`.replace('.', ',');
const childKeyOf = (solid: ResolvedSolid) => solid.path[0]?.replace(/\[.*$/, '');

/**
 * Side slot of the hit triangle. three.js reports material index 0 for every face of a mesh with
 * a single material, so the slot comes from the geometry group that holds the triangle.
 */
function groupSlot(hit: Intersection): number {
  const geometry = (hit.object as Object3D & { geometry?: BufferGeometry }).geometry;
  const position = (hit.faceIndex ?? -1) * 3;
  const group = geometry?.groups.find(item => position >= item.start && position < item.start + item.count);
  return group?.materialIndex ?? hit.face?.materialIndex ?? 0;
}

/** Solids that belong to one selection; a child's key selects all its solids. */
function selectedSolidIds(resolved: ResolvedPart | undefined, selection: DesignerSelection | undefined, multi: readonly string[]): Set<string> {
  const ids = new Set<string>();
  if (!resolved) return ids;
  for (const solid of resolved.solids) {
    if (selection && sameSelection(solidSelection(solid), selection)) ids.add(solid.id);
    else if (!solid.path.length && multi.includes(solid.body)) ids.add(solid.id);
  }
  return ids;
}

class CanvasBoundary extends Component<{ children: ReactNode; resetKey: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) {
    console.error('Designer 3D canvas failed', error);
  }
  componentDidUpdate(prev: Readonly<{ resetKey: string }>) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  render() {
    return this.state.failed
      ? <p className="muted designer-preview-failed" role="status">Die 3D-Ansicht ist in diesem Browser nicht verfügbar. Formeln, Optionen und die Ansichten darunter bleiben nutzbar.</p>
      : this.props.children;
  }
}

type Marquee = { x: number; y: number; w: number; h: number; crossing: boolean };

/** The Designer's modelling view: the part on the stage canvas, picked, drawn and edited with the tools. */
export function ModelCanvas(props: ModelCanvasProps) {
  const { resolved, frameBounds } = props;
  const container = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  // Marquee must live outside the R3F tree: createPortal(<div/>) from ModelScene makes Fiber treat Div as a THREE type.
  const [marquee, setMarquee] = useState<Marquee | undefined>();
  const camera = useMemo(() => ({ mode: 'frame' as const, bounds: frameBounds }), [frameBounds]);
  const geometryKey = useMemo(() => resolved ? resolvedGeometryKey(resolved) : '', [resolved]);
  const drawable = usesEditableGeometry(props.definition)
    ? geometryDrawableCount(props.definition)
    : (resolved?.solids.length ?? 0);
  const bounds = (resolved?.solids.length || resolved?.placementMesh)
    ? [resolved!.bounds.min.x, resolved!.bounds.min.y, resolved!.bounds.min.z, resolved!.bounds.max.x, resolved!.bounds.max.y, resolved!.bounds.max.z]
      .map(value => Math.round(value * 10) / 10).join(',')
    : '';
  const selectedBounds = useMemo(() => {
    if (!resolved) return '';
    if (usesEditableGeometry(props.definition) && resolved.placementMesh) {
      const { min, max } = resolved.bounds;
      return [min.x, min.y, min.z, max.x, max.y, max.z].map(value => Math.round(value * 10) / 10).join(',');
    }
    const ids = selectedSolidIds(resolved, props.selection, props.multi);
    const vertices = resolved.solids.filter(solid => ids.has(solid.id)).flatMap(solidVertices);
    if (!vertices.length) return '';
    const { min, max } = boundsOf(vertices);
    return [min.x, min.y, min.z, max.x, max.y, max.z].map(value => Math.round(value * 10) / 10).join(',');
  }, [resolved, props.definition, props.selection, props.multi]);
  return <div ref={container} className={`designer-preview model-canvas tool-${props.tool}`} data-testid="designer-preview"
    data-solids={drawable} data-geometry={geometryKey} data-bounds={bounds} data-selected-bounds={selectedBounds}
    data-tool={props.tool} data-handles="[]">
    <CanvasBoundary resetKey={`${geometryKey}:${props.tool}`}>
      <div className="designer-canvas"><StageCanvas aria-label={props.label} theme="studio" quality="simple" bounds={frameBounds} camera={camera}
        cameraRevision={props.frameRevision} cameraMemory={props.cameraMemory} controls={{ buttons: 'editor' }} ground="none">
        <ModelScene {...props} container={container} overlay={overlay} onMarquee={setMarquee} />
      </StageCanvas>
      <div ref={overlay} className="model-overlay">
        {marquee && <div className={marquee.crossing ? 'model-marquee crossing' : 'model-marquee'} data-testid="designer-marquee"
          style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
      </div>
      </div>
    </CanvasBoundary>
  </div>;
}

type Hover = {
  solid?: string;
  face?: { solid: ResolvedSolid; side: PartFaceSide; edge?: Handle };
  /** Geometry face id under the cursor or being pushed/pulled. */
  geometryFace?: string;
  locked?: string;
};

type Overlay = {
  snap?: Snap;
  lines?: { points: Vec3[]; color: string; dashed?: boolean; width?: number }[];
  label?: { at: Vec3; text: string; locked?: boolean };
  pivot?: Vec3;
};

type Drag =
  | { kind: 'move'; targets: SelectionTargets; previewIds: Set<string>; start: Vec3; startDefinition: PartDefinition; startResolved: ResolvedPart; candidates: InferenceCandidates; axis?: AxisName; shiftLocked?: boolean; delta: Vec3; moved: boolean; pointer: { x: number; y: number }; exclude: Set<string>; copy: boolean }
  | { kind: 'rotate'; targets: SelectionTargets; previewIds: Set<string>; phase: 'from' | 'to'; pivot: Vec3; axis: Vec3; home: Vec3; from: Vec3; startDefinition: PartDefinition; startResolved: ResolvedPart; candidates: InferenceCandidates; angle: number; moved: boolean; pointer: { x: number; y: number }; copy: boolean }
  | { kind: 'pushpull'; handle: Handle; origin: Vec3; startDefinition: PartDefinition; startResolved: ResolvedPart; candidates: InferenceCandidates; plane: { origin: Vec3; normal: Vec3 }; delta: number; moved: boolean; pointer: { x: number; y: number }; copy: boolean }
  | { kind: 'window'; x0: number; y0: number; x1: number; y1: number };

type Draw =
  | { kind: 'rect'; anchor: Vec3; normal: Vec3; u: Vec3; homeNormal: Vec3; planeLock?: AxisName; opposite?: Vec3; square?: boolean; hostFaceId?: string; hostSheetBody?: string }
  | { kind: 'circle'; centre: Vec3; normal: Vec3; homeNormal: Vec3; planeLock?: AxisName; cursor?: Vec3; segments?: number; hostFaceId?: string; hostSheetBody?: string }
  | { kind: 'ngon'; centre: Vec3; normal: Vec3; homeNormal: Vec3; planeLock?: AxisName; sides: number; cursor?: Vec3; hostFaceId?: string; hostSheetBody?: string }
  | {
    kind: 'line'; normal: Vec3; homeNormal: Vec3; planeLock?: AxisName;
    points: Vec3[]; segmentSizes: number[]; segment: 'line' | 'arc';
    arcEnd?: Vec3; arcCloses?: boolean; cursor?: Vec3; hostFaceId?: string; hostSheetBody?: string;
    /** Soft axis under the pointer, or sticky after Umschalt (like Verschieben). */
    axis?: AxisName; shiftLocked?: boolean;
  }
  | {
    kind: 'split'; body: string; axis: Vec3; index: 0 | 1 | 2; option: number; options: SplitAxisOption[];
    center: Vec3; min: number; max: number; cut: number;
    u: Vec3; v: Vec3; halfU: number; halfV: number;
  }
  | { kind: 'tape'; from: Vec3; cursor?: Vec3; done?: boolean };

/** What the value box changes after a gesture ended: the step is redone from its start with the typed value. */
type LastStep =
  | { kind: 'move'; target: Drag & { kind: 'move' }; direction: Vec3 }
  | { kind: 'rotate'; target: Drag & { kind: 'rotate' } }
  | { kind: 'pushpull'; target: Drag & { kind: 'pushpull' } }
  | { kind: 'rect'; startDefinition: PartDefinition; draw: Draw & { kind: 'rect' }; key: string }
  | { kind: 'circle'; startDefinition: PartDefinition; draw: Draw & { kind: 'circle' }; radius: number; key: string }
  | { kind: 'ngon'; startDefinition: PartDefinition; draw: Draw & { kind: 'ngon' }; radius: number; key: string }
/** The part axis a face normal stands on, or the floor normal for a slanted face. */
function drawingNormal(normal: Vec3 | undefined): Vec3 {
  const axis = normal && axisOf(normal, 0.999);
  if (!axis || !normal) return { x: 0, y: 1, z: 0 };
  const sign = Math.sign(dot(normal, AXIS_VECTORS[axis]));
  return scale(AXIS_VECTORS[axis], sign || 1);
}

/** Body face under the pointer — drawing here imprints an opening region. */
function hostFaceForDraw(definition: PartDefinition, faceId: string | undefined): string | undefined {
  if (!faceId || !definition.geometry) return undefined;
  const face = definition.geometry.faces.find(item => item.id === faceId);
  if (!face || face.role !== 'face') return undefined;
  if (!definition.geometry.bodies.some(body => body.faceIds.includes(faceId))) return undefined;
  return faceId;
}

/** Formula sheet under the pointer. Drawing here stays an outline until push/pull goes through it. */
function formulaSheetHost(
  solid: ResolvedSolid | undefined, side: string | undefined, locked: boolean, hostFaceId: string | undefined,
): string | undefined {
  if (locked || hostFaceId || solid?.kind !== 'sheet' || solid.path.length > 0) return undefined;
  if (side !== 'front' && side !== 'back') return undefined;
  return solid.body;
}

/** A 1 mm mark on the plate, so the drawn loop reads as an outline rather than a second board. */
function asPlateOutline(definition: PartDefinition, key: string, host: string | undefined, geometry: boolean): PartDefinition {
  if (!host || geometry) return definition;
  return {
    ...definition,
    bodies: definition.bodies.map(body => body.key === key && body.kind === 'sheet' ? { ...body, thickness: 1 } : body),
  };
}

const PLATE_OUTLINE = ['Profile on the face. Push the profile through to cut an opening.', 'Umriss auf der Fläche. Drücken/Ziehen nach hinten schneidet die Öffnung.'] as const;

/** How far a push/pull has travelled into the plate under an outline sheet. */
function plateTravel(resolved: ResolvedPart, handle: Handle, delta: number): { placed: boolean; ready: boolean; into: boolean; remain: number } {
  const solid = resolved.solids.find(item => item.id === handle.solid);
  if (solid?.kind !== 'sheet') return { placed: false, ready: false, into: false, remain: 0 };
  const found = outlineOnPlate(resolved, solid);
  if (!found) return { placed: false, ready: false, into: false, remain: 0 };
  const travel = delta * dot(normalize(handle.axis), found.into);
  return { placed: true, ready: travel >= found.through - 0.5, into: travel > 0.5, remain: found.through - travel };
}

function faceNormalOf(definition: PartDefinition, faceId: string | undefined): Vec3 | undefined {
  if (!faceId || !definition.geometry) return undefined;
  const face = definition.geometry.faces.find(item => item.id === faceId);
  return face ? { ...face.normal } : undefined;
}

type SplitAxisOption = { index: 0 | 1 | 2; axis: Vec3; label: string };

function solidSplitSize(solid: Extract<ResolvedSolid, { kind: 'box' | 'sheet' }>): readonly [number, number, number] {
  if (solid.kind === 'box') return [solid.size.x, solid.size.y, solid.size.z];
  const xs = solid.outline.map(p => p.x), ys = solid.outline.map(p => p.y);
  return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), solid.thickness];
}

/** Cut axes the Teilen tool may use: three for a box, two in-plane for a sheet (never thickness). */
function splitAxisOptions(solid: Extract<ResolvedSolid, { kind: 'box' | 'sheet' }>): SplitAxisOption[] {
  const axes = quatAxes(solid.rotation);
  const size = solidSplitSize(solid);
  const labels = solid.kind === 'box'
    ? ['Breite (X)', 'Höhe (Y)', 'Tiefe (Z)']
    : ['Breite in der Fläche', 'Höhe in der Fläche', 'Stärke (Dicke)'];
  // Sheets: include thickness so a pulled-up “Würfel” can be split in its tall direction too.
  return ([0, 1, 2] as const).filter(i => size[i]! >= 2).map(i => ({
    index: i,
    axis: i === 0 ? axes.x : i === 1 ? axes.y : axes.z,
    label: labels[i]!,
  }));
}

function splitDraftFromOption(
  solid: Extract<ResolvedSolid, { kind: 'box' | 'sheet' }>,
  options: SplitAxisOption[],
  optionIndex: number,
  cut = 0,
): Draw & { kind: 'split' } {
  const option = options[((optionIndex % options.length) + options.length) % options.length]!;
  const axes = quatAxes(solid.rotation);
  const size = solidSplitSize(solid);
  const extent = size[option.index]!;
  const center = solid.kind === 'box'
    ? solid.center
    : add(solid.origin, rotate(solid.rotation, {
      x: (Math.min(...solid.outline.map(p => p.x)) + Math.max(...solid.outline.map(p => p.x))) / 2,
      y: (Math.min(...solid.outline.map(p => p.y)) + Math.max(...solid.outline.map(p => p.y))) / 2,
      z: solid.thickness / 2,
    }));
  const half = extent / 2;
  const others = ([0, 1, 2] as const).filter(i => i !== option.index) as [0 | 1 | 2, 0 | 1 | 2];
  const axisOfIndex = (i: 0 | 1 | 2) => (i === 0 ? axes.x : i === 1 ? axes.y : axes.z);
  const clamped = Math.min(half - 1, Math.max(-half + 1, cut));
  return {
    kind: 'split', body: solid.body, axis: option.axis, index: option.index,
    option: options.indexOf(option), options, center,
    min: -half, max: half, cut: clamped,
    u: axisOfIndex(others[0]), v: axisOfIndex(others[1]),
    halfU: size[others[0]]! / 2, halfV: size[others[1]]! / 2,
  };
}

/** Draft for the Teilen tool: cut plane through `solid`; `preferred` picks the nearest valid axis. */
function splitDraft(solid: ResolvedSolid, preferred: Vec3): (Draw & { kind: 'split' }) | { error: string } {
  if (solid.path.length) return { error: 'Gruppe mit Doppelklick öffnen, um zu teilen.' };
  if (solid.kind !== 'box' && solid.kind !== 'sheet') {
    return { error: 'Nur Quader und rechteckige Platten lassen sich teilen.' };
  }
  const options = splitAxisOptions(solid);
  if (!options.length) return { error: 'Der Körper ist zu dünn zum Teilen.' };
  const n = normalize(preferred);
  let best = 0;
  let bestScore = -1;
  options.forEach((option, index) => {
    const score = Math.abs(dot(n, option.axis));
    if (score > bestScore) { bestScore = score; best = index; }
  });
  return splitDraftFromOption(solid, options, best);
}

/** Teilen draft for editable geometry: uses the body's real AABB (not the 1 mm pick stub). */
function geometrySplitDraft(
  definition: PartDefinition,
  bodyId: string,
  preferred: Vec3,
  optionIndex?: number,
  cut = 0,
): (Draw & { kind: 'split' }) | { error: string } {
  const bounds = geometryBodyBounds(definition, bodyId);
  if (!bounds) return { error: 'Körper nicht gefunden.' };
  const size = [bounds.size.x, bounds.size.y, bounds.size.z] as const;
  const labels = ['Breite (X)', 'Höhe (Y)', 'Tiefe (Z)'] as const;
  const options: SplitAxisOption[] = ([0, 1, 2] as const)
    .filter(i => size[i]! >= 2)
    .map(i => ({
      index: i,
      axis: i === 0 ? { x: 1, y: 0, z: 0 } : i === 1 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 },
      label: labels[i]!,
    }));
  if (!options.length) return { error: 'Der Körper ist zu dünn zum Teilen.' };
  let best = 0;
  if (optionIndex !== undefined) {
    best = ((optionIndex % options.length) + options.length) % options.length;
  } else {
    const n = normalize(preferred);
    let bestScore = -1;
    options.forEach((option, index) => {
      const score = Math.abs(dot(n, option.axis));
      if (score > bestScore) { bestScore = score; best = index; }
    });
  }
  const option = options[best]!;
  const extent = size[option.index]!;
  const half = extent / 2;
  const others = ([0, 1, 2] as const).filter(i => i !== option.index) as [0 | 1 | 2, 0 | 1 | 2];
  const axisOfIndex = (i: 0 | 1 | 2): Vec3 =>
    (i === 0 ? { x: 1, y: 0, z: 0 } : i === 1 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 });
  const clamped = Math.min(half - 1, Math.max(-half + 1, cut));
  return {
    kind: 'split', body: bodyId, axis: option.axis, index: option.index,
    option: best, options, center: bounds.center,
    min: -half, max: half, cut: clamped,
    u: axisOfIndex(others[0]), v: axisOfIndex(others[1]),
    halfU: size[others[0]]! / 2, halfV: size[others[1]]! / 2,
  };
}

function mergeInference(a: InferenceCandidates, b: InferenceCandidates): InferenceCandidates {
  return { points: [...a.points, ...b.points], edges: [...a.edges, ...b.edges] };
}

function splitStatus(sketch: Draw & { kind: 'split' }): string {
  const current = sketch.options[sketch.option]!;
  return `Schnitt: ${current.label} (${sketch.option + 1}/${sketch.options.length}). Pfeiltasten wechseln. Lage klicken oder Abstand eintippen.`;
}

function splitPlanePoints(sketch: Draw & { kind: 'split' }): Vec3[] {
  const o = add(sketch.center, scale(sketch.axis, sketch.cut));
  const a = add(o, add(scale(sketch.u, -sketch.halfU), scale(sketch.v, -sketch.halfV)));
  const b = add(o, add(scale(sketch.u, sketch.halfU), scale(sketch.v, -sketch.halfV)));
  const c = add(o, add(scale(sketch.u, sketch.halfU), scale(sketch.v, sketch.halfV)));
  const d = add(o, add(scale(sketch.u, -sketch.halfU), scale(sketch.v, sketch.halfV)));
  return [a, b, c, d, a];
}

function faceLoop(solid: ResolvedSolid, side: PartFaceSide): Vec3[] | undefined {
  const plane = solidFace(solid, side)?.plane;
  if (!plane) return undefined;
  const lift = scale(plane.normal, 0.6);
  const points = plane.outline.map(point => add(add(plane.origin, add(scale(plane.u, point.x), scale(plane.v, point.y))), lift));
  return [...points, points[0]!];
}

/**
 * `overlay` holds the labels: drei's Html removes its elements on unmount, which fails when they
 * sit in a node React has already torn down.
 */
function ModelScene(props: ModelCanvasProps & {
  container: MutableRefObject<HTMLDivElement | null>;
  overlay: MutableRefObject<HTMLDivElement | null>;
  onMarquee: (marquee: Marquee | undefined) => void;
}) {
  const { resolved, definition, selection, multi, tool, readOnly, surrounding, frame, materials } = props;
  const gl = useThree(state => state.gl);
  const cameraObject = useThree(state => state.camera);
  const controls = useThree(state => state.controls) as ({ enabled: boolean } | null);
  const invalidate = useThree(state => state.invalidate);
  const size = useThree(state => state.size);
  const model = useRef<Group>(null);
  const [hover, setHover] = useState<Hover>({});
  const [overlay, setOverlay] = useState<Overlay>({});
  const latest = useRef(props); latest.current = props;
  const drag = useRef<Drag | undefined>(undefined);
  const draw = useRef<Draw | undefined>(undefined);
  const last = useRef<LastStep | undefined>(undefined);
  const lastClick = useRef<{ time: number; solid?: string }>({ time: 0 });
  const lastPushPull = useRef<number | undefined>(undefined);
  /** Vieleck side count for the next centre→radius gesture (default 6). */
  const polygonSides = useRef(6);
  /**
   * Arrow-key plane lock before the first click (“draw in the air”).
   * Cleared when the sketch ends or the tool changes.
   */
  const pendingPlaneLock = useRef<AxisName | undefined>(undefined);
  const hoverRef = useRef<Hover>({});
  const meshes = useRef(new Map<string, Object3D>());
  const previewing = useRef<Set<string>>(new Set());

  const handles = useMemo(() => {
    if (usesEditableGeometry(definition)) return geometryHandles(definition);
    return resolved ? partHandles(definition, resolved) : [];
  }, [definition, resolved]);
  const selectedIds = useMemo(() => {
    const ids = selectedSolidIds(resolved, selection, multi);
    if (usesEditableGeometry(definition)) {
      if (selection?.kind === 'body') ids.add(selection.key);
      for (const key of multi) ids.add(key);
    }
    return ids;
  }, [definition, resolved, selection, multi]);
  const handlesRef = useRef(handles); handlesRef.current = handles;
  const view = useRef({ cameraObject, size, controls, invalidate });
  view.current = { cameraObject, size, controls, invalidate };
  const previewMatrix = useRef<{ ids: ReadonlySet<string>; matrix: Matrix4 } | null>(null);
  const frameMatrix = useMemo(() => {
    const matrix = new Matrix4();
    if (frame) {
      matrix.compose(three(frame.translation), new Quaternion(frame.rotation.x, frame.rotation.y, frame.rotation.z, frame.rotation.w), new Vector3(1, 1, 1));
    }
    return matrix;
  }, [frame]);

  // A new tool starts clean.
  useEffect(() => {
    draw.current = undefined;
    pendingPlaneLock.current = undefined;
    setOverlay({});
    latest.current.onReadout(undefined);
  }, [tool]);
  const touchControls = useTouchControls();
  useEffect(() => {
    latest.current.onStatus(touchControls ? TOUCH_TOOL_HINTS[tool] : MODEL_TOOLS.find(item => item.id === tool)?.hint);
  }, [tool, touchControls]);
  // Model-frame helpers.
  const toLocal = (point: Vector3) => model.current ? vec(model.current.worldToLocal(point.clone())) : vec(point);
  const toWorld = (point: Vec3) => model.current ? model.current.localToWorld(three(point)) : three(point);

  function rayAt(clientX: number, clientY: number): { ray: Ray; raycaster: Raycaster } {
    const rect = gl.domElement.getBoundingClientRect();
    const ndc = new Vector2((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1);
    const raycaster = new Raycaster();
    raycaster.setFromCamera(ndc, view.current.cameraObject);
    const origin = toLocal(raycaster.ray.origin);
    const ahead = toLocal(raycaster.ray.origin.clone().add(raycaster.ray.direction));
    return { ray: { origin, direction: normalize(sub(ahead, origin)) }, raycaster };
  }

  function pick(clientX: number, clientY: number, exclude?: ReadonlySet<string>) {
    const { ray, raycaster } = rayAt(clientX, clientY);
    const objects = [...meshes.current.values()];
    const hits: Intersection[] = raycaster.intersectObjects(objects, true);
    for (const hit of hits) {
      const id = (hit.object.userData.solidId ?? hit.object.parent?.userData.solidId) as string | undefined;
      if (!id || exclude?.has(id) || !hit.face) continue;
      if (usesEditableGeometry(latest.current.definition)) {
        const faceId = (hit.object.userData.faceId ?? hit.object.parent?.userData.faceId) as string | undefined;
        const solid = {
          id, path: [] as string[], body: id, index: [] as number[],
          part: { id: latest.current.definition.id, revision: latest.current.definition.revision },
          material: 'geometry', kind: 'box' as const,
          center: toLocal(hit.point), size: { x: 1, y: 1, z: 1 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
        };
        return {
          solid, side: 'front' as PartFaceSide, point: toLocal(hit.point), normal: vec(hit.face.normal), ray,
          ...(faceId ? { faceId } : {}),
        };
      }
      const solid = latest.current.resolved?.solids.find(item => item.id === id);
      if (!solid) continue;
      const slots = SIDE_OF_SLOT[solid.kind === 'sheet' ? 'sheet' : 'box'];
      const side = slots[groupSlot(hit)] ?? 'all';
      return { solid, side, point: toLocal(hit.point), normal: vec(hit.face.normal), ray, faceId: undefined as string | undefined };
    }
    return { ray, faceId: undefined as string | undefined };
  }

  /** Millimetres one screen pixel spans at a model point. */
  function pixelMm(point: Vec3): number {
    const { cameraObject: cam, size: viewport } = view.current;
    const world = toWorld(point);
    let span: number;
    if (cam instanceof OrthographicCamera) span = (cam.top - cam.bottom) / cam.zoom / viewport.height;
    else {
      const distance = cam.position.distanceTo(world);
      const fov = (cam as PerspectiveCamera).fov ?? 45;
      span = 2 * distance * Math.tan(fov * Math.PI / 360) / viewport.height;
    }
    return span / MM;
  }

  function screenOf(point: Vec3): { x: number; y: number } {
    const rect = gl.domElement.getBoundingClientRect();
    const ndc = toWorld(point).project(view.current.cameraObject);
    return { x: rect.left + (ndc.x + 1) / 2 * rect.width, y: rect.top + (1 - ndc.y) / 2 * rect.height };
  }

  /** Pixels from the canvas's top-left corner, so the readout stays right when the page scrolls without a redraw. */
  function canvasOf(point: Vec3): { x: number; y: number } {
    const { width, height } = gl.domElement.getBoundingClientRect();
    const ndc = toWorld(point).project(view.current.cameraObject);
    return { x: (ndc.x + 1) / 2 * width, y: (1 - ndc.y) / 2 * height };
  }

  function solidIdsForTargets(part: ResolvedPart, targets: SelectionTargets): Set<string> {
    const ids = new Set<string>();
    if (usesEditableGeometry(latest.current.definition)) {
      const doc = latest.current.definition.geometry;
      for (const bodyId of targets.bodies) {
        const body = doc?.bodies.find(item => item.id === bodyId);
        if (!body) { ids.add(bodyId); continue; }
        for (const faceId of body.faceIds) ids.add(faceId);
        for (const face of doc?.faces ?? []) {
          if (face.role === 'region' && face.parentFaceId && body.faceIds.includes(face.parentFaceId)) {
            ids.add(face.id);
          }
        }
      }
      return ids;
    }
    for (const solid of part.solids) {
      const child = childKeyOf(solid);
      if (child && targets.children.includes(child)) ids.add(solid.id);
      else if (!solid.path.length && targets.bodies.includes(solid.body)) ids.add(solid.id);
    }
    return ids;
  }

  function clearMeshPreview() {
    previewMatrix.current = null;
    for (const id of previewing.current) {
      const object = meshes.current.get(id);
      if (!object) continue;
      object.matrix.identity();
      object.matrixAutoUpdate = true;
      object.updateMatrixWorld(true);
    }
    previewing.current.clear();
    view.current.invalidate();
  }

  function applyMeshPreview(ids: ReadonlySet<string>, matrix: Matrix4) {
    for (const id of previewing.current) {
      if (ids.has(id)) continue;
      const object = meshes.current.get(id);
      if (!object) continue;
      object.matrix.identity();
      object.matrixAutoUpdate = true;
    }
    previewing.current = new Set(ids);
    previewMatrix.current = { ids, matrix: matrix.clone() };
    for (const id of ids) {
      const object = meshes.current.get(id);
      if (!object) continue;
      object.matrixAutoUpdate = false;
      object.matrix.copy(matrix);
      object.updateMatrixWorld(true);
    }
    view.current.invalidate();
  }

  function movePreviewMatrix(delta: Vec3) {
    return new Matrix4().makeTranslation(delta.x, delta.y, delta.z);
  }

  function rotatePreviewMatrix(axis: Vec3, degrees: number, pivot: Vec3) {
    const quaternion = new Quaternion().setFromAxisAngle(three(normalize(axis)), degrees * Math.PI / 180);
    return new Matrix4()
      .makeTranslation(pivot.x, pivot.y, pivot.z)
      .multiply(new Matrix4().makeRotationFromQuaternion(quaternion))
      .multiply(new Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
  }

  /** Scale along an arbitrary axis about `pivot` (push/pull live preview). */
  function scaleAlongAxisMatrix(axis: Vec3, factor: number, pivot: Vec3) {
    const n = normalize(axis);
    const f = factor - 1;
    const stretch = new Matrix4().set(
      1 + f * n.x * n.x, f * n.x * n.y, f * n.x * n.z, 0,
      f * n.y * n.x, 1 + f * n.y * n.y, f * n.y * n.z, 0,
      f * n.z * n.x, f * n.z * n.y, 1 + f * n.z * n.z, 0,
      0, 0, 0, 1,
    );
    return new Matrix4()
      .makeTranslation(pivot.x, pivot.y, pivot.z)
      .multiply(stretch)
      .multiply(new Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
  }

  function updateHover(next: Hover) {
    const prev = hoverRef.current;
    if (
      prev.solid === next.solid
      && prev.geometryFace === next.geometryFace
      && prev.locked === next.locked
      && prev.face?.side === next.face?.side
      && prev.face?.solid.id === next.face?.solid.id
      && prev.face?.edge?.id === next.face?.edge?.id
    ) return;
    hoverRef.current = next;
    setHover(next);
  }

  // Readout of projected handle points for browser tests, refreshed with every drawn frame.
  const readout = useRef('');
  useFrame(() => {
    const preview = previewMatrix.current;
    if (preview) {
      for (const id of preview.ids) {
        const object = meshes.current.get(id);
        if (!object) continue;
        object.matrixAutoUpdate = false;
        object.matrix.copy(preview.matrix);
      }
    }
    const element = props.container.current;
    if (!element || !model.current) return;
    const points: { id: string; x: number; y: number }[] = [];
    const reference: [string, Vec3][] = [
      ['origin', { x: 0, y: 0, z: 0 }], ['ground-x', { x: 1000, y: 0, z: 0 }], ['ground-z', { x: 0, y: 0, z: 1000 }], ['ground-xz', { x: 1000, y: 0, z: 1000 }],
    ];
    for (const [id, point] of reference) points.push({ id, ...canvasOf(point) });
    for (const handle of handles) {
      if (!selectedIds.has(handle.solid) || handle.kind === 'rotation') continue;
      points.push({ id: handle.id, ...canvasOf(handle.position) });
    }
    const text = JSON.stringify(points.map(point => ({ id: point.id, x: Math.round(point.x * 10) / 10, y: Math.round(point.y * 10) / 10 })));
    if (text !== readout.current) {
      readout.current = text;
      element.dataset.handles = text;
    }
  });

  function moveEdit(state: Drag & { kind: 'move' }, delta: Vec3, copy = state.copy): EditResult {
    if (usesEditableGeometry(state.startDefinition)) {
      if (copy) return { ok: false, reason: 'invalid', message: 'Kopieren beim Verschieben gibt es für Geometrie-Körper noch nicht.' };
      const moved = moveGeometrySelection(state.startDefinition, state.targets.bodies, delta);
      if (!moved.ok) return { ok: false, reason: moved.reason, message: moved.message };
      return { ok: true, definition: moved.definition, parameters: moved.parameters };
    }
    return rigidMove(state.startDefinition, state.startResolved, state.targets, delta, copy);
  }
  function rotateEdit(state: Drag & { kind: 'rotate' }, angle: number, copy = state.copy): EditResult {
    if (usesEditableGeometry(state.startDefinition)) {
      if (copy) return { ok: false, reason: 'invalid', message: 'Kopieren beim Drehen gibt es für Geometrie-Körper noch nicht.' };
      const turned = rotateGeometrySelection(
        state.startDefinition, state.targets.bodies, state.axis, angle, state.pivot,
      );
      if (!turned.ok) return { ok: false, reason: turned.reason, message: turned.message };
      return { ok: true, definition: turned.definition, parameters: turned.parameters };
    }
    return rigidRotate(state.startDefinition, state.startResolved, state.targets, state.axis, angle, state.pivot, copy);
  }
  function pushPullEdit(
    definition: PartDefinition, resolved: ResolvedPart, handle: Handle, distance: number, copy: boolean,
  ): EditResult & { select?: DesignerSelection; commitLabel?: string } {
    if (usesEditableGeometry(definition)) {
      return pushPullGeometryFace(definition, handle, distance, copy);
    }
    if (!copy) {
      const cut = outlinePushThrough(definition, resolved, handle.body, handle.axis, distance, latest.current.activeVariant);
      if (cut?.ok) {
        return {
          ok: true, definition: cut.definition, parameters: [],
          select: { kind: 'body', key: cut.hostBody }, commitLabel: 'Loch · Durchzug',
        };
      }
      if (cut && !cut.ok) return { ok: false, reason: 'invalid', message: cut.message };
      const plate = plateTravel(resolved, handle, distance);
      if (plate.into && !plate.ready && handle.measure && handle.measure.value + distance <= 1e-3) {
        return {
          ok: false, reason: 'invalid',
          message: `Noch ${formatMm(Math.max(0, plate.remain))} mm durch die Platte ziehen, dann wird das Loch geschnitten.`,
        };
      }
    }
    return copy ? pushPullNewBody(definition, resolved, handle, distance) : pushPullFace(definition, resolved, handle, distance);
  }
  const moveLabel = (delta: Vec3) => `Abstand ${formatMm(length(delta))} mm`;
  const copyModifier = (event: { ctrlKey: boolean; metaKey: boolean }) => event.ctrlKey || event.metaKey;

  /** Live overlay for an in-progress Drücken/Ziehen (mesh scale or Ctrl+Neu / geometry extrude ghost). */
  function paintPushPull(state: Drag & { kind: 'pushpull' }, snap?: Snap) {
    const measure = state.handle.measure;
    const geometryMode = usesEditableGeometry(state.startDefinition);
    // Parametric sheets/boxes: refuse collapsing through zero thickness, except an outline on a
    // plate — that drag continues through the birch and becomes a hole. Geometry faces allow both
    // directions.
    const plate = !geometryMode && !state.copy ? plateTravel(state.startResolved, state.handle, state.delta) : undefined;
    const sunk = plate?.placed === true && measure !== undefined && measure.value + state.delta <= 1e-3;
    const collapses = !geometryMode && plate?.placed !== true && measure !== undefined && measure.value + state.delta <= 1e-3;
    const preview = !state.copy && !collapses && !sunk ? pushPullPreviewScale(state.handle, state.delta) : undefined;
    const valid = plate?.ready === true || (!collapses && (preview !== undefined || Math.abs(state.delta) >= 1));
    const tip = add(state.handle.position, scale(state.handle.axis, state.delta));
    const text = state.copy
      ? `Neu ${formatMm(state.delta)} mm`
      : plate?.ready
        ? 'Loslassen schneidet das Loch'
        : plate?.into
          ? `Noch ${formatMm(Math.max(0, plate.remain))} mm durch die Platte`
        : geometryMode
          ? `${measure?.label ?? 'Abstand'} ${formatMm(state.delta)} mm`
          : measure ? `${measure.label} ${formatMm(measure.value + state.delta)} mm` : `${formatMm(state.delta)} mm`;
    if (preview) applyMeshPreview(new Set([state.handle.solid]), scaleAlongAxisMatrix(preview.axis, preview.factor, preview.pivot));
    else clearMeshPreview();
    const ghostSolid = state.copy && state.handle.kind === 'face' && state.handle.side
      ? state.startResolved.solids.find(item => item.id === state.handle.solid)
      : undefined;
    const parametricGhost = ghostSolid && state.handle.side && Math.abs(state.delta) >= 1
      ? pushPullNewBodyPreview(state.handle.axis, state.delta, solidFace(ghostSolid, state.handle.side))
        .map(line => ({ ...line, color: '#286a62', dashed: true as const }))
      : [];
    const parametricSolid = !geometryMode && state.handle.kind === 'face' && state.handle.side
      ? state.startResolved.solids.find(item => item.id === state.handle.solid)
      : undefined;
    const loop = geometryMode
      ? geometryFaceLoop(state.startDefinition, state.handle)
      : (parametricSolid && state.handle.side ? faceLoop(parametricSolid, state.handle.side) : undefined);
    const faceRing = loop && loop.length >= 3
      ? [{ points: [...loop, loop[0]!], color: HIGHLIGHT, width: 3.5 }]
      : [];
    const geometryGhost = geometryMode && loop && Math.abs(state.delta) >= 1
      ? geometryExtrudePreview(loop, state.handle.axis, state.delta)
        .map(line => ({ ...line, color: '#286a62', dashed: true as const, width: 2 }))
      : [];
    const activeFace = geometryMode ? geometryFaceIdOf(state.handle) : undefined;
    updateHover({
      solid: state.handle.solid,
      ...(activeFace ? { geometryFace: activeFace } : {}),
      ...(!geometryMode && parametricSolid && state.handle.side
        ? { face: { solid: parametricSolid, side: state.handle.side } }
        : {}),
    });
    latest.current.onReadout({
      label: state.copy ? 'Neu' : (measure?.label ?? 'Abstand'),
      value: formatMm(state.copy || !measure || geometryMode ? state.delta : measure.value + state.delta),
    });
    setOverlay({
      ...(snap ? { snap } : {}),
      label: { at: tip, text, locked: !valid },
      lines: [
        ...faceRing,
        { points: [state.handle.position, tip], color: '#b77c37', dashed: true },
        ...parametricGhost,
        ...geometryGhost,
      ],
    });
  }

  /** Latch Ctrl/Meta for copy/new-body; returns false when a push/pull edge cannot become a new body. */
  function latchCopy(state: Drag & { copy: boolean }): boolean {
    if (state.copy) return true;
    if (state.kind === 'pushpull' && state.handle.kind !== 'face') {
      latest.current.onStatus(["Click a face to create a new body.", "Neuer Körper nur von einer Fläche — bitte die Fläche anklicken, nicht die Kante."]);
      return false;
    }
    state.copy = true;
    if (state.kind === 'pushpull') {
      latest.current.onStatus(["New body. Click the position or enter a distance.", "Neuer Körper: Lage anklicken oder Maß eintippen."]);
      if (state.moved) paintPushPull(state);
    }
    return true;
  }

  function cancelTool(): boolean {
    if (drag.current) { endDrag(true); return true; }
    if (!draw.current && !pendingPlaneLock.current) return false;
    draw.current = undefined;
    pendingPlaneLock.current = undefined;
    setOverlay({});
    latest.current.onStatus(undefined);
    return true;
  }

  // The value box drives the running operation, else redoes the last one with the typed value.
  useEffect(() => {
    props.controller.current = {
      isActive: () => !!(drag.current || draw.current),
      cancel: cancelTool,
      applyValue(values) {
        const current = latest.current;
        const [first = 0, second] = values;
        const running = drag.current;
        const sketch = draw.current;
        if (sketch?.kind === 'rect') {
          if (second === undefined) return 'Rechteck: Breite;Tiefe eingeben, zum Beispiel 1200;600.';
          return finishRect(sketch, first, second, false);
        }
        if (sketch?.kind === 'circle') {
          const radius = Math.abs(first);
          if (radius < 1) return 'Kreis: Radius in mm eingeben, optional Radius;Segmente.';
          const segments = second !== undefined && Number.isInteger(second) ? second : sketch.segments;
          return finishCircle(sketch, radius, segments, false);
        }
        if (sketch?.kind === 'ngon') {
          if (second !== undefined) {
            if (!isPolygonSideCount(second)) return 'Vieleck: Radius oder „Radius;Seiten“ eingeben (3–64 Seiten).';
            sketch.sides = second;
            polygonSides.current = second;
          }
          const radius = Math.abs(first);
          if (radius < 1) return 'Vieleck: Radius in mm eingeben, optional Radius;Seiten.';
          return finishNgon(sketch, radius, false);
        }
        if (current.tool === 'polygon' && !sketch && isPolygonSideCount(first) && second === undefined) {
          polygonSides.current = first;
          current.onStatus(`${first}-Eck: Mittelpunkt klicken, dann Radius.`);
          current.onReadout({ label: 'Seiten', value: `${first}` });
          return undefined;
        }
        if (sketch?.kind === 'split') {
          // Typed value = Abstand von der negativen Seite (min) entlang der Schnittachse.
          const fromMin = first;
          sketch.cut = Math.min(sketch.max - 1, Math.max(sketch.min + 1, sketch.min + fromMin));
          return finishSplit(sketch);
        }
        if (sketch?.kind === 'line' && sketch.points.length) {
          const from = sketch.points[sketch.points.length - 1]!;
          if (sketch.segment === 'arc' && sketch.arcEnd) {
            const { bulge: cur } = arcBulgeFromCursor(from, sketch.arcEnd, sketch.cursor ?? sketch.arcEnd, sketch.normal, 0);
            const sign = Math.sign(cur) || 1;
            const segs = values[1] !== undefined && Number.isInteger(values[1]) && values[1] >= 2 ? values[1] : undefined;
            const sample = arcSegmentPoints(from, sketch.arcEnd, first * sign, sketch.normal, segs !== undefined ? { segments: segs } : undefined);
            if (sketch.arcCloses) {
              sketch.points.push(...sample.points.slice(0, -1));
              finishLine(sketch, true);
              return undefined;
            }
            sketch.points.push(...sample.points);
            sketch.segmentSizes.push(sample.points.length);
            sketch.arcEnd = undefined;
            sketch.arcCloses = undefined;
            sketch.segment = 'line';
            latest.current.onStatus(["Arc placed. Click the next point or close the profile. Press B to draw an arc.", "Bogen gesetzt. Nächsten Punkt klicken (B = Bogen) oder schließen."]);
            updateDrawOverlay();
            return undefined;
          }
          const direction = sketch.cursor && length(sub(sketch.cursor, from)) > 0 ? normalize(sub(sketch.cursor, from)) : { x: 1, y: 0, z: 0 };
          const target = add(from, scale(direction, first));
          if (sketch.segment === 'arc') {
            sketch.arcEnd = target;
            sketch.arcCloses = false;
            latest.current.onStatus(["Drag and click the arc’s peak or type its rise in millimetres. The arc snaps to a semicircle.", "Scheitel (Stich) ziehen und klicken — schnappt auf Halbkreis. Oder Stich in mm eintippen."]);
          } else {
            sketch.points.push(target);
            sketch.segmentSizes.push(1);
          }
          updateDrawOverlay();
          return undefined;
        }
        if (running?.kind === 'pushpull') {
          // Geometry: typed value is the signed travel (both directions). Parametric: absolute size.
          const distance = running.copy || !running.handle.measure || usesEditableGeometry(running.startDefinition)
            ? first
            : first - running.handle.measure.value;
          running.delta = distance;
          const outcome = pushPullEdit(running.startDefinition, running.startResolved, running.handle, distance, running.copy);
          endDrag(false, outcome);
          return outcome.ok ? undefined : undefined;
        }
        if (running?.kind === 'move') {
          const direction = length(running.delta) > 0 ? normalize(running.delta) : { x: 1, y: 0, z: 0 };
          const outcome = moveEdit(running, values.length === 3 ? { x: values[0]!, y: values[1]!, z: values[2]! } : scale(direction, first));
          endDrag(false, outcome);
          return outcome.ok ? undefined : outcome.message;
        }
        if (running?.kind === 'rotate') {
          const outcome = rotateEdit(running, first);
          endDrag(false, outcome);
          return outcome.ok ? undefined : outcome.message;
        }
        const step = last.current;
        if (!step) return 'Erst eine Bearbeitung beginnen; dann setzt die Eingabe ihr Maß.';
        if (step.kind === 'pushpull') {
          const { handle, startDefinition, startResolved, copy } = step.target;
          const distance = copy || !handle.measure || usesEditableGeometry(startDefinition)
            ? first
            : first - handle.measure.value;
          const outcome = pushPullEdit(startDefinition, startResolved, handle, distance, copy);
          if (!outcome.ok) {
            if (!copy && usesEditableGeometry(startDefinition) && handle.name.startsWith('face:') && Math.abs(distance) >= 1e-3) {
              current.onStatus(['Computing B-rep edit with Solidcore…', 'Berechne Geometrie mit Solidcore…']);
              void pushPullGeometryFaceWithKernel(startDefinition, handle, distance, getSolidcoreWorkerKernel())
                .then(kOut => {
                  if (!kOut.ok) { latest.current.onStatus(kOut.message); return; }
                  latest.current.onCommit({
                    definition: kOut.definition,
                    label: kOut.commitLabel ?? 'Drücken/Ziehen (Solidcore)',
                  }, true);
                  lastPushPull.current = distance;
                  latest.current.onStatus('');
                })
                .catch(err => latest.current.onStatus(err instanceof Error ? err.message : String(err)));
              return undefined;
            }
            return outcome.message;
          }
          current.onCommit({
            definition: outcome.definition,
            label: outcome.commitLabel ?? (copy ? 'Drücken/Ziehen (neu)' : 'Drücken/Ziehen'),
            ...(outcome.select ? { select: outcome.select } : {}),
          }, true);
          return undefined;
        }
        if (step.kind === 'move') {
          const outcome = moveEdit(step.target, values.length === 3 ? { x: values[0]!, y: values[1]!, z: values[2]! } : scale(step.direction, first));
          if (!outcome.ok) return outcome.message;
          current.onCommit({ definition: outcome.definition, label: 'Verschieben' }, true);
          return undefined;
        }
        if (step.kind === 'rotate') {
          const outcome = rotateEdit(step.target, first);
          if (!outcome.ok) return outcome.message;
          current.onCommit({ definition: outcome.definition, label: 'Drehen' }, true);
          return undefined;
        }
        if (step.kind === 'rect') {
          if (second === undefined) return 'Rechteck: Breite;Tiefe eingeben, zum Beispiel 1200;600.';
          return finishRect(step.draw, first, second, true, step.startDefinition);
        }
        if (step.kind === 'circle') {
          const radius = Math.abs(first);
          if (radius < 1) return 'Kreis: Radius in mm eingeben, optional Radius;Segmente.';
          const segments = second !== undefined && Number.isInteger(second) ? second : step.draw.segments;
          return finishCircle(step.draw, radius, segments, true, step.startDefinition);
        }
        if (step.kind === 'ngon') {
          if (second !== undefined) {
            if (!isPolygonSideCount(second)) return 'Vieleck: Radius oder „Radius;Seiten“ eingeben (3–64 Seiten).';
            step.draw.sides = second;
            polygonSides.current = second;
          }
          const radius = Math.abs(first);
          if (radius < 1) return 'Vieleck: Radius in mm eingeben, optional Radius;Seiten.';
          return finishNgon(step.draw, radius, true, step.startDefinition);
        }
        return undefined;
      },
    };
    return () => { props.controller.current = null; };
  });

  function finishRect(sketch: Draw & { kind: 'rect' }, width: number | undefined, depth: number | undefined, amend: boolean, base?: PartDefinition): string | undefined {
    const current = latest.current;
    const v = cross(sketch.normal, sketch.u);
    const span = sketch.opposite ? sub(sketch.opposite, sketch.anchor) : { x: 1, y: 0, z: 1 };
    const du = dot(span, sketch.u), dv = dot(span, v);
    let along = width === undefined ? du : width * (Math.sign(du) || 1);
    let across = depth === undefined ? dv : depth * (Math.sign(dv) || 1);
    if (sketch.square && width === undefined && depth === undefined) {
      const locked = squareLockedExtents(along, across, { shift: true, tolerance: 0 });
      along = locked.along;
      across = locked.across;
    }
    const opposite = add(sketch.anchor, add(scale(sketch.u, along), scale(v, across)));
    const start = base ?? current.definition;
    const geometry = usesEditableGeometry(start);
    const outcome = geometry
      ? addGeometryRect(start, {
        corner: sketch.anchor, opposite, u: sketch.u, normal: sketch.normal,
        ...(sketch.hostFaceId ? { hostFaceId: sketch.hostFaceId } : {}),
      })
      : addFaceFromRect(start, { corner: sketch.anchor, opposite, u: sketch.u, normal: sketch.normal }, current.defaultMaterials.sheet);
    if (!outcome.ok) return outcome.message;
    const onPlate = Boolean(sketch.hostSheetBody) && !geometry;
    const isSquare = Math.abs(Math.abs(along) - Math.abs(across)) < 1e-6;
    const label = sketch.hostFaceId
      ? (isSquare ? 'Öffnung · Quadrat' : 'Öffnung · Rechteck')
      : (isSquare ? 'Quadrat' : 'Rechteck');
    current.onCommit({
      definition: asPlateOutline(outcome.definition, outcome.key, sketch.hostSheetBody, geometry),
      select: sketch.hostFaceId ? undefined : { kind: 'body', key: outcome.key },
      label,
    }, amend);
    if (sketch.hostFaceId) current.onStatus(["Region drawn. Pull to add material or push inward to cut.", "Bereich gezeichnet. Nach außen ziehen oder nach innen drücken."]);
    else if (onPlate) current.onStatus(PLATE_OUTLINE);
    last.current = { kind: 'rect', startDefinition: start, draw: { ...sketch, opposite, square: isSquare }, key: outcome.key };
    draw.current = undefined;
    setOverlay({});
    current.onReadout({ label: 'Maße', value: `${formatMm(Math.abs(along))};${formatMm(Math.abs(across))}` });
    if (isSquare && !onPlate && !sketch.hostFaceId) current.onStatus(["Square", "Quadrat"]);
    return undefined;
  }

  function finishCircle(
    sketch: Draw & { kind: 'circle' },
    radius: number,
    segments: number | undefined,
    amend: boolean,
    base?: PartDefinition,
  ): string | undefined {
    const current = latest.current;
    const start = base ?? current.definition;
    const geometry = usesEditableGeometry(start);
    const outcome = geometry
      ? addGeometryOutline(start, {
        points: regularPolygonPoints(sketch.centre, Math.abs(radius), segments ?? 24, sketch.normal),
        normal: sketch.normal,
        ...(sketch.hostFaceId ? { hostFaceId: sketch.hostFaceId } : {}),
      })
      : addFaceFromCircle(
        start,
        { centre: sketch.centre, radius: Math.abs(radius), normal: sketch.normal, ...(segments !== undefined ? { segments } : {}) },
        current.defaultMaterials.sheet,
      );
    if (!outcome.ok) return outcome.message;
    const onPlate = Boolean(sketch.hostSheetBody) && !geometry;
    current.onCommit({
      definition: asPlateOutline(outcome.definition, outcome.key, sketch.hostSheetBody, geometry),
      select: sketch.hostFaceId ? undefined : { kind: 'body', key: outcome.key },
      label: sketch.hostFaceId ? 'Öffnung · Kreis' : 'Kreis',
    }, amend);
    if (sketch.hostFaceId) current.onStatus(["Region drawn. Pull to add material or push inward to cut.", "Bereich gezeichnet. Nach außen ziehen oder nach innen drücken."]);
    else if (onPlate) current.onStatus(PLATE_OUTLINE);
    last.current = {
      kind: 'circle', startDefinition: start,
      draw: { ...sketch, cursor: add(sketch.centre, scale(planeAxes(sketch.normal), Math.abs(radius))), segments },
      radius: Math.abs(radius), key: outcome.key,
    };
    draw.current = undefined;
    setOverlay({});
    current.onReadout({
      label: segments !== undefined ? 'Radius;Segmente' : 'Radius',
      value: segments !== undefined ? `${formatMm(Math.abs(radius))};${segments}` : formatMm(Math.abs(radius)),
    });
    return undefined;
  }

  function finishNgon(sketch: Draw & { kind: 'ngon' }, radius: number, amend: boolean, base?: PartDefinition): string | undefined {
    const current = latest.current;
    const start = base ?? current.definition;
    const geometry = usesEditableGeometry(start);
    const points = regularPolygonPoints(sketch.centre, Math.abs(radius), sketch.sides, sketch.normal);
    const outcome = geometry
      ? addGeometryOutline(start, {
        points, normal: sketch.normal,
        ...(sketch.hostFaceId ? { hostFaceId: sketch.hostFaceId } : {}),
      })
      : addSheetFromOutline(start, { points, normal: sketch.normal }, current.defaultMaterials.sheet);
    if (!outcome.ok) return outcome.message;
    const onPlate = Boolean(sketch.hostSheetBody) && !geometry;
    current.onCommit({
      definition: asPlateOutline(outcome.definition, outcome.key, sketch.hostSheetBody, geometry),
      select: sketch.hostFaceId ? undefined : { kind: 'body', key: outcome.key },
      label: sketch.hostFaceId ? 'Öffnung · Vieleck' : 'Vieleck',
    }, amend);
    if (sketch.hostFaceId) current.onStatus(["Region drawn. Pull to add material or push inward to cut.", "Bereich gezeichnet. Nach außen ziehen oder nach innen drücken."]);
    else if (onPlate) current.onStatus(PLATE_OUTLINE);
    last.current = {
      kind: 'ngon', startDefinition: start,
      draw: { ...sketch, cursor: add(sketch.centre, scale(planeAxes(sketch.normal), Math.abs(radius))) },
      radius: Math.abs(radius), key: outcome.key,
    };
    draw.current = undefined;
    setOverlay({});
    current.onReadout({ label: 'Radius;Seiten', value: `${formatMm(Math.abs(radius))};${sketch.sides}` });
    return undefined;
  }

  function finishSplit(sketch: Draw & { kind: 'split' }): string | undefined {
    const current = latest.current;
    const point = add(sketch.center, scale(sketch.axis, sketch.cut));
    if (usesEditableGeometry(current.definition)) {
      const outcome = splitGeometryBodyAt(current.definition, sketch.body, sketch.axis, point);
      if (!outcome.ok) {
        draw.current = undefined;
        setOverlay({});
        current.onReadout(undefined);
        current.onStatus(['Splitting body with Solidcore…', 'Teile Körper mit Solidcore…']);
        void splitGeometryBodyAtWithKernel(current.definition, sketch.body, sketch.axis, point, getSolidcoreWorkerKernel())
          .then(kOut => {
            if (!kOut.ok) { latest.current.onStatus(kOut.message); return; }
            latest.current.onCommit({
              definition: kOut.definition,
              select: { kind: 'body', key: kOut.keys[0]! },
              label: 'Teilen (Solidcore)',
            }, false);
            latest.current.onStatus(['Body split.', 'Körper geteilt.']);
          })
          .catch(err => latest.current.onStatus(err instanceof Error ? err.message : String(err)));
        return undefined;
      }
      current.onCommit({
        definition: outcome.definition,
        select: { kind: 'body', key: outcome.keys[0]! },
        label: 'Teilen',
      }, false);
      draw.current = undefined;
      setOverlay({});
      current.onReadout(undefined);
      current.onStatus(["Body split.", "Körper geteilt."]);
      return undefined;
    }
    if (!current.resolved) return 'Kein Modell geladen.';
    const outcome = splitBody(current.definition, current.resolved, sketch.body, sketch.axis, point);
    if (!outcome.ok) return outcome.message;
    current.onCommit({
      definition: outcome.definition,
      select: { kind: 'body', key: outcome.keys[0]! },
      label: 'Teilen',
    }, false);
    draw.current = undefined;
    setOverlay({});
    current.onReadout(undefined);
    current.onStatus(`Geteilt in „${outcome.keys[0]}“ und „${outcome.keys[1]}“.`);
    return undefined;
  }

  function finishLine(sketch: Draw & { kind: 'line' }, closed: boolean) {
    const current = latest.current;
    if (usesEditableGeometry(current.definition) && sketch.hostFaceId && !closed) {
      const outcome = splitGeometryFaceByPolyline(current.definition, {
        hostFaceId: sketch.hostFaceId,
        points: sketch.points,
      });
      if (!outcome.ok) { current.onStatus(outcome.message); return; }
      current.onCommit({ definition: outcome.definition, label: 'Fläche teilen' }, false);
      current.onStatus(["Face split.", "Fläche geteilt."]);
      draw.current = undefined;
      setOverlay({});
      return;
    }
    const geometry = usesEditableGeometry(current.definition);
    const outcome = geometry
      ? addGeometryOutline(current.definition, {
        points: sketch.points, normal: sketch.normal,
        ...(sketch.hostFaceId ? { hostFaceId: sketch.hostFaceId } : {}),
      })
      : addSheetFromOutline(current.definition, { points: sketch.points, normal: sketch.normal }, current.defaultMaterials.sheet);
    if (!outcome.ok) { current.onStatus(outcome.message); return; }
    const onPlate = Boolean(sketch.hostSheetBody) && !geometry;
    current.onCommit({
      definition: asPlateOutline(outcome.definition, outcome.key, sketch.hostSheetBody, geometry),
      select: sketch.hostFaceId ? undefined : { kind: 'body', key: outcome.key },
      label: sketch.hostFaceId ? 'Öffnung · Umriss' : 'Linie',
    }, false);
    if (sketch.hostFaceId) current.onStatus(["Region drawn. Pull to add material or push inward to cut.", "Bereich gezeichnet. Nach außen ziehen oder nach innen drücken."]);
    else if (onPlate) current.onStatus(PLATE_OUTLINE);
    draw.current = undefined;
    setOverlay({});
  }

  function endDrag(cancel: boolean, outcome?: EditResult & { select?: DesignerSelection; commitLabel?: string }) {
    const state = drag.current;
    if (!state) return;
    drag.current = undefined;
    if (state.kind === 'window') { setOverlay({}); return; }
    if (view.current.controls) view.current.controls.enabled = true;
    const current = latest.current;
    if (cancel || !state.moved && !outcome) {
      clearMeshPreview();
      if (state.moved) current.onCancel();
      setOverlay({});
      return;
    }
    if (!outcome && state.kind === 'pushpull' && state.copy && Math.abs(state.delta) < 1) {
      clearMeshPreview();
      current.onStatus(["Drag farther or enter a distance of at least 1 mm to create the body.", "Neuer Körper: bitte weiter ziehen oder ein Maß eintippen (mindestens 1 mm)."]);
      setOverlay({});
      return;
    }
    const fromPush = outcome === undefined && state.kind === 'pushpull'
      ? pushPullEdit(state.startDefinition, state.startResolved, state.handle, state.delta, state.copy)
      : undefined;
    const finalOutcome = outcome ?? fromPush ?? (
      state.kind === 'move' ? moveEdit(state, state.delta) : rotateEdit(state as Drag & { kind: 'rotate' }, (state as Drag & { kind: 'rotate' }).angle)
    );
    if (!finalOutcome.ok) {
      // When the fast planar-edit path refuses a region cut (edge-touching notch, second cut from
      // opposite side, blind recess into complex topology), delegate to Solidcore B-rep in a worker.
      if (
        state.kind === 'pushpull'
        && !state.copy
        && usesEditableGeometry(state.startDefinition)
        && state.handle.name.startsWith('face:')
        && Math.abs(state.delta) >= 1e-3
      ) {
        const faceId = state.handle.name.slice('face:'.length);
        const hasFace = state.startDefinition.geometry?.faces.some(f => f.id === faceId);
        if (hasFace) {
          clearMeshPreview();
          current.onStatus(['Computing B-rep edit with Solidcore…', 'Berechne Geometrie mit Solidcore…']);
          setOverlay({});
          void pushPullGeometryFaceWithKernel(
            state.startDefinition,
            state.handle,
            state.delta,
            getSolidcoreWorkerKernel(),
          ).then(kernelOutcome => {
            if (!kernelOutcome.ok) {
              latest.current.onStatus(kernelOutcome.message);
              latest.current.onCancel();
              return;
            }
            latest.current.onCommit({
              definition: kernelOutcome.definition,
              label: kernelOutcome.commitLabel ?? 'Drücken/Ziehen (Solidcore)',
            }, false);
            last.current = { kind: 'pushpull', target: state };
            lastPushPull.current = state.delta;
            latest.current.onStatus('');
          }).catch(err => {
            latest.current.onStatus(err instanceof Error ? err.message : String(err));
            latest.current.onCancel();
          });
          return;
        }
      }
      clearMeshPreview();
      current.onStatus(finalOutcome.message);
      current.onCancel();
      setOverlay({});
      return;
    }
    const pushMeta = outcome?.ok ? outcome : fromPush?.ok ? fromPush : undefined;
    const label = state.kind === 'move'
      ? (state.copy ? 'Kopieren' : 'Verschieben')
      : state.kind === 'rotate'
        ? (state.copy ? 'Drehen (Kopie)' : 'Drehen')
        : (pushMeta?.commitLabel ?? (state.copy ? 'Drücken/Ziehen (neu)' : 'Drücken/Ziehen'));
    // Commit (and eager canvas resolve) before dropping the mesh preview, otherwise the
    // finish click flashes the pre-gesture solid for a frame.
    flushSync(() => {
      current.onCommit({
        definition: finalOutcome.definition,
        label,
        ...(pushMeta?.select ? { select: pushMeta.select } : {}),
      }, false);
    });
    clearMeshPreview();
    if (state.kind === 'move') last.current = { kind: 'move', target: state, direction: length(state.delta) > 0 ? normalize(state.delta) : { x: 1, y: 0, z: 0 } };
    else if (state.kind === 'rotate') last.current = { kind: 'rotate', target: state };
    else {
      last.current = { kind: 'pushpull', target: state };
      lastPushPull.current = state.delta;
    }
    setOverlay(previous => ({ label: previous.label }));
  }

  function updateDrawOverlay(snap?: Snap) {
    const sketch = draw.current;
    if (!sketch) { setOverlay(snap ? { snap } : {}); return; }
    const lines: NonNullable<Overlay['lines']> = [];
    let label: Overlay['label'];
    if (sketch.kind === 'rect' && sketch.opposite) {
      const v = cross(sketch.normal, sketch.u);
      const span = sub(sketch.opposite, sketch.anchor);
      const du = dot(span, sketch.u), dv = dot(span, v);
      const a = sketch.anchor, b = add(a, scale(sketch.u, du)), c = add(b, scale(v, dv)), d = add(a, scale(v, dv));
      lines.push({ points: [a, b, c, d, a], color: '#286a62', width: 2 });
      label = {
        at: c,
        text: sketch.square
          ? `Quadrat ${formatMm(Math.abs(du))} mm`
          : `${formatMm(Math.abs(du))} × ${formatMm(Math.abs(dv))} mm`,
      };
      latest.current.onReadout({ label: 'Maße', value: `${formatMm(Math.abs(du))};${formatMm(Math.abs(dv))}` });
      if (sketch.square) latest.current.onStatus(["Square", "Quadrat"]);
    }
    if (sketch.kind === 'circle' && sketch.cursor) {
      const radius = length(sub(sketch.cursor, sketch.centre));
      if (radius >= 1) {
        lines.push({ points: circlePreviewPoints(sketch.centre, radius, sketch.normal), color: '#286a62', width: 2 });
        lines.push({ points: [sketch.centre, sketch.cursor], color: '#286a62', dashed: true, width: 1.5 });
        label = { at: sketch.cursor, text: `⌀ ${formatMm(radius * 2)} mm` };
        latest.current.onReadout({
          label: sketch.segments !== undefined ? 'Radius;Segmente' : 'Radius',
          value: sketch.segments !== undefined ? `${formatMm(radius)};${sketch.segments}` : formatMm(radius),
        });
      }
    }
    if (sketch.kind === 'ngon' && sketch.cursor) {
      const radius = length(sub(sketch.cursor, sketch.centre));
      if (radius >= 1) {
        const points = regularPolygonPoints(sketch.centre, radius, sketch.sides, sketch.normal);
        lines.push({ points: [...points, points[0]!], color: '#286a62', width: 2 });
        lines.push({ points: [sketch.centre, sketch.cursor], color: '#286a62', dashed: true, width: 1.5 });
        label = { at: sketch.cursor, text: `${sketch.sides}-Eck · r ${formatMm(radius)} mm` };
        latest.current.onReadout({ label: 'Radius;Seiten', value: `${formatMm(radius)};${sketch.sides}` });
      }
    }
    if (sketch.kind === 'line') {
      if (sketch.segment === 'arc' && sketch.arcEnd && sketch.points.length) {
        const start = sketch.points[sketch.points.length - 1]!;
        const end = sketch.arcEnd;
        const mid = add(start, scale(sub(end, start), 0.5));
        const tolerance = SNAP_PIXELS * pixelMm(mid);
        const { bulge, semicircle } = arcBulgeFromCursor(start, end, sketch.cursor ?? mid, sketch.normal, tolerance);
        const sample = arcSegmentPoints(start, end, bulge, sketch.normal, { semicircle });
        lines.push({ points: [...sketch.points, ...sample.points], color: '#286a62', width: 2 });
        lines.push({ points: [start, end], color: '#6b7c88', dashed: true, width: 1 });
        if (Math.abs(sample.bulge) >= 0.5) {
          lines.push({ points: [mid, sample.apex], color: sample.semicircle ? '#286a62' : '#b77c37', dashed: true, width: 1.5 });
        }
        label = {
          at: sample.apex,
          text: sample.semicircle
            ? `Halbkreis · R ${formatMm(sample.radius)} mm`
            : Math.abs(sample.bulge) >= 0.5
              ? `Stich ${formatMm(Math.abs(sample.bulge))} mm · R ${formatMm(sample.radius)} mm`
              : `Gerade · ${formatMm(length(sub(end, start)))} mm`,
        };
        latest.current.onReadout({ label: 'Stich', value: formatMm(Math.abs(sample.bulge)) });
      } else {
        if (sketch.points.length > 1) lines.push({ points: sketch.points, color: '#286a62', width: 2 });
        if (sketch.cursor && sketch.points.length) {
          const from = sketch.points[sketch.points.length - 1]!;
          lines.push({
            points: [from, sketch.cursor], color: '#286a62', width: 2,
            ...(sketch.segment === 'arc' ? { dashed: true } : {}),
          });
          const dist = length(sub(sketch.cursor, from));
          label = { at: sketch.cursor, text: sketch.segment === 'arc' ? `Sehne ${formatMm(dist)} mm` : `${formatMm(dist)} mm` };
          latest.current.onReadout({ label: sketch.segment === 'arc' ? 'Sehne' : 'Länge', value: formatMm(dist) });
        }
      }
    }
    if (sketch.kind === 'tape' && sketch.cursor) {
      lines.push({ points: [sketch.from, sketch.cursor], color: '#7a4fb5', dashed: true, width: 2 });
      const distance = length(sub(sketch.cursor, sketch.from));
      label = { at: sketch.cursor, text: `${formatMm(distance)} mm` };
      latest.current.onReadout({ label: 'Abstand', value: formatMm(distance) });
    }
    if (sketch.kind === 'split') {
      const points = splitPlanePoints(sketch);
      lines.push({ points, color: '#c0392b', width: 2 });
      const fromMin = sketch.cut - sketch.min;
      const mid = add(sketch.center, scale(sketch.axis, sketch.cut));
      label = { at: mid, text: `Schnitt ${formatMm(fromMin)} mm` };
      latest.current.onReadout({ label: 'Abstand', value: formatMm(fromMin) });
    }
    if (snap?.axis) {
      const axisFrom = 'from' in sketch ? sketch.from
        : sketch.kind === 'line' && sketch.points.length
          ? sketch.points[sketch.points.length - 1]!
          : undefined;
      if (axisFrom) lines.push({ points: [axisFrom, snap.point], color: AXIS_COLORS[snap.axis], width: 1.5 });
    }
    setOverlay({ snap, lines, label });
  }

  // Pointer and key handling: native listeners like the Bühnenbild editor's push/pull, so the
  // orbit controls and the tools share the canvas without fighting over events.
  useEffect(() => {
    const target = gl.domElement;
    const wrapper = props.container.current;
    if (!target || !wrapper) return;
    let down: { x: number; y: number; pointerId: number } | undefined;

    function snapFor(
      event: PointerEvent,
      from?: Vec3,
      plane?: { origin: Vec3; normal: Vec3 },
      exclude?: ReadonlySet<string>,
      cached?: InferenceCandidates,
      preferFaceId?: string,
      projectCandidates = false,
      extra?: { loop?: readonly Vec3[]; alignWith?: readonly Vec3[]; preferSolid?: string },
    ) {
      const hit = pick(event.clientX, event.clientY, exclude);
      const constrainToPlane = !!plane;
      const drawPlane = plane ?? (
        pendingPlaneLock.current
          ? { origin: from ?? { x: 0, y: 0, z: 0 }, normal: drawingPlaneNormal(pendingPlaneLock.current) }
          : undefined
      );
      const base = hit.solid && !constrainToPlane && !pendingPlaneLock.current
        ? hit.point!
        : rayPlane(hit.ray, drawPlane?.origin ?? { x: 0, y: 0, z: 0 }, drawPlane?.normal ?? { x: 0, y: 1, z: 0 }) ?? hit.ray.origin;
      const tolerance = SNAP_PIXELS * pixelMm(base);
      const current = latest.current;
      let candidates = cached ?? inferenceCandidates(current.resolved ?? { solids: [] }, exclude);
      if (!cached && usesEditableGeometry(current.definition)) {
        const faceId = preferFaceId ?? hit.faceId;
        const boundary = faceId
          ? geometryFaceBoundaryCandidates(current.definition, faceId)
          : { points: [], edges: [] };
        const allGeo = geometryInferenceCandidates(current.definition);
        // Face boundary first so midpoints/endpoints of the drawn-on face win ties.
        candidates = mergeInference(boundary, mergeInference(allGeo, candidates));
      }
      if (extra?.loop?.length) candidates = mergeInference(sketchLoopCandidates(extra.loop), candidates);
      const locked = constrainToPlane || !!pendingPlaneLock.current;
      const preferSolid = extra?.preferSolid
        ?? (preferFaceId && current.definition.geometry
          ? current.definition.geometry.bodies.find(body => body.faceIds.includes(preferFaceId))?.id
          : undefined)
        ?? hit.solid?.body;
      const snap = snapPoint({
        candidates, ray: hit.ray, tolerance, from, bypass: event.altKey,
        ...(extra?.alignWith?.length ? { alignWith: extra.alignWith } : {}),
        ...(preferSolid ? { preferSolid } : {}),
        ...(drawPlane ? { plane: drawPlane } : {}),
        ...(locked ? { constrainToPlane: true } : {}),
        ...(projectCandidates ? { projectCandidates: true } : {}),
        ...(locked && !projectCandidates ? { nearPlaneMm: 40 } : {}),
        ...(hit.solid && hit.point && hit.normal
          ? { hit: { point: hit.point, normal: hit.normal, solid: hit.solid.id } }
          : {}),
      });
      return { snap, hit };
    }

    /** Rotate lever: snap in the rotation plane, projecting geometry onto it. */
    function snapRotateLever(event: PointerEvent, state: Drag & { kind: 'rotate' }) {
      const plane = { origin: state.pivot, normal: state.axis };
      return snapFor(event, state.pivot, plane, undefined, state.candidates, undefined, true);
    }
    /** A snapped point kept in the drawing plane. */
    function inPlane(point: Vec3, plane: { origin: Vec3; normal: Vec3 }): Vec3 {
      return sub(point, scale(plane.normal, dot(sub(point, plane.origin), plane.normal)));
    }

    function targetsFor(solid: ResolvedSolid | undefined): SelectionTargets {
      const current = latest.current;
      const bodies = new Set<string>();
      const children = new Set<string>();
      const addKey = (key: string) => {
        if (current.definition.children?.some(child => child.key === key)) children.add(key);
        else if (current.definition.bodies.some(body => body.key === key)) bodies.add(key);
        else if (current.definition.geometry?.bodies.some(body => body.id === key)) bodies.add(key);
      };
      if (current.selection?.kind === 'body' || current.selection?.kind === 'child') addKey(current.selection.key);
      for (const key of current.multi) addKey(key);
      const clicked = solid ? (childKeyOf(solid) ?? (!solid.path.length ? solid.body : undefined)) : undefined;
      if (!clicked || (!bodies.has(clicked) && !children.has(clicked))) {
        bodies.clear(); children.clear();
        if (clicked) addKey(clicked);
      }
      return { bodies: [...bodies], children: [...children] };
    }

    function onDown(event: PointerEvent) {
      if (event.button !== 0 || startsCameraGesture(event)) return;
      down = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
      if (event.pointerType !== 'touch' && latest.current.tool === 'select' && !drag.current) {
        drag.current = { kind: 'window', x0: event.clientX, y0: event.clientY, x1: event.clientX, y1: event.clientY };
      }
    }

    function onMove(event: PointerEvent) {
      // Navigation must not update a latched move, rotation or push/pull preview.
      if (event.buttons && event.pointerId !== down?.pointerId) return;
      const current = latest.current;
      const state = drag.current;
      if (state?.kind === 'window') {
        state.x1 = event.clientX; state.y1 = event.clientY;
        const canvas = target.getBoundingClientRect();
        if (Math.hypot(state.x1 - state.x0, state.y1 - state.y0) >= CLICK_PIXELS) {
          latest.current.onMarquee({
            x: Math.min(state.x0, state.x1) - canvas.left, y: Math.min(state.y0, state.y1) - canvas.top,
            w: Math.abs(state.x1 - state.x0), h: Math.abs(state.y1 - state.y0), crossing: state.x1 < state.x0,
          });
        }
        return;
      }
      if (state) {
        if (state.kind === 'rotate' && state.phase === 'from') {
          const { snap } = snapRotateLever(event, state);
          const plane = { origin: state.pivot, normal: state.axis };
          const onPlane = snap
            ? inPlane(snap.point, plane)
            : rayPlane(rayAt(event.clientX, event.clientY).ray, state.pivot, state.axis);
          if (onPlane) {
            setOverlay({
              ...(snap ? { snap } : {}),
              pivot: state.pivot,
              lines: [{ points: [state.pivot, onPlane], color: AXIS_COLORS[axisOf(state.axis) ?? 'y'] }],
              label: { at: onPlane, text: snap?.label ?? 'Start' },
            });
          }
          return;
        }
        if (!state.moved && Math.hypot(event.clientX - state.pointer.x, event.clientY - state.pointer.y) < CLICK_PIXELS) return;
        state.moved = true;
        if (state.kind === 'pushpull') {
          const { ray } = rayAt(event.clientX, event.clientY);
          const onPlane = rayPlane(ray, state.plane.origin, state.plane.normal);
          if (!onPlane) return;
          const freeDelta = dot(sub(onPlane, state.origin), state.handle.axis);
          const hit = pick(event.clientX, event.clientY, new Set([state.handle.solid]));
          const { delta, snap } = snapAlongAxis({
            candidates: state.candidates, origin: state.origin, axis: state.handle.axis, freeDelta, ray,
            ...(hit.solid ? { hit: { point: hit.point!, normal: hit.normal!, solid: hit.solid.id } } : {}),
            tolerance: SNAP_PIXELS * pixelMm(onPlane), bypass: event.altKey,
          });
          // Sticky from pointer modifiers; keydown also latches (see onKey) when Ctrl is tapped without moving.
          if (copyModifier(event)) latchCopy(state);
          const measure = state.handle.measure;
          const geometryMode = usesEditableGeometry(state.startDefinition);
          const plate = !geometryMode && !state.copy ? plateTravel(state.startResolved, state.handle, delta) : undefined;
          const sunk = plate?.placed === true && measure !== undefined && measure.value + delta <= 1e-3;
          const collapses = !geometryMode && plate?.placed !== true && measure !== undefined && measure.value + delta <= 1e-3;
          const preview = !state.copy && !collapses && !sunk ? pushPullPreviewScale(state.handle, delta) : undefined;
          const valid = plate?.ready === true || (!collapses && (preview !== undefined || Math.abs(delta) >= 1));
          // Keep the last valid delta so a tiny jitter cannot wipe a usable pull before the second click.
          if (valid) state.delta = delta;
          paintPushPull(state, snap);
          return;
        }
        if (state.kind === 'move') {
          const plane = { origin: state.start, normal: { x: 0, y: 1, z: 0 } };
          let point: Vec3;
          let snap: Snap | undefined;
          if (event.shiftKey) {
            const hinted = snapFor(event, state.start, undefined, state.exclude, state.candidates).snap;
            if (hinted?.axis) { state.axis = hinted.axis; state.shiftLocked = true; }
          } else if (state.shiftLocked) {
            state.axis = undefined;
            state.shiftLocked = false;
          }
          if (state.axis) {
            point = pointOnAxis(rayAt(event.clientX, event.clientY).ray, state.start, AXIS_VECTORS[state.axis], 1, event.altKey);
          } else {
            const found = snapFor(event, state.start, undefined, state.exclude, state.candidates);
            snap = found.snap;
            point = found.snap?.point ?? state.start;
            if (!found.hit.solid && !found.snap?.solid && found.snap?.kind !== 'axis') point = inPlane(point, plane);
          }
          if (copyModifier(event)) latchCopy(state);
          const delta = sub(point, state.start);
          state.delta = delta;
          applyMeshPreview(state.previewIds, movePreviewMatrix(delta));
          current.onStatus(undefined);
          current.onReadout({ label: state.copy ? 'Kopie' : 'Abstand', value: formatMm(length(delta)) });
          const color = state.axis ? AXIS_COLORS[state.axis] : snap?.axis ? AXIS_COLORS[snap.axis] : '#b77c37';
          setOverlay({ ...(snap ? { snap } : {}), lines: [{ points: [state.start, point], color, dashed: true }], label: { at: point, text: moveLabel(delta) } });
          return;
        }
        if (state.kind !== 'rotate') return;
        const plane = { origin: state.pivot, normal: state.axis };
        const { snap } = snapRotateLever(event, state);
        const onPlane = snap
          ? inPlane(snap.point, plane)
          : rayPlane(rayAt(event.clientX, event.clientY).ray, state.pivot, state.axis);
        if (!onPlane) return;
        const angle = snapAngle(angleAbout(state.axis, state.from, sub(onPlane, state.pivot)), event.altKey);
        if (copyModifier(event)) latchCopy(state);
        state.angle = angle;
        applyMeshPreview(state.previewIds, rotatePreviewMatrix(state.axis, angle, state.pivot));
        current.onStatus(undefined);
        current.onReadout({ label: state.copy ? 'Kopie' : 'Winkel', value: `${angle}` });
        const axisName = axisOf(state.axis) ?? 'y';
        const leverColor = snap?.axis ? AXIS_COLORS[snap.axis] : AXIS_COLORS[axisName];
        setOverlay({
          ...(snap ? { snap } : {}),
          pivot: state.pivot,
          lines: [
            { points: [state.pivot, add(state.pivot, state.from)], color: '#9aa6ad', dashed: true },
            { points: [state.pivot, onPlane], color: leverColor },
          ],
          label: { at: onPlane, text: snap && snap.kind !== 'grid' ? `${snap.label} · ${angle}°` : `${angle}°` },
        });
        return;
      }

      const active = current.tool;
      const sketch = draw.current;
      if (active === 'split' && sketch?.kind === 'split') {
        if (current.readOnly) return;
        const hit = pick(event.clientX, event.clientY);
        const point = hit.point
          ?? rayPlane(hit.ray, sketch.center, sketch.axis)
          ?? hit.ray.origin;
        const local = dot(sub(point, sketch.center), sketch.axis);
        sketch.cut = Math.min(sketch.max - 1, Math.max(sketch.min + 1, local));
        updateDrawOverlay();
        return;
      }
      if (active === 'rect' || active === 'line' || active === 'polygon' || active === 'circle' || active === 'tape') {
        if (current.readOnly && active !== 'tape') return;
        const plane = sketch && (sketch.kind === 'rect' || sketch.kind === 'line' || sketch.kind === 'circle' || sketch.kind === 'ngon')
          ? {
            origin: sketch.kind === 'rect' ? sketch.anchor
              : sketch.kind === 'line' ? sketch.points[0]!
                : sketch.centre,
            normal: sketch.normal,
          }
          : undefined;
        const from = sketch?.kind === 'rect' ? sketch.anchor
          : sketch?.kind === 'line'
            ? (sketch.arcEnd
              ? add(sketch.points[sketch.points.length - 1]!, scale(sub(sketch.arcEnd, sketch.points[sketch.points.length - 1]!), 0.5))
              : sketch.points[sketch.points.length - 1])
            : sketch && 'from' in sketch ? sketch.from
              : sketch && (sketch.kind === 'circle' || sketch.kind === 'ngon') ? sketch.centre
                : undefined;
        const preferFace = sketch && 'hostFaceId' in sketch ? sketch.hostFaceId : undefined;
        const hostSheet = sketch && 'hostSheetBody' in sketch ? sketch.hostSheetBody : undefined;
        const lineExtras = sketch?.kind === 'line'
          ? (() => {
            const corners = sketchCornerPoints(sketch.points, sketch.segmentSizes);
            return {
              loop: corners,
              alignWith: corners.length > 1 ? corners.slice(0, -1) : undefined,
              ...(hostSheet ? { preferSolid: hostSheet } : {}),
            };
          })()
          : hostSheet ? { preferSolid: hostSheet } : undefined;
        let { snap } = snapFor(event, from, plane, undefined, undefined, preferFace, false, lineExtras);
        if (!snap) return;
        let point = plane ? inPlane(snap.point, plane) : snap.point;
        if (sketch?.kind === 'rect') {
          const v = cross(sketch.normal, sketch.u);
          const span = sub(point, sketch.anchor);
          const locked = squareLockedExtents(dot(span, sketch.u), dot(span, v), {
            shift: event.shiftKey,
            tolerance: SNAP_PIXELS * pixelMm(point),
          });
          sketch.opposite = add(sketch.anchor, add(scale(sketch.u, locked.along), scale(v, locked.across)));
          sketch.square = locked.square;
          if (!locked.square) current.onStatus(["Click the opposite corner or enter dimensions such as 1200;600.", "Gegenecke klicken oder Maße eintippen, zum Beispiel 1200;600."]);
        } else if (sketch?.kind === 'line') {
          // Close-loop hover: highlight the start and snap the rubber band onto it.
          if (
            sketch.segment === 'line'
            && sketch.points.length >= 3
            && closeToLoopStart(
              { x: event.clientX, y: event.clientY },
              screenOf(sketch.points[0]!),
              SNAP_PIXELS,
            )
          ) {
            point = sketch.points[0]!;
            snap = { point, kind: 'close', label: SNAP_LABELS.close };
            sketch.axis = undefined;
            sketch.shiftLocked = false;
          } else {
            // Umschalt locks the soft axis under the pointer (same as Verschieben).
            if (event.shiftKey) {
              if (snap.axis) { sketch.axis = snap.axis; sketch.shiftLocked = true; }
            } else if (sketch.shiftLocked) {
              sketch.axis = undefined;
              sketch.shiftLocked = false;
            } else {
              sketch.axis = snap.axis;
            }
            if (sketch.axis && from && plane) {
              point = inPlane(
                pointOnAxis(rayAt(event.clientX, event.clientY).ray, from, AXIS_VECTORS[sketch.axis], 1, event.altKey),
                plane,
              );
              snap = {
                point, kind: 'axis',
                label: sketch.shiftLocked ? `${AXIS_LABELS[sketch.axis]} · gesperrt` : AXIS_LABELS[sketch.axis],
                axis: sketch.axis,
              };
            }
          }
          sketch.cursor = point;
        } else if (sketch && (sketch.kind === 'circle' || sketch.kind === 'ngon')) sketch.cursor = point;
        else if (sketch && sketch.kind === 'tape' && !sketch.done) sketch.cursor = point;
        updateDrawOverlay(snap);
        return;
      }
      if (active === 'move' || active === 'rotate') {
        const { snap, hit } = snapFor(event);
        updateHover(hit.solid ? { solid: hit.solid.id } : {});
        setOverlay(snap ? { snap } : {});
        return;
      }
      if (active === 'pushpull' || active === 'select' || active === 'interact' || active === 'paint') {
        const hit = pick(event.clientX, event.clientY);
        if (!hit.solid) { updateHover({}); return; }
        const solid = hit.solid;
        if (active === 'paint' && !solid.path.length) {
          const handle = hit.side
            ? handleForGeometryFace(handlesRef.current, solid.id, hit.side, hit.point!, hit.faceId)
            : undefined;
          const geometryFace = hit.faceId ?? (handle ? geometryFaceIdOf(handle) : undefined);
          updateHover({
            solid: solid.id,
            ...(geometryFace ? { geometryFace } : {}),
            ...(hit.side ? { face: { solid, side: hit.side } } : {}),
          });
        } else if (active === 'pushpull' && !solid.path.length) {
          const handle = handleForGeometryFace(handlesRef.current, solid.id, hit.side!, hit.point!, hit.faceId);
          const locks = handle && current.resolved ? handleLocks(current.definition, current.resolved, handle) : [];
          const geometryFace = handle ? geometryFaceIdOf(handle) : undefined;
          updateHover({
            solid: solid.id,
            ...(geometryFace ? { geometryFace } : {}),
            face: { solid, side: hit.side!, ...(handle?.kind === 'edge' ? { edge: handle } : {}) },
            ...(locks.length ? { locked: locks[0]!.formula } : {}),
          });
        } else {
          const handle = hit.side
            ? handleForGeometryFace(handlesRef.current, solid.id, hit.side, hit.point!, hit.faceId)
            : undefined;
          updateHover({
            solid: solid.id,
            ...(handle ? { geometryFace: geometryFaceIdOf(handle) } : {}),
          });
        }
      }
    }

    function solidsInWindow(rect: { x0: number; y0: number; x1: number; y1: number }): string[] {
      const left = Math.min(rect.x0, rect.x1), right = Math.max(rect.x0, rect.x1);
      const top = Math.min(rect.y0, rect.y1), bottom = Math.max(rect.y0, rect.y1);
      const crossing = rect.x1 < rect.x0;
      const keys = new Set<string>();
      for (const solid of latest.current.resolved?.solids ?? []) {
        const points = solidVertices(solid).map(screenOf);
        if (!points.length) continue;
        const minX = Math.min(...points.map(point => point.x)), maxX = Math.max(...points.map(point => point.x));
        const minY = Math.min(...points.map(point => point.y)), maxY = Math.max(...points.map(point => point.y));
        const inside = minX >= left && maxX <= right && minY >= top && maxY <= bottom;
        const crossed = maxX >= left && minX <= right && maxY >= top && minY <= bottom;
        if (crossing ? crossed : inside) {
          const key = childKeyOf(solid) ?? solid.body;
          if (key) keys.add(key);
        }
      }
      return [...keys];
    }

    function onUp(event: PointerEvent) {
      const start = down;
      if (!start || start.pointerId !== event.pointerId) return;
      down = undefined;
      if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
      const state = drag.current;
      if (state?.kind === 'window') {
        drag.current = undefined;
        latest.current.onMarquee(undefined);
        if (Math.hypot(event.clientX - state.x0, event.clientY - state.y0) > CLICK_PIXELS) {
          latest.current.onSelectMany(solidsInWindow(state));
          return;
        }
      }
      // Second click of push/pull (etc.): always finish — press jitter must not abort the commit.
      if (state && state.kind !== 'window') {
        click(event);
        return;
      }
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > TOOL_CLICK_PIXELS) return;
      click(event);
    }

    function click(event: PointerEvent) {
      const touch = event.pointerType === 'touch';
      const current = latest.current;
      const active = current.tool;
      if (active === 'select' || active === 'move' || active === 'rotate' || active === 'pushpull' || active === 'paint') {
        const running = drag.current;
        if (running && running.kind !== 'window') {
          if (active === 'rotate' && running.kind === 'rotate' && running.phase === 'from') {
            const plane = { origin: running.pivot, normal: running.axis };
            const { snap } = snapRotateLever(event, running);
            const onPlane = snap ? inPlane(snap.point, plane) : rayPlane(rayAt(event.clientX, event.clientY).ray, running.pivot, running.axis);
            if (onPlane) running.from = sub(onPlane, running.pivot);
            if (length(running.from) < 1e-6) running.from = { x: 1, y: 0, z: 0 };
            running.phase = 'to';
            running.moved = false;
            running.pointer = { x: event.clientX, y: event.clientY };
            current.onStatus(snap && snap.kind !== 'grid'
              ? `${snap.label}: Endpunkt der Drehung (Achse/Mittelpunkt für 90°) oder Winkel eintippen.`
              : ["Click the end point for the rotation or enter an angle. Snap to an axis or midpoint for an exact angle.", "Endpunkt der Drehung klicken — Achse oder Mittelpunkt für exakte Winkel, oder Winkel eintippen."]);
            return;
          }
          // Double-click a face repeats the last Drücken/Ziehen distance.
          if (
            running.kind === 'pushpull'
            && !running.moved
            && lastPushPull.current !== undefined
            && performance.now() - lastClick.current.time < 400
            && lastClick.current.solid === running.handle.solid
          ) {
            const distance = lastPushPull.current;
            running.delta = distance;
            running.moved = true;
            if (copyModifier(event)) latchCopy(running);
            lastClick.current = { time: 0 };
            endDrag(false, pushPullEdit(running.startDefinition, running.startResolved, running.handle, distance, running.copy));
            return;
          }
          if (running.kind === 'move' || running.kind === 'rotate' || running.kind === 'pushpull') {
            if (copyModifier(event)) latchCopy(running);
          }
          endDrag(false);
          return;
        }
        const hit = pick(event.clientX, event.clientY);
        const now = performance.now();
        const solid = hit.solid;
        if (solid && now - lastClick.current.time < 400 && lastClick.current.solid === solid.id) {
          const childKey = childKeyOf(solid);
          if (childKey && !current.readOnly) {
            current.onEnterChild(childKey);
            lastClick.current = { time: 0 };
            drag.current = undefined;
            return;
          }
          if (
            active === 'pushpull'
            && !childKey
            && hit.side
            && lastPushPull.current !== undefined
            && current.resolved
          ) {
            const copy = copyModifier(event);
            const cam = view.current.cameraObject;
            const towardCamera = scale(normalize(sub(toLocal(cam.getWorldDirection(new Vector3()).add(cam.position)), toLocal(cam.position.clone()))), -1);
            const handle = copy
              ? handleForNewBody(handlesRef.current, solid.id, hit.side, towardCamera, hit.point)
              : handleForGeometryFace(handlesRef.current, solid.id, hit.side, hit.point!, hit.faceId);
            if (handle && handle.kind !== 'point' && handle.kind !== 'rotation') {
              if (copy && handle.kind !== 'face') {
                current.onStatus(["Click a face to create a new body.", "Neuer Körper nur von einer Fläche — bitte die Fläche anklicken, nicht die Kante."]);
                lastClick.current = { time: 0 };
                return;
              }
              const locks = copy ? [] : handleLocks(current.definition, current.resolved, handle);
              if (!locks.length) {
                const distance = lastPushPull.current;
                const outcome = pushPullEdit(current.definition, current.resolved, handle, distance, copy);
                lastClick.current = { time: 0 };
                if (outcome.ok) {
                  current.onCommit({
                    definition: outcome.definition,
                    label: outcome.commitLabel ?? (copy ? 'Drücken/Ziehen (neu)' : 'Drücken/Ziehen'),
                    ...(outcome.select ? { select: outcome.select } : {}),
                  }, false);
                  last.current = {
                    kind: 'pushpull',
                    target: {
                      kind: 'pushpull', handle, origin: hit.point!, startDefinition: current.definition, startResolved: current.resolved,
                      candidates: { points: [], edges: [] }, plane: { origin: hit.point!, normal: handle.axis },
                      delta: distance, moved: true, pointer: { x: event.clientX, y: event.clientY }, copy,
                    },
                  };
                  lastPushPull.current = distance;
                  current.onReadout({
                    label: copy ? 'Neu' : (handle.measure?.label ?? 'Abstand'),
                    value: formatMm(copy || !handle.measure ? distance : handle.measure.value + distance),
                  });
                } else if (
                  !copy
                  && usesEditableGeometry(current.definition)
                  && handle.name.startsWith('face:')
                  && Math.abs(distance) >= 1e-3
                ) {
                  current.onStatus(['Computing B-rep edit with Solidcore…', 'Berechne Geometrie mit Solidcore…']);
                  void pushPullGeometryFaceWithKernel(current.definition, handle, distance, getSolidcoreWorkerKernel())
                    .then(res => {
                      const latestNow = latest.current;
                      if (!res.ok) { latestNow.onStatus(res.message); return; }
                      latestNow.onCommit({
                        definition: res.definition,
                        label: res.commitLabel ?? 'Drücken/Ziehen',
                      }, false);
                      lastPushPull.current = distance;
                      latestNow.onReadout({
                        label: handle.measure?.label ?? 'Abstand',
                        value: formatMm(!handle.measure ? distance : handle.measure.value + distance),
                      });
                    });
                } else current.onStatus(outcome.message);
                return;
              }
            }
          }
          lastClick.current = { time: 0 };
          drag.current = undefined;
          return;
        }
        lastClick.current = { time: now, solid: solid?.id };
        if (active === 'select' || !current.resolved) {
          const mode = event.ctrlKey || event.metaKey ? 'toggle' : event.shiftKey ? 'add' : 'replace';
          current.onSelect(solid ? solidSelection(solid) : undefined, mode);
          return;
        }
        const model = current.resolved;
        const childKey = solid ? childKeyOf(solid) : undefined;
        const exclude = new Set(model.solids.filter(item => solid && (childKey ? childKeyOf(item) === childKey : !item.path.length && item.body === solid.body)).map(item => item.id));
        const pointer = { x: event.clientX, y: event.clientY };
        if (active === 'paint') {
          if (!solid || childKey) {
            current.onStatus(childKey
              ? ['Double-click a group to open it and paint its faces.', 'Gruppe mit Doppelklick öffnen, um ihre Flächen anzustreichen.']
              : ['Click a face to paint it. Hold Shift to paint the whole body.', 'Eine Fläche zum Anstreichen anklicken. Umschalt streicht den ganzen Körper.']);
            return;
          }
          const handle = hit.side
            ? handleForGeometryFace(handlesRef.current, solid.id, hit.side, hit.point!, hit.faceId)
            : undefined;
          const faceId = hit.faceId ?? (handle ? geometryFaceIdOf(handle) : undefined);
          current.onPaintFace?.({
            bodyKey: solid.body || solid.id,
            ...(hit.side ? { side: hit.side } : {}),
            ...(faceId ? { faceId } : {}),
            wholeBody: event.shiftKey,
          });
          return;
        }
        if (active === 'pushpull') {
          if (!solid || childKey || !hit.side) { current.onStatus(childKey ? ["Double-click a group to open it and pull its faces.", "Gruppe mit Doppelklick öffnen, um ihre Flächen zu ziehen."] : ["Click a face.", "Eine Fläche anklicken."]); return; }
          const copy = copyModifier(event);
          const cam = view.current.cameraObject;
          const cameraDirection = normalize(sub(toLocal(cam.getWorldDirection(new Vector3()).add(cam.position)), toLocal(cam.position.clone())));
          const towardCamera = scale(cameraDirection, -1);
          // Ctrl+Neu: map rim hits on the thin Neu-Tischplatte to the face facing the camera.
          const handle = copy
            ? handleForNewBody(handlesRef.current, solid.id, hit.side, towardCamera, hit.point)
            : handleForGeometryFace(handlesRef.current, solid.id, hit.side, hit.point!, hit.faceId);
          if (!handle || handle.kind === 'point' || handle.kind === 'rotation') return;
          if (copy && handle.kind !== 'face') {
            current.onStatus(["Click a face to create a new body.", "Neuer Körper nur von einer Fläche — bitte die Fläche anklicken, nicht die Kante."]);
            return;
          }
          const locks = copy ? [] : handleLocks(current.definition, model, handle);
          if (locks.length) {
            current.onStatus(`Gesperrt durch die Formel ${locks.map(item => `${item.path} = ${item.formula}`).join(', ')}.`);
            setOverlay({ label: { at: handle.position, text: `${handle.measure?.label ?? handle.label}: ${locks[0]!.formula}`, locked: true } });
            return;
          }
          let side = cross(cameraDirection, handle.axis);
          if (length(side) < 1e-6) side = { x: 1, y: 0, z: 0 };
          const normal = normalize(cross(handle.axis, normalize(side)));
          drag.current = {
            kind: 'pushpull', handle, origin: hit.point!, startDefinition: current.definition, startResolved: model,
            candidates: inferenceCandidates(model, exclude), plane: { origin: hit.point!, normal },
            delta: 0, moved: false, pointer, copy,
          };
          const regionCut = !copy && handle.label === 'Öffnung';
          const plateOutline = !copy && solid.kind === 'sheet' && outlineOnPlate(model, solid);
          current.onStatus(touch && !copy && !plateOutline
            ? ['Tap the new position or enter a distance and tap Apply.', 'Neue Lage antippen oder Maß eingeben und „Übernehmen“ antippen.']
            : copy
            ? ["New body. Click the position or enter a distance.", "Neuer Körper: Lage anklicken oder Maß eintippen."]
            : regionCut
              ? ["A positive distance pulls the region out. A negative distance pushes it in. Press Enter to apply.", "Bereich: Positives Maß zieht heraus, negatives Maß drückt hinein. Enter bestätigt."]
              : plateOutline
                ? ["Push the profile through the panel to cut a hole, or pull to thicken it.", "Nach hinten durch die Platte ziehen schneidet das Loch. Nach vorne wird der Umriss dicker."]
              : ["Click the new position or enter a distance and press Enter. Press Ctrl to create a new body.", "Neue Lage anklicken oder Maß eintippen und Enter. Strg (auch nachträglich) erzeugt einen neuen Körper."]);
          return;
        }
        if (active === 'move') {
          const { snap } = snapFor(event);
          const start = snap?.point;
          if (!start) { current.onStatus(["Choose an inference point.", "Bezugspunkt aus der Inferenz wählen."]); return; }
          const targets = targetsFor(solid);
          if (!targets.bodies.length && !targets.children.length) { current.onStatus(["Select an object first.", "Erst etwas auswählen."]); return; }
          const previewIds = solidIdsForTargets(model, targets);
          drag.current = {
            kind: 'move', targets, previewIds, start, startDefinition: current.definition, startResolved: model,
            candidates: inferenceCandidates(model, exclude), delta: { x: 0, y: 0, z: 0 }, moved: false, pointer, exclude, copy: false,
          };
          current.onStatus(touch ? ['Tap the destination.', 'Zielpunkt antippen.'] : `${snap.label}: Zielpunkt klicken. Pfeiltasten oder Umschalt sperren die Achse, Strg kopiert.`);
          return;
        }
        if (active === 'rotate') {
          const { snap } = snapFor(event);
          if (!snap) { current.onStatus(["Choose an inference point such as a corner or midpoint for the pivot.", "Drehpunkt aus der Inferenz wählen (Ecke, Mittelpunkt, …)."]); return; }
          const axisName = solid ? (axisOf(hit.normal ?? { x: 0, y: 1, z: 0 }, 0.9) ?? 'y') : 'y';
          const axis = AXIS_VECTORS[axisName];
          const targets = targetsFor(solid);
          if (!targets.bodies.length && !targets.children.length) {
            current.onStatus(["Select a body and choose a pivot, such as a midpoint.", "Körper anklicken oder zuvor auswählen, dann Drehpunkt (z. B. Mittelpunkt)."]);
            return;
          }
          let candidates = inferenceCandidates(model, exclude);
          if (usesEditableGeometry(current.definition)) {
            candidates = mergeInference(geometryInferenceCandidates(current.definition), candidates);
          }
          drag.current = {
            kind: 'rotate', targets, previewIds: solidIdsForTargets(model, targets), phase: 'from', pivot: snap.point, axis, home: axis,
            from: { x: 1, y: 0, z: 0 }, startDefinition: current.definition, startResolved: model, candidates,
            angle: 0, moved: false, pointer, copy: false,
          };
          current.onStatus(touch ? ['Tap the start and end points.', 'Start und Ende antippen.'] : `${snap.label}: Hebel-Start klicken, dann Endpunkt (Achse/Mittelpunkt → 90°). Pfeiltasten = Achse.`);
          return;
        }
      }
      if (active === 'interact') {
        const hit = pick(event.clientX, event.clientY);
        if (hit.solid) current.onInteract(hit.solid);
        return;
      }
      if (current.readOnly && active !== 'tape') return;
      const sketch = draw.current;
      if (active === 'tape') {
        const { snap } = snapFor(event, sketch?.kind === 'tape' && !sketch.done ? sketch.from : undefined);
        if (!snap) return;
        if (sketch?.kind === 'tape' && !sketch.done) {
          sketch.cursor = snap.point; sketch.done = true;
          const distance = length(sub(snap.point, sketch.from));
          current.onReadout({ label: 'Abstand', value: formatMm(distance) });
          current.onStatus(`Abstand ${formatMm(distance)} mm`);
          updateDrawOverlay();
        } else {
          draw.current = { kind: 'tape', from: snap.point };
          updateDrawOverlay(snap);
        }
        return;
      }
      if (active === 'split') {
        if (current.readOnly) return;
        if (sketch?.kind === 'split') {
          // Second click always places the cut. Direction only changes via Pfeiltasten —
          // face-normal switching stole Stärke cuts when the pointer hit a side face.
          const message = finishSplit(sketch);
          if (message) current.onStatus(message);
          return;
        }
        const hit = pick(event.clientX, event.clientY);
        if (!hit.solid) { current.onStatus(["Click a body.", "Körper anklicken."]); return; }
        const draft = usesEditableGeometry(current.definition)
          ? geometrySplitDraft(current.definition, hit.solid.id, hit.normal ?? { x: 0, y: 1, z: 0 })
          : splitDraft(hit.solid, hit.normal ?? { x: 0, y: 1, z: 0 });
        if ('error' in draft) { current.onStatus(draft.error); return; }
        draw.current = draft;
        current.onStatus(touch ? ['Tap the cut position.', 'Schnittposition antippen.'] : splitStatus(draft));
        updateDrawOverlay();
        return;
      }
      if (active === 'rect') {
        if (sketch?.kind === 'rect') {
          const plane = { origin: sketch.anchor, normal: sketch.normal };
          const { snap } = snapFor(event, sketch.anchor, plane);
          if (snap) {
            const point = inPlane(snap.point, plane);
            const v = cross(sketch.normal, sketch.u);
            const span = sub(point, sketch.anchor);
            const locked = squareLockedExtents(dot(span, sketch.u), dot(span, v), {
              shift: event.shiftKey,
              tolerance: SNAP_PIXELS * pixelMm(point),
            });
            sketch.opposite = add(sketch.anchor, add(scale(sketch.u, locked.along), scale(v, locked.across)));
            sketch.square = locked.square;
          }
          const message = finishRect(sketch, undefined, undefined, false);
          if (message) current.onStatus(message);
          return;
        }
        const { snap, hit } = snapFor(event);
        if (!snap) return;
        const locked = pendingPlaneLock.current;
        const hostFaceId = locked ? undefined : hostFaceForDraw(current.definition, hit.faceId);
        const sheetHost = formulaSheetHost(hit.solid, hit.side, Boolean(locked), hostFaceId);
        const homeNormal = faceNormalOf(current.definition, hostFaceId)
          ?? drawingNormal(snap.kind === 'face' ? snap.normal : snap.normal);
        const normal = locked ? drawingPlaneNormal(locked) : homeNormal;
        const anchor = inPlane(snap.point, { origin: snap.point, normal });
        draw.current = {
          kind: 'rect', anchor, normal, homeNormal, u: planeAxes(normal),
          ...(locked ? { planeLock: locked } : {}),
          ...(hostFaceId ? { hostFaceId } : {}),
          ...(sheetHost ? { hostSheetBody: sheetHost } : {}),
        };
        current.onStatus(hostFaceId
          ? ["Choose the opposite corner on the face. Use Push/Pull to extrude or cut the region.", "Öffnung: Gegenecke auf der Fläche. Danach Drücken/Ziehen durchdrücken."]
          : sheetHost
            ? ["Choose the opposite corner on the panel, then push the profile inward to cut a hole.", "Umriss: Gegenecke auf der Platte. Danach Drücken/Ziehen nach hinten schneidet das Loch."]
          : locked
            ? `Gegenecke in der Ebene (${drawingPlaneLockLabel(locked)}) — bleibt in der Luft.`
            : touch ? ['Tap the opposite corner.', 'Gegenecke antippen.']
            : ["Click the opposite corner or type dimensions. Use the arrow keys to lock the plane before or after the first click.", "Gegenecke klicken oder Maße eintippen. Pfeiltasten: Ebene sperren (vor oder nach dem ersten Klick)."]);
        updateDrawOverlay(snap);
        return;
      }
      if (active === 'circle') {
        if (sketch?.kind === 'circle') {
          const plane = { origin: sketch.centre, normal: sketch.normal };
          const { snap } = snapFor(event, sketch.centre, plane);
          if (snap) sketch.cursor = inPlane(snap.point, plane);
          const radius = sketch.cursor ? length(sub(sketch.cursor, sketch.centre)) : 0;
          const message = finishCircle(sketch, radius, sketch.segments, false);
          if (message) current.onStatus(message);
          return;
        }
        const { snap, hit } = snapFor(event);
        if (!snap) return;
        const locked = pendingPlaneLock.current;
        const hostFaceId = locked ? undefined : hostFaceForDraw(current.definition, hit.faceId);
        const sheetHost = formulaSheetHost(hit.solid, hit.side, Boolean(locked), hostFaceId);
        const homeNormal = faceNormalOf(current.definition, hostFaceId)
          ?? drawingNormal(snap.kind === 'face' ? snap.normal : snap.normal);
        const normal = locked ? drawingPlaneNormal(locked) : homeNormal;
        const centre = inPlane(snap.point, { origin: snap.point, normal });
        draw.current = {
          kind: 'circle', centre, normal, homeNormal,
          ...(locked ? { planeLock: locked } : {}),
          ...(hostFaceId ? { hostFaceId } : {}),
          ...(sheetHost ? { hostSheetBody: sheetHost } : {}),
        };
        current.onStatus(hostFaceId
          ? ["Choose a radius on the face, then pull the region outward or push it inward.", "Radius auf der Fläche wählen. Danach herausziehen oder hineindrücken."]
          : sheetHost
            ? ["Choose the radius on the panel, then push the profile inward to cut a hole.", "Umriss: Radius auf der Platte. Danach Drücken/Ziehen nach hinten schneidet das Loch."]
          : touch ? ['Tap or enter the radius.', 'Radius antippen oder eingeben.']
          : ["Click or type the radius. Use the arrow keys to lock the plane, including before the first click.", "Radius klicken oder eintippen. Pfeiltasten sperren die Ebene (auch vor dem ersten Klick)."]);
        updateDrawOverlay(snap);
        return;
      }
      if (active === 'polygon') {
        if (sketch?.kind === 'ngon') {
          const plane = { origin: sketch.centre, normal: sketch.normal };
          const { snap } = snapFor(event, sketch.centre, plane);
          if (snap) sketch.cursor = inPlane(snap.point, plane);
          const radius = sketch.cursor ? length(sub(sketch.cursor, sketch.centre)) : 0;
          const message = finishNgon(sketch, radius, false);
          if (message) current.onStatus(message);
          return;
        }
        const { snap, hit } = snapFor(event);
        if (!snap) return;
        const locked = pendingPlaneLock.current;
        const hostFaceId = locked ? undefined : hostFaceForDraw(current.definition, hit.faceId);
        const sheetHost = formulaSheetHost(hit.solid, hit.side, Boolean(locked), hostFaceId);
        const homeNormal = faceNormalOf(current.definition, hostFaceId)
          ?? drawingNormal(snap.kind === 'face' ? snap.normal : snap.normal);
        const normal = locked ? drawingPlaneNormal(locked) : homeNormal;
        const centre = inPlane(snap.point, { origin: snap.point, normal });
        draw.current = {
          kind: 'ngon', centre, normal, homeNormal, sides: polygonSides.current,
          ...(locked ? { planeLock: locked } : {}),
          ...(hostFaceId ? { hostFaceId } : {}),
          ...(sheetHost ? { hostSheetBody: sheetHost } : {}),
        };
        current.onStatus(hostFaceId
          ? `Öffnung: ${polygonSides.current}-Eck-Radius auf der Fläche. Danach Drücken/Ziehen.`
          : sheetHost
            ? `${polygonSides.current}-Eck auf der Platte: Radius klicken. Danach Drücken/Ziehen nach hinten schneidet das Loch.`
          : touch ? ['Tap the radius.', 'Radius antippen.']
          : `${polygonSides.current}-Eck: Radius klicken. Pfeiltasten sperren die Ebene.`);
        updateDrawOverlay(snap);
        return;
      }
      if (active === 'line') {
        if (sketch?.kind === 'line') {
          const plane = { origin: sketch.points[0]!, normal: sketch.normal };
          const lastPoint = sketch.points[sketch.points.length - 1]!;
          if (sketch.segment === 'arc' && sketch.arcEnd) {
            const mid = add(lastPoint, scale(sub(sketch.arcEnd, lastPoint), 0.5));
            const corners = sketchCornerPoints(sketch.points, sketch.segmentSizes);
            const { snap } = snapFor(event, mid, plane, undefined, undefined, sketch.hostFaceId, false, {
              loop: corners,
              alignWith: corners.length > 1 ? corners.slice(0, -1) : undefined,
              ...(sketch.hostSheetBody ? { preferSolid: sketch.hostSheetBody } : {}),
            });
            const cursor = snap ? inPlane(snap.point, plane) : (sketch.cursor ?? mid);
            const { bulge, semicircle } = arcBulgeFromCursor(lastPoint, sketch.arcEnd, cursor, sketch.normal, SNAP_PIXELS * pixelMm(mid));
            const sample = arcSegmentPoints(lastPoint, sketch.arcEnd, bulge, sketch.normal, { semicircle });
            if (sketch.arcCloses) {
              sketch.points.push(...sample.points.slice(0, -1));
              finishLine(sketch, true);
              return;
            }
            sketch.points.push(...sample.points);
            sketch.segmentSizes.push(sample.points.length);
            sketch.arcEnd = undefined;
            sketch.arcCloses = undefined;
            sketch.segment = 'line';
            current.onStatus(["Arc placed. Click the next point or close the profile. Press B to draw an arc.", "Bogen gesetzt. Nächsten Punkt klicken (B = Bogen) oder schließen."]);
            updateDrawOverlay(snap);
            return;
          }
          const hitStart = closeToLoopStart(
            { x: event.clientX, y: event.clientY },
            screenOf(sketch.points[0]!),
            SNAP_PIXELS,
          );
          const corners = sketchCornerPoints(sketch.points, sketch.segmentSizes);
          const lineExtras = {
            loop: corners,
            alignWith: corners.length > 1 ? corners.slice(0, -1) : undefined,
            ...(sketch.hostSheetBody ? { preferSolid: sketch.hostSheetBody } : {}),
          };
          if (sketch.segment === 'arc') {
            if (sketch.points.length >= 2 && hitStart) {
              sketch.arcEnd = sketch.points[0]!;
              sketch.arcCloses = true;
              current.onStatus(["Drag and click the arc’s peak or type its rise in millimetres. The arc snaps to a semicircle.", "Scheitel (Stich) ziehen und klicken — schnappt auf Halbkreis. Oder Stich in mm eintippen."]);
              updateDrawOverlay({ point: sketch.points[0]!, kind: 'close', label: SNAP_LABELS.close });
              return;
            }
            const { snap } = snapFor(event, lastPoint, plane, undefined, undefined, sketch.hostFaceId, false, lineExtras);
            if (snap) {
              const point = inPlane(snap.point, plane);
              if (length(sub(point, lastPoint)) > 1e-3) {
                sketch.arcEnd = point;
                sketch.arcCloses = false;
                current.onStatus(["Drag and click the arc’s peak or type its rise in millimetres. The arc snaps to a semicircle.", "Scheitel (Stich) ziehen und klicken — schnappt auf Halbkreis. Oder Stich in mm eintippen."]);
              }
            }
            updateDrawOverlay(snap);
            return;
          }
          if (sketch.points.length >= 3 && hitStart) {
            finishLine(sketch, true);
            return;
          }
          const { snap } = snapFor(
            event,
            lastPoint,
            plane,
            undefined,
            undefined,
            sketch.hostFaceId,
            false,
            lineExtras,
          );
          if (snap) {
            let point = inPlane(snap.point, plane);
            if (sketch.axis) {
              point = inPlane(
                pointOnAxis(rayAt(event.clientX, event.clientY).ray, lastPoint, AXIS_VECTORS[sketch.axis], 1, event.altKey),
                plane,
              );
            }
            sketch.points.push(point);
            sketch.segmentSizes.push(1);
            sketch.axis = undefined;
            sketch.shiftLocked = false;
            // Edge-to-edge cut: second point on a face finishes the open split immediately.
            if (sketch.hostFaceId && sketch.points.length === 2 && usesEditableGeometry(current.definition)) {
              const trial = splitGeometryFaceByPolyline(current.definition, {
                hostFaceId: sketch.hostFaceId,
                points: sketch.points,
              });
              if (trial.ok) {
                finishLine(sketch, false);
                return;
              }
              current.onStatus(trial.message);
            }
          }
          updateDrawOverlay(snap);
          return;
        }
        const { snap, hit } = snapFor(event);
        if (!snap) return;
        const locked = pendingPlaneLock.current;
        const hostFaceId = locked ? undefined : hostFaceForDraw(current.definition, hit.faceId);
        const sheetHost = formulaSheetHost(hit.solid, hit.side, Boolean(locked), hostFaceId);
        const homeNormal = faceNormalOf(current.definition, hostFaceId)
          ?? drawingNormal(snap.kind === 'face' ? snap.normal : hit.normal)
          ?? drawingNormal(undefined);
        const normal = locked ? drawingPlaneNormal(locked) : homeNormal;
        const start = inPlane(snap.point, { origin: hit.point ?? snap.point, normal });
        draw.current = {
          kind: 'line', normal, homeNormal, points: [start], segmentSizes: [], segment: 'line',
          ...(locked ? { planeLock: locked } : {}),
          ...(hostFaceId ? { hostFaceId } : {}),
          ...(sheetHost ? { hostSheetBody: sheetHost } : {}),
        };
        current.onStatus(touch
          ? ['Tap the next point or tap the first point to close the profile.', 'Nächsten Punkt antippen oder am Startpunkt schließen.']
          : hostFaceId
          ? ["Click the next point on the face. B switches to an arc. Shift locks the axis. Draw edge to edge to split the face, or close the line to draw a region.", "Auf der Fläche: nächster Punkt (B = Bogen). Bleibt in der Flächenebene. Umschalt sperrt Achse. Kante-zu-Kante teilt, Schließen = Öffnung."]
          : sheetHost
            ? ["Click points on the panel and close the profile. B switches to an arc and Shift locks the axis. Use Push/Pull to cut a hole.", "Umriss auf der Platte: Punkte setzen (B = Bogen) und schließen. Umschalt sperrt Achse. Danach Drücken/Ziehen nach hinten schneidet das Loch."]
          : ["Click the next point, or the starting point to close the profile. B switches to an arc. Use the arrow keys to lock the plane and Shift to lock an axis.", "Nächster Punkt (B = Bogen). Pfeiltasten = Ebene, Umschalt = Achse. Zum Startpunkt = schließen."]);
        updateDrawOverlay(snap);
        return;
      }
    }

    function onCancel(event: PointerEvent) {
      down = undefined;
      if (view.current.controls) view.current.controls.enabled = true;
      latest.current.onMarquee(undefined);
      if (drag.current) endDrag(true);
      if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
    }

    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || isDocumentNavigation(event.target) || isCommandMenuTarget(event.target) || modalOwnsKeyboard()) return;
      const state = drag.current;
      if (!latest.current.workbench && (event.key === 'Delete' || event.key === 'Backspace') && !state && !draw.current) {
        const target = event.target;
        if (isTypingTarget(target)) return;
        if (target instanceof HTMLElement && target.closest('[role="dialog"]')) return;
        if (latest.current.readOnly) return;
        const removed = deleteSelection(latest.current.definition, latest.current.selection, latest.current.multi);
        if (!removed) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        latest.current.onCommit({ definition: removed.definition, select: null, label: 'Löschen' }, false);
        return;
      }
      if (event.key === 'Escape') {
        if (cancelTool()) { event.preventDefault(); event.stopImmediatePropagation(); }
        return;
      }
      // Latch Ctrl/Meta on keydown so a tap without pointer-move still enables Neu/Kopie.
      if ((event.key === 'Control' || event.key === 'Meta') && state && 'copy' in state && !event.repeat) {
        latchCopy(state);
        return;
      }
      if (state?.kind === 'move' && event.key.startsWith('Arrow')) {
        event.preventDefault();
        const next = axisFromArrowKey(event.key);
        state.shiftLocked = false;
        state.axis = next && state.axis !== next ? next : undefined;
        return;
      }
      if (state?.kind === 'rotate' && event.key.startsWith('Arrow')) {
        event.preventDefault();
        const axis = axisFromArrowKey(event.key) ?? 'y';
        state.axis = axisOf(state.axis) === axis ? state.home : AXIS_VECTORS[axis];
        state.from = sub(rayPlane({ origin: add(state.pivot, scale(state.axis, 1000)), direction: scale(state.axis, -1) }, state.pivot, state.axis) ?? state.pivot, state.pivot);
        if (length(state.from) < 1e-6) state.from = axis === 'y' ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
        return;
      }
      const sketch = draw.current;
      if (sketch?.kind === 'split' && event.key.startsWith('Arrow') && !isTypingTarget(event.target)) {
        event.preventDefault();
        const step = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 1;
        if (usesEditableGeometry(latest.current.definition)) {
          const draft = geometrySplitDraft(
            latest.current.definition, sketch.body, sketch.axis, sketch.option + step, 0,
          );
          if ('error' in draft) return;
          draw.current = draft;
          latest.current.onStatus(splitStatus(draft));
          updateDrawOverlay();
          return;
        }
        const solid = latest.current.resolved?.solids.find(item => item.body === sketch.body && !item.path.length);
        if (!solid || (solid.kind !== 'box' && solid.kind !== 'sheet')) return;
        const draft = splitDraftFromOption(solid, sketch.options, sketch.option + step, sketch.cut);
        draw.current = draft;
        latest.current.onStatus(splitStatus(draft));
        updateDrawOverlay();
        return;
      }
      if (event.key.startsWith('Arrow') && !isTypingTarget(event.target)) {
        const next = axisFromArrowKey(event.key);
        const drawTool = latest.current.tool === 'rect' || latest.current.tool === 'line'
          || latest.current.tool === 'circle' || latest.current.tool === 'polygon';
        if (next && sketch && (sketch.kind === 'rect' || sketch.kind === 'circle' || sketch.kind === 'ngon' || sketch.kind === 'line')) {
          event.preventDefault();
          const lock = sketch.planeLock === next ? undefined : next;
          sketch.planeLock = lock;
          pendingPlaneLock.current = lock;
          sketch.normal = lock ? drawingPlaneNormal(lock) : sketch.homeNormal;
          if (sketch.kind === 'rect') sketch.u = planeAxes(sketch.normal);
          latest.current.onStatus(lock
            ? `Ebene: ${drawingPlaneLockLabel(lock)}. Gegenecke bleibt in dieser Ebene (nicht Boden). Nochmal dieselbe Taste löst.`
            : 'Ebene gelöst — wieder Boden oder Startfläche.');
          updateDrawOverlay();
          return;
        }
        // Before the first click: lock the drawing plane so the first point is already “in the air”.
        if (next && !sketch && drawTool && !drag.current) {
          event.preventDefault();
          const lock = pendingPlaneLock.current === next ? undefined : next;
          pendingPlaneLock.current = lock;
          latest.current.onStatus(lock
            ? `Ebene: ${drawingPlaneLockLabel(lock)}. Ersten Punkt klicken — liegt in dieser Ebene, nicht am Boden.`
            : 'Ebenensperre aus. Erster Punkt wieder auf Boden oder Fläche.');
          return;
        }
      }
      if (sketch?.kind === 'line' && !isTypingTarget(event.target)) {
        const lower = event.key.toLowerCase();
        if (!event.ctrlKey && !event.metaKey && !event.altKey && (lower === 'b' || lower === 'a')) {
          event.preventDefault();
          event.stopImmediatePropagation();
          sketch.segment = sketch.segment === 'line' ? 'arc' : 'line';
          sketch.arcEnd = undefined;
          sketch.arcCloses = undefined;
          latest.current.onStatus(sketch.segment === 'arc'
            ? 'Bogen: Endpunkt klicken, dann Scheitel (Stich). B schaltet zurück auf Gerade.'
            : 'Gerade: Nächsten Punkt klicken (B = Bogen).');
          updateDrawOverlay();
          return;
        }
        if (event.key === 'Enter' || event.key === 'Backspace') {
          event.preventDefault();
          if (event.key === 'Enter') {
            if (sketch.hostFaceId && sketch.points.length >= 2) finishLine(sketch, false);
            else if (sketch.points.length >= 3) finishLine(sketch, true);
          }
          if (event.key === 'Backspace') {
            if (sketch.arcEnd) {
              sketch.arcEnd = undefined;
              sketch.arcCloses = undefined;
              latest.current.onStatus('Bogen: Endpunkt klicken, dann Scheitel (Stich). B schaltet zurück auf Gerade.');
            } else {
              const count = sketch.segmentSizes.pop() ?? 1;
              sketch.points.splice(Math.max(0, sketch.points.length - count), count);
              if (!sketch.points.length) draw.current = undefined;
            }
            updateDrawOverlay();
          }
        }
      }
    }

    function onLeave() {
      updateHover({});
      if (!drag.current && !draw.current) setOverlay({});
    }
    target.addEventListener('pointerdown', onDown);
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onCancel);
    target.addEventListener('pointerleave', onLeave);
    window.addEventListener('keydown', onKey);
    return () => {
      target.removeEventListener('pointerdown', onDown);
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onCancel);
      target.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('keydown', onKey);
    };
    // Live tool/definition/resolved/selection live in latest + handlesRef/selectedIdsRef/view.
  }, [gl.domElement]);

  useEffect(() => { invalidate(); }, [overlay, hover, resolved, selection, multi, invalidate]);

  const colors = useMemo(() => new Map(materials.map(material => [material.key, material.color])), [materials]);
  const showLabels = !readOnly && tool === 'select' && !drag.current;
  const labelHandles = useMemo(() => {
    const seen = new Set<string>();
    return handles.filter(handle => {
      if (!selectedIds.has(handle.solid) || !handle.measure?.path || handle.kind === 'rotation') return false;
      const key = `${handle.solid}:${handle.measure.path.join('.')}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [handles, selectedIds]);

  return <>
    <ReferenceGrid />
    {surrounding && <group scale={MM}>
      {surrounding.resolved.solids.filter(solid => !surrounding.hide(solid)).map(solid =>
        <SolidMesh workspaceId={props.workspaceId} assets={props.assets} key={`ctx:${solid.id}`} solid={solid}
          materials={materials} color={colors.get(solid.material) ?? FALLBACK_COLOR} dimmed />)}
    </group>}
    <group scale={MM}>
      <group ref={model} matrixAutoUpdate={false} matrix={frameMatrix}>
        {usesEditableGeometry(definition) && <GeometryMeshes definition={definition} resolved={resolved}
          materials={materials} colors={colors}
          hoveredBody={hover.solid} hoveredFace={hover.geometryFace}
          selected={selection?.kind === 'body' ? selection.key : undefined}
          register={(id, object) => { if (object) meshes.current.set(id, object); else meshes.current.delete(id); }} />}
        {!usesEditableGeometry(definition) && resolved?.solids.map(solid => <SolidMesh workspaceId={props.workspaceId} assets={props.assets} key={solid.id} solid={solid}
          materials={materials} color={colors.get(solid.material) ?? FALLBACK_COLOR}
          selected={selectedIds.has(solid.id)} hovered={hover.solid === solid.id}
          register={object => { if (object) meshes.current.set(solid.id, object); else meshes.current.delete(solid.id); }} />)}
        {hover.face && !usesEditableGeometry(definition) && <FaceOutline solid={hover.face.solid} side={hover.face.side} edge={hover.face.edge} locked={!!hover.locked} />}
        {overlay.lines?.map((line, index) => <Line key={index} points={line.points.map(point => [point.x, point.y, point.z] as [number, number, number])}
          color={line.color} lineWidth={line.width ?? 1.5} dashed={line.dashed} dashSize={20} gapSize={12} depthTest={false} renderOrder={5} />)}
        {overlay.snap && <Html portal={props.overlay as MutableRefObject<HTMLElement>} position={[overlay.snap.point.x, overlay.snap.point.y, overlay.snap.point.z]} zIndexRange={[20, 10]}
          style={{ pointerEvents: 'none' }}>
          <span className={`snap-marker snap-${overlay.snap.kind}`} data-testid="designer-snap"
            style={overlay.snap.axis ? { color: AXIS_COLORS[overlay.snap.axis] } : undefined}>
            <i />
            <span className="snap-label">{overlay.snap.label}</span>
          </span>
        </Html>}
        {overlay.pivot && <mesh position={[overlay.pivot.x, overlay.pivot.y, overlay.pivot.z]} renderOrder={6}>
          <sphereGeometry args={[12, 12, 8]} /><meshBasicMaterial color={HIGHLIGHT} depthTest={false} />
        </mesh>}
        {overlay.label && <Html portal={props.overlay as MutableRefObject<HTMLElement>} position={[overlay.label.at.x, overlay.label.at.y, overlay.label.at.z]} zIndexRange={[30, 20]} style={{ pointerEvents: 'none' }}>
          <span className={overlay.label.locked ? 'model-live-label locked' : 'model-live-label'} data-testid="designer-live-label">
            {overlay.label.locked && <LockIcon />}{overlay.label.text}
          </span>
        </Html>}
        {showLabels && labelHandles.map(handle => {
          const locks = resolved ? handleLocks(definition, resolved, handle) : [];
          const offset = add(handle.position, scale(handle.axis, 4 * pixelMm(handle.position)));
          return <Html portal={props.overlay as MutableRefObject<HTMLElement>} key={handle.id} position={[offset.x, offset.y, offset.z]} zIndexRange={[15, 5]}>
            <button type="button" className={locks.length ? 'model-dimension locked' : 'model-dimension'} data-testid={`designer-dimension-${handle.name}`}
              title={locks.length ? `Gesperrt: ${locks.map(item => item.formula).join(', ')}` : 'Als Attribut zeigen'}
              onPointerDown={event => event.stopPropagation()} onClick={() => props.onDimension(handle)}>
              {locks.length > 0 && <LockIcon />}{handle.measure!.label} {formatMm(handle.measure!.value)}{locks.length ? ` = ${locks[0]!.formula}` : ''}
            </button>
          </Html>;
        })}
      </group>
    </group>
  </>;
}

function LockIcon() {
  return <svg className="lock-icon" viewBox="0 0 12 12" aria-label="gesperrt" role="img">
    <rect x="2" y="5.5" width="8" height="5.5" rx="1" fill="currentColor" />
    <path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
  </svg>;
}

/** Floor grid with red, green and blue axes through the origin. */
function ReferenceGrid() {
  return <group>
    <gridHelper args={[10, 20, '#b9c2c8', '#dde2e6']} position={[0, 0.0005, 0]} raycast={() => null} />
    <Line points={[[0, 0.001, 0], [5, 0.001, 0]]} color={AXIS_COLORS.x} lineWidth={1.5} />
    <Line points={[[0, 0.001, 0], [0, 0.001, 5]]} color={AXIS_COLORS.z} lineWidth={1.5} />
    <Line points={[[0, 0, 0], [0, 3, 0]]} color={AXIS_COLORS.y} lineWidth={1.5} />
    <Line points={[[0, 0.001, 0], [-5, 0.001, 0]]} color={AXIS_COLORS.x} lineWidth={1} dashed dashSize={0.05} gapSize={0.05} />
    <Line points={[[0, 0.001, 0], [0, 0.001, -5]]} color={AXIS_COLORS.z} lineWidth={1} dashed dashSize={0.05} gapSize={0.05} />
  </group>;
}

function GeometryMeshes({ definition, resolved, materials, colors, hoveredBody, hoveredFace, selected, register }: {
  definition: PartDefinition;
  resolved: ResolvedPart | undefined;
  materials: readonly PartMaterial[];
  colors: Map<string, string>;
  hoveredBody?: string;
  hoveredFace?: string;
  selected?: string;
  register: (id: string, object: Object3D | null) => void;
}) {
  const picks = useMemo(() => geometryPickSolids(definition), [definition]);
  const hasBodies = (definition.geometry?.bodies.length ?? 0) > 0;
  const bodyMaterial = useMemo(() => {
    const map = new Map<string, string | undefined>();
    for (const body of definition.geometry?.bodies ?? []) map.set(body.id, body.material);
    return map;
  }, [definition.geometry?.bodies]);
  const authored = useMemo(() => {
    if (!hasBodies || !resolved?.placementMesh?.indices.length) return undefined;
    return buildAuthoredGeometry(resolved.placementMesh);
  }, [hasBodies, resolved?.placementMesh]);
  useEffect(() => () => authored?.geometry.dispose(), [authored]);
  const authoredMaterials = useMemo(() => {
    if (!authored) return [];
    return authored.slots.map((slot, index) => {
      const stock = materials.find(item => item.key === slot.material);
      const size = authored.slotSizes[index];
      const finish = slot.finish ?? stock?.finish;
      const finished = finish
        ? stageMaterials.createSurfaceMaterial(finish, {
          faceWidthMm: size?.widthMm ?? 1000,
          faceHeightMm: size?.heightMm ?? 1000,
        })
        : null;
      const material: Material = finished ?? new MeshStandardMaterial({
        color: colors.get(slot.material) ?? FALLBACK_COLOR,
        roughness: 0.82, metalness: 0, side: DoubleSide,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      });
      material.polygonOffset = true;
      material.polygonOffsetFactor = 1;
      material.polygonOffsetUnits = 1;
      material.side = DoubleSide;
      return { material, fromFinish: finished !== null };
    });
  }, [authored, colors, materials]);
  useEffect(() => () => {
    for (const entry of authoredMaterials) {
      if (entry.fromFinish) stageMaterials.disposeSurfaceMaterial(entry.material);
      else entry.material.dispose();
    }
  }, [authoredMaterials]);

  return <>
    {authored && (
      <mesh geometry={authored.geometry} material={authoredMaterials.map(entry => entry.material)} castShadow receiveShadow raycast={() => null} dispose={null} />
    )}
    {picks.map(pickSolid => {
      const role = definition.geometry?.faces.find(face => face.id === pickSolid.faceId)?.role;
      const region = role === 'region';
      const active = hoveredFace === pickSolid.faceId;
      const bodyHit = hoveredBody === pickSolid.id || selected === pickSolid.id || selected === pickSolid.faceId;
      const matKey = bodyMaterial.get(pickSolid.id);
      return <GeometryFaceMesh key={pickSolid.faceId} pick={pickSolid}
        fill={!hasBodies || active || region}
        color={active || region ? HIGHLIGHT : ((matKey && colors.get(matKey)) || FALLBACK_COLOR)}
        highlighted={active || bodyHit || region}
        emphasized={active || region}
        register={object => register(pickSolid.faceId, object)} />;
    })}
  </>;
}

function GeometryFaceMesh({ pick, fill, color, highlighted, emphasized, register }: {
  pick: ReturnType<typeof geometryPickSolids>[number];
  fill: boolean;
  color: string;
  highlighted: boolean;
  emphasized: boolean;
  register: (object: Object3D | null) => void;
}) {
  const built = useMemo(() => {
    const geo = new BufferGeometry();
    // Lift a hair along the normal so floor faces do not z-fight the ground grid / authored mesh.
    const lift = emphasized ? 0.8 : 0.4;
    const n = pick.normal;
    const lifted = pick.positions.slice();
    for (let i = 0; i < lifted.length; i += 3) {
      lifted[i]! += n.x * lift;
      lifted[i + 1]! += n.y * lift;
      lifted[i + 2]! += n.z * lift;
    }
    geo.setAttribute('position', new Float32BufferAttribute(lifted, 3));
    geo.setIndex(new Uint32BufferAttribute(new Uint32Array(pick.indices), 1));
    geo.computeVertexNormals();
    return geo;
  }, [pick, emphasized]);
  useEffect(() => () => built.dispose(), [built]);
  const edges = useMemo(() => new EdgesGeometry(built, 20), [built]);
  useEffect(() => () => edges.dispose(), [edges]);
  const material = useMemo(() => new MeshStandardMaterial({
    color,
    roughness: 0.82, metalness: 0, side: DoubleSide,
    transparent: !fill || emphasized || highlighted,
    opacity: emphasized ? 0.72 : fill ? (highlighted ? 0.92 : 0.88) : (highlighted ? 0.22 : 0.02),
    depthWrite: fill && !emphasized,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  }), [fill, color, highlighted, emphasized]);
  useEffect(() => () => material.dispose(), [material]);
  return <group ref={register} userData={{ solidId: pick.id, faceId: pick.faceId }}>
    <mesh geometry={built} material={material} userData={{ solidId: pick.id, faceId: pick.faceId }}
      castShadow={fill && !emphasized} receiveShadow={fill && !emphasized} dispose={null} />
    <lineSegments geometry={edges} raycast={() => null} dispose={null}>
      <lineBasicMaterial color={emphasized || highlighted ? '#9a5b12' : '#33434e'} transparent opacity={emphasized ? 1 : 0.75} />
    </lineSegments>
  </group>;
}

const geometryCache = new Map<string, { geometry: BufferGeometry; edges: EdgesGeometry; users: number }>();
function acquireGeometry(solid: ResolvedSolid) {
  const { id: _id, path: _path, label: _label, finish: _finish, faceFinishes: _faceFinishes, ...shape } = solid;
  const key = JSON.stringify(shape);
  let entry = geometryCache.get(key);
  if (!entry) {
    const geometry = buildSolidGeometry(solid);
    entry = { geometry, edges: new EdgesGeometry(geometry, 25), users: 0 };
    geometryCache.set(key, entry);
  }
  entry.users++;
  return { key, entry };
}
function releaseGeometry(key: string) {
  const entry = geometryCache.get(key);
  if (!entry) return;
  entry.users--;
  if (entry.users <= 0) {
    entry.geometry.dispose();
    entry.edges.dispose();
    geometryCache.delete(key);
  }
}

/** Representative planar size of a solid, for finish tiling on a single-material mesh. */
function solidFinishSizeMm(solid: ResolvedSolid): { faceWidthMm: number; faceHeightMm: number } {
  if (solid.kind === 'sheet') {
    return { faceWidthMm: Math.max(1, solid.blank.width), faceHeightMm: Math.max(1, solid.blank.height) };
  }
  const dims = [solid.size.x, solid.size.y, solid.size.z].sort((a, b) => b - a);
  return { faceWidthMm: Math.max(1, dims[0]!), faceHeightMm: Math.max(1, dims[1]!) };
}

function SolidMesh({ workspaceId, assets, solid, materials, color, selected, hovered, dimmed, register }: {
  workspaceId: string; assets: readonly Asset[]; solid: ResolvedSolid; materials: readonly PartMaterial[];
  color: string; selected?: boolean; hovered?: boolean; dimmed?: boolean; register?: (object: Object3D | null) => void;
}) {
  const [shared, setShared] = useState<{ key: string; geometry: BufferGeometry; edges: EdgesGeometry }>();
  const shapeKey = useMemo(() => {
    const { id: _id, path: _path, label: _label, finish: _finish, faceFinishes: _faceFinishes, ...shape } = solid;
    return JSON.stringify(shape);
  }, [solid]);
  useEffect(() => {
    const { key, entry } = acquireGeometry(solid);
    setShared({ key, geometry: entry.geometry, edges: entry.edges });
    return () => releaseGeometry(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shapeKey]);
  const stock = materials.find(item => item.key === solid.material);
  const bodyFinish = solid.finish ?? stock?.finish;
  const faceFinishes = solid.faceFinishes;
  const hasFaceOverrides = Boolean(faceFinishes && Object.keys(faceFinishes).length > 0);
  const finishKey = JSON.stringify({ bodyFinish: bodyFinish ?? null, faceFinishes: faceFinishes ?? null });
  const surface = useMemo(() => {
    const size = solidFinishSizeMm(solid);
    const makeMat = (finish: typeof bodyFinish) => {
      const finished = finish
        ? stageMaterials.createSurfaceMaterial(finish, {
          faceWidthMm: size.faceWidthMm,
          faceHeightMm: size.faceHeightMm,
        })
        : null;
      const material: Material = finished ?? new MeshStandardMaterial({
        color, roughness: 0.8, metalness: 0,
      });
      if (dimmed || solid.displayOnly) {
        material.transparent = true;
        material.opacity = dimmed ? 0.18 : 0.7;
      }
      material.depthWrite = !dimmed;
      material.polygonOffset = true;
      material.polygonOffsetFactor = 1;
      material.polygonOffsetUnits = 1;
      if ('emissive' in material) {
        const lit = material as MeshStandardMaterial;
        lit.emissive.set(selected ? HIGHLIGHT : hovered ? '#6f8f8a' : '#000000');
        lit.emissiveIntensity = selected ? 0.38 : hovered ? 0.18 : 0;
      }
      material.needsUpdate = true;
      return { material, fromFinish: finished !== null };
    };
    if (!hasFaceOverrides) {
      const single = makeMat(bodyFinish);
      return { material: single.material as Material | Material[], entries: [single] };
    }
    const sideOrder = (solid.kind === 'sheet'
      ? ['edge', 'front', 'back']
      : ['right', 'left', 'top', 'bottom', 'back', 'front']) as readonly PartFaceSide[];
    const entries = sideOrder.map(side => makeMat(faceFinishes?.[side] ?? faceFinishes?.all ?? bodyFinish));
    return { material: entries.map(e => e.material) as Material | Material[], entries };
    // finishKey stands in for stock.finish and per-side faceFinishes; size comes from the solid shape.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [color, dimmed, selected, hovered, solid.displayOnly, solid.kind, solid.material, finishKey, hasFaceOverrides, materials, shapeKey]);
  useEffect(() => () => {
    for (const entry of surface.entries) {
      if (entry.fromFinish) stageMaterials.disposeSurfaceMaterial(entry.material);
      else entry.material.dispose();
    }
  }, [surface]);
  if (!shared) return null;
  return <group ref={register} userData={{ solidId: solid.id }}>
    {solid.kind === 'box' && solid.assetId && <WorkspaceMesh workspaceId={workspaceId} asset={assets.find(asset => asset.id === solid.assetId)} solid={solid} />}
    <mesh geometry={shared.geometry} material={surface.material} visible={!(solid.kind === 'box' && solid.assetId)} userData={{ solidId: solid.id }} castShadow={!dimmed} receiveShadow
      raycast={dimmed ? () => null : undefined} dispose={null} />
    <lineSegments geometry={shared.edges} raycast={() => null} dispose={null}>
      <lineBasicMaterial color={selected ? '#9a5b12' : '#33434e'} transparent opacity={dimmed ? 0.15 : 0.55} />
    </lineSegments>
  </group>;
}

function FaceOutline({ solid, side, edge, locked }: { solid: ResolvedSolid; side: PartFaceSide; edge?: Handle; locked: boolean }) {
  // Sheet rim: draw the full thickness quad, not the mid-plane segment (that looked like a lone line).
  let points: Vec3[] | undefined;
  if (edge?.segment && solid.kind === 'sheet') {
    const mid = solid.thickness / 2;
    const along = scale(quatAxes(solid.rotation).z, mid);
    const [a, b] = edge.segment;
    const frontA = sub(a, along), frontB = sub(b, along);
    const backA = add(a, along), backB = add(b, along);
    points = [frontA, frontB, backB, backA, frontA];
  } else {
    points = edge?.segment ? [edge.segment[0], edge.segment[1]] : faceLoop(solid, side);
  }
  if (!points) return null;
  return <Line points={points.map(point => [point.x, point.y, point.z] as [number, number, number])} color={locked ? '#963d2b' : HIGHLIGHT}
    lineWidth={edge ? 4 : 3} depthTest={false} renderOrder={4} />;
}
