import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankTask, managementViewSchema, newRow } from '../src/shared/management.js';
import { parseWorkspaceFileText } from '../src/client/local/fileBackup.js';
import { createSeedSnapshot, LOCAL_SEED_IDS } from '../src/client/local/seed.js';
import { parseSnapshot, serializeSnapshot } from '../src/client/local/snapshot.js';
import { createLocalTransport } from '../src/client/local/transport.js';
import type { LocalStore } from '../src/client/local/store.js';
import { materialRequirementsSchema } from '../src/shared/ballast.js';
import { groupWallType } from '../src/shared/inventory.js';
import { buildListsSchema } from '../src/shared/partLists.js';
import { productionStockDemandSchema } from '../src/shared/stockDemand.js';
import { venueRecordSchema } from '../src/shared/venueLibrary.js';

function memoryStore(initial = createSeedSnapshot()): LocalStore {
  let cache = parseSnapshot(initial);
  return {
    getSnapshot() {
      return structuredClone(cache);
    },
    async replaceSnapshot(snapshot) {
      cache = parseSnapshot(snapshot);
    },
    async resetToSeed() {
      cache = createSeedSnapshot();
      return structuredClone(cache);
    },
    async mutate(update) {
      const draft = structuredClone(cache);
      update(draft);
      cache = parseSnapshot(draft);
      return structuredClone(cache);
    },
  };
}

test('seed snapshot parses and survives serialize roundtrip', () => {
  const seed = createSeedSnapshot();
  const parsed = parseSnapshot(seed);
  assert.equal(parsed.workspace.id, LOCAL_SEED_IDS.workspace);
  assert.equal(parsed.inventory.panels.length, 2);
  const again = serializeSnapshot(parsed);
  assert.equal(again.schemaVersion, 3);
  assert.equal(again.inventory.types.length, 2);
});

test('local transport inventory CRUD mutates snapshot', async () => {
  const store = memoryStore();
  const transport = createLocalTransport(store);
  const base = `/api/workspaces/${LOCAL_SEED_IDS.workspace}/inventory`;

  const finishWork = await transport.request(`${base}/finish-work`);
  assert.deepEqual(finishWork, []);

  const type = groupWallType('window', crypto.randomUUID(), crypto.randomUUID());
  const createdType = await transport.request(`${base}/types`, type);
  assert.equal((createdType as { id: string }).id, type.id);

  const panel = await transport.request(`${base}/panels`, {
    label: 'F-99',
    type,
    available: true,
    note: null,
  }) as { id: string; label: string; available: boolean };
  assert.equal(panel.label, 'F-99');

  const patched = await transport.request(`${base}/panels/${panel.id}`, { available: false }, 'PATCH') as { available: boolean };
  assert.equal(patched.available, false);

  const ballast = await transport.request(`${base}/ballast`, { slabs: 4, straps: 2 }, 'PUT');
  assert.deepEqual(ballast, { slabs: 4, straps: 2 });

  await transport.request(`${base}/panels/${panel.id}`, undefined, 'DELETE');
  await transport.request(`${base}/types/${type.id}`, undefined, 'DELETE');

  const snapshot = store.getSnapshot();
  assert.equal(snapshot.inventory.panels.some(item => item.id === panel.id), false);
  assert.equal(snapshot.inventory.types.some(item => item.id === type.id), false);
  assert.deepEqual(snapshot.inventory.ballast, { slabs: 4, straps: 2 });
});

test('local transport requirements endpoint returns schema-valid data', async () => {
  const store = memoryStore();
  const transport = createLocalTransport(store);
  const raw = await transport.request(
    `/api/workspaces/${LOCAL_SEED_IDS.workspace}/productions/${LOCAL_SEED_IDS.production}/venues/${LOCAL_SEED_IDS.venue}/requirements`,
  );
  const parsed = materialRequirementsSchema.parse(raw);
  assert.equal(typeof parsed.required.slabs, 'number');
  assert.equal(typeof parsed.available.straps, 'number');
  assert.equal(typeof parsed.shortage.slabs, 'number');
});

test('local transport stock demand endpoints return schema-valid lists', async () => {
  const transport = createLocalTransport(memoryStore());
  const production = `/api/workspaces/${LOCAL_SEED_IDS.workspace}/productions/${LOCAL_SEED_IDS.production}`;
  const visit = buildListsSchema.parse(await transport.request(`${production}/venues/${LOCAL_SEED_IDS.venue}/stock-demand`));
  assert.ok(visit.scenes.length >= 1);
  assert.ok(visit.objects.length > 0);
  const tour = productionStockDemandSchema.parse(await transport.request(`${production}/stock-demand`));
  assert.deepEqual(tour.visits.map(item => item.venueId), [LOCAL_SEED_IDS.venue]);
  const scene = buildListsSchema.parse(await transport.request(`/api/workspaces/${LOCAL_SEED_IDS.workspace}/scenes/${visit.scenes[0]!.id}/stock-demand`));
  assert.deepEqual(scene.scenes, [visit.scenes[0]]);
});

test('local transport venue PUT creates a new version', async () => {
  const store = memoryStore();
  const transport = createLocalTransport(store);
  const before = venueRecordSchema.parse(
    await transport.request(`/api/workspaces/${LOCAL_SEED_IDS.workspace}/venues/${LOCAL_SEED_IDS.venue}`),
  );
  assert.equal(before.venueVersionId, LOCAL_SEED_IDS.venueVersion);

  const updated = venueRecordSchema.parse(
    await transport.request(
      `/api/workspaces/${LOCAL_SEED_IDS.workspace}/venues/${LOCAL_SEED_IDS.venue}`,
      {
        venueVersionId: LOCAL_SEED_IDS.venueVersion,
        venue: { schemaVersion: 1, width: 9000, depth: 7000 },
      },
      'PUT',
    ),
  );
  assert.notEqual(updated.venueVersionId, LOCAL_SEED_IDS.venueVersion);
  assert.equal(updated.width, 9000);
  assert.equal(updated.depth, 7000);
  assert.equal(store.getSnapshot().venueVersions.length, 2);
});

test('local transport scene DELETE works', async () => {
  const store = memoryStore();
  const transport = createLocalTransport(store);
  const result = await transport.request(
    `/api/workspaces/${LOCAL_SEED_IDS.workspace}/scenes/${LOCAL_SEED_IDS.scene}`,
    undefined,
    'DELETE',
  );
  assert.deepEqual(result, { ok: true });
  assert.equal(store.getSnapshot().scenes.some(scene => scene.id === LOCAL_SEED_IDS.scene), false);
});

test('a concurrent scene save is checked against the revision inside the storage transaction', async () => {
  const store = memoryStore();
  const original = store.getSnapshot().scenes[0]!;
  const newer = { ...original.layout, objects: [] };
  const racingStore: LocalStore = {
    ...store,
    async mutate(update) {
      await store.mutate(draft => {
        const scene = draft.scenes[0]!;
        scene.revision++;
        scene.layout = newer;
      });
      return store.mutate(update);
    },
  };
  await assert.rejects(createLocalTransport(racingStore).request(
    `/api/workspaces/${LOCAL_SEED_IDS.workspace}/scenes/${original.id}/layout`,
    { revision: original.revision, layout: original.layout }, 'PUT',
  ), { status: 409 });
  assert.deepEqual(store.getSnapshot().scenes[0]!.layout, newer);
});

test('schedule edits survive file roundtrip and stale tabs cannot overwrite an import', async () => {
  const store = memoryStore();
  const client = createLocalTransport(store);
  const path = `/api/workspaces/${LOCAL_SEED_IDS.workspace}/schedule`;
  const initial = await client.request(path) as import('../src/shared/schedule.js').SchedulePayload;
  const holidayCalendars = [{ name: 'Region.ics', holidays: [
    { id: 'regional', name: 'Local festival', kind: 'public', start: '2027-02-20', end: '2027-02-21' },
  ] }];
  const events = [...initial.events, {
    id: 'new', title: 'Rehearsal', eventType: 'probentermin', allDay: true, start: '2027-02-20', end: '2027-02-21',
  }];
  await client.request(path, { ...initial, events, holidayCalendars }, 'PUT');
  await assert.rejects(client.request(path, initial, 'PUT'), { status: 409 });
  const restored = memoryStore(JSON.parse(JSON.stringify(serializeSnapshot(store.getSnapshot()))));
  assert.deepEqual(await createLocalTransport(restored).request(path), {
    ...initial, version: 1, events, holidayCalendars,
  });
});

test('version 2 calendars upgrade once, management and counts restore together, stale saves cannot book twice', async () => {
  const { management, ...legacy } = createSeedSnapshot();
  const schedule = {
    version: 7, members: [{id: 'crew', name: 'Ada', color: '#334455'}],
    events: [{id: 'absent', eventType: 'nicht_da', title: 'Urlaub', allDay: true, personId: 'crew',
      start: '2027-01-03', end: '2027-01-04'}],
  };
  const upgraded = parseWorkspaceFileText(JSON.stringify({ ...legacy, schemaVersion: 2, schedule }));
  assert.deepEqual(upgraded.management, []);
  assert.deepEqual(upgraded.schedule, schedule);
  const store = memoryStore(upgraded);
  const client = createLocalTransport(store);
  const base = '/api/workspaces/' + legacy.workspace.id;
  const count = await client.request(base + '/stock/counts', {materialKey: 'concrete-400', quantity: 1}, 'PUT') as {id: string};
  const person = { ...newRow(), kind: 'person', name: 'Ada', skills: [], scheduleMemberId: 'crew' };
  const task = { ...blankTask(LOCAL_SEED_IDS.production), title: 'Wand', ownerId: person.id };
  const supply = {
    ...newRow(), kind: 'supply', title: 'Betonplatte', productionId: task.productionId, taskIds: [task.id],
    countId: count.id, quantity: 3, supplier: '', status: 'received', notes: '', returnRequired: true,
  };
  const save = () => client.request(base + '/management', {put: [task, person, supply], remove: []}, 'PUT');
  const first = managementViewSchema.parse(await save());
  assert.equal(first.canManage && first.canCoordinate, true);
  assert.equal(first.records.length, 3);
  assert.equal(store.getSnapshot().catalog.stockCounts[0]?.quantity, 4);
  await assert.rejects(save(), {status: 409});
  await assert.rejects(client.request(base + '/schedule', {...schedule, members: [], events: []}, 'PUT'), {status: 409});
  const restored = parseWorkspaceFileText(JSON.stringify(serializeSnapshot(store.getSnapshot())));
  assert.deepEqual(restored.schedule, schedule);
  assert.equal(restored.catalog.stockCounts[0]?.quantity, 4);
  assert.deepEqual(await createLocalTransport(memoryStore(restored)).request(base + '/management'), first);
  assert.throws(() => parseWorkspaceFileText(JSON.stringify({...restored, management: [{...task, revision: 1}]})));
});

test('local transport duplicates a venue with full geometry independently', async () => {
  const store = memoryStore(createSeedSnapshot());
  const client = createLocalTransport(store);
  const base = `/api/workspaces/${LOCAL_SEED_IDS.workspace}/venues`;
  const list = await client.request(base) as { id: string; name: string }[];
  assert.ok(list.length >= 1);
  const source = await client.request(`${base}/${list[0]!.id}`) as { id: string; name: string; venueVersionId: string; venue: { width: number; depth: number; notes?: string } };
  const copy = await client.request(`${base}/${source.id}/duplicate`, { name: `${source.name} (Variante B)` }, 'POST') as typeof source;
  assert.notEqual(copy.id, source.id);
  assert.notEqual(copy.venueVersionId, source.venueVersionId);
  assert.equal(copy.name, `${source.name} (Variante B)`);
  assert.deepEqual(copy.venue, source.venue);

  // Modifying the copy does not affect the source venue.
  await client.request(`${base}/${copy.id}`, {
    venueVersionId: copy.venueVersionId,
    venue: { ...copy.venue, width: source.venue.width + 1500 },
  }, 'PUT');
  const sourceAfter = await client.request(`${base}/${source.id}`) as typeof source;
  assert.equal(sourceAfter.venue.width, source.venue.width);
});
