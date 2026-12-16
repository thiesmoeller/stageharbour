import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectSceneIssues } from '../src/client/workbench/sceneIssues.js';
import { venueGeometrySchema } from '../src/shared/layout.js';
import type { LayoutObjectResolution } from '../src/shared/layoutObjects.js';
import type { BuildLists } from '../src/shared/partLists.js';

test('issue identity survives renaming and reordering affected objects', () => {
  const venue = venueGeometrySchema.parse({ schemaVersion: 1, width: 8000, depth: 6000 });
  const resolution: LayoutObjectResolution = {
    objects: [], byId: new Map(),
    issues: [{ kind: 'part', objectId: 'wall', issue: {
      code: 'unknown-variant', severity: 'error', message: 'Variante fehlt', variant: 'test',
    }, message: 'Erste Wand: Variante fehlt' }],
  };
  const stock: BuildLists['stock']['warnings'] = [{
    kind: 'duplicate', key: 'duplicate:scene:item', scene: null, objectIds: ['wall', 'other'], stockItemId: 'item',
    message: 'Bestandsstück ist mehrfach zugeordnet.',
  }];
  const before = projectSceneIssues(venue, resolution, stock);
  const [unresolved] = resolution.issues;
  const after = projectSceneIssues(venue, { ...resolution, issues: [{ ...unresolved!, message: 'Umbenannte Wand: Variante fehlt' }] },
    [{ ...stock[0]!, objectIds: ['other', 'wall'] }]);
  assert.deepEqual(after.map(issue => issue.key), before.map(issue => issue.key));
  assert.equal(after[0]?.severity, 'error');
  assert.equal(after[0]?.message, 'Umbenannte Wand: Variante fehlt');
});
