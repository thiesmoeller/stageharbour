import {
  add, boundsOf, cross, dot, length, normalize, quatFromAxisAngle, rotate as rotateVec, scale, sub, type Vec3,
} from '../math.js';
import {
  allocId, bodyEdges, bodyFaces, cloneDocument,
  type GeometryBody, type GeometryDocument, type GeometryEdge, type GeometryFace, type GeometryId,
  type GeometryVertex, type WorkPlane,
} from './document.js';
import { repairSelfIntersectingPolygon3 } from './polygonRepair.js';
import { documentValid, loopPositions, pointsPlanar, polygonNormal } from './validate.js';

export type EditFailure = { ok: false; message: string };
export type DrawResult = { ok: true; document: GeometryDocument; faceId?: GeometryId; contourId?: GeometryId } | EditFailure;
export type ExtrudeResult = { ok: true; document: GeometryDocument; bodyId: GeometryId } | EditFailure;
export type MoveResult = { ok: true; document: GeometryDocument } | EditFailure;
export type ImprintResult = { ok: true; document: GeometryDocument; regionId: GeometryId } | EditFailure;
export type PushPullResult =
  | { ok: true; document: GeometryDocument; kind: 'through' | 'blind' | 'extrude' }
  | EditFailure;
export type SplitFaceResult =
  | { ok: true; document: GeometryDocument; faceIds: [GeometryId, GeometryId] }
  | EditFailure;
export type SplitBodyGeomResult =
  | { ok: true; document: GeometryDocument; bodyIds: [GeometryId, GeometryId] }
  | EditFailure;

const EPS = 1e-6;
const PLAN_EPS = 1e-3;

function fail(message: string): EditFailure {
  return { ok: false, message };
}

function vertex(doc: GeometryDocument, id: GeometryId): GeometryVertex | undefined {
  return doc.vertices.find(v => v.id === id);
}

function edge(doc: GeometryDocument, id: GeometryId): GeometryEdge | undefined {
  return doc.edges.find(e => e.id === id);
}

function face(doc: GeometryDocument, id: GeometryId): GeometryFace | undefined {
  return doc.faces.find(f => f.id === id);
}

function near(a: Vec3, b: Vec3, tolerance = PLAN_EPS): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= tolerance;
}

function addVertex(doc: GeometryDocument, position: Vec3): GeometryVertex {
  const existing = doc.vertices.find(v => near(v.position, position));
  if (existing) return existing;
  const created: GeometryVertex = { id: allocId(doc), position: { ...position } };
  doc.vertices.push(created);
  return created;
}

function addEdge(doc: GeometryDocument, a: GeometryId, b: GeometryId): GeometryEdge {
  const existing = doc.edges.find(e =>
    (e.vertexIds[0] === a && e.vertexIds[1] === b) || (e.vertexIds[0] === b && e.vertexIds[1] === a),
  );
  if (existing) return existing;
  const created: GeometryEdge = { id: allocId(doc), vertexIds: [a, b], curve: 'line' };
  doc.edges.push(created);
  return created;
}

function loopFromPoints(doc: GeometryDocument, points: Vec3[]): GeometryFace['outer'] | undefined {
  if (points.length < 3) return undefined;
  const verts = points.map(p => addVertex(doc, p));
  const edgeIds: GeometryId[] = [];
  const reversed: boolean[] = [];
  for (let i = 0; i < verts.length; i++) {
    const a = verts[i]!;
    const b = verts[(i + 1) % verts.length]!;
    const e = addEdge(doc, a.id, b.id);
    edgeIds.push(e.id);
    reversed.push(e.vertexIds[0] !== a.id);
  }
  return { edgeIds, reversed };
}

function commit(doc: GeometryDocument): MoveResult {
  const check = documentValid(doc);
  if (!check.ok) return fail(check.message);
  return { ok: true, document: doc };
}

/**
 * Draw a polyline on a work plane. A closed outline (≥3 points) becomes a selectable face.
 * An open contour is kept for further drawing alongside existing solids.
 */
export function drawClosedOutline(
  source: GeometryDocument,
  input: { plane: WorkPlane; points: Vec3[]; closed?: boolean },
): DrawResult {
  const doc = cloneDocument(source);
  const closed = input.closed !== false;
  if (input.points.length < 2) return fail('Zu wenige Punkte.');
  if (!closed) {
    if (input.points.length < 2) return fail('Zu wenige Punkte.');
    const verts = input.points.map(p => addVertex(doc, p));
    const edgeIds: GeometryId[] = [];
    for (let i = 0; i < verts.length - 1; i++) {
      edgeIds.push(addEdge(doc, verts[i]!.id, verts[i + 1]!.id).id);
    }
    const contourId = allocId(doc);
    doc.openContours.push({
      id: contourId,
      edgeIds,
      vertexIds: verts.map(v => v.id),
    });
    return { ok: true, document: doc, contourId };
  }
  if (input.points.length < 3) return fail('Eine geschlossene Fläche braucht mindestens drei Punkte.');
  if (!pointsPlanar(input.points)) return fail('Die Punkte liegen nicht in einer Ebene.');
  const normal = polygonNormal(input.points);
  const planeNormal = length(normal) > EPS ? normal : input.plane.normal;
  // Stars and other self-crossing outlines → simple non-zero fill boundary.
  const outline = repairSelfIntersectingPolygon3(input.points, planeNormal) ?? input.points;
  const loop = loopFromPoints(doc, outline);
  if (!loop) return fail('Umriss ungültig.');
  if (dot(polygonNormal(outline), input.plane.normal) < 0) {
    // Match the work-plane normal orientation.
    loop.edgeIds.reverse();
    loop.reversed.reverse();
    for (let i = 0; i < loop.reversed.length; i++) loop.reversed[i] = !loop.reversed[i];
  }
  const faceId = allocId(doc);
  doc.faces.push({
    id: faceId,
    outer: loop,
    holes: [],
    normal: length(normal) > EPS && dot(normal, input.plane.normal) >= 0 ? normal : { ...input.plane.normal },
    origin: { ...outline[0]! },
    role: 'face',
  });
  return { ok: true, document: doc, faceId };
}

/** Pull a loose planar face into a solid body (or thicken further along its normal). */
export function extrudeFace(source: GeometryDocument, faceId: GeometryId, depth: number): ExtrudeResult {
  if (!(Math.abs(depth) >= 1)) return fail('Die Tiefe muss mindestens 1 mm sein.');
  const doc = cloneDocument(source);
  const base = face(doc, faceId);
  if (!base || base.role !== 'face') return fail('Fläche nicht gefunden.');
  if (doc.bodies.some(b => b.faceIds.includes(faceId))) return fail('Die Fläche gehört schon zu einem Körper.');

  const bottom = loopPositions(doc, base.outer);
  if (bottom.length < 3) return fail('Fläche ungültig.');
  const direction = scale(base.normal, depth);
  const topPoints = bottom.map(p => add(p, direction));

  const bottomLoop = base.outer;
  const topLoop = loopFromPoints(doc, topPoints);
  if (!topLoop) return fail('Extrusion fehlgeschlagen.');

  // Flip top so its normal points outward (same as extrusion direction when depth > 0).
  if (depth > 0) {
    topLoop.edgeIds.reverse();
    topLoop.reversed.reverse();
    for (let i = 0; i < topLoop.reversed.length; i++) topLoop.reversed[i] = !topLoop.reversed[i];
  }

  const topFaceId = allocId(doc);
  const topNormal = depth > 0 ? { ...base.normal } : scale(base.normal, -1);
  doc.faces.push({
    id: topFaceId,
    outer: topLoop,
    holes: [],
    normal: topNormal,
    origin: { ...topPoints[0]! },
    role: 'face',
  });

  const sideFaceIds: GeometryId[] = [];
  const sideEdgeIds: GeometryId[] = [];
  for (let i = 0; i < bottom.length; i++) {
    const b0 = bottom[i]!;
    const b1 = bottom[(i + 1) % bottom.length]!;
    const t0 = topPoints[i]!;
    const t1 = topPoints[(i + 1) % bottom.length]!;
    const quad = [b0, b1, t1, t0];
    const sideLoop = loopFromPoints(doc, quad);
    if (!sideLoop) continue;
    const n = polygonNormal(quad);
    // Outward: away from centroid of bottom.
    const centroid = bottom.reduce((acc, p) => add(acc, p), { x: 0, y: 0, z: 0 });
    const centre = scale(centroid, 1 / bottom.length);
    const mid = scale(add(b0, b1), 0.5);
    if (dot(n, sub(mid, centre)) < 0) {
      sideLoop.edgeIds.reverse();
      sideLoop.reversed.reverse();
      for (let j = 0; j < sideLoop.reversed.length; j++) sideLoop.reversed[j] = !sideLoop.reversed[j];
    }
    const sideId = allocId(doc);
    doc.faces.push({
      id: sideId,
      outer: sideLoop,
      holes: [],
      normal: polygonNormal(loopPositions(doc, sideLoop)),
      origin: { ...b0 },
      role: 'face',
    });
    sideFaceIds.push(sideId);
    for (const eid of sideLoop.edgeIds) sideEdgeIds.push(eid);
  }

  // Flip base normal to point outward (opposite extrusion when depth > 0).
  if (depth > 0) {
    base.normal = scale(base.normal, -1);
    bottomLoop.edgeIds.reverse();
    bottomLoop.reversed.reverse();
    for (let i = 0; i < bottomLoop.reversed.length; i++) bottomLoop.reversed[i] = !bottomLoop.reversed[i];
  }

  const allFaceIds = [faceId, topFaceId, ...sideFaceIds];
  const edgeIdSet = new Set<GeometryId>([
    ...bottomLoop.edgeIds,
    ...topLoop.edgeIds,
    ...sideEdgeIds,
  ]);
  const vertexIdSet = new Set<GeometryId>();
  for (const eid of edgeIdSet) {
    const e = edge(doc, eid);
    if (!e) continue;
    vertexIdSet.add(e.vertexIds[0]);
    vertexIdSet.add(e.vertexIds[1]);
  }

  const bodyId = allocId(doc);
  doc.bodies.push({
    id: bodyId,
    faceIds: allFaceIds,
    edgeIds: [...edgeIdSet],
    vertexIds: [...vertexIdSet],
    solid: true,
  });

  const check = documentValid(doc);
  if (!check.ok) return fail(check.message);
  return { ok: true, document: doc, bodyId };
}

/** Vertices that share the plan position of `ids` (same x,z) so a plywood edge moves through thickness. */
function stackedVertices(doc: GeometryDocument, body: GeometryBody, ids: readonly GeometryId[]): GeometryId[] {
  const targets = new Set(ids);
  const seeds = ids.map(id => vertex(doc, id)).filter((v): v is GeometryVertex => v !== undefined);
  for (const vid of body.vertexIds) {
    const v = vertex(doc, vid);
    if (!v) continue;
    if (seeds.some(s => Math.abs(s.position.x - v.position.x) <= PLAN_EPS && Math.abs(s.position.z - v.position.z) <= PLAN_EPS)) {
      targets.add(vid);
    }
  }
  return [...targets];
}

function bodyOwningEdge(doc: GeometryDocument, edgeId: GeometryId): GeometryBody | undefined {
  return doc.bodies.find(b => b.edgeIds.includes(edgeId));
}

function bodyOwningVertex(doc: GeometryDocument, vertexId: GeometryId): GeometryBody | undefined {
  return doc.bodies.find(b => b.vertexIds.includes(vertexId));
}

function faceIsPlanar(doc: GeometryDocument, f: GeometryFace, tolerance = 1e-3): boolean {
  const points = loopPositions(doc, f.outer);
  if (points.length < 3) return false;
  const n = polygonNormal(points);
  if (length(n) < EPS) return false;
  const o = points[0]!;
  return points.every(p => Math.abs(dot(sub(p, o), n)) <= tolerance);
}

/** Split a non-planar outer loop into planar triangle faces (ADR fold/crease on commit). */
function splitNonPlanarFace(doc: GeometryDocument, body: GeometryBody, f: GeometryFace) {
  if (f.holes.length > 0) return; // leave holed faces; validate will refuse if warped
  const points = loopPositions(doc, f.outer);
  if (points.length < 4) return;
  const preferred = f.normal;
  const newFaceIds: GeometryId[] = [];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[0]!;
    const b = points[i]!;
    const c = points[i + 1]!;
    const tri = [a, b, c];
    if (length(cross(sub(b, a), sub(c, a))) < EPS) continue;
    const loop = loopFromPoints(doc, tri);
    if (!loop) continue;
    let n = polygonNormal(tri);
    if (dot(n, preferred) < 0) {
      loop.edgeIds.reverse();
      loop.reversed.reverse();
      for (let j = 0; j < loop.reversed.length; j++) loop.reversed[j] = !loop.reversed[j];
      n = scale(n, -1);
    }
    const id = allocId(doc);
    doc.faces.push({
      id,
      outer: loop,
      holes: [],
      normal: n,
      origin: { ...a },
      role: 'face',
    });
    newFaceIds.push(id);
    for (const eid of loop.edgeIds) {
      if (!body.edgeIds.includes(eid)) body.edgeIds.push(eid);
    }
  }
  if (newFaceIds.length === 0) return;
  body.faceIds = body.faceIds.filter(id => id !== f.id).concat(newFaceIds);
  doc.faces = doc.faces.filter(face => face.id !== f.id);
}

function refreshFacePlanes(doc: GeometryDocument, body: GeometryBody) {
  for (const f of [...bodyFaces(doc, body)]) {
    if (!faceIsPlanar(doc, f)) {
      splitNonPlanarFace(doc, body, f);
      continue;
    }
    const points = loopPositions(doc, f.outer);
    if (points.length < 3) continue;
    const n = polygonNormal(points);
    if (length(n) > EPS) {
      f.normal = dot(n, f.normal) < 0 ? scale(n, -1) : n;
    }
    f.origin = { ...points[0]! };
  }
}

function loopVertexIds(doc: GeometryDocument, loop: GeometryFace['outer']): GeometryId[] {
  const ids: GeometryId[] = [];
  for (let i = 0; i < loop.edgeIds.length; i++) {
    const e = edge(doc, loop.edgeIds[i]!);
    if (!e) continue;
    ids.push(loop.reversed[i] ? e.vertexIds[1]! : e.vertexIds[0]!);
  }
  return ids;
}

/** Always allocate — a new Körper must not share vertices with the source face. */
function uniqueVertex(doc: GeometryDocument, position: Vec3): GeometryVertex {
  const created: GeometryVertex = { id: allocId(doc), position: { ...position } };
  doc.vertices.push(created);
  return created;
}

function uniqueEdge(doc: GeometryDocument, a: GeometryId, b: GeometryId): GeometryEdge {
  const created: GeometryEdge = { id: allocId(doc), vertexIds: [a, b], curve: 'line' };
  doc.edges.push(created);
  return created;
}

/**
 * Ctrl+Neu: leave the face in place and extrude an independent solid from a copy of its outline
 * (Ctrl/Option-Push/Pull → new distinct Körper).
 * Vertices are unique vs the source body, but shared among faces of the new prism so push/pull works.
 */
export function extrudeNewBodyFromFace(
  source: GeometryDocument,
  faceId: GeometryId,
  depth: number,
  material?: string,
): ExtrudeResult {
  if (!(Math.abs(depth) >= 1)) return fail('Die Tiefe muss mindestens 1 mm sein.');
  const doc = cloneDocument(source);
  const base = face(doc, faceId);
  if (!base || base.role !== 'face') return fail('Fläche nicht gefunden.');
  const bottomPts = loopPositions(doc, base.outer);
  if (bottomPts.length < 3) return fail('Fläche ungültig.');
  const direction = scale(base.normal, depth);
  const topPts = bottomPts.map(p => add(p, direction));
  const n = bottomPts.length;

  // Shared rings: sides reuse these verts so push/pull thickens the solid.
  const bottomVerts = bottomPts.map(p => uniqueVertex(doc, p));
  const topVerts = topPts.map(p => uniqueVertex(doc, p));
  const bottomEdges: GeometryEdge[] = [];
  const topEdges: GeometryEdge[] = [];
  const uprights: GeometryEdge[] = [];
  for (let i = 0; i < n; i++) {
    bottomEdges.push(uniqueEdge(doc, bottomVerts[i]!.id, bottomVerts[(i + 1) % n]!.id));
    topEdges.push(uniqueEdge(doc, topVerts[i]!.id, topVerts[(i + 1) % n]!.id));
    uprights.push(uniqueEdge(doc, bottomVerts[i]!.id, topVerts[i]!.id));
  }

  const ringLoop = (edges: readonly GeometryEdge[], verts: readonly GeometryVertex[], flip: boolean): GeometryFace['outer'] => {
    const edgeIds = edges.map(e => e.id);
    const reversed = edges.map((e, i) => e.vertexIds[0] !== verts[i]!.id);
    if (!flip) return { edgeIds, reversed };
    return {
      edgeIds: [...edgeIds].reverse(),
      reversed: reversed.map(r => !r).reverse(),
    };
  };

  const bottomLoop = ringLoop(bottomEdges, bottomVerts, depth > 0);
  const topLoop = ringLoop(topEdges, topVerts, depth <= 0);
  const bottomFaceId = allocId(doc);
  const topFaceId = allocId(doc);
  doc.faces.push({
    id: bottomFaceId,
    outer: bottomLoop,
    holes: [],
    normal: depth > 0 ? scale(base.normal, -1) : { ...base.normal },
    origin: { ...bottomPts[0]! },
    role: 'face',
  });
  doc.faces.push({
    id: topFaceId,
    outer: topLoop,
    holes: [],
    normal: depth > 0 ? { ...base.normal } : scale(base.normal, -1),
    origin: { ...topPts[0]! },
    role: 'face',
  });

  const sideFaceIds: GeometryId[] = [];
  const centroid = bottomPts.reduce((acc, p) => add(acc, p), { x: 0, y: 0, z: 0 });
  const centre = scale(centroid, 1 / n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const b0 = bottomVerts[i]!;
    const b1 = bottomVerts[j]!;
    const t0 = topVerts[i]!;
    const t1 = topVerts[j]!;
    const eBottom = bottomEdges[i]!;
    const eTop = topEdges[i]!;
    const eUp0 = uprights[i]!;
    const eUp1 = uprights[j]!;
    // Walk b0 → b1 → t1 → t0.
    let edgeIds = [eBottom.id, eUp1.id, eTop.id, eUp0.id];
    let reversed = [
      eBottom.vertexIds[0] !== b0.id,
      eUp1.vertexIds[0] !== b1.id,
      eTop.vertexIds[0] !== t1.id,
      eUp0.vertexIds[0] !== t0.id,
    ];
    const quad = [b0.position, b1.position, t1.position, t0.position];
    let normal = polygonNormal(quad);
    const mid = scale(add(b0.position, b1.position), 0.5);
    if (dot(normal, sub(mid, centre)) < 0) {
      edgeIds = [...edgeIds].reverse();
      reversed = reversed.map(r => !r).reverse();
      normal = polygonNormal(loopPositions(doc, { edgeIds, reversed }));
    }
    const sideId = allocId(doc);
    doc.faces.push({
      id: sideId,
      outer: { edgeIds, reversed },
      holes: [],
      normal,
      origin: { ...b0.position },
      role: 'face',
    });
    sideFaceIds.push(sideId);
  }

  const owner = doc.bodies.find(b => b.faceIds.includes(faceId));
  const bodyId = allocId(doc);
  doc.bodies.push({
    id: bodyId,
    faceIds: [bottomFaceId, topFaceId, ...sideFaceIds],
    edgeIds: [...bottomEdges, ...topEdges, ...uprights].map(e => e.id),
    vertexIds: [...bottomVerts, ...topVerts].map(v => v.id),
    solid: true,
    ...(material !== undefined ? { material }
      : owner?.material !== undefined ? { material: owner.material }
      : {}),
  });

  const check = documentValid(doc);
  if (!check.ok) return fail(check.message);
  return { ok: true, document: doc, bodyId };
}

/**
 * Move every vertex of a body face along its normal (push/pull on a solid face).
 * Shared side edges follow because they use the same vertices.
 */
export function pushPullBodyFace(source: GeometryDocument, faceId: GeometryId, distance: number): MoveResult {
  if (!(Math.abs(distance) >= 1)) return fail('Die Tiefe muss mindestens 1 mm sein.');
  const doc = cloneDocument(source);
  const f = face(doc, faceId);
  if (!f || f.role !== 'face') return fail('Fläche nicht gefunden.');
  const body = doc.bodies.find(b => b.faceIds.includes(faceId));
  if (!body) return fail('Die Fläche gehört zu keinem Körper.');
  const normal = normalize(f.normal);
  const allVerts = body.vertexIds
    .map(id => vertex(doc, id)?.position)
    .filter((p): p is Vec3 => !!p);
  if (!allVerts.length) return fail('Körper ist leer.');
  const levels = allVerts.map(p => dot(p, normal));
  const minLevel = Math.min(...levels);
  const maxLevel = Math.max(...levels);
  const faceBase = loopVertexIds(doc, f.outer)
    .map(id => vertex(doc, id)?.position)
    .filter((p): p is Vec3 => !!p);
  const faceLevel = faceBase.reduce((sum, p) => sum + dot(p, normal), 0) / Math.max(1, faceBase.length);
  const outerFace = Math.abs(faceLevel - minLevel) <= PLAN_EPS || Math.abs(faceLevel - maxLevel) <= PLAN_EPS;

  // Inner walls may move, but only until they touch the outer skin (no CSG topological remesh).
  let usedDistance = distance;
  if (!outerFace) {
    const next = faceLevel + distance;
    const clamped = Math.min(maxLevel - 1, Math.max(minLevel + 1, next));
    usedDistance = clamped - faceLevel;
    if (Math.abs(usedDistance) < EPS) {
      return fail('Die Innenfläche liegt bereits an der Außenwand.');
    }
  }
  const delta = scale(normal, usedDistance);
  const moved = new Set<GeometryId>();
  for (const loop of [f.outer, ...f.holes]) {
    for (const id of loopVertexIds(doc, loop)) {
      if (moved.has(id)) continue;
      moved.add(id);
      const v = vertex(doc, id);
      if (v) v.position = add(v.position, delta);
    }
  }
  // Moving an outer wall drags same-direction inner opening walls with it.
  if (outerFace) {
    for (const other of bodyFaces(doc, body)) {
      if (other.id === f.id || dot(other.normal, normal) <= 0.9) continue;
      const points = loopPositions(doc, other.outer);
      if (!points.length) continue;
      const level = points.reduce((sum, p) => sum + dot(p, normal), 0) / points.length;
      if (level <= minLevel + PLAN_EPS || level >= maxLevel - PLAN_EPS) continue;
      for (const id of loopVertexIds(doc, other.outer)) {
        if (moved.has(id)) continue;
        moved.add(id);
        const v = vertex(doc, id);
        if (v) v.position = add(v.position, delta);
      }
    }
  }
  refreshFacePlanes(doc, body);
  return commit(doc);
}

export function moveEdge(source: GeometryDocument, edgeId: GeometryId, delta: Vec3): MoveResult {
  const doc = cloneDocument(source);
  const e = edge(doc, edgeId);
  if (!e) return fail('Kante nicht gefunden.');
  const body = bodyOwningEdge(doc, edgeId);
  const moveIds = body ? stackedVertices(doc, body, e.vertexIds) : [...e.vertexIds];
  for (const id of moveIds) {
    const v = vertex(doc, id);
    if (!v) continue;
    v.position = add(v.position, delta);
  }
  if (body) refreshFacePlanes(doc, body);
  return commit(doc);
}

export function moveVertex(source: GeometryDocument, vertexId: GeometryId, delta: Vec3): MoveResult {
  const doc = cloneDocument(source);
  const body = bodyOwningVertex(doc, vertexId);
  const moveIds = body ? stackedVertices(doc, body, [vertexId]) : [vertexId];
  for (const id of moveIds) {
    const v = vertex(doc, id);
    if (!v) return fail('Punkt nicht gefunden.');
    v.position = add(v.position, delta);
  }
  if (body) refreshFacePlanes(doc, body);
  return commit(doc);
}

export function rotateEdge(
  source: GeometryDocument,
  edgeId: GeometryId,
  input: { pivot: Vec3; axis: Vec3; degrees: number },
): MoveResult {
  const doc = cloneDocument(source);
  const e = edge(doc, edgeId);
  if (!e) return fail('Kante nicht gefunden.');
  const body = bodyOwningEdge(doc, edgeId);
  const moveIds = body ? stackedVertices(doc, body, e.vertexIds) : [...e.vertexIds];
  const quat = quatFromAxisAngle(normalize(input.axis), input.degrees * Math.PI / 180);
  for (const id of moveIds) {
    const v = vertex(doc, id);
    if (!v) continue;
    v.position = add(input.pivot, rotateVec(quat, sub(v.position, input.pivot)));
  }
  if (body) refreshFacePlanes(doc, body);
  return commit(doc);
}

function distancePointToSegment(point: Vec3, a: Vec3, b: Vec3): number {
  const ab = sub(b, a);
  const span = dot(ab, ab);
  const t = span > 0 ? Math.min(1, Math.max(0, dot(sub(point, a), ab) / span)) : 0;
  const closest = add(a, scale(ab, t));
  return Math.hypot(point.x - closest.x, point.y - closest.y, point.z - closest.z);
}

function closestOnSegment(point: Vec3, a: Vec3, b: Vec3): Vec3 {
  const ab = sub(b, a);
  const span = dot(ab, ab);
  const t = span > 0 ? Math.min(1, Math.max(0, dot(sub(point, a), ab) / span)) : 0;
  return add(a, scale(ab, t));
}

function edgeWalkReversed(e: GeometryEdge, from: GeometryId, to: GeometryId): boolean {
  if (e.vertexIds[0] === from && e.vertexIds[1] === to) return false;
  if (e.vertexIds[0] === to && e.vertexIds[1] === from) return true;
  return false;
}

type BoundaryAttach =
  | { kind: 'vertex'; vertexId: GeometryId }
  | { kind: 'edge'; edgeId: GeometryId; at: Vec3 };

function attachToOuterBoundary(doc: GeometryDocument, f: GeometryFace, point: Vec3): BoundaryAttach | undefined {
  const vids = loopVertexIds(doc, f.outer);
  for (const vid of vids) {
    const v = vertex(doc, vid);
    if (v && near(v.position, point)) return { kind: 'vertex', vertexId: vid };
  }
  for (const eid of f.outer.edgeIds) {
    const e = edge(doc, eid);
    if (!e) continue;
    const a = vertex(doc, e.vertexIds[0])?.position;
    const b = vertex(doc, e.vertexIds[1])?.position;
    if (!a || !b) continue;
    if (distancePointToSegment(point, a, b) > PLAN_EPS) continue;
    const at = closestOnSegment(point, a, b);
    if (near(at, a)) return { kind: 'vertex', vertexId: e.vertexIds[0] };
    if (near(at, b)) return { kind: 'vertex', vertexId: e.vertexIds[1] };
    return { kind: 'edge', edgeId: eid, at };
  }
  return undefined;
}

/** Replace `oldId` with the two half-edges in every loop that uses it. */
function replaceEdgeInLoop(
  loop: GeometryFace['outer'],
  oldId: GeometryId,
  old: GeometryEdge,
  e1: GeometryEdge,
  e2: GeometryEdge,
  midId: GeometryId,
): void {
  const idx = loop.edgeIds.indexOf(oldId);
  if (idx < 0) return;
  const rev = loop.reversed[idx]!;
  const [v0, v1] = old.vertexIds;
  if (!rev) {
    loop.edgeIds.splice(idx, 1, e1.id, e2.id);
    loop.reversed.splice(idx, 1, edgeWalkReversed(e1, v0, midId), edgeWalkReversed(e2, midId, v1));
  } else {
    loop.edgeIds.splice(idx, 1, e2.id, e1.id);
    loop.reversed.splice(idx, 1, edgeWalkReversed(e2, v1, midId), edgeWalkReversed(e1, midId, v0));
  }
}

/** Split a shared edge at `point`; returns the mid vertex id. Updates all face loops and bodies. */
function splitEdgeAtPoint(doc: GeometryDocument, edgeId: GeometryId, point: Vec3): GeometryId {
  const e = edge(doc, edgeId);
  if (!e) return addVertex(doc, point).id;
  const a = vertex(doc, e.vertexIds[0])!;
  const b = vertex(doc, e.vertexIds[1])!;
  if (near(point, a.position)) return a.id;
  if (near(point, b.position)) return b.id;
  const mid = addVertex(doc, point);
  if (mid.id === a.id || mid.id === b.id) return mid.id;
  const e1 = addEdge(doc, e.vertexIds[0], mid.id);
  const e2 = addEdge(doc, mid.id, e.vertexIds[1]);
  for (const f of doc.faces) {
    replaceEdgeInLoop(f.outer, edgeId, e, e1, e2, mid.id);
    for (const hole of f.holes) replaceEdgeInLoop(hole, edgeId, e, e1, e2, mid.id);
  }
  for (const body of doc.bodies) {
    if (!body.edgeIds.includes(edgeId)) continue;
    body.edgeIds = body.edgeIds.filter(id => id !== edgeId);
    if (!body.edgeIds.includes(e1.id)) body.edgeIds.push(e1.id);
    if (!body.edgeIds.includes(e2.id)) body.edgeIds.push(e2.id);
    if (!body.vertexIds.includes(mid.id)) body.vertexIds.push(mid.id);
  }
  const stillUsed = doc.faces.some(f =>
    f.outer.edgeIds.includes(edgeId) || f.holes.some(h => h.edgeIds.includes(edgeId)));
  if (!stillUsed) doc.edges = doc.edges.filter(item => item.id !== edgeId);
  return mid.id;
}

function loopFromVertexIds(doc: GeometryDocument, vids: readonly GeometryId[]): GeometryFace['outer'] | undefined {
  if (vids.length < 3) return undefined;
  const edgeIds: GeometryId[] = [];
  const reversed: boolean[] = [];
  for (let i = 0; i < vids.length; i++) {
    const a = vids[i]!;
    const b = vids[(i + 1) % vids.length]!;
    if (a === b) return undefined;
    const e = addEdge(doc, a, b);
    edgeIds.push(e.id);
    reversed.push(e.vertexIds[0] !== a);
  }
  return { edgeIds, reversed };
}

function boundaryWalk(verts: readonly GeometryId[], fromIdx: number, toIdx: number): GeometryId[] {
  const path: GeometryId[] = [];
  let i = fromIdx;
  for (;;) {
    path.push(verts[i]!);
    if (i === toIdx) break;
    i = (i + 1) % verts.length;
    if (path.length > verts.length + 1) break;
  }
  return path;
}

/**
 * Split a planar face with an open polyline whose ends lie on the outer boundary
 * (draw a line/polyline across a face → two faces).
 */
export function splitFaceByPolyline(
  source: GeometryDocument,
  faceId: GeometryId,
  points: Vec3[],
): SplitFaceResult {
  const doc = cloneDocument(source);
  const host = face(doc, faceId);
  if (!host || host.role !== 'face') return fail('Fläche nicht gefunden.');
  if (host.holes.length > 0) {
    return fail('Flächen mit Öffnungen können so noch nicht geteilt werden.');
  }
  if (doc.faces.some(f => f.role === 'region' && f.parentFaceId === faceId)) {
    return fail('Zuerst die Öffnung auf der Fläche fertigstellen oder entfernen.');
  }
  const projected = points.map(p => {
    const n = normalize(host.normal);
    return sub(p, scale(n, dot(sub(p, host.origin), n)));
  });
  // Collapse near-duplicate consecutive points.
  const cleaned: Vec3[] = [];
  for (const p of projected) {
    if (!cleaned.length || !near(cleaned[cleaned.length - 1]!, p)) cleaned.push(p);
  }
  if (cleaned.length < 2) return fail('Die Schnittlinie braucht mindestens zwei Punkte.');
  for (const p of cleaned) {
    if (Math.abs(dot(sub(p, host.origin), host.normal)) > 1e-2) {
      return fail('Die Linie liegt nicht auf der Fläche.');
    }
  }

  const startAttach = attachToOuterBoundary(doc, host, cleaned[0]!);
  const endAttach = attachToOuterBoundary(doc, host, cleaned[cleaned.length - 1]!);
  if (!startAttach || !endAttach) {
    return fail('Schnittlinie muss an zwei Kanten (oder Ecken) der Fläche beginnen und enden.');
  }

  const startVid = startAttach.kind === 'vertex'
    ? startAttach.vertexId
    : splitEdgeAtPoint(doc, startAttach.edgeId, startAttach.at);
  // Host loops may have changed; re-resolve end on the updated face.
  const hostAfterStart = face(doc, faceId)!;
  const endAttachFresh = endAttach.kind === 'vertex'
    ? endAttach
    : attachToOuterBoundary(doc, hostAfterStart, cleaned[cleaned.length - 1]!) ?? endAttach;
  const endVid = endAttachFresh.kind === 'vertex'
    ? endAttachFresh.vertexId
    : splitEdgeAtPoint(doc, endAttachFresh.edgeId, endAttachFresh.at);

  if (startVid === endVid && cleaned.length < 3) {
    return fail('Start und Ende der Schnittlinie müssen verschieden sein.');
  }

  const loopVerts = loopVertexIds(doc, face(doc, faceId)!.outer);
  const startIdx = loopVerts.indexOf(startVid);
  const endIdx = loopVerts.indexOf(endVid);
  if (startIdx < 0 || endIdx < 0) return fail('Schnittpunkte liegen nicht auf dem Umriss.');

  const interiorVids: GeometryId[] = [];
  for (let i = 1; i < cleaned.length - 1; i++) {
    const v = addVertex(doc, cleaned[i]!);
    interiorVids.push(v.id);
  }
  // Degenerate: cut coincides with a single existing edge.
  if (interiorVids.length === 0) {
    const next = loopVerts[(startIdx + 1) % loopVerts.length];
    const prev = loopVerts[(startIdx - 1 + loopVerts.length) % loopVerts.length];
    if (endVid === next || endVid === prev) {
      return fail('Die Linie folgt einer bestehenden Kante.');
    }
  }

  const pathA = boundaryWalk(loopVerts, startIdx, endIdx);
  const pathB = boundaryWalk(loopVerts, endIdx, startIdx);
  const face1Vids = [...pathA, ...[...interiorVids].reverse()];
  const face2Vids = [...pathB, ...interiorVids];
  if (face1Vids.length < 3 || face2Vids.length < 3) {
    return fail('Die Linie teilt die Fläche nicht in zwei gültige Teile.');
  }

  const loop1 = loopFromVertexIds(doc, face1Vids);
  const loop2 = loopFromVertexIds(doc, face2Vids);
  if (!loop1 || !loop2) return fail('Teilung fehlgeschlagen.');

  const preferred = host.normal;
  for (const loop of [loop1, loop2]) {
    const pts = loopPositions(doc, loop);
    let n = polygonNormal(pts);
    if (dot(n, preferred) < 0) {
      loop.edgeIds.reverse();
      loop.reversed.reverse();
      for (let j = 0; j < loop.reversed.length; j++) loop.reversed[j] = !loop.reversed[j];
      n = scale(n, -1);
    }
  }

  const id1 = allocId(doc);
  const id2 = allocId(doc);
  const pts1 = loopPositions(doc, loop1);
  const pts2 = loopPositions(doc, loop2);
  doc.faces.push({
    id: id1,
    outer: loop1,
    holes: [],
    normal: { ...preferred },
    origin: { ...pts1[0]! },
    role: 'face',
  });
  doc.faces.push({
    id: id2,
    outer: loop2,
    holes: [],
    normal: { ...preferred },
    origin: { ...pts2[0]! },
    role: 'face',
  });
  doc.faces = doc.faces.filter(f => f.id !== faceId);

  const body = doc.bodies.find(b => b.faceIds.includes(faceId));
  if (body) {
    body.faceIds = body.faceIds.filter(id => id !== faceId).concat([id1, id2]);
    for (const loop of [loop1, loop2]) {
      for (const eid of loop.edgeIds) {
        if (!body.edgeIds.includes(eid)) body.edgeIds.push(eid);
        const e = edge(doc, eid);
        if (!e) continue;
        for (const vid of e.vertexIds) {
          if (!body.vertexIds.includes(vid)) body.vertexIds.push(vid);
        }
      }
    }
  }

  const check = documentValid(doc);
  if (!check.ok) return fail(check.message);
  return { ok: true, document: doc, faceIds: [id1, id2] };
}

/** Imprint a closed outline onto an existing planar face as a selectable region. */
export function drawOnFace(source: GeometryDocument, faceId: GeometryId, points: Vec3[]): ImprintResult {
  const doc = cloneDocument(source);
  const host = face(doc, faceId);
  if (!host || host.role !== 'face') return fail('Fläche nicht gefunden.');
  if (points.length < 3) return fail('Umriss zu kurz.');
  if (!pointsPlanar(points)) return fail('Die Punkte liegen nicht in einer Ebene.');
  for (const p of points) {
    if (Math.abs(dot(sub(p, host.origin), host.normal)) > 1e-2) {
      return fail('Der Umriss liegt nicht auf der Fläche.');
    }
  }
  const outline = repairSelfIntersectingPolygon3(points, host.normal) ?? points;
  const loop = loopFromPoints(doc, outline);
  if (!loop) return fail('Umriss ungültig.');
  const regionId = allocId(doc);
  doc.faces.push({
    id: regionId,
    outer: loop,
    holes: [],
    normal: { ...host.normal },
    origin: { ...outline[0]! },
    role: 'region',
    parentFaceId: faceId,
  });
  const body = doc.bodies.find(b => b.faceIds.includes(faceId));
  if (body) {
    for (const eid of loop.edgeIds) {
      if (!body.edgeIds.includes(eid)) body.edgeIds.push(eid);
      const e = edge(doc, eid)!;
      for (const vid of e.vertexIds) {
        if (!body.vertexIds.includes(vid)) body.vertexIds.push(vid);
      }
    }
  }
  return { ok: true, document: doc, regionId };
}

function bodyThicknessAlong(doc: GeometryDocument, body: GeometryBody, normal: Vec3): number {
  const verts = body.vertexIds.map(id => vertex(doc, id)!).filter(Boolean);
  let min = Infinity, max = -Infinity;
  for (const v of verts) {
    const t = dot(v.position, normal);
    min = Math.min(min, t);
    max = Math.max(max, t);
  }
  return max - min;
}

function oppositeFace(doc: GeometryDocument, body: GeometryBody, region: GeometryFace): GeometryFace | undefined {
  const n = region.normal;
  return bodyFaces(doc, body).find(f => f.id !== region.parentFaceId && dot(f.normal, n) < -0.9);
}

function regionTouchesOuterBoundary(doc: GeometryDocument, host: GeometryFace, region: GeometryFace, eps = PLAN_EPS): boolean {
  const outer = loopPositions(doc, host.outer);
  const ring = loopPositions(doc, region.outer);
  if (outer.length < 2 || ring.length < 2) return true;
  for (const p of ring) {
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i]!;
      const b = outer[(i + 1) % outer.length]!;
      if (distancePointToSegment(p, a, b) <= eps) return true;
    }
  }
  return false;
}

/** Rebuild body edge/vertex ownership from its current faces (incl. holes). */
function syncBodyTopology(doc: GeometryDocument, body: GeometryBody): void {
  const edgeIds = new Set<GeometryId>();
  const vertexIds = new Set<GeometryId>();
  for (const faceId of body.faceIds) {
    const f = face(doc, faceId);
    if (!f) continue;
    for (const loop of [f.outer, ...f.holes]) {
      for (const eid of loop.edgeIds) {
        edgeIds.add(eid);
        const e = edge(doc, eid);
        if (!e) continue;
        vertexIds.add(e.vertexIds[0]);
        vertexIds.add(e.vertexIds[1]);
      }
    }
  }
  body.edgeIds = [...edgeIds];
  body.vertexIds = [...vertexIds];
}

/**
 * Push or pull a region. Negative depth into the solid: through-cut when the depth reaches the
 * opposite face (within 0.5 mm), otherwise a blind recess. Positive depth extrudes the region out.
 */
export function pushPullRegion(source: GeometryDocument, regionId: GeometryId, depth: number): PushPullResult {
  if (Math.abs(depth) < 1) return fail('Die Tiefe muss mindestens 1 mm sein.');
  const doc = cloneDocument(source);
  const region = face(doc, regionId);
  if (!region || region.role !== 'region' || !region.parentFaceId) return fail('Bereich nicht gefunden.');
  const host = face(doc, region.parentFaceId);
  if (!host) return fail('Trägerfläche nicht gefunden.');
  if (!faceIsPlanar(doc, host)) {
    return fail('Durchdrücken auf nicht-planaren Trägerflächen ist ohne CSG noch nicht unterstützt.');
  }
  const body = doc.bodies.find(b => b.faceIds.includes(host.id));
  if (!body) return fail('Körper nicht gefunden.');

  const thickness = bodyThicknessAlong(doc, body, host.normal);
  const intoSolid = depth < 0;
  const absDepth = Math.abs(depth);
  const through = intoSolid && absDepth >= thickness - 0.5;
  const opposite = through ? oppositeFace(doc, body, region) : undefined;
  if (through && regionTouchesOuterBoundary(doc, host, region)) {
    return fail('Durchdrücken bis zur Außenkante ist ohne CSG noch nicht unterstützt. Öffnung etwas nach innen versetzen.');
  }
  if (through && bodyFaces(doc, body).some(f => f.holes.length > 0)) {
    return fail('Mehrere Durchdrücke auf demselben Körper sind ohne CSG noch nicht unterstützt.');
  }
  if (intoSolid && !through && bodyFaces(doc, body).some(f => f.holes.length > 0)) {
    // Check if the swept prism of the blind recess overlaps any inner tunnel/pocket wall.
    const holeEdgeIds = new Set(
      bodyFaces(doc, body).flatMap(f => f.holes.flatMap(h => h.edgeIds)),
    );
    const rPts = loopPositions(doc, region.outer);
    const sweptPts = [
      ...rPts.map(p => add(p, scale(host.normal, -0.5))),
      ...rPts.map(p => add(p, scale(host.normal, depth))),
    ];
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const p of sweptPts) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
      if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
    }
    const hitsInnerWall = bodyFaces(doc, body).some(other => {
      if (other.id === host.id) return false;
      if (!other.outer.edgeIds.some(eid => holeEdgeIds.has(eid))) return false;
      const oPts = loopPositions(doc, other.outer);
      if (!oPts.length) return false;
      let oMinX = Infinity, oMinY = Infinity, oMinZ = Infinity;
      let oMaxX = -Infinity, oMaxY = -Infinity, oMaxZ = -Infinity;
      for (const p of oPts) {
        if (p.x < oMinX) oMinX = p.x; if (p.x > oMaxX) oMaxX = p.x;
        if (p.y < oMinY) oMinY = p.y; if (p.y > oMaxY) oMaxY = p.y;
        if (p.z < oMinZ) oMinZ = p.z; if (p.z > oMaxZ) oMaxZ = p.z;
      }
      return minX <= oMaxX + 1e-3 && maxX >= oMinX - 1e-3
        && minY <= oMaxY + 1e-3 && maxY >= oMinY - 1e-3
        && minZ <= oMaxZ + 1e-3 && maxZ >= oMinZ - 1e-3;
    });
    if (hitsInnerWall) {
      return fail('Vertiefung trifft auf eine bestehende Öffnung und erfordert CSG.');
    }
  }

  const holeLoop: GeometryFace['outer'] = {
    edgeIds: [...region.outer.edgeIds],
    reversed: [...region.outer.reversed],
  };
  host.holes.push(holeLoop);

  if (through) {
    if (opposite && !faceIsPlanar(doc, opposite)) {
      return fail('Durchdrücken auf nicht-planaren Gegenflächen ist ohne CSG noch nicht unterstützt.');
    }
    if (opposite) {
      const regionPoints = loopPositions(doc, region.outer);
      const shift = scale(normalize(sub(opposite.origin, host.origin)), 1);
      // Project region onto opposite by moving along normal to the opposite plane.
      const dist = dot(sub(opposite.origin, regionPoints[0]!), opposite.normal);
      const projected = regionPoints.map(p => add(p, scale(opposite.normal, dist)));
      void shift;
      const oppLoop = loopFromPoints(doc, projected);
      if (oppLoop) opposite.holes.push(oppLoop);
      // Side walls of the opening.
      for (let i = 0; i < regionPoints.length; i++) {
        const a = regionPoints[i]!;
        const b = regionPoints[(i + 1) % regionPoints.length]!;
        const c = projected[(i + 1) % projected.length]!;
        const d = projected[i]!;
        const wallLoop = loopFromPoints(doc, [a, b, c, d]);
        if (!wallLoop) continue;
        const wallId = allocId(doc);
        const n = polygonNormal([a, b, c, d]);
        doc.faces.push({
          id: wallId,
          outer: wallLoop,
          holes: [],
          normal: n,
          origin: { ...a },
          role: 'face',
        });
        body.faceIds.push(wallId);
        for (const eid of wallLoop.edgeIds) {
          if (!body.edgeIds.includes(eid)) body.edgeIds.push(eid);
        }
      }
    }
    // Region consumed.
    doc.faces = doc.faces.filter(f => f.id !== regionId);
    syncBodyTopology(doc, body);
    const check = documentValid(doc);
    if (!check.ok) return fail(check.message);
    return { ok: true, document: doc, kind: 'through' };
  }

  // The host surrounds the region. Close the translated loop and connect it to the host
  // with walls, for either a recessed floor or a raised cap.
  const regionPoints = loopPositions(doc, region.outer);
  if (dot(polygonNormal(regionPoints), host.normal) < 0) regionPoints.reverse();
  const capPoints = regionPoints.map(p => add(p, scale(host.normal, depth)));
  const capLoop = loopFromPoints(doc, capPoints);
  if (!capLoop) return fail('Der Bereich konnte nicht geformt werden.');
  const capId = allocId(doc);
  doc.faces.push({
    id: capId,
    outer: capLoop,
    holes: [],
    normal: { ...host.normal },
    origin: { ...capPoints[0]! },
    role: 'face',
  });
  body.faceIds.push(capId);
  for (let i = 0; i < regionPoints.length; i++) {
    const next = (i + 1) % regionPoints.length;
    const points = [regionPoints[i]!, regionPoints[next]!, capPoints[next]!, capPoints[i]!];
    const wallLoop = loopFromPoints(doc, points);
    if (!wallLoop) continue;
    const wallId = allocId(doc);
    doc.faces.push({
      id: wallId,
      outer: wallLoop,
      holes: [],
      normal: polygonNormal(points),
      origin: { ...points[0]! },
      role: 'face',
    });
    body.faceIds.push(wallId);
  }
  doc.faces = doc.faces.filter(f => f.id !== regionId);
  syncBodyTopology(doc, body);
  const check = documentValid(doc);
  if (!check.ok) return fail(check.message);
  return { ok: true, document: doc, kind: intoSolid ? 'blind' : 'extrude' };
}

/** Translate every vertex belonging to the given bodies (and refresh face planes). */
export function moveGeometryBodies(
  source: GeometryDocument,
  bodyIds: readonly GeometryId[],
  delta: Vec3,
): MoveResult {
  if (length(delta) < EPS) return { ok: true, document: cloneDocument(source) };
  const doc = cloneDocument(source);
  const moveVerts = new Set<GeometryId>();
  const bodies: GeometryBody[] = [];
  for (const id of bodyIds) {
    const body = doc.bodies.find(b => b.id === id);
    if (!body) return fail('Körper nicht gefunden.');
    bodies.push(body);
    for (const vid of body.vertexIds) moveVerts.add(vid);
  }
  for (const vid of moveVerts) {
    const v = vertex(doc, vid);
    if (v) v.position = add(v.position, delta);
  }
  for (const body of bodies) refreshFacePlanes(doc, body);
  return commit(doc);
}

/** Rotate every vertex of the given bodies about `pivot` along `axis` (degrees). */
export function rotateGeometryBodies(
  source: GeometryDocument,
  bodyIds: readonly GeometryId[],
  axis: Vec3,
  degrees: number,
  pivot: Vec3,
): MoveResult {
  if (Math.abs(degrees) < 1e-9) return { ok: true, document: cloneDocument(source) };
  if (!(length(axis) > EPS)) return fail('Die Drehachse hat die Länge null.');
  const doc = cloneDocument(source);
  const moveVerts = new Set<GeometryId>();
  const bodies: GeometryBody[] = [];
  for (const id of bodyIds) {
    const body = doc.bodies.find(b => b.id === id);
    if (!body) return fail('Körper nicht gefunden.');
    bodies.push(body);
    for (const vid of body.vertexIds) moveVerts.add(vid);
  }
  const quat = quatFromAxisAngle(normalize(axis), degrees * Math.PI / 180);
  for (const vid of moveVerts) {
    const v = vertex(doc, vid);
    if (!v) continue;
    v.position = add(pivot, rotateVec(quat, sub(v.position, pivot)));
  }
  for (const body of bodies) refreshFacePlanes(doc, body);
  return commit(doc);
}

/** Axis-aligned bounds of a body in part millimetres. */
export function bodyBounds(doc: GeometryDocument, body: GeometryBody): { min: Vec3; max: Vec3 } {
  const points = body.vertexIds
    .map(id => vertex(doc, id)?.position)
    .filter((p): p is Vec3 => !!p);
  return boundsOf(points);
}

/** Isolated AABB box body (unique verts so neighbouring halves do not share topology). */
function addAabbBoxBody(
  doc: GeometryDocument,
  min: Vec3,
  max: Vec3,
  material: string | undefined,
): GeometryId {
  const corner = (x: number, y: number, z: number) => uniqueVertex(doc, { x, y, z }).id;
  const v000 = corner(min.x, min.y, min.z);
  const v100 = corner(max.x, min.y, min.z);
  const v010 = corner(min.x, max.y, min.z);
  const v110 = corner(max.x, max.y, min.z);
  const v001 = corner(min.x, min.y, max.z);
  const v101 = corner(max.x, min.y, max.z);
  const v011 = corner(min.x, max.y, max.z);
  const v111 = corner(max.x, max.y, max.z);

  const quads: { vids: GeometryId[]; normal: Vec3 }[] = [
    { vids: [v000, v100, v101, v001], normal: { x: 0, y: -1, z: 0 } },
    { vids: [v010, v011, v111, v110], normal: { x: 0, y: 1, z: 0 } },
    { vids: [v000, v001, v011, v010], normal: { x: -1, y: 0, z: 0 } },
    { vids: [v100, v110, v111, v101], normal: { x: 1, y: 0, z: 0 } },
    { vids: [v000, v010, v110, v100], normal: { x: 0, y: 0, z: -1 } },
    { vids: [v001, v101, v111, v011], normal: { x: 0, y: 0, z: 1 } },
  ];

  const faceIds: GeometryId[] = [];
  const edgeIds = new Set<GeometryId>();
  const vertexIds = new Set<GeometryId>([v000, v100, v010, v110, v001, v101, v011, v111]);

  for (const quad of quads) {
    const edgeList: GeometryId[] = [];
    const reversed: boolean[] = [];
    for (let i = 0; i < 4; i++) {
      const a = quad.vids[i]!;
      const b = quad.vids[(i + 1) % 4]!;
      const e = uniqueEdge(doc, a, b);
      edgeList.push(e.id);
      reversed.push(e.vertexIds[0] !== a);
      edgeIds.add(e.id);
    }
    const loop = { edgeIds: edgeList, reversed };
    const pts = loopPositions(doc, loop);
    let n = polygonNormal(pts);
    if (dot(n, quad.normal) < 0) {
      loop.edgeIds.reverse();
      loop.reversed.reverse();
      for (let j = 0; j < loop.reversed.length; j++) loop.reversed[j] = !loop.reversed[j];
      n = { ...quad.normal };
    } else {
      n = { ...quad.normal };
    }
    const faceId = allocId(doc);
    doc.faces.push({
      id: faceId,
      outer: loop,
      holes: [],
      normal: n,
      origin: { ...pts[0]! },
      role: 'face',
    });
    faceIds.push(faceId);
  }

  const bodyId = allocId(doc);
  doc.bodies.push({
    id: bodyId,
    faceIds,
    edgeIds: [...edgeIds],
    vertexIds: [...vertexIds],
    solid: true,
    ...(material ? { material } : {}),
  });
  return bodyId;
}

/** Drops the named bodies and any faces, edges and vertices nothing else still uses. */
export function removeGeometryBodies(source: GeometryDocument, bodyIds: readonly GeometryId[]): GeometryDocument {
  const doc = cloneDocument(source);
  for (const id of bodyIds) {
    const body = doc.bodies.find(item => item.id === id);
    if (body) removeBodyTopology(doc, body);
  }
  return doc;
}

function removeBodyTopology(doc: GeometryDocument, body: GeometryBody): void {
  const faceIds = new Set(body.faceIds);
  const regionIds = new Set(
    doc.faces.filter(f => f.role === 'region' && f.parentFaceId && faceIds.has(f.parentFaceId)).map(f => f.id),
  );
  doc.faces = doc.faces.filter(f => !faceIds.has(f.id) && !regionIds.has(f.id));
  doc.bodies = doc.bodies.filter(b => b.id !== body.id);

  const usedEdges = new Set<GeometryId>();
  const usedVerts = new Set<GeometryId>();
  for (const f of doc.faces) {
    for (const loop of [f.outer, ...f.holes]) {
      for (const eid of loop.edgeIds) usedEdges.add(eid);
    }
  }
  for (const b of doc.bodies) {
    for (const eid of b.edgeIds) usedEdges.add(eid);
    for (const vid of b.vertexIds) usedVerts.add(vid);
  }
  for (const eid of usedEdges) {
    const e = edge(doc, eid);
    if (e) { usedVerts.add(e.vertexIds[0]); usedVerts.add(e.vertexIds[1]); }
  }
  for (const c of doc.openContours) {
    for (const eid of c.edgeIds) usedEdges.add(eid);
    for (const vid of c.vertexIds) usedVerts.add(vid);
  }
  doc.edges = doc.edges.filter(e => usedEdges.has(e.id));
  doc.vertices = doc.vertices.filter(v => usedVerts.has(v.id));
}

/**
 * Axis-aligned through-cut of a geometry body (AABB halves). Replaces the body with two
 * independent boxes so each half can be Drücken/Ziehen'd separately — geometry analogue of
 * parametric `splitBody`.
 */
export function splitGeometryBody(
  source: GeometryDocument,
  bodyId: GeometryId,
  axis: Vec3,
  cutPoint: Vec3,
): SplitBodyGeomResult {
  const doc = cloneDocument(source);
  const body = doc.bodies.find(b => b.id === bodyId);
  if (!body) return fail('Körper nicht gefunden.');
  const bounds = bodyBounds(doc, body);
  const size = {
    x: bounds.max.x - bounds.min.x,
    y: bounds.max.y - bounds.min.y,
    z: bounds.max.z - bounds.min.z,
  };
  if (size.x < 1 || size.y < 1 || size.z < 1) return fail('Der Körper ist zu dünn zum Teilen.');

  const n = normalize(axis);
  const candidates = [
    { index: 0 as const, dir: { x: 1, y: 0, z: 0 }, min: bounds.min.x, max: bounds.max.x },
    { index: 1 as const, dir: { x: 0, y: 1, z: 0 }, min: bounds.min.y, max: bounds.max.y },
    { index: 2 as const, dir: { x: 0, y: 0, z: 1 }, min: bounds.min.z, max: bounds.max.z },
  ];
  const aligned = candidates.reduce((best, item) =>
    (Math.abs(dot(n, item.dir)) > Math.abs(dot(n, best.dir)) ? item : best));
  if (Math.abs(dot(n, aligned.dir)) < 0.9) {
    return fail('Die Teilung muss entlang einer Achse liegen.');
  }
  const extent = aligned.max - aligned.min;
  if (extent < 2) return fail('Der Körper ist zu dünn zum Teilen.');
  const tCut = dot(cutPoint, aligned.dir);
  const cut = Math.min(aligned.max - 1, Math.max(aligned.min + 1, tCut));
  if (cut - aligned.min < 1 || aligned.max - cut < 1) {
    return fail('Beide Teile müssen mindestens 1 mm dick sein.');
  }

  const material = body.material;
  removeBodyTopology(doc, body);

  const minA = { ...bounds.min };
  const maxA = { ...bounds.max };
  const minB = { ...bounds.min };
  const maxB = { ...bounds.max };
  if (aligned.index === 0) { maxA.x = cut; minB.x = cut; }
  else if (aligned.index === 1) { maxA.y = cut; minB.y = cut; }
  else { maxA.z = cut; minB.z = cut; }

  const idA = addAabbBoxBody(doc, minA, maxA, material);
  const idB = addAabbBoxBody(doc, minB, maxB, material);
  const check = documentValid(doc);
  if (!check.ok) return fail(check.message);
  return { ok: true, document: doc, bodyIds: [idA, idB] };
}

/**
 * Extract one or more geometry bodies into their own standalone `GeometryDocument`,
 * leaving the remaining bodies intact in `remaining`. Preserves body-local coordinates
 * (shifted by `-origin`, where `origin` is the extracted bodies' bounding-box centre).
 */
export function extractGeometryBodies(
  source: GeometryDocument,
  bodyIds: readonly GeometryId[],
): { ok: true; extracted: GeometryDocument; remaining: GeometryDocument; origin: Vec3; bounds: { min: Vec3; max: Vec3 } } | EditFailure {
  const wanted = new Set(bodyIds);
  const chosen = source.bodies.filter(b => wanted.has(b.id));
  if (!chosen.length) return fail('Kein Geometrie-Körper ausgewählt.');

  const faceSet = new Set<GeometryId>();
  const edgeSet = new Set<GeometryId>();
  const vertSet = new Set<GeometryId>();
  for (const body of chosen) {
    for (const id of body.faceIds) faceSet.add(id);
    for (const id of body.edgeIds) edgeSet.add(id);
    for (const id of body.vertexIds) vertSet.add(id);
  }
  for (const face of source.faces) {
    if (face.role === 'region' && face.parentFaceId && faceSet.has(face.parentFaceId)) {
      faceSet.add(face.id);
      for (const eId of face.outer.edgeIds) edgeSet.add(eId);
      for (const hole of face.holes) for (const eId of hole.edgeIds) edgeSet.add(eId);
    }
  }
  for (const edge of source.edges) {
    if (edgeSet.has(edge.id)) {
      vertSet.add(edge.vertexIds[0]);
      vertSet.add(edge.vertexIds[1]);
    }
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const v of source.vertices) {
    if (!vertSet.has(v.id)) continue;
    const p = v.position;
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
  }
  if (!Number.isFinite(minX)) return fail('Ausgewählte Körper haben keine Eckpunkte.');
  const origin: Vec3 = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 };

  const extracted: GeometryDocument = {
    schemaVersion: source.schemaVersion,
    nextId: source.nextId,
    vertices: source.vertices
      .filter(v => vertSet.has(v.id))
      .map(v => ({
        id: v.id,
        position: { x: v.position.x - origin.x, y: v.position.y - origin.y, z: v.position.z - origin.z },
      })),
    edges: source.edges.filter(e => edgeSet.has(e.id)).map(e => ({ ...e, vertexIds: [e.vertexIds[0], e.vertexIds[1]] })),
    faces: source.faces.filter(f => faceSet.has(f.id)).map(f => ({
      ...f,
      origin: { x: f.origin.x - origin.x, y: f.origin.y - origin.y, z: f.origin.z - origin.z },
      normal: { ...f.normal },
      outer: { edgeIds: [...f.outer.edgeIds], reversed: [...f.outer.reversed] },
      holes: f.holes.map(h => ({ edgeIds: [...h.edgeIds], reversed: [...h.reversed] })),
    })),
    bodies: chosen.map(b => ({
      ...b,
      faceIds: [...b.faceIds],
      edgeIds: [...b.edgeIds],
      vertexIds: [...b.vertexIds],
    })),
    groups: [],
    openContours: [],
  };

  const remaining = removeGeometryBodies(source, bodyIds);
  const localBounds = {
    min: { x: minX - origin.x, y: minY - origin.y, z: minZ - origin.z },
    max: { x: maxX - origin.x, y: maxY - origin.y, z: maxZ - origin.z },
  };
  return { ok: true, extracted, remaining, origin, bounds: localBounds };
}
