import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { errorSchema, workspaceParamsSchema } from '../../shared/contracts.js';
import {
  exportScheduleIcs, scheduleEventSchema, scheduleMemberSchema,
} from '../../shared/schedule.js';
import type { Database } from '../db/connection.js';
import { scheduleFeedToken, workspace, workspaceSchedule } from '../db/schema.js';
import { AccessError, type createAccess } from '../identity/access.js';

const schedulePayloadSchema = z.object({
  version: z.int().nonnegative(),
  members: z.array(scheduleMemberSchema).max(200),
  events: z.array(scheduleEventSchema).max(10_000),
}).strict().superRefine((payload, ctx) => {
  const memberIds = new Set<string>();
  for (let i = 0; i < payload.members.length; i++) {
    const id = payload.members[i]!.id;
    if (memberIds.has(id)) {
      ctx.addIssue({ code: 'custom', path: ['members', i, 'id'], message: 'Doppelte Mitglieds-ID.' });
    }
    memberIds.add(id);
  }
  const eventIds = new Set<string>();
  for (let i = 0; i < payload.events.length; i++) {
    const event = payload.events[i]!;
    if (eventIds.has(event.id)) {
      ctx.addIssue({ code: 'custom', path: ['events', i, 'id'], message: 'Doppelte Termin-ID.' });
    }
    eventIds.add(event.id);
    if (event.personId && !memberIds.has(event.personId)) {
      ctx.addIssue({ code: 'custom', path: ['events', i, 'personId'], message: 'Unbekanntes Teammitglied.' });
    }
  }
});

const feedSummarySchema = z.object({
  id: z.guid(),
  label: z.string(),
  includeUnavailable: z.boolean(),
  createdAt: z.string(),
});

const createFeedBodySchema = z.object({
  label: z.string().trim().min(1).max(120),
  includeUnavailable: z.boolean().optional(),
}).strict();

const createdFeedSchema = feedSummarySchema.extend({
  feedPath: z.string(),
});

const feedParamsSchema = workspaceParamsSchema.extend({
  feedId: z.guid(),
});

const tokenParamsSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{20,128}$/),
});

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function registerScheduleRoutes(
  app: FastifyInstance,
  db: Database,
  access: ReturnType<typeof createAccess>,
  origin: string,
) {
  const api = app.withTypeProvider<ZodTypeProvider>();
  const errors = { 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema };

  function requireOrigin(request: Parameters<typeof access>[0]) {
    if (request.headers.origin !== origin) throw new AccessError(403, 'Ungültiger Ursprung.');
  }

  api.get('/api/workspaces/:workspaceId/schedule', {
    schema: {
      params: workspaceParamsSchema,
      response: { 200: schedulePayloadSchema, ...errors },
    },
  }, async request => {
    const { workspaceId } = request.params;
    await access(request, workspaceId);
    const [row] = await db.select({
      version: workspaceSchedule.version,
      members: workspaceSchedule.members,
      events: workspaceSchedule.events,
    }).from(workspaceSchedule).where(eq(workspaceSchedule.workspaceId, workspaceId));
    return row ?? { version: 0, members: [], events: [] };
  });

  api.put('/api/workspaces/:workspaceId/schedule', {
    schema: {
      params: workspaceParamsSchema,
      body: schedulePayloadSchema,
      response: { 200: schedulePayloadSchema, ...errors },
    },
  }, async request => {
    requireOrigin(request);
    const { workspaceId } = request.params;
    const actor = await access(request, workspaceId, ['administrator', 'editor']);
    const { version, members, events } = request.body;

    return db.transaction(async tx => {
      const [existing] = await tx.select({ version: workspaceSchedule.version })
        .from(workspaceSchedule)
        .where(eq(workspaceSchedule.workspaceId, workspaceId));

      if (!existing) {
        if (version !== 0) {
          throw new AccessError(409, 'Jemand hat den Kalender geändert. Bitte aktuellen Stand laden.');
        }
        await tx.insert(workspaceSchedule).values({
          workspaceId,
          version: 1,
          members,
          events,
          updatedBy: actor.user.id,
        });
        return { version: 1, members, events };
      }

      if (existing.version !== version) {
        throw new AccessError(409, 'Jemand hat den Kalender geändert. Bitte aktuellen Stand laden.');
      }

      const nextVersion = version + 1;
      const updated = await tx.update(workspaceSchedule)
        .set({
          version: nextVersion,
          members,
          events,
          updatedBy: actor.user.id,
          updatedAt: new Date(),
        })
        .where(and(
          eq(workspaceSchedule.workspaceId, workspaceId),
          eq(workspaceSchedule.version, version),
        ))
        .returning({ version: workspaceSchedule.version });

      if (updated.length === 0) {
        throw new AccessError(409, 'Jemand hat den Kalender geändert. Bitte aktuellen Stand laden.');
      }
      return { version: nextVersion, members, events };
    });
  });

  api.get('/api/workspaces/:workspaceId/schedule/feeds', {
    schema: {
      params: workspaceParamsSchema,
      response: { 200: z.object({ feeds: z.array(feedSummarySchema) }), ...errors },
    },
  }, async request => {
    const { workspaceId } = request.params;
    await access(request, workspaceId, ['administrator', 'editor']);
    const rows = await db.select({
      id: scheduleFeedToken.id,
      label: scheduleFeedToken.label,
      includeUnavailable: scheduleFeedToken.includeUnavailable,
      createdAt: scheduleFeedToken.createdAt,
    }).from(scheduleFeedToken)
      .where(and(eq(scheduleFeedToken.workspaceId, workspaceId), isNull(scheduleFeedToken.revokedAt)))
      .orderBy(desc(scheduleFeedToken.createdAt));

    return {
      feeds: rows.map(r => ({
        id: r.id,
        label: r.label,
        includeUnavailable: r.includeUnavailable,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  });

  api.post('/api/workspaces/:workspaceId/schedule/feeds', {
    schema: {
      params: workspaceParamsSchema,
      body: createFeedBodySchema,
      response: { 201: createdFeedSchema, ...errors },
    },
  }, async (request, reply) => {
    requireOrigin(request);
    const { workspaceId } = request.params;
    const actor = await access(request, workspaceId, ['administrator', 'editor']);
    const id = crypto.randomUUID();
    const token = crypto.randomBytes(32).toString('base64url');
    const includeUnavailable = request.body.includeUnavailable ?? false;
    const [created] = await db.insert(scheduleFeedToken).values({
      id,
      workspaceId,
      label: request.body.label,
      tokenHash: sha256Hex(token),
      includeUnavailable,
      createdBy: actor.user.id,
    }).returning({ createdAt: scheduleFeedToken.createdAt });

    return reply.code(201).send({
      id,
      label: request.body.label,
      includeUnavailable,
      createdAt: (created?.createdAt ?? new Date()).toISOString(),
      feedPath: `/api/schedule/feeds/${token}.ics`,
    });
  });

  api.delete('/api/workspaces/:workspaceId/schedule/feeds/:feedId', {
    schema: {
      params: feedParamsSchema,
      response: { 204: z.undefined(), ...errors },
    },
  }, async (request, reply) => {
    requireOrigin(request);
    const { workspaceId, feedId } = request.params;
    await access(request, workspaceId, ['administrator', 'editor']);
    const updated = await db.update(scheduleFeedToken)
      .set({ revokedAt: new Date() })
      .where(and(
        eq(scheduleFeedToken.workspaceId, workspaceId),
        eq(scheduleFeedToken.id, feedId),
        isNull(scheduleFeedToken.revokedAt),
      ))
      .returning({ id: scheduleFeedToken.id });
    if (updated.length === 0) throw new AccessError(404, 'Kalender-Abo nicht gefunden.');
    return reply.code(204).send();
  });

  // Unauthenticated read-only ICS subscription feed (Apple Calendar, Google Calendar, Thunderbird, Nextcloud).
  api.get('/api/schedule/feeds/:token.ics', {
    schema: { params: tokenParamsSchema, hide: true },
  }, async (request, reply) => {
    const hash = sha256Hex(request.params.token);
    const [feed] = await db.select({
      workspaceId: scheduleFeedToken.workspaceId,
      includeUnavailable: scheduleFeedToken.includeUnavailable,
      workspaceName: workspace.name,
    })
      .from(scheduleFeedToken)
      .innerJoin(workspace, eq(workspace.id, scheduleFeedToken.workspaceId))
      .where(and(eq(scheduleFeedToken.tokenHash, hash), isNull(scheduleFeedToken.revokedAt)));

    if (!feed) throw new AccessError(404, 'Kalender-Abo nicht gefunden.');

    const [schedule] = await db.select({ events: workspaceSchedule.events })
      .from(workspaceSchedule)
      .where(eq(workspaceSchedule.workspaceId, feed.workspaceId));

    const ics = exportScheduleIcs(schedule?.events ?? [], {
      calendarName: `${feed.workspaceName} · Termine`,
      includeUnavailable: feed.includeUnavailable,
    });
    return reply
      .type('text/calendar; charset=utf-8')
      .header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', 'inline; filename="stageharbour-termine.ics"')
      .send(ics);
  });
}
