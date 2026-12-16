import { z } from 'zod';
import type { ProductionPlan } from './productionPlanning.js';

// A file is the only bridge between separately authenticated applications.
// The exporting side deliberately has no access to the planner API.
const source = z.guid().toLowerCase();
export const handoffSchema = z.strictObject({
  format: z.literal('stageharbour-operational-1'),
  productionId: source,
  tasks: z.array(z.strictObject({ id: source, area: z.enum(['artistic','construction']), done: z.boolean() })).max(150),
  bookings: z.array(z.strictObject({
    id: source, status: z.enum(['option','confirmed','cancelled']),
    performances: z.array(z.strictObject({id: source, date: z.iso.date()})).max(50),
  })).max(50),
}).refine(data => {
  const keys = [...data.tasks, ...data.bookings, ...data.bookings.flatMap(b => b.performances)].map(r => r.id);
  return new Set(keys).size === keys.length;
});
export type Handoff = z.infer<typeof handoffSchema>;

export function makeHandoff(plan: ProductionPlan, productionId: string): Handoff {
  return handoffSchema.parse({
    format: 'stageharbour-operational-1', productionId,
    tasks: plan.tasks.map(({id, area, done}) => ({id, area, done})),
    bookings: plan.bookings.map(({id, status, performances}) => ({
      id, status, performances: performances.map(({id, date}) => ({id, date})),
    })),
  });
}
