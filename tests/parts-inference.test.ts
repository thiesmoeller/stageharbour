import assert from 'node:assert/strict';
import test from 'node:test';
import { createPartContext, type PartDefinition } from '../src/shared/parts/definition.js';
import {
  AXIS_COLORS, angleAbout, axisOf, closeToLoopStart, inferenceCandidates, sketchCornerPoints,
  sketchLoopCandidates, snapAlongAxis, snapAngle, snapPoint, type Ray,
} from '../src/shared/parts/inference.js';
import { add, dot, normalize, quatAxes, scale, sub, type Vec3 } from '../src/shared/parts/math.js';
import { resolvePart, solidVertices } from '../src/shared/parts/resolve.js';
import { STARTER_MATERIALS, STARTER_PIPE_CLOTH_FLAT, STARTER_WALL } from '../src/shared/parts/starter/index.js';
import { fixtureId } from './helpers/partsFixtures.js';

const CONTEXT = createPartContext({ materials: STARTER_MATERIALS });
const BOXES: PartDefinition = {
  id: fixtureId(710), revision: 1, name: 'Zwei Kisten', category: 'Test', parameters: [], traits: { stock: 'none' },
  bodies: [
    { kind: 'box', key: 'a', material: 'holz-koerper', size: [400, 300, 200], at: [0, 150, 0] },
    { kind: 'box', key: 'b', material: 'holz-koerper', size: [100, 500, 100], at: [600, 250, 0] },
    { kind: 'sheet', key: 'p', material: 'birch-12', plane: 'xy', at: [0, 0, 500], outline: { shape: 'polygon', points: [[0, 0], [300, 0], [0, 300]] } },
  ],
};
const resolved = resolvePart(BOXES, {}, CONTEXT);
const candidates = inferenceCandidates(resolved);
const EYE: Vec3 = { x: 1500, y: 2500, z: -3000 };
const rayTo = (target: Vec3, from = EYE): Ray => ({ origin: from, direction: normalize(sub(target, from)) });

test('candidates: every corner, every edge with its midpoint, and the origin', () => {
  // Two boxes: 8 corners and 12 edges each; the triangle sheet: 6 corners and 9 edges.
  assert.equal(candidates.points.filter(point => point.kind === 'endpoint').length, 8 + 8 + 6);
  assert.equal(candidates.edges.length, 12 + 12 + 9);
  assert.equal(candidates.points.filter(point => point.kind === 'midpoint').length, candidates.edges.length);
  assert.deepEqual(candidates.points.filter(point => point.kind === 'origin').map(point => point.point), [{ x: 0, y: 0, z: 0 }]);
  assert.equal(inferenceCandidates(resolved, new Set(['a'])).points.filter(point => point.solid === 'a').length, 0, 'a dragged solid is left out');
});

test('the pointer near a corner snaps to it as Endpunkt, near the middle of an edge as Mittelpunkt', () => {
  const corner = { x: 200, y: 300, z: -100 };
  const snap = snapPoint({ candidates, ray: rayTo({ x: 203, y: 302, z: -100 }), tolerance: 10 });
  assert.deepEqual(snap && { point: snap.point, label: snap.label, solid: snap.solid }, { point: corner, label: 'Endpunkt', solid: 'a' });
  const middle = snapPoint({ candidates, ray: rayTo({ x: 2, y: 300, z: -100 }), tolerance: 10 });
  assert.deepEqual(middle && { point: middle.point, label: middle.label }, { point: { x: 0, y: 300, z: -100 }, label: 'Mittelpunkt' });
});

test('along an edge the point lands on the edge, on the 1 mm grid', () => {
  const snap = snapPoint({ candidates, ray: rayTo({ x: 77.3, y: 300.4, z: -100 }), tolerance: 5 });
  assert.equal(snap?.label, 'Auf Kante');
  assert.deepEqual(snap?.point, { x: 77, y: 300, z: -100 });
});

test('on a face the point stays in the face plane, on the grid', () => {
  const ray = rayTo({ x: 50.4, y: 300, z: 20.6 });
  const snap = snapPoint({ candidates, ray, hit: { point: { x: 50.4, y: 300, z: 20.6 }, normal: { x: 0, y: 1, z: 0 }, solid: 'a' }, tolerance: 5 });
  assert.deepEqual(snap && { point: snap.point, label: snap.label, solid: snap.solid }, { point: { x: 50, y: 300, z: 21 }, label: 'Auf Fläche', solid: 'a' });
});

test('constrainToPlane ignores a ground face hit so a vertical drawing stays in the air', () => {
  const wallPlane = { origin: { x: 0, y: 1000, z: 0 }, normal: { x: 0, y: 0, z: 1 } };
  const target = { x: 100, y: 1500, z: 0 };
  const stolen = snapPoint({
    candidates: { points: [], edges: [] },
    ray: rayTo(target),
    plane: wallPlane,
    // Floor under the ray would previously yank the second corner down.
    hit: { point: { x: 100, y: 0, z: 50 }, normal: { x: 0, y: 1, z: 0 }, solid: 'ground' },
    tolerance: 5,
    constrainToPlane: true,
  });
  assert.equal(stolen?.kind, 'grid');
  assert.ok(Math.abs(stolen!.point.z) < 1e-6);
  assert.ok(Math.abs(stolen!.point.y - 1500) < 2, `expected ~1500 high, got ${stolen!.point.y}`);
});

test('without a hit the point lies on the floor grid; Alt keeps the exact pointer point', () => {
  const target = { x: -1234.56, y: 0, z: 987.65 };
  const snap = snapPoint({ candidates, ray: rayTo(target), tolerance: 5 });
  assert.equal(snap?.kind, 'grid');
  assert.deepEqual(snap?.point, { x: -1235, y: 0, z: 988 });
  const free = snapPoint({ candidates, ray: rayTo(target), tolerance: 5, bypass: true });
  assert.equal(free?.kind, 'free');
  assert.ok(Math.abs(free!.point.x - target.x) < 1e-6 && Math.abs(free!.point.z - target.z) < 1e-6);
  const nearCorner = snapPoint({ candidates, ray: rayTo({ x: 201, y: 300, z: -100 }), tolerance: 10, bypass: true });
  assert.notEqual(nearCorner?.kind, 'endpoint', 'Alt also ignores corners');
});

test('from a start point the pointer locks onto an axis with axis colours', () => {
  const from = { x: -1000, y: 0, z: -1000 };
  const snap = snapPoint({ candidates, ray: rayTo({ x: -400.3, y: 0, z: -998 }), from, tolerance: 5 });
  assert.equal(snap?.kind, 'axis');
  assert.equal(snap?.axis, 'x');
  assert.equal(snap?.label, 'Auf roter Achse');
  assert.deepEqual(snap?.point, { x: -400, y: 0, z: -1000 });
  assert.equal(AXIS_COLORS.x, '#d6322f');
  const up = snapPoint({ candidates, ray: rayTo({ x: -1000, y: 700.2, z: -1000 }), from, tolerance: 5 });
  assert.deepEqual(up && [up.axis, up.label, up.point], ['y', 'Auf grüner Achse', { x: -1000, y: 700, z: -1000 }]);
  assert.equal(AXIS_COLORS.y, '#2f9e44');
});

test('a drag along an axis goes flush with a corner under the pointer or a parallel face, else the grid', () => {
  const origin = { x: 0, y: 300, z: 0 };
  const up = { x: 0, y: 1, z: 0 };
  const corner = snapAlongAxis({ candidates, origin, axis: up, freeDelta: 190, ray: rayTo({ x: 650, y: 501, z: -50 }), tolerance: 10 });
  assert.deepEqual(corner.delta, 200, 'flush with the top of the other box');
  assert.equal(corner.snap?.label, 'Endpunkt');
  const face = snapAlongAxis({
    candidates, origin, axis: up, freeDelta: 40, ray: rayTo({ x: 5000, y: 340, z: 5000 }),
    hit: { point: { x: 5000, y: 345, z: 5000 }, normal: { x: 0, y: -1, z: 0 } }, tolerance: 10,
  });
  assert.equal(face.delta, 45);
  assert.equal(face.snap?.kind, 'face');
  const across = snapAlongAxis({
    candidates, origin, axis: up, freeDelta: 40.4, ray: rayTo({ x: 5000, y: 340, z: 5000 }),
    hit: { point: { x: 5000, y: 345, z: 5000 }, normal: { x: 1, y: 0, z: 0 } }, tolerance: 10,
  });
  assert.deepEqual(across, { delta: 40 }, 'a side face across the drag is no inference');
  assert.deepEqual(snapAlongAxis({ candidates, origin, axis: up, freeDelta: 190.37, ray: rayTo({ x: 650, y: 501, z: -50 }), tolerance: 10, bypass: true }), { delta: 190.37 });
});

test('angles pull to 15° notches, else whole degrees; axisOf and angleAbout', () => {
  assert.equal(snapAngle(44), 45);
  assert.equal(snapAngle(38.6), 39);
  assert.equal(snapAngle(-1.9), 0);
  assert.equal(snapAngle(86), 90, '±90° pulls within 5°');
  assert.equal(snapAngle(38.6, true), 38.6);
  assert.equal(axisOf({ x: 0, y: -2, z: 0 }), 'y');
  assert.equal(axisOf({ x: 1, y: 1, z: 0 }), undefined);
  assert.ok(Math.abs(angleAbout({ x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }) - 90) < 1e-9);
});

test('drawing on the birch plate snaps to the frame and the triangles behind it', () => {
  const wall = resolvePart(STARTER_WALL, { variant: 'plain' }, CONTEXT);
  const plate = wall.solids.find(solid => solid.id === 'platte');
  assert.ok(plate && plate.kind === 'sheet');
  const front = scale(quatAxes(plate.rotation).z, -1);
  const plane = { origin: plate.origin, normal: front };
  const onto = (point: Vec3) => sub(point, scale(front, dot(sub(point, plate.origin), front)));
  const candidates = inferenceCandidates(wall);

  const stile = wall.solids.find(solid => solid.id === 'stiel-links');
  assert.ok(stile && stile.kind === 'beam');
  const stileVerts = solidVertices(stile);
  const innerX = Math.max(...stileVerts.map(point => point.x));
  const inner = stileVerts.filter(point => Math.abs(point.x - innerX) < 0.5);
  const midY = (Math.min(...inner.map(point => point.y)) + Math.max(...inner.map(point => point.y))) / 2;
  const stilePoint = onto({ x: innerX, y: midY, z: inner[0]!.z });
  const open = { candidates, ray: rayTo(stilePoint), plane, constrainToPlane: true, tolerance: 8 };
  assert.notEqual(snapPoint(open)?.solid, 'stiel-links');
  const stileSnap = snapPoint({ ...open, nearPlaneMm: 40 });
  assert.equal(stileSnap?.solid, 'stiel-links');
  assert.ok(stileSnap?.kind === 'edge' || stileSnap?.kind === 'midpoint');
  assert.ok(Math.abs(stileSnap!.point.x - innerX) < 1.5);

  const triangle = wall.solids.find(solid => solid.id === 'dreieck-ul');
  assert.ok(triangle && triangle.kind === 'sheet');
  const axes = quatAxes(triangle.rotation);
  const world = (index: number) => {
    const point = triangle.outline[index]!;
    return add(triangle.origin, add(scale(axes.x, point.x), scale(axes.y, point.y)));
  };
  const gusset = onto(scale(add(world(1), world(2)), 0.5));
  const gussetOpen = { candidates, ray: rayTo(gusset), plane, constrainToPlane: true, tolerance: 8 };
  assert.notEqual(snapPoint(gussetOpen)?.solid, 'dreieck-ul');
  const gussetSnap = snapPoint({ ...gussetOpen, nearPlaneMm: 40 });
  assert.equal(gussetSnap?.solid, 'dreieck-ul');
  assert.ok(gussetSnap?.kind === 'edge' || gussetSnap?.kind === 'midpoint');
});

test('rotate lever snaps project off-plane midpoints onto the rotation plane', () => {
  const pivot = { x: 0, y: 100, z: 0 };
  const plane = { origin: pivot, normal: { x: 0, y: 1, z: 0 } };
  const mid = { x: 200, y: 50, z: 0 }; // 50 mm below the rotation plane
  const snap = snapPoint({
    candidates: { points: [{ point: mid, kind: 'midpoint', solid: 'a' }], edges: [] },
    ray: rayTo({ x: 200, y: 100, z: 0 }),
    from: pivot,
    plane,
    constrainToPlane: true,
    projectCandidates: true,
    tolerance: 15,
  });
  assert.equal(snap?.kind, 'midpoint');
  assert.deepEqual(snap?.point, { x: 200, y: 100, z: 0 });
  assert.equal(snap?.label, 'Mittelpunkt');
});

test('alignWith pulls onto an earlier loop point’s axis (same height / from-point)', () => {
  const empty = { points: [], edges: [] };
  const last = { x: 0, y: 0, z: 0 };
  const earlier = { x: 0, y: 200, z: 0 };
  const plane = { origin: last, normal: { x: 0, y: 0, z: 1 } };
  // Far from last’s axes, but near the horizontal through `earlier` (same height).
  const snap = snapPoint({
    candidates: empty,
    ray: rayTo({ x: 300, y: 201, z: 0 }),
    from: last,
    alignWith: [earlier],
    plane,
    constrainToPlane: true,
    tolerance: 10,
  });
  assert.equal(snap?.kind, 'axis');
  assert.equal(snap?.axis, 'x');
  assert.deepEqual(snap?.point, { x: 300, y: 200, z: 0 });
  const without = snapPoint({
    candidates: empty,
    ray: rayTo({ x: 300, y: 201, z: 0 }),
    from: last,
    plane,
    constrainToPlane: true,
    tolerance: 10,
  });
  assert.notEqual(without?.kind, 'axis', 'without alignWith the pointer stays off that height');
});

test('sketchLoopCandidates expose prior corners only — no own edges that steal a return stroke', () => {
  const points = [
    { x: 0, y: 0, z: 0 },
    { x: 100, y: 0, z: 0 },
    { x: 100, y: 50, z: 0 },
  ];
  const loop = sketchLoopCandidates(points);
  assert.equal(loop.points.length, 3);
  assert.ok(loop.points.every(point => point.kind === 'endpoint'));
  assert.deepEqual(loop.edges, []);
});

test('sketchCornerPoints skip arc tessellation samples between clicks', () => {
  const start = { x: 0, y: 0, z: 0 };
  const spring = { x: 0, y: 800, z: 0 };
  const arc = [
    { x: 50, y: 850, z: 0 },
    { x: 100, y: 880, z: 0 },
    { x: 200, y: 800, z: 0 },
  ];
  const points = [start, spring, ...arc];
  assert.deepEqual(sketchCornerPoints(points, [1, 3]), [start, spring, arc[2]]);
});

test('return stroke keeps vertical axis despite a parallel outbound sketch edge nearby', () => {
  // Up at x=0, arc to x=200, then down from (200,800) — outbound edge must not yank the axis.
  const from = { x: 200, y: 800, z: 0 };
  const snap = snapPoint({
    candidates: {
      points: [],
      edges: [{ a: { x: 0, y: 0, z: 0 }, b: { x: 0, y: 800, z: 0 }, solid: '' }],
    },
    ray: { origin: { x: 201, y: 400, z: -1000 }, direction: { x: 0, y: 0, z: 1 } },
    from,
    plane: { origin: from, normal: { x: 0, y: 0, z: 1 } },
    constrainToPlane: true,
    tolerance: 30,
  });
  assert.equal(snap?.kind, 'axis');
  assert.equal(snap?.axis, 'y');
  assert.deepEqual(snap?.point, { x: 200, y: 400, z: 0 });
});

test('closeToLoopStart matches the click-to-close pixel radius', () => {
  assert.equal(closeToLoopStart({ x: 100, y: 100 }, { x: 105, y: 103 }, 10), true);
  assert.equal(closeToLoopStart({ x: 100, y: 100 }, { x: 120, y: 100 }, 10), false);
});

test('preferSolid keeps the drawn-on sheet edge over a neighbouring stile midpoint', () => {
  const wall = resolvePart(STARTER_PIPE_CLOTH_FLAT, { values: { B: 2000, H: 2400 } }, CONTEXT);
  const stoff = wall.solids.find(solid => solid.body === 'stoff');
  assert.ok(stoff && stoff.kind === 'sheet');
  const z = stoff.origin.z;
  const plane = { origin: { x: 0, y: 0, z }, normal: { x: 0, y: 0, z: 1 } };
  const target = { x: 992, y: 1200, z };
  const open = {
    candidates: inferenceCandidates(wall),
    ray: rayTo(target, { x: 0, y: 1200, z: z - 3000 }),
    from: { x: 0, y: 1200, z },
    plane,
    constrainToPlane: true,
    nearPlaneMm: 40,
    tolerance: 15,
    hit: { point: target, normal: { x: 0, y: 0, z: 1 }, solid: 'stoff' },
  };
  const stolen = snapPoint(open);
  assert.notEqual(stolen?.solid, 'stoff', 'without preferSolid a stile midpoint can yank the point');
  const kept = snapPoint({ ...open, preferSolid: 'stoff' });
  assert.equal(kept?.solid, 'stoff');
  assert.ok(kept?.kind === 'midpoint' || kept?.kind === 'edge');
  assert.ok(Math.abs(kept!.point.x - 1000) < 1);
});

test('edges beat soft axes so a face edge under the pointer is Auf Kante', () => {
  const from = { x: 0, y: 100, z: 0 };
  const target = { x: 200, y: 100, z: 0 };
  const edge = {
    candidates: {
      points: [],
      edges: [{ a: { x: 200, y: 0, z: 0 }, b: { x: 200, y: 400, z: 0 }, solid: 'face' }],
    },
    // Ray almost on the edge; soft X-axis through `from` is also nearby.
    ray: { origin: { x: 196, y: 100, z: -1000 }, direction: { x: 0, y: 0, z: 1 } },
    from,
    plane: { origin: from, normal: { x: 0, y: 0, z: 1 } },
    constrainToPlane: true,
    tolerance: 10,
  };
  const snap = snapPoint(edge);
  assert.equal(snap?.kind, 'edge');
  assert.equal(snap?.label, 'Auf Kante');
  assert.deepEqual(snap?.point, target);
});
