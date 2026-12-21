import crypto from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  apiTokenListSchema, createApiTokenBodySchema, createdApiTokenSchema,
} from '../../shared/apiTokens.js';
import { errorSchema, okSchema, workspaceParamsSchema } from '../../shared/contracts.js';
import { can } from '../../shared/permissions.js';
import type { Database } from '../db/connection.js';
import { apiToken } from '../db/schema.js';
import { AccessError, type createAccess } from '../identity/access.js';
import { generateApiToken } from './tokens.js';

const tokenParamsSchema = workspaceParamsSchema.extend({
  tokenId: z.guid(),
});

export function registerApiTokenRoutes(
  app: FastifyInstance,
  db: Database,
  access: ReturnType<typeof createAccess>,
  origin: string,
  clock: () => Date,
) {
  const api = app.withTypeProvider<ZodTypeProvider>();
  const base = '/api/workspaces/:workspaceId/api-tokens';
  const mcpUrl = `${origin.replace(/\/+$/, '')}/mcp`;
  const errors = { 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema };

  function requireOrigin(request: FastifyRequest) {
    if (request.headers.origin !== origin) throw new AccessError(403, 'Ungültiger Ursprung.');
  }

  api.get(base, {
    schema: {
      params: workspaceParamsSchema,
      response: { 200: apiTokenListSchema, ...errors },
    },
  }, async request => {
    const { workspaceId } = request.params;
    const actor = await access(request, workspaceId);
    const rows = await db.select({
      id: apiToken.id,
      label: apiToken.label,
      tokenPrefix: apiToken.tokenPrefix,
      scope: apiToken.scope,
      financeScope: apiToken.financeScope,
      expiresAt: apiToken.expiresAt,
      lastUsedAt: apiToken.lastUsedAt,
      createdAt: apiToken.createdAt,
    }).from(apiToken)
      .where(and(
        eq(apiToken.workspaceId, workspaceId),
        eq(apiToken.userId, actor.user.id),
        isNull(apiToken.revokedAt),
      ))
      .orderBy(desc(apiToken.createdAt));

    return {
      mcpUrl,
      tokens: rows.map(row => ({
        id: row.id,
        label: row.label,
        tokenPrefix: row.tokenPrefix,
        scope: row.scope,
        financeScope: row.financeScope,
        expiresAt: row.expiresAt?.toISOString() ?? null,
        lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  });

  api.post(base, {
    schema: {
      params: workspaceParamsSchema,
      body: createApiTokenBodySchema,
      response: { 201: createdApiTokenSchema, ...errors },
    },
  }, async (request, reply) => {
    requireOrigin(request);
    const { workspaceId } = request.params;
    const actor = await access(request, workspaceId);
    const now = clock();
    const id = crypto.randomUUID();
    const generated = generateApiToken();
    const expiresAt = request.body.expiresInDays
      ? new Date(now.getTime() + request.body.expiresInDays * 24 * 60 * 60 * 1000)
      : null;

    const [created] = await db.insert(apiToken).values({
      id,
      workspaceId,
      userId: actor.user.id,
      label: request.body.label,
      tokenPrefix: generated.prefix,
      tokenHash: generated.hash,
      scope: request.body.scope,
      financeScope: request.body.financeScope,
      expiresAt,
      createdAt: now,
    }).returning({ createdAt: apiToken.createdAt });

    return reply.code(201).send({
      id,
      label: request.body.label,
      tokenPrefix: generated.prefix,
      scope: request.body.scope,
      financeScope: request.body.financeScope,
      expiresAt: expiresAt?.toISOString() ?? null,
      lastUsedAt: null,
      createdAt: (created?.createdAt ?? now).toISOString(),
      token: generated.raw,
      mcpUrl,
    });
  });

  api.delete(`${base}/:tokenId`, {
    schema: {
      params: tokenParamsSchema,
      response: { 200: okSchema, ...errors },
    },
  }, async request => {
    requireOrigin(request);
    const { workspaceId, tokenId } = request.params;
    const actor = await access(request, workspaceId);
    const isAdmin = can(actor.workspace.role, 'members');
    const now = clock();

    const updated = await db.update(apiToken)
      .set({ revokedAt: now })
      .where(and(
        eq(apiToken.workspaceId, workspaceId),
        eq(apiToken.id, tokenId),
        isAdmin ? undefined : eq(apiToken.userId, actor.user.id),
        isNull(apiToken.revokedAt),
      ))
      .returning({ id: apiToken.id });

    if (updated.length === 0) {
      throw new AccessError(404, 'API-Token nicht gefunden.');
    }
    return { ok: true as const };
  });
}
