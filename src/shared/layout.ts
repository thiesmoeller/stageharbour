import { ballastSchema } from './ballast.js';
import { z } from 'zod';
import { stageLightingSchema } from './lighting.js';
import { leaseHolderSchema } from './leases.js';
import { AUDIENCE_FLOOR_ID, placementDiagnosticSchema, platformSchema, stairSchema, uniqueLevelIds } from './levels.js';
import { openingSchema, wallTypeSchema } from './wall-types.js';
import { cableRoutingCorridorsSchema, cableRunsSchema, connectionPointsSchema } from './infrastructure.js';
import { ceilingHeightSchema, overheadBoxesSchema, overheadWarningSchema } from './overhead.js';
import { keepClearWarningSchema, keepClearZonesSchema } from './keepClear.js';
import { snapDrawSegment } from './snapping.js';
import { stageCentrelineSchema } from './centreline.js';
import { audienceViewpointSchema, venueOutlineSchema, venueTraceSchema } from './venue.js';
import { placeholdersSchema } from './placeholders.js';
import { groupSchema, groupsReferenceLayout } from './groups.js';
import { trussesSchema } from './truss.js';
import { hangPlanFitsTrusses, hangPlanSchema, lightLooksSchema } from './hangPlan.js';
import { curtainsSchema } from './curtains.js';
import { measureLinesSchema } from './measurements.js';
import { playDimensionsSchema } from './dimensionSchema.js';
import { wallPicturesSchema } from './wallPictures.js';
import { reportTemplatesSchema } from './reportTemplate.js';
import { RAL_CODE_PATTERN } from './ral.js';
import {
  faceSurfacingSchema, finishAssignmentSchema, migrateWallSurfaces, surfaceFinishSchema, wallSurfacesSchema,
} from './surfaces.js';
import { BRACE_TIMBER_MM } from './braceTransforms.js';
import { identifierSchema, partKeySchema, partRefSchema } from './parts/definition.js';
import { geometryDocumentSchema } from './parts/modelGeometry/document.js';

const name = z.string().trim().min(1).max(120);
const dimension = z.number().finite().min(1).max(100000);
const coordinate = z.number().finite().min(-100000).max(100000);
const openPercent = z.number().finite().min(0).max(100);
const ralCode = z.string().regex(RAL_CODE_PATTERN);
const libraryRef = z.string().regex(/^library:[a-zA-Z0-9_-]+$/).max(180);

/** Per-scene opening overrides for fixed venue soft goods and permanent doors. */
export const venueFixtureStateSchema = z.strictObject({
  curtains: z.array(z.strictObject({ id: z.uuid(), openPercent })).max(250).optional()
    .refine(items => !items || new Set(items.map(item => item.id)).size === items.length, 'Curtain fixture IDs must be unique'),
  doors: z.array(z.strictObject({ wallId: z.uuid(), doorOpenPercent: openPercent })).max(250).optional()
    .refine(items => !items || new Set(items.map(item => item.wallId)).size === items.length, 'Door fixture wall IDs must be unique'),
});
export type VenueFixtureState = z.infer<typeof venueFixtureStateSchema>;

/** Stored wall shape — may still carry legacy finish / RAL keys until migrateWallSurfaces runs. */
export const wallFieldsStoredSchema = z.strictObject({
  id: z.uuid(), label: name,
  x: coordinate, y: coordinate,
  rotation: z.number().finite().min(-360).max(360),
  width: dimension, height: dimension, thickness: dimension,
  /** Gap under the wall panel above its supporting surface. 0 sits on the floor. */
  bottomClearance: z.number().finite().min(0).max(100000).optional(),
  typeId: z.uuid().optional(),
  /** Inline cutouts when the wall has no wall type (permanent venue shell openings). */
  openings: z.array(openingSchema).max(20).optional(),
  panelId: z.uuid().optional(),
  finishAssignment: finishAssignmentSchema.optional(),
  supportingSurfaceId: z.uuid().optional(),
  assemblyNumber: z.number().int().positive().max(250).optional(),
  /** @deprecated Prefer surfaces.front — kept for load migration. */
  finish: libraryRef.optional(),
  /** @deprecated Prefer surfaces.front paint — kept for load migration. */
  frontRal: ralCode.optional(),
  /** @deprecated Prefer surfaces.back paint — kept for load migration. */
  backRal: ralCode.optional(),
  surfaces: wallSurfacesSchema.optional(),
  /** Door leaf open amount for hinged openings on this wall (0 closed … 100 fully open). */
  doorOpenPercent: z.number().finite().min(0).max(100).optional(),
});

/** Canonical wall fields after legacy finish / RAL migration (no deprecated keys). */
export const wallFieldsSchema = z.strictObject({
  id: z.uuid(), label: name,
  x: coordinate, y: coordinate,
  rotation: z.number().finite().min(-360).max(360),
  width: dimension, height: dimension, thickness: dimension,
  bottomClearance: z.number().finite().min(0).max(100000).optional(),
  typeId: z.uuid().optional(),
  openings: z.array(openingSchema).max(20).optional(),
  panelId: z.uuid().optional(),
  finishAssignment: finishAssignmentSchema.optional(),
  supportingSurfaceId: z.uuid().optional(),
  assemblyNumber: z.number().int().positive().max(250).optional(),
  surfaces: wallSurfacesSchema.optional(),
  doorOpenPercent: z.number().finite().min(0).max(100).optional(),
});

/**
 * Bidirectional wall schema: migrate legacy finish/RAL on both decode and encode.
 * Fastify response serialization calls encode on raw DB rows (which may still
 * carry deprecated keys), so both codec sides must accept the stored shape —
 * migrating only on decode leaves GET /scenes/:id with FST_ERR_RESPONSE_SERIALIZATION.
 */
export const wallSchema = z.codec(wallFieldsStoredSchema, wallFieldsStoredSchema, {
  decode: wall => migrateWallSurfaces(wall),
  encode: wall => migrateWallSurfaces(wall),
})
  .refine(wall => !(wall.typeId && wall.openings?.length), 'Typed walls take openings from the wall type')
  .refine(wall => !(wall.openings?.length) || wall.openings.every(opening =>
    opening.left + opening.width <= wall.width && opening.sill + opening.height <= wall.height
  ), 'Openings must lie inside the wall')
  .refine(wall => !(wall.openings?.length) || new Set(wall.openings.map(opening => opening.id)).size === wall.openings.length, 'Opening IDs must be unique');
/** Canonical wall after migration (no deprecated finish / RAL keys). */
export type Wall = z.infer<typeof wallFieldsSchema>;
// Stützdreieck from 40×40 mm stock: wall stile 1200 mm, floor rail 500 mm.
export { BRACE_TIMBER_MM };
export const EXAMPLE_BRACE_FOOTPRINT_WIDTH = BRACE_TIMBER_MM;
export const EXAMPLE_BRACE_FOOTPRINT_DEPTH = 500;
export const EXAMPLE_BRACE_HEIGHT = 1200;
export const braceSchema = z.strictObject({
  ballast: ballastSchema.optional(),
  id: z.uuid(), label: name,
  x: coordinate, y: coordinate,
  rotation: z.number().finite().min(-360).max(360),
  footprintWidth: dimension, footprintDepth: dimension, height: dimension,
  supportingSurfaceId: z.uuid().optional(),
});
export type Brace = z.infer<typeof braceSchema>;

/** Finish assigned to a finishable face trait. Upright faces may be split into bands. */
export const partFaceFinishSchema = z.union([surfaceFinishSchema, faceSurfacingSchema]);
export type PartFaceFinish = z.infer<typeof partFaceFinishSchema>;

/** A resolved child/repeat path such as `tuer/blatt` or `fuss[0,1]/kopf`. */
export const resolvedPartElementKeySchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.\-/,\[\]]{0,239}$/);

export const layoutObjectSchema = z.strictObject({
  id: z.uuid(),
  label: name,
  part: partRefSchema,
  variant: partKeySchema.optional(),
  values: z.record(identifierSchema, z.number().finite().min(-1_000_000).max(1_000_000)).optional(),
  state: z.record(identifierSchema, z.number().finite().min(-1_000_000).max(1_000_000)).optional(),
  x: coordinate,
  y: coordinate,
  rotation: z.number().finite().min(-360).max(360),
  /** UUID of the venue surface or placed object this object stands on. */
  support: z.uuid().optional(),
  stockItemId: z.uuid().optional(),
  finishes: z.record(resolvedPartElementKeySchema, partFaceFinishSchema).optional(),
  assemblyNumber: z.number().int().positive().max(250).optional(),
});
export type LayoutObject = z.infer<typeof layoutObjectSchema>;

/** Default hardware connecting stage elements: DIN 56923 loose-pin scenery hinge (Würth 0688 400 000). */
export const DEFAULT_JOINT_HARDWARE = 'kulissenscharnier-din56923';
export const DEFAULT_JOINT_HINGE_VARIANT = '70x55-2';
export const DEFAULT_HINGES_PER_JOINT = 2;

export const SCENERY_HINGE_VARIANTS = [
  { key: '70x55-2', label: '70 × 55 mm · 2 mm Spiel (Würth 0688 400 000)' },
  { key: '60x90-2', label: '60 × 90 mm · 2 mm Spiel (Würth 0688 400 004)' },
  { key: '70x55-10', label: '70 × 55 mm · 10 mm Spiel (Würth 0688 400 007)' },
  { key: '60x90-10', label: '60 × 90 mm · 10 mm Spiel (Würth 0688 400 009)' },
] as const;

export const jointEndpointSchema = z.strictObject({
  object: z.uuid(),
  connector: resolvedPartElementKeySchema,
});
export const jointSchema = z.strictObject({
  id: z.uuid().optional(),
  a: jointEndpointSchema,
  b: jointEndpointSchema,
  /** Hardware material key used for this connection (defaults to `kulissenscharnier-din56923`). */
  hardware: z.string().min(1).max(80).optional(),
  /** Hinge variant key (e.g. `70x55-2`, `60x90-2`, `70x55-10`, `60x90-10`). */
  variant: z.string().min(1).max(40).optional(),
  /** Number of hinges/fasteners at this joint (defaults to 2; 0 omits hardware from BOM). */
  count: z.number().int().min(0).max(20).optional(),
}).refine(joint => joint.a.object !== joint.b.object || joint.a.connector !== joint.b.connector,
  'A joint connects two different connector endpoints');
export type Joint = z.infer<typeof jointSchema>;

export const layoutSchema = z.strictObject({
  lighting: stageLightingSchema.optional(),
  /** Named lighting looks for hung Scheinwerfer (ADR 0007). Not cues. */
  lightLooks: lightLooksSchema.optional(),
  activeLightLookId: z.uuid().optional(),
  schemaVersion: z.literal(2),
  objects: z.array(layoutObjectSchema).max(1000)
    .refine(objects => new Set(objects.map(object => object.id)).size === objects.length, 'Object IDs must be unique'),
  /** Mesh Requisiten on the Bühnenbild. Not Bauteile and not stocked. */
  placeholders: placeholdersSchema.optional(),
  joints: z.array(jointSchema).max(1000),
  groups: z.array(groupSchema).max(250).optional(),
  /** Actual cables for this Bühnenbild. Venue corridors only guide their paths. */
  cableRuns: cableRunsSchema.optional(),
  measureLines: measureLinesSchema.optional(),
  /** Associative horizontal or vertical distances on this play. */
  dimensions: playDimensionsSchema.optional(),
  wallPictures: wallPicturesSchema.optional(),
  riggingNotes: z.string().max(2000).optional(),
  riggingSetupId: z.uuid().optional(),
  /** Scene-only opening state for fixed venue curtains and permanent doors. */
  venueFixtureState: venueFixtureStateSchema.optional(),
}).refine(layout => {
  const ids = new Set(layout.objects.map(object => object.id));
  return layout.joints.every(joint => ids.has(joint.a.object) && ids.has(joint.b.object));
}, 'Joints must reference objects in the layout').refine(layout => {
  const ids = new Set(layout.objects.map(object => object.id));
  return (layout.wallPictures ?? []).every(picture => ids.has(picture.wallId));
}, 'Wall pictures must reference objects in the layout').refine(layout => {
  const numbers = layout.objects.flatMap(object => object.assemblyNumber == null ? [] : [object.assemblyNumber]);
  return new Set(numbers).size === numbers.length;
}, 'Assembly numbers must be unique').refine(layout => {
  const pairs = layout.joints.map(joint => {
    const a = `${joint.a.object}:${joint.a.connector}`, b = `${joint.b.object}:${joint.b.connector}`;
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  });
  return new Set(pairs).size === pairs.length;
}, 'Joint endpoint pairs must be unique').refine(layout => groupsReferenceLayout(layout), 'Groups must reference unique layout members').refine(layout => {
  const looks = layout.lightLooks ?? [];
  if (!layout.activeLightLookId) return true;
  return looks.some(look => look.id === layout.activeLightLookId);
}, 'Active light look must exist in lightLooks');
export type Layout = z.infer<typeof layoutSchema>;

export function emptyLayout(): Layout {
  return { schemaVersion: 2, objects: [], joints: [] };
}
const venueGeometryObject = z.strictObject({
  lighting: stageLightingSchema.optional(),
  schemaVersion: z.literal(1), width: dimension, depth: dimension,
  outline: venueOutlineSchema.optional(), trace: venueTraceSchema.optional(),
  walls: z.array(wallSchema).max(250).optional(),
  wallTypes: z.array(wallTypeSchema).max(250).optional(),
  /**
   * Hallenschale — editable geometry for fixed hall walls (ADR 0016).
   * When present after cutover it is the authoring source for hall fabric; fittings stay catalog placements.
   */
  shell: geometryDocumentSchema.optional(),
  connectionPoints: connectionPointsSchema.optional(),
  cableRoutingCorridors: cableRoutingCorridorsSchema.optional(),
  platforms: z.array(platformSchema).max(250).optional(),
  stairs: z.array(stairSchema).max(250).optional(),
  placeholders: placeholdersSchema.optional(),
  ceilingHeight: ceilingHeightSchema.optional(),
  /** Maximum audience seating capacity for this venue (used by Gastspiel financial planning). */
  maxSeats: z.number().int().min(1).max(20_000).optional(),
  overheadBoxes: overheadBoxesSchema.optional(),
  trusses: trussesSchema.optional(),
  /** Scheinwerfer on Traverse hang points (ADR 0007 hang plan). */
  hangPlan: hangPlanSchema.optional(),
  curtains: curtainsSchema.optional(),
  keepClearZones: keepClearZonesSchema.optional(),
  stageCentreline: stageCentrelineSchema.optional(),
  audienceViewpoint: audienceViewpointSchema.optional(),
  /** Material library finish (`library:<id>`) for the audience floor / venue footprint. */
  floorFinish: z.string().regex(/^library:[a-zA-Z0-9_-]+$/).max(180).optional(),
  /**
   * Construction-report sheet templates for this venue (views / crops).
   * Shared by every play adapted to the venue — not per scene layout.
   */
  reportTemplates: reportTemplatesSchema.optional(),
});
/** Saved venues may still carry the removed Startpunkt tool. Accept those keys, then drop them. */
const venueGeometryStored = venueGeometryObject.extend({
  constructionPoints: z.unknown().optional(),
  constructionMeasures: z.unknown().optional(),
});
function stripConstructionPoints(value: object) {
  const record = { ...value } as Record<string, unknown>;
  delete record.constructionPoints;
  delete record.constructionMeasures;
  return record;
}
export const venueGeometrySchema = z.codec(venueGeometryStored, venueGeometryStored, {
  decode: value => stripConstructionPoints(value) as z.input<typeof venueGeometryStored>,
  encode: value => stripConstructionPoints(value) as z.output<typeof venueGeometryStored>,
}).refine(venue => uniqueLevelIds(venue.platforms ?? [], venue.stairs ?? []), 'Platform and stair IDs must be unique')
  .refine(venue => !venue.hangPlan || hangPlanFitsTrusses(venue.hangPlan, venue.trusses ?? []), 'Hang plan fixtures must reference hang points on venue trusses');
export type VenueGeometry = z.infer<typeof venueGeometrySchema>;

/** Canonical JSON Schema for authoring VenueGeometry documents (MCP / external tools). */
export function venueGeometryJsonSchema(): Record<string, unknown> {
  const canonical = venueGeometryObject.extend({
    walls: z.array(wallFieldsSchema).max(250).optional(),
  });
  return {
    title: 'StageHarbour VenueGeometry',
    ...z.toJSONSchema(canonical, { target: 'draft-2020-12', reused: 'ref', unrepresentable: 'any' }),
  };
}
export const saveVenueSchema = z.strictObject({ venue: venueGeometrySchema });
export const saveVenueResultSchema = z.strictObject({
  venue: venueGeometrySchema, venueVersionId: z.uuid(),
  layout: layoutSchema, revision: z.number().int().nonnegative(),
});
export const createSceneSchema = z.union([
  z.strictObject({ productionName: name, venueName: name, sceneName: name, width: dimension, depth: dimension }),
  z.strictObject({ productionName: name, sceneName: name, venueVersionId: z.uuid() }),
  z.strictObject({ productionId: z.uuid(), venueVersionId: z.uuid(), sceneName: name }),
]);
export const duplicateSceneSchema = z.strictObject({ sceneName: name.optional() });
export const copySceneSchema = z.strictObject({
  productionId: z.uuid(),
  venueVersionId: z.uuid(),
  sceneName: name.optional(),
  surfaceMap: z.record(z.uuid(), z.uuid()).optional(),
});
export const captureTemplateSchema = z.strictObject({ name });
export const renameSceneSchema = z.strictObject({ name });
export const renameProductionSchema = z.strictObject({ name });
export const renameSceneTemplateSchema = z.strictObject({ name });
export const instantiateTemplateSchema = copySceneSchema;
export const templateSurfaceSchema = z.strictObject({ id: z.uuid(), label: name });
export const sceneTemplateSummarySchema = z.object({ id: z.uuid(), name });
export const sceneTemplateSchema = sceneTemplateSummarySchema.extend({
  layout: layoutSchema,
  sourceSurfaces: z.array(templateSurfaceSchema),
});
export type SceneTemplate = z.infer<typeof sceneTemplateSchema>;
export const sceneTemplateListSchema = z.array(sceneTemplateSummarySchema);
export const sceneSummarySchema = z.object({
  revision: z.number().int().nonnegative(),
  id: z.uuid(), name, productionName: name, venueName: name,
  productionId: z.uuid(), venueId: z.uuid(), venueVersionId: z.uuid(),
  venueUpdateAvailable: z.boolean().optional(),
  lease: leaseHolderSchema.nullable(),
  preview: z.object({
    width: dimension, depth: dimension,
    walls: z.array(z.object({ corners: z.array(z.object({ x: z.number(), y: z.number() })).min(3).max(8) })).max(250),
    platforms: z.array(z.object({ outline: z.array(z.object({ x: z.number(), y: z.number() })).min(3).max(32) })).max(50),
  }).optional(),
});
export const sceneSchema = sceneSummarySchema.extend({
  venue: venueGeometrySchema,
  layout: layoutSchema,
});
export type Scene = z.infer<typeof sceneSchema>;
export const sceneListSchema = z.array(sceneSummarySchema);
export const saveLayoutSchema = z.strictObject({ revision: z.number().int().nonnegative(), layout: layoutSchema });
export const applyVenueResultSchema = sceneSchema.extend({
  unresolvedSupport: z.array(placementDiagnosticSchema),
  warnings: z.array(z.union([overheadWarningSchema, keepClearWarningSchema])),
  unresolvedWarnings: z.array(keepClearWarningSchema),
});

export function newWall(id: string, x: number, y: number): Wall {
  return { id, label: 'Wand', x, y, rotation: 0, width: 1200, height: 2400, thickness: 28, supportingSurfaceId: AUDIENCE_FLOOR_ID };
}

/** Build a permanent wall from two plan points (click start → click end), with 15° angle snap. */
export function wallFromDrawnSegment(
  id: string,
  start: { x: number; y: number },
  end: { x: number; y: number },
  options?: {
    bypass?: boolean;
    type?: { id: string; name: string; width: number; height: number; thickness: number };
  },
): Wall | undefined {
  const segment = snapDrawSegment(start, end, { bypass: options?.bypass });
  const type = options?.type;
  if (type) {
    const rad = segment.rotation * Math.PI / 180;
    const mid = {
      x: start.x + Math.cos(rad) * type.width / 2,
      y: start.y + Math.sin(rad) * type.width / 2,
    };
    return {
      ...newWall(id, mid.x, mid.y),
      typeId: type.id,
      label: type.name,
      width: type.width,
      height: type.height,
      thickness: type.thickness,
      rotation: segment.rotation,
    };
  }
  if (!(segment.length >= 1)) return undefined;
  return {
    ...newWall(id, (start.x + segment.end.x) / 2, (start.y + segment.end.y) / 2),
    width: Math.max(1, Math.round(segment.length)),
    rotation: segment.rotation,
  };
}
export function newBrace(id: string, x: number, y: number): Brace {
  return {
    id, label: 'Stütze', x, y, rotation: 0,
    footprintWidth: EXAMPLE_BRACE_FOOTPRINT_WIDTH,
    footprintDepth: EXAMPLE_BRACE_FOOTPRINT_DEPTH,
    height: EXAMPLE_BRACE_HEIGHT,
    supportingSurfaceId: AUDIENCE_FLOOR_ID,
  };
}

// Re-export plan helpers from a cycle-free module (overlap/snapping must not import layout for these).
export { wallCorners, openingCorners } from './wallPlan.js';
