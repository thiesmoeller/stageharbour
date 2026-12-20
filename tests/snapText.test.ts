import assert from 'node:assert/strict';
import test from 'node:test';
import { snapStatusText } from '../src/client/editor/snapText.js';

test('snapping hints localize angles and collapse repeated guides', () => {
  const guide = { kind: 'wall-edge' as const, a: { x: 0, y: 0 }, b: { x: 1, y: 1 } };
  const input = { guides: [guide, guide], angleSnapped: true, rotation: 12.52 };
  assert.equal(snapStatusText(en => en, input), 'Snapped · 12.5° · Wall edge');
  assert.equal(snapStatusText((_, de) => de, input), 'Eingerastet · 12,5° · Wandkante');
  assert.equal(snapStatusText(en => en, {}), undefined);
});
