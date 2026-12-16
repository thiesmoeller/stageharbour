import { and, eq } from 'drizzle-orm';
import { assertManagementPeople } from '../../shared/managementRules.js';
import {
  schedulePayloadSchema,
  type HolidayCalendar,
  type ScheduleEvent,
  type ScheduleMember,
} from '../../shared/schedule.js';
import type { Database } from '../db/connection.js';
import { workspace, workspaceSchedule } from '../db/schema.js';
import { AccessError } from '../identity/access.js';
import { loadManagementRecords } from '../management/service.js';
import type { ExternalCalendarSyncService } from './externalCalendarService.js';

export type WorkspaceScheduleState = {
  version: number;
  members: ScheduleMember[];
  events: ScheduleEvent[];
  holidayCalendars: HolidayCalendar[];
};

export async function readWorkspaceSchedule(
  db: Pick<Database, 'select'>,
  workspaceId: string,
): Promise<WorkspaceScheduleState> {
  const [row] = await db.select({
    version: workspaceSchedule.version,
    members: workspaceSchedule.members,
    events: workspaceSchedule.events,
    holidayCalendars: workspaceSchedule.holidayCalendars,
  }).from(workspaceSchedule).where(eq(workspaceSchedule.workspaceId, workspaceId));
  return row ?? { version: 0, members: [], events: [], holidayCalendars: [] };
}

export async function saveWorkspaceSchedule(
  db: Database,
  workspaceId: string,
  actorUserId: string,
  payload: {
    version: number;
    members: ScheduleMember[];
    events: ScheduleEvent[];
    holidayCalendars?: HolidayCalendar[];
  },
  externalCalendarSync?: ExternalCalendarSyncService,
): Promise<WorkspaceScheduleState> {
  const { version, members, events, holidayCalendars } = payload;

  const saved = await db.transaction(async tx => {
    // Serialize member removal with creation of management person links.
    await tx.select({ id: workspace.id }).from(workspace).where(eq(workspace.id, workspaceId)).for('no key update');
    assertManagementPeople(await loadManagementRecords(tx, workspaceId), new Set(members.map(member => member.id)));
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
        holidayCalendars,
        updatedBy: actorUserId,
      });
      return { version: 1, members, events, holidayCalendars: holidayCalendars ?? [] };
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
        holidayCalendars,
        updatedBy: actorUserId,
        updatedAt: new Date(),
      })
      .where(and(
        eq(workspaceSchedule.workspaceId, workspaceId),
        eq(workspaceSchedule.version, version),
      ))
      .returning({ holidayCalendars: workspaceSchedule.holidayCalendars });

    if (updated.length === 0) {
      throw new AccessError(409, 'Jemand hat den Kalender geändert. Bitte aktuellen Stand laden.');
    }
    return { version: nextVersion, members, events, holidayCalendars: updated[0]!.holidayCalendars };
  });

  externalCalendarSync?.scheduleSync(workspaceId);
  return saved;
}

export async function mutateWorkspaceSchedule<R = void>(
  db: Database,
  workspaceId: string,
  actorUserId: string,
  updater: (current: WorkspaceScheduleState) => {
    members?: ScheduleMember[];
    events?: ScheduleEvent[];
    holidayCalendars?: HolidayCalendar[];
    result?: R;
  },
  externalCalendarSync?: ExternalCalendarSyncService,
): Promise<{ schedule: WorkspaceScheduleState; result: R }> {
  const outcome = await db.transaction(async tx => {
    await tx.select({ id: workspace.id }).from(workspace).where(eq(workspace.id, workspaceId)).for('no key update');
    const [existing] = await tx.select({
      version: workspaceSchedule.version,
      members: workspaceSchedule.members,
      events: workspaceSchedule.events,
      holidayCalendars: workspaceSchedule.holidayCalendars,
    }).from(workspaceSchedule).where(eq(workspaceSchedule.workspaceId, workspaceId));

    const current: WorkspaceScheduleState = existing ?? { version: 0, members: [], events: [], holidayCalendars: [] };
    const patch = updater(current);
    const nextMembers = patch.members ?? current.members;
    const nextEvents = patch.events ?? current.events;
    const nextHolidayCalendars = patch.holidayCalendars ?? current.holidayCalendars;

    const validated = schedulePayloadSchema.parse({
      version: current.version,
      members: nextMembers,
      events: nextEvents,
      holidayCalendars: nextHolidayCalendars,
    });

    assertManagementPeople(await loadManagementRecords(tx, workspaceId), new Set(validated.members.map(m => m.id)));

    const nextVersion = current.version + 1;
    if (!existing) {
      await tx.insert(workspaceSchedule).values({
        workspaceId,
        version: nextVersion,
        members: validated.members,
        events: validated.events,
        holidayCalendars: validated.holidayCalendars ?? [],
        updatedBy: actorUserId,
      });
    } else {
      await tx.update(workspaceSchedule)
        .set({
          version: nextVersion,
          members: validated.members,
          events: validated.events,
          holidayCalendars: validated.holidayCalendars ?? [],
          updatedBy: actorUserId,
          updatedAt: new Date(),
        })
        .where(eq(workspaceSchedule.workspaceId, workspaceId));
    }

    return {
      schedule: {
        version: nextVersion,
        members: validated.members,
        events: validated.events,
        holidayCalendars: validated.holidayCalendars ?? [],
      },
      result: patch.result as R,
    };
  });

  externalCalendarSync?.scheduleSync(workspaceId);
  return outcome;
}
