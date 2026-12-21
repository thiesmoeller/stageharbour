import { BufferGeometry, Float32BufferAttribute, Matrix4, ShapeUtils, Vector2 } from 'three';
import type { PartFaceSide } from './definition.js';
import { add, polygonBounds, rotate, signedArea, type Vec2, type Vec3 } from './math.js';
import { placementRotationY, type PartPlacement } from './place.js';
import type { PartMaterial } from './definition.js';
import type { ResolvedBeam, ResolvedPart, ResolvedSheet, ResolvedSolid } from './resolve.js';

/** Material group index of each side of a box or beam geometry. */
export const BOX_SIDE_SLOTS = { right: 0, left: 1, top: 2, bottom: 3, back: 4, front: 5 } as const;
/** Material group index of each side of a sheet geometry, in the order of `wallMeshGeometry.ts`. */
export const SHEET_SIDE_SLOTS = { edge: 0, front: 1, back: 2 } as const;

export type GeometryOptions = {
  /**
   * `face` (default): planar UVs from 0 to 1 across the bounding size of each face, as
   * `wallMeshGeometry.ts` does; the surface material scales the pattern from the face size.
   * `mm`: the same mapping left in millimetres.
   */
  uv?: 'face' | 'mm';
  /** Optional horizontal band split height (mm from face bottom) per finishable face key. */
  faceSplits?: Readonly<Record<string, number>>;
};

type SideMesh = { side: Exclude<PartFaceSide, 'all'>; indices: number[] };
type SolidMesh = { positions: number[]; normals: number[]; uvs: number[]; sides: SideMesh[] };

function meshWriter(origin: Vec3, solid: ResolvedSolid) {
  const mesh: SolidMesh = { positions: [], normals: [], uvs: [], sides: [] };
  const vertex = (local: Vec3, normal: Vec3, u: number, v: number): number => {
    const position = add(origin, rotate(solid.rotation, local));
    const direction = rotate(solid.rotation, normal);
    mesh.positions.push(position.x, position.y, position.z);
    mesh.normals.push(direction.x, direction.y, direction.z);
    mesh.uvs.push(u, v);
    return mesh.positions.length / 3 - 1;
  };
  const side = (name: SideMesh['side']): number[] => {
    const entry: SideMesh = { side: name, indices: [] };
    mesh.sides.push(entry);
    return entry.indices;
  };
  return { mesh, vertex, side };
}

function boxMesh(solid: Exclude<ResolvedSolid, ResolvedSheet>, options: GeometryOptions): SolidMesh {
  const { mesh, vertex, side } = meshWriter(solid.center, solid);
  const hx = solid.size.x / 2, hy = solid.size.y / 2, hz = solid.size.z / 2;
  const unit = options.uv !== 'mm';
  const span = (value: number, half: number) => unit ? (value + half) / (2 * half) : value + half;
  const uv = (point: Vec3, normal: Vec3): [number, number] =>
    normal.x !== 0 ? [span(point.z, hz), span(point.y, hy)]
      : normal.y !== 0 ? [span(point.x, hx), span(point.z, hz)]
        : [span(point.x, hx), span(point.y, hy)];
  const quad = (name: SideMesh['side'], normal: Vec3, corners: [number, number, number][]) => {
    const [a, b, c, d] = corners.map(([x, y, z]) => {
      const point = { x: x * hx, y: y * hy, z: z * hz };
      return vertex(point, normal, ...uv(point, normal));
    }) as [number, number, number, number];
    side(name).push(a, b, c, a, c, d);
  };
  quad('right', { x: 1, y: 0, z: 0 }, [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]]);
  quad('left', { x: -1, y: 0, z: 0 }, [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]);
  quad('top', { x: 0, y: 1, z: 0 }, [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]]);
  quad('bottom', { x: 0, y: -1, z: 0 }, [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]);
  quad('back', { x: 0, y: 0, z: 1 }, [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]);
  quad('front', { x: 0, y: 0, z: -1 }, [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]);
  return mesh;
}

/** Index of a point that lies on the segment between two others, strictly between its ends. */
function pointOnSegment(points: readonly Vec2[], from: number, to: number): number | undefined {
  const a = points[from]!, b = points[to]!;
  const dx = b.x - a.x, dy = b.y - a.y;
  const span = Math.hypot(dx, dy);
  if (!(span > 1e-6)) return undefined;
  let best: number | undefined;
  let bestAlong = Infinity;
  for (let index = 0; index < points.length; index++) {
    if (index === from || index === to) continue;
    const point = points[index]!;
    const along = ((point.x - a.x) * dx + (point.y - a.y) * dy) / span;
    if (along <= 1e-6 || along >= span - 1e-6 || along >= bestAlong) continue;
    if (Math.abs((point.x - a.x) * dy - (point.y - a.y) * dx) / span > 1e-6) continue;
    best = index;
    bestAlong = along;
  }
  return best;
}

/**
 * Triangles over an outline with holes, as index triples into the outline points followed by
 * the hole points. Where three points lie in a line, ear clipping leaves a triangle edge
 * running past the middle one, sometimes with a triangle of no area beside it. Such edges
 * are split at the point and the flat triangles dropped, so that every point is a corner of
 * all triangles around it and the caps join the edge walls without gaps.
 */
function triangulateLoops(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[]): [number, number, number][] {
  const points = [outline, ...holes].flat();
  const pending = ShapeUtils.triangulateShape(
    outline.map(point => new Vector2(point.x, point.y)),
    holes.map(hole => hole.map(point => new Vector2(point.x, point.y))),
  ).map(([a = 0, b = 0, c = 0]): [number, number, number] => [a, b, c]);
  const triangles: [number, number, number][] = [];
  for (let triangle = pending.pop(); triangle; triangle = pending.pop()) {
    let whole = true;
    for (let edge = 0; edge < 3 && whole; edge++) {
      const a = triangle[edge]!, b = triangle[(edge + 1) % 3]!, c = triangle[(edge + 2) % 3]!;
      const between = pointOnSegment(points, a, b);
      if (between === undefined) continue;
      whole = false;
      if (between !== c) pending.push([a, between, c], [between, b, c]);
    }
    if (whole) triangles.push(triangle);
  }
  return triangles;
}

function sheetMesh(solid: ResolvedSheet, options: GeometryOptions): SolidMesh {
  const { mesh, vertex, side } = meshWriter(solid.origin, solid);
  const bounds = polygonBounds(solid.outline);
  const unit = options.uv !== 'mm';
  const u = (x: number) => unit ? (x - bounds.minX) / bounds.width : x - bounds.minX;
  const v = (y: number) => unit ? (y - bounds.minY) / bounds.height : y - bounds.minY;
  const w = (depth: number) => unit ? depth / solid.thickness : depth;

  const loops = [solid.outline, ...solid.holes];
  const flat = loops.flat();
  const triangles = triangulateLoops(solid.outline, solid.holes);
  const cap = (name: 'front' | 'back', depth: number, normalZ: number) => {
    const normal = { x: 0, y: 0, z: normalZ };
    const base = flat.map(point => vertex({ x: point.x, y: point.y, z: depth }, normal, u(point.x), v(point.y)));
    const indices = side(name);
    for (const [a, b, c] of triangles) {
      const counterClockwise = signedArea([flat[a]!, flat[b]!, flat[c]!]) > 0;
      if (counterClockwise === normalZ > 0) indices.push(base[a]!, base[b]!, base[c]!);
      else indices.push(base[a]!, base[c]!, base[b]!);
    }
  };
  const rim = side('edge');
  for (const loop of loops) {
    loop.forEach((a: Vec2, index) => {
      const b = loop[(index + 1) % loop.length]!;
      const span = Math.hypot(b.x - a.x, b.y - a.y);
      if (!(span > 0)) return;
      const normal = { x: (b.y - a.y) / span, y: -(b.x - a.x) / span, z: 0 };
      const upright = Math.abs(normal.x) > Math.abs(normal.y);
      const corner = (point: Vec2, depth: number) => vertex({ x: point.x, y: point.y, z: depth }, normal,
        upright ? w(depth) : u(point.x), upright ? v(point.y) : w(depth));
      const a0 = corner(a, 0), b0 = corner(b, 0), b1 = corner(b, solid.thickness), a1 = corner(a, solid.thickness);
      rim.push(a0, b0, b1, a0, b1, a1);
    });
  }
  cap('front', 0, -1);
  cap('back', solid.thickness, 1);
  return mesh;
}

/** Segments around a round or tube profile. */
export const ROUND_PROFILE_SEGMENTS = 24;

/** Side a direction across a beam belongs to: the box side whose normal it is nearest. */
function mantleSide(x: number, z: number): SideMesh['side'] {
  if (Math.abs(x) >= Math.abs(z)) return x >= 0 ? 'right' : 'left';
  return z >= 0 ? 'back' : 'front';
}

/**
 * A round rod or a tube along local +Y, its diameter the section width and height (an ellipse
 * when they differ). Mantle quads join the box side their normal points to, the end caps are
 * `top` (at `to`) and `bottom`, so picking and face slots work as for a square beam.
 */
function cylinderMesh(solid: ResolvedBeam & { profile: NonNullable<ResolvedBeam['profile']> }, options: GeometryOptions): SolidMesh {
  const { mesh, vertex } = meshWriter(solid.center, solid);
  const sides = new Map<SideMesh['side'], number[]>();
  const side = (name: SideMesh['side']) => {
    let indices = sides.get(name);
    if (!indices) {
      indices = [];
      sides.set(name, indices);
      mesh.sides.push({ side: name, indices });
    }
    return indices;
  };
  const rx = solid.size.x / 2, rz = solid.size.z / 2, hy = solid.size.y / 2;
  const wall = solid.profile.shape === 'tube' ? solid.profile.wall ?? rx / 5 : undefined;
  const inner = wall !== undefined && wall < Math.min(rx, rz) ? { x: rx - wall, z: rz - wall } : undefined;
  const unit = options.uv !== 'mm';
  const n = ROUND_PROFILE_SEGMENTS;
  const angle = (i: number) => 2 * Math.PI * i / n;
  const mantle = (radiusX: number, radiusZ: number, outward: boolean) => {
    for (let i = 0; i < n; i++) {
      const a0 = angle(i), a1 = angle(i + 1), mid = (a0 + a1) / 2;
      const normal = { x: Math.cos(mid) * (outward ? 1 : -1), y: 0, z: Math.sin(mid) * (outward ? 1 : -1) };
      const u0 = unit ? i / n : a0 * radiusX, u1 = unit ? (i + 1) / n : a1 * radiusX;
      const v = (y: number) => unit ? (y + hy) / (2 * hy) : y + hy;
      const point = (a: number, y: number) => ({ x: Math.cos(a) * radiusX, y, z: Math.sin(a) * radiusZ });
      const p00 = vertex(point(a0, -hy), normal, u0, v(-hy)), p10 = vertex(point(a1, -hy), normal, u1, v(-hy));
      const p11 = vertex(point(a1, hy), normal, u1, v(hy)), p01 = vertex(point(a0, hy), normal, u0, v(hy));
      const list = side(mantleSide(normal.x, normal.z));
      if (outward) list.push(p00, p01, p11, p00, p11, p10);
      else list.push(p00, p11, p01, p00, p10, p11);
    }
  };
  const cap = (name: 'top' | 'bottom', y: number) => {
    const normal = { x: 0, y: y > 0 ? 1 : -1, z: 0 };
    const uv = (x: number, z: number): [number, number] => unit ? [(x + rx) / (2 * rx), (z + rz) / (2 * rz)] : [x + rx, z + rz];
    const list = side(name);
    for (let i = 0; i < n; i++) {
      const a0 = angle(i), a1 = angle(i + 1);
      const outer0 = { x: Math.cos(a0) * rx, y, z: Math.sin(a0) * rz }, outer1 = { x: Math.cos(a1) * rx, y, z: Math.sin(a1) * rz };
      const o0 = vertex(outer0, normal, ...uv(outer0.x, outer0.z)), o1 = vertex(outer1, normal, ...uv(outer1.x, outer1.z));
      const up = y > 0;
      if (inner) {
        const inner0 = { x: Math.cos(a0) * inner.x, y, z: Math.sin(a0) * inner.z }, inner1 = { x: Math.cos(a1) * inner.x, y, z: Math.sin(a1) * inner.z };
        const i0 = vertex(inner0, normal, ...uv(inner0.x, inner0.z)), i1 = vertex(inner1, normal, ...uv(inner1.x, inner1.z));
        if (up) list.push(i0, o1, o0, i0, i1, o1);
        else list.push(i0, o0, o1, i0, o1, i1);
      } else {
        const c = vertex({ x: 0, y, z: 0 }, normal, ...uv(0, 0));
        if (up) list.push(c, o1, o0);
        else list.push(c, o0, o1);
      }
    }
  };
  mantle(rx, rz, true);
  if (inner) mantle(inner.x, inner.z, false);
  cap('top', hy);
  cap('bottom', -hy);
  return mesh;
}

function solidMesh(solid: ResolvedSolid, options: GeometryOptions): SolidMesh {
  if (solid.kind === 'sheet') return sheetMesh(solid, options);
  if (solid.kind === 'beam' && solid.profile) return cylinderMesh({ ...solid, profile: solid.profile }, options);
  return boxMesh(solid, options);
}

function toGeometry(positions: number[], normals: number[], uvs: number[], groups: { indices: number[]; slot: number }[]): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  const index: number[] = [];
  for (const group of groups) {
    geometry.addGroup(index.length, group.indices.length, group.slot);
    for (const value of group.indices) index.push(value);
  }
  geometry.setIndex(index);
  return geometry;
}

/** Material group index of a side in the geometry `buildSolidGeometry` returns for a solid. */
export function solidSideSlot(solid: Pick<ResolvedSolid, 'kind'>, side: PartFaceSide): number | undefined {
  const slots: Readonly<Record<string, number>> = solid.kind === 'sheet' ? SHEET_SIDE_SLOTS : BOX_SIDE_SLOTS;
  return Object.hasOwn(slots, side) ? slots[side] : undefined;
}

/**
 * Geometry of one solid in the coordinates the solid is given in (part-local or world),
 * millimetres, with flat normals, planar UVs and one material group per side: see
 * `BOX_SIDE_SLOTS` and `SHEET_SIDE_SLOTS`. Runs without DOM or WebGL.
 */
export function buildSolidGeometry(solid: ResolvedSolid, options: GeometryOptions = {}): BufferGeometry {
  const mesh = solidMesh(solid, options);
  const groups = mesh.sides
    .map(side => ({ indices: side.indices, slot: solidSideSlot(solid, side.side)! }))
    .sort((a, b) => a.slot - b.slot);
  return toGeometry(mesh.positions, mesh.normals, mesh.uvs, groups);
}

/** One entry of the material array a part mesh needs. */
export type PartGeometrySlot = {
  /** Material group index in the geometry. */
  index: number;
  /** Stock material of the solids drawn with this slot. */
  material: string;
  /** Face key (as in `ResolvedPart.faces`, or `face/<id>` for authored geometry) when finishable. */
  face?: string;
  /** Present only when a finishable face is split horizontally into lower/upper bands. */
  band?: 'lower' | 'upper';
  /** Part-authored surface finish for this body or face (overridden by scene-level finishes). */
  finish?: import('../surfaces.js').SurfaceFinish;
};

export type PartGeometrySlotSize = { widthMm: number; heightMm: number };

export type PartGeometry = {
  geometry: BufferGeometry;
  slots: PartGeometrySlot[];
  /** Planar face dimensions (mm) parallel to `slots`, used for real-world texture tiling. */
  slotSizes: PartGeometrySlotSize[];
};

function solidSideSizeMm(solid: ResolvedSolid, side: SideMesh['side']): PartGeometrySlotSize {
  if (solid.kind === 'sheet') {
    const bounds = polygonBounds(solid.outline);
    if (side === 'edge') return { widthMm: Math.max(1, solid.thickness), heightMm: Math.max(1, bounds.height) };
    return { widthMm: Math.max(1, bounds.width), heightMm: Math.max(1, bounds.height) };
  }
  if (side === 'left' || side === 'right') return { widthMm: Math.max(1, solid.size.z), heightMm: Math.max(1, solid.size.y) };
  if (side === 'top' || side === 'bottom') return { widthMm: Math.max(1, solid.size.x), heightMm: Math.max(1, solid.size.z) };
  return { widthMm: Math.max(1, solid.size.x), heightMm: Math.max(1, solid.size.y) };
}

/**
 * Clips a list of indexed triangles against a horizontal UV split `v = vSplit`, appending any
 * interpolated seam vertices directly into `positions`/`normals`/`uvs`.
 */
function clipTrianglesByV(
  positions: number[],
  normals: number[],
  uvs: number[],
  indices: readonly number[],
  vSplit: number,
): { lower: number[]; upper: number[] } {
  const lower: number[] = [];
  const upper: number[] = [];
  const lerpVert = (a: number, b: number, t: number): number => {
    const idx = positions.length / 3;
    const ax = positions[a * 3]!, ay = positions[a * 3 + 1]!, az = positions[a * 3 + 2]!;
    const bx = positions[b * 3]!, by = positions[b * 3 + 1]!, bz = positions[b * 3 + 2]!;
    positions.push(ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t);
    const anx = normals[a * 3]!, any = normals[a * 3 + 1]!, anz = normals[a * 3 + 2]!;
    const bnx = normals[b * 3]!, bny = normals[b * 3 + 1]!, bnz = normals[b * 3 + 2]!;
    const nx = anx + (bnx - anx) * t, ny = any + (bny - any) * t, nz = anz + (bnz - anz) * t;
    const len = Math.hypot(nx, ny, nz) || 1;
    normals.push(nx / len, ny / len, nz / len);
    const au = uvs[a * 2]!, av = uvs[a * 2 + 1]!;
    const bu = uvs[b * 2]!, bv = uvs[b * 2 + 1]!;
    uvs.push(au + (bu - au) * t, av + (bv - av) * t);
    return idx;
  };
  const clipPoly = (poly: number[], keepLower: boolean): number[] => {
    const out: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
      const va = uvs[a * 2 + 1]!, vb = uvs[b * 2 + 1]!;
      const inA = keepLower ? va <= vSplit + 1e-6 : va >= vSplit - 1e-6;
      const inB = keepLower ? vb <= vSplit + 1e-6 : vb >= vSplit - 1e-6;
      if (inA) out.push(a);
      if (inA !== inB && Math.abs(vb - va) > 1e-9) {
        const t = Math.max(0, Math.min(1, (vSplit - va) / (vb - va)));
        out.push(lerpVert(a, b, t));
      }
    }
    return out;
  };
  const fan = (poly: number[], target: number[]) => {
    for (let i = 1; i + 1 < poly.length; i++) target.push(poly[0]!, poly[i]!, poly[i + 1]!);
  };
  for (let i = 0; i < indices.length; i += 3) {
    const tri = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
    const v0 = uvs[tri[0]! * 2 + 1]!, v1 = uvs[tri[1]! * 2 + 1]!, v2 = uvs[tri[2]! * 2 + 1]!;
    if (v0 <= vSplit + 1e-6 && v1 <= vSplit + 1e-6 && v2 <= vSplit + 1e-6) {
      lower.push(tri[0]!, tri[1]!, tri[2]!);
    } else if (v0 >= vSplit - 1e-6 && v1 >= vSplit - 1e-6 && v2 >= vSplit - 1e-6) {
      upper.push(tri[0]!, tri[1]!, tri[2]!);
    } else {
      fan(clipPoly(tri, true), lower);
      fan(clipPoly(tri, false), upper);
    }
  }
  return { lower, upper };
}

type TraitFaceMatcher = { key: string; material: string; normal: { x: number; y: number; z: number } };

function appendAuthoredMesh(
  mesh: NonNullable<ResolvedPart['placementMesh']>,
  positions: number[],
  normals: number[],
  uvs: number[],
  slots: PartGeometrySlot[],
  slotSizes: PartGeometrySlotSize[],
  groups: Map<string, { indices: number[]; slot: number }>,
  defaultMaterial: string,
  traitMatchers: readonly TraitFaceMatcher[],
  faceSplits?: Readonly<Record<string, number>>,
): void {
  const authoredPositions = mesh.positions;
  const nCount = authoredPositions.length / 3;
  const accum = Array.from({ length: nCount }, () => ({ x: 0, y: 0, z: 0 }));
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const ia = mesh.indices[i]!, ib = mesh.indices[i + 1]!, ic = mesh.indices[i + 2]!;
    const ax = authoredPositions[ia * 3]!, ay = authoredPositions[ia * 3 + 1]!, az = authoredPositions[ia * 3 + 2]!;
    const bx = authoredPositions[ib * 3]!, by = authoredPositions[ib * 3 + 1]!, bz = authoredPositions[ib * 3 + 2]!;
    const cx = authoredPositions[ic * 3]!, cy = authoredPositions[ic * 3 + 1]!, cz = authoredPositions[ic * 3 + 2]!;
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    for (const idx of [ia, ib, ic]) {
      accum[idx]!.x += nx; accum[idx]!.y += ny; accum[idx]!.z += nz;
    }
  }
  const base = positions.length / 3;
  const hasUvs = !!(mesh.uvs && mesh.uvs.length === nCount * 2);
  for (let i = 0; i < nCount; i++) {
    positions.push(authoredPositions[i * 3]!, authoredPositions[i * 3 + 1]!, authoredPositions[i * 3 + 2]!);
    const n = accum[i]!;
    const len = Math.hypot(n.x, n.y, n.z) || 1;
    normals.push(n.x / len, n.y / len, n.z / len);
    if (hasUvs) uvs.push(mesh.uvs![i * 2]!, mesh.uvs![i * 2 + 1]!);
    else uvs.push(0, 0);
  }

  const ensureSlot = (
    key: string,
    slotDef: Omit<PartGeometrySlot, 'index'>,
    size: PartGeometrySlotSize,
  ) => {
    let group = groups.get(key);
    if (!group) {
      group = { indices: [], slot: slots.length };
      groups.set(key, group);
      slots.push({ index: slots.length, ...slotDef });
      slotSizes.push(size);
    }
    return group;
  };

  if (mesh.groups?.length) {
    for (const meshGroup of mesh.groups) {
      const mat = meshGroup.material || defaultMaterial;
      let resolvedFace = meshGroup.face;
      if (meshGroup.normal && traitMatchers.length) {
        const gn = meshGroup.normal;
        const matched = traitMatchers.find(
          m => m.material === mat && (m.normal.x * gn.x + m.normal.y * gn.y + m.normal.z * gn.z) > 0.99,
        );
        if (matched) resolvedFace = matched.key;
      }
      const size: PartGeometrySlotSize = {
        widthMm: Math.max(1, meshGroup.faceWidthMm ?? 1000),
        heightMm: Math.max(1, meshGroup.faceHeightMm ?? 1000),
      };
      const slice: number[] = [];
      const end = Math.min(mesh.indices.length, meshGroup.start + meshGroup.count);
      for (let i = meshGroup.start; i < end; i++) slice.push(base + mesh.indices[i]!);
      const splitMm = resolvedFace !== undefined ? faceSplits?.[resolvedFace] : undefined;
      const finish = meshGroup.finish;
      const finishKey = finish ? `|fin:${JSON.stringify(finish)}` : '';
      if (resolvedFace !== undefined && splitMm !== undefined && splitMm > 0 && splitMm < size.heightMm) {
        const { lower, upper } = clipTrianglesByV(positions, normals, uvs, slice, splitMm / size.heightMm);
        if (lower.length) {
          const g = ensureSlot(`face|${resolvedFace}|lower|${mat}${finishKey}`, { material: mat, face: resolvedFace, band: 'lower', ...(finish ? { finish } : {}) }, size);
          for (const idx of lower) g.indices.push(idx);
        }
        if (upper.length) {
          const g = ensureSlot(`face|${resolvedFace}|upper|${mat}${finishKey}`, { material: mat, face: resolvedFace, band: 'upper', ...(finish ? { finish } : {}) }, size);
          for (const idx of upper) g.indices.push(idx);
        }
      } else {
        const key = resolvedFace !== undefined ? `face|${resolvedFace}|${mat}${finishKey}` : `material|${mat}${finishKey}`;
        const g = ensureSlot(key, { material: mat, ...(resolvedFace !== undefined ? { face: resolvedFace } : {}), ...(finish ? { finish } : {}) }, size);
        for (const idx of slice) g.indices.push(idx);
      }
    }
    return;
  }

  const group = ensureSlot(`authored|${defaultMaterial}`, { material: defaultMaterial }, { widthMm: 1000, heightMm: 1000 });
  for (const index of mesh.indices) group.indices.push(base + index);
}

/**
 * Indexed mesh from editable geometry (ADR 0014), preserving per-body material slots,
 * stable face keys (`face/<id>`), and planar UVs.
 */
export function buildAuthoredGeometry(
  mesh: NonNullable<ResolvedPart['placementMesh']>,
  material = 'geometry',
): PartGeometry {
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [];
  const slots: PartGeometrySlot[] = [];
  const slotSizes: PartGeometrySlotSize[] = [];
  const groups = new Map<string, { indices: number[]; slot: number }>();
  appendAuthoredMesh(mesh, positions, normals, uvs, slots, slotSizes, groups, material, []);
  return { geometry: toGeometry(positions, normals, uvs, [...groups.values()]), slots, slotSizes };
}

/**
 * All solids of a resolved (or placed) part merged into one geometry. Triangles are grouped
 * by stock material; sides named by a `faces` trait get a group of their own so a finish
 * can replace the material there. A face for one side takes precedence over an `all` face.
 * When `placementMesh` is set (ADR 0014 geometry document), that authored mesh is drawn
 * first; child solids (`path.length > 0`, e.g. Steckfüße) are still merged in so hybrid
 * parts keep their legs visible in the Scene.
 */
export function buildPartGeometry(
  part: Pick<ResolvedPart, 'solids' | 'faces' | 'placementMesh'>,
  options: GeometryOptions = {},
): PartGeometry {
  const hasAuthored = !!(part.placementMesh && part.placementMesh.indices.length > 0);
  const solidMaterialById = new Map(part.solids.map(solid => [solid.id, solid.material]));
  const traitMatchers: TraitFaceMatcher[] = [];
  for (const face of part.faces) {
    if (!face.plane) continue;
    const mat = solidMaterialById.get(face.solid);
    if (mat) traitMatchers.push({ key: face.key, material: mat, normal: face.plane.normal });
  }
  const faceOf = new Map<string, string>();
  for (const face of part.faces) {
    const key = `${face.solid}|${face.side}`;
    if (!faceOf.has(key)) faceOf.set(key, face.key);
  }
  const slots: PartGeometrySlot[] = [];
  const slotSizes: PartGeometrySlotSize[] = [];
  const groups = new Map<string, { indices: number[]; slot: number }>();
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [];

  if (hasAuthored) {
    appendAuthoredMesh(
      part.placementMesh!, positions, normals, uvs, slots, slotSizes, groups, 'geometry', traitMatchers, options.faceSplits,
    );
  }

  const ensureSolidSlot = (
    key: string,
    slotDef: Omit<PartGeometrySlot, 'index'>,
    size: PartGeometrySlotSize,
  ) => {
    let group = groups.get(key);
    if (!group) {
      group = { indices: [], slot: slots.length };
      groups.set(key, group);
      slots.push({ index: slots.length, ...slotDef });
      slotSizes.push(size);
    }
    return group;
  };

  const solids = hasAuthored
    ? part.solids.filter(solid => solid.path.length > 0)
    : part.solids;
  for (const solid of solids) {
    const mesh = solidMesh(solid, options);
    const base = positions.length / 3;
    for (const value of mesh.positions) positions.push(value);
    for (const value of mesh.normals) normals.push(value);
    for (const value of mesh.uvs) uvs.push(value);
    for (const side of mesh.sides) {
      const face = faceOf.get(`${solid.id}|${side.side}`) ?? faceOf.get(`${solid.id}|all`);
      const size = solidSideSizeMm(solid, side.side);
      const shifted = side.indices.map(index => base + index);
      const splitMm = face !== undefined && options.uv !== 'mm' ? options.faceSplits?.[face] : undefined;
      const solidFinish = solid.faceFinishes?.[side.side] ?? solid.faceFinishes?.all ?? solid.finish;
      const finishKey = solidFinish ? `|fin:${JSON.stringify(solidFinish)}` : '';
      if (face !== undefined && splitMm !== undefined && splitMm > 0 && splitMm < size.heightMm) {
        const { lower, upper } = clipTrianglesByV(positions, normals, uvs, shifted, splitMm / size.heightMm);
        if (lower.length) {
          const g = ensureSolidSlot(`face|${face}|lower|${solid.material}${finishKey}`, { material: solid.material, face, band: 'lower', ...(solidFinish ? { finish: solidFinish } : {}) }, size);
          for (const idx of lower) g.indices.push(idx);
        }
        if (upper.length) {
          const g = ensureSolidSlot(`face|${face}|upper|${solid.material}${finishKey}`, { material: solid.material, face, band: 'upper', ...(solidFinish ? { finish: solidFinish } : {}) }, size);
          for (const idx of upper) g.indices.push(idx);
        }
      } else {
        const key = face !== undefined ? `face|${face}|${solid.material}${finishKey}` : `material|${solid.material}${finishKey}`;
        const g = ensureSolidSlot(key, { material: solid.material, ...(face !== undefined ? { face } : {}), ...(solidFinish ? { finish: solidFinish } : {}) }, size);
        for (const idx of shifted) g.indices.push(idx);
      }
    }
  }
  return { geometry: toGeometry(positions, normals, uvs, [...groups.values()]), slots, slotSizes };
}

/**
 * Texture repeat of a material's finish on a face of the given size (mm), for geometry with
 * `uv: 'face'`. A `face` fit shows the artwork once across the face; a tiled finish repeats every
 * `scaleMm` (or `fallbackScaleMm` when the finish names no pattern size).
 */
export function finishRepeat(
  material: Pick<PartMaterial, 'finish' | 'finishFit'>, face: { width: number; height: number }, fallbackScaleMm = 1000,
): { x: number; y: number } {
  if (material.finishFit === 'face') return { x: 1, y: 1 };
  const finish = material.finish;
  const scaleMm = finish && finish.kind !== 'paint' && finish.scaleMm !== undefined ? finish.scaleMm : fallbackScaleMm;
  return { x: face.width / scaleMm, y: face.height / scaleMm };
}

/** three.js matrix that moves part-local geometry to its placement in the stage (millimetres). */
export function placementMatrix(placement: PartPlacement): Matrix4 {
  return new Matrix4().makeRotationY(placementRotationY(placement)).setPosition(placement.x, placement.elevation ?? 0, placement.y);
}
