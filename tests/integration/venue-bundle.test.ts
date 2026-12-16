import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { bootstrapAdministrator } from '../../src/server/identity/bootstrap.js';
import { localFilesystem } from '../../src/server/exports/storage.js';
import {
  adaptation, production, scene, venue, venueReference, venueVersion,
} from '../../src/server/db/schema.js';
import {
  exportVenueBundle, importVenueBundle, pruneNonVenueWorkspaceData, readVenueBundle, writeVenueBundle,
} from '../../src/server/venues/venueBundle.js';
import { emptyLayout } from '../../src/shared/layout.js';
import { testAdministrator, testDatabase } from '../helpers/database.js';
import { pngBytes } from '../helpers/references.js';

let source: Awaited<ReturnType<typeof testDatabase>>;
let target: Awaited<ReturnType<typeof testDatabase>>;

before(async () => {
  source = await testDatabase();
  target = await testDatabase();
  await bootstrapAdministrator(source.db, source.config, testAdministrator);
  await bootstrapAdministrator(target.db, target.config, testAdministrator);
});
after(async () => {
  await source?.dispose();
  await target?.dispose();
});

test('venue bundle round-trip keeps Spielstätten, versions and underlay bytes', async () => {
  const venueId = randomUUID();
  const versionId = randomUUID();
  const fileId = randomUUID();
  const storageKey = `${source.config.WORKSPACE_ID}/venue-references/${fileId}`;
  const bytes = pngBytes(12, 6);
  const geometry = {
    schemaVersion: 1 as const,
    width: 9000,
    depth: 7000,
    outline: [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 7000 }, { x: 0, y: 7000 }],
    trace: { fileId, page: 1, rotationDeg: 90 },
  };
  const storage = localFilesystem(source.config.STORAGE_DIR);
  await storage.put(storageKey, bytes);
  await source.db.insert(venue).values({ id: venueId, workspaceId: source.config.WORKSPACE_ID, name: 'Goldbekhaus' });
  await source.db.insert(venueVersion).values({
    id: versionId, workspaceId: source.config.WORKSPACE_ID, venueId, geometry, createdAt: new Date('2024-06-01T12:00:00Z'),
  });
  await source.db.insert(venueReference).values({
    id: fileId,
    workspaceId: source.config.WORKSPACE_ID,
    kind: 'image',
    mediaType: 'image/png',
    originalName: 'grundriss.png',
    storageKey,
    pixelWidth: 12,
    pixelHeight: 6,
  });

  const bundle = await exportVenueBundle(source.db, localFilesystem(source.config.STORAGE_DIR), source.config.WORKSPACE_ID);
  assert.equal(bundle.venues.length, 1);
  assert.equal(bundle.venues[0]!.name, 'Goldbekhaus');
  assert.equal(bundle.references.length, 1);

  const dir = `${target.config.STORAGE_DIR}/../venue-bundle-roundtrip`;
  await writeVenueBundle(dir, bundle);
  const reloaded = await readVenueBundle(dir);
  const result = await importVenueBundle(
    target.db, localFilesystem(target.config.STORAGE_DIR), target.config.WORKSPACE_ID, reloaded,
  );
  assert.deepEqual(result, { venues: 1, versions: 1, references: 1 });

  const [importedVenue] = await target.db.select().from(venue)
    .where(eq(venue.workspaceId, target.config.WORKSPACE_ID));
  assert.equal(importedVenue!.id, venueId);
  assert.equal(importedVenue!.name, 'Goldbekhaus');
  const [importedVersion] = await target.db.select().from(venueVersion)
    .where(eq(venueVersion.workspaceId, target.config.WORKSPACE_ID));
  assert.equal(importedVersion!.id, versionId);
  assert.equal((importedVersion!.geometry as { trace?: { fileId?: string } }).trace?.fileId, fileId);
  const [importedRef] = await target.db.select().from(venueReference)
    .where(eq(venueReference.workspaceId, target.config.WORKSPACE_ID));
  assert.equal(importedRef!.id, fileId);
  assert.equal(importedRef!.originalName, 'grundriss.png');
  const importedBytes = await localFilesystem(target.config.STORAGE_DIR).get(importedRef!.storageKey);
  assert.deepEqual(importedBytes, bytes);
});

test('prune removes productions and scenes but keeps venues and underlays', async () => {
  const workspaceId = source.config.WORKSPACE_ID;
  const [existingVenue] = await source.db.select().from(venue).where(eq(venue.workspaceId, workspaceId));
  assert.ok(existingVenue);
  const [existingVersion] = await source.db.select().from(venueVersion).where(eq(venueVersion.workspaceId, workspaceId));
  assert.ok(existingVersion);
  const productionId = randomUUID();
  const adaptationId = randomUUID();
  await source.db.insert(production).values({ id: productionId, workspaceId, name: 'Alte Produktion' });
  await source.db.insert(adaptation).values({
    id: adaptationId, workspaceId, productionId, venueVersionId: existingVersion!.id,
  });
  await source.db.insert(scene).values({
    id: randomUUID(), workspaceId, adaptationId, name: 'Altes Bühnenbild', revision: 0, layout: emptyLayout(),
  });

  const pruned = await pruneNonVenueWorkspaceData(source.db, workspaceId);
  assert.equal(pruned.scenes, 1);
  assert.equal(pruned.productions, 1);

  assert.equal((await source.db.select().from(scene).where(eq(scene.workspaceId, workspaceId))).length, 0);
  assert.equal((await source.db.select().from(production).where(eq(production.workspaceId, workspaceId))).length, 0);
  assert.equal((await source.db.select().from(venue).where(eq(venue.workspaceId, workspaceId))).length, 1);
  assert.equal((await source.db.select().from(venueReference).where(eq(venueReference.workspaceId, workspaceId))).length, 1);
});
