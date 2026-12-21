import { hardenHttp, privateRequestOptions } from './httpSecurity.js';
import { registerFeedbackRoutes } from './feedback/routes.js';
import Fastify, { type FastifyError } from 'fastify';
import swagger from '@fastify/swagger';
import fastifyStatic from '@fastify/static';
import { fromNodeHeaders } from 'better-auth/node';
import { eq, desc } from 'drizzle-orm';
import { z } from 'zod';
import { validatorCompiler, serializerCompiler, jsonSchemaTransform, type ZodTypeProvider } from 'fastify-type-provider-zod';
import { errorSchema, loginOptionsSchema, meSchema, membersSchema, workspaceParamsSchema, workspaceSchema } from '../shared/contracts.js';
import type { Config } from './config.js';
import { oidcEnabled } from './config.js';
import type { Database } from './db/connection.js';
import { membership, user, auditEvent } from './db/schema.js';
import { audit } from './audit.js';
import { createAuth, pocketIdProvider } from './identity/auth.js';
import { AccessError, createAccess } from './identity/access.js';
import { createMembership } from './identity/membership.js';
import { registerIdentityRoutes } from './identity/routes.js';
import { createFakeMailTransport, createMailTransport, type MailTransport } from './mail/transport.js';
import { LeaseError, createLeases } from './productions/leases.js';
import { registerProductionRoutes } from './productions/routes.js';
import { InventoryError, registerInventoryRoutes } from './inventory/routes.js';
import { PartsError } from './parts/errors.js';
import { registerPartRoutes } from './parts/routes.js';
import { registerStockRoutes } from './parts/stockRoutes.js';
import { ensureStarterLibrary } from './parts/starter.js';
import { registerDocumentRoutes } from './exports/documentRoutes.js';
import { registerExportRoutes } from './exports/routes.js';
import { registerPackageRoutes } from './exports/packageRoutes.js';
import { registerExchangeRoutes } from './exchange/routes.js';
import { registerVenueRoutes, VenueError } from './venues/routes.js';
import { renderOffThread } from './exports/render.js';
import { renderPackage } from './exports/packagePdf.js';
import { localFilesystem, type FileStorage } from './exports/storage.js';
import type { ConstructionSnapshot } from '../shared/export.js';
import { registerAssetRoutes } from './assets/routes.js';
import { registerBrandingRoutes } from './branding/routes.js';
import { registerScheduleRoutes } from './schedule/routes.js';
import { createExternalCalendarSync } from './schedule/externalCalendarService.js';
import { registerManagementRoutes } from './management/routes.js';
import { registerGroupFinanceRoutes } from './finance/groupRoutes.js';
import { registerGastspielRoutes } from './finance/gastspielRoutes.js';
import { registerMcpCors } from './mcp/cors.js';
import { registerApiTokenRoutes } from './mcp/tokenRoutes.js';
import { registerMcpOAuthRoutes } from './mcp/oauthRoutes.js';
import { registerMcpRoutes } from './mcp/routes.js';
import { ManagementError } from '../shared/managementRules.js';
import { registerSurfaceRoutes } from './surfaces/routes.js';
import type { ModelCatalogClient } from './assets/polyHavenModels.js';
import type { SurfaceCatalogClient } from './surfaces/polyHaven.js';

export async function createApp(db: Database, config: Config, options: {
  auth?: ReturnType<typeof createAuth>;
  staticRoot?: string; logger?: boolean; clock?: () => Date; mail?: MailTransport;
  storage?: FileStorage; renderPdf?: (snapshot: ConstructionSnapshot) => Promise<Buffer>;
  surfaceCatalog?: SurfaceCatalogClient;
  modelCatalog?: ModelCatalogClient;
  externalCalendarFetch?: typeof fetch;
} = {}) {
  const app = Fastify({ ...privateRequestOptions(), logger: options.logger ?? false, bodyLimit: 16 * 1024 });
  hardenHttp(app, config.APP_ORIGIN, config.NODE_ENV === 'production');
  registerMcpCors(app);
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(swagger, {
    openapi: { info: { title: 'StageHarbour API', version: '0.1.0' } },
    transform: jsonSchemaTransform,
  });
  const api = app.withTypeProvider<ZodTypeProvider>();
  const mail = options.mail ?? (config.NODE_ENV === 'test' ? createFakeMailTransport() : createMailTransport(config));
  const auth = options.auth ?? createAuth(db, config, { mail });
  await auth.$context;
  const access = createAccess(db, auth);
  const storage = options.storage ?? localFilesystem(config.STORAGE_DIR);
  const leases = createLeases(db, options.clock);
  registerFeedbackRoutes(app, access, config, mail, options.clock ?? (() => new Date()));
  registerIdentityRoutes(app, access, createMembership(db, mail, config.APP_ORIGIN), config.APP_ORIGIN, auth);
  registerProductionRoutes(app, db, access, config.APP_ORIGIN, leases);
  registerInventoryRoutes(app, db, access, config.APP_ORIGIN, leases);
  const clock = options.clock ?? (() => new Date());
  registerPartRoutes(app, db, access, config.APP_ORIGIN, clock);
  registerStockRoutes(app, db, access, config.APP_ORIGIN, clock);
  await ensureStarterLibrary(db, config.WORKSPACE_ID, clock());
  registerVenueRoutes(app, db, access, config.APP_ORIGIN, storage, leases);
  registerExportRoutes(app, db, access, config.APP_ORIGIN, storage, options.renderPdf ?? renderOffThread);
  registerDocumentRoutes(app, db, access, config.APP_ORIGIN, storage);
  registerExchangeRoutes(app, db, access, config.APP_VERSION);
  // Packages render in-process: the worker path was marking revisions failed without a useful client error.
  registerPackageRoutes(app, db, access, config.APP_ORIGIN, storage, snapshot => renderPackage(snapshot));
  registerAssetRoutes(app, db, access, config.APP_ORIGIN, storage, leases, options.modelCatalog);
  registerSurfaceRoutes(app, db, access, config.APP_ORIGIN, storage, options.surfaceCatalog);
  registerBrandingRoutes(app, db, access, config.APP_ORIGIN, config.WORKSPACE_ID, storage);
  const externalCalendarSync = createExternalCalendarSync(
    db,
    config.BETTER_AUTH_SECRET,
    config.EXTERNAL_CALENDAR_ALLOWED_ORIGINS,
    { fetchImpl: options.externalCalendarFetch, clock },
  );
  registerScheduleRoutes(app, db, access, config.APP_ORIGIN, externalCalendarSync);
  registerManagementRoutes(app, db, access, config.APP_ORIGIN, leases, clock, workspaceId => {
    externalCalendarSync.scheduleSync(workspaceId);
  });
  registerGroupFinanceRoutes(app, db, access, config.APP_ORIGIN, storage, clock, config.FINANCE_RECEIPT_KEY);
  registerGastspielRoutes(app, db, access, config.APP_ORIGIN, clock);
  registerApiTokenRoutes(app, db, access, config.APP_ORIGIN, clock);
  registerMcpOAuthRoutes(app, db, auth, config.APP_ORIGIN, clock);
  registerMcpRoutes(app, db, config.APP_ORIGIN, config.APP_VERSION, leases, storage, clock, externalCalendarSync, config.FINANCE_RECEIPT_KEY);
  const externalCalendarPollTimer = (!externalCalendarSync.featureEnabled || config.NODE_ENV === 'test')
    ? undefined
    : setInterval(() => { void externalCalendarSync.syncAllEnabled(); }, 3 * 60 * 1000);
  externalCalendarPollTimer?.unref?.();
  app.addHook('onClose', async () => {
    if (externalCalendarPollTimer) clearInterval(externalCalendarPollTimer);
    externalCalendarSync.close();
  });
  app.addHook('onResponse', async (request, reply) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) || reply.statusCode >= 400) return;
    if (request.routeOptions.config?.audit === false) return;
    const route = request.routeOptions.url ?? '';
    if (!route.startsWith('/api/workspaces/') || route.includes('/lease') || route.endsWith('/feedback')) return;
    const params = request.params as { workspaceId: string };
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (session) await audit(db, params.workspaceId, session.user.id, `${request.method} ${route}`, request.url.split('?')[0]!);
  });
  api.get('/api/workspaces/:workspaceId/audit', { schema: { params: workspaceParamsSchema } }, async request => {
    await access(request, request.params.workspaceId, 'members');
    return db.select({ id: auditEvent.id, actorId: auditEvent.actorId, actorName: user.name, action: auditEvent.action, resourceId: auditEvent.resourceId, createdAt: auditEvent.createdAt })
      .from(auditEvent).leftJoin(user, eq(user.id, auditEvent.actorId)).where(eq(auditEvent.workspaceId, request.params.workspaceId))
      .orderBy(desc(auditEvent.createdAt), desc(auditEvent.id)).limit(100);
  });
  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error instanceof ManagementError) return reply.code(error.statusCode).send({ message: error.message });
    const cause = error.cause as { code?: string; constraint?: string } | undefined;
    if (cause?.code === '23503' && cause.constraint?.startsWith('management_')) {
      return reply.code(409).send({ message: 'Die Verknüpfungen der Produktionsplanung lassen diese Änderung nicht zu.' });
    }
    if (error instanceof PartsError) {
      return reply.code(error.statusCode).send({ message: error.message, ...(error.issues ? { issues: error.issues } : {}) });
    }
    if (error instanceof AccessError || error instanceof LeaseError || error instanceof VenueError || error instanceof InventoryError) return reply.code(error.statusCode).send({ message: error.message });
    if (error.validation) return reply.code(400).send({ message: 'Ungültige Anfrage.' });
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ message: 'Anfrage konnte nicht verarbeitet werden.' });
    }
    request.log.error({ name: error.name, code: error.code }, 'Request failed');
    return reply.code(500).send({ message: 'Ein Serverfehler ist aufgetreten. Bitte versuchen Sie es erneut.' });
  });

  // Expose only the identity operations implemented in this slice.
  const oidc = oidcEnabled(config);
  app.route({
    method: ['GET', 'POST'], url: '/api/auth/*', schema: { hide: true },
    handler: async (request, reply) => {
      const url = new URL(request.raw.url ?? '/', config.APP_ORIGIN);
      const allowed = (request.method === 'POST' && [
        '/api/auth/sign-in/email', '/api/auth/sign-out', '/api/auth/sign-in/magic-link',
        '/api/auth/passkey/verify-registration', '/api/auth/passkey/verify-authentication',
        '/api/auth/passkey/delete-passkey', '/api/auth/passkey/update-passkey',
      ].includes(url.pathname))
        || (request.method === 'GET' && [
          '/api/auth/get-session', '/api/auth/magic-link/verify',
          '/api/auth/passkey/list-user-passkeys',
          '/api/auth/passkey/generate-register-options',
          '/api/auth/passkey/generate-authenticate-options',
        ].includes(url.pathname))
        || (oidc && request.method === 'POST' && ['/api/auth/sign-in/social', '/api/auth/link-social', '/api/auth/unlink-account'].includes(url.pathname))
        || (oidc && request.method === 'GET' && [ `/api/auth/callback/${pocketIdProvider}`, '/api/auth/list-accounts'].includes(url.pathname));
      if (!allowed) return reply.code(404).send({ message: 'Diese Anmeldung ist nicht verfügbar.' });
      if (request.method === 'POST' && [
        '/api/auth/sign-in/social', '/api/auth/link-social', '/api/auth/sign-in/magic-link',
        '/api/auth/passkey/verify-registration', '/api/auth/passkey/verify-authentication',
        '/api/auth/passkey/delete-passkey', '/api/auth/passkey/update-passkey',
      ].includes(url.pathname)
        && request.headers.origin !== config.APP_ORIGIN) {
        return reply.code(403).send({ message: 'Diese Anmeldung ist nicht verfügbar.' });
      }
      const headers = fromNodeHeaders(request.headers);
      // Fastify trusts only the socket peer until a deployment configures a proxy.
      // Overwrite this header so clients cannot bypass authentication throttling.
      headers.set('x-stage-client-ip', request.ip);
      // Use the configured origin, never an untrusted Host / forwarded header.
      const response = await auth.handler(new Request(url, {
        method: request.method,
        headers,
        ...(request.method === 'POST' ? { body: JSON.stringify(request.body ?? {}) } : {}),
      }));
      reply.code(response.status);
      response.headers.forEach((value, key) => { if (key !== 'set-cookie') reply.header(key, value); });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) reply.header('set-cookie', cookies);
      return reply.send(await response.text());
    },
  });

  const errors = { 401: errorSchema, 403: errorSchema, 404: errorSchema };
  api.get('/api/health', { schema: { response: { 200: z.object({ status: z.literal('ok') }) } } }, async () => ({ status: 'ok' as const }));
  api.get('/api/login-options', { schema: { response: { 200: loginOptionsSchema } } }, async () => ({
    oidc, version: config.APP_VERSION,
  }));
  api.get('/api/me', { schema: { response: { 200: meSchema, ...errors } } }, async request => access(request, config.WORKSPACE_ID));
  api.get('/api/workspaces/:workspaceId', {
    schema: { params: workspaceParamsSchema, response: { 200: workspaceSchema, ...errors } },
  }, async request => (await access(request, request.params.workspaceId)).workspace);
  api.get('/api/workspaces/:workspaceId/members', {
    schema: { params: workspaceParamsSchema, response: { 200: membersSchema, ...errors } },
  }, async request => {
    await access(request, request.params.workspaceId, 'members');
    return db.select({ userId: user.id, name: user.name, email: user.email, role: membership.role })
      .from(membership).innerJoin(user, eq(membership.userId, user.id))
      .where(eq(membership.workspaceId, request.params.workspaceId)).orderBy(user.name);
  });
  app.get('/api/openapi.json', { schema: { hide: true } }, async request => {
    await access(request, config.WORKSPACE_ID);
    return app.swagger();
  });
  if (options.staticRoot) await app.register(fastifyStatic, { root: options.staticRoot });
  return app;
}
