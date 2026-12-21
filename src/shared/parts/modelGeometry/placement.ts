import { ShapeUtils, Vector2 } from 'three';
import type { SurfaceFinish } from '../../surfaces.js';
import { cross, dot, length, sub, type Bounds3, type Vec2, type Vec3 } from '../math.js';
import { bodyFaces, type GeometryDocument, type GeometryFace } from './document.js';
import { loopPositions, triangleArea } from './validate.js';

export type PlacementMeshGroup = {
  /** Start offset in `indices`. */
  start: number;
  /** Number of entries in `indices` (multiple of 3). */
  count: number;
  /** Stock material key from `GeometryBody.material`, or `'geometry'` when unset. */
  material: string;
  /** Stable face key (`face/<GeometryFace.id>`). */
  face?: string;
  /** Outward unit normal of the face in mesh coordinates. */
  normal?: Vec3;
  /** Planar face width and height in millimetres (for real-world texture tiling). */
  faceWidthMm?: number;
  faceHeightMm?: number;
  /** Resolved surface finish for this face (face override ?? body finish). */
  finish?: SurfaceFinish;
};

export type PlacementMesh = {
  /** Flat xyz triples. */
  positions: number[];
  /** Triangle indices into positions/3. */
  indices: number[];
  /** Flat UV pairs (2 per vertex, normalized 0..1 across each face's bounding box). */
  uvs?: number[];
  /** Per-face material and face-id ranges into `indices`. */
  groups?: PlacementMeshGroup[];
};

export type GeometryPlacement = {
  mesh: PlacementMesh;
  bounds: Bounds3;
  /** Plan polygon in (x, z) as Vec2 { x, y:z }, counter-clockwise. */
  planOutline: Vec2[];
  /** Bottom-centre insertion point in part-local millimetres. */
  insertionPoint: Vec3;
  triangleCount: number;
  /** Construction metadata is optional; geometry-only parts leave these unset. */
  stock?: unknown;
  cutList?: unknown;
};

const EPS = 1e-9;

function earClip(points: Vec3[], normal: Vec3): number[][] {
  if (points.length < 3) return [];
  if (points.length === 3) return [[0, 1, 2]];
  // Project to 2D along dominant normal axis. Dropping a negative axis flips
  // handedness, so faces with −X/−Z normals land CW — reverse them first.
  const ax = Math.abs(normal.x), ay = Math.abs(normal.y), az = Math.abs(normal.z);
  const to2 = (p: Vec3): Vec2 => {
    if (ax >= ay && ax >= az) return { x: p.y, y: p.z };
    if (ay >= ax && ay >= az) return { x: p.x, y: p.z };
    return { x: p.x, y: p.y };
  };
  const pts2 = points.map(to2);
  const orient = (a: Vec2, b: Vec2, c: Vec2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  let area2 = 0;
  for (let i = 0; i < pts2.length; i++) {
    const a = pts2[i]!, b = pts2[(i + 1) % pts2.length]!;
    area2 += a.x * b.y - b.x * a.y;
  }
  const index = area2 < 0
    ? points.map((_, i) => points.length - 1 - i)
    : points.map((_, i) => i);
  const triangles: number[][] = [];
  const inside = (p: Vec2, a: Vec2, b: Vec2, c: Vec2) => {
    const o1 = orient(a, b, p), o2 = orient(b, c, p), o3 = orient(c, a, p);
    return (o1 >= -EPS && o2 >= -EPS && o3 >= -EPS) || (o1 <= EPS && o2 <= EPS && o3 <= EPS);
  };
  let guard = 0;
  while (index.length > 3 && guard++ < 10_000) {
    let clipped = false;
    for (let i = 0; i < index.length; i++) {
      const i0 = index[(i + index.length - 1) % index.length]!;
      const i1 = index[i]!;
      const i2 = index[(i + 1) % index.length]!;
      const a = pts2[i0]!, b = pts2[i1]!, c = pts2[i2]!;
      if (orient(a, b, c) <= EPS) continue;
      let ear = true;
      for (let j = 0; j < index.length; j++) {
        const ij = index[j]!;
        if (ij === i0 || ij === i1 || ij === i2) continue;
        if (inside(pts2[ij]!, a, b, c)) { ear = false; break; }
      }
      if (!ear) continue;
      triangles.push([i0, i1, i2]);
      index.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (index.length === 3) triangles.push([index[0]!, index[1]!, index[2]!]);
  return triangles;
}

/** Project 3D face points to 2D along the dominant normal axis (same convention as earClip). */
function projectFace2(points: readonly Vec3[], normal: Vec3): Vector2[] {
  const ax = Math.abs(normal.x), ay = Math.abs(normal.y), az = Math.abs(normal.z);
  if (ax >= ay && ax >= az) return points.map(p => new Vector2(p.y, p.z));
  if (ay >= ax && ay >= az) return points.map(p => new Vector2(p.x, p.z));
  return points.map(p => new Vector2(p.x, p.y));
}

/**
 * Triangulate a planar face, including holes. Hole-free faces use ear clipping; faces with
 * openings use Three's Earcut (same path as sheet cut-outs) so the annulus stays intact.
 */
export function triangulateGeometryFace(doc: GeometryDocument, face: GeometryFace): { positions: Vec3[]; indices: number[] } {
  const outer = loopPositions(doc, face.outer);
  if (outer.length < 3) return { positions: [], indices: [] };

  if (face.holes.length === 0) {
    const tris = earClip(outer, face.normal);
    const indices: number[] = [];
    for (const t of tris) {
      const [a, b, c] = t;
      const area = cross(sub(outer[b!]!, outer[a!]!), sub(outer[c!]!, outer[a!]!));
      if (dot(area, face.normal) < 0) indices.push(a!, c!, b!);
      else indices.push(a!, b!, c!);
    }
    return { positions: outer, indices };
  }

  const holeRings = face.holes
    .map(hole => loopPositions(doc, hole))
    .filter(pts => pts.length >= 3);
  if (holeRings.length === 0) {
    return triangulateGeometryFace(doc, { ...face, holes: [] });
  }

  let contour = projectFace2(outer, face.normal);
  const holes2 = holeRings.map(ring => projectFace2(ring, face.normal));
  // Earcut: outer CCW, holes CW (opposite).
  const outer3 = ShapeUtils.isClockWise(contour) ? [...outer].reverse() : [...outer];
  if (ShapeUtils.isClockWise(contour)) contour = contour.slice().reverse();
  const orderedHoles3: Vec3[][] = [];
  for (let i = 0; i < holes2.length; i++) {
    let ring2 = holes2[i]!;
    let ring3 = [...holeRings[i]!];
    if (!ShapeUtils.isClockWise(ring2)) {
      ring2 = ring2.slice().reverse();
      ring3.reverse();
    }
    holes2[i] = ring2;
    orderedHoles3.push(ring3);
  }

  const ordered = [...outer3, ...orderedHoles3.flat()];
  const faces = ShapeUtils.triangulateShape(contour, holes2);
  const indices: number[] = [];
  for (const tri of faces) {
    const [a, b, c] = tri;
    if (a === undefined || b === undefined || c === undefined) continue;
    const pa = ordered[a]!, pb = ordered[b]!, pc = ordered[c]!;
    const area = cross(sub(pb, pa), sub(pc, pa));
    if (dot(area, face.normal) < 0) indices.push(a, c, b);
    else indices.push(a, b, c);
  }
  return { positions: ordered, indices };
}

function boundsOf(positions: Vec3[]): Bounds3 {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of positions) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  if (!Number.isFinite(minX)) {
    return { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
  }
  return { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } };
}

function planOutlineOf(doc: GeometryDocument): Vec2[] {
  const solids = doc.bodies.filter(b => b.solid);
  if (solids.length === 0) return [];
  // Use the lowest faces (supporting surface) outer loops projected to xz.
  const points: Vec2[] = [];
  for (const body of solids) {
    for (const f of bodyFaces(doc, body)) {
      if (f.normal.y > 0.5) continue; // skip tops
      if (f.normal.y < -0.5) {
        for (const p of loopPositions(doc, f.outer)) points.push({ x: p.x, y: p.z });
      }
    }
  }
  if (points.length === 0) {
    for (const v of doc.vertices) points.push({ x: v.position.x, y: v.position.z });
  }
  // Convex hull in plan (Andrew's algorithm).
  const uniq = [...new Map(points.map(p => [`${p.x},${p.y}`, p])).values()]
    .sort((a, b) => a.x === b.x ? a.y - b.y : a.x - b.x);
  if (uniq.length < 3) return uniq;
  const cross2 = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Vec2[] = [];
  for (const p of uniq) {
    while (lower.length >= 2 && cross2(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Vec2[] = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i]!;
    while (upper.length >= 2 && cross2(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function normalize3(v: Vec3): Vec3 {
  const len = length(v);
  return len > EPS ? { x: v.x / len, y: v.y / len, z: v.z / len } : { x: 1, y: 0, z: 0 };
}

/**
 * Orthonormal UV basis in a planar face: vertical/sloped faces keep V upright (+Y) so
 * wallpapers and wood grain run vertically; horizontal faces align U with +X.
 */
function facePlanarUvs(points: readonly Vec3[], normal: Vec3): { uvs: number[]; widthMm: number; heightMm: number } {
  const n = normalize3(normal);
  let uAxis: Vec3;
  let vAxis: Vec3;
  if (Math.abs(n.y) > 0.9) {
    uAxis = { x: 1, y: 0, z: 0 };
    vAxis = normalize3(cross(n, uAxis));
    uAxis = normalize3(cross(vAxis, n));
  } else {
    // Project world +Y onto the face plane so V points upward.
    vAxis = normalize3({ x: -n.x * n.y, y: 1 - n.y * n.y, z: -n.z * n.y });
    uAxis = normalize3(cross(vAxis, n));
  }
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  const projected: [number, number][] = [];
  for (const p of points) {
    const u = dot(p, uAxis);
    const v = dot(p, vAxis);
    projected.push([u, v]);
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const widthMm = Math.max(1, maxU - minU);
  const heightMm = Math.max(1, maxV - minV);
  const uvs: number[] = [];
  for (const [u, v] of projected) {
    uvs.push((u - minU) / widthMm, (v - minV) / heightMm);
  }
  return { uvs, widthMm, heightMm };
}

/** Kernel-free placement representation for the Scene Designer. */
export function placementOf(doc: GeometryDocument): GeometryPlacement {
  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  const groups: PlacementMeshGroup[] = [];
  const allPoints: Vec3[] = [];

  const appendFace = (f: GeometryFace, material: string, bodyFinish?: SurfaceFinish) => {
    const tri = triangulateGeometryFace(doc, f);
    if (tri.indices.length === 0) return;
    const base = positions.length / 3;
    const start = indices.length;
    const planar = facePlanarUvs(tri.positions, f.normal);
    for (const p of tri.positions) {
      positions.push(p.x, p.y, p.z);
      allPoints.push(p);
    }
    for (const value of planar.uvs) uvs.push(value);
    for (const i of tri.indices) indices.push(base + i);
    const finish = f.finish ?? bodyFinish;
    groups.push({
      start,
      count: tri.indices.length,
      material,
      face: `face/${f.id}`,
      normal: normalize3(f.normal),
      faceWidthMm: planar.widthMm,
      faceHeightMm: planar.heightMm,
      ...(finish ? { finish } : {}),
    });
  };

  for (const body of doc.bodies) {
    const material = body.material ?? 'geometry';
    for (const f of bodyFaces(doc, body)) appendFace(f, material, body.finish);
  }

  // Include loose faces (authoring surfaces) for bounds when no body yet.
  if (doc.bodies.length === 0) {
    for (const f of doc.faces.filter(face => face.role === 'face')) appendFace(f, 'geometry');
  }

  const bounds = boundsOf(allPoints.length ? allPoints : doc.vertices.map(v => v.position));
  const insertionPoint: Vec3 = {
    x: (bounds.min.x + bounds.max.x) / 2,
    y: bounds.min.y,
    z: (bounds.min.z + bounds.max.z) / 2,
  };

  let triangleCount = indices.length / 3;
  // Drop degenerate triangles from the count check.
  let area = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = {
      x: positions[indices[i]! * 3]!,
      y: positions[indices[i]! * 3 + 1]!,
      z: positions[indices[i]! * 3 + 2]!,
    };
    const b = {
      x: positions[indices[i + 1]! * 3]!,
      y: positions[indices[i + 1]! * 3 + 1]!,
      z: positions[indices[i + 1]! * 3 + 2]!,
    };
    const c = {
      x: positions[indices[i + 2]! * 3]!,
      y: positions[indices[i + 2]! * 3 + 1]!,
      z: positions[indices[i + 2]! * 3 + 2]!,
    };
    area += triangleArea(a, b, c);
  }
  if (area < EPS) triangleCount = Math.max(triangleCount, indices.length > 0 ? 1 : 0);

  return {
    mesh: { positions, indices, ...(uvs.length ? { uvs } : {}), ...(groups.length ? { groups } : {}) },
    bounds,
    planOutline: planOutlineOf(doc),
    insertionPoint,
    triangleCount: Math.floor(indices.length / 3),
  };
}
