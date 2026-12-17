import { MATERIAL_ASSET_BASE_URL, MODEL_ASSET_BASE_URL } from '../shared/assetHosts.js';
import { LogController, type FastifyInstance } from 'fastify';

// Hosted viewer needs WebAssembly for Solidcore, object URLs for models and inline layout styles.
const catalogue = [MATERIAL_ASSET_BASE_URL, MODEL_ASSET_BASE_URL + '/'].join(' ');
const policy = [
  "default-src 'none'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
  "form-action 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:", `img-src 'self' data: blob: https://cdn.polyhaven.com ${catalogue}`, "worker-src 'self' blob:",
  `connect-src 'self' blob: data: ${catalogue}`, "manifest-src 'self'",
].join('; ');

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
    reply.header('Content-Security-Policy', apiOnly ? "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" : policy);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    if (production && origin.startsWith('https://')) reply.header('Strict-Transport-Security', 'max-age=31536000');
    const path = request.url.split('?')[0] ?? '';
    if (path.startsWith('/api/') || path === '/mcp' || path.startsWith('/oauth/') || reply.statusCode >= 400) reply.header('Cache-Control', 'no-store');
  });
}
