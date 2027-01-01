import crypto from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  bookingStates,
  departments,
  managementRecordSchema,
  sessionTypes,
  taskStates,
  type Row,
} from '../../../shared/management.js';
import { mutateManagementWithBuilder, readManagementView } from '../../management/service.js';
import {
  errorResult, formatToolError, jsonResult, recordMcpAudit, requireWrite, type McpToolContext,
} from '../context.js';

export function registerManagementTools(server: McpServer, ctx: McpToolContext) {
  const workspaceId = ctx.principal.workspace.id;
  const actor = { userId: ctx.principal.user.id, role: ctx.principal.workspace.role };

  server.registerTool('list_bookings', {
    description: 'List venue bookings with optional filtering by productionId, venueId, or status.',
    inputSchema: {
      productionId: z.uuid().optional(),
      venueId: z.uuid().optional(),
      status: z.enum(bookingStates).optional(),
    },
    annotations: { readOnlyHint: true },
  }, async ({ productionId, venueId, status }) => {
    try {
      const mgmt = await readManagementView(ctx.db, workspaceId, actor);
      let bookings = mgmt.records.filter((r): r is Row<'booking'> => r.kind === 'booking');
      if (productionId) bookings = bookings.filter(b => b.productionId === productionId);
      if (venueId) bookings = bookings.filter(b => b.venueId === venueId);
      if (status) bookings = bookings.filter(b => b.status === status);
      const performances = mgmt.records.filter((r): r is Row<'performance'> => r.kind === 'performance');
      return jsonResult({
        bookings: bookings.map(b => ({
          ...b,
          performances: performances.filter(p => p.bookingId === b.id),
        })),
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('get_booking_details', {
    description: 'Get complete details for a booking: venue/logistics fields, performances, sessions, tasks, and logged email/call conversations (if you have coordination access).',
    inputSchema: {
      bookingId: z.uuid().describe('Booking UUID'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ bookingId }) => {
    try {
      const mgmt = await readManagementView(ctx.db, workspaceId, actor);
      const booking = mgmt.records.find((r): r is Row<'booking'> => r.kind === 'booking' && r.id === bookingId);
      if (!booking) return errorResult('Booking not found.');

      const performances = mgmt.records.filter((r): r is Row<'performance'> => r.kind === 'performance' && r.bookingId === bookingId);
      const perfIds = new Set(performances.map(p => p.id));
      const conversations = mgmt.records.filter((r): r is Row<'conversation'> => r.kind === 'conversation' && r.bookingId === bookingId);
      const sessions = mgmt.records.filter((r): r is Row<'session'> =>
        r.kind === 'session' && (r.bookingId === bookingId || (r.performanceId !== undefined && perfIds.has(r.performanceId))));
      const tasks = mgmt.records.filter((r): r is Row<'task'> =>
        r.kind === 'task' && (r.bookingId === bookingId || (r.performanceId !== undefined && perfIds.has(r.performanceId))));
      const contacts = mgmt.records.filter((r): r is Row<'contact'> =>
        r.kind === 'contact' && ((booking.venueId && r.venueId === booking.venueId) || r.venueName.toLowerCase() === booking.venueName.toLowerCase()));

      return jsonResult({
        booking,
        performances,
        sessions,
        tasks,
        conversations,
        contacts,
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('upsert_booking', {
    description: 'Create a new venue booking or update an existing one (status, optionUntil, load-in/out, parking, access, equipment, staffing, technical status). Provide bookingId to update; omit to create.',
    inputSchema: {
      bookingId: z.uuid().optional().describe('Existing booking UUID to update; omit to create a new booking'),
      productionId: z.uuid().describe('Production UUID'),
      title: z.string().trim().min(1).max(200).optional().describe('Booking title (required when creating)'),
      venueId: z.uuid().nullable().optional().describe('Optional linked venue UUID'),
      venueName: z.string().trim().min(1).max(200).optional().describe('Venue name (required when creating)'),
      status: z.enum(bookingStates).optional().describe('enquiry | option | confirmed | declined | cancelled'),
      optionUntil: z.iso.date().nullable().optional().describe('Option deadline (YYYY-MM-DD)'),
      technical: z.enum(['open', 'checking', 'confirmed']).optional(),
      stageChecks: z.string().max(4000).optional(),
      access: z.string().max(4000).optional(),
      equipment: z.string().max(4000).optional(),
      staffing: z.string().max(4000).optional(),
      parking: z.string().max(4000).optional(),
      loadIn: z.string().max(200).optional(),
      loadOut: z.string().max(200).optional(),
      settlement: z.enum(['pending', 'followUp', 'complete']).optional(),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireWrite(ctx, 'management');
    if (denied) return errorResult(denied);
    try {
      const { result } = await mutateManagementWithBuilder<Row<'booking'>>(
        ctx.db,
        workspaceId,
        ctx.principal.user.id,
        current => {
          const existing = input.bookingId
            ? current.find((r): r is Row<'booking'> => r.kind === 'booking' && r.id === input.bookingId)
            : undefined;
          if (input.bookingId && !existing) {
            throw new Error(`Booking '${input.bookingId}' not found.`);
          }
          if (!existing && (!input.title || !input.venueName)) {
            throw new Error('Creating a new booking requires `title` and `venueName`.');
          }
          const id = existing ? existing.id : crypto.randomUUID().toLowerCase();
          const nextVenueId = input.venueId === null
            ? undefined
            : (input.venueId ?? existing?.venueId);
          const nextOptionUntil = input.optionUntil === null
            ? undefined
            : (input.optionUntil ?? existing?.optionUntil);

          const record = managementRecordSchema.parse({
            id,
            revision: existing ? existing.revision : 0,
            kind: 'booking',
            productionId: existing ? existing.productionId : input.productionId,
            title: input.title ?? existing!.title,
            ...(nextVenueId ? { venueId: nextVenueId } : {}),
            venueName: input.venueName ?? existing!.venueName,
            status: input.status ?? existing?.status ?? 'enquiry',
            ...(nextOptionUntil ? { optionUntil: nextOptionUntil } : {}),
            ...(input.stageChecks !== undefined
              ? { stageChecks: input.stageChecks }
              : existing?.stageChecks !== undefined ? { stageChecks: existing.stageChecks } : {}),
            technical: input.technical ?? existing?.technical ?? 'open',
            access: input.access ?? existing?.access ?? '',
            equipment: input.equipment ?? existing?.equipment ?? '',
            staffing: input.staffing ?? existing?.staffing ?? '',
            parking: input.parking ?? existing?.parking ?? '',
            loadIn: input.loadIn ?? existing?.loadIn ?? '',
            loadOut: input.loadOut ?? existing?.loadOut ?? '',
            settlement: input.settlement ?? existing?.settlement ?? 'pending',
            delivered: existing?.delivered ?? false,
            returned: existing?.returned ?? false,
            retrospective: existing?.retrospective ?? '',
            closed: existing?.closed ?? false,
            ...(existing?.sourceId ? { sourceId: existing.sourceId } : {}),
          }) as Row<'booking'>;
          return { change: { put: [record], remove: [] }, result: record };
        },
        ctx.leases,
        ctx.clock,
        ctx.onManagementChanged,
      );
      await recordMcpAudit(ctx, 'upsert_booking', result.id);
      return jsonResult({ booking: { ...result, revision: result.revision + 1 } });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('add_performance', {
    description: 'Add a performance date/time under a booking. Confirmed bookings project automatically into the team schedule as `auffuehrung`; option bookings project as `auffuehrung_plan`.',
    inputSchema: {
      bookingId: z.uuid().describe('Booking UUID'),
      title: z.string().trim().min(1).max(200).describe('Performance title (e.g. "Premiere" or "Vorstellung 1")'),
      allDay: z.boolean().describe('True for YYYY-MM-DD all-day (exclusive end), false for Europe/Berlin YYYY-MM-DDTHH:MM:00'),
      start: z.string().describe('Start date or Europe/Berlin timestamp'),
      end: z.string().describe('End date (exclusive if allDay) or Europe/Berlin timestamp'),
      location: z.string().max(200).optional().describe('Stage/hall location (defaults to booking venueName if omitted)'),
      crewCall: z.string().max(200).optional().describe('Crew call time/note'),
      runningOrder: z.string().max(4000).optional().describe('Running order or email notes'),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireWrite(ctx, 'management');
    if (denied) return errorResult(denied);
    try {
      const { result } = await mutateManagementWithBuilder<Row<'performance'>>(
        ctx.db,
        workspaceId,
        ctx.principal.user.id,
        current => {
          const booking = current.find((r): r is Row<'booking'> => r.kind === 'booking' && r.id === input.bookingId);
          if (!booking) throw new Error(`Booking '${input.bookingId}' not found.`);
          const record = managementRecordSchema.parse({
            id: crypto.randomUUID().toLowerCase(),
            revision: 0,
            kind: 'performance',
            productionId: booking.productionId,
            bookingId: booking.id,
            title: input.title,
            allDay: input.allDay,
            start: input.start,
            end: input.end,
            location: input.location ?? booking.venueName,
            crewCall: input.crewCall ?? '',
            runningOrder: input.runningOrder ?? '',
            delivered: false,
          }) as Row<'performance'>;
          return { change: { put: [record], remove: [] }, result: record };
        },
        ctx.leases,
        ctx.clock,
        ctx.onManagementChanged,
      );
      await recordMcpAudit(ctx, 'add_performance', result.id);
      return jsonResult({ performance: { ...result, revision: result.revision + 1 } });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('update_performance', {
    description: 'Update an existing performance (date, time, title, location, crewCall, runningOrder, delivered).',
    inputSchema: {
      performanceId: z.uuid().describe('Performance UUID'),
      title: z.string().trim().min(1).max(200).optional(),
      allDay: z.boolean().optional(),
      start: z.string().optional(),
      end: z.string().optional(),
      location: z.string().max(200).optional(),
      crewCall: z.string().max(200).optional(),
      runningOrder: z.string().max(4000).optional(),
      delivered: z.boolean().optional(),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireWrite(ctx, 'management');
    if (denied) return errorResult(denied);
    try {
      const { result } = await mutateManagementWithBuilder<Row<'performance'>>(
        ctx.db,
        workspaceId,
        ctx.principal.user.id,
        current => {
          const existing = current.find((r): r is Row<'performance'> => r.kind === 'performance' && r.id === input.performanceId);
          if (!existing) throw new Error(`Performance '${input.performanceId}' not found.`);
          const record = managementRecordSchema.parse({
            ...existing,
            title: input.title ?? existing.title,
            allDay: input.allDay ?? existing.allDay,
            start: input.start ?? existing.start,
            end: input.end ?? existing.end,
            location: input.location ?? existing.location,
            crewCall: input.crewCall ?? existing.crewCall,
            runningOrder: input.runningOrder ?? existing.runningOrder,
            delivered: input.delivered ?? existing.delivered,
          }) as Row<'performance'>;
          return { change: { put: [record], remove: [] }, result: record };
        },
        ctx.leases,
        ctx.clock,
        ctx.onManagementChanged,
      );
      await recordMcpAudit(ctx, 'update_performance', result.id);
      return jsonResult({ performance: { ...result, revision: result.revision + 1 } });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('log_conversation', {
    description: 'Log an email, phone call, or meeting exchange with a venue against a booking. Requires coordination permission.',
    inputSchema: {
      bookingId: z.uuid().describe('Booking UUID'),
      contactId: z.uuid().optional().describe('Optional venue contact UUID'),
      date: z.iso.date().describe('Date of the email/call/meeting (YYYY-MM-DD)'),
      channel: z.enum(['call', 'email', 'meeting']).default('email'),
      participants: z.string().max(200).describe('Sender / recipients or participants'),
      summary: z.string().max(4000).describe('Summary of the email or discussion'),
      decision: z.string().max(4000).optional().describe('Agreed outcome or next step'),
      taskId: z.uuid().optional().describe('Optional follow-up task UUID'),
      repliedOn: z.iso.date().optional().describe('Reply date (YYYY-MM-DD) if already answered'),
      reply: z.string().max(4000).optional().describe('Reply summary'),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireWrite(ctx, 'management');
    if (denied) return errorResult(denied);
    try {
      const { result } = await mutateManagementWithBuilder<Row<'conversation'>>(
        ctx.db,
        workspaceId,
        ctx.principal.user.id,
        (current, view) => {
          if (!view.canCoordinate) {
            throw new Error('Logging venue conversations requires coordination permission.');
          }
          const booking = current.find((r): r is Row<'booking'> => r.kind === 'booking' && r.id === input.bookingId);
          if (!booking) throw new Error(`Booking '${input.bookingId}' not found.`);
          const record = managementRecordSchema.parse({
            id: crypto.randomUUID().toLowerCase(),
            revision: 0,
            kind: 'conversation',
            productionId: booking.productionId,
            bookingId: booking.id,
            ...(input.contactId ? { contactId: input.contactId } : {}),
            date: input.date,
            channel: input.channel,
            participants: input.participants,
            summary: input.summary,
            decision: input.decision ?? '',
            ...(input.taskId ? { taskId: input.taskId } : {}),
            ...(input.repliedOn ? { repliedOn: input.repliedOn } : {}),
            reply: input.reply ?? '',
          }) as Row<'conversation'>;
          return { change: { put: [record], remove: [] }, result: record };
        },
        ctx.leases,
        ctx.clock,
        ctx.onManagementChanged,
      );
      await recordMcpAudit(ctx, 'log_conversation', result.id);
      return jsonResult({ conversation: { ...result, revision: result.revision + 1 } });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('update_conversation', {
    description: 'Update an existing venue conversation (summary, decision, reply, participants, date, channel, or contact). Requires coordination permission.',
    inputSchema: {
      conversationId: z.uuid().describe('Conversation UUID'),
      contactId: z.uuid().nullable().optional().describe('Venue contact UUID, or null to clear'),
      date: z.iso.date().optional().describe('Date of the email/call/meeting (YYYY-MM-DD)'),
      channel: z.enum(['call', 'email', 'meeting']).optional(),
      participants: z.string().max(200).optional().describe('Sender / recipients or participants'),
      summary: z.string().max(4000).optional().describe('Summary of the email or discussion'),
      decision: z.string().max(4000).optional().describe('Agreed outcome or next step'),
      repliedOn: z.iso.date().nullable().optional().describe('Reply date (YYYY-MM-DD), or null to clear'),
      reply: z.string().max(4000).optional().describe('Reply summary'),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireWrite(ctx, 'management');
    if (denied) return errorResult(denied);
    try {
      const { result } = await mutateManagementWithBuilder<Row<'conversation'>>(
        ctx.db,
        workspaceId,
        ctx.principal.user.id,
        (current, view) => {
          if (!view.canCoordinate) {
            throw new Error('Updating venue conversations requires coordination permission.');
          }
          const existing = current.find((r): r is Row<'conversation'> => r.kind === 'conversation' && r.id === input.conversationId);
          if (!existing) throw new Error(`Conversation '${input.conversationId}' not found.`);
          const nextContactId = input.contactId === null ? undefined : (input.contactId ?? existing.contactId);
          const nextRepliedOn = input.repliedOn === null ? undefined : (input.repliedOn ?? existing.repliedOn);
          const { contactId: _contactId, repliedOn: _repliedOn, ...rest } = existing;
          const record = managementRecordSchema.parse({
            ...rest,
            ...(nextContactId ? { contactId: nextContactId } : {}),
            date: input.date ?? existing.date,
            channel: input.channel ?? existing.channel,
            participants: input.participants ?? existing.participants,
            summary: input.summary ?? existing.summary,
            decision: input.decision ?? existing.decision,
            ...(nextRepliedOn ? { repliedOn: nextRepliedOn } : {}),
            reply: input.reply ?? existing.reply,
          }) as Row<'conversation'>;
          return { change: { put: [record], remove: [] }, result: record };
        },
        ctx.leases,
        ctx.clock,
        ctx.onManagementChanged,
      );
      await recordMcpAudit(ctx, 'update_conversation', result.id);
      return jsonResult({ conversation: { ...result, revision: result.revision + 1 } });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('upsert_contact', {
    description: 'Create or update a venue contact (name, role, email/phone details). Requires coordination permission.',
    inputSchema: {
      contactId: z.uuid().optional().describe('Existing contact UUID to update; omit to create'),
      venueId: z.uuid().nullable().optional().describe('Optional linked venue UUID'),
      venueName: z.string().trim().min(1).max(200).optional().describe('Venue name (required when creating)'),
      name: z.string().trim().min(1).max(200).optional().describe('Contact person name (required when creating)'),
      role: z.string().max(200).optional().describe('Role/title at the venue'),
      details: z.string().max(4000).optional().describe('Email address, phone number, notes'),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireWrite(ctx, 'management');
    if (denied) return errorResult(denied);
    try {
      const { result } = await mutateManagementWithBuilder<Row<'contact'>>(
        ctx.db,
        workspaceId,
        ctx.principal.user.id,
        (current, view) => {
          if (!view.canCoordinate) {
            throw new Error('Managing venue contacts requires coordination permission.');
          }
          const existing = input.contactId
            ? current.find((r): r is Row<'contact'> => r.kind === 'contact' && r.id === input.contactId)
            : undefined;
          if (input.contactId && !existing) throw new Error(`Contact '${input.contactId}' not found.`);
          if (!existing && (!input.venueName || !input.name)) {
            throw new Error('Creating a new contact requires `venueName` and `name`.');
          }
          const nextVenueId = input.venueId === null ? undefined : (input.venueId ?? existing?.venueId);
          const record = managementRecordSchema.parse({
            id: existing ? existing.id : crypto.randomUUID().toLowerCase(),
            revision: existing ? existing.revision : 0,
            kind: 'contact',
            ...(nextVenueId ? { venueId: nextVenueId } : {}),
            venueName: input.venueName ?? existing!.venueName,
            name: input.name ?? existing!.name,
            role: input.role ?? existing?.role ?? '',
            details: input.details ?? existing?.details ?? '',
          }) as Row<'contact'>;
          return { change: { put: [record], remove: [] }, result: record };
        },
        ctx.leases,
        ctx.clock,
        ctx.onManagementChanged,
      );
      await recordMcpAudit(ctx, 'upsert_contact', result.id);
      return jsonResult({ contact: { ...result, revision: result.revision + 1 } });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('add_session', {
    description: 'Schedule a production session (rehearsal, loadIn, strike, travel, workshop, meeting) that automatically projects into the team schedule.',
    inputSchema: {
      productionId: z.uuid().describe('Production UUID'),
      bookingId: z.uuid().optional().describe('Optional booking UUID (do not set both bookingId and performanceId)'),
      performanceId: z.uuid().optional().describe('Optional performance UUID'),
      title: z.string().trim().min(1).max(200),
      type: z.enum(sessionTypes).describe('workshop | trial | rehearsal | travel | loadIn | performance | strike | meeting | other'),
      allDay: z.boolean(),
      start: z.string().describe('YYYY-MM-DD if allDay=true, or YYYY-MM-DDTHH:MM:00 (Europe/Berlin)'),
      end: z.string().describe('Exclusive YYYY-MM-DD if allDay=true, or YYYY-MM-DDTHH:MM:00 (Europe/Berlin)'),
      location: z.string().max(200).optional(),
      notes: z.string().max(4000).optional(),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireWrite(ctx, 'management');
    if (denied) return errorResult(denied);
    try {
      const { result } = await mutateManagementWithBuilder<Row<'session'>>(
        ctx.db,
        workspaceId,
        ctx.principal.user.id,
        () => {
          const record = managementRecordSchema.parse({
            id: crypto.randomUUID().toLowerCase(),
            revision: 0,
            kind: 'session',
            productionId: input.productionId,
            ...(input.bookingId ? { bookingId: input.bookingId } : {}),
            ...(input.performanceId ? { performanceId: input.performanceId } : {}),
            title: input.title,
            type: input.type,
            allDay: input.allDay,
            start: input.start,
            end: input.end,
            location: input.location ?? '',
            resourceIds: [],
            taskIds: [],
            skills: [],
            headcount: 0,
            notes: input.notes ?? '',
            invitations: [],
          }) as Row<'session'>;
          return { change: { put: [record], remove: [] }, result: record };
        },
        ctx.leases,
        ctx.clock,
        ctx.onManagementChanged,
      );
      await recordMcpAudit(ctx, 'add_session', result.id);
      return jsonResult({ session: { ...result, revision: result.revision + 1 } });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('create_task', {
    description: 'Create a production or booking follow-up task (e.g. a venueQuestion from an email exchange).',
    inputSchema: {
      productionId: z.uuid(),
      bookingId: z.uuid().optional().describe('Optional booking UUID (mutually exclusive with performanceId)'),
      performanceId: z.uuid().optional().describe('Optional performance UUID'),
      title: z.string().trim().min(1).max(200),
      department: z.enum(departments).default('administration'),
      state: z.enum(taskStates).default('open'),
      due: z.iso.date().optional().describe('Due date (YYYY-MM-DD)'),
      notes: z.string().max(4000).optional(),
      purpose: z.enum(['venueQuestion', 'crewChange', 'cancellationReview', 'meetingDecision']).optional(),
      waitingReason: z.string().max(200).optional().describe('Required if state is waiting'),
      reviewOn: z.iso.date().optional().describe('Required if state is waiting'),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireWrite(ctx, 'management');
    if (denied) return errorResult(denied);
    try {
      const { result } = await mutateManagementWithBuilder<Row<'task'>>(
        ctx.db,
        workspaceId,
        ctx.principal.user.id,
        () => {
          const record = managementRecordSchema.parse({
            id: crypto.randomUUID().toLowerCase(),
            revision: 0,
            kind: 'task',
            productionId: input.productionId,
            ...(input.bookingId ? { bookingId: input.bookingId } : {}),
            ...(input.performanceId ? { performanceId: input.performanceId } : {}),
            title: input.title,
            department: input.department,
            state: input.state,
            contributors: [],
            effortHours: 0,
            ...(input.due ? { due: input.due } : {}),
            requires: [],
            notes: input.notes ?? '',
            criteria: '',
            waitingReason: input.waitingReason ?? '',
            ...(input.reviewOn ? { reviewOn: input.reviewOn } : {}),
            fixed: false,
            ...(input.purpose ? { purpose: input.purpose } : {}),
            documents: [],
          }) as Row<'task'>;
          return { change: { put: [record], remove: [] }, result: record };
        },
        ctx.leases,
        ctx.clock,
        ctx.onManagementChanged,
      );
      await recordMcpAudit(ctx, 'create_task', result.id);
      return jsonResult({ task: { ...result, revision: result.revision + 1 } });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('update_task', {
    description: 'Update an existing task (state, title, due date, notes, waitingReason, reviewOn).',
    inputSchema: {
      taskId: z.uuid(),
      title: z.string().trim().min(1).max(200).optional(),
      state: z.enum(taskStates).optional(),
      due: z.iso.date().nullable().optional(),
      notes: z.string().max(4000).optional(),
      waitingReason: z.string().max(200).optional(),
      reviewOn: z.iso.date().nullable().optional(),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireWrite(ctx, 'management');
    if (denied) return errorResult(denied);
    try {
      const { result } = await mutateManagementWithBuilder<Row<'task'>>(
        ctx.db,
        workspaceId,
        ctx.principal.user.id,
        current => {
          const existing = current.find((r): r is Row<'task'> => r.kind === 'task' && r.id === input.taskId);
          if (!existing) throw new Error(`Task '${input.taskId}' not found.`);
          const nextDue = input.due === null ? undefined : (input.due ?? existing.due);
          const nextReviewOn = input.reviewOn === null ? undefined : (input.reviewOn ?? existing.reviewOn);
          const record = managementRecordSchema.parse({
            ...existing,
            title: input.title ?? existing.title,
            state: input.state ?? existing.state,
            due: nextDue,
            notes: input.notes ?? existing.notes,
            waitingReason: input.waitingReason ?? existing.waitingReason,
            reviewOn: nextReviewOn,
          }) as Row<'task'>;
          return { change: { put: [record], remove: [] }, result: record };
        },
        ctx.leases,
        ctx.clock,
        ctx.onManagementChanged,
      );
      await recordMcpAudit(ctx, 'update_task', result.id);
      return jsonResult({ task: { ...result, revision: result.revision + 1 } });
    } catch (err) {
      return formatToolError(err);
    }
  });
}
