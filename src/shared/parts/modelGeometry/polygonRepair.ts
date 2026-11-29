import type { Vec2, Vec3 } from '../math.js';
import { cross, dot, length, normalize, sub } from '../math.js';

const EPS = 1e-7;
const KEY = 1e4; // 0.1 mm grid for node identity

type Pt = Vec2;

function keyOf(p: Pt): string {
  return `${Math.round(p.x * KEY)},${Math.round(p.y * KEY)}`;
}

function orient(a: Pt, b: Pt, c: Pt): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/** Proper segment intersection with both parameters in (0, 1). */
function segmentHit(a: Pt, b: Pt, c: Pt, d: Pt): { t: number; u: number; point: Pt } | undefined {
  const dx = b.x - a.x, dy = b.y - a.y;
  const ex = d.x - c.x, ey = d.y - c.y;
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < EPS) return undefined;
  const fx = c.x - a.x, fy = c.y - a.y;
  const t = (fx * ey - fy * ex) / den;
  const u = (fx * dy - fy * dx) / den;
  if (t <= EPS || t >= 1 - EPS || u <= EPS || u >= 1 - EPS) return undefined;
  return { t, u, point: { x: a.x + t * dx, y: a.y + t * dy } };
}

function windingAt(poly: readonly Pt[], p: Pt): number {
  let w = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    if (a.y <= p.y) {
      if (b.y > p.y && orient(a, b, p) > 0) w += 1;
    } else if (b.y <= p.y && orient(a, b, p) < 0) w -= 1;
  }
  return w;
}

function ringArea(ring: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function edgeKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * If `ring` self-intersects, return a simple outer boundary of the non-zero fill
 * (solid star, bow-tie → two lobes' outer hulls merged when connected, etc.).
 * Returns `undefined` when the ring is already simple (or cannot be repaired).
 */
export function repairSelfIntersectingRing(ring: readonly Pt[]): Pt[] | undefined {
  const n = ring.length;
  if (n < 4) return undefined;

  type Split = { t: number; point: Pt };
  const splits: Split[][] = Array.from({ length: n }, () => []);
  let hitCount = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const i1 = (i + 1) % n, j1 = (j + 1) % n;
      if (i === j1 || j === i1) continue; // share a vertex
      const hit = segmentHit(ring[i]!, ring[i1]!, ring[j]!, ring[j1]!);
      if (!hit) continue;
      hitCount += 1;
      splits[i]!.push({ t: hit.t, point: hit.point });
      splits[j]!.push({ t: hit.u, point: hit.point });
    }
  }
  if (!hitCount) return undefined;

  const nodes = new Map<string, Pt>();
  const ensure = (p: Pt) => {
    const k = keyOf(p);
    if (!nodes.has(k)) nodes.set(k, { x: p.x, y: p.y });
    return k;
  };
  for (const p of ring) ensure(p);

  /** Undirected adjacency with geometric endpoints. */
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (a === b) return;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };

  for (let i = 0; i < n; i++) {
    const a = ring[i]!, b = ring[(i + 1) % n]!;
    const parts = [...splits[i]!].sort((u, v) => u.t - v.t);
    let prev = ensure(a);
    for (const part of parts) {
      const mid = ensure(part.point);
      link(prev, mid);
      prev = mid;
    }
    link(prev, ensure(b));
  }

  // Trace every face with the left-hand rule (CCW cycles).
  type Half = string; // "from>to"
  const half = (a: string, b: string) => `${a}>${b}`;
  const used = new Set<Half>();
  const faces: Pt[][] = [];

  const angleOf = (from: string, to: string) => {
    const a = nodes.get(from)!, b = nodes.get(to)!;
    return Math.atan2(b.y - a.y, b.x - a.x);
  };

  /** Neighbours of each node sorted by outgoing absolute angle (CCW). */
  const spokes = new Map<string, string[]>();
  for (const [from, neighbours] of adj) {
    spokes.set(from, [...neighbours].sort((p, q) => angleOf(from, p) - angleOf(from, q)));
  }

  for (const [from, neighbours] of adj) {
    for (const to of neighbours) {
      const startH = half(from, to);
      if (used.has(startH)) continue;
      const cycle: string[] = [];
      let a = from, b = to;
      let guard = 0;
      while (guard++ < 10_000) {
        const h = half(a, b);
        if (used.has(h)) break;
        used.add(h);
        cycle.push(a);
        const around = spokes.get(b) ?? [];
        if (!around.length) break;
        const back = around.indexOf(a);
        if (back < 0) break;
        // Next spoke CCW from the reverse edge (left-hand rule).
        const best = around[(back + 1) % around.length]!;
        a = b;
        b = best;
        if (a === from && b === to && cycle.length >= 3) break;
      }
      if (cycle.length >= 3) {
        const pts = cycle.map(k => nodes.get(k)!);
        if (Math.abs(ringArea(pts)) > EPS) faces.push(pts);
      }
    }
  }

  // Bounded arrangement faces whose centroid lies in the non-zero fill.
  // The left-hand rule walks bounded faces clockwise (negative area) and the
  // unbounded complement counter-clockwise — drop the unbounded face.
  const filled = faces.filter(face => {
    if (ringArea(face) >= -EPS) return false;
    let cx = 0, cy = 0;
    for (const p of face) { cx += p.x; cy += p.y; }
    cx /= face.length; cy /= face.length;
    return windingAt(ring, { x: cx, y: cy }) !== 0;
  });
  if (!filled.length) return undefined;

  // Boundary of the union: edges that appear in exactly one filled face.
  const edgeUse = new Map<string, { a: string; b: string; count: number }>();
  for (const face of filled) {
    for (let i = 0; i < face.length; i++) {
      const pa = face[i]!, pb = face[(i + 1) % face.length]!;
      const ka = keyOf(pa), kb = keyOf(pb);
      const ek = edgeKey(ka, kb);
      const cur = edgeUse.get(ek);
      if (cur) cur.count += 1;
      else edgeUse.set(ek, { a: ka, b: kb, count: 1 });
    }
  }
  const boundaryAdj = new Map<string, string[]>();
  for (const { a, b, count } of edgeUse.values()) {
    if (count !== 1) continue;
    if (!boundaryAdj.has(a)) boundaryAdj.set(a, []);
    if (!boundaryAdj.has(b)) boundaryAdj.set(b, []);
    boundaryAdj.get(a)!.push(b);
    boundaryAdj.get(b)!.push(a);
  }
  if (!boundaryAdj.size) return undefined;

  // Walk the longest boundary cycle (outer).
  let start = [...boundaryAdj.keys()][0]!;
  let minX = Infinity, minY = Infinity;
  for (const k of boundaryAdj.keys()) {
    const p = nodes.get(k)!;
    if (p.x < minX - EPS || (Math.abs(p.x - minX) <= EPS && p.y < minY)) {
      minX = p.x; minY = p.y; start = k;
    }
  }
  const outer: string[] = [];
  let prev = '';
  let cur = start;
  let guard = 0;
  while (guard++ < 10_000) {
    outer.push(cur);
    const opts = boundaryAdj.get(cur) ?? [];
    const next = opts.find(k => k !== prev) ?? opts[0];
    if (!next) break;
    prev = cur;
    cur = next;
    if (cur === start && outer.length >= 3) break;
  }
  if (outer.length < 3) return undefined;
  const result = outer.map(k => nodes.get(k)!);
  // Orient CCW.
  if (ringArea(result) < 0) result.reverse();
  return result;
}

/** Project 3D points to 2D along `normal`, repair, lift back onto the plane through `origin`. */
export function repairSelfIntersectingPolygon3(
  points: readonly Vec3[],
  normal: Vec3,
): Vec3[] | undefined {
  if (points.length < 4) return undefined;
  const n = normalize(normal);
  if (length(n) < EPS) return undefined;
  // Orthonormal basis in the plane.
  const tmp = Math.abs(n.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const u = normalize(cross(tmp, n));
  const v = cross(n, u);
  const origin = points[0]!;
  const flat = points.map(p => {
    const d = sub(p, origin);
    return { x: dot(d, u), y: dot(d, v) };
  });
  const repaired = repairSelfIntersectingRing(flat);
  if (!repaired) return undefined;
  return repaired.map(p => ({
    x: origin.x + u.x * p.x + v.x * p.y,
    y: origin.y + u.y * p.x + v.y * p.y,
    z: origin.z + u.z * p.x + v.z * p.y,
  }));
}
