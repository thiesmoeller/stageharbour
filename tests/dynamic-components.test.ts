import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  STARTER_CONTEXT,
  STARTER_MATERIALS,
  STARTER_PARTS,
  STARTER_SCENERY_HINGE,
  STARTER_SLIDING_WINDOW,
  STARTER_TABLE,
  STARTER_WALL,
  applyDynamicMotion,
  drawClosedOutline,
  emptyGeometryDocument,
  extrudeFace,
  isHingeConnectable,
  resolvePart,
  validateDefinition,
  type PartDefinition,
} from '../src/shared/parts/index.js';
import { DEFAULT_JOINT_HARDWARE, jointSchema } from '../src/shared/layout.js';
import { createLayoutPartIndex, resolveLayoutObjectDetails } from '../src/shared/layoutObjects.js';
import { sceneLists } from '../src/shared/partLists.js';
import { snapObjectConnectors } from '../src/shared/snapping.js';

function makeGeometryDoorPart(): { part: PartDefinition; leafId: string } {
  const floor = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, u: { x: 1, y: 0, z: 0 } };
  const drawn = drawClosedOutline(emptyGeometryDocument(), {
    plane: floor,
    points: [
      { x: 0, y: 0, z: 0 },
      { x: 800, y: 0, z: 0 },
      { x: 800, y: 0, z: 40 },
      { x: 0, y: 0, z: 40 },
    ],
  });
  assert.equal(drawn.ok, true);
  const extruded = extrudeFace(drawn.document, drawn.faceId!, 2000);
  assert.equal(extruded.ok, true);
  const leafId = extruded.document.bodies[0]!.id;
  const part: PartDefinition = {
    id: '00000000-0000-4000-8000-000000009901',
    revision: 1,
    name: 'Eigene Schiebetür',
    category: 'Eigene Bauteile',
    parameters: [],
    bodies: [],
    geometry: extruded.document,
    traits: { stock: 'none' },
  };
  return { part, leafId };
}

describe('Generic dynamic components', () => {
  it('STARTER_SLIDING_WINDOW validates and slides its sash cleanly with open state', () => {
    const check = validateDefinition(STARTER_SLIDING_WINDOW, STARTER_CONTEXT);
    assert.equal(check.ok, true, check.issues.map(i => i.message).join('; '));

    const closed = resolvePart(STARTER_SLIDING_WINDOW, { state: { open: 0 } }, STARTER_CONTEXT);
    const opened = resolvePart(STARTER_SLIDING_WINDOW, { state: { open: 100 } }, STARTER_CONTEXT);
    const closedSash = closed.solids.find(s => s.body === 'fluegel');
    const openedSash = opened.solids.find(s => s.body === 'fluegel');
    assert.ok(closedSash?.kind === 'box' && openedSash?.kind === 'box');
    // Default B=1200, frame=40 -> sashB = (1200-80)/2 = 560mm slide along +X
    const dx = openedSash.center.x - closedSash.center.x;
    assert.ok(Math.abs(dx - 560) < 1e-3, `expected +560mm slide, got ${dx}`);
  });

  it('applyDynamicMotion wraps a geometry body into a sliding group and resolves placementMesh at open=0 vs open=100', () => {
    const { part, leafId } = makeGeometryDoorPart();
    const res = applyDynamicMotion(part, undefined, { kind: 'body', key: leafId }, {
      kind: 'slide',
      axis: 'x',
      distanceMm: 700,
    });
    assert.equal(res.ok, true, res.ok ? '' : res.message);
    assert.equal(res.target.kind, 'child');
    assert.equal(res.parameterKey, 'open');

    const closed = resolvePart(res.definition, { state: { open: 0 } }, STARTER_CONTEXT);
    const opened = resolvePart(res.definition, { state: { open: 100 } }, STARTER_CONTEXT);
    assert.ok(closed.placementMesh && opened.placementMesh);
    assert.equal(closed.placementMesh.positions.length, opened.placementMesh.positions.length);
    const dx = opened.placementMesh.positions[0]! - closed.placementMesh.positions[0]!;
    assert.ok(Math.abs(dx - 700) < 1e-2, `expected +700mm translation, got ${dx}`);
  });

  it('applyDynamicMotion wraps a geometry body into a hinged swing group and rotates placementMesh about pivot', () => {
    const { part, leafId } = makeGeometryDoorPart();
    const res = applyDynamicMotion(part, undefined, { kind: 'body', key: leafId }, {
      kind: 'swing',
      axis: 'y',
      angleDeg: 90,
      pivot: 'left',
    });
    assert.equal(res.ok, true, res.ok ? '' : res.message);

    const closed = resolvePart(res.definition, { state: { open: 0 } }, STARTER_CONTEXT);
    const opened = resolvePart(res.definition, { state: { open: 100 } }, STARTER_CONTEXT);
    assert.ok(closed.placementMesh && opened.placementMesh);
    // At 0°: X spans ~800mm, Z spans ~40mm. At 90° around Y: X spans ~40mm, Z spans ~800mm!
    const closedSpanX = closed.bounds.max.x - closed.bounds.min.x;
    const openedSpanX = opened.bounds.max.x - opened.bounds.min.x;
    const openedSpanZ = opened.bounds.max.z - opened.bounds.min.z;
    assert.ok(Math.abs(closedSpanX - 800) < 1, `expected closed X span ~800, got ${closedSpanX}`);
    assert.ok(Math.abs(openedSpanX - 40) < 1, `expected opened X span ~40, got ${openedSpanX}`);
    assert.ok(Math.abs(openedSpanZ - 800) < 1, `expected opened Z span ~800, got ${openedSpanZ}`);
  });

  it('applyDynamicMotion toggle hides and shows an element via a state toggle parameter', () => {
    const { part, leafId } = makeGeometryDoorPart();
    const res = applyDynamicMotion(part, undefined, { kind: 'body', key: leafId }, { kind: 'toggle' });
    assert.equal(res.ok, true, res.ok ? '' : res.message);
    const shown = resolvePart(res.definition, { state: { [res.parameterKey]: 1 } }, STARTER_CONTEXT);
    const hidden = resolvePart(res.definition, { state: { [res.parameterKey]: 0 } }, STARTER_CONTEXT);
    assert.ok((shown.placementMesh?.indices.length ?? 0) > 0);
    assert.equal(hidden.placementMesh?.indices.length ?? 0, 0);
  });

  it('STARTER_SCENERY_HINGE validates all four Würth DIN 56923 variants and counts as default joint hardware', () => {
    const check = validateDefinition(STARTER_SCENERY_HINGE, STARTER_CONTEXT);
    assert.equal(check.ok, true, check.issues.map(i => i.message).join('; '));
    assert.equal(STARTER_SCENERY_HINGE.variants?.length, 4);

    const flat = resolvePart(STARTER_SCENERY_HINGE, { variant: '70x55-2', state: { open: 0 } }, STARTER_CONTEXT);
    const folded = resolvePart(STARTER_SCENERY_HINGE, { variant: '70x55-2', state: { open: 90 } }, STARTER_CONTEXT);
    assert.equal(flat.hardware.length, 1);
    assert.equal(flat.hardware[0]!.material, DEFAULT_JOINT_HARDWARE);
    assert.equal(flat.hardware[0]!.quantity, 1);
    assert.ok(folded.bounds.max.z - folded.bounds.min.z > flat.bounds.max.z - flat.bounds.min.z);

    // Default joint schema accepts plain joints and explicit hinge variants, and sceneLists counts 2 hinges per joint.
    const joint = jointSchema.parse({
      id: '00000000-0000-4000-8000-000000000099',
      a: { object: '00000000-0000-4000-8000-000000000001', connector: 'rechts' },
      b: { object: '00000000-0000-4000-8000-000000000002', connector: 'links' },
    });
    const lists = sceneLists({ objects: [], context: STARTER_CONTEXT, joints: [joint] });
    const hingeRow = lists.hardware.find(row => row.material === DEFAULT_JOINT_HARDWARE);
    assert.ok(hingeRow, 'expected Kulissenscharnier DIN 56923 hardware row');
    assert.equal(hingeRow.quantity, 2);
    assert.ok(hingeRow.weightKg > 0.2);
    assert.equal(STARTER_SCENERY_HINGE.connectors?.length, 2);
  });

  it('traits.hingeConnectable controls hinge connectivity and blocks hinge-edge snapping when false', () => {
    assert.equal(isHingeConnectable(STARTER_WALL), true);
    assert.equal(isHingeConnectable(STARTER_SCENERY_HINGE), true);
    assert.equal(isHingeConnectable(STARTER_TABLE), false);

    const connectableTable: PartDefinition = {
      ...STARTER_TABLE,
      traits: { ...STARTER_TABLE.traits, hingeConnectable: true },
    };
    assert.equal(isHingeConnectable(connectableTable), true);
    assert.equal(resolvePart(connectableTable, {}, STARTER_CONTEXT).hingeConnectable, true);

    const nonConnectableWall: PartDefinition = {
      ...STARTER_WALL,
      id: '5a17e9a0-0000-4000-8000-000000000098',
      traits: { ...STARTER_WALL.traits, hingeConnectable: false },
    };
    assert.equal(isHingeConnectable(nonConnectableWall), false);
    assert.equal(resolvePart(nonConnectableWall, {}, STARTER_CONTEXT).hingeConnectable, false);

    const index = createLayoutPartIndex({
      parts: [...STARTER_PARTS, nonConnectableWall],
      materials: STARTER_MATERIALS,
    });
    const layout = {
      schemaVersion: 2 as const,
      objects: [
        {
          id: '00000000-0000-4000-8000-000000000101',
          label: 'Wand A',
          part: { id: STARTER_WALL.id, revision: STARTER_WALL.revision },
          variant: 'glatt',
          x: 0, y: 0, rotation: 0,
        },
        {
          id: '00000000-0000-4000-8000-000000000102',
          label: 'Wand B (ohne Scharnier)',
          part: { id: nonConnectableWall.id, revision: nonConnectableWall.revision },
          variant: 'glatt',
          x: 1020, y: 0, rotation: 0,
        },
      ],
      joints: [],
    };
    const resolved = resolveLayoutObjectDetails(layout, index).objects;
    const snap = snapObjectConnectors(resolved[1]!, [resolved[0]!]);
    assert.equal(snap.connection, undefined, 'non-hinge-connectable part must not mate on hinge-edge connectors');
  });
});
