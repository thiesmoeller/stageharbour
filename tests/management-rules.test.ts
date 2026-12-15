import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blankTask, managementRecordSchema, newRow, type ManagementRecord, type Row } from '../src/shared/management.js';
import { applyManagementChange } from '../src/shared/managementRules.js';
import { createSeedSnapshot, LOCAL_SEED_IDS } from '../src/client/local/seed.js';
import { localManagementReferences } from '../src/client/local/snapshot.js';

const productionId = LOCAL_SEED_IDS.production;
const actor = { userId: 'local-user', role: 'administrator' } as const;
const refs = localManagementReferences(createSeedSnapshot());
const apply = (put: ManagementRecord[], current: ManagementRecord[] = []) =>
  applyManagementChange(current, { put, remove: [] }, actor, refs).records;
const job = (title: string) => ({...blankTask(productionId), title});

test('dependencies reject cycles through milestones and propagate cancelled prerequisites until reviewed', () => {
  const part = job('Bau');
  const milestone: Row<'milestone'> = {
    ...newRow(), kind: 'milestone', productionId, title: 'Probeaufbau', date: '2027-01-19', requires: [part.id],
  };
  const topcoat = { ...job('Lackieren'), requires: [milestone.id] };
  assert.throws(() => apply([milestone, topcoat, { ...part, requires: [topcoat.id] }]), /Kreis/);
  const plan = apply([milestone, topcoat, { ...part, state: 'cancelled' }]);
  assert.throws(() => apply([{...topcoat, revision: 1, state: 'active'}], plan), /abgesagte/);
  assert.doesNotThrow(() => apply([
    { ...milestone, revision: 1, requires: [] }, { ...topcoat, revision: 1, state: 'active' },
  ], plan));
  assert.throws(() => apply([{...topcoat, revision: 1, requires: [crypto.randomUUID()]}], plan));
});

test('template requirements are self-contained and generated work is unique by scope', () => {
  const item: Row<'template'>['items'][number] = {
    id: crypto.randomUUID(), title: 'Aufbau', department: 'construction', role: 'Bühne', offsetDays: -2, requires: [],
  };
  const template: Row<'template'> = {
    ...newRow(), kind: 'template', title: 'Bau', scope: 'production', anchor: 'Probe', items: [item],
  };
  const generated = { ...job('Aufbau'), templateItemId: item.id };
  assert.throws(() => apply([generated]), /keiner gespeicherten Vorlage/);
  assert.throws(() => apply([{...template, scope: 'booking'}, generated]), /keiner gespeicherten Vorlage/);
  assert.throws(() => apply([{...template, items: [{...item, requires: [item.id]}]}]), /Kreis/);
  assert.throws(() => apply([{...template, items: [{...item, requires: [generated.id]}]}, generated]), /Voraussetzung/);
  const plan = apply([template, generated]);
  assert.throws(() => apply([{...generated, ...newRow()}], plan), /Vorlagenaufgabe/);
  assert.equal(applyManagementChange(plan, {put: [], remove: [{id: template.id, revision: 1}]}, actor, refs).records.length, 1);
  const imported = { ...job('Kostüme'), sourceId: crypto.randomUUID() };
  assert.throws(() => apply([imported, {...imported, ...newRow()}]), /übernommen/);
});

test('dates, scope, drawing revisions and strict operational fields are checked before persistence', () => {
  const task = job('Werkstatt');
  for (const fields of [
    {start: '2027-02-02', due: '2027-02-01'}, {due: '2027-02-30'}, {state: 'waiting'}, {state: 'waiting', waitingReason: 'Farbe'},
    {bookingId: crypto.randomUUID(), performanceId: crypto.randomUUID()}, {actualCost: 1}, {documents: ['javascript:1']},
  ]) assert.equal(managementRecordSchema.safeParse({...task, ...fields}).success, false);
  assert.doesNotThrow(() => apply([{...task, sceneId: LOCAL_SEED_IDS.scene, drawingRevision: 0}]));
  for (const fields of [
    {sceneId: LOCAL_SEED_IDS.scene, drawingRevision: 1}, {exportId: crypto.randomUUID()}, {partId: crypto.randomUUID()},
    {ownerId: crypto.randomUUID()}, {stockId: crypto.randomUUID()}, {bookingId: task.id},
  ]) assert.throws(() => apply([{...task, ...fields}]));
  const session: Row<'session'> = {
    ...newRow(), kind: 'session', productionId, title: 'Probe', allDay: true,
    start: '2027-01-01', end: '2027-01-01', location: '', type: 'rehearsal',
    resourceIds: [], taskIds: [], skills: [], invitations: [], notes: '', headcount: 2,
  };
  assert.equal(managementRecordSchema.safeParse(session).success, false);
  assert.equal(managementRecordSchema.safeParse({...session, end: '2027-01-02'}).success, true);
  assert.equal(managementRecordSchema.safeParse({...session, allDay: false, start: '2027-03-28T02:30:00', end: '2027-03-28T04:30:00'}).success, false);
});
