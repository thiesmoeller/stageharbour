import assert from 'node:assert/strict';
import test from 'node:test';
import { stageViewToolForKey } from '../src/client/keyboard.js';
import { editorCommand } from '../src/client/editor/interactionKeys.js';
import { toolForKey } from '../src/client/designer/modelling/tools.js';

function keyEvent(key: string, init: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean } = {}) {
  return {
    key,
    ctrlKey: !!init.ctrlKey,
    metaKey: !!init.metaKey,
    altKey: !!init.altKey,
    shiftKey: !!init.shiftKey,
    defaultPrevented: false,
    target: null,
  } as KeyboardEvent;
}

test('Raumsicht letters match Designer select/move/rotate/push-pull', () => {
  assert.equal(stageViewToolForKey(' '), 'select');
  assert.equal(stageViewToolForKey('m'), 'translate');
  assert.equal(stageViewToolForKey('M'), 'translate');
  assert.equal(stageViewToolForKey('q'), 'rotate');
  assert.equal(stageViewToolForKey('p'), 'pushPull');
  assert.equal(stageViewToolForKey('b'), 'paint');
  assert.equal(stageViewToolForKey('B'), 'paint');
  assert.equal(toolForKey(' '), 'select');
  assert.equal(toolForKey('m'), 'move');
  assert.equal(toolForKey('q'), 'rotate');
  assert.equal(toolForKey('p'), 'pushpull');
  assert.equal(stageViewToolForKey('r'), undefined);
});

test('editorCommand recognises bare G and Ctrl+G as group', () => {
  assert.equal(editorCommand(keyEvent('g')), 'group');
  assert.equal(editorCommand(keyEvent('G')), 'group');
  assert.equal(editorCommand(keyEvent('g', { ctrlKey: true })), 'group');
  assert.equal(editorCommand(keyEvent('g', { metaKey: true })), 'group');
  assert.equal(editorCommand(keyEvent('g', { altKey: true })), undefined);
});

test('editorCommand keeps clipboard and undo chords', () => {
  assert.equal(editorCommand(keyEvent('z', { ctrlKey: true })), 'undo');
  assert.equal(editorCommand(keyEvent('z', { ctrlKey: true, shiftKey: true })), 'redo');
  assert.equal(editorCommand(keyEvent('y', { metaKey: true })), 'redo');
  assert.equal(editorCommand(keyEvent('s', { ctrlKey: true })), 'save');
  assert.equal(editorCommand(keyEvent('c', { ctrlKey: true })), 'copy');
  assert.equal(editorCommand(keyEvent('Escape')), 'cancel');
  assert.equal(editorCommand(keyEvent('Delete')), 'delete');
});
