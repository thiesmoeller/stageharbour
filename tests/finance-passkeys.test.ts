import { receipt, receiptFixture } from './helpers/receipt.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { financeFixture as fixture, origin } from './helpers/financePasskeys.js';

test('finance passkeys require user verification, consume a challenge once and check current access', async () => {
  const { gate, assertion, revoke } = fixture();
  const first = await gate.begin();
  assert.equal(first.options.userVerification, 'required');
  assert.equal(await gate.finish(first.binding, assertion(first.options.challenge, 1)), null);
  const next = await gate.begin();
  const response = assertion(next.options.challenge);
  const token = await gate.finish(next.binding, response);
  assert.ok(token);
  assert.equal(await gate.finish(next.binding, response), null);
  assert.equal((await gate.resolve(token))?.actorId, 'member');
  revoke();
  assert.equal(await gate.resolve(token), null);
});

test('finance passkeys reject a stale signature counter on a fresh challenge', async () => {
  const { gate, assertion } = fixture();
  const login = async (counter: number) => {
    const { binding, options } = await gate.begin();
    return gate.finish(binding, assertion(options.challenge, 5, counter));
  };
  assert.ok(await login(2));
  assert.equal(await login(2), null);
  assert.equal(await login(1), null);
  assert.ok(await login(3));
});

test('private service binds challenges and sessions to secure cookies and invalidates logout', async t => {
  const { createFinanceService } = await import('../src/server/finance/service.js');
  const { gate, assertion } = fixture();
  const { dependencies, events } = receiptFixture();
  const app = createFinanceService(gate, dependencies);
  t.after(() => app.close());
  const url = '/api/finance/passkey';
  const start = await app.inject({ method: 'POST', url, headers: { origin } });
  assert.equal(start.statusCode, 200);
  assert.equal(start.headers['cache-control'], 'no-store');
  const binding = start.cookies[0]!;
  assert.ok(binding.secure && binding.httpOnly && binding.sameSite === 'Strict');
  const payload = assertion(start.json().challenge);
  const verify = { method: 'POST', url: url + '/verify', payload } as const;
  assert.equal((await app.inject({ ...verify, headers: { origin } })).statusCode, 401);
  const result = await app.inject({ ...verify, headers: { origin, cookie: binding.name + '=' + binding.value } });
  assert.equal(result.statusCode, 204);
  const session = result.cookies.find(c => c.name === '__Host-finance')!;
  assert.ok(session.secure && session.httpOnly && session.sameSite === 'Strict' && !session.maxAge);
  const headers = { origin, cookie: session.name + '=' + session.value };
  const upload = { method: 'POST', url: '/api/finance/receipts', headers: { ...headers, 'content-type': 'application/pdf' },
    payload: Buffer.from(receipt) } as const;
  const created = await app.inject(upload);
  assert.equal(created.statusCode, 201);
  const receiptId = created.json().receiptId;
  const download = { url: upload.url + '/' + receiptId, headers };
  const file = await app.inject(download);
  assert.equal(file.statusCode, 200);
  assert.equal(file.headers['content-disposition'], 'attachment');
  assert.equal(file.headers['cache-control'], 'no-store');
  assert.deepEqual(file.rawPayload, receipt);
  assert.deepEqual(events, [{ actorId: 'member', ownerId: 'member', workspaceId: 'hts', receiptId }]);
  dependencies.inspect = async () => { throw new Error('Inspector unavailable'); };
  assert.equal((await app.inject({ ...upload, payload: Buffer.from(receipt) })).statusCode, 503);
  assert.equal((await app.inject({ method: 'POST', url: '/api/finance/logout', headers })).statusCode, 204);
  assert.equal((await app.inject(upload)).statusCode, 401);
  assert.equal((await app.inject(download)).statusCode, 401);
});

test('private service rechecks enrollment for existing HTTP sessions', async t => {
  const { createFinanceService } = await import('../src/server/finance/service.js');
  const cases = [
    { name: 'permission revision changes', change: { revision: '2' } },
    { name: 'directory returns another workspace', change: { workspaceId: 'other' } },
    { name: 'enrollment is revoked', change: null },
    { name: 'treasurer loses the second authenticator', change: { authenticatorCount: 1 } },
  ];
  for (const { name, change } of cases) {
    await t.test(name, async subtest => {
      const { gate, assertion, revoke, updateEnrollment } = fixture();
      updateEnrollment({ roles: ['member', 'treasurer'], authenticatorCount: 2 });
      const { dependencies } = receiptFixture();
      const app = createFinanceService(gate, dependencies);
      subtest.after(() => app.close());
      const start = await app.inject({ method: 'POST', url: '/api/finance/passkey', headers: { origin } });
      assert.equal(start.statusCode, 200);
      const binding = start.cookies[0]!;
      const verified = await app.inject({
        method: 'POST', url: '/api/finance/passkey/verify',
        headers: { origin, cookie: binding.name + '=' + binding.value },
        payload: assertion(start.json().challenge),
      });
      assert.equal(verified.statusCode, 204);
      const session = verified.cookies.find(cookie => cookie.name === '__Host-finance')!;
      const headers = { origin, cookie: session.name + '=' + session.value };
      const upload = () => app.inject({
        method: 'POST', url: '/api/finance/receipts', headers: { ...headers, 'content-type': 'application/pdf' },
        payload: Buffer.from(receipt),
      });
      const created = await upload();
      assert.equal(created.statusCode, 201);
      const download = { url: '/api/finance/receipts/' + created.json().receiptId, headers };
      assert.equal((await app.inject(download)).statusCode, 200);
      if (change) updateEnrollment(change);
      else revoke();
      assert.equal((await app.inject(download)).statusCode, 401);
      assert.equal((await upload()).statusCode, 401);
    });
  }
});
