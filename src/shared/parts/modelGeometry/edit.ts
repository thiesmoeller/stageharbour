import {
  add, cross, dot, length, normalize, quatFromAxisAngle, rotate as rotateVec, scale, sub, type Vec3,
} from '../math.js';
import {
  allocId, bodyEdges, bodyFaces, cloneDocument,
  type GeometryBody, type GeometryDocument, type GeometryEdge, type GeometryFace, type GeometryId,
  type GeometryVertex, type WorkPlane,
} from './document.js';
import { documentValid, loopPositions, pointsPlanar, polygonNormal } from './validate.js';

export type EditFailure = { ok: false; message: string };
export type DrawResult = { ok: true; document: GeometryDocument; faceId?: GeometryId; contourId?: GeometryId } | EditFailure;
export type ExtrudeResult = { ok: true; document: GeometryDocument; bodyId: GeometryId } | EditFailure;
export type MoveResult = { ok: true; document: GeometryDocument } | EditFailure;
export type ImprintResult = { ok: true; document: GeometryDocument; regionId: GeometryId } | EditFailure;
export type PushPullResult =
  | { ok: true; document: GeometryDocument; kind: 'through' | 'blind' | 'extrude' }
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
  const loop = loopFromPoints(doc, input.points);
  if (!loop) return fail('Umriss ungültig.');
  const normal = polygonNormal(input.points);
  if (dot(normal, input.plane.normal) < 0) {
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
    origin: { ...input.points[0]! },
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
 * (SketchUp Ctrl/Option-Push/Pull → new volume; here a distinct Körper).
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
 * Move every vertex of a body face along its normal (SketchUp push/pull on a solid face).
 * Shared side edges follow because they use the same vertices.
 */
export function pushPullBodyFace(source: GeometryDocument, faceId: GeometryId, distance: number): MoveResult {
  if (!(Math.abs(distance) >= 1)) return fail('Die Tiefe muss mindestens 1 mm sein.');
  const doc = cloneDocument(source);
  const f = face(doc, faceId);
  if (!f || f.role !== 'face') return fail('Fläche nicht gefunden.');
  const body = doc.bodies.find(b => b.faceIds.includes(faceId));
  if (!body) return fail('Die Fläche gehört zu keinem Körper.');
  const delta = scale(normalize(f.normal), distance);
  const moved = new Set<GeometryId>();
  for (const loop of [f.outer, ...f.holes]) {
    for (const id of loopVertexIds(doc, loop)) {
      if (moved.has(id)) continue;
      moved.add(id);
      const v = vertex(doc, id);
      if (v) v.position = add(v.position, delta);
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
  const loop = loopFromPoints(doc, points);
  if (!loop) return fail('Umriss ungültig.');
  const regionId = allocId(doc);
  doc.faces.push({
    id: regionId,
    outer: loop,
    holes: [],
    normal: { ...host.normal },
    origin: { ...points[0]! },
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
  const body = doc.bodies.find(b => b.faceIds.includes(host.id));
  if (!body) return fail('Körper nicht gefunden.');

  const thickness = bodyThicknessAlong(doc, body, host.normal);
  const intoSolid = depth < 0;
  const absDepth = Math.abs(depth);
  const through = intoSolid && absDepth >= thickness - 0.5;

  const holeLoop: GeometryFace['outer'] = {
    edgeIds: [...region.outer.edgeIds],
    reversed: [...region.outer.reversed],
  };
  host.holes.push(holeLoop);

  if (through) {
    const opposite = oppositeFace(doc, body, region);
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
    const check = documentValid(doc);
    if (!check.ok) return fail(check.message);
    return { ok: true, document: doc, kind: 'through' };
  }

  if (intoSolid) {
    // Blind recess: bottom face + side walls.
    const regionPoints = loopPositions(doc, region.outer);
    const bottomPoints = regionPoints.map(p => add(p, scale(host.normal, depth)));
    const bottomLoop = loopFromPoints(doc, bottomPoints);
    if (!bottomLoop) return fail('Tasche fehlgeschlagen.');
    const bottomId = allocId(doc);
    doc.faces.push({
      id: bottomId,
      outer: bottomLoop,
      holes: [],
      normal: scale(host.normal, -1),
      origin: { ...bottomPoints[0]! },
      role: 'face',
    });
    body.faceIds.push(bottomId);
    for (let i = 0; i < regionPoints.length; i++) {
      const a = regionPoints[i]!;
      const b = regionPoints[(i + 1) % regionPoints.length]!;
      const c = bottomPoints[(i + 1) % bottomPoints.length]!;
      const d = bottomPoints[i]!;
      const wallLoop = loopFromPoints(doc, [a, b, c, d]);
      if (!wallLoop) continue;
      const wallId = allocId(doc);
      doc.faces.push({
        id: wallId,
        outer: wallLoop,
        holes: [],
        normal: polygonNormal([a, b, c, d]),
        origin: { ...a },
        role: 'face',
      });
      body.faceIds.push(wallId);
    }
    doc.faces = doc.faces.filter(f => f.id !== regionId);
    const check = documentValid(doc);
    if (!check.ok) return fail(check.message);
    return { ok: true, document: doc, kind: 'blind' };
  }

  return fail('Herausziehen einer Region ist in dieser Scheibe noch nicht unterstützt.');
}
