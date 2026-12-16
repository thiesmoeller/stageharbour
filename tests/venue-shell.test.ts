import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyGeometryDocument } from '../src/shared/parts/modelGeometry/document.js';
import { placementOf } from '../src/shared/parts/modelGeometry/placement.js';
import { documentValid } from '../src/shared/parts/modelGeometry/validate.js';
import { addCurvedWall, appendWallBox, ensureVenueShell, migrateWallsToShell } from '../src/shared/venueShell.js';
import type { VenueGeometry } from '../src/shared/layout.js';

function sampleVenue(walls: VenueGeometry['walls']): VenueGeometry {
  return { schemaVersion: 1, width: 12000, depth: 10000, walls };
}

test('curved wall with door gap extrudes two valid solids', () => {
  const built = addCurvedWall(emptyGeometryDocument(), {
    center: { x: 6000, y: 8000 },
    radius: 4000,
    startDeg: -60,
    endDeg: 60,
    thickness: 200,
    height: 4000,
    segments: 24,
    opening: { startDeg: -10, endDeg: 10 },
  });
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.equal(documentValid(built.document).ok, true);
  // Opening = gap between two annular sectors (avoids self-intersecting bites).
  assert.equal(built.document.bodies.length, 2);
  assert.ok(built.document.bodies.every(body => body.solid));
  const place = placementOf(built.document);
  assert.ok(place.triangleCount > 0);
  assert.ok(place.bounds.max.y - place.bounds.min.y >= 3999);
  assert.ok(place.planOutline.length >= 8);
});

test('curved wall rejects opening outside the arc', () => {
  const built = addCurvedWall(emptyGeometryDocument(), {
    center: { x: 0, y: 0 },
    radius: 2000,
    startDeg: 0,
    endDeg: 90,
    thickness: 150,
    height: 3000,
    opening: { startDeg: -10, endDeg: 10 },
  });
  assert.equal(built.ok, false);
});

test('migrateWallsToShell bakes boxes and clears walls', () => {
  const venue = sampleVenue([{
    id: '11111111-1111-4111-8111-111111111111',
    label: 'Wand',
    x: 2000, y: 3000, rotation: 90,
    width: 4000, height: 3500, thickness: 200,
  }]);
  const next = migrateWallsToShell(venue);
  assert.equal(next.walls?.length ?? 0, 0);
  assert.ok(next.shell);
  assert.equal(next.shell!.bodies.length, 1);
  assert.equal(documentValid(next.shell!).ok, true);
});

test('ensureVenueShell is idempotent after migration', () => {
  const venue = sampleVenue([{
    id: '22222222-2222-4222-8222-222222222222',
    label: 'Wand',
    x: 1000, y: 1000, rotation: 0,
    width: 2000, height: 2400, thickness: 120,
  }]);
  const once = ensureVenueShell(venue);
  const twice = ensureVenueShell(once);
  assert.equal(once.shell!.bodies.length, twice.shell!.bodies.length);
  assert.equal(twice.walls?.length ?? 0, 0);
});

test('appendWallBox stacks onto an existing shell', () => {
  const first = appendWallBox(emptyGeometryDocument(), {
    id: '33333333-3333-4333-8333-333333333333',
    label: 'A',
    x: 500, y: 500, rotation: 0,
    width: 1000, height: 2000, thickness: 100,
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const second = appendWallBox(first.document, {
    id: '44444444-4444-4444-8444-444444444444',
    label: 'B',
    x: 2500, y: 500, rotation: 0,
    width: 1000, height: 2000, thickness: 100,
  });
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.document.bodies.length, 2);
});
