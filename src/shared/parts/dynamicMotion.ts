import { inlineGroup, type PartBody, type PartChild, type PartDefinition, type PartParameter } from './definition.js';
import type { Formula } from './formula.js';
import { makeGroup } from './grouping.js';
import { bodyBounds } from './modelGeometry/edit.js';
import type { ResolvedPart } from './resolve.js';

export type MotionAxis = 'x' | 'y' | 'z';
export type PivotPreset = 'center' | 'left' | 'right' | 'top' | 'bottom' | 'front' | 'back';

export type DynamicMotionSpec =
  | {
      kind: 'swing';
      axis: MotionAxis;
      /** Angle in degrees at 100% open (negative reverses swing direction). */
      angleDeg: number;
      /** Hinge edge/point preset in local bounds, or explicit [x, y, z] in mm. */
      pivot?: PivotPreset | [number, number, number];
      parameterKey?: string;
      parameterLabel?: string;
    }
  | {
      kind: 'slide';
      axis: MotionAxis;
      /** Travel distance in millimetres at 100% open (negative slides opposite). */
      distanceMm: number;
      parameterKey?: string;
      parameterLabel?: string;
    }
  | {
      kind: 'toggle';
      /** When true, visible when toggle is 0 (Off) instead of 1 (On). */
      inverted?: boolean;
      parameterKey?: string;
      parameterLabel?: string;
    };

export type DynamicMotionTarget = { kind: 'body' | 'child'; key: string };

export type DynamicMotionResult =
  | {
      ok: true;
      definition: PartDefinition;
      parameterKey: string;
      target: DynamicMotionTarget;
    }
  | { ok: false; message: string };

const AXIS_INDEX: Record<MotionAxis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };

function roundMm(value: number): number {
  const r = Math.round(value * 100) / 100;
  return r === 0 ? 0 : r;
}

function uniqueParamKey(definition: PartDefinition, base: string): string {
  const taken = new Set([
    ...definition.parameters.map(p => p.key),
    ...(definition.derived ?? []).map(d => d.key),
  ]);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function ensureStateParameter(
  definition: PartDefinition,
  kind: 'percent' | 'toggle',
  requestedKey?: string,
  requestedLabel?: string,
): { parameters: PartParameter[]; key: string } {
  const existing = requestedKey
    ? definition.parameters.find(p => p.key === requestedKey && p.scope === 'state')
    : undefined;
  if (existing) return { parameters: definition.parameters, key: existing.key };

  const key = uniqueParamKey(definition, requestedKey ?? (kind === 'toggle' ? 'visible' : 'open'));
  const param: PartParameter = kind === 'toggle'
    ? {
        key,
        label: requestedLabel ?? 'Sichtbar',
        type: 'toggle',
        default: 1,
        scope: 'state',
      }
    : {
        key,
        label: requestedLabel ?? 'Öffnung',
        type: 'percent',
        default: 0,
        scope: 'state',
        range: { min: 0, max: 100, step: 1 },
      };
  return { parameters: [...definition.parameters, param], key };
}

function addOffsetFormula(base: Formula, expr: string): Formula {
  if (typeof base === 'number') {
    const b = roundMm(base);
    if (b === 0) return expr;
    return `${b} + ${expr}`;
  }
  return `(${base}) + ${expr}`;
}

function computePivot(
  preset: PivotPreset | [number, number, number] | undefined,
  localBounds: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | undefined,
): [number, number, number] {
  if (Array.isArray(preset)) return [roundMm(preset[0]), roundMm(preset[1]), roundMm(preset[2])];
  if (!localBounds || !preset || preset === 'center') return [0, 0, 0];
  const { min, max } = localBounds;
  const cx = (min.x + max.x) / 2;
  const cy = (min.y + max.y) / 2;
  const cz = (min.z + max.z) / 2;
  switch (preset) {
    case 'left': return [roundMm(min.x), roundMm(cy), roundMm(cz)];
    case 'right': return [roundMm(max.x), roundMm(cy), roundMm(cz)];
    case 'bottom': return [roundMm(cx), roundMm(min.y), roundMm(cz)];
    case 'top': return [roundMm(cx), roundMm(max.y), roundMm(cz)];
    case 'front': return [roundMm(cx), roundMm(cy), roundMm(max.z)];
    case 'back': return [roundMm(cx), roundMm(cy), roundMm(min.z)];
  }
}

/**
 * Attach generic dynamic motion (swing, slide, or visibility toggle) driven by a
 * `scope: 'state'` parameter to any body, inline group, child part, or geometry body.
 * Geometry bodies are automatically wrapped into a movable inline `PartChild` group.
 */
export function applyDynamicMotion(
  source: PartDefinition,
  resolved: Pick<ResolvedPart, 'derived' | 'solids'> | undefined,
  target: DynamicMotionTarget,
  spec: DynamicMotionSpec,
): DynamicMotionResult {
  let definition = structuredClone(source);
  let activeTarget: DynamicMotionTarget = { ...target };
  let localBounds: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | undefined;

  // If targeting a geometry body in an editable-geometry part, wrap it into an inline PartChild group
  // so it gets full parametric transform (at, pivot, rotation, when) while keeping its B-rep mesh.
  const isGeomBody = activeTarget.kind === 'body'
    && !!definition.geometry?.bodies.some(b => b.id === activeTarget.key)
    && !definition.bodies.some(b => b.key === activeTarget.key);

  if (isGeomBody && definition.geometry) {
    const geomBody = definition.geometry.bodies.find(b => b.id === activeTarget.key)!;
    const rawBounds = bodyBounds(definition.geometry, geomBody);
    const grouped = makeGroup(definition, { derived: resolved?.derived ?? {} }, [activeTarget.key], {
      id: `dyn-${activeTarget.key}-${Date.now().toString(36)}`,
      name: spec.kind === 'swing' ? 'Schwenkflügel' : spec.kind === 'slide' ? 'Schiebeflügel' : 'Schaltteil',
    });
    if (!grouped.ok) return { ok: false, message: grouped.message };
    definition = grouped.parent;
    activeTarget = { kind: 'child', key: grouped.childKey };
    if (rawBounds) {
      const cx = (rawBounds.min.x + rawBounds.max.x) / 2;
      const cy = (rawBounds.min.y + rawBounds.max.y) / 2;
      const cz = (rawBounds.min.z + rawBounds.max.z) / 2;
      localBounds = {
        min: { x: rawBounds.min.x - cx, y: rawBounds.min.y - cy, z: rawBounds.min.z - cz },
        max: { x: rawBounds.max.x - cx, y: rawBounds.max.y - cy, z: rawBounds.max.z - cz },
      };
    }
  } else if (activeTarget.kind === 'body') {
    const solid = resolved?.solids.find(s => s.path.length === 0 && s.body === activeTarget.key);
    if (solid && (solid.kind === 'box' || solid.kind === 'beam')) {
      localBounds = {
        min: { x: -solid.size.x / 2, y: -solid.size.y / 2, z: -solid.size.z / 2 },
        max: { x: solid.size.x / 2, y: solid.size.y / 2, z: solid.size.z / 2 },
      };
    }
  } else if (activeTarget.kind === 'child') {
    const child = (definition.children ?? []).find(c => c.key === activeTarget.key);
    const geom = child ? inlineGroup(child)?.geometry : undefined;
    if (geom && geom.bodies.length) {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const v of geom.vertices) {
        if (v.position.x < minX) minX = v.position.x; if (v.position.x > maxX) maxX = v.position.x;
        if (v.position.y < minY) minY = v.position.y; if (v.position.y > maxY) maxY = v.position.y;
        if (v.position.z < minZ) minZ = v.position.z; if (v.position.z > maxZ) maxZ = v.position.z;
      }
      if (Number.isFinite(minX)) localBounds = { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } };
    }
  }

  const element: PartBody | PartChild | undefined = activeTarget.kind === 'body'
    ? definition.bodies.find(b => b.key === activeTarget.key)
    : (definition.children ?? []).find(c => c.key === activeTarget.key);
  if (!element) return { ok: false, message: 'Ausgewähltes Element wurde nicht gefunden.' };

  if (spec.kind === 'toggle') {
    const { parameters, key } = ensureStateParameter(definition, 'toggle', spec.parameterKey, spec.parameterLabel ?? 'Sichtbar');
    definition.parameters = parameters;
    element.when = spec.inverted ? `${key} == 0` : key;
    return { ok: true, definition, parameterKey: key, target: activeTarget };
  }

  if (spec.kind === 'swing') {
    if ('kind' in element && element.kind === 'beam') {
      return { ok: false, message: 'Profile bitte zuerst gruppieren, um sie um einen Drehpunkt zu schwenken.' };
    }
    const { parameters, key } = ensureStateParameter(definition, 'percent', spec.parameterKey, spec.parameterLabel ?? 'Öffnung');
    definition.parameters = parameters;
    const axisIdx = AXIS_INDEX[spec.axis];
    const rot: [Formula, Formula, Formula] = element.rotation ? [...element.rotation] : [0, 0, 0];
    const factor = roundMm(spec.angleDeg / 100);
    rot[axisIdx] = `${key} * ${factor}`;
    element.rotation = rot;
    element.pivot = computePivot(spec.pivot, localBounds);
    return { ok: true, definition, parameterKey: key, target: activeTarget };
  }

  // spec.kind === 'slide'
  if ('kind' in element && element.kind === 'beam') {
    return { ok: false, message: 'Profile bitte zuerst gruppieren, um sie dynamisch zu verschieben.' };
  }
  const { parameters, key } = ensureStateParameter(definition, 'percent', spec.parameterKey, spec.parameterLabel ?? 'Öffnung');
  definition.parameters = parameters;
  const axisIdx = AXIS_INDEX[spec.axis];
  const at: [Formula, Formula, Formula] = element.at ? [...element.at] : [0, 0, 0];
  const dist = roundMm(spec.distanceMm);
  at[axisIdx] = addOffsetFormula(at[axisIdx]!, `${key} / 100 * ${dist}`);
  element.at = at;
  return { ok: true, definition, parameterKey: key, target: activeTarget };
}
