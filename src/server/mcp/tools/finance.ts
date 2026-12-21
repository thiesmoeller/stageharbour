import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  MAX_FINANCE_RECEIPT_BYTES,
  financeDirectionSchema,
  financeEntryKindSchema,
  financeEntryStatusSchema,
  financeRecurringCategorySchema,
  financeRecurringIntervalSchema,
  financeRoleSchema,
  yearMonthSchema,
} from '../../../shared/groupFinance.js';
import {
  approveFinanceEntry,
  createFinanceEntry,
  getFinanceOverview,
  listFinanceAudit,
  listFinanceEntries,
  rejectFinanceEntry,
  reverseFinanceEntry,
  setFinanceRole,
  updateFinanceSettings,
  uploadFinanceReceipt,
  upsertMemberDues,
  upsertRecurringCost,
  type FinanceActor,
} from '../../finance/groupService.js';
import { errorResult, formatToolError, jsonResult, type McpToolContext } from '../context.js';

function requireFinanceScope(ctx: McpToolContext, required: 'read' | 'write'): string | null {
  const scope = ctx.principal.financeScope;
  if (required === 'read' && scope === 'none') {
    return 'This MCP token does not have finance access. Create a token with Finance read or write scope in My Account.';
  }
  if (required === 'write' && scope !== 'write') {
    return 'This MCP token does not have finance write access. Create a token with Finance write scope in My Account.';
  }
  return null;
}

function toFinanceActor(ctx: McpToolContext): FinanceActor {
  return {
    userId: ctx.principal.user.id,
    workspaceId: ctx.principal.workspace.id,
    workspaceRole: ctx.principal.workspace.role,
    authChannel: ctx.principal.authChannel,
    tokenId: ctx.principal.tokenId,
  };
}

export function registerFinanceTools(server: McpServer, ctx: McpToolContext) {
  server.registerTool('get_finance_overview', {
    description: 'Get workspace group finance overview: your finance role, settings (treasurer & 4-eyes approval threshold), monthly member dues roster, recurring workspace costs, continuous vs per-production balances, and recent entries. Requires an MCP token with finance read/write scope.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => {
    const denied = requireFinanceScope(ctx, 'read');
    if (denied) return errorResult(denied);
    try {
      return jsonResult(await getFinanceOverview(ctx.db, toFinanceActor(ctx)));
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('list_finance_entries', {
    description: 'List group finance ledger entries with optional filters by kind, status, productionId, continuousOnly, or date range.',
    inputSchema: {
      kind: financeEntryKindSchema.optional(),
      status: financeEntryStatusSchema.optional(),
      productionId: z.uuid().optional(),
      continuousOnly: z.boolean().optional().describe('If true, return only workspace-wide continuous entries (not tied to a production)'),
      from: z.iso.date().optional().describe('Inclusive start date YYYY-MM-DD'),
      to: z.iso.date().optional().describe('Inclusive end date YYYY-MM-DD'),
      limit: z.number().int().min(1).max(500).optional(),
    },
    annotations: { readOnlyHint: true },
  }, async input => {
    const denied = requireFinanceScope(ctx, 'read');
    if (denied) return errorResult(denied);
    try {
      const entries = await listFinanceEntries(ctx.db, toFinanceActor(ctx), input);
      return jsonResult({ entries });
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('set_finance_role', {
    description: 'Assign a workspace member a finance role (none | member | treasurer | auditor). Requires workspace administrator role and finance write token scope. Audited.',
    inputSchema: {
      userId: z.string().min(1).max(128).describe('Workspace user ID'),
      financeRole: financeRoleSchema.describe('none | member | treasurer | auditor'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ userId, financeRole }) => {
    const denied = requireFinanceScope(ctx, 'write');
    if (denied) return errorResult(denied);
    try {
      return jsonResult(await setFinanceRole(ctx.db, toFinanceActor(ctx), userId, financeRole, ctx.clock()));
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('update_finance_settings', {
    description: 'Update workspace finance settings: treasurer name/userId and 4-eyes approval threshold in cents. Audited.',
    inputSchema: {
      treasurerName: z.string().trim().max(120).nullable().optional(),
      treasurerUserId: z.string().min(1).max(128).nullable().optional(),
      approvalThresholdCents: z.number().int().min(0).max(100_000_000).optional().describe('Reimbursements above this amount (in EUR cents) require 2nd-person approval'),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireFinanceScope(ctx, 'write');
    if (denied) return errorResult(denied);
    try {
      return jsonResult(await updateFinanceSettings(ctx.db, toFinanceActor(ctx), input, ctx.clock()));
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('upsert_member_dues', {
    description: 'Create or update a group member monthly dues rule (in EUR cents; 0 = exempt). Requires treasurer finance role. Audited.',
    inputSchema: {
      id: z.uuid().optional().describe('Existing dues rule UUID to update; omit to create'),
      name: z.string().trim().min(1).max(200),
      userId: z.string().min(1).max(128).nullable().optional(),
      scheduleMemberId: z.string().min(1).max(150).nullable().optional(),
      monthlyCents: z.number().int().min(0).max(100_000_000).describe('Monthly dues in EUR cents (e.g. 2000 for 20.00 EUR, 0 for exempt)'),
      effectiveFrom: yearMonthSchema.describe('Start month YYYY-MM'),
      effectiveTo: yearMonthSchema.nullable().optional().describe('Optional end month YYYY-MM'),
      notes: z.string().trim().max(4000).optional(),
      active: z.boolean().optional(),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireFinanceScope(ctx, 'write');
    if (denied) return errorResult(denied);
    try {
      return jsonResult(await upsertMemberDues(ctx.db, toFinanceActor(ctx), input, ctx.clock()));
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('upsert_recurring_cost', {
    description: 'Create or update a continuous workspace-wide recurring cost (e.g. storage rent, insurance). Requires treasurer finance role. Audited.',
    inputSchema: {
      id: z.uuid().optional().describe('Existing recurring cost UUID to update; omit to create'),
      title: z.string().trim().min(1).max(200),
      payee: z.string().trim().min(1).max(200).describe('Recipient / landlord / vendor'),
      payerName: z.string().trim().max(200).nullable().optional().describe('Group member who executes the payment (e.g. Treasurer)'),
      amountCents: z.number().int().min(1).max(100_000_000).describe('Amount per interval in EUR cents (e.g. 8000 for 80.00 EUR)'),
      interval: financeRecurringIntervalSchema.default('monthly'),
      effectiveFrom: yearMonthSchema.describe('Start month YYYY-MM'),
      effectiveTo: yearMonthSchema.nullable().optional(),
      category: financeRecurringCategorySchema.default('other'),
      notes: z.string().trim().max(4000).optional(),
      active: z.boolean().optional(),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireFinanceScope(ctx, 'write');
    if (denied) return errorResult(denied);
    try {
      return jsonResult(await upsertRecurringCost(ctx.db, toFinanceActor(ctx), input, ctx.clock()));
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('upload_finance_receipt', {
    description: 'Upload a receipt (Kassenzettel: PDF, PNG, or JPEG, max 10 MiB) as base64. Magic-byte validated, SHA-256 hashed, privately stored, and audited. Returns receiptId to attach to record_finance_entry.',
    inputSchema: {
      filename: z.string().trim().min(1).max(120).describe('Original filename, e.g. bauhaus-2026-12.jpg'),
      contentBase64: z.string().min(4).describe('Base64-encoded PDF, PNG, or JPEG bytes (max 10 MiB decoded)'),
      notes: z.string().trim().max(1000).optional(),
    },
    annotations: { readOnlyHint: false },
  }, async ({ filename, contentBase64, notes }) => {
    const denied = requireFinanceScope(ctx, 'write');
    if (denied) return errorResult(denied);
    try {
      const cleaned = contentBase64.replace(/\s+/g, '');
      const estimatedBytes = Math.floor((cleaned.length * 3) / 4);
      if (estimatedBytes > MAX_FINANCE_RECEIPT_BYTES + 1024) {
        return errorResult('Receipt exceeds maximum size of 10 MiB.');
      }
      const bytes = Buffer.from(cleaned, 'base64');
      const created = await uploadFinanceReceipt(
        ctx.db,
        ctx.storage,
        ctx.financeReceiptKey,
        toFinanceActor(ctx),
        { bytes, filename, notes },
        ctx.clock(),
      );
      return jsonResult(created);
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('record_finance_entry', {
    description: 'Record a finance ledger entry (dues, recurring_cost, reimbursement, production_income, production_expense, settlement). Pragmatic 4-eyes: non-treasurer reimbursements and treasurer reimbursements above the threshold enter pending_approval. Audited.',
    inputSchema: {
      entryDate: z.iso.date().describe('Booking date YYYY-MM-DD'),
      kind: z.enum(['dues', 'recurring_cost', 'reimbursement', 'production_income', 'production_expense', 'settlement']),
      direction: financeDirectionSchema.optional().describe('Optional for settlement (in | out); inferred automatically for other kinds'),
      amountCents: z.number().int().min(1).max(100_000_000).describe('Positive amount in EUR cents'),
      description: z.string().trim().min(1).max(300),
      counterparty: z.string().trim().max(200).nullable().optional(),
      periodMonth: yearMonthSchema.nullable().optional().describe('Optional YYYY-MM period for dues or monthly costs'),
      memberDuesId: z.uuid().nullable().optional(),
      recurringCostId: z.uuid().nullable().optional(),
      productionId: z.uuid().nullable().optional().describe('Set only for per-production costs/income; omit for continuous group finances'),
      receiptId: z.uuid().nullable().optional().describe('Receipt UUID from upload_finance_receipt'),
      notes: z.string().trim().max(4000).optional(),
    },
    annotations: { readOnlyHint: false },
  }, async input => {
    const denied = requireFinanceScope(ctx, 'write');
    if (denied) return errorResult(denied);
    try {
      return jsonResult(await createFinanceEntry(ctx.db, toFinanceActor(ctx), input, ctx.clock()));
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('approve_finance_entry', {
    description: 'Approve or reject a pending_approval finance entry. Enforces 4-eyes (approver cannot be the submitter). Audited.',
    inputSchema: {
      entryId: z.uuid(),
      decision: z.enum(['approve', 'reject']),
      reason: z.string().trim().min(1).max(500).optional().describe('Required when decision is reject'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ entryId, decision, reason }) => {
    const denied = requireFinanceScope(ctx, 'write');
    if (denied) return errorResult(denied);
    try {
      if (decision === 'reject') {
        if (!reason) return errorResult('A reason is required when rejecting an entry.');
        return jsonResult(await rejectFinanceEntry(ctx.db, toFinanceActor(ctx), entryId, reason, ctx.clock()));
      }
      return jsonResult(await approveFinanceEntry(ctx.db, toFinanceActor(ctx), entryId, ctx.clock()));
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('reverse_finance_entry', {
    description: 'Create an immutable reversal (Storno) for a posted finance entry. Original entry is preserved. Requires treasurer role. Audited.',
    inputSchema: {
      entryId: z.uuid(),
      reason: z.string().trim().min(1).max(500),
      entryDate: z.iso.date().optional(),
    },
    annotations: { readOnlyHint: false },
  }, async ({ entryId, reason, entryDate }) => {
    const denied = requireFinanceScope(ctx, 'write');
    if (denied) return errorResult(denied);
    try {
      return jsonResult(await reverseFinanceEntry(ctx.db, toFinanceActor(ctx), entryId, reason, entryDate, ctx.clock()));
    } catch (err) {
      return formatToolError(err);
    }
  });

  server.registerTool('list_finance_audit', {
    description: 'Read the hash-chained finance audit trail and verify chain integrity. Requires treasurer, auditor, or workspace administrator role + finance read/write token scope.',
    inputSchema: {
      limit: z.number().int().min(1).max(500).optional(),
    },
    annotations: { readOnlyHint: true },
  }, async ({ limit }) => {
    const denied = requireFinanceScope(ctx, 'read');
    if (denied) return errorResult(denied);
    try {
      return jsonResult(await listFinanceAudit(ctx.db, toFinanceActor(ctx), limit));
    } catch (err) {
      return formatToolError(err);
    }
  });
}
