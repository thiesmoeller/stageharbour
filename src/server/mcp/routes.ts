import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../db/connection.js';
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
  clock: () => Date,
  externalCalendarSync?: ExternalCalendarSyncService,
) {
  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    bodyLimit: 256 * 1024,
    schema: { hide: true },
    config: { audit: false },
    handler: async (request, reply) => {
      const principal = await authenticateBearerToken(db, request.headers.authorization, clock());
      if (!principal) {
        reply.header('WWW-Authenticate', 'Bearer realm="StageHarbour MCP"');
        return reply.code(401).send({
          jsonrpc: '2.0',
          error: { code: -32001, message: 'Missing or invalid Personal Access Token.' },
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
          if (value === undefined || key.toLowerCase() === 'cookie') continue;
          if (Array.isArray(value)) {
            for (const v of value) headers.append(key, v);
          } else {
            headers.set(key, value);
          }
        }
        const webReq = new Request(url, {
          method: request.method,
          headers,
          ...(request.method === 'POST' ? { body: JSON.stringify(request.body ?? {}) } : {}),
        });

        const webRes = await transport.handleRequest(webReq, {
          parsedBody: request.method === 'POST' ? request.body : undefined,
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
