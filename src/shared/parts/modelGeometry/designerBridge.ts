import type { PartDefinition } from '../definition.js';
import type { Handle } from '../handles.js';
import { add, cross, dot, length, normalize, scale, sub, type Vec3 } from '../math.js';
import {
  emptyGeometryDocument,
  type GeometryDocument,
  type GeometryFace,
  type WorkPlane,
} from './document.js';
import {
  drawClosedOutline, drawOnFace, extrudeFace, extrudeNewBodyFromFace, pushPullBodyFace, pushPullRegion,
} from './edit.js';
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
    // Regions: axis points into the solid so positive depth is a cut; measure starts at 0.
    const axis = face.role === 'region' ? scale(face.normal, -1) : { ...face.normal };
    handles.push({
      id: `${solid}:face:${face.id}`,
      solid,
      body: solid,
      index: [],
      kind: 'face',
      name: `face:${face.id}`,
      label: face.role === 'region' ? 'Öffnung' : 'Fläche',
      position: add(center, scale(face.normal, 0.5)),
      axis,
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
 * (SketchUp-style ghost while Drücken/Ziehen has no thickness to scale yet).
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
  | { ok: true; definition: PartDefinition; parameters: string[] }
  | { ok: false; reason: 'missing' | 'invalid'; message: string };

/**
 * Pull a loose face into a body, move a body face, push a region (cut/recess), or (with `copy`)
 * leave the face and extrude an independent Körper — SketchUp Ctrl/Option-Push/Pull.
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
    // Handle axis points into the solid; edit API uses negative depth for into-solid cuts.
    const cut = pushPullRegion(doc, faceId, -Math.abs(distance));
    if (!cut.ok) return { ok: false, reason: 'invalid', message: cut.message };
    return { ok: true, definition: withGeometry(definition, cut.document), parameters: [] };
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
  return { ok: true, definition: withGeometry(definition, extruded.document), parameters: [] };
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
    const points = loopPositions(doc, face.outer);
    if (points.length < 3) continue;
    const positions: number[] = [];
    for (const p of points) positions.push(p.x, p.y, p.z);
    const indices: number[] = [];
    for (let i = 1; i < points.length - 1; i++) indices.push(0, i, i + 1);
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
