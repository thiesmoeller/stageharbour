import { createContext, useContext } from 'react';
import type { ManagementRecord, ManagementView, Row } from '../../shared/management.js';
import type { SchedulePayload, HolidaySpan } from '../../shared/schedule.js';

export interface Choice { id: string; name: string }
export type { ManagementTab } from '../workspaceRoutes.js';
import type { ManagementTab } from '../workspaceRoutes.js';
export interface ManagementContextValue extends ManagementView {
  workspaceId: string;
  productionId: string;
  productions: Choice[];
  venues: Choice[];
  scenes: (Choice & {productionId: string; revision: number})[];
  parts: (Choice & {revision: number})[];
  stock: (Choice & { partId: string })[];
  counts: Choice[];
  schedule: SchedulePayload;
  holidays: HolidaySpan[];
  admin: boolean;
  today: string;
  busy: boolean;
  rows: <K extends ManagementRecord['kind']>(kind: K) => Row<K>[];
  save: (put: ManagementRecord[], remove?: ManagementRecord[]) => Promise<boolean>;
  go: (tab: ManagementTab, id?: string, productionId?: string) => void;
  focusId?: string;
}
export const ManagementContext = createContext<ManagementContextValue | null>(null);
export function useManagement() {
  const value = useContext(ManagementContext);
  if (!value) throw new Error('Production management context missing');
  return value;
}
