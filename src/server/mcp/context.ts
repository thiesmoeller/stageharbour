import type { Capability } from '../../shared/permissions.js';
import { audit } from '../audit.js';
import type { Database } from '../db/connection.js';
import type { FileStorage } from '../exports/storage.js';
import type { Leases } from '../productions/leases.js';
import type { ExternalCalendarSyncService } from '../schedule/externalCalendarService.js';
import { canMcpWrite, type McpPrincipal } from './tokens.js';

export type McpToolContext = {
  db: Database;
  principal: McpPrincipal;
  leases: Leases;
  storage: FileStorage;
  financeReceiptKey?: string;
  clock: () => Date;
  externalCalendarSync?: ExternalCalendarSyncService;
  onManagementChanged: (workspaceId: string) => void;
};

export function jsonResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

export function errorResult(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
  };
}

export function requireWrite(ctx: McpToolContext, capability: Capability = 'management'): string | null {
  if (ctx.principal.scope !== 'write') {
    return 'This Personal Access Token is read-only. Create a write-scoped token in My Account to make changes.';
  }
  if (!canMcpWrite(ctx.principal, capability)) {
    return `Your workspace role (${ctx.principal.workspace.role}) does not have '${capability}' permission.`;
  }
  return null;
}

export async function recordMcpAudit(ctx: McpToolContext, toolName: string, resourceId: string) {
  await audit(ctx.db, ctx.principal.workspace.id, ctx.principal.user.id, `MCP ${toolName}`, resourceId);
}

export function formatToolError(err: unknown): ReturnType<typeof errorResult> {
  if (err instanceof Error) {
    return errorResult(err.message);
  }
  return errorResult('Operation failed.');
}
