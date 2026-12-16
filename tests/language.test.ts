import assert from 'node:assert/strict';
import test from 'node:test';
import { preferredLanguage } from '../src/client/i18n.js';
import { dispatchCommand, uniqueCommands } from '../src/client/workbench/commands.js';

test('a saved language wins, then browser preferences, then English', () => {
  assert.equal(preferredLanguage('en', ['de-DE']), 'en');
  assert.equal(preferredLanguage('de', ['en-GB']), 'de');
  assert.equal(preferredLanguage('invalid', ['fr-FR', 'de-CH']), 'de');
  assert.equal(preferredLanguage(null, ['fr-FR', 'en-AU', 'de']), 'en');
  assert.equal(preferredLanguage(null, ['ja-JP']), 'en');
});

test('one palette entry per ID preserves the first registered handler and list order', () => {
  const calls: string[] = [];
  const first = { id: 'properties', label: 'Properties', run: () => { calls.push('editor'); } };
  const duplicate = { ...first, label: 'Eigenschaften', run: () => { calls.push('duplicate'); } };
  const other = { id: 'venues', label: 'Venues', run: () => {} };
  const entries = uniqueCommands([first, other, duplicate]);
  assert.deepEqual(entries, [first, other]);
  assert.equal(dispatchCommand(entries[0]!), true);
  assert.deepEqual(calls, ['editor']);
});
