import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWorkspaceLocation, workspaceHash } from '../src/client/workspaceRoutes.js';

test('parseWorkspaceLocation maps list and document hashes', () => {
  assert.deepEqual(parseWorkspaceLocation(''), { section: 'plans', workbench: true });
  assert.deepEqual(parseWorkspaceLocation('/'), { section: 'plans', workbench: true });
  assert.deepEqual(parseWorkspaceLocation('/produktionen'), { section: 'plans', workbench: true });
  assert.deepEqual(parseWorkspaceLocation('/szenen/abc'), { section: 'plans', workbench: true, sceneId: 'abc' });
  assert.deepEqual(parseWorkspaceLocation('/venues'), { section: 'venues', workbench: true });
  assert.deepEqual(parseWorkspaceLocation('/spielstaetten'), { section: 'venues', workbench: true });
  assert.deepEqual(parseWorkspaceLocation('/spielstaetten/v1'), { section: 'venues', workbench: true, venueId: 'v1' });
  assert.deepEqual(parseWorkspaceLocation('#/next/treasury'), { section: 'treasuryDemo' });
  assert.equal(workspaceHash({ section: 'treasuryDemo' }), '#/next/treasury');
  assert.deepEqual(parseWorkspaceLocation('#/next/theaterkasse'), { section: 'treasuryDemo' });
  assert.deepEqual(parseWorkspaceLocation('/account'), { section: 'account' });
  assert.deepEqual(parseWorkspaceLocation('/konto'), { section: 'account' });
  assert.deepEqual(parseWorkspaceLocation('/administration'), { section: 'admin' });
  assert.deepEqual(parseWorkspaceLocation('/verwaltung'), { section: 'admin' });
  assert.deepEqual(parseWorkspaceLocation('/help'), { section: 'help' });
  assert.deepEqual(parseWorkspaceLocation('/hilfe'), { section: 'help' });
  assert.deepEqual(parseWorkspaceLocation('/help/oberflaechen'), { section: 'help', topic: 'oberflaechen' });
  assert.deepEqual(parseWorkspaceLocation('/hilfe/oberflaechen'), { section: 'help', topic: 'oberflaechen' });
  assert.deepEqual(parseWorkspaceLocation('/next/inventory'), { section: 'bestand', workbench: true });
  assert.deepEqual(parseWorkspaceLocation('/bestand'), { section: 'bestand', workbench: true });
  assert.equal(parseWorkspaceLocation('/einladung/x'), undefined);
});

test('workspaceHash round-trips document locations', () => {
  assert.equal(workspaceHash({ section: 'plans' }), '#/next/productions');
  assert.equal(workspaceHash({ section: 'plans', sceneId: 's1' }), '#/scenes/s1');
  assert.equal(workspaceHash({ section: 'venues' }), '#/next/venues');
  assert.equal(workspaceHash({ section: 'venues', venueId: 'v1' }), '#/next/venues/v1');
  assert.equal(workspaceHash({ section: 'account' }), '#/account');
  assert.equal(workspaceHash({ section: 'admin' }), '#/administration');
  assert.equal(workspaceHash({ section: 'help' }), '#/help');
  assert.equal(workspaceHash({ section: 'help', topic: 'oberflaechen' }), '#/help/oberflaechen');
  assert.equal(workspaceHash({ section: 'bestand' }), '#/next/inventory');
  assert.deepEqual(parseWorkspaceLocation(workspaceHash({ section: 'plans', workbench: true, sceneId: 'a/b' }).slice(1)), {
    section: 'plans', workbench: true, sceneId: 'a/b',
  });
});

test('malformed scene and help hashes fall back through the workspace entry point', () => {
  assert.equal(parseWorkspaceLocation('#/scenes/%XY'), undefined);
  assert.equal(parseWorkspaceLocation('#/help/%XY'), undefined);
});

test('designer routes open the page and a part by id', () => {
  const partId = '5a17e9a0-0000-4000-8000-000000000005';
  assert.deepEqual(parseWorkspaceLocation('/designer'), { section: 'designer', workbench: true });
  assert.deepEqual(parseWorkspaceLocation('#/designer'), { section: 'designer', workbench: true });
  assert.deepEqual(parseWorkspaceLocation(`/designer/${partId}`), { section: 'designer', workbench: true, partId });
  assert.equal(parseWorkspaceLocation('/designer/a/b'), undefined);
  assert.equal(parseWorkspaceLocation('/designer/'), undefined);
  assert.equal(workspaceHash({ section: 'designer' }), '#/next/designer');
  assert.equal(workspaceHash({ section: 'designer', partId }), `#/next/designer/${partId}`);
  assert.deepEqual(parseWorkspaceLocation(workspaceHash({ section: 'designer', partId: 'x y' })), { section: 'designer', workbench: true, partId: 'x y' });
});

test('workbench routes retain production scope and reject malformed paths', () => {
  for (const location of [
    { section: 'plans', workbench: true },
    { section: 'plans', workbench: true, productionId: 'production / 1' },
    { section: 'plans', workbench: true, productionId: 'production / 1', sceneId: 'scene / 2' },
    { section: 'plans', workbench: true, productionId: 'production / 1', page: 'adaptations' },
    { section: 'plans', workbench: true, productionId: 'production / 1', page: 'review' },
    { section: 'plans', workbench: true, productionId: 'production / 1', page: 'documents' },
    { section: 'plans', workbench: true, productionId: 'production / 1', page: 'planning' },
    { section: 'plans', workbench: true, productionId: 'production / 1', page: 'crew', crewSceneId: 'scene / 2' },
    { section: 'designer', workbench: true },
    { section: 'designer', partId: 'part / 1', fromStock: true, workbench: true },
    { section: 'venues', workbench: true },
    { section: 'venues', venueId: 'stage / 1', workbench: true },
    { section: 'bestand', tab: 'parts', workbench: true },
    { section: 'schedule' },
  ] as const) {
    assert.deepEqual(parseWorkspaceLocation(workspaceHash(location)), location);
  }
  assert.deepEqual(parseWorkspaceLocation('#/next/termine'), { section: 'schedule' });
  assert.deepEqual(parseWorkspaceLocation('#/next/produktionen/p/planung'), {
    section: 'plans', workbench: true, productionId: 'p', page: 'planning',
  });
  assert.equal(parseWorkspaceLocation('#/next/produktionen/%XY'), undefined);
  assert.equal(parseWorkspaceLocation('#/next/produktionen/p/buehnenbilder/s/extra'), undefined);
});

test('management URLs round-trip a calendar source and the cross-production task list', () => {
  for (const hash of ['#/next/productions/p/management', '#/next/productions/p/management/tour/s', '#/next/productions/p/management/tasks', '#/next/my-work']) {
    const location = parseWorkspaceLocation(hash);
    assert.ok(location);
    assert.equal(workspaceHash(location), hash);
  }
  assert.equal(parseWorkspaceLocation('#/next/productions/p/management/bogus'), undefined);
});
