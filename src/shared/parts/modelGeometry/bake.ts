/**
 * Bake resolved formula solids into an editable geometry document (ADR 0014).
 * Boxes and beams become oriented hexahedra; sheets extrude their outline by thickness.
 * Openings/holes on sheets are not carried into the B-rep (outline prism only).
 */
import { add, dot, rotate, scale, type Vec3 } from '../math.js';
import type { ResolvedSolid } from '../resolve.js';
import {
  allocId,
  emptyGeometryDocument,
  type GeometryDocument,
  type GeometryEdge,
  type GeometryFace,
  type GeometryId,
  type GeometryVertex,
} from './document.js';
import { polygonNormal } from './validate.js';

/** Drop signed zero so JSON round-trips match in-memory geometry documents. */
const clean = (value: number) => (value === 0 ? 0 : value);
const cleanVec3 = (point: Vec3): Vec3 => ({ x: clean(point.x), y: clean(point.y), z: clean(point.z) });

function addVertex(doc: GeometryDocument, position: Vec3): GeometryVertex {
  const created: GeometryVertex = { id: allocId(doc), position: cleanVec3(position) };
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

function loopFromVids(doc: GeometryDocument, vids: GeometryId[]): GeometryFace['outer'] {
  const edgeIds: GeometryId[] = [];
  const reversed: boolean[] = [];
  for (let i = 0; i < vids.length; i++) {
    const a = vids[i]!;
    const b = vids[(i + 1) % vids.length]!;
    const e = addEdge(doc, a, b);
    edgeIds.push(e.id);
    reversed.push(e.vertexIds[0] !== a);
  }
  return { edgeIds, reversed };
}

function flipLoop(loop: GeometryFace['outer']): void {
  loop.edgeIds.reverse();
  loop.reversed.reverse();
  for (let i = 0; i < loop.reversed.length; i++) loop.reversed[i] = !loop.reversed[i];
}

function loopPoints(doc: GeometryDocument, loop: GeometryFace['outer']): Vec3[] {
  const points: Vec3[] = [];
  for (let i = 0; i < loop.edgeIds.length; i++) {
    const e = doc.edges.find(edge => edge.id === loop.edgeIds[i]!);
    if (!e) continue;
    const start = loop.reversed[i] ? e.vertexIds[1]! : e.vertexIds[0]!;
    const v = doc.vertices.find(vertex => vertex.id === start);
    if (v) points.push(v.position);
  }
  return points;
}

/** Oriented box: 8 verts, 12 edges, 6 faces. Used for `box` and rectangular `beam`. */
function addOrientedBox(
  doc: GeometryDocument,
  center: Vec3,
  size: Vec3,
  rotation: { x: number; y: number; z: number; w: number },
  material: string | undefined,
): void {
  const hx = size.x / 2, hy = size.y / 2, hz = size.z / 2;
  const corner = (sx: number, sy: number, sz: number) =>
    addVertex(doc, add(center, rotate(rotation, { x: sx * hx, y: sy * hy, z: sz * hz }))).id;
  const v000 = corner(-1, -1, -1);
  const v100 = corner(1, -1, -1);
  const v010 = corner(-1, 1, -1);
  const v110 = corner(1, 1, -1);
  const v001 = corner(-1, -1, 1);
  const v101 = corner(1, -1, 1);
  const v011 = corner(-1, 1, 1);
  const v111 = corner(1, 1, 1);

  const localNormal = (n: Vec3) => rotate(rotation, n);
  const quads: { vids: GeometryId[]; normal: Vec3 }[] = [
    { vids: [v000, v100, v101, v001], normal: localNormal({ x: 0, y: -1, z: 0 }) },
    { vids: [v010, v011, v111, v110], normal: localNormal({ x: 0, y: 1, z: 0 }) },
    { vids: [v000, v001, v011, v010], normal: localNormal({ x: -1, y: 0, z: 0 }) },
    { vids: [v100, v110, v111, v101], normal: localNormal({ x: 1, y: 0, z: 0 }) },
    { vids: [v000, v010, v110, v100], normal: localNormal({ x: 0, y: 0, z: -1 }) },
    { vids: [v001, v101, v111, v011], normal: localNormal({ x: 0, y: 0, z: 1 }) },
  ];

  const faceIds: GeometryId[] = [];
  const edgeIds = new Set<GeometryId>();
  const vertexIds = new Set<GeometryId>([v000, v100, v010, v110, v001, v101, v011, v111]);

  for (const quad of quads) {
    const loop = loopFromVids(doc, quad.vids);
    for (const eid of loop.edgeIds) edgeIds.add(eid);
    const pts = loopPoints(doc, loop);
    let n = polygonNormal(pts);
    if (dot(n, quad.normal) < 0) {
      flipLoop(loop);
      n = { ...quad.normal };
    } else {
      n = { ...quad.normal };
    }
    const faceId = allocId(doc);
    doc.faces.push({
      id: faceId,
      outer: loop,
      holes: [],
      normal: cleanVec3(n),
      origin: cleanVec3(pts[0]!),
      role: 'face',
    });
    faceIds.push(faceId);
  }

  doc.bodies.push({
    id: allocId(doc),
    faceIds,
    edgeIds: [...edgeIds],
    vertexIds: [...vertexIds],
    solid: true,
    ...(material ? { material } : {}),
  });
}

/** Extrude a sheet outline along its local +w (thickness). Holes are ignored. */
function addSheetPrism(doc: GeometryDocument, solid: Extract<ResolvedSolid, { kind: 'sheet' }>): void {
  if (solid.outline.length < 3 || !(solid.thickness >= 1)) return;
  const bottomPts = solid.outline.map(p =>
    add(solid.origin, rotate(solid.rotation, { x: p.x, y: p.y, z: 0 })),
  );
  const topPts = solid.outline.map(p =>
    add(solid.origin, rotate(solid.rotation, { x: p.x, y: p.y, z: solid.thickness })),
  );
  const n = bottomPts.length;
  const bottomVerts = bottomPts.map(p => addVertex(doc, p));
  const topVerts = topPts.map(p => addVertex(doc, p));
  const bottomEdges: GeometryEdge[] = [];
  const topEdges: GeometryEdge[] = [];
  const uprights: GeometryEdge[] = [];
  for (let i = 0; i < n; i++) {
    bottomEdges.push(addEdge(doc, bottomVerts[i]!.id, bottomVerts[(i + 1) % n]!.id));
    topEdges.push(addEdge(doc, topVerts[i]!.id, topVerts[(i + 1) % n]!.id));
    uprights.push(addEdge(doc, bottomVerts[i]!.id, topVerts[i]!.id));
  }

  const ringLoop = (
    edges: readonly GeometryEdge[],
    verts: readonly GeometryVertex[],
    flip: boolean,
  ): GeometryFace['outer'] => {
    const edgeIds = edges.map(e => e.id);
    const reversed = edges.map((e, i) => e.vertexIds[0] !== verts[i]!.id);
    if (!flip) return { edgeIds, reversed };
    return {
      edgeIds: [...edgeIds].reverse(),
      reversed: reversed.map(r => !r).reverse(),
    };
  };

  // Sheet +w is outward on the back; front (w=0) faces −w.
  const wAxis = rotate(solid.rotation, { x: 0, y: 0, z: 1 });
  const bottomLoop = ringLoop(bottomEdges, bottomVerts, true);
  const topLoop = ringLoop(topEdges, topVerts, false);
  const bottomFaceId = allocId(doc);
  const topFaceId = allocId(doc);
  doc.faces.push({
    id: bottomFaceId,
    outer: bottomLoop,
    holes: [],
    normal: cleanVec3(scale(wAxis, -1)),
    origin: cleanVec3(bottomPts[0]!),
    role: 'face',
  });
  doc.faces.push({
    id: topFaceId,
    outer: topLoop,
    holes: [],
    normal: cleanVec3(wAxis),
    origin: cleanVec3(topPts[0]!),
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
    if (dot(normal, { x: mid.x - centre.x, y: mid.y - centre.y, z: mid.z - centre.z }) < 0) {
      edgeIds = [...edgeIds].reverse();
      reversed = reversed.map(r => !r).reverse();
      normal = polygonNormal([b0.position, t0.position, t1.position, b1.position]);
    }
    const sideId = allocId(doc);
    doc.faces.push({
      id: sideId,
      outer: { edgeIds, reversed },
      holes: [],
      normal: cleanVec3(normal),
      origin: cleanVec3(b0.position),
      role: 'face',
    });
    sideFaceIds.push(sideId);
  }

  const edgeIdSet = new Set<GeometryId>([
    ...bottomEdges.map(e => e.id),
    ...topEdges.map(e => e.id),
    ...uprights.map(e => e.id),
  ]);
  const vertexIdSet = new Set<GeometryId>([
    ...bottomVerts.map(v => v.id),
    ...topVerts.map(v => v.id),
  ]);
  doc.bodies.push({
    id: allocId(doc),
    faceIds: [bottomFaceId, topFaceId, ...sideFaceIds],
    edgeIds: [...edgeIdSet],
    vertexIds: [...vertexIdSet],
    solid: true,
    ...(solid.material ? { material: solid.material } : {}),
  });
}

function bakeSolid(doc: GeometryDocument, solid: ResolvedSolid): void {
  if (solid.kind === 'sheet') {
    addSheetPrism(doc, solid);
    return;
  }
  // box and beam (including round profile — baked as the enclosing oriented box)
  if (!(solid.size.x >= 1 && solid.size.y >= 1 && solid.size.z >= 1)) return;
  addOrientedBox(doc, solid.center, solid.size, solid.rotation, solid.material);
}

/**
 * Convert resolved solids into a geometry document suitable for `placementOf` /
 * variant or definition `geometry`. Each solid becomes one solid body; materials
 * are copied onto `GeometryBody.material`.
 */
export function bakeResolvedSolidsToGeometry(solids: readonly ResolvedSolid[]): GeometryDocument {
  const doc = emptyGeometryDocument();
  for (const solid of solids) bakeSolid(doc, solid);
  return doc;
}
