import crypto from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { combineSchedule } from '../../../shared/managementCalendar.js';
import {
  addDaysIso,
  isValidIsoDate,
  scheduleEventSchema,
  scheduleEventTypes,
  type ScheduleEvent,
} from '../../../shared/schedule.js';
import { readManagementView } from '../../management/service.js';
import { mutateWorkspaceSchedule, readWorkspaceSchedule } from '../../schedule/service.js';
import { checkDateRangeAvailability, eventDateRange, rangesOverlap } from '../availability.js';
import {
  errorResult, formatToolError, jsonResult, recordMcpAudit, requireWrite, type McpToolContext,
} from '../context.js';

export function registerScheduleTools(server: McpServer, ctx: McpToolContext) {
  const workspaceId = ctx.principal.workspace.id;
  const actor = { userId: ctx.principal.user.id, role: ctx.principal.workspace.role };

  server.registerTool('list_schedule', {
    description: 'List team schedule events (manual events combined with projected production performances and sessions). Filter by date range, eventType, personId, or productionId.',
    inputSchema: {
      from: z.iso.date().optional().describe('Inclusive start date filter (YYYY-MM-DD)'),
      to: z.iso.date().optional().describe('Inclusive end date filter (YYYY-MM-DD)'),
      eventType: z.enum(scheduleEventTypes).optional().describe('Filter by event type'),
      personId: z.string().optional().describe('Filter by schedule member ID'),
      productionId: z.string().optional().describe('Filter by production UUID'),
      includeDeadlines: z.boolean().optional().describe('Include open management task due dates (default false)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ from, to, eventType, personId, productionId, includeDeadlines }) => {
    try {
      const [schedule, mgmt] = await Promise.all([
        readWorkspaceSchedule(ctx.db, workspaceId),
        readManagementView(ctx.db, workspaceId, actor),
      ]);
      let events = combineSchedule(schedule.events, mgmt.records, includeDeadlines ?? false);
      if (from || to) {
        const rangeStart = from ?? '0000-01-01';
        const rangeEndExcl = to ? addDaysIso(to, 1) : '9999-12-31';
        events = events.filter(ev => {
          const [s, e] = eventDateRange(ev);
          return rangesOverlap(rangeStart, rangeEndExcl, s, e);
        });
      }
      if (eventType) events = events.filter(ev => ev.eventType === eventType);
      if (personId) events = events.filter(ev => ev.personId === personId);
      if (productionId) events = events.filter(ev => ev.productionId === productionId);

      return jsonResult({
        version: schedule.version,
        members: schedule.members,
        events,
      });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('check_availability', {
    description: 'Check team availability (nicht_da), overlapping performances/rehearsals, and workspace holidays for a date range or list of candidate dates from a venue email.',
    inputSchema: {
      from: z.iso.date().optional().describe('Inclusive start date (YYYY-MM-DD) for a range check'),
      to: z.iso.date().optional().describe('Inclusive end date (YYYY-MM-DD) for a range check (defaults to from)'),
      dates: z.array(z.iso.date()).min(1).max(31).optional().describe('Alternative: list of specific candidate dates (YYYY-MM-DD) to check individually'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ from, to, dates }) => {
    try {
      if (!from && (!dates || dates.length === 0)) {
        return errorResult('Provide either `from` (and optional `to`) or `dates` (array of YYYY-MM-DD).');
      }
      const [schedule, mgmt] = await Promise.all([
        readWorkspaceSchedule(ctx.db, workspaceId),
        readManagementView(ctx.db, workspaceId, actor),
      ]);
      const combined = combineSchedule(schedule.events, mgmt.records, false);

      if (dates && dates.length > 0) {
        const reports = dates.map(d =>
          checkDateRangeAvailability(d, d, schedule.members, combined, schedule.holidayCalendars));
        return jsonResult({
          checkedDates: reports,
          conflictFreeDates: reports.filter(r => !r.hasConflicts).map(r => r.from),
        });
      }

      const start = from!;
      const end = to ?? start;
      if (!isValidIsoDate(start) || !isValidIsoDate(end) || end < start) {
        return errorResult('Invalid date range: expected YYYY-MM-DD with to >= from.');
      }
      return jsonResult(checkDateRangeAvailability(start, end, schedule.members, combined, schedule.holidayCalendars));
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('add_schedule_event', {
    description: 'Add a manual event to the workspace team schedule (rehearsal, load-in, availability/nicht_da, or standalone show). For venue bookings tied to a production, prefer upsert_booking + add_performance so it also updates Production Management.',
    inputSchema: {
      eventType: z.enum(scheduleEventTypes).describe('nicht_da | probentermin | aufbautermin | auffuehrung_plan | auffuehrung'),
      title: z.string().trim().min(1).max(300).describe('Event title'),
      allDay: z.boolean().describe('True for all-day YYYY-MM-DD dates (end is exclusive); false for Europe/Berlin YYYY-MM-DDTHH:MM:00 timestamps'),
      start: z.string().describe('YYYY-MM-DD if allDay=true, or YYYY-MM-DDTHH:MM:00 (Europe/Berlin) if allDay=false'),
      end: z.string().describe('Exclusive YYYY-MM-DD if allDay=true, or YYYY-MM-DDTHH:MM:00 (Europe/Berlin) if allDay=false'),
      personId: z.string().optional().describe('Required when eventType is nicht_da; must match a team member ID'),
      productionId: z.string().optional().describe('Optional production UUID'),
      bookingId: z.string().optional().describe('Optional booking UUID'),
      location: z.string().max(300).optional().describe('Venue or address'),
      comment: z.string().max(5000).optional().describe('Notes or context from email'),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireWrite(ctx, 'management');
    if (denied) return errorResult(denied);
    try {
      const id = `mcp-${crypto.randomUUID()}`;
      const newEvent: ScheduleEvent = scheduleEventSchema.parse({
        id,
        eventType: input.eventType,
        title: input.title,
        allDay: input.allDay,
        start: input.start,
        end: input.end,
        ...(input.personId !== undefined ? { personId: input.personId } : {}),
        ...(input.productionId !== undefined ? { productionId: input.productionId } : {}),
        ...(input.bookingId !== undefined ? { bookingId: input.bookingId } : {}),
        ...(input.location !== undefined ? { location: input.location } : {}),
        ...(input.comment !== undefined ? { comment: input.comment } : {}),
        source: 'manual',
      });

      const { schedule } = await mutateWorkspaceSchedule(
        ctx.db,
        workspaceId,
        ctx.principal.user.id,
        current => ({ events: [...current.events, newEvent] }),
        ctx.externalCalendarSync,
      );
      await recordMcpAudit(ctx, 'add_schedule_event', id);
      return jsonResult({ version: schedule.version, event: newEvent });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('update_schedule_event', {
    description: 'Update an existing manual event on the workspace team schedule by its event ID.',
    inputSchema: {
      eventId: z.string().min(1).describe('ID of the manual schedule event to update'),
      eventType: z.enum(scheduleEventTypes).optional(),
      title: z.string().trim().min(1).max(300).optional(),
      allDay: z.boolean().optional(),
      start: z.string().optional(),
      end: z.string().optional(),
      personId: z.string().nullable().optional(),
      location: z.string().max(300).nullable().optional(),
      comment: z.string().max(5000).nullable().optional(),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireWrite(ctx, 'management');
    if (denied) return errorResult(denied);
    try {
      const { schedule, result } = await mutateWorkspaceSchedule<ScheduleEvent>(
        ctx.db,
        workspaceId,
        ctx.principal.user.id,
        current => {
          const idx = current.events.findIndex(e => e.id === input.eventId);
          if (idx === -1) {
            throw new Error(`Manual schedule event '${input.eventId}' not found. Note: projected events starting with 'managed-' must be edited via update_performance or Management tools.`);
          }
          const existing = current.events[idx]!;
          const merged: Record<string, unknown> = {
            ...existing,
            ...(input.eventType !== undefined ? { eventType: input.eventType } : {}),
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.allDay !== undefined ? { allDay: input.allDay } : {}),
            ...(input.start !== undefined ? { start: input.start } : {}),
            ...(input.end !== undefined ? { end: input.end } : {}),
          };
          if (input.personId === null) delete merged.personId;
          else if (input.personId !== undefined) merged.personId = input.personId;
          if (input.location === null) delete merged.location;
          else if (input.location !== undefined) merged.location = input.location;
          if (input.comment === null) delete merged.comment;
          else if (input.comment !== undefined) merged.comment = input.comment;

          const updated = scheduleEventSchema.parse(merged);
          const nextEvents = [...current.events];
          nextEvents[idx] = updated;
          return { events: nextEvents, result: updated };
        },
        ctx.externalCalendarSync,
      );
      await recordMcpAudit(ctx, 'update_schedule_event', input.eventId);
      return jsonResult({ version: schedule.version, event: result });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('delete_schedule_event', {
    description: 'Delete a manual event from the workspace team schedule by its event ID.',
    inputSchema: {
      eventId: z.string().min(1).describe('ID of the manual schedule event to delete'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ eventId }) => {
    const denied = requireWrite(ctx, 'management');
    if (denied) return errorResult(denied);
    try {
      const { schedule } = await mutateWorkspaceSchedule(
        ctx.db,
        workspaceId,
        ctx.principal.user.id,
        current => {
          const exists = current.events.some(e => e.id === eventId);
          if (!exists) {
            throw new Error(`Manual schedule event '${eventId}' not found.`);
          }
          return { events: current.events.filter(e => e.id !== eventId) };
        },
        ctx.externalCalendarSync,
      );
      await recordMcpAudit(ctx, 'delete_schedule_event', eventId);
      return jsonResult({ deleted: true, eventId, version: schedule.version });
    } catch (err) {
      return formatToolError(err);
    }
  });
}
