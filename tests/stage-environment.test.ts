import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Texture } from 'three';
import { createStageEnvironmentCache, type StageEnvironmentFactory } from '../src/client/stage/environment.js';
import { LIGHT_THEME_IDS, LIGHT_THEMES } from '../src/client/stage/lightThemes.js';
import type { StageRenderer } from '../src/client/stage/renderer.js';

function fakeFactory() {
  const generated: { renderer: StageRenderer; texture: Texture; disposed: boolean }[] = [];
  const generate: StageEnvironmentFactory = renderer => {
    const texture = new Texture();
    const entry = { renderer, texture, disposed: false };
    generated.push(entry);
    return { texture, dispose: () => { entry.disposed = true; } };
  };
  return { generate, generated };
}

test('one renderer reuses a single environment map until the last user releases it', () => {
  const { generate, generated } = fakeFactory();
  const cache = createStageEnvironmentCache(generate);
  const renderer = {} as StageRenderer;
  const first = cache.acquire(renderer);
  const second = cache.acquire(renderer);
  assert.equal(generated.length, 1);
  assert.equal(first.texture, second.texture);
  assert.equal(cache.references(renderer), 2);
  first.release();
  assert.equal(generated[0]!.disposed, false);
  assert.equal(cache.references(renderer), 1);
  second.release();
  assert.equal(generated[0]!.disposed, true);
  assert.equal(cache.references(renderer), 0);
});

test('a later acquire after the last release bakes a new map', () => {
  const { generate, generated } = fakeFactory();
  const cache = createStageEnvironmentCache(generate);
  const renderer = {} as StageRenderer;
  cache.acquire(renderer).release();
  const next = cache.acquire(renderer);
  assert.equal(generated.length, 2);
  assert.equal(generated[0]!.disposed, true);
  assert.equal(next.texture, generated[1]!.texture);
  next.release();
});

test('two renderers keep independent environment maps', () => {
  const { generate, generated } = fakeFactory();
  const cache = createStageEnvironmentCache(generate);
  const a = {} as StageRenderer, b = {} as StageRenderer;
  const left = cache.acquire(a), right = cache.acquire(b);
  assert.equal(generated.length, 2);
  assert.notEqual(left.texture, right.texture);
  left.release();
  assert.equal(generated[0]!.disposed, true);
  assert.equal(generated[1]!.disposed, false);
  right.release();
  assert.equal(generated[1]!.disposed, true);
});

test('releasing twice does not dispose a map another user still holds', () => {
  const { generate, generated } = fakeFactory();
  const cache = createStageEnvironmentCache(generate);
  const renderer = {} as StageRenderer;
  const first = cache.acquire(renderer);
  const second = cache.acquire(renderer);
  first.release();
  first.release();
  assert.equal(cache.references(renderer), 1);
  assert.equal(generated[0]!.disposed, false);
  second.release();
  assert.equal(generated[0]!.disposed, true);
});

test('every light theme sets an IBL intensity that leaves the key lights in charge', () => {
  assert.equal(LIGHT_THEMES.studio.environmentIntensity, 0.6);
  assert.equal(LIGHT_THEMES.paper.environmentIntensity, 0.55);
  assert.equal(LIGHT_THEMES.sunset.environmentIntensity, 0.45);
  for (const id of LIGHT_THEME_IDS) {
    const intensity = LIGHT_THEMES[id].environmentIntensity;
    assert.ok(intensity > 0 && intensity < 1, id);
  }
  assert.ok(LIGHT_THEMES.sunset.environmentIntensity < LIGHT_THEMES.studio.environmentIntensity);
});
