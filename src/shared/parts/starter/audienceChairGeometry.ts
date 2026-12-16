import { add, cross, dot, length, scale, sub, type Vec3 } from '../math.js';
import {
  allocId,
  emptyGeometryDocument,
  type GeometryDocument,
  type GeometryEdge,
  type GeometryFace,
  type GeometryId,
} from '../modelGeometry/document.js';
import { pointsPlanar, polygonNormal } from '../modelGeometry/validate.js';
import { buildMannequinGeometry, type MannequinFigureKind } from './mannequinGeometry.js';

export type AudienceChairOccupant = 'none' | 'male' | 'female';

const MATERIAL_WOOD = 'buche-formholz';
const MATERIAL_PAD = 'polster-dunkelblau';
const MATERIAL_CHROME = 'chrom-gestell';
const MATERIAL_GLIDE = 'gummifuss-50';

const EPS = 1e-6;
const r2 = (n: number) => {
  const v = Math.round(n * 100) / 100;
  return v === 0 ? 0 : v;
};
const r6 = (n: number) => {
  const v = Math.round(n * 1e6) / 1e6;
  return v === 0 ? 0 : v;
};
const cleanVec = (v: Vec3): Vec3 => ({ x: r2(v.x), y: r2(v.y), z: r2(v.z) });
const cleanNormal = (v: Vec3): Vec3 => ({ x: r6(v.x), y: r6(v.y), z: r6(v.z) });

function normalize(v: Vec3): Vec3 {
  const len = length(v);
  return len > EPS ? { x: v.x / len, y: v.y / len, z: v.z / len } : { x: 0, y: 1, z: 0 };
}

function frameForAxis(axis: Vec3, hint: Vec3 = { x: 0, y: 0, z: -1 }): { u: Vec3; v: Vec3 } {
  const a = normalize(axis);
  let ref = hint;
  if (Math.abs(dot(a, normalize(ref))) > 0.95) ref = { x: 1, y: 0, z: 0 };
  const u = normalize(cross(ref, a));
  const v = normalize(cross(a, u));
  return { u, v };
}

/**
 * Append one closed watertight polyhedron from ordered cross-section rings.
 * Non-planar quads are automatically split into two planar triangles.
 */
function addLoftedBody(doc: GeometryDocument, rings: readonly Vec3[][], material: string): void {
  if (rings.length < 2) return;
  const sides = rings[0]!.length;
  if (sides < 3) return;

  const posById = new Map<GeometryId, Vec3>();
  const vertIds: GeometryId[][] = rings.map(ring =>
    ring.map(pos => {
      const id = allocId(doc);
      const cleaned = cleanVec(pos);
      doc.vertices.push({ id, position: cleaned });
      posById.set(id, cleaned);
      return id;
    }),
  );

  const edgeMap = new Map<string, GeometryEdge>();
  const bodyEdgeIds = new Set<GeometryId>();
  const bodyVertIds = new Set<GeometryId>();
  for (const row of vertIds) for (const id of row) bodyVertIds.add(id);

  const getEdge = (a: GeometryId, b: GeometryId): GeometryEdge => {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    let edge = edgeMap.get(key);
    if (!edge) {
      edge = { id: allocId(doc), vertexIds: [a, b], curve: 'line' };
      edgeMap.set(key, edge);
      doc.edges.push(edge);
    }
    bodyEdgeIds.add(edge.id);
    return edge;
  };

  let cx = 0, cy = 0, cz = 0;
  for (const id of bodyVertIds) {
    const p = posById.get(id)!;
    cx += p.x; cy += p.y; cz += p.z;
  }
  const centroid: Vec3 = { x: cx / bodyVertIds.size, y: cy / bodyVertIds.size, z: cz / bodyVertIds.size };

  const faceIds: GeometryId[] = [];
  const pushFace = (vids: GeometryId[]) => {
    const pts = vids.map(id => posById.get(id)!);
    let n = polygonNormal(pts);
    if (length(n) < EPS) return;
    let ordered = vids;
    const fc = scale(pts.reduce((acc, p) => add(acc, p), { x: 0, y: 0, z: 0 }), 1 / pts.length);
    if (dot(n, sub(fc, centroid)) < 0) {
      ordered = [...vids].reverse();
      n = scale(n, -1);
    }
    const edgeIds: GeometryId[] = [];
    const reversed: boolean[] = [];
    for (let i = 0; i < ordered.length; i++) {
      const a = ordered[i]!;
      const b = ordered[(i + 1) % ordered.length]!;
      const e = getEdge(a, b);
      edgeIds.push(e.id);
      reversed.push(e.vertexIds[0] !== a);
    }
    const origin = posById.get(ordered[0]!)!;
    const face: GeometryFace = {
      id: allocId(doc),
      outer: { edgeIds, reversed },
      holes: [],
      normal: cleanNormal(n),
      origin: { x: origin.x, y: origin.y, z: origin.z },
      role: 'face',
    };
    doc.faces.push(face);
    faceIds.push(face.id);
  };

  for (let r = 0; r + 1 < vertIds.length; r++) {
    const bot = vertIds[r]!;
    const top = vertIds[r + 1]!;
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const b0 = bot[i]!, b1 = bot[j]!, t1 = top[j]!, t0 = top[i]!;
      const quadPts = [posById.get(b0)!, posById.get(b1)!, posById.get(t1)!, posById.get(t0)!];
      if (pointsPlanar(quadPts, 1e-4)) pushFace([b0, b1, t1, t0]);
      else {
        pushFace([b0, b1, t1]);
        pushFace([b0, t1, t0]);
      }
    }
  }

  const first = vertIds[0]!;
  if (pointsPlanar(first.map(id => posById.get(id)!), 1e-4)) pushFace([...first].reverse());
  else for (let i = 1; i + 1 < sides; i++) pushFace([first[0]!, first[i + 1]!, first[i]!]);

  const last = vertIds[vertIds.length - 1]!;
  if (pointsPlanar(last.map(id => posById.get(id)!), 1e-4)) pushFace([...last]);
  else for (let i = 1; i + 1 < sides; i++) pushFace([last[0]!, last[i]!, last[i + 1]!]);

  doc.bodies.push({
    id: allocId(doc),
    faceIds,
    edgeIds: [...bodyEdgeIds],
    vertexIds: [...bodyVertIds],
    solid: true,
    material,
  });
}

/** 6-sided slender tubular segment from `a` to `b`. */
function addTubeSegment(doc: GeometryDocument, a: Vec3, b: Vec3, radius: number, material: string): void {
  const dir = sub(b, a);
  if (length(dir) < 1) return;
  const { u, v } = frameForAxis(dir);
  const ringAt = (center: Vec3): Vec3[] => {
    const pts: Vec3[] = [];
    for (let i = 0; i < 6; i++) {
      const th = (2 * Math.PI * i) / 6;
      pts.push({
        x: center.x + (u.x * Math.cos(th) + v.x * Math.sin(th)) * radius,
        y: center.y + (u.y * Math.cos(th) + v.y * Math.sin(th)) * radius,
        z: center.z + (u.z * Math.cos(th) + v.z * Math.sin(th)) * radius,
      });
    }
    return pts;
  };
  addLoftedBody(doc, [ringAt(a), ringAt(b)], material);
}

/**
 * Extrude a closed 2D profile `(z, y)` along X from `-halfWidth` to `+halfWidth`.
 * Used for the bent-plywood L-shell (built as individual convex quad segments so every
 * side cap is planar and convex without concave ear-clip artefacts).
 */
function addShellStrip(
  doc: GeometryDocument,
  spine: readonly { z: number; y: number }[],
  thickness: number,
  halfWidth: number,
  material: string,
): void {
  // Compute outward (down/back) offset normals at each spine vertex.
  const normals: { z: number; y: number }[] = spine.map((_, idx) => {
    const prev = spine[Math.max(0, idx - 1)]!;
    const next = spine[Math.min(spine.length - 1, idx + 1)]!;
    const dz = next.z - prev.z;
    const dy = next.y - prev.y;
    const len = Math.hypot(dz, dy) || 1;
    // Spine goes front(-Z) -> rear(+Z) -> up(+Y). Right-hand normal pointing down/back is (+dy, -dz).
    return { z: dy / len, y: -dz / len };
  });

  // Build each segment as a clean 4-sided prism across X so the whole shell stays crisp & valid.
  for (let i = 0; i + 1 < spine.length; i++) {
    const a = spine[i]!, b = spine[i + 1]!;
    const na = normals[i]!, nb = normals[i + 1]!;
    const aOut = { z: a.z + na.z * thickness, y: a.y + na.y * thickness };
    const bOut = { z: b.z + nb.z * thickness, y: b.y + nb.y * thickness };
    const leftRing: Vec3[] = [
      { x: -halfWidth, y: a.y, z: a.z },
      { x: -halfWidth, y: b.y, z: b.z },
      { x: -halfWidth, y: bOut.y, z: bOut.z },
      { x: -halfWidth, y: aOut.y, z: aOut.z },
    ];
    const rightRing: Vec3[] = leftRing.map(p => ({ x: halfWidth, y: p.y, z: p.z }));
    addLoftedBody(doc, [leftRing, rightRing], material);
  }
}

/** Gently bevelled rectangular cushion pad lying in a local plane `(center, right, forward, up)`. */
function addCushionPad(
  doc: GeometryDocument,
  center: Vec3,
  width: number,
  depth: number,
  thickness: number,
  tiltXDeg: number,
  material: string,
): void {
  const rad = (tiltXDeg * Math.PI) / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  // Local (x, y, z) rotated around X: y' = y*c - z*s, z' = y*s + z*c.
  const pt = (lx: number, ly: number, lz: number): Vec3 => ({
    x: center.x + lx,
    y: center.y + ly * c - lz * s,
    z: center.z + ly * s + lz * c,
  });
  const hw = width / 2, hd = depth / 2;
  const bevel = 6;
  const bot: Vec3[] = [
    pt(-hw, 0, -hd),
    pt(hw, 0, -hd),
    pt(hw, 0, hd),
    pt(-hw, 0, hd),
  ];
  const mid: Vec3[] = [
    pt(-hw, thickness * 0.65, -hd),
    pt(hw, thickness * 0.65, -hd),
    pt(hw, thickness * 0.65, hd),
    pt(-hw, thickness * 0.65, hd),
  ];
  const top: Vec3[] = [
    pt(-(hw - bevel), thickness, -(hd - bevel)),
    pt(hw - bevel, thickness, -(hd - bevel)),
    pt(hw - bevel, thickness, hd - bevel),
    pt(-(hw - bevel), thickness, hd - bevel),
  ];
  addLoftedBody(doc, [bot, mid, top], material);
}

/** Append all vertices, edges, faces and bodies of `src` into `dst` with a translation offset. */
function mergeDocument(dst: GeometryDocument, src: GeometryDocument, offset: Vec3): void {
  const vMap = new Map<GeometryId, GeometryId>();
  for (const v of src.vertices) {
    const id = allocId(dst);
    vMap.set(v.id, id);
    dst.vertices.push({
      id,
      position: cleanVec({ x: v.position.x + offset.x, y: v.position.y + offset.y, z: v.position.z + offset.z }),
    });
  }
  const eMap = new Map<GeometryId, GeometryId>();
  for (const e of src.edges) {
    const id = allocId(dst);
    eMap.set(e.id, id);
    dst.edges.push({ id, vertexIds: [vMap.get(e.vertexIds[0])!, vMap.get(e.vertexIds[1])!], curve: e.curve });
  }
  const fMap = new Map<GeometryId, GeometryId>();
  for (const f of src.faces) {
    const id = allocId(dst);
    fMap.set(f.id, id);
    dst.faces.push({
      id,
      outer: { edgeIds: f.outer.edgeIds.map(eid => eMap.get(eid)!), reversed: [...f.outer.reversed] },
      holes: f.holes.map(h => ({ edgeIds: h.edgeIds.map(eid => eMap.get(eid)!), reversed: [...h.reversed] })),
      normal: { ...f.normal },
      origin: cleanVec({ x: f.origin.x + offset.x, y: f.origin.y + offset.y, z: f.origin.z + offset.z }),
      role: f.role,
      ...(f.parentFaceId ? { parentFaceId: fMap.get(f.parentFaceId) } : {}),
    });
  }
  for (const b of src.bodies) {
    dst.bodies.push({
      id: allocId(dst),
      faceIds: b.faceIds.map(fid => fMap.get(fid)!),
      edgeIds: b.edgeIds.map(eid => eMap.get(eid)!),
      vertexIds: b.vertexIds.map(vid => vMap.get(vid)!),
      solid: b.solid,
      ...(b.material ? { material: b.material } : {}),
    });
  }
}

/**
 * Classic German stacking bent-plywood audience chair (Reihenstuhl / Stapelstuhl):
 * blonde birch/beech moulded L-shell, deep navy-blue upholstered seat and backrest pads,
 * and slender splayed chrome tubular steel legs. Faces `-Z` (audience/stage direction),
 * grounded at `y = 0`, seat height ~450 mm, total height ~820 mm.
 */
export function buildAudienceChairGeometry(occupant: AudienceChairOccupant = 'none'): GeometryDocument {
  const doc = emptyGeometryDocument();

  const shellHalfW = 215; // 430 mm shell width
  const shellThickness = 11;

  // 1. Moulded blonde beech/birch plywood L-shell (front waterfall -> seat -> lumbar curve -> reclined back).
  const spine: { z: number; y: number }[] = [
    { z: -215, y: 416 }, // waterfall front lip
    { z: -192, y: 438 }, // front knee roll
    { z: -150, y: 444 }, // front seat
    { z: -6, y: 440 },   // mid seat
    { z: 138, y: 436 },  // rear seat (slight ergonomic rake)
    { z: 174, y: 454 },  // lower lumbar curve
    { z: 194, y: 494 },  // upper lumbar curve
    { z: 212, y: 604 },  // lower back
    { z: 230, y: 712 },  // mid back
    { z: 248, y: 820 },  // top of reclined backrest (~9.5° back tilt)
  ];
  addShellStrip(doc, spine, shellThickness, shellHalfW, MATERIAL_WOOD);

  // 2. Inset deep navy-blue seat cushion pad (2 mm proud above shell, crisp blonde wood border around rim).
  addCushionPad(
    doc,
    { x: 0, y: 443, z: -14 },
    396, // leaves 17 mm wood border on each side
    320,
    18,
    1.6, // matches seat rake
    MATERIAL_PAD,
  );

  // 3. Inset deep navy-blue backrest cushion pad on the front (-Z) side of the backrest.
  // Backrest front face runs from (z=194, y=494) to (z=248, y=820): mid at (z=221.8, y=662).
  // Place base 2 mm proud toward -Z (z=219.5) so it never co-planars with the plywood shell.
  addCushionPad(
    doc,
    { x: 0, y: 662, z: 219.5 },
    396,
    296,
    18,
    -80.6, // rotates local +Y to point forward (-Z) and slightly up
    MATERIAL_PAD,
  );

  // 4. Slender splayed chrome tubular steel stacking frame (4 legs + under-seat rails + crossbars).
  const tubeR = 9; // Ø 18 mm steel tube
  const glideH = 14;
  for (const sx of [-1, 1] as const) {
    const legTopX = sx * 194;
    const legBotX = sx * 224;
    const frontKnee: Vec3 = { x: legTopX, y: 416, z: -168 };
    const frontFootTop: Vec3 = { x: legBotX, y: glideH, z: -222 };
    const frontFootBot: Vec3 = { x: legBotX, y: 0, z: -224 };

    const rearKnee: Vec3 = { x: legTopX, y: 412, z: 150 };
    const rearFootTop: Vec3 = { x: legBotX, y: glideH, z: 234 };
    const rearFootBot: Vec3 = { x: legBotX, y: 0, z: 237 };

    // Front and rear splayed chrome legs + dark rubber floor glides.
    addTubeSegment(doc, frontKnee, frontFootTop, tubeR, MATERIAL_CHROME);
    addTubeSegment(doc, frontFootTop, frontFootBot, tubeR * 1.05, MATERIAL_GLIDE);
    addTubeSegment(doc, rearKnee, rearFootTop, tubeR, MATERIAL_CHROME);
    addTubeSegment(doc, rearFootTop, rearFootBot, tubeR * 1.05, MATERIAL_GLIDE);

    // Side rail connecting front and rear legs under the seat shell.
    addTubeSegment(doc, frontKnee, rearKnee, tubeR, MATERIAL_CHROME);
  }

  // Front and rear under-seat crossbars tying left & right chrome frames together.
  addTubeSegment(doc, { x: -194, y: 416, z: -140 }, { x: 194, y: 416, z: -140 }, tubeR * 0.9, MATERIAL_CHROME);
  addTubeSegment(doc, { x: -194, y: 412, z: 122 }, { x: 194, y: 412, z: 122 }, tubeR * 0.9, MATERIAL_CHROME);

  // Ground the chair's angled leg glides to exact y = 0.
  let minY = Infinity;
  for (const v of doc.vertices) if (v.position.y < minY) minY = v.position.y;
  if (Number.isFinite(minY) && Math.abs(minY) > 1e-4) {
    const dy = -minY;
    for (const v of doc.vertices) v.position.y = r2(v.position.y + dy);
    for (const f of doc.faces) f.origin.y = r2(f.origin.y + dy);
  }

  // 5. Optional seated audience mannequin (same sculpted low-poly figure system).
  if (occupant !== 'none') {
    const kind: MannequinFigureKind = occupant;
    const heightMm = occupant === 'male' ? 1800 : 1680;
    const figure = buildMannequinGeometry({ kind, pose: 'sitting', heightMm });
    // Position pelvis deeply on the seat pan so torso rests near the backrest pad and feet stand clear in front.
    mergeDocument(doc, figure, { x: 0, y: 0, z: 90 });
  }

  return doc;
}
