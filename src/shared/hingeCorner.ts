import { rotate, type Quat, type Vec2 } from './parts/math.js';

/**
 * Where a Kulissenscharnier meets a wall edge.
 * The connector itself stays on the stile centreline. The mate point is the back corner
 * of that stile — the Innenwinkel — so a 300 mm wall and a 33 mm flat can meet there
 * even though their centrelines are far apart.
 */

type DepthSource = {
  derived: Readonly<Record<string, number>>;
  values: Readonly<Record<string, number>>;
  bounds: { min: { z: number }; max: { z: number } };
};

export function planBack(rotation: Quat): Vec2 {
  const back = rotate(rotation, { x: 0, y: 0, z: 1 });
  const len = Math.hypot(back.x, back.z);
  return len > 1e-6 ? { x: back.x / len, y: back.z / len } : { x: 0, y: 1 };
}

export function halfDepthOf(source: DepthSource): number {
  const depth = source.derived.D ?? source.values.D;
  if (typeof depth === 'number' && depth > 0) return depth / 2;
  const span = source.bounds.max.z - source.bounds.min.z;
  return span > 0 ? span / 2 : 16.5;
}

/** Back corner of a hinge edge, in plan (`x` = world X, `y` = world Z). */
export function hingeEdgeMatePoint(connector: { x: number; z: number }, back: Vec2, halfDepth: number): Vec2 {
  return { x: connector.x + back.x * halfDepth, y: connector.z + back.y * halfDepth };
}

function norm2(x: number, y: number, fallback: Vec2): Vec2 {
  const len = Math.hypot(x, y);
  return len > 1e-6 ? { x: x / len, y: y / len } : fallback;
}

function dot2(a: Vec2, b: Vec2) {
  return a.x * b.x + a.y * b.y;
}

/**
 * Knuckle of a wall-to-wall hinge.
 * A corner uses the crease where the two back faces meet, a few millimetres proud of the wood.
 * Inline flats share one back plane, so the pin sits just proud of the deeper back.
 * A shallow fold of very different thicknesses has no crease near the stiles and uses that same fallback.
 */
export function hingeKnuckleXZ(
  connA: Vec2, connB: Vec2, backA: Vec2, backB: Vec2, halfA: number, halfB: number, clearance: number,
): Vec2 {
  const inline = () => {
    const back = norm2(backA.x + backB.x, backA.y + backB.y, backA);
    const seam = { x: (connA.x + connB.x) / 2, y: (connA.y + connB.y) / 2 };
    const offset = Math.max(halfA, halfB) + clearance;
    return { x: seam.x + back.x * offset, y: seam.y + back.y * offset };
  };
  const dot = dot2(backA, backB);
  if (dot > 0.985 || dot < -0.985) return inline();
  const det = backA.x * backB.y - backA.y * backB.x;
  if (Math.abs(det) < 1e-4) return inline();
  // (X − conn) · back = half + clearance  for each wall.
  const rhsA = dot2(connA, backA) + halfA + clearance;
  const rhsB = dot2(connB, backB) + halfB + clearance;
  const point = {
    x: (rhsA * backB.y - backA.y * rhsB) / det,
    y: (backA.x * rhsB - rhsA * backB.x) / det,
  };
  // Allow up to the full depth of the deeper wall (e.g. a 33 mm flat aligned flush with the
  // front face of a 300 mm Rundbogenwand, where the back-face crease is ~305 mm from the thin end).
  const limit = 2 * Math.max(halfA, halfB) + Math.min(halfA, halfB) + clearance + 60;
  const nearA = Math.hypot(point.x - connA.x, point.y - connA.y);
  const nearB = Math.hypot(point.x - connB.x, point.y - connB.y);
  if (nearA > limit && nearB > limit) return inline();
  const sideA = dot2({ x: point.x - connA.x, y: point.y - connA.y }, backA);
  const sideB = dot2({ x: point.x - connB.x, y: point.y - connB.y }, backB);
  if (sideA < halfA * 0.5 || sideB < halfB * 0.5) return inline();
  return point;
}
