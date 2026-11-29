import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STARTER_CONTEXT, STARTER_PIPE_CLOTH_FLAT, STARTER_TABLE, STARTER_WALL } from '../src/shared/parts/starter/index.js';
import { resolvePartConfiguration, type ResolvedSheet } from '../src/shared/parts/resolve.js';
import { validateDefinition } from '../src/shared/parts/validate.js';
import { axisAlignedOpeningBox, deleteOpening, newOpeningKey, writeOpening } from '../src/client/designer/faceSketchView.js';

const resolveWall = (definition = STARTER_WALL, variant = 'plain') =>
  resolvePartConfiguration(definition, { variant }, STARTER_CONTEXT);
const wallSheet = (definition = STARTER_WALL, variant = 'plain') =>
  resolveWall(definition, variant).solids.find((solid): solid is ResolvedSheet => solid.kind === 'sheet' && solid.body === 'platte')!;

test('the window variant still resolves its formula opening', () => {
  assert.deepEqual(wallSheet().openings, []);
  const windowed = wallSheet(STARTER_WALL, 'window');
  assert.deepEqual(windowed.openings.map(opening => [opening.key, opening.shape]), [['fenster', 'rect']]);
});

test('drawn openings write hole formulas and a parameter group, and the wall resolves them', () => {
  const key = newOpeningKey(STARTER_WALL, 'platte');
  assert.equal(key, 'oeffnung');
  const drawn = writeOpening(STARTER_WALL, 'platte', key, { shape: 'rect', box: { x: -300, y: 900, width: 600, height: 800 } });
  const body = drawn.bodies.find(item => item.key === 'platte');
  assert.ok(body?.kind === 'sheet' && body.holes?.some(hole => hole.key === key));
  assert.ok(drawn.parameters.some(parameter => parameter.key === 'oeffnungLeft' && parameter.default === -300));
  assert.deepEqual(drawn.parameters.find(parameter => parameter.key === 'oeffnungLeft')?.range, { min: -10000, max: 10000 });
  const sheet = wallSheet(drawn);
  const opening = sheet.openings.find(item => item.key === key)!;
  assert.deepEqual(opening.bounds, { x: -300, y: 900, width: 600, height: 800 });
  assert.equal(sheet.holes.length, 1);

  const second = newOpeningKey(drawn, 'platte');
  assert.equal(second, 'oeffnung-2');
  const polygon = writeOpening(drawn, 'platte', second, {
    shape: 'polygon', points: [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 200, y: 300 }],
  });
  assert.equal(wallSheet(polygon).openings.length, 2);

  const moved = writeOpening(polygon, 'platte', key, { shape: 'rect', box: { x: -200, y: 900, width: 600, height: 800 } });
  assert.equal(moved.parameters.filter(parameter => parameter.key === 'oeffnungLeft').length, 1);
  assert.equal(moved.parameters.find(parameter => parameter.key === 'oeffnungLeft')?.default, -200);

  const removed = deleteOpening(moved, 'platte', key);
  assert.equal(removed.parameters.some(parameter => parameter.key.startsWith('oeffnungLeft')), false);
  assert.equal(wallSheet(removed).openings.length, 1);
});

test('opening keys skip taken holes and taken parameter names', () => {
  const withClash = { ...STARTER_WALL, parameters: [...STARTER_WALL.parameters,
    { key: 'oeffnungLeft', label: 'x', type: 'length' as const, default: 0, scope: 'placement' as const }] };
  assert.equal(newOpeningKey(withClash, 'platte'), 'oeffnung-2');
});

test('a pocket in the middle of a table top passes the save check', () => {
  const drawn = writeOpening(STARTER_TABLE, 'platte', 'oeffnung', { shape: 'rect', box: { x: -120, y: -80, width: 240, height: 160 } });
  const check = validateDefinition(drawn, STARTER_CONTEXT);
  assert.deepEqual(check.issues.filter(issue => issue.severity === 'error'), []);
  assert.equal(check.ok, true);
});

test('a hole drawn on the plain Wandelement is clamped and limited to that variant', () => {
  const drawn = writeOpening(STARTER_WALL, 'platte', 'oeffnung', { shape: 'rect', box: { x: -120, y: 2100, width: 240, height: 200 } });
  const body = drawn.bodies.find(item => item.key === 'platte');
  assert.equal(body?.kind, 'sheet');
  const hole = body?.kind === 'sheet' ? body.holes?.find(item => item.key === 'oeffnung') : undefined;
  assert.ok(hole?.shape === 'rect');
  assert.equal(hole?.when, '(shape == 0)');
  assert.match(String(hole.x), /max\(0, min\(oeffnungLeft/);
  assert.deepEqual(validateDefinition(drawn, STARTER_CONTEXT).issues.filter(issue => issue.severity === 'error'), []);
  assert.equal(validateDefinition(drawn, STARTER_CONTEXT).ok, true);
  assert.deepEqual(wallSheet(drawn, 'plain').openings.map(item => item.key), ['oeffnung']);
  assert.deepEqual(wallSheet(drawn, 'window').openings.map(item => item.key), ['fenster']);
});

test('a notch that opens the Stoff face to the bottom edge validates across B/H', () => {
  const drawn = writeOpening(STARTER_PIPE_CLOTH_FLAT, 'stoff', 'oeffnung', {
    shape: 'rect', box: { x: -400, y: 0, width: 800, height: 900 },
  });
  const check = validateDefinition(drawn, STARTER_CONTEXT);
  assert.deepEqual(check.issues.filter(issue => issue.severity === 'error'), []);
  assert.equal(check.ok, true);
  const resolved = resolvePartConfiguration(drawn, {}, STARTER_CONTEXT);
  const stoff = resolved.solids.find((solid): solid is ResolvedSheet => solid.kind === 'sheet' && solid.body === 'stoff');
  assert.equal(stoff?.openings[0]?.placement, 'edge');
});

test('an axis-aligned polygon push-through becomes a parametric rect opening', () => {
  assert.deepEqual(
    axisAlignedOpeningBox([{ x: -400, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 800 }, { x: -400, y: 800 }]),
    { x: -400, y: 0, width: 800, height: 800 },
  );
  const drawn = writeOpening(STARTER_PIPE_CLOTH_FLAT, 'stoff', 'oeffnung', {
    shape: 'polygon',
    points: [{ x: -400, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 800 }, { x: -400, y: 800 }],
  });
  const hole = drawn.bodies.find(item => item.key === 'stoff');
  assert.ok(hole?.kind === 'sheet');
  assert.equal(hole.holes?.[0]?.shape, 'rect');
  assert.ok(drawn.parameters.some(parameter => parameter.key === 'oeffnungB' && parameter.default === 800));
  assert.equal(validateDefinition(drawn, STARTER_CONTEXT).ok, true);
});
