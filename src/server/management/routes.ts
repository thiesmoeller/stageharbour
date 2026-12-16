import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { errorSchema, workspaceParamsSchema } from '../../shared/contracts.js';
import { managementChangeSchema, managementViewSchema } from '../../shared/management.js';
import type { Database } from '../db/connection.js';
import { AccessError, type createAccess } from '../identity/access.js';
import type { Leases } from '../productions/leases.js';
import { loadManagementRecords, mutateManagement, readManagementView } from './service.js';

export { loadManagementRecords };

export function registerManagementRoutes(
  app: FastifyInstance, db: Database, access: ReturnType<typeof createAccess>, origin: string, leases: Leases, clock: () => Date,
  onChanged?: (workspaceId: string) => void,
) {
  const api = app.withTypeProvider<ZodTypeProvider>();
  const path = '/api/workspaces/:workspaceId/management';
  const schema = {
    params: workspaceParamsSchema,
    response: { 200: managementViewSchema, 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema, 423: errorSchema },
  };
  api.get(path, { schema }, async request => {
    const { workspaceId } = request.params;
    const actor = await access(request, workspaceId);
    return readManagementView(db, workspaceId, { userId: actor.user.id, role: actor.workspace.role });
  });
  api.put(path, { bodyLimit: 4 * 1024 * 1024, schema: { ...schema, body: managementChangeSchema } }, async request => {
    if (request.headers.origin !== origin) throw new AccessError(403, 'Ungültiger Ursprung.');
    const { workspaceId } = request.params;
    const { user: actor } = await access(request, workspaceId);
    return mutateManagement(db, workspaceId, actor.id, request.body, leases, clock, onChanged);
  });
}
