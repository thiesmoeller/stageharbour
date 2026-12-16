import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  CHAIR_COL_PITCH_MM,
  CHAIR_ROW_PITCH_MM,
  CHAIR_UNIT_DEPTH_MM,
  CHAIR_UNIT_WIDTH_MM,
  chairColsForWidth,
  chairDepthForRows,
  chairRowFromDrawnSegment,
  chairRowsForDepth,
  chairWidthForCols,
  layoutChairGrid,
  snapChairResizeDelta,
} from '../src/shared/audienceSeating.js';
import { applyPushPull, chairDragAxis, resolveDragDeltaMm } from '../src/shared/pushPull.js';
import { newPlaceholder } from '../src/shared/placeholders.js';

test('single chair keeps exact 1×1 footprint and dimensions', () => {
  const grid = layoutChairGrid(CHAIR_UNIT_WIDTH_MM, CHAIR_UNIT_DEPTH_MM);
  assert.equal(grid.cols, 1);
  assert.equal(grid.rows, 1);
  assert.equal(grid.count, 1);
  assert.equal(grid.chairWidth, CHAIR_UNIT_WIDTH_MM);
  assert.equal(grid.chairDepth, CHAIR_UNIT_DEPTH_MM);
  assert.deepEqual(grid.chairs, [{ x: 0, y: 0 }]);
});

test('multi-chair row and block tile cleanly within exact bounding dimensions', () => {
  const w = chairWidthForCols(5);
  const d = chairDepthForRows(3);
  assert.equal(w, 450 + 4 * 500);
  assert.equal(d, 450 + 2 * 850);
  assert.equal(chairColsForWidth(w), 5);
  assert.equal(chairRowsForDepth(d), 3);

  const grid = layoutChairGrid(w, d);
  assert.equal(grid.cols, 5);
  assert.equal(grid.rows, 3);
  assert.equal(grid.count, 15);
  const xs = grid.chairs.map(c => c.x);
  const ys = grid.chairs.map(c => c.y);
  // Outer edges of the first and last chairs match [-w/2, +w/2] and [-d/2, +d/2] exactly.
  assert.equal(Math.min(...xs) - grid.chairWidth / 2, -w / 2);
  assert.equal(Math.max(...xs) + grid.chairWidth / 2, w / 2);
  assert.equal(Math.min(...ys) - grid.chairDepth / 2, -d / 2);
  assert.equal(Math.max(...ys) + grid.chairDepth / 2, d / 2);
});

test('chairRowFromDrawnSegment creates an oriented row along a line with 15° snap', () => {
  const row = chairRowFromDrawnSegment(randomUUID(), { x: 1000, y: 1200 }, { x: 4000, y: 1240 });
  assert.ok(row);
  assert.equal(row.kind, 'chair');
  assert.equal(row.rotation, 0); // snapped to 0°
  // 3000 mm fits 6 chairs at 500 mm pitch (width = 2950 mm)
  assert.equal(chairColsForWidth(row.width), 6);
  assert.equal(row.width, chairWidthForCols(6));
  assert.equal(row.depth, CHAIR_UNIT_DEPTH_MM);
  assert.equal(row.label, 'Stuhlreihe');
  // Anchored at start.x = 1000
  assert.equal(row.x, 1000 + row.width / 2);
  assert.equal(row.y, 1200);

  // Diagonal 45° line
  const diag = chairRowFromDrawnSegment(randomUUID(), { x: 0, y: 0 }, { x: 1500, y: 1500 });
  assert.ok(diag);
  assert.equal(diag.rotation, 45);
  assert.equal(chairColsForWidth(diag.width), 4);

  // Zero-length click returns undefined
  assert.equal(chairRowFromDrawnSegment(randomUUID(), { x: 500, y: 500 }, { x: 500, y: 500 }), undefined);
});

test('push-pull on a chair row adds/removes chairs along width and rows along depth with opposite face fixed', () => {
  const chair = newPlaceholder('chair', randomUUID(), 2000, 1500);
  const venue = { schemaVersion: 1 as const, width: 10000, depth: 8000, placeholders: [chair] };

  // Pull +X by +1500 mm -> adds 3 chairs (total 4 chairs, width = 1950 mm)
  const wider = applyPushPull(venue, { kind: 'placeholder', id: chair.id, face: 'px' }, 1500);
  const row = wider.placeholders![0]!;
  assert.equal(chairColsForWidth(row.width), 4);
  assert.equal(row.width, chairWidthForCols(4));
  // Opposite (-X) face stays fixed at 2000 - 450/2 = 1775
  assert.equal(row.x - row.width / 2, chair.x - chair.width / 2);

  // Push +X inward by -1000 mm -> removes 2 chairs (total 2 chairs)
  const narrower = applyPushPull(wider, { kind: 'placeholder', id: chair.id, face: 'px' }, -1000);
  const shrunk = narrower.placeholders![0]!;
  assert.equal(chairColsForWidth(shrunk.width), 2);
  assert.equal(shrunk.x - shrunk.width / 2, chair.x - chair.width / 2);

  // Pushing further inward clamps at minimum 1 chair
  const minRow = applyPushPull(narrower, { kind: 'placeholder', id: chair.id, face: 'px' }, -5000);
  assert.equal(chairColsForWidth(minRow.placeholders![0]!.width), 1);
  assert.equal(minRow.placeholders![0]!.width, CHAIR_UNIT_WIDTH_MM);

  // Pull +Z by +1700 mm -> adds 2 rows (total 3 rows, depth = 2150 mm)
  const block = applyPushPull(wider, { kind: 'placeholder', id: chair.id, face: 'pz' }, 2 * CHAIR_ROW_PITCH_MM);
  const deep = block.placeholders![0]!;
  assert.equal(chairRowsForDepth(deep.depth), 3);
  assert.equal(deep.depth, chairDepthForRows(3));
  // Opposite (-Z) face stays fixed
  assert.equal(deep.y - deep.depth / 2, row.y - row.depth / 2);

  // Push +Z inward by -850 mm -> removes 1 row (total 2 rows)
  const fewerRows = applyPushPull(block, { kind: 'placeholder', id: chair.id, face: 'pz' }, -CHAIR_ROW_PITCH_MM);
  assert.equal(chairRowsForDepth(fewerRows.placeholders![0]!.depth), 2);
});

test('chairDragAxis and resolveDragDeltaMm snap 3D push-pull highlight to chair and row steps', () => {
  const chair = newPlaceholder('chair', randomUUID(), 2000, 1500);
  const venue = { schemaVersion: 1 as const, width: 10000, depth: 8000, placeholders: [chair] };

  const widthAxis = chairDragAxis(venue, { kind: 'placeholder', id: chair.id, face: 'px' });
  assert.deepEqual(widthAxis, { currentMm: CHAIR_UNIT_WIDTH_MM, axis: 'width' });
  assert.deepEqual(
    resolveDragDeltaMm(600, undefined, { snapEnabled: true, bypass: false, chairDragAxis: widthAxis }),
    { deltaMm: CHAIR_COL_PITCH_MM, inferred: false },
  );

  const depthAxis = chairDragAxis(venue, { kind: 'placeholder', id: chair.id, face: 'nz' });
  assert.deepEqual(depthAxis, { currentMm: CHAIR_UNIT_DEPTH_MM, axis: 'depth' });
  assert.deepEqual(
    resolveDragDeltaMm(900, undefined, { snapEnabled: true, bypass: false, chairDragAxis: depthAxis }),
    { deltaMm: CHAIR_ROW_PITCH_MM, inferred: false },
  );

  // Small nudge below half a chair pitch keeps delta = 0
  assert.equal(snapChairResizeDelta(CHAIR_UNIT_WIDTH_MM, 120, 'width'), 0);
  // Top face is not chair-step snapped
  assert.equal(chairDragAxis(venue, { kind: 'placeholder', id: chair.id, face: 'py' }), undefined);
});
