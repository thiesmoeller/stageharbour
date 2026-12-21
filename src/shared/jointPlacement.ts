import { halfDepthOf, hingeKnuckleXZ, planBack } from './hingeCorner.js';
import {
  DEFAULT_HINGES_PER_JOINT, DEFAULT_JOINT_HINGE_VARIANT, type Joint,
} from './layout.js';
import type { ResolvedLayoutObject } from './layoutObjects.js';
import { type Vec2, type Vec3 } from './parts/math.js';

export type HingeDimensions = {
  /** Hinge length A along the vertical pin axis (mm). */
  length: number;
  /** Total open width B across both leaves + 9 mm knuckle (mm). */
  width: number;
  /** Single leaf width = (B - 9) / 2 (mm). */
  leafWidth: number;
  /** Leaf plate thickness (mm, DIN 56923 = 3 mm). */
  leafThickness: number;
  /** Rolled knuckle outer diameter (mm, DIN 56923 = 9 mm). */
  knuckleDiameter: number;
  /** Removable loose ring pin diameter (mm, DIN 56923 = 6 mm). */
  pinDiameter: number;
};

export type PlacedHinge = {
  /** World-space centre (mm) of the hinge knuckle along the pin axis. */
  position: Vec3;
  /** Unit direction in the XZ plane (`x` = world X, `y` = world Z) from knuckle onto part A. */
  leafADir: Vec2;
  /** Unit direction in the XZ plane (`x` = world X, `y` = world Z) from knuckle onto part B. */
  leafBDir: Vec2;
  /** Physical dimensions for the joint's hinge variant. */
  dimensions: HingeDimensions;
};

export type ResolvedJointPlacement = {
  joint: Joint;
  key: string;
  kind: 'hinge-edge' | 'brace-mount' | 'generic';
  variant: string;
  count: number;
  /** Plan-space point (mm: x = world X, y = world Z) for 2D plan indicators. */
  planPoint: Vec2;
  /** Individual hinges distributed along the joint axis (length === count). */
  hinges: PlacedHinge[];
};

const VARIANT_SIZES: Readonly<Record<string, { length: number; width: number }>> = {
  '70x55-2': { length: 70, width: 55 },
  '70x55-10': { length: 70, width: 55 },
  '60x90-2': { length: 60, width: 90 },
  '60x90-10': { length: 60, width: 90 },
};

/** Physical DIN 56923 hinge dimensions in millimetres for a variant key. */
export function hingeDimensions(variant?: string): HingeDimensions {
  const size = (variant && VARIANT_SIZES[variant]) || VARIANT_SIZES[DEFAULT_JOINT_HINGE_VARIANT]!;
  const knuckleDiameter = 9;
  return {
    length: size.length,
    width: size.width,
    leafWidth: (size.width - knuckleDiameter) / 2,
    leafThickness: 3,
    knuckleDiameter,
    pinDiameter: 6,
  };
}

/**
 * Vertical elevations (mm) for `count` hinges distributed along a vertical span `[baseY, baseY + spanH]`.
 * Keeps hinges clear of corner gussets (e.g. 300 mm & 2100 mm on a 2400 mm wall, 180 mm & 1020 mm on a 1200 mm brace).
 */
export function hingeElevations(baseY: number, spanH: number, count: number): number[] {
  if (count <= 0) return [];
  const safeSpan = Math.max(1, spanH);
  if (count === 1) return [baseY + safeSpan / 2];
  const margin = Math.min(300, Math.max(80, safeSpan * 0.15), safeSpan * 0.4);
  const usable = Math.max(0, safeSpan - 2 * margin);
  return Array.from({ length: count }, (_, index) => baseY + margin + usable * (index / (count - 1)));
}

function norm2(x: number, y: number, fallback: Vec2): Vec2 {
  const len = Math.hypot(x, y);
  return len > 1e-6 ? { x: x / len, y: y / len } : fallback;
}

function backFaceLeafDir(item: ResolvedLayoutObject, knuckle: Vec2, back: Vec2, fallback: Vec2): Vec2 {
  const tangent: Vec2 = { x: back.y, y: -back.x };
  const toCenterX = item.object.x - knuckle.x;
  const toCenterZ = item.object.y - knuckle.y;
  const proj = toCenterX * tangent.x + toCenterZ * tangent.y;
  if (Math.abs(proj) > 1e-4) {
    return proj >= 0 ? tangent : { x: -tangent.x, y: -tangent.y };
  }
  return norm2(toCenterX, toCenterZ, fallback);
}

function depthOf(item: ResolvedLayoutObject) {
  return halfDepthOf(item.resolved);
}

function braceHalfWidthOf(item: ResolvedLayoutObject): number {
  const width = item.resolved.values.B ?? item.resolved.derived.B;
  if (typeof width === 'number' && width > 0) return width / 2;
  const localSpanX = item.resolved.bounds.max.x - item.resolved.bounds.min.x;
  return localSpanX > 0 ? localSpanX / 2 : 20;
}

function isBraceOnlyPart(item: ResolvedLayoutObject): boolean {
  const top = item.connectors.filter(c => c.path.length === 0);
  return top.some(c => c.kind === 'brace-mount') && !top.some(c => c.kind === 'hinge-edge');
}

/**
 * Resolve every active joint (`count > 0`) into concrete 3D DIN 56923 hinge placements in world millimetres.
 * Supports wall↔wall (`hinge-edge`, inline or angled corners), wall↔Stützdreieck (`brace-mount`,
 * centred or offset along the wall back), and manually created generic joints.
 */
export function resolveJointPlacements(
  joints: readonly Joint[],
  objects: readonly ResolvedLayoutObject[],
): ResolvedJointPlacement[] {
  const byId = new Map(objects.map(item => [item.object.id, item]));
  const result: ResolvedJointPlacement[] = [];

  for (let index = 0; index < joints.length; index++) {
    const joint = joints[index]!;
    const count = joint.count ?? DEFAULT_HINGES_PER_JOINT;
    if (count <= 0) continue;

    const itemA = byId.get(joint.a.object);
    const itemB = byId.get(joint.b.object);
    if (!itemA || !itemB) continue;

    const connA = itemA.connectors.find(c => c.id === joint.a.connector);
    const connB = itemB.connectors.find(c => c.id === joint.b.connector);
    const kind: ResolvedJointPlacement['kind'] =
      connA?.kind === 'brace-mount' || connB?.kind === 'brace-mount'
        ? 'brace-mount'
        : connA?.kind === 'hinge-edge' || connB?.kind === 'hinge-edge'
          ? 'hinge-edge'
          : 'generic';

    const variant = joint.variant ?? DEFAULT_JOINT_HINGE_VARIANT;
    const dimensions = hingeDimensions(variant);
    const knuckleR = dimensions.knuckleDiameter / 2;
    const key = joint.id ?? `${joint.a.object}:${joint.a.connector}-${joint.b.object}:${joint.b.connector}-${index}`;

    if (kind === 'brace-mount') {
      // Pick the brace (Stützdreieck) as the side whose wand connector defines the contact line.
      const aIsBrace = isBraceOnlyPart(itemA) || (!isBraceOnlyPart(itemB) && braceHalfWidthOf(itemA) < braceHalfWidthOf(itemB));
      const brace = aIsBrace ? itemA : itemB;
      const wall = aIsBrace ? itemB : itemA;
      const braceConn = aIsBrace ? connA : connB;

      // Contact point is at the brace's wall-facing side (works even when the brace is offset along the wall).
      const contact: Vec2 = braceConn
        ? { x: braceConn.position.x, y: braceConn.position.z }
        : { x: (brace.object.x + wall.object.x) / 2, y: (brace.object.y + wall.object.y) / 2 };

      // Unit direction pointing from the wall into the brace (opposite brace's outward wand axis).
      const braceDir = braceConn
        ? norm2(-braceConn.axis.x, -braceConn.axis.z, norm2(brace.object.x - wall.object.x, brace.object.y - wall.object.y, { x: 0, y: 1 }))
        : norm2(brace.object.x - wall.object.x, brace.object.y - wall.object.y, { x: 0, y: 1 });

      // Tangent along the wall's back face, perpendicular to braceDir.
      const wallTangent: Vec2 = { x: braceDir.y, y: -braceDir.x };
      const braceHalfW = braceHalfWidthOf(brace);

      // Knuckle sits tangent to the 90° corner between the wall's back face and the Wandstiel's side.
      const knuckleXZ: Vec2 = {
        x: contact.x + wallTangent.x * (braceHalfW + knuckleR) + braceDir.x * knuckleR,
        y: contact.y + wallTangent.y * (braceHalfW + knuckleR) + braceDir.y * knuckleR,
      };

      const baseY = Math.max(brace.bounds.min.y, wall.bounds.min.y);
      const topY = Math.min(brace.bounds.max.y, wall.bounds.max.y);
      const spanH = Math.max(100, topY - baseY);
      const elevations = hingeElevations(baseY, spanH, count);

      result.push({
        joint,
        key,
        kind,
        variant,
        count,
        planPoint: contact,
        hinges: elevations.map(y => ({
          position: { x: knuckleXZ.x, y, z: knuckleXZ.y },
          leafADir: wallTangent,
          leafBDir: braceDir,
          dimensions,
        })),
      });
      continue;
    }

    // Wall↔Wall (`hinge-edge`) or generic joint.
    const seamXZ: Vec2 = connA && connB
      ? { x: (connA.position.x + connB.position.x) / 2, y: (connA.position.z + connB.position.z) / 2 }
      : { x: (itemA.object.x + itemB.object.x) / 2, y: (itemA.object.y + itemB.object.y) / 2 };

    const backA = planBack(itemA.transform.rotation);
    const backB = planBack(itemB.transform.rotation);
    const backDot = backA.x * backB.x + backA.y * backB.y;
    let knuckleXZ: Vec2;
    let leafADir: Vec2;
    let leafBDir: Vec2;
    if (backDot < -0.7) {
      // Special case: two walls placed back-to-back (180° opposed) mount their hinges on the outer side edges.
      const midCenterX = (itemA.object.x + itemB.object.x) / 2;
      const midCenterZ = (itemA.object.y + itemB.object.y) / 2;
      const outward = norm2(seamXZ.x - midCenterX, seamXZ.y - midCenterZ, { x: 1, y: 0 });
      knuckleXZ = {
        x: seamXZ.x + outward.x * knuckleR,
        y: seamXZ.y + outward.y * knuckleR,
      };
      // Leaves span across the side stiles of wall A and wall B (opposite each wall's back normal).
      leafADir = norm2(-backA.x, -backA.y, { x: 0, y: -1 });
      leafBDir = norm2(-backB.x, -backB.y, { x: 0, y: 1 });
    } else {
      // On the frame side, in the Innenwinkel when the flats meet at a corner.
      // Each back plane is measured from its own stile, so the pin stays in the crease
      // even when a 300 mm wall meets a 33 mm flat and the centrelines do not coincide.
      const connPoint = (conn: typeof connA, item: ResolvedLayoutObject): Vec2 => conn
        ? { x: conn.position.x, y: conn.position.z }
        : { x: item.object.x, y: item.object.y };
      knuckleXZ = hingeKnuckleXZ(
        connPoint(connA, itemA),
        connPoint(connB, itemB),
        backA,
        backB,
        depthOf(itemA),
        depthOf(itemB),
        knuckleR,
      );
      leafADir = backFaceLeafDir(itemA, knuckleXZ, backA, { x: -1, y: 0 });
      leafBDir = backFaceLeafDir(itemB, knuckleXZ, backB, { x: 1, y: 0 });
    }

    const baseY = Math.max(connA?.position.y ?? itemA.bounds.min.y, connB?.position.y ?? itemB.bounds.min.y);
    const topA = connA?.length ? connA.position.y + connA.length : itemA.bounds.max.y;
    const topB = connB?.length ? connB.position.y + connB.length : itemB.bounds.max.y;
    const spanH = Math.max(100, Math.min(topA, topB) - baseY);
    const elevations = hingeElevations(baseY, spanH, count);

    result.push({
      joint,
      key,
      kind,
      variant,
      count,
      // On angled corners (especially mixed-thickness walls), draw the 2D indicator right at the
      // back-face crease where the hinge actually mounts instead of at the centerline midpoint.
      planPoint: backDot >= -0.7 && Math.abs(backDot) < 0.7 ? knuckleXZ : seamXZ,
      hinges: elevations.map(y => ({
        position: { x: knuckleXZ.x, y, z: knuckleXZ.y },
        leafADir,
        leafBDir,
        dimensions,
      })),
    });
  }

  return result;
}
