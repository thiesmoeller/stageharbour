import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { FinancePasskeys } from '../../src/server/finance/passkeys.js';

export const origin = 'https://kasse.example.org';
const rp = new URL(origin).hostname;
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest();

// Local, synthetic WebAuthn credential with an ES256 signature.
export function financeFixture() {
  const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { x, y } = keys.publicKey.export({ format: 'jwk' });
  const publicKey = isoCBOR.encode(new Map<number, number | Uint8Array<ArrayBuffer>>([
    [1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x!, 'base64url')], [-3, Buffer.from(y!, 'base64url')],
  ]));
  const id = 'Y3JlZA';
  type Enrollment = NonNullable<Awaited<ReturnType<ConstructorParameters<typeof FinancePasskeys>[2]['load']>>>;
  let enrollment: Enrollment | null = {
    actorId: 'member', workspaceId: 'hts', revision: '1', roles: ['member'],
    userHandle: 'dXNlcg', authenticatorCount: 1, credential: { id, publicKey, counter: 0 },
  };
  const gate = new FinancePasskeys(origin, 'https://stage.example.org', {
    load: async credentialId => credentialId === id ? enrollment : null,
    advanceCounter: async (previous, counter) => {
      if (previous !== enrollment) return false;
      enrollment = { ...previous, credential: { ...previous.credential, counter } };
      return true;
    },
  });
  function assertion(challenge: string, flags = 5, counter = 0) {
    const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }));
    const auth = Buffer.concat([digest(rp), Buffer.from([flags, 0, 0, 0, 0])]);
    auth.writeUInt32BE(counter, 33);
    return { id, rawId: id, type: 'public-key' as const, clientExtensionResults: {}, response: {
      clientDataJSON: client.toString('base64url'), authenticatorData: auth.toString('base64url'), userHandle: 'dXNlcg',
      signature: sign('sha256', Buffer.concat([auth, digest(client)]), keys.privateKey).toString('base64url'),
    } };
  }
  function updateEnrollment(change: Partial<Enrollment>) {
    assert.ok(enrollment);
    enrollment = { ...enrollment, ...change };
  }
  return { gate, assertion, updateEnrollment, revoke: () => { enrollment = null; } };
}
