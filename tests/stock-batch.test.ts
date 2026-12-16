import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyStockBatch, planStockBatch } from '../src/client/workbench/stockBatch.js';
import type { Layout, LayoutObject } from '../src/shared/layout.js';
import { createLayoutPartIndex, resolveLayoutObjects } from '../src/shared/layoutObjects.js';
import type { StockItem } from '../src/shared/parts/catalog.js';
import { STARTER_LIBRARY, STARTER_PART_IDS } from '../src/shared/parts/starter/index.js';

const index = createLayoutPartIndex(STARTER_LIBRARY);
const wallPart = { id: STARTER_PART_IDS.wall, revision: index.latestRevision(STARTER_PART_IDS.wall)! };
const timestamp = '2024-01-01T00:00:00.000Z';

function piece(id: string, values: StockItem['values'], extra: Partial<StockItem> = {}): StockItem {
  return { id, label: id, partId: wallPart.id, partName: 'Wandelement', variantKey: 'plain', variantLabel: 'Glattwand',
    usable: true, archived: false, values, cutouts: [], notes: null, finish: null, createdAt: timestamp, updatedAt: timestamp, ...extra };
}

function wall(id: string, width: number, stockItemId?: string): LayoutObject {
  return { id, label: id, part: wallPart, variant: 'plain', values: { B: width, H: 2400, D: 33 },
    x: 0, y: 0, rotation: 0, ...(stockItemId ? { stockItemId } : {}) };
}

test('batch suggestions find alternate matches and preserve existing assignments and object fields', () => {
  const layout: Layout = { schemaVersion: 2, joints: [],
    objects: [wall('Wide', 1200), wall('Narrow', 600), wall('Already assigned', 600, 'Reserved')] };
  const stock = [
    piece('Flexible', {}), piece('Only wide', { B: 1200 }), piece('Reserved', { B: 600 }),
    piece('Archived', { B: 600 }, { archived: true }), piece('Damaged', { B: 600 }, { usable: false }),
  ];
  const resolved = resolveLayoutObjects(layout, index);
  const selected = new Set(['Wide', 'Narrow']);
  const apply = applyStockBatch(layout, planStockBatch('assign', layout, resolved, selected, stock));
  assert.deepEqual(apply.objects.map(item => item.stockItemId), ['Only wide', 'Flexible', 'Reserved']);
  assert.deepEqual(apply.objects[0]?.values, layout.objects[0]?.values);
  assert.equal(apply.objects[2], layout.objects[2]);
  const noOp = applyStockBatch(apply, planStockBatch('assign', apply, resolved, selected, stock));
  assert.equal(noOp, apply);
  const cleared = applyStockBatch(apply, planStockBatch('clear', apply, resolved, selected, stock));
  assert.deepEqual(cleared.objects.map(item => item.stockItemId), [undefined, undefined, 'Reserved']);
});
