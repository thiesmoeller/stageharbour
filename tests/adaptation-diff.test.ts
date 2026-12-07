import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchAdaptationObjects } from '../src/client/workbench/adaptationDiff.js';
import type { LayoutObject } from '../src/shared/layout.js';

function wall(id: string, label = 'Wand', variant = 'plain'): LayoutObject {
  return { id, label, variant, part: { id: 'wall', revision: 3 }, x: 0, y: 0, rotation: 0 };
}

test('adaptation matches prefer identity and leave ambiguous copied walls unmatched', () => {
  const source = [wall('id', 'Alt'), wall('copy', 'Portal'), wall('repeat1'), wall('repeat2'), wall('different', 'Tür', 'left')];
  const target = [wall('id', 'Neu'), wall('copy2', 'Portal'), wall('repeat3'), wall('different2', 'Tür', 'right')];
  const pairs = matchAdaptationObjects(source, target);
  assert.deepEqual(pairs.map(pair => [pair.source?.id, pair.target?.id, pair.kind]), [
    ['id', 'id', 'identity'],
    ['copy', 'copy2', 'inferred'],
    ['repeat1', undefined, 'unmatched'],
    ['repeat2', undefined, 'unmatched'],
    ['different', undefined, 'unmatched'],
    [undefined, 'repeat3', 'unmatched'],
    [undefined, 'different2', 'unmatched'],
  ]);
});
