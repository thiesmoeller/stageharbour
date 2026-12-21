import assert from 'node:assert/strict';
import test from 'node:test';
import { sortByColumn, toggleSort } from '../src/client/editor/tableSort.js';

test('toggleSort flips direction on the active column and resets to asc on a new column', () => {
  const s1 = toggleSort({ column: 'label', direction: 'asc' }, 'label');
  assert.deepEqual(s1, { column: 'label', direction: 'desc' });
  const s2 = toggleSort(s1, 'partName');
  assert.deepEqual(s2, { column: 'partName', direction: 'asc' });
});

test('sortByColumn sorts strings with natural numeric ordering, numbers, booleans, and keeps empty values last', () => {
  const rows = [
    { label: 'W-10', qty: 2, usable: false },
    { label: 'W-2', qty: null as number | null, usable: true },
    { label: 'W-1', qty: 12, usable: true },
  ];

  const byLabelAsc = sortByColumn(rows, { column: 'label', direction: 'asc' }, (r, c) => r[c], 'de');
  assert.deepEqual(byLabelAsc.map(r => r.label), ['W-1', 'W-2', 'W-10']);

  const byLabelDesc = sortByColumn(rows, { column: 'label', direction: 'desc' }, (r, c) => r[c], 'de');
  assert.deepEqual(byLabelDesc.map(r => r.label), ['W-10', 'W-2', 'W-1']);

  const byQtyAsc = sortByColumn(rows, { column: 'qty', direction: 'asc' }, (r, c) => r[c], 'de');
  assert.deepEqual(byQtyAsc.map(r => r.qty), [2, 12, null]);

  const byQtyDesc = sortByColumn(rows, { column: 'qty', direction: 'desc' }, (r, c) => r[c], 'de');
  assert.deepEqual(byQtyDesc.map(r => r.qty), [12, 2, null]);

  const byUsableDesc = sortByColumn(rows, { column: 'usable', direction: 'desc' }, (r, c) => r[c], 'de');
  assert.equal(byUsableDesc[0]!.usable, false);
});
