import { useSyncExternalStore } from 'react';
import { projectBookingEvents, type ScheduleEvent, type HolidaySpan, type ScheduleMember, type SchedulePayload } from '../../shared/schedule.js';
import type { ProductionPlan } from '../../shared/productionPlanning.js';

export interface WorkspaceScheduleSnapshot {
  members: ScheduleMember[];
  manualEvents: ScheduleEvent[];
  holidays: HolidaySpan[];
  projectedByProduction: Record<string, ScheduleEvent[]>;
}

let state: WorkspaceScheduleSnapshot = {
  members: [], manualEvents: [], holidays: [], projectedByProduction: {},
};

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeSchedule(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getScheduleSnapshot(): WorkspaceScheduleSnapshot {
  return state;
}

export function allScheduleEvents(snapshot: WorkspaceScheduleSnapshot = state): ScheduleEvent[] {
  const projected = Object.values(snapshot.projectedByProduction).flat();
  return [...snapshot.manualEvents, ...projected].sort((a, b) => a.start.localeCompare(b.start));
}

export function syncProductionBookingsToSchedule(
  productionId: string,
  plan: ProductionPlan,
  venueNames?: ReadonlyMap<string, string>,
): void {
  const nextProjected = projectBookingEvents(plan, productionId, venueNames);
  const prev = state.projectedByProduction[productionId];
  if (prev && JSON.stringify(prev) === JSON.stringify(nextProjected)) return;
  state = {
    ...state,
    projectedByProduction: {
      ...state.projectedByProduction,
      [productionId]: nextProjected,
    },
  };
  emit();
}

export function replaceWorkspaceSchedule({ members, events, holidayCalendars }: SchedulePayload): void {
  const holidays = (holidayCalendars ?? []).flatMap(calendar => calendar.holidays);
  // Public and school calendars can contain the same day.
  const unique = new Map(holidays.map(h => [JSON.stringify([h.start, h.end, h.name]), h]));
  state = { ...state, members, manualEvents: events, holidays: [...unique.values()] };
  emit();
}

export function useWorkspaceSchedule() {
  const snapshot = useSyncExternalStore(subscribeSchedule, getScheduleSnapshot, getScheduleSnapshot);
  return { ...snapshot, events: allScheduleEvents(snapshot) };
}
