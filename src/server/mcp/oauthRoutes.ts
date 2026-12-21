import crypto from 'node:crypto';
import { fromNodeHeaders } from 'better-auth/node';
import { and, eq, gt, isNull, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ApiTokenFinanceScope, ApiTokenScope } from '../../shared/apiTokens.js';
import type { Database } from '../db/connection.js';
import {
  membership,
  oauthAuthorizationCode,
  oauthClient,
  oauthToken,
  workspace,
} from '../db/schema.js';
import type { createAuth } from '../identity/auth.js';
import { contentSecurityPolicyForOAuthConsent } from '../httpSecurity.js';
import {
  hashApiToken,
  OAUTH_ACCESS_TOKEN_PREFIX,
  OAUTH_REFRESH_TOKEN_PREFIX,
} from './tokens.js';

const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const ACCESS_TOKEN_TTL_SEC = 3600; // 1 hour
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const FORBIDDEN_REDIRECT_PROTOCOLS = new Set([
  'javascript:',
  'data:',
  'vbscript:',
  'file:',
  'blob:',
  'about:',
]);

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function isAllowedRedirectUri(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (FORBIDDEN_REDIRECT_PROTOCOLS.has(parsed.protocol)) return false;
  if (parsed.hash) return false;
  if (parsed.protocol === 'https:') return Boolean(parsed.hostname);
  if (parsed.protocol === 'http:') {
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]';
  }
  // Custom desktop app URI schemes (e.g. cursor://anysphere.cursor-mcp/oauth/callback, vscode://...)
  return /^[a-z][a-z0-9+.-]*:$/.test(parsed.protocol);
}

function verifyPkceS256(codeVerifier: string, expectedChallenge: string): boolean {
  if (codeVerifier.length < 43 || codeVerifier.length > 128) return false;
  const computed = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  const a = Buffer.from(computed);
  const b = Buffer.from(expectedChallenge);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function safeEqualHex(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex);
  const b = Buffer.from(bHex);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function normalizeScopeString(scope: ApiTokenScope, financeScope: ApiTokenFinanceScope = 'none'): string {
  const parts = scope === 'write' ? ['mcp:write', 'mcp:read'] : ['mcp:read'];
  if (financeScope === 'write') parts.push('finance:write', 'finance:read');
  else if (financeScope === 'read') parts.push('finance:read');
  return parts.join(' ');
}

function requestedFinanceScope(raw: string | undefined): ApiTokenFinanceScope {
  if (!raw) return 'none';
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  if (parts.includes('finance:write')) return 'write';
  if (parts.includes('finance:read')) return 'read';
  return 'none';
}

function requestedScopeToApiScope(raw: string | undefined): ApiTokenScope {
  if (!raw) return 'write';
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'write';
  if (parts.includes('mcp:write') || parts.includes('write')) return 'write';
  if (parts.includes('mcp:read') || parts.includes('read')) return 'read';
  return 'write';
}

function parseFormOrJson(body: unknown): Record<string, string> {
  if (!body || typeof body !== 'object') return {};
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (typeof v === 'string') result[k] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') result[k] = String(v);
  }
  return result;
}

function extractBasicClientAuth(header: string | undefined): { clientId?: string; clientSecret?: string } {
  if (!header) return {};
  const match = /^Basic\s+(\S+)$/i.exec(header.trim());
  if (!match) return {};
  try {
    const decoded = Buffer.from(match[1]!, 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep < 0) return {};
    return {
      clientId: decodeURIComponent(decoded.slice(0, sep)),
      clientSecret: decodeURIComponent(decoded.slice(sep + 1)),
    };
  } catch {
    return {};
  }
}

function appendQuery(baseUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(baseUri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') url.searchParams.set(k, v);
  }
  return url.toString();
}

/** Allow Chrome to follow the consent form's 302 to a registered (possibly loopback) redirect_uri. */
function allowConsentFormRedirect(reply: { header(name: string, value: string): unknown }, redirectUri: string): void {
  reply.header('Content-Security-Policy', contentSecurityPolicyForOAuthConsent(redirectUri));
}

function renderHtmlPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} — StageHarbour</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f5f3ef; color: #1c1b19;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #141413; color: #f2efe9; }
      .card { background: #1e1e1c !important; border-color: #32312d !important; }
      select, .scope-opt { background: #141413 !important; border-color: #32312d !important; color: #f2efe9 !important; }
      .muted { color: #a7a39a !important; }
    }
    .card {
      width: 100%; max-width: 440px; background: #fff; border: 1px solid #dfd9ce;
      border-radius: 12px; padding: 28px; box-shadow: 0 10px 30px rgba(0,0,0,0.06);
    }
    .eyebrow { font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase; color: #7a7367; margin: 0 0 8px; }
    h1 { font-size: 20px; margin: 0 0 10px; line-height: 1.3; }
    p { font-size: 14px; line-height: 1.5; margin: 0 0 16px; }
    .muted { color: #615b51; font-size: 13px; }
    label.field { display: block; font-size: 13px; font-weight: 600; margin: 14px 0 6px; }
    select {
      width: 100%; padding: 9px 10px; border-radius: 8px; border: 1px solid #cfc8bc;
      background: #fff; font-size: 14px;
    }
    .scope-opt {
      display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px;
      border: 1px solid #dfd9ce; border-radius: 8px; margin-bottom: 8px; cursor: pointer;
    }
    .scope-opt input { margin-top: 3px; }
    .scope-opt strong { display: block; font-size: 14px; }
    .actions { display: flex; gap: 10px; margin-top: 22px; }
    button {
      flex: 1; padding: 10px 14px; border-radius: 8px; font-size: 14px; font-weight: 600;
      cursor: pointer; border: 1px solid transparent;
    }
    button.primary { background: #1d4ed8; color: #fff; }
    button.secondary { background: transparent; border-color: #cfc8bc; color: inherit; }
  </style>
</head>
<body>
  <main class="card">${body}</main>
</body>
</html>`;
}

export function registerMcpOAuthRoutes(
  app: FastifyInstance,
  db: Database,
  auth: ReturnType<typeof createAuth>,
  origin: string,
  clock: () => Date,
) {
  const normalizedOrigin = origin.replace(/\/+$/, '');
  const mcpResource = `${normalizedOrigin}/mcp`;

  if (!app.hasContentTypeParser('application/x-www-form-urlencoded')) {
    app.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_request, body, done) => {
        try {
          const params = new URLSearchParams(typeof body === 'string' ? body : body.toString('utf8'));
          const parsed: Record<string, string> = {};
          for (const [key, value] of params.entries()) {
            parsed[key] = value;
          }
          done(null, parsed);
        } catch (err) {
          done(err as Error);
        }
      },
    );
  }

  const protectedResourceMetadata = () => ({
    resource: mcpResource,
    authorization_servers: [normalizedOrigin],
    bearer_methods_supported: ['header'],
    scopes_supported: ['mcp:read', 'mcp:write', 'finance:read', 'finance:write'],
    resource_name: 'StageHarbour MCP',
  });

  // RFC 9728 Protected Resource Metadata (both root and path-suffixed)
  app.get('/.well-known/oauth-protected-resource', { schema: { hide: true } }, async () => protectedResourceMetadata());
  app.get('/.well-known/oauth-protected-resource/mcp', { schema: { hide: true } }, async () => protectedResourceMetadata());

  // RFC 8414 Authorization Server Metadata
  app.get('/.well-known/oauth-authorization-server', { schema: { hide: true } }, async () => ({
    issuer: normalizedOrigin,
    authorization_endpoint: `${normalizedOrigin}/oauth/authorize`,
    token_endpoint: `${normalizedOrigin}/oauth/token`,
    revocation_endpoint: `${normalizedOrigin}/oauth/revoke`,
    registration_endpoint: `${normalizedOrigin}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
    scopes_supported: ['mcp:read', 'mcp:write', 'finance:read', 'finance:write'],
  }));

  // RFC 7591 Dynamic Client Registration
  app.post('/oauth/register', { schema: { hide: true }, config: { audit: false } }, async (request, reply) => {
    const body = (request.body && typeof request.body === 'object') ? request.body as Record<string, unknown> : {};
    const rawRedirects = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
    const redirectUris = rawRedirects.filter((u): u is string => typeof u === 'string' && isAllowedRedirectUri(u));
    if (redirectUris.length === 0 || redirectUris.length !== rawRedirects.length || redirectUris.length > 10) {
      return reply.code(400).send({
        error: 'invalid_redirect_uri',
        error_description: 'redirect_uris must be a non-empty array of valid https, localhost, or custom desktop app URIs.',
      });
    }

    const clientNameRaw = typeof body.client_name === 'string' ? body.client_name.trim() : '';
    const clientName = (clientNameRaw || 'MCP Client').slice(0, 120);
    const authMethod = body.token_endpoint_auth_method === 'client_secret_post' ? 'client_secret_post' : 'none';
    const clientId = `sh_cli_${crypto.randomBytes(16).toString('base64url')}`;
    const rawSecret = authMethod === 'client_secret_post'
      ? `sh_sec_${crypto.randomBytes(32).toString('base64url')}`
      : null;
    const now = clock();

    await db.insert(oauthClient).values({
      clientId,
      clientSecretHash: rawSecret ? hashApiToken(rawSecret) : null,
      clientName,
      redirectUris,
      tokenEndpointAuthMethod: authMethod,
      createdAt: now,
    });

    return reply.code(201).send({
      client_id: clientId,
      ...(rawSecret ? { client_secret: rawSecret } : {}),
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: authMethod,
      client_id_issued_at: Math.floor(now.getTime() / 1000),
    });
  });

  // OAuth 2.1 Authorization Endpoint (GET: login redirect or consent screen)
  app.get('/oauth/authorize', { schema: { hide: true }, config: { audit: false } }, async (request, reply) => {
    const query = parseFormOrJson(request.query);
    const clientId = query.client_id ?? '';
    const redirectUri = query.redirect_uri ?? '';
    const responseType = query.response_type ?? '';
    const codeChallenge = query.code_challenge ?? '';
    const codeChallengeMethod = query.code_challenge_method ?? '';
    const state = query.state ?? '';
    const scopeParam = query.scope ?? '';
    const resource = query.resource ?? '';

    const [client] = await db.select().from(oauthClient).where(eq(oauthClient.clientId, clientId));
    if (!client || !client.redirectUris.includes(redirectUri)) {
      reply.type('text/html; charset=utf-8');
      return reply.code(400).send(renderHtmlPage(
        'Invalid OAuth client',
        `<p class="eyebrow">StageHarbour MCP</p>
         <h1>Invalid authorization request</h1>
         <p class="muted">The requested OAuth client or redirect URI is not registered.</p>`,
      ));
    }

    if (responseType !== 'code') {
      return reply.redirect(appendQuery(redirectUri, { error: 'unsupported_response_type', state }));
    }
    if (!codeChallenge || codeChallenge.length < 43 || codeChallenge.length > 128 || codeChallengeMethod !== 'S256') {
      return reply.redirect(appendQuery(redirectUri, {
        error: 'invalid_request',
        error_description: 'PKCE S256 code_challenge is required.',
        state,
      }));
    }

    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) {
      const returnTo = request.raw.url ?? '/oauth/authorize';
      return reply.redirect(`/?returnTo=${encodeURIComponent(returnTo)}`);
    }

    const memberships = await db.select({
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      role: membership.role,
    })
      .from(membership)
      .innerJoin(workspace, eq(membership.workspaceId, workspace.id))
      .where(eq(membership.userId, session.user.id));

    if (memberships.length === 0) {
      reply.type('text/html; charset=utf-8');
      return reply.code(403).send(renderHtmlPage(
        'No workspace access',
        `<p class="eyebrow">StageHarbour MCP</p>
         <h1>No workspace membership</h1>
         <p class="muted">Your account (${escapeHtml(session.user.email)}) is not a member of any StageHarbour workspace.</p>`,
      ));
    }

    const requested = requestedScopeToApiScope(scopeParam);
    const hasWriteWorkspace = memberships.some(m => m.role !== 'viewer');
    const defaultWrite = requested === 'write' && hasWriteWorkspace;

    const workspaceOptions = memberships
      .map(m => `<option value="${escapeHtml(m.workspaceId)}">${escapeHtml(m.workspaceName)} (${escapeHtml(m.role)})</option>`)
      .join('');

    const html = renderHtmlPage(
      'Authorize MCP Client',
      `<p class="eyebrow">StageHarbour MCP</p>
       <h1>Authorize ${escapeHtml(client.clientName)}</h1>
       <p>Signed in as <strong>${escapeHtml(session.user.name)}</strong> (${escapeHtml(session.user.email)}).</p>
       <form method="POST" action="/oauth/authorize">
         <input type="hidden" name="client_id" value="${escapeHtml(clientId)}" />
         <input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}" />
         <input type="hidden" name="response_type" value="code" />
         <input type="hidden" name="code_challenge" value="${escapeHtml(codeChallenge)}" />
         <input type="hidden" name="code_challenge_method" value="S256" />
         <input type="hidden" name="state" value="${escapeHtml(state)}" />
         <input type="hidden" name="resource" value="${escapeHtml(resource)}" />
         <label class="field" for="workspace_id">Workspace</label>
         <select id="workspace_id" name="workspace_id">${workspaceOptions}</select>
         <label class="field">Permission scope</label>
         ${hasWriteWorkspace ? `<label class="scope-opt">
           <input type="radio" name="scope" value="write" ${defaultWrite ? 'checked' : ''} />
           <span><strong>Read &amp; write (<code>mcp:write</code>)</strong><span class="muted">Create and update bookings, performances, schedule events, parts, and tasks within your role.</span></span>
         </label>` : ''}
         <label class="scope-opt">
           <input type="radio" name="scope" value="read" ${!defaultWrite ? 'checked' : ''} />
           <span><strong>Read-only (<code>mcp:read</code>)</strong><span class="muted">Inspect productions, venues, schedule, bookings, and parts without making changes.</span></span>
         </label>
         <label class="field">Group finance access (opt-in)</label>
         <label class="scope-opt">
           <input type="radio" name="finance_scope" value="none" ${requestedFinanceScope(scopeParam) === 'none' ? 'checked' : ''} />
           <span><strong>No finance access (default)</strong><span class="muted">Client cannot view or modify group finances, receipts, or audit logs.</span></span>
         </label>
         <label class="scope-opt">
           <input type="radio" name="finance_scope" value="read" ${requestedFinanceScope(scopeParam) === 'read' ? 'checked' : ''} />
           <span><strong>Finance read-only (<code>finance:read</code>)</strong><span class="muted">Inspect balances, dues, recurring costs, ledger entries, and audit trail within your finance role.</span></span>
         </label>
         <label class="scope-opt">
           <input type="radio" name="finance_scope" value="write" ${requestedFinanceScope(scopeParam) === 'write' ? 'checked' : ''} />
           <span><strong>Finance read &amp; write (<code>finance:write</code>)</strong><span class="muted">Record entries, upload receipts, approve/reverse within your workspace finance role (all actions audited).</span></span>
         </label>
         <div class="actions">
           <button type="submit" name="decision" value="deny" class="secondary">Deny</button>
           <button type="submit" name="decision" value="allow" class="primary">Allow access</button>
         </div>
       </form>`,
    );

    allowConsentFormRedirect(reply, redirectUri);
    reply.type('text/html; charset=utf-8');
    return reply.code(200).send(html);
  });

  // OAuth 2.1 Authorization Endpoint (POST: user consent submission)
  app.post('/oauth/authorize', { schema: { hide: true }, config: { audit: false } }, async (request, reply) => {
    const form = parseFormOrJson(request.body);
    const clientId = form.client_id ?? '';
    const redirectUri = form.redirect_uri ?? '';
    const codeChallenge = form.code_challenge ?? '';
    const codeChallengeMethod = form.code_challenge_method ?? '';
    const state = form.state ?? '';
    const resource = form.resource ?? '';
    const workspaceId = form.workspace_id ?? '';
    const decision = form.decision ?? '';

    const [client] = await db.select().from(oauthClient).where(eq(oauthClient.clientId, clientId));
    if (!client || !client.redirectUris.includes(redirectUri)) {
      return reply.code(400).send({ error: 'invalid_client', error_description: 'Unknown client or redirect URI.' });
    }

    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) {
      return reply.code(401).send({ error: 'access_denied', error_description: 'Session expired. Please sign in again.' });
    }

    if (decision !== 'allow') {
      allowConsentFormRedirect(reply, redirectUri);
      return reply.redirect(appendQuery(redirectUri, { error: 'access_denied', state }));
    }

    if (!codeChallenge || codeChallenge.length < 43 || codeChallenge.length > 128 || codeChallengeMethod !== 'S256') {
      allowConsentFormRedirect(reply, redirectUri);
      return reply.redirect(appendQuery(redirectUri, { error: 'invalid_request', state }));
    }

    const [member] = await db.select({
      workspaceId: membership.workspaceId,
      role: membership.role,
    })
      .from(membership)
      .where(and(
        eq(membership.workspaceId, workspaceId),
        eq(membership.userId, session.user.id),
      ));

    if (!member) {
      allowConsentFormRedirect(reply, redirectUri);
      return reply.redirect(appendQuery(redirectUri, { error: 'access_denied', state }));
    }

    const requestedScope: ApiTokenScope = form.scope === 'read' ? 'read' : 'write';
    const effectiveScope: ApiTokenScope = member.role === 'viewer' ? 'read' : requestedScope;
    const effectiveFinanceScope: ApiTokenFinanceScope =
      form.finance_scope === 'write' ? 'write' : form.finance_scope === 'read' ? 'read' : 'none';
    const rawCode = `sh_code_${crypto.randomBytes(32).toString('base64url')}`;
    const now = clock();

    await db.insert(oauthAuthorizationCode).values({
      codeHash: hashApiToken(rawCode),
      clientId: client.clientId,
      workspaceId: member.workspaceId,
      userId: session.user.id,
      redirectUri,
      scope: effectiveScope,
      financeScope: effectiveFinanceScope,
      codeChallenge,
      resource: resource || mcpResource,
      expiresAt: new Date(now.getTime() + AUTH_CODE_TTL_MS),
      createdAt: now,
    });

    allowConsentFormRedirect(reply, redirectUri);
    return reply.redirect(appendQuery(redirectUri, { code: rawCode, state }));
  });

  // OAuth 2.1 Token Endpoint (authorization_code + refresh_token)
  app.post('/oauth/token', { schema: { hide: true }, config: { audit: false } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('Pragma', 'no-cache');

    const body = parseFormOrJson(request.body);
    const basic = extractBasicClientAuth(request.headers.authorization);
    const grantType = body.grant_type ?? '';
    const clientId = body.client_id ?? basic.clientId ?? '';
    const clientSecret = body.client_secret ?? basic.clientSecret ?? '';

    if (!clientId) {
      return reply.code(400).send({ error: 'invalid_request', error_description: 'client_id is required.' });
    }

    const [client] = await db.select().from(oauthClient).where(eq(oauthClient.clientId, clientId));
    if (!client) {
      return reply.code(401).send({ error: 'invalid_client', error_description: 'Unknown client_id.' });
    }

    if (client.tokenEndpointAuthMethod === 'client_secret_post') {
      if (!clientSecret || !client.clientSecretHash || !safeEqualHex(hashApiToken(clientSecret), client.clientSecretHash)) {
        return reply.code(401).send({ error: 'invalid_client', error_description: 'Invalid client_secret.' });
      }
    }

    const now = clock();

    if (grantType === 'authorization_code') {
      const code = body.code ?? '';
      const redirectUri = body.redirect_uri ?? '';
      const codeVerifier = body.code_verifier ?? '';
      if (!code || !redirectUri || !codeVerifier) {
        return reply.code(400).send({
          error: 'invalid_request',
          error_description: 'code, redirect_uri, and code_verifier are required.',
        });
      }

      const [consumed] = await db.update(oauthAuthorizationCode)
        .set({ usedAt: now })
        .where(and(
          eq(oauthAuthorizationCode.codeHash, hashApiToken(code)),
          eq(oauthAuthorizationCode.clientId, client.clientId),
          eq(oauthAuthorizationCode.redirectUri, redirectUri),
          isNull(oauthAuthorizationCode.usedAt),
          gt(oauthAuthorizationCode.expiresAt, now),
        ))
        .returning();

      if (!consumed) {
        return reply.code(400).send({ error: 'invalid_grant', error_description: 'Authorization code is invalid, expired, or already used.' });
      }

      if (!verifyPkceS256(codeVerifier, consumed.codeChallenge)) {
        return reply.code(400).send({ error: 'invalid_grant', error_description: 'PKCE code_verifier verification failed.' });
      }

      const accessToken = `${OAUTH_ACCESS_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
      const refreshToken = `${OAUTH_REFRESH_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;

      await db.insert(oauthToken).values({
        id: crypto.randomUUID(),
        clientId: client.clientId,
        workspaceId: consumed.workspaceId,
        userId: consumed.userId,
        scope: consumed.scope,
        financeScope: consumed.financeScope,
        accessTokenHash: hashApiToken(accessToken),
        refreshTokenHash: hashApiToken(refreshToken),
        accessExpiresAt: new Date(now.getTime() + ACCESS_TOKEN_TTL_SEC * 1000),
        refreshExpiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
        createdAt: now,
      });

      return reply.code(200).send({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_SEC,
        refresh_token: refreshToken,
        scope: normalizeScopeString(consumed.scope, consumed.financeScope),
      });
    }

    if (grantType === 'refresh_token') {
      const incomingRefresh = body.refresh_token ?? '';
      if (!incomingRefresh) {
        return reply.code(400).send({ error: 'invalid_request', error_description: 'refresh_token is required.' });
      }

      const [rotated] = await db.update(oauthToken)
        .set({ revokedAt: now })
        .where(and(
          eq(oauthToken.refreshTokenHash, hashApiToken(incomingRefresh)),
          eq(oauthToken.clientId, client.clientId),
          isNull(oauthToken.revokedAt),
          gt(oauthToken.refreshExpiresAt, now),
        ))
        .returning();

      if (!rotated) {
        return reply.code(400).send({ error: 'invalid_grant', error_description: 'Refresh token is invalid, revoked, or expired.' });
      }

      const [member] = await db.select({ role: membership.role })
        .from(membership)
        .where(and(
          eq(membership.workspaceId, rotated.workspaceId),
          eq(membership.userId, rotated.userId),
        ));

      if (!member) {
        return reply.code(400).send({ error: 'invalid_grant', error_description: 'Workspace membership no longer exists.' });
      }

      const scope: ApiTokenScope = member.role === 'viewer' ? 'read' : rotated.scope;
      const accessToken = `${OAUTH_ACCESS_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
      const refreshToken = `${OAUTH_REFRESH_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;

      await db.insert(oauthToken).values({
        id: crypto.randomUUID(),
        clientId: client.clientId,
        workspaceId: rotated.workspaceId,
        userId: rotated.userId,
        scope,
        financeScope: rotated.financeScope,
        accessTokenHash: hashApiToken(accessToken),
        refreshTokenHash: hashApiToken(refreshToken),
        accessExpiresAt: new Date(now.getTime() + ACCESS_TOKEN_TTL_SEC * 1000),
        refreshExpiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
        createdAt: now,
      });

      return reply.code(200).send({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_SEC,
        refresh_token: refreshToken,
        scope: normalizeScopeString(scope, rotated.financeScope),
      });
    }

    return reply.code(400).send({ error: 'unsupported_grant_type', error_description: `Unsupported grant_type: ${grantType}` });
  });

  // RFC 7009 Token Revocation Endpoint
  app.post('/oauth/revoke', { schema: { hide: true }, config: { audit: false } }, async (request, reply) => {
    const body = parseFormOrJson(request.body);
    const token = body.token ?? '';
    if (token) {
      const hash = hashApiToken(token);
      await db.update(oauthToken)
        .set({ revokedAt: clock() })
        .where(and(
          isNull(oauthToken.revokedAt),
          or(
            eq(oauthToken.accessTokenHash, hash),
            eq(oauthToken.refreshTokenHash, hash),
          ),
        ));
    }
    return reply.code(200).send({ revoked: true });
  });
}
