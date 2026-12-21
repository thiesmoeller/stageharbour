import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { errorSchema, workspaceParamsSchema } from '../../shared/contracts.js';
import {
  MAX_FINANCE_RECEIPT_BYTES,
  createFinanceEntryBodySchema,
  financeAuditListSchema,
  financeEntryKindSchema,
  financeEntrySchema,
  financeEntryStatusSchema,
  financeMemberDuesSchema,
  financeOverviewSchema,
  financeReceiptMediaTypes,
  financeReceiptSummarySchema,
  financeRecurringCostSchema,
  financeRoleAssignmentSchema,
  financeSettingsSchema,
  rejectFinanceEntryBodySchema,
  reverseFinanceEntryBodySchema,
  setFinanceRoleBodySchema,
  updateFinanceSettingsBodySchema,
  upsertMemberDuesBodySchema,
  upsertRecurringCostBodySchema,
} from '../../shared/groupFinance.js';
import type { Database } from '../db/connection.js';
import type { FileStorage } from '../exports/storage.js';
import { AccessError, type createAccess } from '../identity/access.js';
import {
  GroupFinanceError,
  approveFinanceEntry,
  createFinanceEntry,
  downloadFinanceReceipt,
  getFinanceOverview,
  listFinanceAudit,
  listFinanceEntries,
  rejectFinanceEntry,
  reverseFinanceEntry,
  setFinanceRole,
  updateFinanceSettings,
  uploadFinanceReceipt,
  upsertMemberDues,
  upsertRecurringCost,
  type FinanceActor,
} from './groupService.js';

const entryParamsSchema = workspaceParamsSchema.extend({ entryId: z.guid() });
const receiptParamsSchema = workspaceParamsSchema.extend({ receiptId: z.guid() });
const userParamsSchema = workspaceParamsSchema.extend({ userId: z.string().min(1).max(128) });

const listEntriesQuerySchema = z.object({
  kind: financeEntryKindSchema.optional(),
  status: financeEntryStatusSchema.optional(),
  productionId: z.guid().optional(),
  continuousOnly: z.coerce.boolean().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const auditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

function setNoStore(reply: FastifyReply) {
  reply.header('Cache-Control', 'no-store');
}

function handleFinanceError(err: unknown, reply: FastifyReply) {
  if (err instanceof GroupFinanceError) {
    return reply.code(err.statusCode).send({ message: err.message });
  }
  throw err;
}

export function registerGroupFinanceRoutes(
  app: FastifyInstance,
  db: Database,
  access: ReturnType<typeof createAccess>,
  origin: string,
  storage: FileStorage,
  clock: () => Date,
  receiptKeyHex?: string,
) {
  const base = '/api/workspaces/:workspaceId/finance';
  const errors = { 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema, 500: errorSchema };

  function requireOrigin(request: FastifyRequest) {
    if (request.headers.origin !== origin) throw new AccessError(403, 'Ungültiger Ursprung.');
  }

  async function resolveActor(request: FastifyRequest, workspaceId: string): Promise<FinanceActor> {
    const resolved = await access(request, workspaceId);
    return {
      userId: resolved.user.id,
      workspaceId: resolved.workspace.id,
      workspaceRole: resolved.workspace.role,
      authChannel: 'session',
      tokenId: null,
    };
  }

  const api = app.withTypeProvider<ZodTypeProvider>();

  api.get(`${base}/overview`, {
    schema: {
      params: workspaceParamsSchema,
      response: { 200: financeOverviewSchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      return await getFinanceOverview(db, actor);
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.put(`${base}/settings`, {
    schema: {
      params: workspaceParamsSchema,
      body: updateFinanceSettingsBodySchema,
      response: { 200: financeSettingsSchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    requireOrigin(request);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      return await updateFinanceSettings(db, actor, request.body, clock());
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.put(`${base}/roles/:userId`, {
    schema: {
      params: userParamsSchema,
      body: setFinanceRoleBodySchema,
      response: { 200: financeRoleAssignmentSchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    requireOrigin(request);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      return await setFinanceRole(db, actor, request.params.userId, request.body.financeRole, clock());
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.put(`${base}/dues`, {
    schema: {
      params: workspaceParamsSchema,
      body: upsertMemberDuesBodySchema,
      response: { 200: financeMemberDuesSchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    requireOrigin(request);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      return await upsertMemberDues(db, actor, request.body, clock());
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.put(`${base}/recurring`, {
    schema: {
      params: workspaceParamsSchema,
      body: upsertRecurringCostBodySchema,
      response: { 200: financeRecurringCostSchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    requireOrigin(request);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      return await upsertRecurringCost(db, actor, request.body, clock());
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.get(`${base}/entries`, {
    schema: {
      params: workspaceParamsSchema,
      querystring: listEntriesQuerySchema,
      response: { 200: z.object({ entries: z.array(financeEntrySchema) }), ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      const entries = await listFinanceEntries(db, actor, request.query);
      return { entries };
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.post(`${base}/entries`, {
    schema: {
      params: workspaceParamsSchema,
      body: createFinanceEntryBodySchema,
      response: { 201: financeEntrySchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    requireOrigin(request);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      const created = await createFinanceEntry(db, actor, request.body, clock());
      return reply.code(201).send(created);
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.post(`${base}/entries/:entryId/approve`, {
    schema: {
      params: entryParamsSchema,
      response: { 200: financeEntrySchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    requireOrigin(request);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      return await approveFinanceEntry(db, actor, request.params.entryId, clock());
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.post(`${base}/entries/:entryId/reject`, {
    schema: {
      params: entryParamsSchema,
      body: rejectFinanceEntryBodySchema,
      response: { 200: financeEntrySchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    requireOrigin(request);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      return await rejectFinanceEntry(db, actor, request.params.entryId, request.body.reason, clock());
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.post(`${base}/entries/:entryId/reverse`, {
    schema: {
      params: entryParamsSchema,
      body: reverseFinanceEntryBodySchema,
      response: { 201: financeEntrySchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    requireOrigin(request);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      const reversal = await reverseFinanceEntry(
        db,
        actor,
        request.params.entryId,
        request.body.reason,
        request.body.entryDate,
        clock(),
      );
      return reply.code(201).send(reversal);
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.get(`${base}/audit`, {
    schema: {
      params: workspaceParamsSchema,
      querystring: auditQuerySchema,
      response: { 200: financeAuditListSchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      return await listFinanceAudit(db, actor, request.query.limit);
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  // Binary receipt upload & audited download in a scoped sub-plugin so binary parsers only apply here.
  app.register(async receipts => {
    for (const type of financeReceiptMediaTypes) {
      if (!receipts.hasContentTypeParser(type)) {
        receipts.addContentTypeParser(type, { parseAs: 'buffer', bodyLimit: MAX_FINANCE_RECEIPT_BYTES }, (_req, body, done) => {
          done(null, body);
        });
      }
    }
    const rApi = receipts.withTypeProvider<ZodTypeProvider>();

    rApi.post(`${base}/receipts`, {
      bodyLimit: MAX_FINANCE_RECEIPT_BYTES,
      schema: {
        params: workspaceParamsSchema,
        response: { 201: financeReceiptSummarySchema, ...errors },
      },
    }, async (request, reply) => {
      setNoStore(reply);
      requireOrigin(request);
      try {
        const actor = await resolveActor(request, request.params.workspaceId);
        const bytes = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
        const rawFilename = typeof request.headers['x-receipt-filename'] === 'string'
          ? decodeURIComponent(request.headers['x-receipt-filename'])
          : undefined;
        const rawNotes = typeof request.headers['x-receipt-notes'] === 'string'
          ? decodeURIComponent(request.headers['x-receipt-notes'])
          : undefined;
        const created = await uploadFinanceReceipt(
          db,
          storage,
          receiptKeyHex,
          actor,
          { bytes, filename: rawFilename, notes: rawNotes },
          clock(),
        );
        return reply.code(201).send(created);
      } catch (err) {
        return handleFinanceError(err, reply);
      }
    });

    rApi.get(`${base}/receipts/:receiptId`, {
      schema: {
        params: receiptParamsSchema,
      },
    }, async (request, reply) => {
      setNoStore(reply);
      try {
        const actor = await resolveActor(request, request.params.workspaceId);
        const file = await downloadFinanceReceipt(
          db,
          storage,
          receiptKeyHex,
          actor,
          request.params.receiptId,
          clock(),
        );
        const safeAscii = file.filename.replace(/["\\\r\n]/g, '_');
        return reply
          .header('Content-Type', file.mediaType)
          .header('Content-Disposition', `attachment; filename="${safeAscii}"`)
          .header('X-Content-Type-Options', 'nosniff')
          .header('X-Receipt-SHA256', file.sha256)
          .send(file.bytes);
      } catch (err) {
        return handleFinanceError(err, reply);
      }
    });
  });
}
