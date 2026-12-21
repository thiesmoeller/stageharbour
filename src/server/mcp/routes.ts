import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../db/connection.js';
import type { FileStorage } from '../exports/storage.js';
import type { Leases } from '../productions/leases.js';
import type { ExternalCalendarSyncService } from '../schedule/externalCalendarService.js';
import { createStageHarbourMcpServer } from './server.js';
import { authenticateBearerToken } from './tokens.js';

export function registerMcpRoutes(
  app: FastifyInstance,
  db: Database,
  origin: string,
  version: string,
  leases: Leases,
  storage: FileStorage,
  clock: () => Date,
  externalCalendarSync?: ExternalCalendarSyncService,
  financeReceiptKey?: string,
) {
  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    bodyLimit: 16 * 1024 * 1024,
    schema: { hide: true },
    config: { audit: false },
    handler: async (request, reply) => {
      const principal = await authenticateBearerToken(db, request.headers.authorization, clock());
      if (!principal) {
        const resourceMetadataUrl = `${origin.replace(/\/+$/, '')}/.well-known/oauth-protected-resource/mcp`;
        reply.header(
          'WWW-Authenticate',
          `Bearer realm="StageHarbour MCP", resource_metadata="${resourceMetadataUrl}", error="invalid_token"`,
        );
        return reply.code(401).send({
          jsonrpc: '2.0',
          error: { code: -32001, message: 'Missing or invalid Bearer token.' },
          id: null,
        });
      }

      if (request.method === 'GET' || request.method === 'DELETE') {
        reply.header('Allow', 'POST');
        return reply.code(405).send({
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Method not allowed.' },
          id: null,
        });
      }

      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });

      const server = createStageHarbourMcpServer({
        db,
        principal,
        leases,
        storage,
        financeReceiptKey,
        clock,
        externalCalendarSync,
        onManagementChanged: workspaceId => {
          externalCalendarSync?.scheduleSync(workspaceId);
        },
      }, version);

      await server.connect(transport);
      try {
        const url = new URL(request.raw.url ?? '/mcp', origin);
        const headers = new Headers();
        for (const [key, value] of Object.entries(request.headers)) {
          const lower = key.toLowerCase();
          if (
            value === undefined
            || lower === 'cookie'
            || lower === 'content-length'
            || lower === 'connection'
            || lower === 'transfer-encoding'
          ) {
            continue;
          }
          if (Array.isArray(value)) {
            for (const v of value) headers.append(key, v);
          } else {
            headers.set(key, value);
          }
        }
        const webReq = new Request(url, {
          method: request.method,
          headers,
          body: JSON.stringify(request.body ?? {}),
        });

        const webRes = await transport.handleRequest(webReq, {
          parsedBody: request.body,
        });

        reply.code(webRes.status);
        webRes.headers.forEach((value, key) => {
          reply.header(key, value);
        });
        const text = await webRes.text();
        return reply.send(text);
      } finally {
        await transport.close();
        await server.close();
      }
    },
  });
}
