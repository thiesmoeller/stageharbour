import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { ReceiptVault, type ReceiptEnvelope, type ReceiptVaultDependencies } from '../../src/server/finance/receipts/vault.js';

export const receipt = Buffer.from('%PDF-1.7\nSynthetic fixture accepted by test inspector\n%%EOF');

export function receiptFixture() {
  const objects = new Map<string, ReceiptEnvelope>();
  const events: Parameters<ReceiptVaultDependencies['auditRead']>[0][] = [];
  const wrappingKey = randomBytes(32);
  const dependencies: ReceiptVaultDependencies = {
    session: async ({ actorId, workspaceId }) => {
      if (!['finance', 'creator', 'peer'].includes(actorId)) return null;
      const now = Date.now();
      return { workspaceId, actorId, active: true, method: 'passkey-uv', authenticatorCount: 2, issuedAt: now,
        verifiedAt: now, lastActive: now, roles: actorId === 'finance' ? ['member', 'treasurer'] : ['member'] };
    },
    inspect: async (bytes, mediaType) => bytes.equals(receipt) && mediaType === 'application/pdf',
    auditRead: async (event) => { events.push(event); },
    store: {
      create: async ({ workspaceId, receiptId }, envelope) => {
        const path = `${workspaceId}/${receiptId}`;
        if (objects.has(path)) throw new Error('Already exists');
        objects.set(path, envelope);
      },
      read: async ({ workspaceId, receiptId }) => objects.get(`${workspaceId}/${receiptId}`) ?? null,
    },
    keys: {
      wrapKey: async (key, context) => {
        assert(key.length === 32);
        const nonce = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', wrappingKey, nonce);
        cipher.setAAD(context);
        const ciphertext = Buffer.concat([cipher.update(key), cipher.final()]);
        return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
      },
      unwrapKey: async (wrapped, context) => {
        const decipher = createDecipheriv('aes-256-gcm', wrappingKey, wrapped.subarray(0, 12));
        decipher.setAAD(context);
        decipher.setAuthTag(wrapped.subarray(12, 28));
        return Buffer.concat([decipher.update(wrapped.subarray(28)), decipher.final()]);
      },
    },
  };
  return { dependencies, events, objects, vault: new ReceiptVault(dependencies) };
}
