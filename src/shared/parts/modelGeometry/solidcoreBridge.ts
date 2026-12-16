import type { PartDefinition } from '../definition.js';
import type { EditResult } from '../directEdit.js';
import type { Handle } from '../handles.js';
import { add, cross, dot, length, normalize, scale, sub, type Vec3 } from '../math.js';
import {
  allocId,
  bodyFaces,
  cloneDocument,
  type FaceLoop,
  type GeometryBody,
  type GeometryDocument,
  type GeometryEdge,
  type GeometryFace,
  type GeometryId,
  type GeometryVertex,
} from './document.js';
import type { PushPullResult } from './edit.js';
import type {
  AsyncBrepKernel,
  CurvedWallOpeningSpec,
  KernelMesh,
  KernelPlanarFace,
  KernelPlanarFaceInput,
} from './kernel.js';
import { documentValid, loopPositions } from './validate.js';

const VERTEX_EPS = 1e-3;

function near(a: Vec3, b: Vec3, tol = VERTEX_EPS): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= tol;
}

function addOrReuseVertex(doc: GeometryDocument, pos: Vec3): GeometryVertex {
  const existing = doc.vertices.find(v => near(v.position, pos));
  if (existing) return existing;
  const created: GeometryVertex = { id: allocId(doc), position: { ...pos } };
  doc.vertices.push(created);
  return created;
}

function addOrReuseEdge(doc: GeometryDocument, a: GeometryId, b: GeometryId): GeometryEdge {
  const existing = doc.edges.find(
    e => (e.vertexIds[0] === a && e.vertexIds[1] === b) || (e.vertexIds[0] === b && e.vertexIds[1] === a),
  );
  if (existing) return existing;
  const created: GeometryEdge = { id: allocId(doc), vertexIds: [a, b], curve: 'line' };
  doc.edges.push(created);
  return created;
}

function buildFaceLoop(doc: GeometryDocument, pts: [number, number, number][]): FaceLoop | undefined {
  if (pts.length < 3) return undefined;
  const verts = pts.map(p => addOrReuseVertex(doc, { x: p[0], y: p[1], z: p[2] }));
  const edgeIds: GeometryId[] = [];
  const reversed: boolean[] = [];
  for (let i = 0; i < verts.length; i++) {
    const a = verts[i]!;
    const b = verts[(i + 1) % verts.length]!;
    if (a.id === b.id) continue;
    const e = addOrReuseEdge(doc, a.id, b.id);
    edgeIds.push(e.id);
    reversed.push(e.vertexIds[0] !== a.id);
  }
  if (edgeIds.length < 3) return undefined;
  return { edgeIds, reversed };
}

function gcOrphans(doc: GeometryDocument) {
  const usedEdges = new Set<GeometryId>();
  for (const f of doc.faces) {
    for (const eid of f.outer.edgeIds) usedEdges.add(eid);
    for (const h of f.holes) for (const eid of h.edgeIds) usedEdges.add(eid);
  }
  for (const c of doc.openContours) for (const eid of c.edgeIds) usedEdges.add(eid);
  doc.edges = doc.edges.filter(e => usedEdges.has(e.id));

  const usedVerts = new Set<GeometryId>();
  for (const e of doc.edges) {
    usedVerts.add(e.vertexIds[0]);
    usedVerts.add(e.vertexIds[1]);
  }
  for (const c of doc.openContours) for (const vid of c.vertexIds) usedVerts.add(vid);
  doc.vertices = doc.vertices.filter(v => usedVerts.has(v.id));
}

function appendPlanarFacesAsBody(
  doc: GeometryDocument,
  planarFaces: KernelPlanarFace[],
  options: { id?: GeometryId; material?: string } = {},
): GeometryBody {
  const newFaceIds: GeometryId[] = [];
  const newEdgeSet = new Set<GeometryId>();
  const newVertSet = new Set<GeometryId>();

  for (const pf of planarFaces) {
    const outer = buildFaceLoop(doc, pf.outer);
    if (!outer) continue;
    const holes: FaceLoop[] = [];
    for (const h of pf.holes) {
      const holeLoop = buildFaceLoop(doc, h);
      if (holeLoop) holes.push(holeLoop);
    }
    const faceId = allocId(doc);
    const face: GeometryFace = {
      id: faceId,
      outer,
      holes,
      normal: { x: pf.normal[0], y: pf.normal[1], z: pf.normal[2] },
      origin: { x: pf.origin[0], y: pf.origin[1], z: pf.origin[2] },
      role: 'face',
    };
    doc.faces.push(face);
    newFaceIds.push(faceId);
    for (const lp of [outer, ...holes]) {
      for (const eid of lp.edgeIds) {
        newEdgeSet.add(eid);
        const e = doc.edges.find(item => item.id === eid);
        if (e) {
          newVertSet.add(e.vertexIds[0]);
          newVertSet.add(e.vertexIds[1]);
        }
      }
    }
  }

  return {
    id: options.id ?? allocId(doc),
    faceIds: newFaceIds,
    edgeIds: [...newEdgeSet],
    vertexIds: [...newVertSet],
    solid: true,
    ...(options.material ? { material: options.material } : {}),
  };
}

/** Extract all planar face outer + hole loops of a `GeometryDocument` body for Solidcore. */
export function extractBodyPlanarFaces(
  doc: GeometryDocument,
  bodyId: GeometryId,
): KernelPlanarFaceInput[] {
  const body = doc.bodies.find(b => b.id === bodyId);
  if (!body) return [];
  const faces = bodyFaces(doc, body);
  const out: KernelPlanarFaceInput[] = [];
  for (const face of faces) {
    const outer = loopPositions(doc, face.outer);
    if (outer.length < 3) continue;
    const holes = face.holes
      .map(h => loopPositions(doc, h))
      .filter(pts => pts.length >= 3)
      .map(pts => pts.map(p => [p.x, p.y, p.z] as [number, number, number]));
    out.push({
      outer: outer.map(p => [p.x, p.y, p.z] as [number, number, number]),
      ...(holes.length ? { holes } : {}),
    });
  }
  return out;
}

/**
 * Replace a single body in `GeometryDocument` with planar faces returned by Solidcore.
 * Preserves the body id and stock material; drops old faces/regions owned by that body.
 */
export function replaceBodyWithPlanarFaces(
  source: GeometryDocument,
  bodyId: GeometryId,
  planarFaces: KernelPlanarFace[],
): GeometryDocument {
  const doc = cloneDocument(source);
  const oldBodyIdx = doc.bodies.findIndex(b => b.id === bodyId);
  const oldBody = oldBodyIdx >= 0 ? doc.bodies[oldBodyIdx] : undefined;
  const oldFaceIds = new Set(oldBody?.faceIds ?? []);

  doc.faces = doc.faces.filter(
    f => !oldFaceIds.has(f.id) && !(f.role === 'region' && f.parentFaceId && oldFaceIds.has(f.parentFaceId)),
  );

  const nextBody = appendPlanarFacesAsBody(doc, planarFaces, {
    ...(oldBody?.id ? { id: oldBody.id } : {}),
    ...(oldBody?.material ? { material: oldBody.material } : {}),
  });

  if (oldBodyIdx >= 0) doc.bodies[oldBodyIdx] = nextBody;
  else doc.bodies.push(nextBody);

  gcOrphans(doc);
  return doc;
}

function orthonormalBasis(normal: Vec3): { u: Vec3; v: Vec3 } {
  const n = normalize(normal);
  const ref: Vec3 = Math.abs(n.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const u = normalize(cross(ref, n));
  const v = normalize(cross(n, u));
  return { u, v };
}

function projectLoop2(pts3: Vec3[], origin: Vec3, u: Vec3, v: Vec3): [number, number][] {
  const pts2: [number, number][] = pts3.map(p => {
    const rel = sub(p, origin);
    return [dot(rel, u), dot(rel, v)];
  });
  let area2 = 0;
  for (let i = 0; i < pts2.length; i++) {
    const a = pts2[i]!;
    const b = pts2[(i + 1) % pts2.length]!;
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  if (area2 < 0) pts2.reverse();
  return pts2;
}

/**
 * Push/pull an imprinted region on a `GeometryDocument` body using Solidcore B-rep Booleans.
 * Handles blind recesses, through-openings, edge-meeting notches, multi-side cuts, and outward bosses.
 */
export async function pushPullRegionWithKernel(
  source: GeometryDocument,
  regionFaceId: GeometryId,
  signedDepth: number,
  kernel: AsyncBrepKernel,
): Promise<PushPullResult> {
  if (!Number.isFinite(signedDepth) || Math.abs(signedDepth) < 1e-3) {
    return { ok: false, message: 'Abstand ist zu klein.' };
  }
  const region = source.faces.find(f => f.id === regionFaceId);
  if (!region || region.role !== 'region' || !region.parentFaceId) {
    return { ok: false, message: 'Keine gültige Region auf einer Körperfläche.' };
  }
  const hostBody = source.bodies.find(b => b.faceIds.includes(region.parentFaceId!));
  if (!hostBody) return { ok: false, message: 'Zugehöriger Körper nicht gefunden.' };
  const hostFace = source.faces.find(f => f.id === region.parentFaceId);
  if (!hostFace) return { ok: false, message: 'Zugehörige Fläche nicht gefunden.' };

  const targetFaces = extractBodyPlanarFaces(source, hostBody.id);
  if (targetFaces.length < 4) return { ok: false, message: 'Zielkörper ist nicht geschlossen.' };

  const pts3 = loopPositions(source, region.outer);
  if (pts3.length < 3) return { ok: false, message: 'Region hat zu wenige Punkte.' };

  const normal = normalize(hostFace.normal);
  const { u, v } = orthonormalBasis(normal);
  const origin = pts3[0]!;
  const pts2 = projectLoop2(pts3, origin, u, v);

  const isSubtract = signedDepth < 0;
  const bodyVerts = hostBody.vertexIds
    .map(id => source.vertices.find(item => item.id === id)?.position)
    .filter((p): p is Vec3 => !!p);
  const along = bodyVerts.map(p => dot(p, normal));
  const thickness = along.length ? Math.max(...along) - Math.min(...along) : Infinity;
  const isThrough = isSubtract && Math.abs(signedDepth) >= thickness - 0.5;
  const start = isSubtract ? (isThrough ? signedDepth - 0.5 : signedDepth) : -0.5;
  const end = isSubtract ? 0.5 : signedDepth;

  const res = await kernel.booleanPlanarBody({
    op: isSubtract ? 'subtract' : 'union',
    target_faces: targetFaces,
    cutter_plane: {
      origin: [origin.x, origin.y, origin.z],
      x_dir: [u.x, u.y, u.z],
      y_dir: [v.x, v.y, v.z],
    },
    cutter_regions: [{ points: pts2 }],
    cutter_start: start,
    cutter_end: end,
    tessellate: false,
  });

  if (!res.ok || !res.planar_faces || res.planar_faces.length < 4) {
    return { ok: false, message: res.error ?? 'Solidcore-Boolean fehlgeschlagen.' };
  }

  const nextDoc = replaceBodyWithPlanarFaces(source, hostBody.id, res.planar_faces);
  const valid = documentValid(nextDoc);
  if (!valid.ok) return { ok: false, message: valid.message };

  const kind: 'through' | 'blind' | 'extrude' = isSubtract
    ? (isThrough ? 'through' : 'blind')
    : 'extrude';
  return { ok: true, document: nextDoc, kind };
}

/**
 * Push/pull a body face (extending via Boolean union or recessing via Boolean subtract) or
 * extrude a loose planar face using Solidcore B-rep.
 */
export async function pushPullFaceWithKernel(
  source: GeometryDocument,
  faceId: GeometryId,
  signedDepth: number,
  kernel: AsyncBrepKernel,
): Promise<PushPullResult> {
  if (!Number.isFinite(signedDepth) || Math.abs(signedDepth) < 1e-3) {
    return { ok: false, message: 'Abstand ist zu klein.' };
  }
  const face = source.faces.find(f => f.id === faceId);
  if (!face) return { ok: false, message: 'Fläche nicht gefunden.' };
  if (face.role === 'region') {
    return pushPullRegionWithKernel(source, faceId, signedDepth, kernel);
  }

  const pts3 = loopPositions(source, face.outer);
  if (pts3.length < 3) return { ok: false, message: 'Fläche hat zu wenige Punkte.' };
  const normal = normalize(face.normal);
  const { u, v } = orthonormalBasis(normal);
  const origin = pts3[0]!;
  const outer2 = projectLoop2(pts3, origin, u, v);
  const holes2 = face.holes
    .map(h => loopPositions(source, h))
    .filter(pts => pts.length >= 3)
    .map(pts => ({ points: projectLoop2(pts, origin, u, v) }));

  const hostBody = source.bodies.find(b => b.faceIds.includes(faceId));

  // Loose face -> extrude into a new solid body via Solidcore.
  if (!hostBody) {
    const start = Math.min(0, signedDepth);
    const end = Math.max(0, signedDepth);
    const res = await kernel.extrudeRegion({
      plane: {
        origin: [origin.x, origin.y, origin.z],
        x_dir: [u.x, u.y, u.z],
        y_dir: [v.x, v.y, v.z],
      },
      regions: [{ points: outer2, ...(holes2.length ? { holes: holes2 } : {}) }],
      start,
      end,
      extract_planar_faces: true,
    });
    if (!res.ok || !res.planar_faces || res.planar_faces.length < 4) {
      return { ok: false, message: res.error ?? 'Solidcore-Extrusion fehlgeschlagen.' };
    }
    const doc = cloneDocument(source);
    doc.faces = doc.faces.filter(f => f.id !== faceId);
    const body = appendPlanarFacesAsBody(doc, res.planar_faces);
    doc.bodies.push(body);
    gcOrphans(doc);
    const valid = documentValid(doc);
    if (!valid.ok) return { ok: false, message: valid.message };
    return { ok: true, document: doc, kind: 'extrude' };
  }

  // Body face -> union (pull outward) or subtract (push inward) a prism of the face's exact outline.
  const targetFaces = extractBodyPlanarFaces(source, hostBody.id);
  const isSubtract = signedDepth < 0;
  const res = await kernel.booleanPlanarBody({
    op: isSubtract ? 'subtract' : 'union',
    target_faces: targetFaces,
    cutter_plane: {
      origin: [origin.x, origin.y, origin.z],
      x_dir: [u.x, u.y, u.z],
      y_dir: [v.x, v.y, v.z],
    },
    cutter_regions: [{ points: outer2, ...(holes2.length ? { holes: holes2 } : {}) }],
    cutter_start: isSubtract ? signedDepth : -0.5,
    cutter_end: isSubtract ? 0.5 : signedDepth,
    tessellate: false,
  });
  if (!res.ok || !res.planar_faces || res.planar_faces.length < 4) {
    return { ok: false, message: res.error ?? 'Solidcore-Flächen-Boolean fehlgeschlagen.' };
  }
  const nextDoc = replaceBodyWithPlanarFaces(source, hostBody.id, res.planar_faces);
  const valid = documentValid(nextDoc);
  if (!valid.ok) return { ok: false, message: valid.message };
  return { ok: true, document: nextDoc, kind: isSubtract ? 'blind' : 'extrude' };
}

/**
 * Split any closed `GeometryDocument` body along a plane `(axis, point)` into two closed B-rep
 * bodies using Solidcore Booleans (works on notched, holed, and tapered bodies).
 */
export async function splitGeometryBodyWithKernel(
  source: GeometryDocument,
  bodyId: GeometryId,
  axis: Vec3,
  point: Vec3,
  kernel: AsyncBrepKernel,
): Promise<{ ok: true; document: GeometryDocument; bodyIds: [GeometryId, GeometryId] } | { ok: false; message: string }> {
  const body = source.bodies.find(b => b.id === bodyId);
  if (!body) return { ok: false, message: 'Körper nicht gefunden.' };
  const targetFaces = extractBodyPlanarFaces(source, bodyId);
  if (targetFaces.length < 4) return { ok: false, message: 'Körper ist nicht geschlossen.' };

  const verts = body.vertexIds
    .map(id => source.vertices.find(v => v.id === id)?.position)
    .filter((p): p is Vec3 => !!p);
  if (!verts.length) return { ok: false, message: 'Körper hat keine Eckpunkte.' };

  const n = normalize(axis);
  const { u, v } = orthonormalBasis(n);
  const maxSpan = Math.max(
    1000,
    ...verts.map(p => length(sub(p, point))),
  ) * 2.5;

  const bigSquare: [number, number][] = [
    [-maxSpan, -maxSpan],
    [maxSpan, -maxSpan],
    [maxSpan, maxSpan],
    [-maxSpan, maxSpan],
  ];
  const plane = {
    origin: [point.x, point.y, point.z] as [number, number, number],
    x_dir: [u.x, u.y, u.z] as [number, number, number],
    y_dir: [v.x, v.y, v.z] as [number, number, number],
  };

  const [negHalf, posHalf] = await Promise.all([
    kernel.booleanPlanarBody({
      op: 'intersect',
      target_faces: targetFaces,
      cutter_plane: plane,
      cutter_regions: [{ points: bigSquare }],
      cutter_start: -maxSpan,
      cutter_end: 0,
    }),
    kernel.booleanPlanarBody({
      op: 'intersect',
      target_faces: targetFaces,
      cutter_plane: plane,
      cutter_regions: [{ points: bigSquare }],
      cutter_start: 0,
      cutter_end: maxSpan,
    }),
  ]);

  if (!negHalf.ok || !negHalf.planar_faces || negHalf.planar_faces.length < 4) {
    return { ok: false, message: negHalf.error ?? 'Schnittebene teilt den Körper nicht.' };
  }
  if (!posHalf.ok || !posHalf.planar_faces || posHalf.planar_faces.length < 4) {
    return { ok: false, message: posHalf.error ?? 'Schnittebene teilt den Körper nicht.' };
  }

  const doc = cloneDocument(source);
  const oldIdx = doc.bodies.findIndex(b => b.id === bodyId);
  const oldFaceIds = new Set(body.faceIds);
  doc.faces = doc.faces.filter(
    f => !oldFaceIds.has(f.id) && !(f.role === 'region' && f.parentFaceId && oldFaceIds.has(f.parentFaceId)),
  );
  if (oldIdx >= 0) doc.bodies.splice(oldIdx, 1);

  const first = appendPlanarFacesAsBody(doc, negHalf.planar_faces, {
    id: body.id,
    ...(body.material ? { material: body.material } : {}),
  });
  const second = appendPlanarFacesAsBody(doc, posHalf.planar_faces, {
    ...(body.material ? { material: body.material } : {}),
  });
  doc.bodies.push(first, second);
  gcOrphans(doc);

  const valid = documentValid(doc);
  if (!valid.ok) return { ok: false, message: valid.message };
  return { ok: true, document: doc, bodyIds: [first.id, second.id] };
}

/**
 * Convert a Solidcore tessellated `KernelMesh` (such as a curved Hallenschale wall with real
 * door/window lintels & sills) into a `GeometryDocument` body that passes `geometryDocumentSchema`
 * and renders in `VenueShellMesh`, 2D plan, glTF/MVR, and PDF exports.
 */
export function appendKernelMeshAsBody(
  source: GeometryDocument,
  mesh: KernelMesh,
  material?: string,
): { ok: true; document: GeometryDocument; bodyId: GeometryId } | { ok: false; message: string } {
  if (!mesh.triangles.length) return { ok: false, message: 'Solidcore-Mesh ist leer.' };
  const planarFaces: KernelPlanarFace[] = [];
  for (const [ia, ib, ic] of mesh.triangles) {
    const ta = mesh.positions[ia];
    const tb = mesh.positions[ib];
    const tc = mesh.positions[ic];
    if (!ta || !tb || !tc) continue;
    const a: Vec3 = { x: ta[0], y: ta[1], z: ta[2] };
    const b: Vec3 = { x: tb[0], y: tb[1], z: tb[2] };
    const c: Vec3 = { x: tc[0], y: tc[1], z: tc[2] };
    const ab = sub(b, a);
    const ac = sub(c, a);
    const nVec = cross(ab, ac);
    if (length(nVec) < 1e-6) continue;
    const n = normalize(nVec);
    planarFaces.push({
      normal: [n.x, n.y, n.z],
      origin: [a.x, a.y, a.z],
      outer: [
        [a.x, a.y, a.z],
        [b.x, b.y, b.z],
        [c.x, c.y, c.z],
      ],
      holes: [],
    });
  }
  if (planarFaces.length < 4) return { ok: false, message: 'Zu wenige gültige Dreiecke im Mesh.' };

  const doc = cloneDocument(source);
  const body = appendPlanarFacesAsBody(doc, planarFaces, material ? { material } : {});
  doc.bodies.push(body);
  return { ok: true, document: doc, bodyId: body.id };
}

/**
 * Build an exact Solidcore curved Hallenschale wall (with real door/window lintels & sills)
 * and append it to a `GeometryDocument` shell.
 */
export async function addCurvedWallWithKernel(
  source: GeometryDocument,
  input: {
    center: { x: number; y: number };
    radius: number;
    startDeg: number;
    endDeg: number;
    thickness: number;
    height: number;
    elevation?: number;
    openings?: CurvedWallOpeningSpec[];
  },
  kernel: AsyncBrepKernel,
): Promise<{ ok: true; document: GeometryDocument; bodyId: GeometryId } | { ok: false; message: string }> {
  const res = await kernel.buildCurvedWall({
    center: [input.center.x, input.center.y],
    radius: input.radius,
    start_deg: input.startDeg,
    end_deg: input.endDeg,
    thickness: input.thickness,
    height: input.height,
    elevation: input.elevation ?? 0,
    ...(input.openings?.length ? { openings: input.openings } : {}),
    tessellate: true,
  });
  if (!res.ok || !res.mesh) {
    return { ok: false, message: res.error ?? 'Solidcore-Bogenwand fehlgeschlagen.' };
  }
  return appendKernelMeshAsBody(source, res.mesh);
}

/**
 * PartDefinition-level helper matching `pushPullGeometryFace` for async Solidcore execution.
 */
export async function pushPullGeometryFaceWithKernel(
  definition: PartDefinition,
  handle: Handle,
  distance: number,
  kernel: AsyncBrepKernel,
): Promise<EditResult & { commitLabel?: string }> {
  const doc = definition.geometry;
  if (!doc) return { ok: false, reason: 'invalid', message: 'Keine bearbeitbare Geometrie.' };
  const faceId = handle.name.startsWith('face:') ? handle.name.slice('face:'.length) : undefined;
  if (!faceId) return { ok: false, reason: 'invalid', message: 'Keine Fläche gewählt.' };

  const outcome = await pushPullFaceWithKernel(doc, faceId, distance, kernel);
  if (!outcome.ok) return { ok: false, reason: 'invalid', message: outcome.message };
  const commitLabel = outcome.kind === 'through'
    ? 'Durchbruch (Solidcore)'
    : outcome.kind === 'blind'
      ? 'Vertiefung (Solidcore)'
      : 'Drücken/Ziehen (Solidcore)';
  return {
    ok: true,
    definition: { ...definition, geometry: outcome.document },
    parameters: [],
    commitLabel,
  };
}

/**
 * PartDefinition-level helper matching `splitGeometryBodyAt` for async Solidcore execution.
 */
export async function splitGeometryBodyAtWithKernel(
  definition: PartDefinition,
  bodyId: GeometryId,
  axis: Vec3,
  point: Vec3,
  kernel: AsyncBrepKernel,
): Promise<{ ok: true; definition: PartDefinition; keys: [GeometryId, GeometryId] } | { ok: false; message: string }> {
  const doc = definition.geometry;
  if (!doc) return { ok: false, message: 'Keine bearbeitbare Geometrie.' };
  const outcome = await splitGeometryBodyWithKernel(doc, bodyId, axis, point, kernel);
  if (!outcome.ok) return outcome;
  return {
    ok: true,
    definition: { ...definition, geometry: outcome.document },
    keys: outcome.bodyIds,
  };
}
