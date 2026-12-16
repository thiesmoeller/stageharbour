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

export type MannequinFigureKind = 'male' | 'female' | 'child';
export type MannequinPose = 'standing' | 'sitting' | 'walking';

export type MannequinSpec = {
  kind: MannequinFigureKind;
  pose: MannequinPose;
  /** Standing reference height in millimetres (e.g. 1800, 1680, 1200). */
  heightMm: number;
};

const MATERIAL_BODY = 'figur-koerper';
const MATERIAL_JOINT = 'figur-gelenk';
const ACCENT_MATERIAL: Record<MannequinFigureKind, string> = {
  male: 'figur-akzent-m',
  female: 'figur-akzent-w',
  child: 'figur-akzent-k',
};

const DEG = Math.PI / 180;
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

/** Rotate vector around X axis (positive angle pitches +Y toward +Z, -Y toward -Z). */
function rotX(v: Vec3, deg: number): Vec3 {
  const a = deg * DEG;
  const c = Math.cos(a), s = Math.sin(a);
  return { x: v.x, y: v.y * c - v.z * s, z: v.y * s + v.z * c };
}

/** Rotate vector around Y axis (positive angle turns +X toward -Z). */
function rotY(v: Vec3, deg: number): Vec3 {
  const a = deg * DEG;
  const c = Math.cos(a), s = Math.sin(a);
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c };
}

/** Rotate vector around Z axis (positive angle turns +X toward +Y). */
function rotZ(v: Vec3, deg: number): Vec3 {
  const a = deg * DEG;
  const c = Math.cos(a), s = Math.sin(a);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c, z: v.z };
}

/**
 * Orthonormal frame `(u, v, axis)` where `u × v = axis`.
 * `hintForward` steers `v` so cross-sections stay consistently oriented along limbs.
 */
function frameForAxis(axis: Vec3, hintForward: Vec3 = { x: 0, y: 0, z: -1 }): { u: Vec3; v: Vec3; axis: Vec3 } {
  const a = normalize(axis);
  let ref = hintForward;
  if (Math.abs(dot(a, normalize(ref))) > 0.95) ref = { x: 1, y: 0, z: 0 };
  // u = ref × a -> u × a = -ref_perp, so v = a × u gives u × v = a.
  const u = normalize(cross(ref, a));
  const v = normalize(cross(a, u));
  return { u, v, axis: a };
}

type RingProfile = {
  center: Vec3;
  u: Vec3;
  v: Vec3;
  /** Half-width along `u`. */
  rx: number;
  /** Half-depth along `v` (+v is forward when `v = (0,0,-1)`). */
  rz: number;
  /** Optional asymmetry shift along +v (positive = forward, negative = back). */
  shiftV?: number;
  /** Optional per-vertex radial multiplier around the ring. */
  shape?: (angleRad: number) => { rxMul?: number; rzMul?: number };
};

function sampleRing(ring: RingProfile, sides: number): Vec3[] {
  const pts: Vec3[] = [];
  const shift = ring.shiftV ?? 0;
  for (let i = 0; i < sides; i++) {
    const theta = (2 * Math.PI * i) / sides;
    const mod = ring.shape?.(theta);
    const du = Math.cos(theta) * ring.rx * (mod?.rxMul ?? 1);
    const dv = Math.sin(theta) * ring.rz * (mod?.rzMul ?? 1) + shift;
    pts.push({
      x: ring.center.x + ring.u.x * du + ring.v.x * dv,
      y: ring.center.y + ring.u.y * du + ring.v.y * dv,
      z: ring.center.z + ring.u.z * du + ring.v.z * dv,
    });
  }
  return pts;
}

/**
 * Append one closed, watertight, planar-faced polyhedron to `doc` from ordered cross-section rings.
 * Non-planar quads are automatically split into two planar triangles so `documentValid` always passes.
 */
function addLoftedBody(
  doc: GeometryDocument,
  rings: readonly Vec3[][],
  material: string,
  options: { bottomApex?: Vec3; topApex?: Vec3 } = {},
): void {
  if (rings.length < 1) return;
  const sides = rings[0]!.length;
  if (sides < 3) return;

  const vertIds: GeometryId[][] = rings.map(ring =>
    ring.map(pos => {
      const id = allocId(doc);
      doc.vertices.push({ id, position: cleanVec(pos) });
      return id;
    }),
  );

  const posById = new Map<GeometryId, Vec3>();
  for (let r = 0; r < vertIds.length; r++) {
    for (let i = 0; i < sides; i++) {
      const id = vertIds[r]![i]!;
      posById.set(id, doc.vertices[doc.vertices.length - (vertIds.length - r) * sides + i]!.position);
    }
  }
  // Ensure exact lookup for apex vertices too.
  const addVert = (pos: Vec3): GeometryId => {
    const id = allocId(doc);
    const cleaned = cleanVec(pos);
    doc.vertices.push({ id, position: cleaned });
    posById.set(id, cleaned);
    return id;
  };

  const bottomApexId = options.bottomApex ? addVert(options.bottomApex) : undefined;
  const topApexId = options.topApex ? addVert(options.topApex) : undefined;

  const edgeMap = new Map<string, GeometryEdge>();
  const bodyEdgeIds = new Set<GeometryId>();
  const bodyVertIds = new Set<GeometryId>();
  for (const row of vertIds) for (const id of row) bodyVertIds.add(id);
  if (bottomApexId) bodyVertIds.add(bottomApexId);
  if (topApexId) bodyVertIds.add(topApexId);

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

  // Compute body centroid for outward-normal verification.
  let cx = 0, cy = 0, cz = 0;
  for (const id of bodyVertIds) {
    const p = posById.get(id)!;
    cx += p.x; cy += p.y; cz += p.z;
  }
  const centroid: Vec3 = { x: cx / bodyVertIds.size, y: cy / bodyVertIds.size, z: cz / bodyVertIds.size };

  const faceIds: GeometryId[] = [];
  const pushFace = (vids: GeometryId[], outwardHint?: Vec3) => {
    const pts = vids.map(id => posById.get(id)!);
    let n = polygonNormal(pts);
    if (length(n) < EPS) return;
    let ordered = vids;
    if (outwardHint) {
      if (dot(n, outwardHint) < 0) {
        ordered = [...vids].reverse();
        n = scale(n, -1);
      }
    } else {
      const fc = scale(pts.reduce((acc, p) => add(acc, p), { x: 0, y: 0, z: 0 }), 1 / pts.length);
      if (dot(n, sub(fc, centroid)) < 0) {
        ordered = [...vids].reverse();
        n = scale(n, -1);
      }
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

  // Side bands between consecutive rings.
  for (let r = 0; r + 1 < vertIds.length; r++) {
    const bot = vertIds[r]!;
    const top = vertIds[r + 1]!;
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const b0 = bot[i]!, b1 = bot[j]!, t1 = top[j]!, t0 = top[i]!;
      const quadPts = [posById.get(b0)!, posById.get(b1)!, posById.get(t1)!, posById.get(t0)!];
      if (pointsPlanar(quadPts, 1e-4)) {
        pushFace([b0, b1, t1, t0]);
      } else {
        pushFace([b0, b1, t1]);
        pushFace([b0, t1, t0]);
      }
    }
  }

  // Bottom cap or apex fan.
  const first = vertIds[0]!;
  if (bottomApexId) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      pushFace([first[j]!, first[i]!, bottomApexId]);
    }
  } else {
    const botPts = first.map(id => posById.get(id)!);
    if (pointsPlanar(botPts, 1e-4)) {
      pushFace([...first].reverse());
    } else {
      for (let i = 1; i + 1 < sides; i++) pushFace([first[0]!, first[i + 1]!, first[i]!]);
    }
  }

  // Top cap or apex fan.
  const last = vertIds[vertIds.length - 1]!;
  if (topApexId) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      pushFace([last[i]!, last[j]!, topApexId]);
    }
  } else {
    const topPts = last.map(id => posById.get(id)!);
    if (pointsPlanar(topPts, 1e-4)) {
      pushFace([...last]);
    } else {
      for (let i = 1; i + 1 < sides; i++) pushFace([last[0]!, last[i]!, last[i + 1]!]);
    }
  }

  doc.bodies.push({
    id: allocId(doc),
    faceIds,
    edgeIds: [...bodyEdgeIds],
    vertexIds: [...bodyVertIds],
    solid: true,
    material,
  });
}

/** Tapered 6-sided limb segment from `a` to `b`, with optional mid-bulge ring (e.g. calf or bicep). */
function addLimbSegment(
  doc: GeometryDocument,
  a: Vec3,
  b: Vec3,
  rxA: number,
  rzA: number,
  rxB: number,
  rzB: number,
  material: string,
  options: {
    sides?: number;
    hintForward?: Vec3;
    mid?: { t: number; rx: number; rz: number; shiftV?: number };
  } = {},
): void {
  const dir = sub(b, a);
  if (length(dir) < 2) return;
  const { u, v } = frameForAxis(dir, options.hintForward);
  const sides = options.sides ?? 6;
  const rings: Vec3[][] = [sampleRing({ center: a, u, v, rx: rxA, rz: rzA }, sides)];
  if (options.mid) {
    const m = add(a, scale(dir, options.mid.t));
    rings.push(sampleRing({ center: m, u, v, rx: options.mid.rx, rz: options.mid.rz, shiftV: options.mid.shiftV }, sides));
  }
  rings.push(sampleRing({ center: b, u, v, rx: rxB, rz: rzB }, sides));
  addLoftedBody(doc, rings, material);
}

/** Faceted 6-sided rounded joint ball at a joint center (shoulders, etc.). */
function addJointCap(doc: GeometryDocument, center: Vec3, radius: number, material: string): void {
  const u: Vec3 = { x: 1, y: 0, z: 0 };
  const v: Vec3 = { x: 0, y: 0, z: -1 };
  const lower = sampleRing({ center: { x: center.x, y: center.y - radius * 0.42, z: center.z }, u, v, rx: radius * 0.86, rz: radius * 0.86 }, 6);
  const mid = sampleRing({ center, u, v, rx: radius, rz: radius }, 6);
  const upper = sampleRing({ center: { x: center.x, y: center.y + radius * 0.42, z: center.z }, u, v, rx: radius * 0.84, rz: radius * 0.84 }, 6);
  addLoftedBody(doc, [lower, mid, upper], material, {
    bottomApex: { x: center.x, y: center.y - radius * 0.78, z: center.z },
    topApex: { x: center.x, y: center.y + radius * 0.78, z: center.z },
  });
}

/** Sculpted low-poly shoe/foot wedge resting flat on its sole plane, pointing along `forward`. */
function addFoot(
  doc: GeometryDocument,
  ankle: Vec3,
  forward: Vec3,
  footLength: number,
  footWidth: number,
  footHeight: number,
  material: string,
): void {
  const fwd = normalize(forward);
  const up: Vec3 = { x: 0, y: 1, z: 0 };
  const right = normalize(cross(fwd, up));
  const realUp = normalize(cross(right, fwd));

  const pt = (r: number, u: number, f: number): Vec3 => ({
    x: ankle.x + right.x * r + realUp.x * u + fwd.x * f,
    y: ankle.y + right.y * r + realUp.y * u + fwd.y * f,
    z: ankle.z + right.z * r + realUp.z * u + fwd.z * f,
  });

  const heelBack = -footLength * 0.28;
  const ballFwd = footLength * 0.45;
  const toeFwd = footLength * 0.72;
  const hwHeel = footWidth * 0.40;
  const hwBall = footWidth * 0.52;
  const hwToe = footWidth * 0.30;

  // 6-vertex sole outline (bottom) and sculpted instep/toe top ring.
  const soleY = -footHeight;
  const botRing: Vec3[] = [
    pt(hwHeel, soleY, heelBack),
    pt(hwBall, soleY, ballFwd),
    pt(hwToe, soleY, toeFwd),
    pt(-hwToe, soleY, toeFwd),
    pt(-hwBall, soleY, ballFwd),
    pt(-hwHeel, soleY, heelBack),
  ];
  const topRing: Vec3[] = [
    pt(hwHeel * 0.85, 0, heelBack * 0.9),
    pt(hwBall * 0.82, -footHeight * 0.48, ballFwd * 0.85),
    pt(hwToe * 0.80, -footHeight * 0.65, toeFwd * 0.94),
    pt(-hwToe * 0.80, -footHeight * 0.65, toeFwd * 0.94),
    pt(-hwBall * 0.82, -footHeight * 0.48, ballFwd * 0.85),
    pt(-hwHeel * 0.85, 0, heelBack * 0.9),
  ];
  addLoftedBody(doc, [botRing, topRing], material);
}

/** Sculpted low-poly head (faceted ovoid with subtle chin/jaw and forward nose plane facing `-Z`). */
function addHead(
  doc: GeometryDocument,
  neckTop: Vec3,
  headH: number,
  headW: number,
  headD: number,
  pitchDeg: number,
  material: string,
): void {
  const axis = rotX({ x: 0, y: 1, z: 0 }, pitchDeg);
  const fwd = rotX({ x: 0, y: 0, z: -1 }, pitchDeg);
  const right: Vec3 = { x: 1, y: 0, z: 0 };

  const at = (fracY: number): Vec3 => add(neckTop, scale(axis, headH * fracY));
  // Subtle forward nose/brow facet at sin(theta) > 0 (since +v = fwd = -Z).
  const faceShape = (noseBoost: number) => (theta: number) => ({
    rzMul: Math.sin(theta) > 0.35 ? 1 + noseBoost * Math.sin(theta) : 1,
  });

  const rings: Vec3[][] = [
    sampleRing({ center: at(0.08), u: right, v: fwd, rx: headW * 0.34, rz: headD * 0.38, shiftV: headD * 0.06 }, 6),
    sampleRing({ center: at(0.32), u: right, v: fwd, rx: headW * 0.48, rz: headD * 0.48, shiftV: headD * 0.05, shape: faceShape(0.14) }, 6),
    sampleRing({ center: at(0.66), u: right, v: fwd, rx: headW * 0.50, rz: headD * 0.52, shiftV: -headD * 0.02, shape: faceShape(0.08) }, 6),
    sampleRing({ center: at(0.90), u: right, v: fwd, rx: headW * 0.36, rz: headD * 0.38, shiftV: -headD * 0.03 }, 6),
  ];
  addLoftedBody(doc, rings, material, {
    bottomApex: at(0.0),
    topApex: at(1.0),
  });
}

type Proportions = {
  headH: number;
  headW: number;
  headD: number;
  neckH: number;
  neckR: number;
  torsoH: number;
  pelvisH: number;
  shoulderX: number;
  chestRx: number;
  chestRz: number;
  chestShiftV: number;
  waistRx: number;
  waistRz: number;
  hipRx: number;
  hipRz: number;
  hipJointX: number;
  upperArmL: number;
  forearmL: number;
  handL: number;
  armR: number;
  thighL: number;
  shinL: number;
  thighR: number;
  calfR: number;
  ankleR: number;
  footL: number;
  footW: number;
  footH: number;
};

function proportionsFor(kind: MannequinFigureKind, H: number): Proportions {
  if (kind === 'female') {
    return {
      headH: H * 0.132, headW: H * 0.086, headD: H * 0.104,
      neckH: H * 0.038, neckR: H * 0.027,
      torsoH: H * 0.228, pelvisH: H * 0.098,
      shoulderX: H * 0.102,
      chestRx: H * 0.089, chestRz: H * 0.064, chestShiftV: H * 0.012,
      waistRx: H * 0.067, waistRz: H * 0.048,
      hipRx: H * 0.099, hipRz: H * 0.064,
      hipJointX: H * 0.055,
      upperArmL: H * 0.172, forearmL: H * 0.146, handL: H * 0.068, armR: H * 0.025,
      thighL: H * 0.252, shinL: H * 0.250,
      thighR: H * 0.044, calfR: H * 0.032, ankleR: H * 0.020,
      footL: H * 0.145, footW: H * 0.051, footH: H * 0.043,
    };
  }
  if (kind === 'child') {
    // Larger head-to-body ratio for younger child (1200 mm), transitioning smoothly for youth (1450 mm).
    const youthT = Math.max(0, Math.min(1, (H - 1200) / 300));
    const headFrac = 0.168 - youthT * 0.020;
    const legShare = 0.502 + youthT * 0.016;
    const thighL = H * (legShare * 0.505);
    const shinL = H * (legShare * 0.495);
    const footH = H * 0.044;
    const pelvisH = H * 0.094;
    const neckH = H * 0.034;
    const torsoH = H - (footH + thighL + shinL + pelvisH * 0.58 + neckH + H * headFrac);
    return {
      headH: H * headFrac, headW: H * (headFrac * 0.72), headD: H * (headFrac * 0.84),
      neckH, neckR: H * 0.031,
      torsoH, pelvisH,
      shoulderX: H * 0.108,
      chestRx: H * 0.092, chestRz: H * 0.064, chestShiftV: H * 0.002,
      waistRx: H * 0.083, waistRz: H * 0.059,
      hipRx: H * 0.088, hipRz: H * 0.061,
      hipJointX: H * 0.047,
      upperArmL: H * 0.162, forearmL: H * 0.138, handL: H * 0.065, armR: H * 0.027,
      thighL, shinL,
      thighR: H * 0.043, calfR: H * 0.033, ankleR: H * 0.022,
      footL: H * 0.152, footW: H * 0.056, footH,
    };
  }
  // Male (architectural adult standard; vertical landmarks sum to 1.000 * H).
  return {
    headH: H * 0.132, headW: H * 0.090, headD: H * 0.108,
    neckH: H * 0.038, neckR: H * 0.032,
    torsoH: H * 0.232, pelvisH: H * 0.096,
    shoulderX: H * 0.122,
    chestRx: H * 0.104, chestRz: H * 0.068, chestShiftV: H * 0.004,
    waistRx: H * 0.085, waistRz: H * 0.058,
    hipRx: H * 0.093, hipRz: H * 0.062,
    hipJointX: H * 0.051,
    upperArmL: H * 0.176, forearmL: H * 0.150, handL: H * 0.070, armR: H * 0.030,
    thighL: H * 0.250, shinL: H * 0.248,
    thighR: H * 0.046, calfR: H * 0.035, ankleR: H * 0.023,
    footL: H * 0.150, footW: H * 0.055, footH: H * 0.044,
  };
}

function addArm(
  doc: GeometryDocument,
  shoulder: Vec3,
  side: -1 | 1,
  p: Proportions,
  upperPitchDeg: number,
  upperSplayDeg: number,
  elbowBendDeg: number,
): void {
  addJointCap(doc, shoulder, p.armR * 1.15, MATERIAL_JOINT);

  // Upper arm direction: start pointing down (0,-1,0), pitch forward (-Z) by upperPitchDeg, splay outward by side*upperSplayDeg.
  // Positive rotX turns (0,-1,0) toward -Z! Check: y' = -cos(a), z' = -sin(a). Yes!
  const upperDir = normalize(rotZ(rotX({ x: 0, y: -1, z: 0 }, upperPitchDeg), side * upperSplayDeg));
  const elbow = add(shoulder, scale(upperDir, p.upperArmL));
  addLimbSegment(doc, shoulder, elbow, p.armR * 1.05, p.armR * 1.0, p.armR * 0.85, p.armR * 0.82, MATERIAL_BODY);

  // Forearm bends further forward toward -Z.
  const foreDir = normalize(rotZ(rotX({ x: 0, y: -1, z: 0 }, upperPitchDeg + elbowBendDeg), side * (upperSplayDeg * 0.35)));
  const wrist = add(elbow, scale(foreDir, p.forearmL));
  const handTip = add(wrist, scale(foreDir, p.handL));
  const { u, v } = frameForAxis(foreDir, { x: 0, y: 0, z: -1 });
  const rings: Vec3[][] = [
    sampleRing({ center: elbow, u, v, rx: p.armR * 0.86, rz: p.armR * 0.82 }, 6),
    sampleRing({ center: wrist, u, v, rx: p.armR * 0.64, rz: p.armR * 0.56 }, 6),
    // Sculpted flattened hand paddle (wider front-to-back, thinner side-to-side).
    sampleRing({ center: add(wrist, scale(foreDir, p.handL * 0.55)), u, v, rx: p.armR * 0.48, rz: p.armR * 0.92 }, 6),
  ];
  addLoftedBody(doc, rings, MATERIAL_BODY, { topApex: handTip });
}

function addLeg(
  doc: GeometryDocument,
  hip: Vec3,
  p: Proportions,
  hipPitchDeg: number,
  kneeBendDeg: number,
  splayDeg: number,
  footYawDeg: number,
  footPitchDeg = 0,
): void {
  // Positive hipPitchDeg swings leg forward (-Z); kneeBendDeg bends shin backward (+Z) relative to thigh.
  const thighDir = normalize(rotZ(rotX({ x: 0, y: -1, z: 0 }, hipPitchDeg), splayDeg));
  const knee = add(hip, scale(thighDir, p.thighL));
  addLimbSegment(doc, hip, knee, p.thighR * 1.12, p.thighR * 1.08, p.thighR * 0.80, p.thighR * 0.80, MATERIAL_BODY);

  const shinDir = normalize(rotZ(rotX({ x: 0, y: -1, z: 0 }, hipPitchDeg - kneeBendDeg), splayDeg * 0.4));
  const ankle = add(knee, scale(shinDir, p.shinL));
  addLimbSegment(doc, knee, ankle, p.calfR * 0.95, p.calfR * 0.95, p.ankleR, p.ankleR, MATERIAL_BODY, {
    mid: { t: 0.32, rx: p.calfR * 1.08, rz: p.calfR * 1.15, shiftV: -p.calfR * 0.14 },
  });

  const footFwd = normalize(rotX(rotY({ x: 0, y: 0, z: -1 }, footYawDeg), footPitchDeg));
  addFoot(doc, ankle, footFwd, p.footL, p.footW, p.footH, MATERIAL_JOINT);
}

/**
 * Build a sculpted, articulated low-poly architectural mannequin `GeometryDocument`.
 * Grounded at `y = 0`, centred in X/Z, facing `-Z` (audience direction).
 */
export function buildMannequinGeometry(spec: MannequinSpec): GeometryDocument {
  const doc = emptyGeometryDocument();
  const p = proportionsFor(spec.kind, spec.heightMm);
  const accent = ACCENT_MATERIAL[spec.kind];

  // Pose parameters.
  let pelvisCenter: Vec3;
  let torsoPitchDeg = 0; // positive = lean back (+Z), negative = lean forward (-Z)
  let headPitchDeg = 0;

  if (spec.pose === 'sitting') {
    // Standard architectural seat height (~440–450 mm for adults, ~300–360 mm for child/youth).
    const seatY = spec.kind === 'child'
      ? Math.round(spec.heightMm * 0.255)
      : Math.round(Math.max(420, Math.min(460, spec.heightMm * 0.25)));
    pelvisCenter = { x: 0, y: seatY + p.thighR * 0.95, z: 0 };
    torsoPitchDeg = 5;
    headPitchDeg = -3;
  } else if (spec.pose === 'walking') {
    // Pelvis drops slightly in mid-stride so planted forward leg reaches floor cleanly.
    const strideY = p.footH + (p.thighL + p.shinL) * Math.cos(21 * DEG);
    pelvisCenter = { x: 0, y: strideY, z: 0 };
    torsoPitchDeg = -4;
    headPitchDeg = 3;
  } else {
    // Standing: pelvis height directly above straight legs.
    pelvisCenter = { x: 0, y: p.footH + p.thighL + p.shinL, z: 0 };
    torsoPitchDeg = 0;
    headPitchDeg = 0;
  }

  // Spine frame for torso & pelvis.
  const torsoUp = rotX({ x: 0, y: 1, z: 0 }, torsoPitchDeg);
  const torsoFwd = rotX({ x: 0, y: 0, z: -1 }, torsoPitchDeg);
  const right: Vec3 = { x: 1, y: 0, z: 0 };

  const pelvisBottom = add(pelvisCenter, scale(torsoUp, -p.pelvisH * 0.42));
  const waistCenter = add(pelvisCenter, scale(torsoUp, p.pelvisH * 0.58));
  const chestCenter = add(waistCenter, scale(torsoUp, p.torsoH * 0.62));
  const shoulderCenter = add(waistCenter, scale(torsoUp, p.torsoH * 0.92));
  const neckBase = add(waistCenter, scale(torsoUp, p.torsoH));
  const neckTop = add(neckBase, scale(torsoUp, p.neckH));

  // Pelvis / hip block (sculpted 6-sided loft in joint/belt tone).
  const pelvisRings: Vec3[][] = [
    sampleRing({ center: pelvisBottom, u: right, v: torsoFwd, rx: p.hipRx * 0.72, rz: p.hipRz * 0.72 }, 6),
    sampleRing({ center: pelvisCenter, u: right, v: torsoFwd, rx: p.hipRx, rz: p.hipRz }, 6),
    sampleRing({ center: waistCenter, u: right, v: torsoFwd, rx: p.waistRx * 1.03, rz: p.waistRz * 1.03 }, 6),
  ];
  addLoftedBody(doc, pelvisRings, MATERIAL_JOINT);

  // Upper torso / chest (sculpted 6-sided multi-ring loft in figure accent material).
  const bustShape = spec.kind === 'female'
    ? (theta: number) => ({ rzMul: Math.sin(theta) > 0.25 ? 1 + 0.18 * Math.sin(theta) : 1 })
    : undefined;
  const torsoRings: Vec3[][] = [
    sampleRing({ center: waistCenter, u: right, v: torsoFwd, rx: p.waistRx, rz: p.waistRz }, 6),
    sampleRing({
      center: add(waistCenter, scale(torsoUp, p.torsoH * 0.34)),
      u: right, v: torsoFwd,
      rx: p.waistRx * 0.45 + p.chestRx * 0.55,
      rz: p.waistRz * 0.45 + p.chestRz * 0.55,
      shiftV: p.chestShiftV * 0.5,
    }, 6),
    sampleRing({
      center: chestCenter,
      u: right, v: torsoFwd,
      rx: p.chestRx, rz: p.chestRz,
      shiftV: p.chestShiftV,
      ...(bustShape ? { shape: bustShape } : {}),
    }, 6),
    sampleRing({
      center: shoulderCenter,
      u: right, v: torsoFwd,
      rx: p.shoulderX * 0.96, rz: p.chestRz * 0.78,
    }, 6),
    sampleRing({
      center: neckBase,
      u: right, v: torsoFwd,
      rx: p.neckR * 1.35, rz: p.neckR * 1.25,
    }, 6),
  ];
  addLoftedBody(doc, torsoRings, accent);

  // Neck + Sculpted Head.
  addLimbSegment(doc, neckBase, neckTop, p.neckR * 1.1, p.neckR * 1.05, p.neckR * 0.95, p.neckR * 0.95, MATERIAL_JOINT);
  addHead(doc, neckTop, p.headH, p.headW, p.headD, torsoPitchDeg + headPitchDeg, MATERIAL_BODY);

  // Shoulders & Arms.
  const armShoulderOffset = p.shoulderX * 0.96;
  const shoulderDrop = scale(torsoUp, -p.armR * 0.25);
  const leftShoulder = add(add(shoulderCenter, shoulderDrop), scale(right, -armShoulderOffset));
  const rightShoulder = add(add(shoulderCenter, shoulderDrop), scale(right, armShoulderOffset));

  // Hip sockets.
  const leftHip = add(pelvisCenter, scale(right, -p.hipJointX));
  const rightHip = add(pelvisCenter, scale(right, p.hipJointX));

  if (spec.pose === 'standing') {
    addArm(doc, leftShoulder, -1, p, 4, 3.5, 12);
    addArm(doc, rightShoulder, 1, p, 4, 3.5, 12);
    addLeg(doc, leftHip, p, 0, 0, -2, 6);
    addLeg(doc, rightHip, p, 0, 0, 2, -6);
  } else if (spec.pose === 'sitting') {
    // Upper arms down & slightly forward, elbows bent so forearms rest naturally above thighs.
    addArm(doc, leftShoulder, -1, p, 14, 4, 68);
    addArm(doc, rightShoulder, 1, p, 14, 4, 68);
    // Thighs horizontal forward (+88°), shins vertical down (kneeBend 88°), feet flat on floor.
    addLeg(doc, leftHip, p, 88, 88, -1.5, 4);
    addLeg(doc, rightHip, p, 88, 88, 1.5, -4);
  } else {
    // Walking mid-stride: left leg forward + right arm forward, right leg back + left arm back.
    addArm(doc, leftShoulder, -1, p, -20, 4, 14);
    addArm(doc, rightShoulder, 1, p, 24, 4, 28);
    addLeg(doc, leftHip, p, 25, 8, -1.5, 2, 0);
    addLeg(doc, rightHip, p, -21, 16, 1.5, -2, -18);
  }

  // Grounding & horizontal centring: lowest vertex sits at exact y = 0.
  let minY = Infinity;
  for (const v of doc.vertices) {
    if (v.position.y < minY) minY = v.position.y;
  }
  if (Number.isFinite(minY) && Math.abs(minY) > 1e-4) {
    const dy = -minY;
    for (const v of doc.vertices) v.position.y = r2(v.position.y + dy);
    for (const f of doc.faces) f.origin.y = r2(f.origin.y + dy);
  }

  return doc;
}
