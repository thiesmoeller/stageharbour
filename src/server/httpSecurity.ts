import { MATERIAL_TEXTURE_ORIGINS, MODEL_ASSET_BASE_URL } from '../shared/assetHosts.js';
import { LogController, type FastifyInstance } from 'fastify';
import { isMcpCorsPath } from './mcp/cors.js';

// Hosted viewer needs WebAssembly for Solidcore, object URLs for models and inline layout styles.
const materialTextures = MATERIAL_TEXTURE_ORIGINS.join(' ');
export const BASE_CONTENT_SECURITY_POLICY = [
  "default-src 'none'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
  "form-action 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:", `img-src 'self' data: blob: ${materialTextures} ${MODEL_ASSET_BASE_URL}/`, "worker-src 'self' blob:",
  `connect-src 'self' blob: data: ${materialTextures} ${MODEL_ASSET_BASE_URL}/`, "manifest-src 'self'",
].join('; ');

/**
 * Chrome enforces form-action across the whole form-submission redirect chain. Consent POSTs
 * 302 to the client's registered redirect_uri (often http://localhost:PORT/callback); without
 * that origin in form-action the browser aborts with net::ERR_ABORTED and the page appears stuck.
 * Only call with a server-validated redirect URI — never user input alone.
 */
export function contentSecurityPolicyForOAuthConsent(redirectUri: string): string {
  let formAction = "form-action 'self'";
  try {
    const parsed = new URL(redirectUri);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      formAction = `form-action 'self' ${parsed.origin}`;
    } else if (/^[a-z][a-z0-9+.-]*:$/i.test(parsed.protocol)) {
      // Custom desktop schemes (cursor:, vscode:) — scheme-source only, no path/query.
      formAction = `form-action 'self' ${parsed.protocol}`;
    }
  } catch {
    // Keep baseline form-action 'self'.
  }
  return BASE_CONTENT_SECURITY_POLICY.replace("form-action 'self'", formAction);
}

// Default request logging includes raw invitation, reset and magic-link URLs.
export function privateRequestOptions() {
  return { logController: new LogController({ disableRequestLogging: true }), requestIdHeader: false as const };
}

export function hardenHttp(app: FastifyInstance, origin: string, production: boolean, apiOnly = false) {
  app.setNotFoundHandler(async (_request, reply) => reply.code(404).send({ message: 'Nicht gefunden.' }));
  app.addHook('onResponse', async (request, reply) => {
    request.log.info({
      method: request.method, route: request.routeOptions.url ?? 'unknown', status: reply.statusCode,
    }, 'HTTP response');
  });
  app.addHook('onRequest', async (request, reply) => {
    if (!production || ['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
    // /mcp and OAuth 2.1 endpoints: Bearer/PKCE/client credentials (or browser consent opened from an MCP client).
    // Cursor opens /oauth/authorize from a custom-protocol context, so the consent form POST arrives with
    // Sec-Fetch-Site: cross-site even though it is a first-party document submit — do not Origin-CSRF it.
    // Consent remains gated by session cookie + registered redirect_uri + PKCE.
    const path = request.url.split('?')[0];
    if (
      path === '/mcp'
      || path === '/oauth/register'
      || path === '/oauth/token'
      || path === '/oauth/revoke'
      || path === '/oauth/authorize'
    ) {
      return;
    }
    if (request.headers.origin !== origin || request.headers['sec-fetch-site'] === 'cross-site') {
      return reply.code(403).send({ message: 'Ungültiger Ursprung.' });
    }
  });
  app.addHook('onSend', async (request, reply) => {
    // OAuth consent may already set a CSP that extends form-action for the registered redirect_uri.
    if (!reply.hasHeader('Content-Security-Policy')) {
      reply.header('Content-Security-Policy', apiOnly ? "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" : BASE_CONTENT_SECURITY_POLICY);
    }
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    const path = request.url.split('?')[0] ?? '';
    // /mcp + OAuth discovery must be readable cross-origin (Cursor URL transport / browser MCP clients).
    reply.header('Cross-Origin-Resource-Policy', isMcpCorsPath(path) ? 'cross-origin' : 'same-origin');
    if (production && origin.startsWith('https://')) reply.header('Strict-Transport-Security', 'max-age=31536000');
    if (path.startsWith('/api/') || path === '/mcp' || path.startsWith('/oauth/') || reply.statusCode >= 400) reply.header('Cache-Control', 'no-store');
  });
}
