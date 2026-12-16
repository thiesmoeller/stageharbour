import assert from 'node:assert/strict';
import test from 'node:test';
import { PIE_INNER_RADIUS, PIE_RING_RADIUS, pieSectorAt, pieWedgeCenter } from '../src/client/designer/modelling/pieMenu.js';
import { MODEL_TOOLS, PIE_TOOLS, VIEW_TOOLS } from '../src/client/designer/modelling/tools.js';

test('pie sector: dead zone in the hub, then clockwise from 12 o’clock', () => {
  assert.equal(pieSectorAt(0, 0, 8), 'dead');
  assert.equal(pieSectorAt(0, -(PIE_INNER_RADIUS - 1), 8), 'dead');
  // Straight up → first wedge
  assert.equal(pieSectorAt(0, -80, 8), 0);
  // Right → second quarter for 8 wedges (index 2)
  assert.equal(pieSectorAt(80, 0, 8), 2);
  // Down → opposite
  assert.equal(pieSectorAt(0, 80, 8), 4);
  // Left
  assert.equal(pieSectorAt(-80, 0, 8), 6);
});

test('pie wedge centres sit on the ring and cover a full turn', () => {
  const count = 4;
  const radius = 100;
  const centres = Array.from({ length: count }, (_, i) => pieWedgeCenter(i, count, radius));
  for (const point of centres) {
    assert.ok(Math.abs(Math.hypot(point.x, point.y) - radius) < 1e-9);
  }
  assert.ok(centres[0]!.y < 0, 'first wedge toward top');
  assert.ok(centres[1]!.x > 0, 'second wedge toward right');
});

test('eleven labelled chips clear each other on the production ring', () => {
  const count = PIE_TOOLS.length;
  const minChip = 72; // .model-tool-pie-item width
  const centres = Array.from({ length: count }, (_, i) => pieWedgeCenter(i, count, PIE_RING_RADIUS));
  for (let i = 0; i < count; i += 1) {
    const a = centres[i]!;
    const b = centres[(i + 1) % count]!;
    const chord = Math.hypot(a.x - b.x, a.y - b.y);
    assert.ok(chord >= minChip, `adjacent chips ${i} and ${(i + 1) % count}: chord ${chord.toFixed(1)} < ${minChip}`);
  }
});

test('pie lists every modelling tool once; rotate sits beside push/pull', () => {
  assert.equal(PIE_TOOLS.length, MODEL_TOOLS.length);
  assert.equal(new Set(PIE_TOOLS).size, PIE_TOOLS.length);
  const rotate = PIE_TOOLS.indexOf('rotate');
  const push = PIE_TOOLS.indexOf('pushpull');
  assert.equal(push - rotate, 1);
  assert.ok(VIEW_TOOLS.includes('select'));
  assert.match(MODEL_TOOLS.find(tool => tool.id === 'select')!.hint[1], /Strg\+Rechtsklick/);
});
