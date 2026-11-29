import assert from 'node:assert/strict';
import test from 'node:test';
import {
  arcBulgeFromCursor, arcSegmentPoints, axisFromArrowKey, drawingPlaneLockLabel, drawingPlaneNormal,
  isPolygonSideCount, planeAxes, regularPolygonPoints, squareLockedExtents,
} from '../src/client/designer/modelling/drawHelpers.js';
import { PART_LIMITS } from '../src/shared/parts/definition.js';
import { length, sub } from '../src/shared/parts/math.js';

test('regularPolygonPoints builds a closed-looking n-gon on the floor', () => {
  const points = regularPolygonPoints({ x: 100, y: 0, z: 50 }, 200, 6, { x: 0, y: 1, z: 0 });
  assert.equal(points.length, 6);
  for (const point of points) {
    assert.equal(point.y, 0);
    assert.ok(Math.abs(length(sub(point, { x: 100, y: 0, z: 50 })) - 200) < 1e-6);
  }
  assert.deepEqual(points[0], { x: 300, y: 0, z: 50 });
});

test('regularPolygonPoints clamps side count to 3…64', () => {
  assert.equal(regularPolygonPoints({ x: 0, y: 0, z: 0 }, 10, 2, { x: 0, y: 1, z: 0 }).length, 3);
  assert.equal(regularPolygonPoints({ x: 0, y: 0, z: 0 }, 10, 200, { x: 0, y: 1, z: 0 }).length, 64);
});

test('planeAxes picks a stable in-plane u for axis-aligned normals', () => {
  assert.deepEqual(planeAxes({ x: 0, y: 1, z: 0 }), { x: 1, y: 0, z: 0 });
  assert.deepEqual(planeAxes({ x: 1, y: 0, z: 0 }), { x: 0, y: 0, z: 1 });
});

test('squareLockedExtents locks on Shift or near-equal sides', () => {
  assert.deepEqual(squareLockedExtents(1200, 600, { shift: true, tolerance: 10 }), {
    along: 1200, across: 1200, square: true,
  });
  assert.deepEqual(squareLockedExtents(800, -795, { shift: false, tolerance: 10 }), {
    along: 800, across: -800, square: true,
  });
  assert.deepEqual(squareLockedExtents(1200, 600, { shift: false, tolerance: 10 }), {
    along: 1200, across: 600, square: false,
  });
});

test('isPolygonSideCount accepts regular n-gon side counts', () => {
  assert.equal(isPolygonSideCount(6), true);
  assert.equal(isPolygonSideCount(3), true);
  assert.equal(isPolygonSideCount(64), true);
  assert.equal(isPolygonSideCount(2), false);
  assert.equal(isPolygonSideCount(6.5), false);
  assert.equal(isPolygonSideCount(100), false);
});

test('arrow keys lock drawing planes so a rectangle can stand up', () => {
  assert.equal(axisFromArrowKey('ArrowRight'), 'x');
  assert.equal(axisFromArrowKey('ArrowLeft'), 'z');
  assert.equal(axisFromArrowKey('ArrowUp'), 'y');
  assert.equal(axisFromArrowKey('a'), undefined);
  assert.deepEqual(drawingPlaneNormal('x'), { x: 1, y: 0, z: 0 });
  assert.deepEqual(drawingPlaneNormal('y'), { x: 0, y: 1, z: 0 });
  assert.deepEqual(drawingPlaneNormal('z'), { x: 0, y: 0, z: 1 });
  assert.match(drawingPlaneLockLabel('x'), /senkrecht/);
  assert.match(drawingPlaneLockLabel('y'), /waagrecht/);
});

test('arcBulgeFromCursor snaps to an exact semicircle within tolerance and keeps sign', () => {
  const start = { x: -400, y: 1600, z: 0 };
  const end = { x: 400, y: 1600, z: 0 };
  const normal = { x: 0, y: 0, z: 1 };
  const snapped = arcBulgeFromCursor(start, end, { x: 20, y: 1994, z: 0 }, normal, 10);
  assert.deepEqual(snapped, { bulge: 400, semicircle: true });
  const below = arcBulgeFromCursor(start, end, { x: 0, y: 1400, z: 0 }, normal, 10);
  assert.deepEqual(below, { bulge: -200, semicircle: false });
});

test('arcSegmentPoints builds exact circular chords for minor, semicircular, and major arcs', () => {
  const start = { x: -400, y: 1600, z: -16.5 };
  const end = { x: 400, y: 1600, z: -16.5 };
  const normal = { x: 0, y: 0, z: 1 };

  const semi = arcSegmentPoints(start, end, 400, normal);
  assert.equal(semi.semicircle, true);
  assert.ok(Math.abs(semi.radius - 400) < 1e-6);
  assert.deepEqual(semi.apex, { x: 0, y: 2000, z: -16.5 });
  assert.deepEqual(semi.points[semi.points.length - 1], end);
  assert.ok(semi.points.length >= 8 && semi.points.length + 3 <= PART_LIMITS.polygonPoints);
  const centre = { x: 0, y: 1600, z: -16.5 };
  for (const point of semi.points) {
    assert.ok(Math.abs(point.z - -16.5) < 1e-6);
    assert.ok(Math.abs(length(sub(point, centre)) - 400) < 1e-6);
  }

  const minor = arcSegmentPoints(start, end, 200, normal, { segments: 12 });
  assert.equal(minor.semicircle, false);
  assert.equal(minor.points.length, 12);
  assert.ok(Math.abs(minor.radius - 500) < 1e-6);
  const minorCentre = { x: 0, y: 1300, z: -16.5 };
  for (const point of minor.points) {
    assert.ok(Math.abs(length(sub(point, minorCentre)) - 500) < 1e-6);
  }

  const major = arcSegmentPoints(start, end, 600, normal, { segments: 16 });
  assert.equal(major.points.length, 16);
  assert.ok(Math.abs(major.radius - (400 * 400 + 600 * 600) / 1200) < 1e-6);
  assert.deepEqual(major.apex, { x: 0, y: 2200, z: -16.5 });

  const flat = arcSegmentPoints(start, end, 0.1, normal);
  assert.deepEqual(flat.points, [end]);
  assert.equal(flat.radius, Infinity);
});
