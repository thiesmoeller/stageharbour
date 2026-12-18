import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { patchBasisTranscoderSource } from '../scripts/cspSafeBasisTranscoder.js';

const require = createRequire(import.meta.url);

test('the shipped Basis transcoder can be rewritten so embind invokers do not use eval', async () => {
  const original = await readFile(require.resolve('three/examples/jsm/libs/basis/basis_transcoder.js'), 'utf8');
  assert.match(original, /newFunc\(Function,args\)/);
  const patched = patchBasisTranscoderSource(original);
  assert.doesNotMatch(patched, /newFunc\(Function,args\)/);
  assert.match(patched, /cppInvokerFunc\.apply\(null,\[cppTargetFunc\]\.concat\(wired\)\)/);
  assert.match(patched, /function craftInvokerFunction/);
});
