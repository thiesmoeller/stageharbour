import test from 'node:test';
import assert from 'node:assert/strict';
import { newRow, type Row } from '../src/shared/management.js';
import { planTemplate } from '../src/shared/managementTemplates.js';

const anchor: Row<'milestone'> = { ...newRow(), kind: 'milestone', productionId: crypto.randomUUID(), title: 'Rehearsal',
  date: '2027-03-03', requires: [] };
const first = { id: crypto.randomUUID(), department: 'construction' as const, title: 'Cut', offsetDays: -7, role: 'Carpentry', requires: [] };
const template: Row<'template'> = { ...newRow(), kind: 'template', scope: 'booking', title: 'Test build', anchor: 'Rehearsal',
  items: [first, { ...first, title: 'Fit', id: crypto.randomUUID(), requires: [first.id], offsetDays: -2 }] };

test('applying a template is idempotent per stop and links generated tasks to one another', () => {
  const target = crypto.randomUUID();
  const created = planTemplate(template, anchor, target, []).map(p => p.task);
  assert.equal(created[0]!.due, '2027-02-24');
  assert.equal(created[1]!.requires[0], created[0]!.id);
  assert.equal(created[0]!.bookingId, target);
  assert.ok(planTemplate(template, anchor, target, created).every(p => p.action === 'keep'));
  assert.ok(planTemplate(template, anchor, crypto.randomUUID(), created).every(p => p.action === 'create'));
});

test('preview respects commitments, preserves duration, and leaves original rows alone', () => {
  const target = crypto.randomUUID();
  const created = planTemplate(template, anchor, target, []).map(p => p.task);
  created[0]!.start = '2027-02-22';
  const moved = { ...anchor, date: '2027-03-05' };
  const proposal = planTemplate(template, moved, target, created);
  assert.equal(proposal[0]!.task.start, '2027-02-24');
  assert.equal(proposal[0]!.task.due, '2027-02-26');
  assert.equal(created[0]!.due, '2027-02-24');
  for (const patch of [{fixed:true}, {state:'done' as const}, {state:'cancelled' as const}]) {
    const review = planTemplate(template, moved, target, created.map(r => ({...r,...patch})));
    assert.ok(review.every(p => p.action === 'keep'));
    assert.equal(review[0]!.task.due, '2027-02-24');
  }
});
