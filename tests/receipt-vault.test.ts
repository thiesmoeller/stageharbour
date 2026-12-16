import assert from 'node:assert/strict';
import { receipt, receiptFixture } from './helpers/receipt.js';
import { test } from 'node:test';
import { ReceiptVaultError } from '../src/server/finance/receipts/vault.js';

const owner = { workspaceId: 'fictional-theater', actorId: 'creator' };
const peer = { workspaceId: owner.workspaceId, actorId: 'peer' };
const finance = { workspaceId: owner.workspaceId, actorId: 'finance' };
const otherFinance = { workspaceId: 'other-theater', actorId: 'finance' };
const failsWith = (code: ReceiptVaultError['code']) => (error: unknown) =>
  error instanceof ReceiptVaultError && error.code === code;

test('vault stores ciphertext and releases a receipt only to its owner or workspace finance', async () => {
  const { events, objects, vault } = receiptFixture();
  const { receiptId } = await vault.upload(owner, receipt);
  const { receiptId: secondId } = await vault.upload(owner, receipt);
  const first = objects.get(`${owner.workspaceId}/${receiptId}`)!;
  const second = objects.get(`${owner.workspaceId}/${secondId}`)!;
  assert.equal(first.ciphertext.length, receipt.length);
  assert(!first.ciphertext.equals(receipt));
  assert(!first.ciphertext.equals(second.ciphertext));
  assert(!first.wrappedKey.equals(second.wrappedKey));

  await assert.rejects(vault.download(peer, receiptId), failsWith('denied'));
  await assert.rejects(vault.download(otherFinance, receiptId), failsWith('denied'));
  await assert.rejects(vault.download({ ...owner, actorId: 'guest' }, receiptId), failsWith('denied'));
  assert.deepEqual(events, []);
  assert.deepEqual(await vault.download(owner, receiptId), { mediaType: 'application/pdf', bytes: receipt });
  assert.deepEqual(await vault.download(finance, receiptId), { mediaType: 'application/pdf', bytes: receipt });
  assert.deepEqual(events, [
    { ...owner, receiptId, ownerId: owner.actorId },
    { ...finance, receiptId, ownerId: owner.actorId },
  ]);
});

test('vault rejects unsafe, unsupported and unscannable inputs before storing an object', async () => {
  const { objects, dependencies, vault } = receiptFixture();
  await assert.rejects(vault.upload(owner, Buffer.from('<svg></svg>')), failsWith('invalid-receipt'));
  await assert.rejects(vault.upload(owner, Buffer.from('%PDF-corrupt')), failsWith('invalid-receipt'));
  await assert.rejects(vault.upload(owner, Buffer.alloc(10 * 1024 * 1024 + 1)), failsWith('invalid-receipt'));
  await assert.rejects(vault.upload({ ...owner, actorId: 'guest' }, receipt), failsWith('denied'));
  dependencies.inspect = async () => { throw new Error('Scanner unavailable'); };
  await assert.rejects(vault.upload(owner, receipt), failsWith('unavailable'));
  assert.equal(objects.size, 0);
});

test('vault rejects ciphertext tampering, metadata tampering and moving an envelope to another address', async () => {
  const { objects, events, vault } = receiptFixture();
  const { receiptId } = await vault.upload(owner, receipt);
  const { receiptId: secondId } = await vault.upload(owner, receipt);
  const path = `${owner.workspaceId}/${receiptId}`;
  const envelope = objects.get(path)!;

  objects.set(path, { ...envelope, ciphertext: Buffer.alloc(envelope.ciphertext.length) });
  await assert.rejects(vault.download(owner, receiptId), failsWith('unavailable'));
  objects.set(path, { ...envelope, ownerId: peer.actorId });
  await assert.rejects(vault.download(peer, receiptId), failsWith('unavailable'));
  objects.set(`${owner.workspaceId}/${secondId}`, envelope);
  await assert.rejects(vault.download(owner, secondId), failsWith('unavailable'));
  objects.set(`${otherFinance.workspaceId}/${receiptId}`, envelope);
  await assert.rejects(vault.download(otherFinance, receiptId), failsWith('unavailable'));
  assert.deepEqual(events, []);
});

test('vault refuses to release plaintext when key or audit dependencies fail', async () => {
  const { dependencies, events, vault } = receiptFixture();
  const { receiptId } = await vault.upload(owner, receipt);
  dependencies.auditRead = async () => { throw new Error('Audit unavailable'); };
  await assert.rejects(vault.download(owner, receiptId), failsWith('unavailable'));
  assert.deepEqual(events, []);

  let auditCalled = false;
  dependencies.auditRead = async () => { auditCalled = true; };
  dependencies.keys.unwrapKey = async () => { throw new Error('Key provider unavailable'); };
  await assert.rejects(vault.download(owner, receiptId), failsWith('unavailable'));
  assert.equal(auditCalled, false);
});

test('vault requires a current finance session bound to the requesting actor', async () => {
  const { vault, dependencies, events } = receiptFixture();
  const { receiptId } = await vault.upload(owner, receipt);
  const session = await dependencies.session(owner);
  dependencies.session = async () => session;
  await assert.rejects(vault.download(peer, receiptId), failsWith('denied'));
  dependencies.session = async () => ({ ...session!, method: 'magic-link' });
  await assert.rejects(vault.download(owner, receiptId), failsWith('denied'));
  assert.deepEqual(events, []);
});
