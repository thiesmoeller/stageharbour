import { cross, dot, length, sub, type Vec3 } from '../math.js';
import {
  bodyFaces,
  type GeometryBody,
  type GeometryDocument,
  type GeometryFace,
  type GeometryVertex,
} from './document.js';

const EPS = 1e-6;
const MAX_COORD_MM = 100_000;
const MIN_DIMENSION_MM = 1;

export function vertexInBounds(position: Vec3): boolean {
  return Math.abs(position.x) <= MAX_COORD_MM
    && Math.abs(position.y) <= MAX_COORD_MM
    && Math.abs(position.z) <= MAX_COORD_MM;
}

export function documentValid(doc: GeometryDocument): { ok: true } | { ok: false; message: string } {
  for (const vertex of doc.vertices) {
    if (!vertexInBounds(vertex.position)) {
      return { ok: false, message: 'Die Verschiebung liegt außerhalb des zulässigen Bereichs.' };
    }
  }
  for (const body of doc.bodies) {
    const check = bodyValid(doc, body);
    if (!check.ok) return check;
  }
  return { ok: true };
}

function bodyValid(doc: GeometryDocument, body: GeometryBody): { ok: true } | { ok: false; message: string } {
  if (!body.solid) return { ok: true };
  const faces = bodyFaces(doc, body);
  if (faces.length < 4) {
    return { ok: false, message: 'Der Körper ist unvollständig.' };
  }
  for (const face of faces) {
    const planar = facePlanar(doc, face);
    if (!planar.ok) return planar;
  }
  const verts = body.vertexIds
    .map(id => doc.vertices.find(v => v.id === id))
    .filter((v): v is GeometryVertex => v !== undefined);
  if (verts.length < 4) return { ok: false, message: 'Der Körper hat zu wenige Punkte.' };
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const v of verts) {
    const p = v.position;
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  if (maxX - minX < MIN_DIMENSION_MM || maxY - minY < MIN_DIMENSION_MM || maxZ - minZ < MIN_DIMENSION_MM) {
    return { ok: false, message: 'Die Abmessung unterschreitet 1 mm.' };
  }
  return { ok: true };
}

function facePlanar(doc: GeometryDocument, face: GeometryFace): { ok: true } | { ok: false; message: string } {
  const points = loopPositions(doc, face.outer);
  if (points.length < 3) return { ok: false, message: 'Eine Fläche hat zu wenige Punkte.' };
  const n = face.normal;
  const o = face.origin;
  for (const p of points) {
    if (Math.abs(dot(sub(p, o), n)) > 1e-3) {
      return { ok: false, message: 'Eine Fläche wäre nicht mehr eben.' };
    }
  }
  return { ok: true };
}

export function loopPositions(doc: GeometryDocument, loop: GeometryFace['outer']): Vec3[] {
  const points: Vec3[] = [];
  for (let i = 0; i < loop.edgeIds.length; i++) {
    const edge = doc.edges.find(e => e.id === loop.edgeIds[i]!);
    if (!edge) continue;
    const startId = loop.reversed[i] ? edge.vertexIds[1] : edge.vertexIds[0];
    const vertex = doc.vertices.find(v => v.id === startId);
    if (vertex) points.push(vertex.position);
  }
  return points;
}

/** Newell normal from a polygon; returns zero vector if degenerate. */
export function polygonNormal(points: readonly Vec3[]): Vec3 {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    x += (a.y - b.y) * (a.z + b.z);
    y += (a.z - b.z) * (a.x + b.x);
    z += (a.x - b.x) * (a.y + b.y);
  }
  const n = { x, y, z };
  const size = length(n);
  return size > EPS ? { x: x / size, y: y / size, z: z / size } : { x: 0, y: 0, z: 0 };
}

export function pointsPlanar(points: readonly Vec3[], tolerance = 1e-3): boolean {
  if (points.length < 3) return false;
  const n = polygonNormal(points);
  if (length(n) < EPS) return false;
  const o = points[0]!;
  return points.every(p => Math.abs(dot(sub(p, o), n)) <= tolerance);
}

export function triangleArea(a: Vec3, b: Vec3, c: Vec3): number {
  return length(cross(sub(b, a), sub(c, a))) * 0.5;
}
