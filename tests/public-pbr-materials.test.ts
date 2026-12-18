import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POLYHAVEN_MATERIAL_LIBRARY, libraryMaterial, libraryTextureUrl, libraryThumbnailUrl, toLibraryRef } from '../src/shared/materialLibrary.js';
import { librarySurfaceTiling } from '../src/client/stage/surfaceMaterials.js';
import { libraryAssetUrl } from '../src/shared/assetHosts.js';

test('Poly Haven finishes use library:polyhaven-* refs and millimetre tile sizes', () => {
  assert.ok(POLYHAVEN_MATERIAL_LIBRARY.length >= 20);
  const ids = new Set<string>();
  for (const item of POLYHAVEN_MATERIAL_LIBRARY) {
    assert.match(item.id, /^polyhaven-[a-z0-9]+(-[a-z0-9]+)*$/, item.id);
    assert.equal(item.source, 'polyhaven');
    assert.ok(item.tileWidthMm && item.tileWidthMm > 0, item.id);
    assert.ok(item.tileHeightMm && item.tileHeightMm > 0, item.id);
    assert.equal(libraryMaterial(toLibraryRef(item.id)), item);
    assert.ok(!ids.has(item.id), item.id);
    ids.add(item.id);
    const albedo = libraryTextureUrl(item, 'albedo');
    assert.ok(albedo?.startsWith('https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/'), item.id);
    assert.equal(libraryThumbnailUrl(item)?.startsWith('https://cdn.polyhaven.com/'), true, item.id);
  }
  assert.equal(libraryMaterial('library:wood-finewood27')?.source, undefined);
});

test('public PBR tile sizes drive millimetre repeats', () => {
  const plywood = libraryMaterial('library:polyhaven-plywood');
  assert.ok(plywood);
  assert.equal(plywood.tileWidthMm, 500);
  assert.deepEqual(
    librarySurfaceTiling(plywood, {}, { faceWidthMm: 2000, faceHeightMm: 1000 }),
    { repeatX: 4, repeatY: 2, rotation: 0 },
  );
  const cabinet = libraryMaterial('library:polyhaven-wood-cabinet-worn-long');
  assert.ok(cabinet);
  assert.deepEqual(
    librarySurfaceTiling(cabinet, {}, { faceWidthMm: 2000, faceHeightMm: 1000 }),
    { repeatX: 2, repeatY: 2, rotation: 0 },
  );
});

test('library asset URLs reject hosts that are not allowlisted', () => {
  assert.equal(libraryAssetUrl('https://ambientcg.com/get?file=WoodFloor043_1K-JPG.zip'), undefined);
  assert.ok(libraryAssetUrl('https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/plywood/plywood_diff_1k.jpg'));
});
