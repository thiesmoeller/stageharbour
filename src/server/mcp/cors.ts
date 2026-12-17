import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/** Headers Streamable HTTP MCP clients may send (browser / Electron renderer CORS). */
export const MCP_CORS_ALLOW_HEADERS = [
  'Authorization',
  'Content-Type',
  'Accept',
  'MCP-Protocol-Version',
  'Mcp-Session-Id',
  'Last-Event-ID',
].join(', ');

export const MCP_CORS_EXPOSE_HEADERS = [
  'Mcp-Session-Id',
  'MCP-Protocol-Version',
  'WWW-Authenticate',
].join(', ');

export const MCP_CORS_ALLOW_METHODS = 'GET, HEAD, POST, DELETE, OPTIONS';

/**
 * CORS for /mcp and OAuth discovery. Bearer auth is header-based (not cookies), so `*` is safe
 * and matches TREK. Without this, Cursor's URL transport can finish OAuth then fail tools/list
 * with "Connected, 0 tools" because OPTIONS preflight 404s.
 */
export function applyMcpCorsHeaders(reply: FastifyReply, request?: FastifyRequest): void {
  const requested = request?.headers['access-control-request-headers'];
  reply.header('Access-Control-Allow-Origin', '*');
  reply.header('Access-Control-Allow-Methods', MCP_CORS_ALLOW_METHODS);
  reply.header(
    'Access-Control-Allow-Headers',
    typeof requested === 'string' && requested.trim() ? requested : MCP_CORS_ALLOW_HEADERS,
  );
  reply.header('Access-Control-Expose-Headers', MCP_CORS_EXPOSE_HEADERS);
  // Override hardenHttp's same-origin CORP so cross-origin browser clients can read responses.
  reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
}

export function isMcpCorsPath(path: string): boolean {
  return path === '/mcp'
    || path.startsWith('/.well-known/oauth-protected-resource')
    || path === '/.well-known/oauth-authorization-server'
    || path.startsWith('/oauth/');
}

export function registerMcpCors(app: FastifyInstance): void {
  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?')[0] ?? '';
    if (!isMcpCorsPath(path)) return;
    if (request.method === 'OPTIONS') {
      applyMcpCorsHeaders(reply, request);
      return reply.code(204).send();
    }
  });
  app.addHook('preHandler', async (request, reply) => {
    const path = request.url.split('?')[0] ?? '';
    if (isMcpCorsPath(path)) applyMcpCorsHeaders(reply, request);
  });
}
