import crypto from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { ApiTokenScope } from '../../shared/apiTokens.js';
import type { Role } from '../../shared/contracts.js';
import { can, type Capability } from '../../shared/permissions.js';
import type { Database } from '../db/connection.js';
import { apiToken, membership, user, workspace } from '../db/schema.js';

export const API_TOKEN_PREFIX = 'sh_pat_';

export type McpPrincipal = {
  tokenId: string;
  tokenLabel: string;
  scope: ApiTokenScope;
  user: { id: string; name: string; email: string };
  workspace: { id: string; name: string; role: Role };
};

export function hashApiToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function formatTokenPrefix(raw: string): string {
  return raw.slice(0, API_TOKEN_PREFIX.length + 7);
}

export function generateApiToken(): { raw: string; prefix: string; hash: string } {
  const raw = `${API_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
  return {
    raw,
    prefix: formatTokenPrefix(raw),
    hash: hashApiToken(raw),
  };
}

export function parseBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1]!;
  if (token.length < 20 || token.length > 200) return null;
  return token;
}

export function canMcpWrite(
  principal: { scope: ApiTokenScope; workspace: { role: Role } },
  capability: Capability = 'management',
): boolean {
  return principal.scope === 'write' && can(principal.workspace.role, capability);
}

const LAST_USED_THROTTLE_MS = 60_000;

export async function authenticateBearerToken(
  db: Database,
  authHeader: string | undefined,
  now: Date = new Date(),
): Promise<McpPrincipal | null> {
  const raw = parseBearerToken(authHeader);
  if (!raw) return null;

  const tokenHash = hashApiToken(raw);
  const [row] = await db.select({
    tokenId: apiToken.id,
    tokenLabel: apiToken.label,
    scope: apiToken.scope,
    expiresAt: apiToken.expiresAt,
    lastUsedAt: apiToken.lastUsedAt,
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    role: membership.role,
  })
    .from(apiToken)
    .innerJoin(user, eq(apiToken.userId, user.id))
    .innerJoin(workspace, eq(apiToken.workspaceId, workspace.id))
    .innerJoin(membership, and(
      eq(membership.workspaceId, apiToken.workspaceId),
      eq(membership.userId, apiToken.userId),
    ))
    .where(and(
      eq(apiToken.tokenHash, tokenHash),
      isNull(apiToken.revokedAt),
    ));

  if (!row) return null;
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) return null;

  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_THROTTLE_MS) {
    await db.update(apiToken)
      .set({ lastUsedAt: now })
      .where(eq(apiToken.id, row.tokenId));
  }

  return {
    tokenId: row.tokenId,
    tokenLabel: row.tokenLabel,
    scope: row.scope,
    user: { id: row.userId, name: row.userName, email: row.userEmail },
    workspace: { id: row.workspaceId, name: row.workspaceName, role: row.role },
  };
}
