import { z } from 'zod';
import { panelConnectionSchema } from './assembly.js';
import { cableRunsSchema } from './infrastructure.js';
import {
  braceSchema, layoutSchema, venueFixtureStateSchema, wallSchema, type Joint, type Layout, type LayoutObject,
} from './layout.js';
import { lightLooksSchema } from './hangPlan.js';
import { stageLightingSchema } from './lighting.js';
import { platformSchema, stairSchema } from './levels.js';
import { measureLinesSchema } from './measurements.js';
import { playDimensionsSchema } from './dimensionSchema.js';
import { placeholdersSchema, type PlaceholderKind } from './placeholders.js';
import { reportTemplatesSchema } from './reportTemplate.js';
import { wallPicturesSchema } from './wallPictures.js';
import { wallTypeSchema, resolveWall, type Opening, type WallElementType } from './wall-types.js';
import { migrateWallSurfaces, type WallSurfaces } from './surfaces.js';
import { orientedPlatformBox, surfaceElevation } from './levels.js';
import {
  STARTER_PART_IDS, STARTER_PARTS, STARTER_WALL, openingParameterKeys, type PartDefinition, type PartRef,
} from './parts/index.js';
import { snapStageDeckElevation, snapStageDeckSize, stageDeckCatalogKey } from './stageDeck.js';

const legacyMemberSchema = z.strictObject({
  kind: z.enum(['wall', 'brace', 'stair', 'placeholder']),
  id: z.uuid(),
});
const legacyGroupSchema = z.strictObject({
  id: z.uuid(),
  members: z.array(legacyMemberSchema).min(2).max(250),
  rotation: z.number().finite().min(-360).max(360),
});

/** The one schema accepted by the conversion boundary. It is never used for writes. */
export const layoutV1Schema = z.strictObject({
  schemaVersion: z.literal(1),
  wallTypes: z.array(wallTypeSchema).max(250).optional(),
  walls: z.array(wallSchema).max(250),
  braces: z.array(braceSchema).max(250).default([]),
  platforms: z.array(platformSchema).max(250).optional(),
  stairs: z.array(stairSchema).max(250).optional(),
  placeholders: placeholdersSchema.optional(),
  connections: z.array(panelConnectionSchema).max(250).optional(),
  groups: z.array(legacyGroupSchema).max(250).optional(),
  cableRuns: cableRunsSchema.optional(),
  measureLines: measureLinesSchema.optional(),
  dimensions: playDimensionsSchema.optional(),
  wallPictures: wallPicturesSchema.optional(),
  reportTemplates: reportTemplatesSchema.optional(),
  lighting: stageLightingSchema.optional(),
  lightLooks: lightLooksSchema.optional(),
  activeLightLookId: z.uuid().optional(),
  riggingNotes: z.string().max(2000).optional(),
  riggingSetupId: z.uuid().optional(),
  venueFixtureState: venueFixtureStateSchema.optional(),
});
export type LayoutV1 = z.infer<typeof layoutV1Schema>;

export type MigratedWallPart = {
  part: PartRef;
  variant?: string;
  values?: Record<string, number>;
};

/**
 * Catalog seam used during one-time conversion. Installations may map an old workspace wall type
 * to a group-owned part; otherwise the stable starter Wandelement is used.
 */
export type LayoutMigrationPartIndex = {
  part(ref: PartRef): PartDefinition | undefined;
  wallPart?(type: WallElementType): MigratedWallPart | undefined;
};

const STARTER_REVISION = new Map(STARTER_PARTS.map(part => [part.id, part.revision]));
/** Pin migrated objects to the starter revision currently shipped for that id. */
const ref = (id: string): PartRef => ({ id, revision: STARTER_REVISION.get(id) ?? 1 });

function deckLength(object: LayoutObject, key: string, fallback: number): number {
  const stored = object.values?.[key];
  return typeof stored === 'number' && Number.isFinite(stored) && stored > 0 ? stored : fallback;
}

/**
 * Hard-cut Podest placement: snap outline to the 0.5 m grid, height to catalog H,
 * drop free HO, and keep BO/TO only when the outline is multi-module.
 */
function migrateDeckObject(object: LayoutObject, definition: PartDefinition): LayoutObject {
  const variant = definition.variants?.find(item => item.key === object.variant);
  const defaultB = variant?.values.B ?? definition.parameters.find(item => item.key === 'B')?.default ?? 2000;
  const defaultT = variant?.values.T ?? definition.parameters.find(item => item.key === 'T')?.default ?? 1000;
  const rawWidth = deckLength(object, 'BO', deckLength(object, 'B', defaultB));
  const rawDepth = deckLength(object, 'TO', deckLength(object, 'T', defaultT));
  const size = snapStageDeckSize(rawWidth, rawDepth);
  const rawHeight = (() => {
    const ho = object.values?.HO;
    if (typeof ho === 'number' && Number.isFinite(ho) && ho > 0) return ho;
    const h = object.values?.H;
    if (typeof h === 'number' && Number.isFinite(h) && h > 0) return h;
    return definition.parameters.find(item => item.key === 'H')?.default ?? 600;
  })();
  const height = snapStageDeckElevation(rawHeight);
  const catalogKey = stageDeckCatalogKey(size.width, size.depth);
  const match = catalogKey
    ? definition.variants?.find(item => item.key === catalogKey)
    : undefined;
  const turn = match && match.values.B === size.depth && match.values.T === size.width ? 90 : 0;
  const nextValues: Record<string, number> = {};
  const defaultH = definition.parameters.find(item => item.key === 'H')?.default ?? 600;
  if (height !== defaultH) nextValues.H = height;
  if (!match) {
    nextValues.BO = size.width;
    nextValues.TO = size.depth;
  }
  const { values: _drop, ...rest } = object;
  const next: LayoutObject = {
    ...rest,
    variant: match?.key ?? object.variant ?? '2x1',
    rotation: object.rotation + turn,
    ...(Object.keys(nextValues).length ? { values: nextValues } : {}),
  };
  if (next.variant === object.variant
    && next.rotation === object.rotation
    && JSON.stringify(next.values ?? {}) === JSON.stringify(object.values ?? {})) {
    return object;
  }
  return next;
}

function walkMigratedLayout(layout: Layout, partIndex: LayoutMigrationPartIndex): Layout {
  let changed = false;
  const objects = layout.objects.map(object => {
    if (object.part.id !== STARTER_PART_IDS.deck) return object;
    const definition = partIndex.part(object.part);
    if (!definition) return object;
    const next = migrateDeckObject(object, definition);
    if (next !== object) changed = true;
    return next;
  });
  return changed ? { ...layout, objects } : layout;
}

function wallVariant(type: Pick<WallElementType, 'name' | 'width' | 'thickness' | 'openings'>): string {
  const opening = type.openings[0];
  if (type.name === 'Halbe Wand' || (!opening && type.width <= 600 && type.thickness >= 200)) return 'half';
  if (opening?.profile === 'arch' || type.name === 'Bogen') return 'arch';
  if (opening?.hinge === 'left') return 'doorLeft';
  if (opening?.hinge === 'right') return 'doorRight';
  if (opening) return 'window';
  return 'plain';
}

function wallValues(type: Pick<WallElementType, 'name' | 'width' | 'height' | 'thickness' | 'openings'>) {
  const opening = type.openings[0];
  const variant = wallVariant(type);
  const holeKey = variant === 'doorLeft' ? 'tuer'
    : variant === 'doorRight' ? 'tuer-rechts'
      : variant === 'arch' ? 'bogen' : 'fenster';
  const keys = openingParameterKeys(holeKey);
  return {
    B: type.width,
    H: type.height,
    D: type.thickness,
    ...(opening ? {
      [keys.left]: opening.left,
      [keys.sill]: variant === 'doorLeft' || variant === 'doorRight' ? 0 : Math.max(1, opening.sill),
      [keys.width]: opening.width,
      [keys.height]: opening.height,
    } : {}),
  };
}

function wallFinishes(surfaces: WallSurfaces | undefined): LayoutObject['finishes'] {
  if (!surfaces) return undefined;
  return {
    ...(surfaces.front ? { front: surfaces.front } : {}),
    ...(surfaces.back ? { back: surfaces.back } : {}),
    ...(surfaces.edge ? { edge: surfaces.edge } : {}),
  };
}

function doorOpening(openings: readonly Opening[]): Opening | undefined {
  return openings.find(opening => opening.hinge === 'left' || opening.hinge === 'right');
}

function ballastValue(ballast: z.infer<typeof braceSchema>['ballast']): number {
  if (!ballast || ballast.mode === 'none') return 0;
  if (ballast.mode === 'single') return 1;
  return 2;
}

const placeholderParts: Record<PlaceholderKind, string> = {
  table: STARTER_PART_IDS.table,
  chair: STARTER_PART_IDS.chair,
  person: STARTER_PART_IDS.person,
  speaker: STARTER_PART_IDS.speaker,
  box: STARTER_PART_IDS.box,
};

function platformHeight(
  platform: z.infer<typeof platformSchema>,
  all: readonly z.infer<typeof platformSchema>[],
): number {
  const base = platform.supportingSurfaceId
    ? surfaceElevation(all.map(item => ({ ...item })), platform.supportingSurfaceId)
    : 0;
  return Math.max(1, platform.elevation - base);
}

function endpointFor(
  wallId: string,
  otherId: string,
  walls: ReadonlyMap<string, { x: number; y: number; rotation: number }>,
) {
  const wall = walls.get(wallId), other = walls.get(otherId);
  if (!wall || !other) return 'rechts';
  const angle = wall.rotation * Math.PI / 180;
  const along = (other.x - wall.x) * Math.cos(angle) + (other.y - wall.y) * Math.sin(angle);
  return along < 0 ? 'links' : 'rechts';
}

/**
 * Convert one saved Bühnenbild. Object ids stay stable so dimensions, pictures and external links
 * survive; old wall-type ids deliberately disappear. The result is parsed by the v2 schema.
 */
export function layoutV1ToV2(input: LayoutV1, partIndex: LayoutMigrationPartIndex): Layout {
  const v1 = layoutV1Schema.parse(input);
  const types = new Map((v1.wallTypes ?? []).map(type => [type.id, type]));
  const walls = v1.walls.map(wall => {
    const resolved = resolveWall(wall, [...types.values()]);
    const type: WallElementType = {
      id: wall.typeId ?? wall.id,
      name: wall.label,
      width: resolved.width,
      height: resolved.height,
      thickness: resolved.thickness,
      openings: resolved.openings,
    };
    const mapped = wall.typeId ? partIndex.wallPart?.(types.get(wall.typeId) ?? type) : undefined;
    const variant = mapped?.variant ?? wallVariant(type);
    const values = { ...wallValues(type), ...(mapped?.values ?? {}) };
    const migrated = migrateWallSurfaces(wall);
    const open = doorOpening(resolved.openings);
    return {
      id: wall.id,
      label: wall.label,
      part: mapped?.part ?? ref(STARTER_WALL.id),
      variant,
      values,
      ...(open || wall.doorOpenPercent !== undefined ? { state: { open: wall.doorOpenPercent ?? 0 } } : {}),
      x: wall.x,
      y: wall.y,
      rotation: wall.rotation,
      ...(wall.supportingSurfaceId ? { support: wall.supportingSurfaceId } : {}),
      ...(wall.panelId ? { stockItemId: wall.panelId } : {}),
      ...(wallFinishes(migrated.surfaces) ? { finishes: wallFinishes(migrated.surfaces) } : {}),
      ...(wall.assemblyNumber !== undefined ? { assemblyNumber: wall.assemblyNumber } : {}),
    } satisfies LayoutObject;
  });

  const platforms = v1.platforms ?? [];
  const platformObjects: LayoutObject[] = platforms.map(platform => {
    const box = orientedPlatformBox(platform.outline);
    const style = platform.style ?? 'floating';
    const partId = style === 'stageDeck'
      ? STARTER_PART_IDS.deck
      : style === 'solid' ? STARTER_PART_IDS.solidPlatform : STARTER_PART_IDS.floatingPlatform;
    const height = platformHeight(platform, platforms);
    if (style === 'stageDeck') {
      const size = snapStageDeckSize(box.width, box.depth);
      const snappedH = snapStageDeckElevation(height);
      const catalog = stageDeckCatalogKey(size.width, size.depth);
      const values: Record<string, number> = {};
      if (snappedH !== 600) values.H = snappedH;
      if (!catalog) {
        values.BO = size.width;
        values.TO = size.depth;
      }
      return {
        id: platform.id,
        label: platform.label,
        part: ref(partId),
        variant: catalog ?? '2x1',
        ...(Object.keys(values).length ? { values } : {}),
        x: box.x,
        y: box.y,
        rotation: box.rotation,
        ...(platform.supportingSurfaceId ? { support: platform.supportingSurfaceId } : {}),
        ...(platform.surfaces ? {
          finishes: {
            ...(platform.surfaces.top ? { top: platform.surfaces.top } : {}),
            ...(platform.surfaces.sides ? { sides: platform.surfaces.sides } : {}),
          },
        } : {}),
      };
    }
    return {
      id: platform.id,
      label: platform.label,
      part: ref(partId),
      values: { B: box.width, T: box.depth, H: height },
      x: box.x,
      y: box.y,
      rotation: box.rotation,
      ...(platform.supportingSurfaceId ? { support: platform.supportingSurfaceId } : {}),
      ...(platform.surfaces ? {
        finishes: {
          ...(platform.surfaces.top ? { top: platform.surfaces.top } : {}),
          ...(platform.surfaces.sides ? { sides: platform.surfaces.sides } : {}),
        },
      } : {}),
    };
  });

  const elevation = new Map(platforms.map(platform => [platform.id, platform.elevation]));
  const stairObjects: LayoutObject[] = (v1.stairs ?? []).map(stair => ({
    id: stair.id,
    label: stair.label,
    part: ref(STARTER_PART_IDS.stair),
    values: {
      B: stair.width,
      T: stair.run,
      H: Math.abs((elevation.get(stair.upperSurfaceId) ?? 0) - (elevation.get(stair.lowerSurfaceId) ?? 0)),
      R: stair.riserHeight,
    },
    x: stair.x,
    y: stair.y,
    rotation: stair.rotation,
    support: stair.lowerSurfaceId,
    ...(stair.surfaces ? {
      finishes: {
        ...(stair.surfaces.top ? { top: stair.surfaces.top } : {}),
        ...(stair.surfaces.sides ? { sides: stair.surfaces.sides } : {}),
      },
    } : {}),
  }));

  const objects: LayoutObject[] = [
    ...walls,
    ...v1.braces.map(brace => ({
      id: brace.id,
      label: brace.label,
      part: ref(STARTER_PART_IDS.brace),
      values: {
        B: brace.footprintWidth,
        TO: brace.footprintDepth,
        HO: brace.height,
        ballast: ballastValue(brace.ballast),
      },
      x: brace.x,
      y: brace.y,
      rotation: brace.rotation,
      ...(brace.supportingSurfaceId ? { support: brace.supportingSurfaceId } : {}),
    })),
    ...platformObjects,
    ...stairObjects,
    ...(v1.placeholders ?? []).map(item => ({
      id: item.id,
      label: item.label,
      part: ref(placeholderParts[item.kind]),
      values: { B: item.width, T: item.depth, H: item.height },
      ...(item.kind === 'chair' && item.seatedFigure ? { state: { seated: 1 } } : {}),
      x: item.x,
      y: item.y,
      rotation: item.rotation,
      ...(item.supportingSurfaceId ? { support: item.supportingSurfaceId } : {}),
    })),
  ];

  const wallPoses = new Map(v1.walls.map(wall => [wall.id, wall]));
  const joints: Joint[] = (v1.connections ?? []).map(connection => ({
    id: connection.id,
    a: { object: connection.a, connector: endpointFor(connection.a, connection.b, wallPoses) },
    b: { object: connection.b, connector: endpointFor(connection.b, connection.a, wallPoses) },
  }));
  const {
    schemaVersion: _schemaVersion,
    wallTypes: _wallTypes,
    walls: _walls,
    braces: _braces,
    platforms: _platforms,
    stairs: _stairs,
    placeholders: _placeholders,
    connections: _connections,
    groups: legacyGroups,
    reportTemplates: _reportTemplates,
    ...features
  } = v1;
  return layoutSchema.parse({
    ...features,
    schemaVersion: 2,
    objects,
    joints,
    ...(legacyGroups ? {
      groups: legacyGroups.map(group => ({
        ...group,
        members: group.members.map(member => ({ kind: 'object' as const, id: member.id })),
      })),
    } : {}),
  });
}

/** Parse a DB/local row and convert only the one obsolete schema version. */
export function migrateLayout(value: unknown, partIndex: LayoutMigrationPartIndex): Layout {
  const version = (value as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (version === 2) return walkMigratedLayout(layoutSchema.parse(value), partIndex);
  if (version === 1) return walkMigratedLayout(layoutV1ToV2(layoutV1Schema.parse(value), partIndex), partIndex);
  return walkMigratedLayout(layoutSchema.parse(value), partIndex);
}
