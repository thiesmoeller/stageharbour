import type { PartBody, PartDefinition, PartFaceSide } from '../definition.js';
import type { SurfaceFinish } from '../../surfaces.js';
import type { Handle } from '../handles.js';
import type { InferenceCandidates } from '../inference.js';
import { add, cross, dot, length, normalize, scale, sub, type Vec3 } from '../math.js';
import {
  emptyGeometryDocument,
  type GeometryDocument,
  type GeometryFace,
  type WorkPlane,
} from './document.js';
import {
  bodyBounds, drawClosedOutline, drawOnFace, extrudeFace, extrudeNewBodyFromFace, moveGeometryBodies,
  pushPullBodyFace, pushPullRegion, removeGeometryBodies, rotateGeometryBodies, splitFaceByPolyline, splitGeometryBody,
} from './edit.js';
import { triangulateGeometryFace } from './placement.js';
import { loopPositions } from './validate.js';

/** True when the part is authored as editable geometry (ADR 0014), not formula bodies. */
export function usesEditableGeometry(definition: PartDefinition): boolean {
  return definition.geometry !== undefined;
}

/** Stock kinds a geometry body may take (platten, latten, zubehör, stoff). */
export const GEOMETRY_MATERIAL_KINDS = ['sheet', 'fabric', 'profile', 'hardware'] as const;

export function geometryOf(definition: PartDefinition): GeometryDocument {
  return definition.geometry ?? emptyGeometryDocument();
}

export function withGeometry(definition: PartDefinition, geometry: GeometryDocument): PartDefinition {
  return { ...definition, geometry, bodies: definition.bodies };
}

/** Removes geometry bodies and the faces that belonged only to them. */
export function withoutGeometryBodies(definition: PartDefinition, bodyIds: readonly string[]): PartDefinition {
  if (!definition.geometry || !bodyIds.length) return definition;
  return withGeometry(definition, removeGeometryBodies(definition.geometry, bodyIds));
}

function faceCentroid(doc: GeometryDocument, face: GeometryFace): Vec3 {
  const points = loopPositions(doc, face.outer);
  if (!points.length) return { ...face.origin };
  const sum = points.reduce((acc, p) => add(acc, p), { x: 0, y: 0, z: 0 });
  return scale(sum, 1 / points.length);
}

/**
 * Push/pull and pick handles for geometry faces. `solid` is the face id (loose) or body id
 * (body faces), so ModelCanvas ray picks stay keyed the same way as parametric solids.
 */
export function geometryHandles(definition: PartDefinition): Handle[] {
  const doc = definition.geometry;
  if (!doc) return [];
  const handles: Handle[] = [];
  const bodyByFace = new Map<string, string>();
  for (const body of doc.bodies) {
    for (const faceId of body.faceIds) bodyByFace.set(faceId, body.id);
  }
  for (const face of doc.faces) {
    if (face.role !== 'face' && face.role !== 'region') continue;
    const parentBody = face.role === 'region' && face.parentFaceId
      ? bodyByFace.get(face.parentFaceId)
      : bodyByFace.get(face.id);
    const solid = parentBody ?? (face.role === 'region' ? face.parentFaceId! : face.id);
    const center = faceCentroid(doc, face);
    const body = doc.bodies.find(item => item.id === solid);
    let measureValue = 0;
    if (face.role === 'face' && body) {
      const verts = body.vertexIds
        .map(id => doc.vertices.find(v => v.id === id)?.position)
        .filter((p): p is Vec3 => !!p);
      if (verts.length) {
        const along = verts.map(p => dot(p, face.normal));
        measureValue = Math.max(...along) - Math.min(...along);
      }
    }
    handles.push({
      id: `${solid}:face:${face.id}`,
      solid,
      body: solid,
      index: [],
      kind: 'face',
      name: `face:${face.id}`,
      label: face.role === 'region' ? 'Öffnung' : 'Fläche',
      position: add(center, scale(face.normal, 0.5)),
      axis: { ...face.normal },
      side: 'front',
      writes: [],
      measure: { label: face.role === 'region' ? 'Tiefe' : 'Abstand', value: measureValue },
    });
  }
  return handles;
}

/** How many drawable pieces the preview reports (bodies, else loose faces). */
export function geometryDrawableCount(definition: PartDefinition): number {
  const doc = definition.geometry;
  if (!doc) return 0;
  if (doc.bodies.length) return doc.bodies.length;
  return doc.faces.filter(face => face.role === 'face').length;
}

/** Face loop for a geometry handle (`face:<id>`), part-local millimetres. */
export function geometryFaceLoop(definition: PartDefinition, handle: Handle): Vec3[] | undefined {
  const faceId = handle.name.startsWith('face:') ? handle.name.slice('face:'.length) : undefined;
  if (!faceId || !definition.geometry) return undefined;
  const face = definition.geometry.faces.find(item => item.id === faceId);
  if (!face) return undefined;
  return loopPositions(definition.geometry, face.outer);
}

/**
 * Live extrude preview for a planar face: base loop, far loop and uprights
 * (wireframe ghost while Drücken/Ziehen has no thickness to scale yet).
 */
export function geometryExtrudePreview(
  loop: readonly Vec3[],
  axis: Vec3,
  distance: number,
): { points: Vec3[] }[] {
  if (loop.length < 3 || !(Math.abs(distance) >= 1)) return [];
  const lift = scale(normalize(axis), distance);
  const base = loop.map(point => ({ ...point }));
  const far = base.map(point => add(point, lift));
  const lines: { points: Vec3[] }[] = [
    { points: [...base, base[0]!] },
    { points: [...far, far[0]!] },
  ];
  for (let i = 0; i < base.length; i++) lines.push({ points: [base[i]!, far[i]!] });
  return lines;
}

export type GeometryDrawResult =
  | { ok: true; definition: PartDefinition; key: string }
  | { ok: false; message: string };

function projectOntoFace(doc: GeometryDocument, faceId: string, points: Vec3[]): Vec3[] | undefined {
  const host = doc.faces.find(item => item.id === faceId);
  if (!host) return undefined;
  const n = normalize(host.normal);
  return points.map(p => sub(p, scale(n, dot(sub(p, host.origin), n))));
}

/**
 * Closed outline on an existing body face → selectable region (push/pull to cut).
 * Points are projected onto the host plane.
 */
export function imprintGeometryOutline(
  definition: PartDefinition,
  input: { hostFaceId: string; points: Vec3[] },
): GeometryDrawResult {
  if (input.points.length < 3) return { ok: false, message: 'Zu wenige Punkte.' };
  const doc = geometryOf(definition);
  const projected = projectOntoFace(doc, input.hostFaceId, input.points);
  if (!projected) return { ok: false, message: 'Trägerfläche nicht gefunden.' };
  const imprint = drawOnFace(doc, input.hostFaceId, projected);
  if (!imprint.ok) return { ok: false, message: imprint.message };
  return { ok: true, definition: withGeometry(definition, imprint.document), key: imprint.regionId };
}

/**
 * Open polyline across a body face (ends on the outer boundary) → two faces.
 */
export function splitGeometryFaceByPolyline(
  definition: PartDefinition,
  input: { hostFaceId: string; points: Vec3[] },
): GeometryDrawResult {
  if (input.points.length < 2) return { ok: false, message: 'Zu wenige Punkte.' };
  const doc = geometryOf(definition);
  const projected = projectOntoFace(doc, input.hostFaceId, input.points);
  if (!projected) return { ok: false, message: 'Trägerfläche nicht gefunden.' };
  const split = splitFaceByPolyline(doc, input.hostFaceId, projected);
  if (!split.ok) return { ok: false, message: split.message };
  return { ok: true, definition: withGeometry(definition, split.document), key: split.faceIds[0] };
}

export type GeometrySplitBodyResult =
  | { ok: true; definition: PartDefinition; keys: [string, string] }
  | { ok: false; message: string };

/** Axis-aligned through-cut of a geometry body into two independent Körper. */
export function splitGeometryBodyAt(
  definition: PartDefinition,
  bodyId: string,
  axis: Vec3,
  cutPoint: Vec3,
): GeometrySplitBodyResult {
  const cut = splitGeometryBody(geometryOf(definition), bodyId, axis, cutPoint);
  if (!cut.ok) return { ok: false, message: cut.message };
  return { ok: true, definition: withGeometry(definition, cut.document), keys: cut.bodyIds };
}

/** Endpoints, midpoints and edges of geometry bodies for Designer inference. */
export function geometryInferenceCandidates(definition: PartDefinition): InferenceCandidates {
  const doc = definition.geometry;
  const points: InferenceCandidates['points'] = [];
  const edges: InferenceCandidates['edges'] = [];
  if (!doc) return { points, edges };
  const seenEdge = new Set<string>();
  const seenPoint = new Set<string>();
  const pushPoint = (point: Vec3, kind: 'endpoint' | 'midpoint', solid: string) => {
    const key = `${kind}:${point.x.toFixed(3)},${point.y.toFixed(3)},${point.z.toFixed(3)}`;
    if (seenPoint.has(key)) return;
    seenPoint.add(key);
    points.push({ point: { ...point }, kind, solid });
  };
  for (const body of doc.bodies) {
    for (const eid of body.edgeIds) {
      const e = doc.edges.find(item => item.id === eid);
      if (!e) continue;
      const a = doc.vertices.find(v => v.id === e.vertexIds[0])?.position;
      const b = doc.vertices.find(v => v.id === e.vertexIds[1])?.position;
      if (!a || !b) continue;
      const edgeKey = [e.vertexIds[0], e.vertexIds[1]].sort().join(':');
      if (seenEdge.has(edgeKey)) continue;
      seenEdge.add(edgeKey);
      edges.push({ a: { ...a }, b: { ...b }, solid: body.id });
      pushPoint(a, 'endpoint', body.id);
      pushPoint(b, 'endpoint', body.id);
      pushPoint(scale(add(a, b), 0.5), 'midpoint', body.id);
    }
  }
  // Loose faces (not yet extruded) also offer boundary snaps.
  for (const face of doc.faces) {
    if (face.role !== 'face') continue;
    if (doc.bodies.some(b => b.faceIds.includes(face.id))) continue;
    const loop = loopPositions(doc, face.outer);
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i]!;
      const b = loop[(i + 1) % loop.length]!;
      edges.push({ a: { ...a }, b: { ...b }, solid: face.id });
      pushPoint(a, 'endpoint', face.id);
      pushPoint(scale(add(a, b), 0.5), 'midpoint', face.id);
    }
  }
  return { points, edges };
}

/** Boundary endpoints/midpoints/edges of one face (for drawing on that face). */
export function geometryFaceBoundaryCandidates(
  definition: PartDefinition,
  faceId: string,
): InferenceCandidates {
  const doc = definition.geometry;
  const points: InferenceCandidates['points'] = [];
  const edges: InferenceCandidates['edges'] = [];
  if (!doc) return { points, edges };
  const face = doc.faces.find(f => f.id === faceId);
  if (!face) return { points, edges };
  const parentBody = face.parentFaceId
    ? doc.bodies.find(b => b.faceIds.includes(face.parentFaceId!))?.id
    : undefined;
  const solid = doc.bodies.find(b => b.faceIds.includes(faceId))?.id ?? parentBody ?? faceId;
  const loop = loopPositions(doc, face.outer);
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]!;
    const b = loop[(i + 1) % loop.length]!;
    edges.push({ a: { ...a }, b: { ...b }, solid });
    points.push({ point: { ...a }, kind: 'endpoint', solid });
    points.push({ point: scale(add(a, b), 0.5), kind: 'midpoint', solid });
  }
  return { points, edges };
}

/** AABB of a geometry body, for Teilen draft UI. */
export function geometryBodyBounds(
  definition: PartDefinition,
  bodyId: string,
): { min: Vec3; max: Vec3; center: Vec3; size: Vec3 } | undefined {
  const doc = definition.geometry;
  const body = doc?.bodies.find(b => b.id === bodyId);
  if (!doc || !body) return undefined;
  const bounds = bodyBounds(doc, body);
  const size = {
    x: bounds.max.x - bounds.min.x,
    y: bounds.max.y - bounds.min.y,
    z: bounds.max.z - bounds.min.z,
  };
  return {
    ...bounds,
    size,
    center: {
      x: (bounds.min.x + bounds.max.x) / 2,
      y: (bounds.min.y + bounds.max.y) / 2,
      z: (bounds.min.z + bounds.max.z) / 2,
    },
  };
}

/** Closed rectangle on a work plane → selectable planar face (or region when `hostFaceId` is set). */
export function addGeometryRect(
  definition: PartDefinition,
  input: { corner: Vec3; opposite: Vec3; u: Vec3; normal: Vec3; hostFaceId?: string },
): GeometryDrawResult {
  const v = normalize(cross(input.normal, input.u));
  const u = normalize(input.u);
  const span = sub(input.opposite, input.corner);
  const du = span.x * u.x + span.y * u.y + span.z * u.z;
  const dv = span.x * v.x + span.y * v.y + span.z * v.z;
  const a = input.corner;
  const b = add(a, scale(u, du));
  const c = add(b, scale(v, dv));
  const d = add(a, scale(v, dv));
  if (length(sub(b, a)) < 1 || length(sub(d, a)) < 1) {
    return { ok: false, message: 'Das Rechteck ist zu klein.' };
  }
  if (input.hostFaceId) {
    return imprintGeometryOutline(definition, { hostFaceId: input.hostFaceId, points: [a, b, c, d] });
  }
  const plane: WorkPlane = { origin: a, normal: normalize(input.normal), u };
  const drawn = drawClosedOutline(geometryOf(definition), { plane, points: [a, b, c, d] });
  if (!drawn.ok || !drawn.faceId) return { ok: false, message: drawn.ok ? 'Fläche fehlt.' : drawn.message };
  return { ok: true, definition: withGeometry(definition, drawn.document), key: drawn.faceId };
}

/** Regular polygon / circle outline on a plane → face (or region when `hostFaceId` is set). */
export function addGeometryOutline(
  definition: PartDefinition,
  input: { points: Vec3[]; normal: Vec3; hostFaceId?: string },
): GeometryDrawResult {
  if (input.points.length < 3) return { ok: false, message: 'Zu wenige Punkte.' };
  if (input.hostFaceId) {
    return imprintGeometryOutline(definition, { hostFaceId: input.hostFaceId, points: input.points });
  }
  const plane: WorkPlane = {
    origin: input.points[0]!,
    normal: normalize(input.normal),
    u: normalize(sub(input.points[1]!, input.points[0]!)),
  };
  const drawn = drawClosedOutline(geometryOf(definition), { plane, points: input.points });
  if (!drawn.ok || !drawn.faceId) return { ok: false, message: drawn.ok ? 'Fläche fehlt.' : drawn.message };
  return { ok: true, definition: withGeometry(definition, drawn.document), key: drawn.faceId };
}

export type GeometryPushPullResult =
  | { ok: true; definition: PartDefinition; parameters: string[]; select?: { kind: 'body'; key: string } }
  | { ok: false; reason: 'missing' | 'invalid'; message: string };

/**
 * Pull a loose face into a body, move a body face, push or pull a region, or (with `copy`)
 * leave the face and extrude an independent Körper (Ctrl/Option-Push/Pull).
 */
export function pushPullGeometryFace(
  definition: PartDefinition,
  handle: Handle,
  distance: number,
  copy = false,
): GeometryPushPullResult {
  const doc = geometryOf(definition);
  const faceId = handle.name.startsWith('face:') ? handle.name.slice('face:'.length) : undefined;
  if (!faceId) return { ok: false, reason: 'missing', message: 'Fläche nicht gefunden.' };
  const face = doc.faces.find(item => item.id === faceId);
  if (!face) return { ok: false, reason: 'missing', message: 'Fläche nicht gefunden.' };
  if (face.role === 'region') {
    if (copy) {
      return { ok: false, reason: 'invalid', message: 'Ein Öffnungsbereich erzeugt keinen neuen Körper.' };
    }
    const result = pushPullRegion(doc, faceId, distance);
    if (!result.ok) return { ok: false, reason: 'invalid', message: result.message };
    return { ok: true, definition: withGeometry(definition, result.document), parameters: [] };
  }
  if (copy) {
    if (handle.kind !== 'face') {
      return { ok: false, reason: 'invalid', message: 'Nur Flächen lassen sich als neuer Körper ziehen (Strg beim Ziehen).' };
    }
    const created = extrudeNewBodyFromFace(doc, faceId, distance);
    if (!created.ok) return { ok: false, reason: 'invalid', message: created.message };
    return { ok: true, definition: withGeometry(definition, created.document), parameters: [] };
  }
  const owned = doc.bodies.some(body => body.faceIds.includes(faceId));
  if (owned) {
    const moved = pushPullBodyFace(doc, faceId, distance);
    if (!moved.ok) return { ok: false, reason: 'invalid', message: moved.message };
    return { ok: true, definition: withGeometry(definition, moved.document), parameters: [] };
  }
  const extruded = extrudeFace(doc, faceId, distance);
  if (!extruded.ok) return { ok: false, reason: 'invalid', message: extruded.message };
  return { ok: true, definition: withGeometry(definition, extruded.document), parameters: [],
    select: { kind: 'body', key: extruded.bodyId } };
}

/** Rigid move of one or more geometry bodies. */
export function moveGeometrySelection(
  definition: PartDefinition,
  bodyIds: readonly string[],
  delta: Vec3,
): GeometryPushPullResult {
  if (!bodyIds.length) return { ok: false, reason: 'missing', message: 'Kein Körper ausgewählt.' };
  const moved = moveGeometryBodies(geometryOf(definition), bodyIds, delta);
  if (!moved.ok) return { ok: false, reason: 'invalid', message: moved.message };
  return { ok: true, definition: withGeometry(definition, moved.document), parameters: [] };
}

/** Rigid turn of geometry bodies about `pivot`. */
export function rotateGeometrySelection(
  definition: PartDefinition,
  bodyIds: readonly string[],
  axis: Vec3,
  degrees: number,
  pivot: Vec3,
): GeometryPushPullResult {
  if (!bodyIds.length) return { ok: false, reason: 'missing', message: 'Kein Körper ausgewählt.' };
  const turned = rotateGeometryBodies(geometryOf(definition), bodyIds, axis, degrees, pivot);
  if (!turned.ok) return { ok: false, reason: 'invalid', message: turned.message };
  return { ok: true, definition: withGeometry(definition, turned.document), parameters: [] };
}

/** Assign or clear the stock material on a geometry body. */
export function setGeometryBodyMaterial(
  definition: PartDefinition,
  bodyId: string,
  material: string | undefined,
): GeometryPushPullResult {
  const doc = structuredClone(geometryOf(definition));
  const body = doc.bodies.find(item => item.id === bodyId);
  if (!body) return { ok: false, reason: 'missing', message: 'Körper nicht gefunden.' };
  if (material === undefined) delete body.material;
  else body.material = material;
  return { ok: true, definition: withGeometry(definition, doc), parameters: [] };
}

/** Assign or clear a surface finish (PBR library, RAL paint, or workspace surface) on a geometry body. */
export function setGeometryBodyFinish(
  definition: PartDefinition,
  bodyId: string,
  finish: import('../../surfaces.js').SurfaceFinish | undefined,
): GeometryPushPullResult {
  const doc = structuredClone(geometryOf(definition));
  const body = doc.bodies.find(item => item.id === bodyId);
  if (!body) return { ok: false, reason: 'missing', message: 'Körper nicht gefunden.' };
  if (finish === undefined) delete body.finish;
  else body.finish = finish;
  return { ok: true, definition: withGeometry(definition, doc), parameters: [] };
}

/** Assign or clear a surface finish override on a single geometry face. */
export function setGeometryFaceFinish(
  definition: PartDefinition,
  faceId: string,
  finish: import('../../surfaces.js').SurfaceFinish | undefined,
): GeometryPushPullResult {
  const doc = structuredClone(geometryOf(definition));
  const face = doc.faces.find(item => item.id === faceId);
  if (!face) return { ok: false, reason: 'missing', message: 'Fläche nicht gefunden.' };
  if (finish === undefined) delete face.finish;
  else face.finish = finish;
  return { ok: true, definition: withGeometry(definition, doc), parameters: [] };
}

/** Face meshes for ray picking: one triangle fan per face, `userData.solidId` = face or body id. */
export function geometryPickSolids(definition: PartDefinition): {
  id: string;
  faceId: string;
  positions: number[];
  indices: number[];
  normal: Vec3;
}[] {
  const doc = definition.geometry;
  if (!doc) return [];
  const bodyByFace = new Map<string, string>();
  for (const body of doc.bodies) {
    for (const faceId of body.faceIds) bodyByFace.set(faceId, body.id);
  }
  const solids: {
    id: string;
    faceId: string;
    positions: number[];
    indices: number[];
    normal: Vec3;
  }[] = [];
  for (const face of doc.faces) {
    if (face.role !== 'face' && face.role !== 'region') continue;
    const tri = triangulateGeometryFace(doc, face);
    if (tri.positions.length < 3 || tri.indices.length < 3) continue;
    const positions: number[] = [];
    for (const p of tri.positions) positions.push(p.x, p.y, p.z);
    const indices = [...tri.indices];
    const parentBody = face.role === 'region' && face.parentFaceId
      ? bodyByFace.get(face.parentFaceId)
      : bodyByFace.get(face.id);
    solids.push({
      id: parentBody ?? face.id,
      faceId: face.id,
      positions,
      indices,
      normal: face.normal,
    });
  }
  return solids;
}

export type PartPaintTarget = {
  bodyKey: string;
  side?: PartFaceSide;
  faceId?: string;
  wholeBody?: boolean;
};

/**
 * Paint-bucket edit for both editable-geometry B-rep parts (any face or whole body)
 * and parametric bodies (`box`, `beam`, `sheet` per-side `faceFinishes` or whole-body `finish`).
 * Passing `finish: undefined` erases/clears the finish back to the inherited default.
 */
export function applyPartPaint(
  definition: PartDefinition,
  target: PartPaintTarget,
  finish: SurfaceFinish | undefined,
): { ok: true; definition: PartDefinition; label: string } | { ok: false; message: string } {
  const doc = definition.geometry;
  if (doc) {
    const body = doc.bodies.find(item => item.id === target.bodyKey)
      ?? (target.faceId ? doc.bodies.find(item => item.faceIds.includes(target.faceId!)) : undefined);
    if (!target.wholeBody && target.faceId && doc.faces.some(item => item.id === target.faceId)) {
      const res = setGeometryFaceFinish(definition, target.faceId, finish);
      if (!res.ok) return res;
      return { ok: true, definition: res.definition, label: finish ? 'Fläche angestrichen' : 'Flächen-Oberfläche entfernt' };
    }
    if (body) {
      const nextDoc = structuredClone(doc);
      const nextBody = nextDoc.bodies.find(item => item.id === body.id)!;
      if (finish) nextBody.finish = finish;
      else delete nextBody.finish;
      // Painting the whole body clears per-face overrides on that body so the whole body updates uniformly.
      for (const face of nextDoc.faces) {
        if (nextBody.faceIds.includes(face.id)) delete face.finish;
      }
      return {
        ok: true,
        definition: withGeometry(definition, nextDoc),
        label: finish ? 'Körper angestrichen' : 'Körper-Oberfläche entfernt',
      };
    }
  }
  const idx = definition.bodies.findIndex(item => item.key === target.bodyKey);
  if (idx < 0) return { ok: false, message: 'Körper nicht gefunden.' };
  const body = definition.bodies[idx]!;
  if (body.kind === 'mesh') return { ok: false, message: 'Importierte 3D-Meshes behalten ihre eigene Textur.' };
  let nextBody: PartBody;
  if (target.wholeBody || !target.side) {
    const { finish: _oldFinish, faceFinishes: _oldFaceFinishes, ...rest } = body;
    nextBody = (finish ? { ...rest, finish } : rest) as PartBody;
  } else {
    const nextFaces: Partial<Record<PartFaceSide, SurfaceFinish>> = { ...(body.faceFinishes ?? {}) };
    if (finish) nextFaces[target.side] = finish;
    else delete nextFaces[target.side];
    const { faceFinishes: _oldFaceFinishes, ...rest } = body;
    nextBody = (Object.keys(nextFaces).length > 0 ? { ...rest, faceFinishes: nextFaces } : rest) as PartBody;
  }
  const nextBodies = definition.bodies.map((item, i) => (i === idx ? nextBody : item));
  return {
    ok: true,
    definition: { ...definition, bodies: nextBodies },
    label: target.wholeBody
      ? (finish ? 'Körper angestrichen' : 'Körper-Oberfläche entfernt')
      : (finish ? 'Fläche angestrichen' : 'Flächen-Oberfläche entfernt'),
  };
}
