import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_JOINT_HARDWARE, DEFAULT_JOINT_HINGE_VARIANT, type Joint, type LayoutObject,
} from '../src/shared/layout.js';
import { createLayoutPartIndex, resolveLayoutObjects } from '../src/shared/layoutObjects.js';
import { hingeDimensions, hingeElevations, resolveJointPlacements } from '../src/shared/jointPlacement.js';
import { snapObjectConnectors } from '../src/shared/snapping.js';
import { sceneLists } from '../src/shared/partLists.js';
import { isHingeConnectable } from '../src/shared/parts/definition.js';
import {
  STARTER_BRACE, STARTER_BRACE_BALLAST, STARTER_LIBRARY, STARTER_PART_IDS, STARTER_TABLE, STARTER_WALL,
} from '../src/shared/parts/starter/index.js';

const index = createLayoutPartIndex(STARTER_LIBRARY);
const WALL_REF = { id: STARTER_PART_IDS.wall, revision: STARTER_WALL.revision };
const BRACE_REF = { id: STARTER_PART_IDS.brace, revision: STARTER_BRACE.revision };

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function wall(id: string, x: number, y: number, rotation = 0): LayoutObject {
  return { id, label: `Wand ${id.slice(-1)}`, part: WALL_REF, variant: 'plain', x, y, rotation };
}

function brace(id: string, x: number, y: number, rotation = 0, variant = 'standard'): LayoutObject {
  return { id, label: `Stütze ${id.slice(-1)}`, part: BRACE_REF, variant, x, y, rotation };
}

test('Stützdreieck defaults to hingeConnectable while furniture stays non-connectable', () => {
  assert.equal(isHingeConnectable(STARTER_WALL), true);
  assert.equal(isHingeConnectable(STARTER_BRACE), true);
  assert.equal(isHingeConnectable(STARTER_BRACE_BALLAST), true);
  assert.equal(isHingeConnectable(STARTER_TABLE), false);
  assert.equal(isHingeConnectable({ ...STARTER_BRACE, traits: { ...STARTER_BRACE.traits, hingeConnectable: false } }), false);
});

test('hingeElevations distributes connectors cleanly along wall and brace heights', () => {
  assert.deepEqual(hingeElevations(0, 2400, 0), []);
  assert.deepEqual(hingeElevations(0, 2400, 1), [1200]);
  assert.deepEqual(hingeElevations(0, 2400, 2), [300, 2100]);
  assert.deepEqual(hingeElevations(0, 2400, 3), [300, 1200, 2100]);
  assert.deepEqual(hingeElevations(0, 1200, 2), [180, 1020]);
});

test('resolveJointPlacements mounts inline wall-to-wall hinges on the back frame face', () => {
  const w1 = wall(uid(1), 2000, 2500, 0);
  const w2 = wall(uid(2), 3200, 2500, 0);
  const joints: Joint[] = [{
    id: uid(10),
    a: { object: w1.id, connector: 'rechts' },
    b: { object: w2.id, connector: 'links' },
    hardware: DEFAULT_JOINT_HARDWARE,
    variant: '60x90-2',
    count: 3,
  }];
  const objects = resolveLayoutObjects({ schemaVersion: 2, objects: [w1, w2], joints }, index);
  const placements = resolveJointPlacements(joints, objects);

  assert.equal(placements.length, 1);
  const [p] = placements;
  assert.equal(p!.kind, 'hinge-edge');
  assert.equal(p!.variant, '60x90-2');
  assert.equal(p!.count, 3);
  assert.deepEqual(p!.planPoint, { x: 2600, y: 2500 });
  assert.equal(p!.hinges.length, 3);
  assert.deepEqual(p!.hinges.map(h => h.position.y), [300, 1200, 2100]);
  for (const h of p!.hinges) {
    assert.equal(h.position.x, 2600);
    // Back of 33 mm wall is at z = 2516.5; knuckle sits cleanly proud on the back side.
    assert.ok(h.position.z > 2516.5 && h.position.z < 2525, `expected z behind wall back, got ${h.position.z}`);
    assert.equal(Math.round(h.leafADir.x), -1);
    assert.equal(Math.round(h.leafBDir.x), 1);
    assert.equal(h.dimensions.length, 60);
    assert.equal(h.dimensions.width, 90);
    assert.equal(h.dimensions.leafWidth, 40.5);
  }
});

test('resolveJointPlacements handles 90-degree corner wall-to-wall joints', () => {
  const w1 = wall(uid(1), 2000, 2500, 0);
  const w2 = wall(uid(2), 2600, 3100, 90);
  const joints: Joint[] = [{
    id: uid(11),
    a: { object: w1.id, connector: 'rechts' },
    b: { object: w2.id, connector: 'links' },
    hardware: DEFAULT_JOINT_HARDWARE,
    variant: DEFAULT_JOINT_HINGE_VARIANT,
    count: 2,
  }];
  const objects = resolveLayoutObjects({ schemaVersion: 2, objects: [w1, w2], joints }, index);
  const [p] = resolveJointPlacements(joints, objects);

  assert.ok(p);
  assert.equal(p.hinges.length, 2);
  const h = p.hinges[0]!;
  // Leaves should meet at ~90° along the two walls.
  const dot = h.leafADir.x * h.leafBDir.x + h.leafADir.y * h.leafBDir.y;
  assert.ok(Math.abs(dot) < 1e-6, `expected perpendicular leaves, dot=${dot}`);
  // Pin sits in the Innenwinkel, just proud of both back faces (z = 2516.5 and x = 2583.5).
  assert.ok(h.position.z > 2516.5 && h.position.z < 2523, `expected z just behind wall back, got ${h.position.z}`);
  assert.ok(h.position.x < 2583.5 && h.position.x > 2577, `expected x just behind the return, got ${h.position.x}`);
});

test('resolveJointPlacements keeps a deep wall corner hinge in the back-face crease', () => {
  const deep = wall(uid(1), 2000, 2500, 0);
  deep.values = { D: 300 };
  const thin = wall(uid(2), 2600, 3100, 90);
  const joints: Joint[] = [{
    id: uid(13),
    a: { object: deep.id, connector: 'rechts' },
    b: { object: thin.id, connector: 'links' },
    hardware: DEFAULT_JOINT_HARDWARE,
    variant: DEFAULT_JOINT_HINGE_VARIANT,
    count: 2,
  }];
  const objects = resolveLayoutObjects({ schemaVersion: 2, objects: [deep, thin], joints }, index);
  const [p] = resolveJointPlacements(joints, objects);
  assert.ok(p);
  const h = p.hinges[0]!;
  // Deep back is z = 2650, thin back is x = 2583.5. The pin clears each by a full knuckle radius
  // (4.5 mm) instead of clipping into the wall or being pushed 150 mm along the bisector.
  assert.ok(Math.abs(h.position.z - 2654.5) < 0.2, `expected z at the deep back, got ${h.position.z}`);
  assert.ok(Math.abs(h.position.x - 2579.0) < 0.2, `expected x at the thin back, got ${h.position.x}`);
  const dot = h.leafADir.x * h.leafBDir.x + h.leafADir.y * h.leafBDir.y;
  assert.ok(Math.abs(dot) < 1e-6, `expected perpendicular leaves, dot=${dot}`);
});

test('resolveJointPlacements keeps hinge leaves flush with each back face on mixed-thickness angled corners', () => {
  // 300 mm deep wall at 0° joined to a 33 mm flat rotated 45° at its right connector (x = 2600, y = 2500).
  const deep = wall(uid(1), 2000, 2500, 0);
  deep.values = { D: 300 };
  const rad = (45 * Math.PI) / 180;
  const thin = wall(uid(2), 2600 + 600 * Math.cos(rad), 2500 + 600 * Math.sin(rad), 45);
  const joints: Joint[] = [{
    id: uid(14),
    a: { object: deep.id, connector: 'rechts' },
    b: { object: thin.id, connector: 'links' },
    hardware: DEFAULT_JOINT_HARDWARE,
    variant: DEFAULT_JOINT_HINGE_VARIANT,
    count: 2,
  }];
  const objects = resolveLayoutObjects({ schemaVersion: 2, objects: [deep, thin], joints }, index);
  const [p] = resolveJointPlacements(joints, objects);
  assert.ok(p);
  const h = p.hinges[0]!;
  // Back normal of deep (rot 0°) is (0, 1); back normal of thin (rot 45°) is (-sin 45°, cos 45°).
  const dotA = h.leafADir.x * 0 + h.leafADir.y * 1;
  const dotB = h.leafBDir.x * (-Math.sin(rad)) + h.leafBDir.y * Math.cos(rad);
  assert.ok(Math.abs(dotA) < 1e-6, `deep wall leaf must lie along its back face, dot=${dotA}`);
  assert.ok(Math.abs(dotB) < 1e-6, `thin wall leaf must lie along its back face, dot=${dotB}`);
  // Knuckle must clear deep back (z = 2650) by at least full knuckle radius (4.5 mm).
  assert.ok(h.position.z >= 2650 + h.dimensions.knuckleDiameter / 2 - 0.01, `knuckle clipped deep back: z=${h.position.z}`);
});

test('flush-front thin wall against 300 mm thick wall snaps and places 2D+3D hinges in the inside back crease', () => {
  // Horizontal 300 mm Rundbogenwand: center (2000, 2500), width 1200 -> x ∈ [1400, 2600], z ∈ [2350, 2650] (front=2350, back=2650).
  const deep = wall(uid(40), 2000, 2500, 0);
  deep.values = { D: 300 };
  // Vertical 33 mm Glattwand rotated -90° (back points +X toward Rundbogenwand):
  // Flush with front z=2350 and touching left end x=1400 -> center at x = 1400 - 16.5 = 1383.5, y = 2350 + 600 = 2950.
  const thinNear = wall(uid(41), 1370, 2935, -90);
  const preSnap = resolveLayoutObjects({ schemaVersion: 2, objects: [deep, thinNear], joints: [] }, index);
  const snap = snapObjectConnectors(preSnap[1]!, [preSnap[0]!]);
  assert.ok(snap.connection, 'flush-front thin flat should snap to thick wall end');
  assert.ok(Math.abs(snap.x - 1383.5) < 0.01, `expected snapped x=1383.5, got ${snap.x}`);
  assert.ok(Math.abs(snap.y - 2950) < 0.01, `expected snapped y=2950, got ${snap.y}`);

  const thin = { ...thinNear, x: snap.x, y: snap.y };
  const joints: Joint[] = [{
    id: uid(42),
    a: { object: thin.id, connector: snap.connection.moving },
    b: { object: deep.id, connector: snap.connection.target },
    hardware: DEFAULT_JOINT_HARDWARE,
    variant: DEFAULT_JOINT_HINGE_VARIANT,
    count: 2,
  }];
  const objects = resolveLayoutObjects({ schemaVersion: 2, objects: [deep, thin], joints }, index);
  const [p] = resolveJointPlacements(joints, objects);
  assert.ok(p);
  const h = p.hinges[0]!;
  // Inside back crease: x = 1400 + 4.5 = 1404.5, z = 2650 + 4.5 = 2654.5.
  assert.ok(Math.abs(h.position.x - 1404.5) < 0.2, `expected knuckle x=1404.5, got ${h.position.x}`);
  assert.ok(Math.abs(h.position.z - 2654.5) < 0.2, `expected knuckle z=2654.5, got ${h.position.z}`);
  assert.ok(Math.abs(p.planPoint.x - 1404.5) < 0.2 && Math.abs(p.planPoint.y - 2654.5) < 0.2, '2D plan indicator sits in the back corner crease');
  // Leaves run strictly along each wall's back face (+Z on thin, +X on deep).
  assert.ok(Math.abs(h.leafADir.x) < 1e-6 && h.leafADir.y > 0.99, `expected thin leaf along +Z, got ${JSON.stringify(h.leafADir)}`);
  assert.ok(h.leafBDir.x > 0.99 && Math.abs(h.leafBDir.y) < 1e-6, `expected deep leaf along +X, got ${JSON.stringify(h.leafBDir)}`);
});

test('resolveJointPlacements places 90-degree L-hinges on wall-to-Stützdreieck joints, including offset braces', () => {
  const w = wall(uid(1), 2000, 2500, 0);
  // Stützdreieck offset 400 mm to the left of the wall centre, flush against wall back (z = 2516.5, D = 500 -> y = 2766.5).
  const b = brace(uid(2), 1600, 2766.5, 0);
  const joints: Joint[] = [{
    id: uid(12),
    a: { object: b.id, connector: 'wand' },
    b: { object: w.id, connector: 'stuetze' },
    hardware: DEFAULT_JOINT_HARDWARE,
    variant: DEFAULT_JOINT_HINGE_VARIANT,
    count: 2,
  }];
  const objects = resolveLayoutObjects({ schemaVersion: 2, objects: [w, b], joints }, index);
  const [p] = resolveJointPlacements(joints, objects);

  assert.ok(p);
  assert.equal(p.kind, 'brace-mount');
  // Contact follows the brace's wand connector (x = 1600), not the wall's midpoint (2000).
  assert.ok(Math.abs(p.planPoint.x - 1600) < 1e-6);
  assert.ok(Math.abs(p.planPoint.y - 2516.5) < 1e-6);
  assert.deepEqual(p.hinges.map(h => Math.round(h.position.y)), [180, 1020]);
  const h = p.hinges[0]!;
  // Knuckle sits at the 90° corner between wall back (z=2516.5) and Wandstiel side (x=1620).
  assert.ok(h.position.x > 1620 && h.position.x < 1626, `expected knuckle beside Wandstiel, got x=${h.position.x}`);
  assert.ok(h.position.z > 2516.5 && h.position.z < 2522, `expected knuckle behind wall back, got z=${h.position.z}`);
  const dot = h.leafADir.x * h.leafBDir.x + h.leafADir.y * h.leafBDir.y;
  assert.ok(Math.abs(dot) < 1e-6, `expected 90° L-hinge leaves, dot=${dot}`);
});

test('count=0 joints produce no 3D hinges and BOM sums wall-wall + wall-brace hinges', () => {
  const w1 = wall(uid(1), 2000, 2500, 0);
  const w2 = wall(uid(2), 3200, 2500, 0);
  const b = brace(uid(3), 2000, 2766.5, 0);
  const joints: Joint[] = [
    { id: uid(20), a: { object: w1.id, connector: 'rechts' }, b: { object: w2.id, connector: 'links' }, hardware: DEFAULT_JOINT_HARDWARE, count: 3 },
    { id: uid(21), a: { object: b.id, connector: 'wand' }, b: { object: w1.id, connector: 'stuetze' }, hardware: DEFAULT_JOINT_HARDWARE, count: 2 },
    { id: uid(22), a: { object: b.id, connector: 'wand' }, b: { object: w2.id, connector: 'stuetze' }, count: 0 },
  ];
  const objects = resolveLayoutObjects({ schemaVersion: 2, objects: [w1, w2, b], joints }, index);
  const placements = resolveJointPlacements(joints, objects);
  assert.equal(placements.length, 2);
  assert.equal(placements.reduce((sum, p) => sum + p.hinges.length, 0), 5);
  assert.deepEqual(hingeDimensions('unknown-variant'), hingeDimensions(DEFAULT_JOINT_HINGE_VARIANT));

  const lists = sceneLists({ objects, context: index.context, stock: { items: [], counts: [] }, joints });
  const hingeRow = lists.hardware.find(row => row.material === DEFAULT_JOINT_HARDWARE);
  assert.equal(hingeRow?.quantity, 5);
});

test('resolveJointPlacements mounts side-edge hinges on back-to-back walls', () => {
  // Two 1200 mm walls placed back-to-back (0° and 180°, backs touching at z = 2516.5).
  const w1 = wall(uid(30), 2000, 2500, 0);
  const w2 = wall(uid(31), 2000, 2533, 180);
  const joints: Joint[] = [
    { id: uid(32), a: { object: w1.id, connector: 'links' }, b: { object: w2.id, connector: 'rechts' }, hardware: DEFAULT_JOINT_HARDWARE, count: 2 },
    { id: uid(33), a: { object: w1.id, connector: 'rechts' }, b: { object: w2.id, connector: 'links' }, hardware: DEFAULT_JOINT_HARDWARE, count: 2 },
  ];
  const objects = resolveLayoutObjects({ schemaVersion: 2, objects: [w1, w2], joints }, index);
  const placements = resolveJointPlacements(joints, objects);

  assert.equal(placements.length, 2);
  const left = placements[0]!.hinges[0]!;
  const right = placements[1]!.hinges[0]!;
  // Knuckles sit outside the left (x < 1400) and right (x > 2600) side edges at the back-to-back seam z ≈ 2516.5.
  assert.ok(left.position.x < 1400, `expected left knuckle outside x=1400, got ${left.position.x}`);
  assert.ok(right.position.x > 2600, `expected right knuckle outside x=2600, got ${right.position.x}`);
  assert.ok(Math.abs(left.position.z - 2516.5) < 1, `expected z near seam 2516.5, got ${left.position.z}`);
  assert.ok(Math.abs(right.position.z - 2516.5) < 1, `expected z near seam 2516.5, got ${right.position.z}`);
  // Leaves span oppositely across each wall's thickness (-Z and +Z).
  const dot = left.leafADir.x * left.leafBDir.x + left.leafADir.y * left.leafBDir.y;
  assert.ok(dot < -0.99, `expected opposed leaves across both wall stiles, dot=${dot}`);
});
