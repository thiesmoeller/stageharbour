import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { venueGeometrySchema, newWall } from '../src/shared/layout.js';
import {
  audienceViewpointSchema, calibrationSchema, defaultAudienceViewpoint, insertOutlineVertex, measuredOutline, millimetresPerUnit, nearestOutlineEdge,
  offsetOutlineEdge, OUTLINE_EDGE_HIT_MM, OUTLINE_VERTEX_INSERT_MM, outlineEdgeOutwardNormal,
  planToUnderlaySource, underlaySourceToPlan, venueOutlineSchema,
} from '../src/shared/venue.js';
import { defaultPlanDisplay } from '../src/shared/planDisplay.js';
import { newPlatform } from '../src/shared/levels.js';
import { venuePlanPreview } from '../src/shared/venueLibrary.js';
import { stageModel } from '../src/shared/transforms.js';
import { newPlaceholder } from '../src/shared/placeholders.js';

test('two-point calibration with a known distance yields a reproducible millimetre scale', () => {
  const calibration = calibrationSchema.parse({
    pointA: { x: 0, y: 0 }, pointB: { x: 30, y: 40 }, distanceMm: 5000,
  });
  assert.equal(millimetresPerUnit(calibration), 100);
  const again = calibrationSchema.parse({
    pointA: { x: 10, y: -20 }, pointB: { x: 40, y: 20 }, distanceMm: 5000,
  });
  assert.equal(millimetresPerUnit(again), 100);
});

test('rejects coincident points and a non-positive known distance', () => {
  assert(!calibrationSchema.safeParse({
    pointA: { x: 12, y: 8 }, pointB: { x: 12, y: 8 }, distanceMm: 4000,
  }).success);
  assert(!calibrationSchema.safeParse({
    pointA: { x: 0, y: 0 }, pointB: { x: 100, y: 0 }, distanceMm: 0,
  }).success);
  assert(!calibrationSchema.safeParse({
    pointA: { x: 0, y: 0 }, pointB: { x: 100, y: 0 }, distanceMm: -1000,
  }).success);
});

test('accepts an irregular outline and derives millimetre bounds from it', () => {
  const outline = [
    { x: 0, y: 0 }, { x: 8000, y: 500 }, { x: 7500, y: 6000 }, { x: 400, y: 5800 },
  ];
  assert.deepEqual(venueOutlineSchema.parse(outline), outline);
  const venue = venueGeometrySchema.parse({
    schemaVersion: 1, width: 8000, depth: 6000, outline,
    trace: {
      fileId: randomUUID(), page: 1, rotationDeg: 15,
      calibration: { pointA: { x: 0, y: 0 }, pointB: { x: 30, y: 40 }, distanceMm: 5000 },
    },
  });
  assert.deepEqual(measuredOutline(venue), outline);
  assert.equal(venue.trace?.rotationDeg, 15);
});

test('rejects degenerate outlines and synthesizes a rectangle when none is stored', () => {
  assert(!venueOutlineSchema.safeParse([{ x: 0, y: 0 }, { x: 1000, y: 0 }]).success);
  assert(!venueOutlineSchema.safeParse([{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 2000, y: 0 }]).success);
  assert(!venueOutlineSchema.safeParse([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1000, y: 800 }]).success);
  assert(!venueGeometrySchema.safeParse({
    schemaVersion: 1, width: 8000, depth: 6000, outline: [{ x: 0, y: 0 }, { x: 10, y: 0 }],
  }).success);
  assert.deepEqual(measuredOutline({ width: 8000, depth: 6000 }), [
    { x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 },
  ]);
});

test('a click near an outline edge inserts a vertex on that edge, not at the end', () => {
  const outline = [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }];
  const inserted = insertOutlineVertex(outline, { x: 4000, y: 80 });
  assert.deepEqual(inserted, [
    { x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 },
  ]);
  const left = insertOutlineVertex(outline, { x: -50, y: 3000 });
  assert.deepEqual(left, [
    { x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }, { x: 0, y: 3000 },
  ]);
  assert.equal(insertOutlineVertex(outline, { x: 4000, y: OUTLINE_VERTEX_INSERT_MM + 50 }), undefined);
  assert.equal(insertOutlineVertex(outline, { x: 0, y: 0 }), undefined);
});

test('parallel outline edge offset grows or shrinks a rectangle while keeping adjacent corners joined', () => {
  const outline = [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }];
  // Bottom edge (index 0) outward is −Y; positive delta moves it down-stage (negative y).
  assert.deepEqual(outlineEdgeOutwardNormal(outline, 0), { x: 0, y: -1 });
  assert.deepEqual(offsetOutlineEdge(outline, 0, 500), [
    { x: 0, y: -500 }, { x: 8000, y: -500 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 },
  ]);
  // Right edge outward +X grows width.
  assert.deepEqual(offsetOutlineEdge(outline, 1, 1000), [
    { x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 6000 }, { x: 0, y: 6000 },
  ]);
  // Shrink top edge (index 2, outward +Y) by moving it inward (negative delta).
  assert.deepEqual(offsetOutlineEdge(outline, 2, -500), [
    { x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 5500 }, { x: 0, y: 5500 },
  ]);
  assert.equal(offsetOutlineEdge(outline, 0, -6000), undefined);
  assert.equal(offsetOutlineEdge(outline, 4, 100), undefined);
  assert.equal(nearestOutlineEdge(outline, { x: 4000, y: 50 })?.index, 0);
  assert.equal(nearestOutlineEdge(outline, { x: 4000, y: OUTLINE_EDGE_HIT_MM + 50 }), undefined);
});

test('underlay source and plan coordinates round-trip through scale and rotation', () => {
  const overlay = { pixelWidth: 200, pixelHeight: 100 };
  const unit = 50;
  const rotationDeg = 90;
  const source = { x: 40, y: 20 };
  const plan = underlaySourceToPlan(source, overlay, unit, rotationDeg);
  const back = planToUnderlaySource(plan, overlay, unit, rotationDeg);
  assert.deepEqual(back, source);
  const unrotated = underlaySourceToPlan(source, overlay, unit, 0);
  assert.equal(unrotated.x, 40 * unit);
  assert.equal(unrotated.y, (100 - 20) * unit);
});

test('plan display defaults show underlay, names, dimensions and texts', () => {
  assert.deepEqual(defaultPlanDisplay, {
    showUnderlay: true, showObjectNames: true, showDimensions: true, showTexts: true,
    showTrusses: true, showLightingFixtures: true, showConnections: true,
  });
});

test('audienceViewpoint serializes on venue geometry and defaults in front of chairs', () => {
  const chair = { ...newPlaceholder('chair', randomUUID(), 4000, 800), depth: 450 };
  const venue = venueGeometrySchema.parse({
    schemaVersion: 1, width: 8000, depth: 6000,
    placeholders: [chair],
    audienceViewpoint: {
      x: 4100, y: -400, heightMm: 1200, targetX: 4000, targetY: 3000, targetHeightMm: 1200, label: 'Parkett',
    },
  });
  assert.equal(venue.audienceViewpoint?.label, 'Parkett');
  assert.equal(audienceViewpointSchema.parse(venue.audienceViewpoint).x, 4100);
  const auto = defaultAudienceViewpoint(venue);
  assert.ok(auto.y < chair.y - 200, 'viewpoint sits downstage of the front chair row');
  assert.ok(Math.abs(auto.x - chair.x) < 1);
  const model = stageModel({ schemaVersion: 2, objects: [], joints: [] }, venue);
  assert.equal(model.audience.position.z, venue.audienceViewpoint!.y);
  assert.equal(model.audience.position.y, venue.audienceViewpoint!.heightMm);
  const behind = stageModel({ schemaVersion: 2, objects: [], joints: [] }, {
    width: 8000, depth: 6000, placeholders: [chair],
  });
  assert.ok(behind.audience.position.z < chair.y - (chair.depth ?? 450) / 2);
});

test('audienceViewpoint rejects impossible eye heights and falls back without chairs', () => {
  assert.equal(audienceViewpointSchema.safeParse({
    x: 0, y: 0, heightMm: 100, targetX: 0, targetY: 1000, targetHeightMm: 1200,
  }).success, false);
  assert.equal(audienceViewpointSchema.safeParse({
    x: 0, y: 0, heightMm: 1200, targetX: 0, targetY: 1000, targetHeightMm: -1,
  }).success, false);
  const empty = defaultAudienceViewpoint({ width: 10000, depth: 7000, placeholders: [] });
  assert.equal(empty.x, 5000);
  assert.equal(empty.y, -2000);
  assert.equal(empty.heightMm, 1600);
  assert.equal(empty.label, 'Publikumssicht');
  const tablesOnly = defaultAudienceViewpoint({
    width: 8000, depth: 6000,
    placeholders: [{ kind: 'table', x: 2000, y: 2000, width: 1200, depth: 800 }],
  });
  assert.equal(tablesOnly.y, -2000, 'non-chair placeholders do not pull the viewpoint');
  const row = [
    { ...newPlaceholder('chair', randomUUID(), 2000, 900), depth: 450 },
    { ...newPlaceholder('chair', randomUUID(), 6000, 1100), depth: 450 },
  ];
  const across = defaultAudienceViewpoint({ width: 8000, depth: 6000, placeholders: row });
  assert.equal(across.x, 4000);
  assert.ok(across.y < Math.min(...row.map(c => c.y - c.depth / 2)));
});

test('venue plan preview draws the measured outline with permanent walls and platforms', () => {
  const outline = [
    { x: 0, y: 0 }, { x: 8000, y: 500 }, { x: 7500, y: 6000 }, { x: 400, y: 5800 },
  ];
  const wall = newWall(randomUUID(), 1000, 2000);
  const platform = newPlatform(randomUUID(), 1500, 1200);
  const venue = venueGeometrySchema.parse({
    schemaVersion: 1, width: 8000, depth: 6000, outline, walls: [wall], platforms: [platform],
  });
  const preview = venuePlanPreview(venue);
  assert.deepEqual(preview.outline, outline);
  assert.equal(preview.walls.length, 1);
  assert.equal(preview.walls[0]!.corners.length, 4);
  assert.equal(preview.platforms.length, 1);
  assert.deepEqual(preview.platforms[0]!.outline, platform.outline);
});
