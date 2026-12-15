import test from 'node:test';
import assert from 'node:assert/strict';
import { samplePlan } from '../src/client/productionPlanning/sample.js';
import { makeHandoff, handoffSchema } from '../src/shared/managementTransfer.js';
import { LOCAL_SEED_IDS } from '../src/client/local/seed.js';

test('operational handoff contains no free text or financial fields, and rejects unexpected input', () => {
  const plan = samplePlan('Never shared');
  plan.tasks[0]!.label = 'Private task';
  const file = makeHandoff(plan, LOCAL_SEED_IDS.production);
  assert.doesNotMatch(JSON.stringify(file), /Never shared|Private task|Februar|Saal|Cents|capacity|actuals|terms|notes/);
  assert.equal(file.bookings[0]!.performances.length, 2);
  assert.equal(file.tasks.length, 4);
  assert.ok(!handoffSchema.safeParse({...file, plan}).success);
  assert.ok(!handoffSchema.safeParse({...file, tasks: [plan.tasks[0]]}).success);
});
