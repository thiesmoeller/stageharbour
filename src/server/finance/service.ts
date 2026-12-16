import { FinanceJournalError, type FinanceJournal } from './journal.js';
import Fastify, { type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { parseCookie, stringifySetCookie } from 'cookie';
import { resolve } from 'node:path';
import { z } from 'zod';
import { hardenHttp, privateRequestOptions } from '../httpSecurity.js';
import { allowFinance, type FinanceSession } from './access.js';
import type { FinancePasskeys } from './passkeys.js';
import { FinancePlanningError, type FinancePlanningStore } from './planningStore.js';
import { ReceiptVault, ReceiptVaultError, type ReceiptVaultDependencies } from './receipts/vault.js';

const session = '__Host-finance';
const challenge = '__Host-finance-challenge';
const cookie = (name: string, value: string) => stringifySetCookie({
  name, value, path: '/', secure: true, httpOnly: true, sameSite: 'strict', ...(value ? {} : { maxAge: 0 }),
});
const token = (request: FastifyRequest, name: string) => parseCookie(request.headers.cookie ?? '')[name] ?? '';
const encoded = z.base64url().min(1);
const assertion = z.object({
  type: z.literal('public-key'), id: encoded, rawId: encoded,
  response: z.object({ authenticatorData: encoded, signature: encoded, userHandle: encoded, clientDataJSON: encoded }),
  clientExtensionResults: z.object({}),
});
const frontendPolicy = [
  "default-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
  "script-src 'self'", "style-src 'self'", "connect-src 'self'", "img-src 'self' data: blob:", "font-src 'self'",
].join('; ');
const assetFile = /^[a-z0-9_-]+\.(?:js|css|svg|png|jpe?g|webp|ico|woff2)$/i;

interface FinanceServiceOptions {
  planning?: FinancePlanningStore;
  staticRoot?: string;
}

// Separate private service. No registration on the planner, no default credentials or storage.
export function createFinanceService(
  gate: FinancePasskeys,
  dependencies: Omit<ReceiptVaultDependencies, 'session'>,
  journal?: FinanceJournal,
  { planning, staticRoot }: FinanceServiceOptions = {},
) {
  const app = Fastify({ ...privateRequestOptions(), bodyLimit: 16 * 1024 });
  hardenHttp(app, gate.origin, true, true);
  app.setErrorHandler((error, _request, reply) => {
    const status = error instanceof FinancePlanningError
      ? { 'invalid-plan': 400, denied: 403, conflict: 409, unavailable: 503 }[error.code]
      : error instanceof FinanceJournalError
      ? { 'invalid-posting': 400, denied: 403, conflict: 409, unavailable: 503 }[error.code]
      : error instanceof ReceiptVaultError
        ? { 'invalid-receipt': 400, denied: 404, unavailable: 503 }[error.code]
        : error instanceof Error && 'statusCode' in error && [400, 413, 415].includes(Number(error.statusCode))
          ? Number(error.statusCode) : 503;
    return reply.code(status).send({ message: 'Anfrage konnte nicht verarbeitet werden.' });
  });
  app.post('/api/finance/passkey', async (_request, reply) => {
    const { binding, options } = await gate.begin();
    return reply.header('set-cookie', cookie(challenge, binding)).send(options);
  });
  app.post('/api/finance/passkey/verify', async (request, reply) => {
    const input = assertion.safeParse(request.body);
    const binding = token(request, challenge);
    const result = input.success && binding && await gate.finish(binding, input.data);
    reply.header('set-cookie', cookie(challenge, ''));
    if (!result) return reply.code(401).send();
    gate.revoke(token(request, session));
    return reply.header('set-cookie', cookie(session, result)).code(204).send();
  });
  app.post('/api/finance/logout', async (request, reply) => {
    gate.revoke(token(request, session));
    return reply.header('set-cookie', cookie(session, '')).code(204).send();
  });

  if (planning) {
    app.register(async productions => {
      productions.decorateRequest('productionSession');
      productions.addHook('onRequest', async (request, reply) => {
        const current = await gate.resolve(token(request, session));
        if (!current) return reply.code(401).send();
        const action = request.method === 'PUT' ? 'settle' : 'overview';
        if (!current.roles.includes('treasurer') ||
          !allowFinance(current, { action, workspaceId: current.workspaceId }, Date.now())) {
          return reply.code(403).send();
        }
        request.setDecorator<FinanceSession>('productionSession', current);
      });
      const path = '/api/finance/productions';
      productions.get('/api/finance/planning-session', async request => {
        const { actorId, workspaceId } = request.getDecorator<FinanceSession>('productionSession');
        return { actorId, workspaceId };
      });
      productions.get(path, async request => ({
        productions: await planning.list(request.getDecorator<FinanceSession>('productionSession')),
      }));
      productions.get<{ Params: { id: string } }>(path + '/:id', async request =>
        planning.read(request.getDecorator<FinanceSession>('productionSession'), request.params.id));
      productions.put<{ Params: { id: string } }>(path + '/:id', { bodyLimit: 8 * 1024 * 1024 }, async request =>
        planning.save(request.getDecorator<FinanceSession>('productionSession'), request.params.id, request.body));
    });
  }

  if (staticRoot) {
    app.register(async frontend => {
      await frontend.register(fastifyStatic, { root: resolve(staticRoot), serve: false, cacheControl: false });
      frontend.addHook('onSend', async (_request, reply) => {
        reply.header('Content-Security-Policy', frontendPolicy);
        reply.header('Cache-Control', 'no-store');
      });
      frontend.get('/', async (_request, reply) => reply.sendFile('index.html'));
      frontend.get<{ Params: { filename: string } }>('/assets/:filename', async (request, reply) => {
        if (!assetFile.test(request.params.filename)) return reply.callNotFound();
        return reply.sendFile('assets/' + request.params.filename);
      });
    });
  }

  if (journal) {
    const posting = z.strictObject({
      kind: z.enum(['dues', 'reimbursement']), requestKey: z.guid(),
      cents: z.string().regex(/^[1-9][0-9]{0,18}$/), beneficiaryId: z.guid().optional(),
    });
    const target = z.strictObject({ entryId: z.guid() });
    const reversal = target.extend({ requestKey: z.guid() });
    app.post('/api/finance/journal/entries', async (request, reply) => {
      const current = await gate.resolve(token(request, session));
      if (!current) return reply.code(401).send();
      const input = posting.safeParse(request.body);
      if (!input.success) return reply.code(400).send();
      const entryId = await journal.submit(current, {
        ...input.data, beneficiaryId: input.data.beneficiaryId ?? current.actorId,
      });
      return { entryId };
    });
    app.post('/api/finance/journal/approve', async (request, reply) => {
      const current = await gate.resolve(token(request, session));
      if (!current) return reply.code(401).send();
      const input = target.safeParse(request.body);
      if (!input.success) return reply.code(400).send();
      await journal.approve(current, input.data);
      return reply.code(204).send();
    });
    app.post('/api/finance/journal/reverse', async (request, reply) => {
      const current = await gate.resolve(token(request, session));
      if (!current) return reply.code(401).send();
      const input = reversal.safeParse(request.body);
      if (!input.success) return reply.code(400).send();
      return { entryId: await journal.reverse(current, input.data) };
    });
  }

  app.register(async receipts => {
    receipts.addHook('onRequest', async (request, reply) => {
      if (!await gate.resolve(token(request, session))) return reply.code(401).send();
    });
    receipts.addContentTypeParser(['application/pdf', 'image/jpeg', 'image/png'],
      { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
    function vault(request: FastifyRequest) {
      return new ReceiptVault({ ...dependencies, session: () => gate.resolve(token(request, session)) });
    }
    receipts.post('/api/finance/receipts', { bodyLimit: 10 * 1024 * 1024 }, async (request, reply) => {
      const current = await gate.resolve(token(request, session));
      if (!current) return reply.code(401).send();
      if (!Buffer.isBuffer(request.body)) return reply.code(415).send();
      try {
        return reply.code(201).send(await vault(request).upload(current, request.body));
      } finally { request.body.fill(0); }
    });
    receipts.get<{ Params: { id: string } }>('/api/finance/receipts/:id', async (request, reply) => {
      const current = await gate.resolve(token(request, session));
      if (!current) return reply.code(401).send();
      const file = await vault(request).download(current, request.params.id);
      return reply.header('Content-Disposition', 'attachment').type(file.mediaType).send(file.bytes);
    });
  });
  return app;
}
