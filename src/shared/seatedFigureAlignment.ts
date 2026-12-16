import type { GeometryDocument } from './parts/modelGeometry/document.js';
import type { Vec3 } from './parts/math.js';

export type ChairGeometryMetrics = {
  /** Individual chair width in mm. */
  w: number;
  /** Individual chair depth in mm. */
  d: number;
  /** Individual chair total height in mm. */
  h: number;
  /** Seat plywood top height in mm. */
  seatH: number;
  /** Moulded plywood shell thickness in mm. */
  shellT: number;
  /** Seat and backrest upholstery pad thickness in mm. */
  padT: number;
  /** Backrest height above seatH in mm. */
  backH: number;
  /** Backrest recline angle in radians (positive = reclined toward -Z). */
  backTiltRad: number;
  /** Top surface Y of the upholstered seat cushion in mm. */
  seatTopY: number;
  /** Z of the backrest pad front surface at height y (mm). */
  backrestFrontZAtY: (y: number) => number;
};

/** Compute shared chair geometry metrics matching StagePlaceholders chair meshes. */
export function chairGeometryMetrics(w: number, d: number, h: number): ChairGeometryMetrics {
  const seatH = h * 0.54;
  const shellT = Math.max(10, h * 0.015);
  const padT = Math.max(14, h * 0.022);
  const backH = h - seatH;
  const backTiltRad = 0.15;
  const seatTopY = seatH + padT;
  const padMidY = seatH + backH * 0.52;
  const padMidZ = -d * 0.37 + shellT * 0.9;
  const frontOffsetZ = (padT / 2) / Math.cos(backTiltRad);
  const slope = Math.tan(backTiltRad);
  return {
    w,
    d,
    h,
    seatH,
    shellT,
    padT,
    backH,
    backTiltRad,
    seatTopY,
    backrestFrontZAtY: (y: number) => padMidZ + frontOffsetZ - (y - padMidY) * slope,
  };
}

export type SeatedFigureProfile = {
  /** Lowest Y of the seated pelvis/thigh underside in mannequin local mm. */
  seatMinY: number;
  /** Back-facing upper-body vertices (mannequin local mm) used for backrest clearance checks. */
  backVertices: readonly Vec3[];
};

/** Extract seat contact height and backrest-band vertices from a seated mannequin document. */
export function extractSeatedFigureProfile(doc: GeometryDocument): SeatedFigureProfile {
  let seatMinY = Infinity;
  const backVertices: Vec3[] = [];
  for (const v of doc.vertices) {
    const p = v.position;
    if (p.z > -150 && p.y > 300 && p.y < seatMinY) {
      seatMinY = p.y;
    }
    if (p.y > 300 && p.z > -20) {
      backVertices.push(p);
    }
  }
  return {
    seatMinY: Number.isFinite(seatMinY) ? seatMinY : 440,
    backVertices,
  };
}

export type SeatedFigurePlacement = {
  dx: number;
  dy: number;
  dz: number;
  scale: number;
  yaw: number;
};

/**
 * Compute chair-local placement for a seated mannequin so its thighs rest on the seat cushion,
 * its feet stay on or above the floor, and its pelvis/back stay strictly in front of the reclined backrest.
 */
export function computeSeatedFigurePlacement(
  chair: ChairGeometryMetrics,
  profile: SeatedFigureProfile,
  jitter: { x: number; z: number; yaw: number; scale: number },
): SeatedFigurePlacement {
  const clearanceMm = 8;
  const scale = (chair.h / 900) * (0.97 + jitter.scale * 0.06);
  const dy = Math.max(0, chair.seatTopY - profile.seatMinY * scale);
  const yaw = Math.PI + (jitter.yaw - 0.5) * 0.14;
  const sinYaw = Math.sin(yaw);
  const cosYaw = Math.cos(yaw);

  let minDz = -Infinity;
  for (const p of profile.backVertices) {
    const cy = dy + p.y * scale;
    if (cy < chair.seatH || cy > chair.h + 40) continue;
    const cz0 = (-p.x * sinYaw + p.z * cosYaw) * scale;
    const requiredDz = chair.backrestFrontZAtY(cy) + clearanceMm - cz0;
    if (requiredDz > minDz) minDz = requiredDz;
  }

  const baseDz = Number.isFinite(minDz) ? minDz : -15;
  const dz = baseDz + jitter.z * 10;
  const maxDx = Math.max(0, Math.min(14, chair.w * 0.04));
  const dx = (jitter.x - 0.5) * 2 * maxDx;

  return { dx, dy, dz, scale, yaw };
}
