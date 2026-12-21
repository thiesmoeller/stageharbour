import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { errorSchema, okSchema, workspaceParamsSchema } from '../../shared/contracts.js';
import {
  gastspielOverviewSchema,
  gastspielScenarioSchema,
  productionRoyaltyTermsSchema,
  upsertGastspielScenarioBodySchema,
  upsertProductionRoyaltyBodySchema,
  upsertVenueFinancialConditionsBodySchema,
  venueFinancialConditionsSchema,
} from '../../shared/gastspielPlanning.js';
import type { Database } from '../db/connection.js';
import { AccessError, type createAccess } from '../identity/access.js';
import { GroupFinanceError, type FinanceActor } from './groupService.js';
import {
  deleteGastspielScenario,
  getGastspielOverview,
  upsertGastspielScenario,
  upsertProductionRoyaltyTerms,
  upsertVenueFinancialConditions,
} from './gastspielService.js';

const venueParamsSchema = workspaceParamsSchema.extend({ venueId: z.guid() });
const productionParamsSchema = workspaceParamsSchema.extend({ productionId: z.guid() });
const scenarioParamsSchema = workspaceParamsSchema.extend({ scenarioId: z.guid() });

function setNoStore(reply: FastifyReply) {
  reply.header('Cache-Control', 'no-store');
}

function handleFinanceError(err: unknown, reply: FastifyReply) {
  if (err instanceof GroupFinanceError) {
    return reply.code(err.statusCode).send({ message: err.message });
  }
  throw err;
}

export function registerGastspielRoutes(
  app: FastifyInstance,
  db: Database,
  access: ReturnType<typeof createAccess>,
  origin: string,
  clock: () => Date,
) {
  const base = '/api/workspaces/:workspaceId/finance/gastspiel';
  const errors = { 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema };
  const api = app.withTypeProvider<ZodTypeProvider>();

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

  api.get(`${base}/overview`, {
    schema: {
      params: workspaceParamsSchema,
      response: { 200: gastspielOverviewSchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      return await getGastspielOverview(db, actor);
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.put(`${base}/venues/:venueId/conditions`, {
    schema: {
      params: venueParamsSchema,
      body: upsertVenueFinancialConditionsBodySchema,
      response: { 200: venueFinancialConditionsSchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    requireOrigin(request);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      return await upsertVenueFinancialConditions(db, actor, request.params.venueId, request.body, clock());
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.put(`${base}/productions/:productionId/royalties`, {
    schema: {
      params: productionParamsSchema,
      body: upsertProductionRoyaltyBodySchema,
      response: { 200: productionRoyaltyTermsSchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    requireOrigin(request);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      return await upsertProductionRoyaltyTerms(db, actor, request.params.productionId, request.body, clock());
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.put(`${base}/scenarios`, {
    schema: {
      params: workspaceParamsSchema,
      body: upsertGastspielScenarioBodySchema,
      response: { 200: gastspielScenarioSchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    requireOrigin(request);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      return await upsertGastspielScenario(db, actor, request.body, clock());
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });

  api.delete(`${base}/scenarios/:scenarioId`, {
    schema: {
      params: scenarioParamsSchema,
      response: { 200: okSchema, ...errors },
    },
  }, async (request, reply) => {
    setNoStore(reply);
    requireOrigin(request);
    try {
      const actor = await resolveActor(request, request.params.workspaceId);
      await deleteGastspielScenario(db, actor, request.params.scenarioId, clock());
      return { ok: true as const };
    } catch (err) {
      return handleFinanceError(err, reply);
    }
  });
}
