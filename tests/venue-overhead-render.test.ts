import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TrussMarks } from '../src/client/editor/VenueOverhead.js';
import { newLightingFixture } from '../src/shared/hangPlan.js';
import { venueGeometrySchema } from '../src/shared/layout.js';
import { newTruss } from '../src/shared/truss.js';
import { copyVenueSelection, pasteVenueSelection, removeVenueSelection } from '../src/shared/venueEditing.js';
import { fixtureId } from './helpers/partsFixtures.js';

const hangPoint = { id: fixtureId(21), offsetMm: 0 };
const trusses = [
  { ...newTruss(fixtureId(22), 1000, 1000), hangPoints: [hangPoint] },
  { ...newTruss(fixtureId(23), 4000, 1000), hangPoints: [hangPoint] },
];
const fixture = newLightingFixture(fixtureId(24), trusses[0]!.id, hangPoint.id);
const hangPlan = { fixtures: [fixture] };
const venue = { schemaVersion: 1 as const, width: 8000, depth: 6000, trusses, hangPlan };

test('a fixture marker belongs only to its own truss when two hang points share an ID', () => {
  assert.ok(venueGeometrySchema.safeParse(venue).success);

  const markup = renderToStaticMarkup(createElement(TrussMarks, { trusses, hangPlan }));
  const markers = markup.match(/data-testid="lighting-fixture-mark-[^"]+" x="[^"]+"/g) ?? [];
  assert.deepEqual(markers, [`data-testid="lighting-fixture-mark-${hangPoint.id}" x="945"`]);
});

test('fixture assignments may use the same local hang ID on different trusses', () => {
  const secondFixture = newLightingFixture(fixtureId(25), trusses[1]!.id, hangPoint.id);
  const hangPlan = { fixtures: [fixture, secondFixture] };
  assert.ok(venueGeometrySchema.safeParse({ ...venue, hangPlan }).success);
  const markup = renderToStaticMarkup(createElement(TrussMarks, { trusses, hangPlan }));
  assert.equal((markup.match(/data-testid="lighting-fixture-mark-/g) ?? []).length, 2);
});

test('removing a truss prunes its fixture even when another truss uses the same local hang ID', () => {
  const removed = removeVenueSelection(venue, [fixture.trussId]);
  assert.equal(removed.blocked, false);
  assert.deepEqual(removed.venue.hangPlan?.fixtures, []);
  assert.ok(venueGeometrySchema.safeParse(removed.venue).success);
});

test('copying two trusses remaps each local hang point to its own new ID', () => {
  const clipboard = copyVenueSelection(venue, trusses.map(truss => truss.id));
  assert.ok(clipboard);
  let nextId = 30;
  const pasted = pasteVenueSelection(venue, clipboard, () => fixtureId(nextId++), { x: 0, y: 1000 });
  assert.equal(pasted.ids.length, 2);
  const copiedTrusses = pasted.venue.trusses?.filter(truss => pasted.ids.includes(truss.id));
  assert.ok(copiedTrusses);
  assert.notEqual(copiedTrusses[0]?.hangPoints[0]?.id, copiedTrusses[1]?.hangPoints[0]?.id);
  const copiedFixture = pasted.venue.hangPlan?.fixtures.find(item => item.trussId === copiedTrusses[0]?.id);
  assert.ok(copiedFixture);
  assert.equal(copiedFixture.hangPointId, copiedTrusses[0]?.hangPoints[0]?.id);
});
