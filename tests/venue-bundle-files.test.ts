import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readVenueBundle, writeVenueBundle } from '../src/server/venues/venueBundle.js';
import { pngBytes } from './helpers/references.js';

const dirs: string[] = [];
after(async () => {
  await Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true })));
});

test('venue bundle directory round-trips manifest and underlay bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'venue-bundle-'));
  dirs.push(dir);
  const fileId = randomUUID();
  const venueId = randomUUID();
  const versionId = randomUUID();
  const bytes = pngBytes(10, 5);
  const relative = `${fileId}.png`;
  await writeVenueBundle(dir, {
    schemaVersion: 1,
    exportedAt: '2024-06-01T12:00:00.000Z',
    sourceWorkspaceId: randomUUID(),
    venues: [{
      id: venueId,
      name: 'mut! theater',
      versions: [{
        id: versionId,
        createdAt: '2024-06-01T12:00:00.000Z',
        geometry: { schemaVersion: 1, width: 8000, depth: 6000, trace: { fileId } },
      }],
    }],
    references: [{
      id: fileId,
      kind: 'image',
      mediaType: 'image/png',
      originalName: 'plan.png',
      pixelWidth: 10,
      pixelHeight: 5,
      createdAt: '2024-06-01T12:00:00.000Z',
      file: relative,
    }],
    files: new Map([[relative, bytes]]),
  });

  const loaded = await readVenueBundle(dir);
  assert.equal(loaded.venues[0]!.name, 'mut! theater');
  assert.equal(loaded.references[0]!.id, fileId);
  assert.deepEqual(loaded.files.get(relative), bytes);
});
