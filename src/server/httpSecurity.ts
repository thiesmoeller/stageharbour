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
    // /mcp and non-cookie OAuth 2.1 endpoints authenticate via Bearer tokens or PKCE/client credentials, never cookies.
    const path = request.url.split('?')[0];
    if (path === '/mcp' || path === '/oauth/register' || path === '/oauth/token' || path === '/oauth/revoke') return;
    // OAuth consent POST is a same-document form submit. Cursor's embedded browser often omits Origin;
    // reject only clear cross-site / wrong-origin posts (session + redirect_uri allowlist + PKCE still apply).
    if (path === '/oauth/authorize') {
      const site = request.headers['sec-fetch-site'];
      if (site === 'cross-site') return reply.code(403).send({ message: 'Ungültiger Ursprung.' });
      if (request.headers.origin && request.headers.origin !== origin) {
        return reply.code(403).send({ message: 'Ungültiger Ursprung.' });
      }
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
