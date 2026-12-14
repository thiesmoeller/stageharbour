import { useSyncExternalStore } from 'react';
import { projectBookingEvents, type ScheduleEvent, type ScheduleMember } from '../../shared/schedule.js';
import type { ProductionPlan } from '../../shared/productionPlanning.js';
import { samplePlan } from '../productionPlanning/sample.js';

export const DEMO_PRODUCTION_ID = 'a4000000-0000-4000-8000-000000000001';

export interface WorkspaceScheduleSnapshot {
  members: ScheduleMember[];
  manualEvents: ScheduleEvent[];
  projectedByProduction: Record<string, ScheduleEvent[]>;
}

const initialMembers: ScheduleMember[] = [
  { id: 'ada', name: 'Ada', color: '#c96a5b', role: 'Regie / Technik' },
  { id: 'ben', name: 'Ben', color: '#4d82b8', role: 'Bühne / Licht' },
  { id: 'cleo', name: 'Cleo', color: '#4f9a6b', role: 'Spiel / Musik' },
  { id: 'dani', name: 'Dani', color: '#d18b38', role: 'Bühnenbau' },
  { id: 'emil', name: 'Emil', color: '#8a63b8', role: 'Spiel / Kasse' },
];

const initialManualEvents: ScheduleEvent[] = [
  {
    id: 'seed-rehearsal-1',
    eventType: 'probentermin',
    title: 'Durchlaufprobe Akt 1 & 2',
    allDay: false,
    start: '2027-02-11T19:00:00',
    end: '2027-02-11T21:30:00',
    productionId: DEMO_PRODUCTION_ID,
    location: 'Proberaum',
    source: 'manual',
  },
  {
    id: 'seed-rehearsal-2',
    eventType: 'probentermin',
    title: 'Generalprobe mit Licht & Ton',
    allDay: false,
    start: '2027-02-18T18:30:00',
    end: '2027-02-18T22:00:00',
    productionId: DEMO_PRODUCTION_ID,
    location: 'Saal A',
    source: 'manual',
  },
  {
    id: 'seed-build-1',
    eventType: 'aufbautermin',
    title: 'Aufbau Bühne & Transporter 3,5t',
    allDay: true,
    start: '2027-02-19',
    end: '2027-02-20',
    productionId: DEMO_PRODUCTION_ID,
    location: 'Saal A',
    comment: 'LKW-Abholung 09:00, Einleuchten ab 16:00',
    source: 'manual',
  },
  {
    id: 'seed-unavail-ada-jun',
    eventType: 'nicht_da',
    title: 'Ada nicht da',
    allDay: true,
    start: '2027-06-04',
    end: '2027-06-07',
    personId: 'ada',
    comment: 'Familienfeier (Überschneidung mit Juni-Option)',
    source: 'manual',
  },
  {
    id: 'seed-unavail-cleo-feb',
    eventType: 'nicht_da',
    title: 'Cleo nicht da',
    allDay: true,
    start: '2027-02-13',
    end: '2027-02-16',
    personId: 'cleo',
    comment: 'Dienstreise',
    source: 'manual',
  },
];

let state: WorkspaceScheduleSnapshot = {
  members: initialMembers,
  manualEvents: initialManualEvents,
  projectedByProduction: {
    [DEMO_PRODUCTION_ID]: projectBookingEvents(samplePlan('Beispielproduktion'), DEMO_PRODUCTION_ID),
  },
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

export function addScheduleEvent(event: ScheduleEvent): void {
  state = {
    ...state,
    manualEvents: [...state.manualEvents, event],
  };
  emit();
}

export function removeScheduleEvent(id: string): void {
  state = {
    ...state,
    manualEvents: state.manualEvents.filter(e => e.id !== id),
  };
  emit();
}

export function mergeImportedSchedule(members: ScheduleMember[], importedEvents: ScheduleEvent[]): void {
  const existingIds = new Set(state.manualEvents.map(e => e.id));
  const fresh = importedEvents.filter(e => !existingIds.has(e.id));
  state = {
    ...state,
    members,
    manualEvents: [...state.manualEvents, ...fresh],
  };
  emit();
}

export function replaceWorkspaceSchedule(members: ScheduleMember[], manualEvents: ScheduleEvent[]): void {
  state = {
    ...state,
    members,
    manualEvents,
  };
  emit();
}

export function useWorkspaceSchedule() {
  const snapshot = useSyncExternalStore(subscribeSchedule, getScheduleSnapshot, getScheduleSnapshot);
  const events = allScheduleEvents(snapshot);
  return {
    ...snapshot,
    events,
    addEvent: addScheduleEvent,
    removeEvent: removeScheduleEvent,
    mergeImported: mergeImportedSchedule,
  };
}
