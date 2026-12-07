/**
 * Hallenschale helpers (ADR 0016): migrate coded walls into editable geometry,
 * and author curved wall runs as tessellated footprints (edges are still lines).
 */
import type { VenueGeometry, Wall } from './layout.js';
import type { Vec3 } from './parts/math.js';
import {
  cloneDocument,
  emptyGeometryDocument,
  type GeometryDocument,
  type WorkPlane,
} from './parts/modelGeometry/document.js';
import { drawClosedOutline, extrudeFace } from './parts/modelGeometry/edit.js';
import { resolveWall } from './wall-types.js';

const FLOOR_PLANE: WorkPlane = {
  origin: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 1, z: 0 },
  u: { x: 1, y: 0, z: 0 },
};

function clean(value: number) {
  return value === 0 ? 0 : value;
}

function arcPoints(
  cx: number, cz: number, radius: number, startRad: number, endRad: number, segments: number,
): { x: number; z: number }[] {
  const points: { x: number; z: number }[] = [];
  const steps = Math.max(1, segments);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = startRad + (endRad - startRad) * t;
    points.push({ x: cx + Math.cos(a) * radius, z: cz + Math.sin(a) * radius });
  }
  return points;
}

export type CurvedWallInput = {
  /** Plan centre of the arc (venue x / y → world x / z). */
  center: { x: number; y: number };
  /** Centreline radius in mm. */
  radius: number;
  startDeg: number;
  endDeg: number;
  thickness: number;
  height: number;
  /** Floor elevation (bottom of wall). */
  elevation?: number;
  /** Tessellation segments along the arc (≥4). */
  segments?: number;
  /**
   * Optional door bite through the wall thickness, as degrees along the same arc
   * (must lie strictly inside startDeg…endDeg).
   */
  opening?: { startDeg: number; endDeg: number };
};

/** Closed annular-sector footprint (outer arc then reverse inner). */
function annularSectorRing(
  cx: number, cz: number, outerR: number, innerR: number,
  startRad: number, endRad: number, segments: number,
): { x: number; z: number }[] {
  const outer = arcPoints(cx, cz, outerR, startRad, endRad, segments);
  const inner = arcPoints(cx, cz, innerR, endRad, startRad, segments);
  return [...outer, ...inner.slice(1)];
}

function extrudeRing(
  source: GeometryDocument,
  ring: { x: number; z: number }[],
  elevation: number,
  height: number,
): { ok: true; document: GeometryDocument; bodyId: string } | { ok: false; message: string } {
  if (ring.length < 4 || ring.length > 512) {
    return { ok: false, message: 'Bogenwand-Umriss ungültig.' };
  }
  const points: Vec3[] = ring.map(p => ({ x: clean(p.x), y: clean(elevation), z: clean(p.z) }));
  const drawn = drawClosedOutline(source, { plane: { ...FLOOR_PLANE, origin: { x: 0, y: elevation, z: 0 } }, points });
  if (!drawn.ok || !drawn.faceId) return { ok: false, message: drawn.ok === false ? drawn.message : 'Umriss fehlgeschlagen.' };
  const face = drawn.document.faces.find(item => item.id === drawn.faceId);
  if ((face?.outer.edgeIds.length ?? 0) > 512) {
    return { ok: false, message: 'Bogenwand-Umriss ist ungültig (Selbstschnitt).' };
  }
  const extruded = extrudeFace(drawn.document, drawn.faceId, height);
  if (!extruded.ok || !extruded.bodyId) {
    return { ok: false, message: extruded.ok === false ? extruded.message : 'Extrusion fehlgeschlagen.' };
  }
  return { ok: true, document: extruded.document, bodyId: extruded.bodyId };
}

/**
 * Add a curved wall as closed annular-sector footprint(s) extruded to `height`.
 * An opening splits the run into two bodies with a gap (avoids self-intersecting bites).
 * Curves are polylines until the geometry schema supports true arcs.
 */
export function addCurvedWall(
  source: GeometryDocument,
  input: CurvedWallInput,
): { ok: true; document: GeometryDocument; bodyId: string } | { ok: false; message: string } {
  const radius = input.radius;
  const half = input.thickness / 2;
  if (!(radius > half + 1)) return { ok: false, message: 'Radius muss größer als die halbe Wandstärke sein.' };
  if (!(input.height >= 1) || !(input.thickness >= 1)) return { ok: false, message: 'Höhe und Stärke müssen mindestens 1 mm sein.' };
  const start = input.startDeg * Math.PI / 180;
  const end = input.endDeg * Math.PI / 180;
  if (Math.abs(end - start) < 1e-6) return { ok: false, message: 'Bogen braucht einen Winkel.' };
  const segments = Math.max(4, input.segments ?? Math.ceil(Math.abs(input.endDeg - input.startDeg) / 5));
  const outerR = radius + half;
  const innerR = radius - half;
  const cx = input.center.x;
  const cz = input.center.y;
  const y0 = input.elevation ?? 0;
  const span = Math.abs(end - start);
  const segs = (angleSpan: number) => Math.max(2, Math.ceil(segments * Math.abs(angleSpan) / span));

  if (!input.opening) {
    return extrudeRing(
      source,
      annularSectorRing(cx, cz, outerR, innerR, start, end, segments),
      y0,
      input.height,
    );
  }

  const o0 = input.opening.startDeg * Math.PI / 180;
  const o1 = input.opening.endDeg * Math.PI / 180;
  const lo = Math.min(start, end), hi = Math.max(start, end);
  const doorLo = Math.min(o0, o1), doorHi = Math.max(o0, o1);
  if (doorLo <= lo + 1e-6 || doorHi >= hi - 1e-6) {
    return { ok: false, message: 'Die Öffnung muss vollständig im Bogen liegen.' };
  }
  const forward = end >= start;
  const a0 = start;
  const a1 = forward ? doorLo : doorHi;
  const a2 = forward ? doorHi : doorLo;
  const a3 = end;

  // Two simple sectors with a gap = door opening (no self-intersecting notch).
  const left = extrudeRing(
    source,
    annularSectorRing(cx, cz, outerR, innerR, a0, a1, segs(a1 - a0)),
    y0,
    input.height,
  );
  if (!left.ok) return left;
  const right = extrudeRing(
    left.document,
    annularSectorRing(cx, cz, outerR, innerR, a2, a3, segs(a3 - a2)),
    y0,
    input.height,
  );
  if (!right.ok) return right;
  return { ok: true, document: right.document, bodyId: right.bodyId };
}

/** Plan rectangle footprint of a coded wall at its bottom elevation. */
function wallFootprint(wall: Wall & { openings?: unknown }, elevation: number): Vec3[] {
  const plan = wall.rotation * Math.PI / 180;
  const cos = Math.cos(plan), sin = Math.sin(plan);
  const hw = wall.width / 2, ht = wall.thickness / 2;
  const corners: [number, number][] = [[-hw, -ht], [hw, -ht], [hw, ht], [-hw, ht]];
  return corners.map(([lx, lz]) => ({
    x: clean(wall.x + lx * cos - lz * sin),
    y: clean(elevation),
    z: clean(wall.y + lx * sin + lz * cos),
  }));
}

/**
 * Bake one rectangular wall into the shell as an extruded box body.
 * Openings are not yet carried as regions (kernel limit / later cutover).
 */
export function appendWallBox(
  source: GeometryDocument,
  wall: Wall,
  elevation = 0,
): { ok: true; document: GeometryDocument } | { ok: false; message: string } {
  const points = wallFootprint(wall, elevation + (wall.bottomClearance ?? 0));
  const drawn = drawClosedOutline(source, { plane: { ...FLOOR_PLANE, origin: { x: 0, y: points[0]!.y, z: 0 } }, points });
  if (!drawn.ok || !drawn.faceId) return { ok: false, message: drawn.ok === false ? drawn.message : 'Wand-Umriss fehlgeschlagen.' };
  const extruded = extrudeFace(drawn.document, drawn.faceId, wall.height);
  if (!extruded.ok) return { ok: false, message: extruded.message };
  return { ok: true, document: extruded.document };
}

/**
 * Hard-cut migration: every resolved venue wall becomes a shell body; `walls` is cleared.
 * Wall types remain on the venue for fixture/door metadata until fittings cutover.
 * Openings are not baked into the B-rep in this slice (boxes only).
 */
export function migrateWallsToShell(venue: VenueGeometry): VenueGeometry {
  if (!(venue.walls?.length)) {
    return venue.shell ? venue : { ...venue, shell: venue.shell ?? emptyGeometryDocument() };
  }
  let doc = venue.shell ? cloneDocument(venue.shell) : emptyGeometryDocument();
  for (const wall of venue.walls) {
    const resolved = resolveWall(wall, venue.wallTypes ?? []);
    const next = appendWallBox(doc, resolved);
    if (next.ok) doc = next.document;
  }
  return { ...venue, shell: doc, walls: [] };
}

/** Ensure a shell exists; migrate coded walls when still present (ADR 0016 hard cut). */
export function ensureVenueShell(venue: VenueGeometry): VenueGeometry {
  if (venue.walls?.length) return migrateWallsToShell(venue);
  if (venue.shell) return venue;
  return { ...venue, shell: emptyGeometryDocument() };
}
