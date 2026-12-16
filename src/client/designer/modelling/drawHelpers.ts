import { AXIS_VECTORS, type AxisName } from '../../../shared/parts/inference.js';
import { add, cross, dot, length, normalize, scale, sub, type Vec3 } from '../../../shared/parts/math.js';
import { PART_LIMITS } from '../../../shared/parts/definition.js';

/** In-plane u axis for an axis-aligned drawing normal (same basis as Rechteck / Kreis). */
export function planeAxes(normal: Vec3): Vec3 {
  const n = normalize(normal);
  if (Math.abs(n.x) > 0.9) return { x: 0, y: 0, z: 1 };
  return { x: 1, y: 0, z: 0 };
}

/**
 * Arrow-key plane lock while drawing: Right = red/X, Left = blue/Z, Up = green/Y.
 * Locked axis becomes the plane normal, so Right/Left erect a rectangle into the air.
 */
export function axisFromArrowKey(key: string): AxisName | undefined {
  if (key === 'ArrowRight') return 'x';
  if (key === 'ArrowLeft') return 'z';
  if (key === 'ArrowUp') return 'y';
  return undefined;
}

/** Unit normal for a locked drawing plane (Y-up stage). */
export function drawingPlaneNormal(axis: AxisName): Vec3 {
  return AXIS_VECTORS[axis];
}

const PLANE_LOCK_LABEL: Readonly<Record<AxisName, string>> = {
  x: 'senkrecht (rote Achse)',
  y: 'waagrecht (grüne Achse)',
  z: 'senkrecht (blaue Achse)',
};

export function drawingPlaneLockLabel(axis: AxisName): string {
  return PLANE_LOCK_LABEL[axis];
}

/**
 * Regular n-gon vertices in the plane through `centre` with `normal`.
 * The first vertex lies along the plane's `u` axis; sides are clamped to 3…`PART_LIMITS.polygonPoints`.
 */
export function regularPolygonPoints(centre: Vec3, radius: number, sides: number, normal: Vec3): Vec3[] {
  const n = normalize(normal);
  const u = planeAxes(n);
  const v = cross(n, u);
  const count = Math.max(3, Math.min(PART_LIMITS.polygonPoints, Math.round(sides)));
  const points: Vec3[] = [];
  for (let i = 0; i < count; i++) {
    const angle = 2 * Math.PI * i / count;
    points.push(add(centre, add(scale(u, radius * Math.cos(angle)), scale(v, radius * Math.sin(angle)))));
  }
  return points;
}

/** Overlay ring for a circle draft (display only — the tool stores `shape: 'circle'`). */
export function circlePreviewPoints(centre: Vec3, radius: number, normal: Vec3, segments = 48): Vec3[] {
  return [...regularPolygonPoints(centre, radius, segments, normal), add(centre, scale(planeAxes(normalize(normal)), radius))];
}

/**
 * Lock a rectangle to a square when Shift is held or both extents match within `tolerance` mm.
 * Extents keep their signs; the larger absolute side wins.
 */
export function squareLockedExtents(
  du: number,
  dv: number,
  options: { shift: boolean; tolerance: number },
): { along: number; across: number; square: boolean } {
  const equal = Math.abs(Math.abs(du) - Math.abs(dv)) <= options.tolerance;
  const square = options.shift || equal;
  if (!square) return { along: du, across: dv, square: false };
  const side = Math.max(Math.abs(du), Math.abs(dv));
  return {
    along: (Math.sign(du) || 1) * side,
    across: (Math.sign(dv) || 1) * side,
    square: true,
  };
}

/** Whether a typed Maße value is a valid Vieleck side count. */
export function isPolygonSideCount(value: number): boolean {
  return Number.isInteger(value) && value >= 3 && value <= PART_LIMITS.polygonPoints;
}

export type ArcSegmentSample = {
  /** Points along the arc after `start`, ending with `end`. */
  points: Vec3[];
  /** Signed sagitta (Stichhöhe) in mm along `normalize(cross(normal, dir))`. */
  bulge: number;
  /** Circle radius in mm (`Infinity` when flat). */
  radius: number;
  /** True when `|bulge|` matches `chord / 2` (exact semicircle). */
  semicircle: boolean;
  /** Crown midpoint of the arc. */
  apex: Vec3;
};

/**
 * Signed bulge of a 2-point arc from `cursor` in the drawing plane.
 * Snaps to an exact semicircle (`|bulge| = chord / 2`) within `tolerance` mm.
 */
export function arcBulgeFromCursor(
  start: Vec3,
  end: Vec3,
  cursor: Vec3,
  normal: Vec3,
  tolerance = 0,
): { bulge: number; semicircle: boolean } {
  const chord = sub(end, start);
  const chordLen = length(chord);
  if (chordLen < 1e-6) return { bulge: 0, semicircle: false };
  const dir = scale(chord, 1 / chordLen);
  const perp = normalize(cross(normalize(normal), dir));
  const mid = add(start, scale(chord, 0.5));
  const raw = dot(sub(cursor, mid), perp);
  const half = chordLen / 2;
  if (Math.abs(Math.abs(raw) - half) <= tolerance && Math.abs(raw) > 1e-3) {
    return { bulge: Math.sign(raw) * half, semicircle: true };
  }
  return { bulge: raw, semicircle: false };
}

/**
 * Circular arc chords from `start` to `end` in the plane of `normal`, controlled by signed `bulge` (Stichhöhe).
 * Returns points after `start` up to and including `end`. Works for minor, semicircular, and major arcs.
 */
export function arcSegmentPoints(
  start: Vec3,
  end: Vec3,
  bulge: number,
  normal: Vec3,
  options?: { segments?: number; semicircle?: boolean },
): ArcSegmentSample {
  const chord = sub(end, start);
  const chordLen = length(chord);
  const mid = add(start, scale(chord, 0.5));
  if (chordLen < 1e-6 || Math.abs(bulge) < 0.5) {
    return { points: [end], bulge: 0, radius: Infinity, semicircle: false, apex: mid };
  }
  const half = chordLen / 2;
  const dir = scale(chord, 1 / chordLen);
  const perp = normalize(cross(normalize(normal), dir));
  const sign = Math.sign(bulge);
  const ah = Math.abs(bulge);
  const radius = (half * half + ah * ah) / (2 * ah);
  const v = scale(perp, sign);
  const apex = add(mid, scale(v, ah));
  const centre = add(mid, scale(v, ah - radius));
  const theta = 2 * Math.atan2(ah, half);
  const defaultSegments = Math.max(8, Math.min(24, Math.round((2 * theta) / (Math.PI / 16))));
  const segments = options?.segments !== undefined
    ? Math.max(2, Math.min(PART_LIMITS.polygonPoints - 2, Math.round(options.segments)))
    : defaultSegments;
  const points: Vec3[] = [];
  for (let i = 1; i <= segments; i++) {
    if (i === segments) {
      points.push(end);
    } else {
      const angle = (Math.PI / 2 + theta) - (2 * theta) * (i / segments);
      points.push(add(centre, add(scale(dir, radius * Math.cos(angle)), scale(v, radius * Math.sin(angle)))));
    }
  }
  const semicircle = options?.semicircle ?? Math.abs(ah - half) <= 1e-3;
  return { points, bulge, radius, semicircle, apex };
}
