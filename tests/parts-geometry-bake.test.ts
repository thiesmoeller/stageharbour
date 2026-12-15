import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPartContext, type PartDefinition } from '../src/shared/parts/definition.js';
import { buildPartGeometry } from '../src/shared/parts/geometry.js';
import { QUAT_IDENTITY, boundsOf } from '../src/shared/parts/math.js';
import {
  bakeResolvedSolidsToGeometry,
  bodyBounds,
  documentValid,
  placementOf,
} from '../src/shared/parts/modelGeometry/index.js';
import { resolvePart, solidVertices, type ResolvedSolid } from '../src/shared/parts/resolve.js';
import { fixtureId } from './helpers/partsFixtures.js';

const baseSolid = {
  id: 'body',
  path: [] as string[],
  body: 'body',
  index: [] as number[],
  part: { id: fixtureId(1501), revision: 1 },
  material: 'birch-12',
};

function approxBounds(
  actual: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } },
  expected: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } },
  tol = 1e-3,
) {
  for (const axis of ['x', 'y', 'z'] as const) {
    assert.ok(Math.abs(actual.min[axis] - expected.min[axis]) <= tol, `min.${axis}`);
    assert.ok(Math.abs(actual.max[axis] - expected.max[axis]) <= tol, `max.${axis}`);
  }
}

test('bakeResolvedSolidsToGeometry: box round-trip bounds', () => {
  const solid: ResolvedSolid = {
    ...baseSolid,
    kind: 'box',
    center: { x: 100, y: 50, z: -20 },
    size: { x: 200, y: 100, z: 40 },
    rotation: { ...QUAT_IDENTITY },
  };
  const doc = bakeResolvedSolidsToGeometry([solid]);
  assert.equal(documentValid(doc).ok, true);
  assert.equal(doc.bodies.length, 1);
  assert.equal(doc.vertices.length, 8);
  assert.equal(doc.edges.length, 12);
  assert.equal(doc.faces.length, 6);
  assert.equal(doc.bodies[0]!.material, 'birch-12');
  approxBounds(bodyBounds(doc, doc.bodies[0]!), boundsOf(solidVertices(solid)));
  approxBounds(placementOf(doc).bounds, boundsOf(solidVertices(solid)));
});

test('bakeResolvedSolidsToGeometry: beam as oriented box', () => {
  const solid: ResolvedSolid = {
    ...baseSolid,
    id: 'beam',
    body: 'beam',
    kind: 'beam',
    center: { x: 0, y: 500, z: 0 },
    size: { x: 40, y: 1000, z: 40 },
    rotation: { ...QUAT_IDENTITY },
    from: { x: 0, y: 0, z: 0 },
    to: { x: 0, y: 1000, z: 0 },
    length: 1000,
  };
  const doc = bakeResolvedSolidsToGeometry([solid]);
  assert.equal(documentValid(doc).ok, true);
  assert.equal(doc.bodies.length, 1);
  assert.equal(doc.faces.length, 6);
  approxBounds(bodyBounds(doc, doc.bodies[0]!), {
    min: { x: -20, y: 0, z: -20 },
    max: { x: 20, y: 1000, z: 20 },
  });
});

test('bakeResolvedSolidsToGeometry: sheet extrudes outline by thickness', () => {
  // Identity: outline in XY, thickness along +Z (part-local).
  const solid: ResolvedSolid = {
    ...baseSolid,
    id: 'sheet',
    body: 'sheet',
    kind: 'sheet',
    origin: { x: -250, y: 0, z: 0 },
    rotation: { ...QUAT_IDENTITY },
    thickness: 18,
    outline: [
      { x: 0, y: 0 },
      { x: 500, y: 0 },
      { x: 500, y: 300 },
      { x: 0, y: 300 },
    ],
    holes: [],
    openings: [],
    blank: { width: 500, height: 300 },
    netAreaMm2: 500 * 300,
    grossAreaMm2: 500 * 300,
  };
  const doc = bakeResolvedSolidsToGeometry([solid]);
  assert.equal(documentValid(doc).ok, true);
  assert.equal(doc.bodies.length, 1);
  // 4 outline verts × 2 rings; 4 bottom + 4 top + 4 upright edges; 2 caps + 4 sides
  assert.equal(doc.vertices.length, 8);
  assert.equal(doc.edges.length, 12);
  assert.equal(doc.faces.length, 6);
  approxBounds(bodyBounds(doc, doc.bodies[0]!), boundsOf(solidVertices(solid)));
});

test('STARTER_DECK variants bake plate+frame geometry at the reference height', async () => {
  const { DECK_GEOMETRY_BAKE_HEIGHT_MM } = await import('../src/shared/parts/starter/bakePodeste.js');
  const { STARTER_CONTEXT, STARTER_DECK } = await import('../src/shared/parts/starter/index.js');
  for (const variant of STARTER_DECK.variants ?? []) {
    assert.ok(variant.geometry, variant.key);
    assert.equal(documentValid(variant.geometry).ok, true);
    const baked = placementOf(variant.geometry);
    assert.ok(baked.triangleCount > 0, variant.key);
    assertClose(baked.bounds.max.y, DECK_GEOMETRY_BAKE_HEIGHT_MM, `${variant.key} bake top`);
    const resolved = resolvePart(STARTER_DECK, { variant: variant.key, values: { H: DECK_GEOMETRY_BAKE_HEIGHT_MM } }, STARTER_CONTEXT);
    assert.ok(resolved.placementMesh);
    assertClose(resolved.bounds.max.y, DECK_GEOMETRY_BAKE_HEIGHT_MM, `${variant.key} resolve top`);
  }
});

function assertClose(actual: number, expected: number, message?: string, tol = 1e-3) {
  assert.ok(Math.abs(actual - expected) <= tol, `${message ?? 'value'}: ${actual} is not ${expected}`);
}

test('resolve prefers variant.geometry over definition.geometry for placementMesh', () => {
  const small = bakeResolvedSolidsToGeometry([{
    ...baseSolid,
    kind: 'box',
    center: { x: 0, y: 50, z: 0 },
    size: { x: 100, y: 100, z: 100 },
    rotation: { ...QUAT_IDENTITY },
  }]);
  const large = bakeResolvedSolidsToGeometry([{
    ...baseSolid,
    kind: 'box',
    center: { x: 0, y: 200, z: 0 },
    size: { x: 400, y: 400, z: 400 },
    rotation: { ...QUAT_IDENTITY },
  }]);
  const definition: PartDefinition = {
    id: fixtureId(1502),
    revision: 1,
    name: 'Varianten-Kiste',
    category: 'Test',
    parameters: [
      { key: 'S', label: 'Größe', type: 'count', default: 1, scope: 'variant', values: [1, 2], valueLabels: ['klein', 'groß'] },
    ],
    variants: [
      { key: 'klein', label: 'Klein', values: { S: 1 }, geometry: small },
      { key: 'gross', label: 'Groß', values: { S: 2 }, geometry: large },
    ],
    bodies: [],
    geometry: small,
    traits: { stock: 'none' },
  };
  const context = createPartContext({ materials: [] });
  const klein = resolvePart(definition, { variant: 'klein' }, context);
  const gross = resolvePart(definition, { variant: 'gross' }, context);
  assert.ok(klein.placementMesh);
  assert.ok(gross.placementMesh);
  assert.ok(gross.bounds.max.y - gross.bounds.min.y > klein.bounds.max.y - klein.bounds.min.y + 200);
  assert.ok(Math.abs(klein.bounds.max.x - 50) < 1);
  assert.ok(Math.abs(gross.bounds.max.x - 200) < 1);
});

test('buildPartGeometry keeps child solids when placementMesh is set', () => {
  const parentBox: ResolvedSolid = {
    ...baseSolid,
    kind: 'box',
    center: { x: 0, y: 9, z: 0 },
    size: { x: 1000, y: 18, z: 500 },
    rotation: { ...QUAT_IDENTITY },
  };
  const childLeg: ResolvedSolid = {
    ...baseSolid,
    id: 'fuss[0]/rohr',
    path: ['fuss[0]'],
    body: 'rohr',
    kind: 'box',
    material: 'steckfuss-rohr-50',
    center: { x: -450, y: -400, z: -200 },
    size: { x: 50, y: 800, z: 50 },
    rotation: { ...QUAT_IDENTITY },
  };
  const authored = placementOf(bakeResolvedSolidsToGeometry([parentBox]));
  assert.ok(authored.triangleCount > 0);

  const dropped = buildPartGeometry({
    solids: [parentBox, childLeg],
    faces: [],
    placementMesh: authored.mesh,
  });
  // Authored mesh (parent) + child leg mesh must both contribute vertices.
  const authoredOnly = buildPartGeometry({
    solids: [parentBox],
    faces: [],
    placementMesh: authored.mesh,
  });
  const childOnly = buildPartGeometry({ solids: [childLeg], faces: [] });
  assert.equal(
    dropped.geometry.getAttribute('position').count,
    authoredOnly.geometry.getAttribute('position').count + childOnly.geometry.getAttribute('position').count,
  );
  // Authored mesh carries the parent's baked stock material (`birch-12`) and per-face keys,
  // while child solids contribute their own materials (`steckfuss-rohr-50`) without duplicating parent vertices.
  assert.ok(dropped.slots.some(slot => slot.material === 'birch-12' && slot.face?.startsWith('face/')));
  assert.ok(dropped.slots.some(slot => slot.material === 'steckfuss-rohr-50'));
  assert.equal(dropped.slots.filter(slot => slot.material === 'geometry').length, 0);
});
