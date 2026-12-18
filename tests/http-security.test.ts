import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {
  contentSecurityPolicyForOAuthConsent,
  hardenHttp,
  privateRequestOptions,
} from '../src/server/httpSecurity.js';

test('hosted pages block framing and unrelated scripts, keep secrets out of referrers and caches', async t => {
  const app = Fastify();
  t.after(() => app.close());
  hardenHttp(app, 'https://stage.example', true);
  app.get('/', async () => 'page');
  app.get('/api/me', async () => 'private');
  const page = await app.inject('/');
  assert.match(String(page.headers['content-security-policy']), /frame-ancestors 'none'/);
  assert.match(String(page.headers['content-security-policy']), /script-src 'self' 'wasm-unsafe-eval';/);
  const csp = String(page.headers['content-security-policy']);
  assert.match(csp, /img-src[^;]*https:\/\/dl\.polyhaven\.org/);
  assert.match(csp, /img-src[^;]*https:\/\/cdn\.polyhaven\.com/);
  assert.match(csp, /connect-src[^;]*https:\/\/dl\.polyhaven\.org/);
  assert.match(csp, /connect-src[^;]*https:\/\/cdn\.polyhaven\.com/);
  assert.match(csp, /connect-src[^;]*https:\/\/editor\.pascal\.app/);
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
  assert.match(String(page.headers['strict-transport-security']), /max-age=31536000/);
  assert.equal((await app.inject('/api/me')).headers['cache-control'], 'no-store');
});

test('OAuth consent CSP extends form-action for registered loopback and custom-scheme redirects', () => {
  const loopback = contentSecurityPolicyForOAuthConsent('http://localhost:8787/callback');
  assert.match(loopback, /form-action 'self' http:\/\/localhost:8787/);
  assert.doesNotMatch(loopback, /sh_code_|callback\?/);

  const loopbackIp = contentSecurityPolicyForOAuthConsent('http://127.0.0.1:43210/callback');
  assert.match(loopbackIp, /form-action 'self' http:\/\/127\.0\.0\.1:43210/);

  const cursor = contentSecurityPolicyForOAuthConsent('cursor://anysphere.cursor-mcp/oauth/callback');
  assert.match(cursor, /form-action 'self' cursor:/);

  const httpsClient = contentSecurityPolicyForOAuthConsent('https://app.example/oauth/callback');
  assert.match(httpsClient, /form-action 'self' https:\/\/app\.example/);
});

test('hardenHttp preserves a route-set Content-Security-Policy (OAuth consent form-action)', async t => {
  const app = Fastify();
  t.after(() => app.close());
  hardenHttp(app, 'https://stage.example', true);
  app.get('/oauth/authorize', async (_request, reply) => {
    reply.header('Content-Security-Policy', contentSecurityPolicyForOAuthConsent('http://localhost:8787/callback'));
    return 'consent';
  });
  const res = await app.inject('/oauth/authorize');
  assert.match(String(res.headers['content-security-policy']), /form-action 'self' http:\/\/localhost:8787/);
});

test('production rejects cross-site and missing-origin writes before the handler, allows OIDC callbacks', async t => {
  const app = Fastify();
  t.after(() => app.close());
  const origin = 'https://stage.example';
  hardenHttp(app, origin, true);
  app.post('/api/action', async () => 'ok');
  app.get('/api/auth/callback/pocket-id', async () => 'ok');
  for (const headers of [{}, { origin: 'https://other.example' }, { origin, 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await app.inject({ method: 'POST', url: '/api/action', headers })).statusCode, 403);
  }
  assert.equal((await app.inject({ method: 'POST', url: '/api/action', headers: { origin } })).statusCode, 200);
  assert.equal((await app.inject('/api/auth/callback/pocket-id')).statusCode, 200);
});

test('production OAuth consent POST is exempt from Origin CSRF (Cursor sends Sec-Fetch-Site: cross-site)', async t => {
  const app = Fastify();
  t.after(() => app.close());
  const origin = 'https://stage.example';
  hardenHttp(app, origin, true);
  app.post('/oauth/authorize', async () => 'ok');
  assert.equal((await app.inject({ method: 'POST', url: '/oauth/authorize' })).statusCode, 200);
  assert.equal((await app.inject({ method: 'POST', url: '/oauth/authorize', headers: { origin } })).statusCode, 200);
  assert.equal((await app.inject({
    method: 'POST', url: '/oauth/authorize', headers: { origin, 'sec-fetch-site': 'cross-site' },
  })).statusCode, 200);
  assert.equal((await app.inject({
    method: 'POST', url: '/oauth/authorize', headers: { origin: 'https://evil.example' },
  })).statusCode, 200);
});

test('request logs and missing routes never reflect secret paths or query strings', async t => {
  const lines: string[] = [];
  const app = Fastify({ logger: { stream: { write(line: string) { lines.push(line); } } }, ...privateRequestOptions() });
  t.after(() => app.close());
  hardenHttp(app, 'https://stage.example', true);
  app.get('/api/invitations/:token', async () => 'ok');
  await app.inject('/api/invitations/secretValue?token=otherSecret');
  const missing = await app.inject('/missing/secretValue?token=otherSecret');
  assert.equal(missing.statusCode, 404);
  assert.doesNotMatch(missing.body + lines.join(''), /secretValue|otherSecret/);
  assert.match(lines.join(''), /invitations\/:token/);
});
