import { blankTask, type Row } from './management.js';
import { addDaysIso } from './schedule.js';

export interface TemplateProposal {
  action: 'create' | 'move' | 'keep';
  task: Row<'task'>;
  previous?: string;
  role: string;
}

/** Regeneration reuses the item's scope identity and only changes flexible dates on existing work. */
export function planTemplate(template: Row<'template'>, anchor: Row<'milestone'>, target: string,
  tasks: readonly Row<'task'>[]): TemplateProposal[] {
  const { productionId } = anchor;
  const bookingId = template.scope === 'booking' ? target : undefined;
  const performanceId = template.scope === 'performance' ? target : undefined;
  const scoped = tasks.filter(task => task.productionId === productionId && task.bookingId === bookingId &&
    task.performanceId === performanceId && task.templateItemId);
  const existing = new Map(scoped.map(task => [task.templateItemId, task]));
  const generated = new Map(template.items.map(item => [item.id, existing.get(item.id) ?? blankTask(productionId)]));
  return template.items.map(item => {
    const due = addDaysIso(anchor.date, item.offsetDays);
    const task = generated.get(item.id)!;
    if (!existing.has(item.id)) {
      return { action: 'create', role: item.role, task: { ...task, due, title: item.title, department: item.department,
        anchorId: anchor.id, templateItemId: item.id, bookingId, performanceId,
        requires: item.requires.map(id => generated.get(id)!.id) } };
    }
    const previous = task.due;
    if (task.fixed || task.state === 'done' || task.state === 'cancelled' || task.anchorId !== anchor.id || previous === due) {
      return { action: 'keep', role: item.role, task, previous };
    }
    const start = task.start && previous
      ? addDaysIso(task.start, (Date.parse(due) - Date.parse(previous)) / 86_400_000)
      : task.start;
    return { action: 'move', role: item.role, task: { ...task, start, due }, previous };
  });
}
