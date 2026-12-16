import type { PartDefinition } from '../../shared/parts/definition.js';
import {
  add, dot, normalize, pointInPolygon, polygonArea, quatAxes, scale, sub, type Vec2, type Vec3,
} from '../../shared/parts/math.js';
import type { ResolvedPart, ResolvedSheet, ResolvedSolid } from '../../shared/parts/resolve.js';
import {
  openingParameterKeys, openingVariantCondition, removeOpening, upsertOpening, type OpeningInput,
} from '../../shared/parts/openingParams.js';
import { removeBody, uniqueKey } from './draft.js';

/**
 * Sheet holes written by Drücken/Ziehen. Coordinates are the sheet's (u, v), +v up.
 * Door, window and arch holes already stored on a plate stay in the definition.
 */

export type Box = { x: number; y: number; width: number; height: number };

const OPENING_KEY_BASE = 'oeffnung';

/** A key for a new opening that collides with no hole, parameter or parameter group of the part. */
export function newOpeningKey(definition: PartDefinition, bodyKey: string): string {
  const body = definition.bodies.find(candidate => candidate.key === bodyKey);
  const holes = body?.kind === 'sheet' ? (body.holes ?? []).map(hole => hole.key) : [];
  const names = new Set([
    ...definition.parameters.map(parameter => parameter.key), ...(definition.derived ?? []).map(item => item.key),
  ]);
  const taken = [...holes];
  for (let guard = 0; guard < 500; guard++) {
    const key = uniqueKey(OPENING_KEY_BASE, taken);
    if (!Object.values(openingParameterKeys(key)).some(name => names.has(name))) return key;
    taken.push(key);
  }
  return uniqueKey(OPENING_KEY_BASE, taken);
}

export type OpeningGeometry =
  | { shape: 'rect' | 'arch'; box: Box }
  | { shape: 'polygon'; points: readonly Vec2[] };

export function openingInput(key: string, geometry: OpeningGeometry, when?: OpeningInput['when']): OpeningInput {
  if (geometry.shape === 'polygon') {
    return { shape: 'polygon', key, points: geometry.points.map(point => [point.x, point.y] as const), ...(when === undefined ? {} : { when }) };
  }
  const { box } = geometry;
  return {
    shape: geometry.shape, key, left: box.x, sill: box.y, width: box.width, height: box.height,
    ...(when === undefined ? {} : { when }),
  };
}

function pinOpeningRanges(definition: PartDefinition, holeKey: string): PartDefinition {
  const names = new Set(Object.values(openingParameterKeys(holeKey)));
  return {
    ...definition,
    parameters: definition.parameters.map(parameter =>
      names.has(parameter.key) && parameter.range ? { ...parameter, range: { min: parameter.default, max: parameter.default } } : parameter),
  };
}

/** Sheet-plane coordinates of a part-local point (origin is the sheet face origin). */
export function sheetUV(solid: Extract<ResolvedSolid, { kind: 'sheet' }>, point: Vec3): Vec2 {
  const axes = quatAxes(solid.rotation);
  const delta = sub(point, solid.origin);
  return { x: dot(delta, axes.x), y: dot(delta, axes.y) };
}

const ON_FACE_MM = 2;

/** A drawn sheet lying on a larger plate: push through `through` mm along `into` to cut a hole. */
export type OutlineOnPlate = {
  host: ResolvedSheet;
  /** Unit direction from the touched face into the plate. */
  into: Vec3;
  /** Travel along `into` that reaches the far side of the plate, including any proud outline. */
  through: number;
};

function sheetPoint(solid: ResolvedSheet, u: number, v: number, w: number): Vec3 {
  const axes = quatAxes(solid.rotation);
  return add(solid.origin, add(scale(axes.x, u), add(scale(axes.y, v), scale(axes.z, w))));
}

function loopCentroid(points: readonly Vec2[]): Vec2 {
  let x = 0;
  let y = 0;
  for (const point of points) { x += point.x; y += point.y; }
  return { x: x / points.length, y: y / points.length };
}

/**
 * A sheet outline drawn on another sheet's front or back. The host is the largest plate whose
 * face the outline actually touches and whose blank contains the outline. Absent when the sheet
 * is free-standing.
 */
export function outlineOnPlate(resolved: ResolvedPart, outline: ResolvedSheet): OutlineOnPlate | undefined {
  if (outline.path.length > 0 || outline.outline.length < 3) return undefined;
  const mid = loopCentroid(outline.outline);
  const front = sheetPoint(outline, mid.x, mid.y, 0);
  const back = sheetPoint(outline, mid.x, mid.y, outline.thickness);
  const outlineArea = Math.abs(polygonArea(outline.outline));
  let best: OutlineOnPlate | undefined;
  let bestArea = outlineArea;
  for (const solid of resolved.solids) {
    if (solid.kind !== 'sheet' || solid.body === outline.body || solid.path.length > 0 || solid.outline.length < 3) continue;
    const area = Math.abs(polygonArea(solid.outline));
    if (!(area > bestArea)) continue;
    const axes = quatAxes(solid.rotation);
    const along = (point: Vec3) => dot(sub(point, solid.origin), axes.z);
    const onFront = Math.abs(along(front)) <= ON_FACE_MM || Math.abs(along(back)) <= ON_FACE_MM;
    const onBack = Math.abs(along(front) - solid.thickness) <= ON_FACE_MM || Math.abs(along(back) - solid.thickness) <= ON_FACE_MM;
    if (!onFront && !onBack) continue;
    const into = onFront ? axes.z : scale(axes.z, -1);
    const plane = onFront ? 0 : solid.thickness;
    const contact = Math.abs(along(front) - plane) <= Math.abs(along(back) - plane) ? front : back;
    if (!pointInPolygon(sheetUV(solid, contact), solid.outline)) continue;
    const signed = (point: Vec3) => dot(sub(point, add(solid.origin, scale(axes.z, plane))), into);
    const proud = Math.max(0, -Math.min(signed(front), signed(back)));
    best = { host: solid, into, through: proud + solid.thickness };
    bestArea = area;
  }
  return best;
}

/**
 * Push/pull of an outline sheet. Returns a definition once the face has travelled through the
 * plate: the outline becomes a polygon hole on that plate and the outline body is removed.
 * `undefined` when this drag is not a through-cut (ordinary push/pull still applies).
 * Named variants keep the hole on the active Variante only.
 */
export function outlinePushThrough(
  definition: PartDefinition,
  resolved: ResolvedPart,
  bodyKey: string,
  axis: Vec3,
  distance: number,
  activeVariant?: string,
): { ok: true; definition: PartDefinition; key: string; hostBody: string } | { ok: false; message: string } | undefined {
  const solid = resolved.solids.find(item => item.kind === 'sheet' && item.body === bodyKey && item.path.length === 0);
  if (!solid || solid.kind !== 'sheet') return undefined;
  const placed = outlineOnPlate(resolved, solid);
  if (!placed) return undefined;
  const travel = distance * dot(normalize(axis), placed.into);
  if (travel < placed.through - 0.5) return undefined;
  const onHost = solid.outline.map(point => sheetUV(placed.host, sheetPoint(solid, point.x, point.y, 0)));
  if (onHost.length < 3 || Math.abs(polygonArea(onHost)) < 1) return { ok: false, message: 'Das Vieleck ist zu klein für ein Loch.' };
  const key = newOpeningKey(definition, placed.host.body);
  const opened = writeOpening(definition, placed.host.body, key, { shape: 'polygon', points: onHost }, activeVariant);
  const index = opened.bodies.findIndex(body => body.key === bodyKey);
  return { ok: true, key, hostBody: placed.host.body, definition: index < 0 ? opened : removeBody(opened, index) };
}

/**
 * Axis-aligned rectangle from a closed loop (Rechteck / push-through outline).
 * Irregular polygons stay literal; rectangles become parametric so B/H still validate.
 */
export function axisAlignedOpeningBox(points: readonly Vec2[], eps = 0.5): Box | undefined {
  if (points.length < 4) return undefined;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  const width = maxX - minX;
  const height = maxY - minY;
  if (!(width >= 1) || !(height >= 1)) return undefined;
  const onCorner = (point: Vec2) => (
    (Math.abs(point.x - minX) <= eps || Math.abs(point.x - maxX) <= eps)
    && (Math.abs(point.y - minY) <= eps || Math.abs(point.y - maxY) <= eps)
  );
  const onBoundary = (point: Vec2) => (
    Math.abs(point.x - minX) <= eps || Math.abs(point.x - maxX) <= eps
    || Math.abs(point.y - minY) <= eps || Math.abs(point.y - maxY) <= eps
  );
  if (!points.every(onBoundary) || points.filter(onCorner).length < 4) return undefined;
  return { x: minX, y: minY, width, height };
}

/** Writes one opening (hole formulas and parameter group) into the definition. */
export function writeOpening(
  definition: PartDefinition,
  bodyKey: string,
  key: string,
  geometry: OpeningGeometry,
  activeVariant?: string,
): PartDefinition {
  const body = definition.bodies.find(candidate => candidate.key === bodyKey);
  const existing = body?.kind === 'sheet' && body.holes?.some(hole => hole.key === key);
  const when = existing ? undefined : openingVariantCondition(definition, activeVariant);
  const rectFromPolygon = geometry.shape === 'polygon' ? axisAlignedOpeningBox(geometry.points) : undefined;
  const effective: OpeningGeometry = rectFromPolygon
    ? { shape: 'rect', box: rectFromPolygon }
    : geometry;
  const next = upsertOpening(definition, bodyKey, openingInput(key, effective, when));
  // Polygon sheet outlines cannot yet express parameter-safe inset formulas; pin rect openings.
  return effective.shape !== 'polygon' && body?.kind === 'sheet' && body.outline.shape === 'polygon'
    ? pinOpeningRanges(next, key)
    : next;
}

export function deleteOpening(definition: PartDefinition, bodyKey: string, key: string): PartDefinition {
  return removeOpening(definition, bodyKey, key);
}
