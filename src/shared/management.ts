import { z } from 'zod';
import { berlinInstant } from './schedule.js';

const id = z.uuid().lowercase();
const title = z.string().trim().min(1).max(200);
const notes = z.string().trim().max(4000);
const short = z.string().trim().max(200);
const ids = z.array(id).max(250).refine(values => new Set(values).size === values.length);
const tags = z.array(title).max(40);
const day = z.iso.date();
const revision = z.number().int().min(0).max(2147483646);
const base = { id, revision };
const production = { ...base, productionId: id };
const scope = { bookingId: id.optional(), performanceId: id.optional() };
const span = { allDay: z.boolean(), start: short, end: short };
export const departments = ['artistic','rehearsal','costumes','props','construction','publicity','ticketing','transport','administration','technical'] as const;
export const taskStates = ['open','active','waiting','done','cancelled'] as const;
export const sessionTypes = ['workshop','trial','rehearsal','travel','loadIn','performance','strike','meeting','other'] as const;
export const bookingStates = ['enquiry','option','confirmed','declined','cancelled'] as const;
const department = z.enum(departments);
const templateItem = z.strictObject({
  id, title, department, role: short, offsetDays: z.number().int().min(-3650).max(3650), requires: ids,
});
export const managementRecordSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...base, kind: z.literal('person'), name: title, skills: tags, scheduleMemberId: z.string().min(1).max(150).optional() }),
  z.strictObject({ ...base, kind: z.literal('grant'), userId: title, personId: id.optional(), participate: z.boolean(), coordinate: z.boolean() }),
  z.strictObject({ ...base, kind: z.literal('resource'), name: title, type: z.enum(['workshop','vehicle']) }),
  z.strictObject({ ...base, kind: z.literal('contact'), venueId: id.optional(), venueName: title, name: title, role: short, details: notes }),
  z.strictObject({ ...production, kind: z.literal('booking'), title, venueId: id.optional(), venueName: title, status: z.enum(bookingStates),
    optionUntil: day.optional(), stageChecks: notes.optional(), technical: z.enum(['open','checking','confirmed']), access: notes, equipment: notes, staffing: notes,
    parking: notes, loadIn: short, loadOut: short, settlement: z.enum(['pending','followUp','complete']), delivered: z.boolean(),
    returned: z.boolean(), retrospective: notes, closed: z.boolean(), sourceId: z.guid().lowercase().optional() }),
  z.strictObject({ ...production, kind: z.literal('performance'), bookingId: id, title, ...span, location: short,
    crewCall: short, runningOrder: notes, delivered: z.boolean(), sourceId: z.guid().lowercase().optional() }),
  z.strictObject({ ...production, kind: z.literal('conversation'), bookingId: id, contactId: id.optional(), date: day,
    channel: z.enum(['call','email','meeting']), participants: short, summary: notes, decision: notes, taskId: id.optional(), repliedOn: day.optional(), reply: notes }),
  z.strictObject({ ...production, kind: z.literal('task'), ...scope, title, department, state: z.enum(taskStates),
    sourcing: z.enum(['reuse','adapt','borrow','buy','build']).optional(),
    ownerId: id.optional(), contributors: ids, effortHours: z.number().min(0).max(100000), start: day.optional(), due: day.optional(),
    requires: ids, notes, criteria: notes, waitingReason: short, reviewOn: day.optional(), fixed: z.boolean(),
    purpose: z.enum(['venueQuestion','crewChange','cancellationReview','meetingDecision']).optional(), exportId: id.optional(), sceneId: id.optional(), partId: id.optional(), stockId: id.optional(), drawingRevision: z.number().int().nonnegative().optional(),
    documents: z.array(z.string().max(1024)).max(30), templateItemId: id.optional(), anchorId: id.optional(), sourceId: z.guid().lowercase().optional() }),
  z.strictObject({ ...production, kind: z.literal('milestone'), title, date: day, requires: ids }),
  z.strictObject({ ...production, kind: z.literal('session'), ...scope, title, type: z.enum(sessionTypes), ...span,
    location: short, resourceIds: ids, taskIds: ids, skills: tags, headcount: z.number().int().min(0).max(5000), notes,
    invitations: z.array(z.strictObject({personId: id, reply: z.enum(['invited','confirmed','declined'])})).max(500) }),
  z.strictObject({ ...production, kind: z.literal('supply'), title, taskIds: ids, quantity: z.number().int().positive().max(1000000),
    supplier: short, expected: day.optional(), ownerId: id.optional(), status: z.enum(['requested','ordered','received','returned','cancelled']),
    returnRequired: z.boolean(), countId: id.optional(), stockId: id.optional(), notes }),
  z.strictObject({ ...base, kind: z.literal('template'), title, scope: z.enum(['production','booking','performance']),
    anchor: title, items: z.array(templateItem).min(1).max(100) }),
]).superRefine((row, ctx) => {
  function issue(message: string) { ctx.addIssue({code: 'custom', message}); }
  if ('allDay' in row) {
    if (row.allDay) {
      if (!day.safeParse(row.start).success || !day.safeParse(row.end).success || row.start >= row.end) issue('Invalid date range');
    } else {
      try { if (berlinInstant(row.start) >= berlinInstant(row.end)) issue('Invalid time range'); }
      catch { issue('Invalid or ambiguous Europe/Berlin time'); }
    }
  }
  if (row.kind === 'task') {
    if (row.start && row.due && row.start > row.due) issue('Start after due date');
    if (row.state === 'waiting' && (!row.waitingReason || !row.reviewOn)) issue('Waiting needs a reason and a review date');
    if (row.documents.some(url => !/^https:\/\//i.test(url) || !URL.canParse(url))) issue('Use HTTPS document links');
    if (row.performanceId && row.bookingId) issue('Choose one scope');
  }
  if (row.kind === 'session' && new Set(row.invitations.map(i => i.personId)).size !== row.invitations.length) issue('Duplicate invitation');
});
export type ManagementRecord = z.infer<typeof managementRecordSchema>;
export type Row<K extends ManagementRecord['kind']> = Extract<ManagementRecord, { kind: K }>;
export const managementChangeSchema = z.strictObject({
  put: z.array(managementRecordSchema).max(500),
  remove: z.array(z.strictObject(base)).max(500),
});
export type ManagementChange = z.infer<typeof managementChangeSchema>;
export const managementViewSchema = z.strictObject({
  records: z.array(managementRecordSchema), canManage: z.boolean(), canCoordinate: z.boolean(),
  personId: id.optional(), canParticipate: z.boolean(), accounts: z.array(z.strictObject({id: title, name: title})),
});
export type ManagementView = z.infer<typeof managementViewSchema>;
export function newRow() { return { id: crypto.randomUUID(), revision: 0 }; }
export function blankTask(productionId: string): Row<'task'> {
  return { ...newRow(), kind: 'task', productionId, title: '', department: 'administration', state: 'open',
    contributors: [], effortHours: 0, requires: [], notes: '', criteria: '', waitingReason: '', fixed: false, documents: [] };
}
