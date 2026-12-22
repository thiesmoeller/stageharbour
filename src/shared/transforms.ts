import { type BraceSolid } from './braceTransforms.js';
import { type Layout, type VenueGeometry, type Wall } from './layout.js';
import { AUDIENCE_FLOOR_ID, stairRise, stairSteps, supportingSurfaces, surfaceElevation, type Platform, type PlatformSurfaces, type StairUnit } from './levels.js';
import { placeholderSolid, type Placeholder, type PlaceholderSolid } from './placeholders.js';
import { resolveWall, type Opening } from './wall-types.js';
import { effectiveVenueDoorOpen } from './venueFixtures.js';
import { defaultAudienceViewpoint, type AudienceViewpoint } from './venue.js';

export type Vec3 = { x: number; y: number; z: number };
export type WallSolid = {
  id: string; label: string;
  size: Vec3; center: Vec3; rotationY: number;
  corners: Vec3[]; frontNormal: Vec3;
  openings: Opening[];
  doorOpenPercent: number;
};
export type StairSolid = { id: string; label: string; rise: number; steps: ReturnType<typeof stairSteps>; surfaces?: PlatformSurfaces };
export type StageModel = {
  floor: { width: number; depth: number };
  walls: WallSolid[];
  braces: BraceSolid[];
  placeholders: PlaceholderSolid[];
  platforms: Platform[];
  stairs: StairSolid[];
  audience: { position: Vec3; target: Vec3 };
  orbitTarget: Vec3;
};

// Millimetre 3D: +X audience-right, +Y up, +Z away from the audience.
// rotationY is Three.js Y-up yaw and equals -planRotation (radians).
export function wallSolid(wall: Wall & { openings?: Opening[]; doorOpenPercent?: number; bottomClearance?: number }, elevation = 0): WallSolid {
  const rotationY = -wall.rotation * Math.PI / 180;
  const clearance = wall.bottomClearance ?? 0;
  const center = { x: wall.x, y: elevation + clearance + wall.height / 2, z: wall.y };
  const size = { x: wall.width, y: wall.height, z: wall.thickness };
  const cosine = Math.cos(rotationY), sine = Math.sin(rotationY);
  const corners = [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1], [-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]].map(([lx = 0, ly = 0, lz = 0]) => {
    const x = lx * size.x / 2, y = ly * size.y / 2, z = lz * size.z / 2;
    return { x: center.x + x * cosine + z * sine, y: center.y + y, z: center.z - x * sine + z * cosine };
  });
  const plan = wall.rotation * Math.PI / 180;
  return {
    id: wall.id, label: wall.label, size, center, rotationY, corners, openings: wall.openings ?? [],
    doorOpenPercent: wall.doorOpenPercent ?? 0,
    frontNormal: { x: Math.sin(plan), y: 0, z: -Math.cos(plan) },
  };
}

/** Venue furniture first, then Bühnenbild Requisiten. A shared id is the scene's prop. */
export function sceneAndVenuePlaceholders(
  layout: Pick<Layout, 'placeholders'>,
  venue: { placeholders?: Placeholder[] },
): Placeholder[] {
  const scene = layout.placeholders ?? [];
  const sceneIds = new Set(scene.map(item => item.id));
  return [...(venue.placeholders ?? []).filter(item => !sceneIds.has(item.id)), ...scene];
}

export function stageModel(layout: Layout, venue: Pick<VenueGeometry, 'width' | 'depth' | 'outline' | 'platforms' | 'stairs' | 'walls' | 'wallTypes' | 'placeholders'> & { audienceViewpoint?: AudienceViewpoint }): StageModel {
  const surfaces = supportingSurfaces(venue);
  const stairs: StairUnit[] = venue.stairs ?? [];
  const viewpoint = venue.audienceViewpoint ?? defaultAudienceViewpoint(venue);
  return {
    floor: { width: venue.width, depth: venue.depth },
    walls: (venue.walls ?? []).map(wall => {
      const resolved = resolveWall(wall, venue.wallTypes ?? []);
      return wallSolid({ ...resolved, doorOpenPercent: effectiveVenueDoorOpen(wall, layout) }, surfaceElevation(surfaces, wall.supportingSurfaceId));
    }),
    // Layout-v2 braces are catalog objects drawn by StageParts, not model.braces.
    braces: [],
    placeholders: sceneAndVenuePlaceholders(layout, venue).map(item => placeholderSolid(item, surfaceElevation(surfaces, item.supportingSurfaceId))),
    platforms: surfaces.filter(surface => surface.id !== AUDIENCE_FLOOR_ID),
    stairs: stairs.map(stair => ({ id: stair.id, label: stair.label, rise: stairRise(stair, surfaces), steps: stairSteps(stair, surfaces), surfaces: stair.surfaces })),
    audience: {
      position: { x: viewpoint.x, y: viewpoint.heightMm, z: viewpoint.y },
      target: { x: viewpoint.targetX, y: viewpoint.targetHeightMm, z: viewpoint.targetY },
    },
    orbitTarget: { x: venue.width / 2, y: 0, z: venue.depth / 2 },
  };
}
