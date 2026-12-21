import { z } from 'zod';

export const financeRoles = ['none', 'member', 'treasurer', 'auditor'] as const;
export const financeRoleSchema = z.enum(financeRoles);
export type FinanceRole = z.infer<typeof financeRoleSchema>;

export const financeEntryKinds = [
  'dues',
  'recurring_cost',
  'reimbursement',
  'production_income',
  'production_expense',
  'settlement',
  'reversal',
] as const;
export const financeEntryKindSchema = z.enum(financeEntryKinds);
export type FinanceEntryKind = z.infer<typeof financeEntryKindSchema>;

export const financeDirectionSchema = z.enum(['in', 'out']);
export type FinanceDirection = z.infer<typeof financeDirectionSchema>;

export const financeEntryStatusSchema = z.enum(['pending_approval', 'posted', 'rejected']);
export type FinanceEntryStatus = z.infer<typeof financeEntryStatusSchema>;

export const financeRecurringIntervalSchema = z.enum(['monthly', 'quarterly', 'yearly']);
export type FinanceRecurringInterval = z.infer<typeof financeRecurringIntervalSchema>;

export const financeRecurringCategorySchema = z.enum(['storage', 'insurance', 'software', 'venue', 'other']);
export type FinanceRecurringCategory = z.infer<typeof financeRecurringCategorySchema>;

export const financeReceiptMediaTypes = ['application/pdf', 'image/png', 'image/jpeg'] as const;
export const financeReceiptMediaTypeSchema = z.enum(financeReceiptMediaTypes);
export type FinanceReceiptMediaType = z.infer<typeof financeReceiptMediaTypeSchema>;

export const financeAuthChannelSchema = z.enum(['session', 'mcp_pat', 'mcp_oauth']);
export type FinanceAuthChannel = z.infer<typeof financeAuthChannelSchema>;

export const MAX_FINANCE_RECEIPT_BYTES = 10 * 1024 * 1024; // 10 MiB
export const DEFAULT_APPROVAL_THRESHOLD_CENTS = 5_000; // 50.00 EUR

const monthRegex = /^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/;
export const yearMonthSchema = z.string().regex(monthRegex, 'Use YYYY-MM format');
const isoDateSchema = z.iso.date();
const positiveCents = z.number().int().min(1).max(100_000_000);
const nonNegativeCents = z.number().int().min(0).max(100_000_000);
const shortText = z.string().trim().min(1).max(200);
const optionalShortText = z.string().trim().max(200).nullable().optional();
const notesText = z.string().trim().max(4000).default('');

export const financeSettingsSchema = z.object({
  currency: z.literal('EUR').default('EUR'),
  treasurerName: z.string().trim().max(120).nullable().default(null),
  treasurerUserId: z.string().min(1).max(128).nullable().default(null),
  approvalThresholdCents: nonNegativeCents.default(DEFAULT_APPROVAL_THRESHOLD_CENTS),
  updatedAt: z.string().nullable().default(null),
});
export type FinanceSettings = z.infer<typeof financeSettingsSchema>;

export const updateFinanceSettingsBodySchema = z.object({
  treasurerName: z.string().trim().max(120).nullable().optional(),
  treasurerUserId: z.string().min(1).max(128).nullable().optional(),
  approvalThresholdCents: nonNegativeCents.optional(),
}).strict();
export type UpdateFinanceSettingsBody = z.infer<typeof updateFinanceSettingsBodySchema>;

export const financeRoleAssignmentSchema = z.object({
  userId: z.string(),
  userName: z.string(),
  userEmail: z.string(),
  workspaceRole: z.enum(['administrator', 'editor', 'viewer']),
  financeRole: financeRoleSchema,
  updatedAt: z.string().nullable(),
});
export type FinanceRoleAssignment = z.infer<typeof financeRoleAssignmentSchema>;

export const setFinanceRoleBodySchema = z.object({
  financeRole: financeRoleSchema,
}).strict();

export const financeMemberDuesSchema = z.object({
  id: z.guid(),
  name: shortText,
  userId: z.string().nullable(),
  scheduleMemberId: z.string().nullable(),
  monthlyCents: nonNegativeCents,
  effectiveFrom: yearMonthSchema,
  effectiveTo: yearMonthSchema.nullable(),
  notes: z.string(),
  active: z.boolean(),
  updatedAt: z.string(),
});
export type FinanceMemberDues = z.infer<typeof financeMemberDuesSchema>;

export const upsertMemberDuesBodySchema = z.object({
  id: z.guid().optional(),
  name: shortText,
  userId: z.string().min(1).max(128).nullable().optional(),
  scheduleMemberId: z.string().min(1).max(150).nullable().optional(),
  monthlyCents: nonNegativeCents,
  effectiveFrom: yearMonthSchema,
  effectiveTo: yearMonthSchema.nullable().optional(),
  notes: notesText.optional(),
  active: z.boolean().optional(),
}).strict().refine(
  v => !v.effectiveTo || v.effectiveTo >= v.effectiveFrom,
  { message: 'effectiveTo must be on or after effectiveFrom', path: ['effectiveTo'] },
);
export type UpsertMemberDuesBody = z.infer<typeof upsertMemberDuesBodySchema>;

export const financeRecurringCostSchema = z.object({
  id: z.guid(),
  title: shortText,
  payee: shortText,
  payerName: z.string().nullable(),
  amountCents: positiveCents,
  interval: financeRecurringIntervalSchema,
  effectiveFrom: yearMonthSchema,
  effectiveTo: yearMonthSchema.nullable(),
  category: financeRecurringCategorySchema,
  notes: z.string(),
  active: z.boolean(),
  updatedAt: z.string(),
});
export type FinanceRecurringCost = z.infer<typeof financeRecurringCostSchema>;

export const upsertRecurringCostBodySchema = z.object({
  id: z.guid().optional(),
  title: shortText,
  payee: shortText,
  payerName: optionalShortText,
  amountCents: positiveCents,
  interval: financeRecurringIntervalSchema.default('monthly'),
  effectiveFrom: yearMonthSchema,
  effectiveTo: yearMonthSchema.nullable().optional(),
  category: financeRecurringCategorySchema.default('other'),
  notes: notesText.optional(),
  active: z.boolean().optional(),
}).strict().refine(
  v => !v.effectiveTo || v.effectiveTo >= v.effectiveFrom,
  { message: 'effectiveTo must be on or after effectiveFrom', path: ['effectiveTo'] },
);
export type UpsertRecurringCostBody = z.infer<typeof upsertRecurringCostBodySchema>;

export const financeReceiptSummarySchema = z.object({
  id: z.guid(),
  filename: z.string(),
  mediaType: financeReceiptMediaTypeSchema,
  sizeBytes: z.number().int().positive(),
  sha256: z.string().length(64),
  encrypted: z.boolean(),
  uploadedByUserId: z.string(),
  uploadedByName: z.string().nullable(),
  notes: z.string(),
  createdAt: z.string(),
});
export type FinanceReceiptSummary = z.infer<typeof financeReceiptSummarySchema>;

export const financeEntrySchema = z.object({
  id: z.guid(),
  entryDate: isoDateSchema,
  kind: financeEntryKindSchema,
  direction: financeDirectionSchema,
  amountCents: positiveCents,
  currency: z.literal('EUR'),
  description: z.string(),
  counterparty: z.string().nullable(),
  periodMonth: yearMonthSchema.nullable(),
  memberDuesId: z.guid().nullable(),
  recurringCostId: z.guid().nullable(),
  productionId: z.guid().nullable(),
  productionName: z.string().nullable(),
  receiptId: z.guid().nullable(),
  receiptFilename: z.string().nullable(),
  reversesEntryId: z.guid().nullable(),
  reversedByEntryId: z.guid().nullable(),
  status: financeEntryStatusSchema,
  submittedByUserId: z.string(),
  submittedByName: z.string().nullable(),
  approvedByUserId: z.string().nullable(),
  approvedByName: z.string().nullable(),
  approvedAt: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  notes: z.string(),
  createdAt: z.string(),
});
export type FinanceEntry = z.infer<typeof financeEntrySchema>;

export const createFinanceEntryBodySchema = z.object({
  entryDate: isoDateSchema,
  kind: z.enum(['dues', 'recurring_cost', 'reimbursement', 'production_income', 'production_expense', 'settlement']),
  direction: financeDirectionSchema.optional(),
  amountCents: positiveCents,
  description: z.string().trim().min(1).max(300),
  counterparty: optionalShortText,
  periodMonth: yearMonthSchema.nullable().optional(),
  memberDuesId: z.guid().nullable().optional(),
  recurringCostId: z.guid().nullable().optional(),
  productionId: z.guid().nullable().optional(),
  receiptId: z.guid().nullable().optional(),
  notes: notesText.optional(),
}).strict();
export type CreateFinanceEntryBody = z.infer<typeof createFinanceEntryBodySchema>;

export const rejectFinanceEntryBodySchema = z.object({
  reason: z.string().trim().min(1).max(500),
}).strict();

export const reverseFinanceEntryBodySchema = z.object({
  reason: z.string().trim().min(1).max(500),
  entryDate: isoDateSchema.optional(),
}).strict();

export const financeBalanceSummarySchema = z.object({
  totalInCents: z.number().int(),
  totalOutCents: z.number().int(),
  netBalanceCents: z.number().int(),
  continuousInCents: z.number().int(),
  continuousOutCents: z.number().int(),
  continuousNetCents: z.number().int(),
  productionInCents: z.number().int(),
  productionOutCents: z.number().int(),
  productionNetCents: z.number().int(),
  monthlyExpectedDuesCents: z.number().int(),
  monthlyRecurringCostsCents: z.number().int(),
  monthlyExpectedNetCents: z.number().int(),
  pendingApprovalCount: z.number().int(),
});
export type FinanceBalanceSummary = z.infer<typeof financeBalanceSummarySchema>;

export const financeOverviewSchema = z.object({
  myFinanceRole: financeRoleSchema,
  canManageRoles: z.boolean(),
  settings: financeSettingsSchema,
  summary: financeBalanceSummarySchema,
  duesRoster: z.array(financeMemberDuesSchema),
  recurringCosts: z.array(financeRecurringCostSchema),
  roles: z.array(financeRoleAssignmentSchema),
  productions: z.array(z.object({ id: z.guid(), name: z.string() })),
  recentEntries: z.array(financeEntrySchema),
});
export type FinanceOverview = z.infer<typeof financeOverviewSchema>;

export const financeAuditEntrySchema = z.object({
  seq: z.number().int(),
  id: z.guid(),
  actorUserId: z.string(),
  actorName: z.string().nullable(),
  authChannel: financeAuthChannelSchema,
  tokenId: z.guid().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  summary: z.string(),
  details: z.record(z.string(), z.unknown()),
  prevHash: z.string(),
  entryHash: z.string(),
  createdAt: z.string(),
});
export type FinanceAuditEntry = z.infer<typeof financeAuditEntrySchema>;

export const financeAuditChainStatusSchema = z.object({
  valid: z.boolean(),
  checkedCount: z.number().int(),
  brokenAtSeq: z.number().int().nullable(),
});
export type FinanceAuditChainStatus = z.infer<typeof financeAuditChainStatusSchema>;

export const financeAuditListSchema = z.object({
  chain: financeAuditChainStatusSchema,
  events: z.array(financeAuditEntrySchema),
});
export type FinanceAuditList = z.infer<typeof financeAuditListSchema>;

/** Default cashflow direction for each non-reversal entry kind. */
export function defaultDirectionForKind(
  kind: Exclude<FinanceEntryKind, 'reversal'>,
  requested?: FinanceDirection,
): FinanceDirection {
  switch (kind) {
    case 'dues':
    case 'production_income':
      return 'in';
    case 'recurring_cost':
    case 'reimbursement':
    case 'production_expense':
      return 'out';
    case 'settlement':
      return requested ?? 'out';
  }
}

/**
 * Pragmatic 4-eyes approval rule:
 * - Non-treasurers can only submit `reimbursement` and it always requires approval.
 * - Treasurers post dues, recurring costs, production income/expense, and settlements directly.
 * - Treasurers posting a `reimbursement` above `approvalThresholdCents` require a 2nd approver.
 */
export function requiresApproval(
  role: FinanceRole,
  kind: Exclude<FinanceEntryKind, 'reversal'>,
  amountCents: number,
  approvalThresholdCents: number,
): boolean {
  if (role !== 'treasurer') return true;
  if (kind === 'reimbursement' && amountCents > approvalThresholdCents) return true;
  return false;
}

/** Convert a recurring cost into its monthly equivalent in cents for planning summaries. */
export function monthlyEquivalentCents(amountCents: number, interval: FinanceRecurringInterval): number {
  if (interval === 'quarterly') return Math.round(amountCents / 3);
  if (interval === 'yearly') return Math.round(amountCents / 12);
  return amountCents;
}

/** Compute continuous vs per-production posted balances and monthly run-rate. */
export function summarizeFinance(
  entries: readonly Pick<FinanceEntry, 'status' | 'direction' | 'amountCents' | 'productionId'>[],
  duesRoster: readonly Pick<FinanceMemberDues, 'active' | 'monthlyCents'>[],
  recurringCosts: readonly Pick<FinanceRecurringCost, 'active' | 'amountCents' | 'interval'>[],
): FinanceBalanceSummary {
  let continuousInCents = 0;
  let continuousOutCents = 0;
  let productionInCents = 0;
  let productionOutCents = 0;
  let pendingApprovalCount = 0;

  for (const entry of entries) {
    if (entry.status === 'pending_approval') {
      pendingApprovalCount += 1;
      continue;
    }
    if (entry.status !== 'posted') continue;
    const isProduction = Boolean(entry.productionId);
    if (entry.direction === 'in') {
      if (isProduction) productionInCents += entry.amountCents;
      else continuousInCents += entry.amountCents;
    } else {
      if (isProduction) productionOutCents += entry.amountCents;
      else continuousOutCents += entry.amountCents;
    }
  }

  const totalInCents = continuousInCents + productionInCents;
  const totalOutCents = continuousOutCents + productionOutCents;
  const monthlyExpectedDuesCents = duesRoster
    .filter(item => item.active)
    .reduce((sum, item) => sum + item.monthlyCents, 0);
  const monthlyRecurringCostsCents = recurringCosts
    .filter(item => item.active)
    .reduce((sum, item) => sum + monthlyEquivalentCents(item.amountCents, item.interval), 0);

  return {
    totalInCents,
    totalOutCents,
    netBalanceCents: totalInCents - totalOutCents,
    continuousInCents,
    continuousOutCents,
    continuousNetCents: continuousInCents - continuousOutCents,
    productionInCents,
    productionOutCents,
    productionNetCents: productionInCents - productionOutCents,
    monthlyExpectedDuesCents,
    monthlyRecurringCostsCents,
    monthlyExpectedNetCents: monthlyExpectedDuesCents - monthlyRecurringCostsCents,
    pendingApprovalCount,
  };
}
