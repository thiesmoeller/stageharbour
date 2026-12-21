import crypto from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { ApiTokenFinanceScope, ApiTokenScope } from '../../shared/apiTokens.js';
import type { Role } from '../../shared/contracts.js';
import { can, type Capability } from '../../shared/permissions.js';
import type { Database } from '../db/connection.js';
import { apiToken, membership, oauthClient, oauthToken, user, workspace } from '../db/schema.js';

export const API_TOKEN_PREFIX = 'sh_pat_';
export const OAUTH_ACCESS_TOKEN_PREFIX = 'sh_oat_';
export const OAUTH_REFRESH_TOKEN_PREFIX = 'sh_ort_';

export type McpPrincipal = {
  tokenId: string;
  tokenLabel: string;
  authChannel: 'mcp_pat' | 'mcp_oauth';
  scope: ApiTokenScope;
  financeScope: ApiTokenFinanceScope;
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
  if (raw.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)) {
    const [oauthRow] = await db.select({
      tokenId: oauthToken.id,
      clientName: oauthClient.clientName,
      scope: oauthToken.scope,
      financeScope: oauthToken.financeScope,
      accessExpiresAt: oauthToken.accessExpiresAt,
      lastUsedAt: oauthToken.lastUsedAt,
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      role: membership.role,
    })
      .from(oauthToken)
      .innerJoin(oauthClient, eq(oauthToken.clientId, oauthClient.clientId))
      .innerJoin(user, eq(oauthToken.userId, user.id))
      .innerJoin(workspace, eq(oauthToken.workspaceId, workspace.id))
      .innerJoin(membership, and(
        eq(membership.workspaceId, oauthToken.workspaceId),
        eq(membership.userId, oauthToken.userId),
      ))
      .where(and(
        eq(oauthToken.accessTokenHash, tokenHash),
        isNull(oauthToken.revokedAt),
      ));

    if (!oauthRow) return null;
    if (oauthRow.accessExpiresAt.getTime() <= now.getTime()) return null;

    if (!oauthRow.lastUsedAt || now.getTime() - oauthRow.lastUsedAt.getTime() >= LAST_USED_THROTTLE_MS) {
      await db.update(oauthToken)
        .set({ lastUsedAt: now })
        .where(eq(oauthToken.id, oauthRow.tokenId));
    }

    return {
      tokenId: oauthRow.tokenId,
      tokenLabel: `OAuth: ${oauthRow.clientName}`,
      authChannel: 'mcp_oauth',
      scope: oauthRow.scope,
      financeScope: oauthRow.financeScope,
      user: { id: oauthRow.userId, name: oauthRow.userName, email: oauthRow.userEmail },
      workspace: { id: oauthRow.workspaceId, name: oauthRow.workspaceName, role: oauthRow.role },
    };
  }

  const [row] = await db.select({
    tokenId: apiToken.id,
    tokenLabel: apiToken.label,
    scope: apiToken.scope,
    financeScope: apiToken.financeScope,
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
    authChannel: 'mcp_pat',
    scope: row.scope,
    financeScope: row.financeScope,
    user: { id: row.userId, name: row.userName, email: row.userEmail },
    workspace: { id: row.workspaceId, name: row.workspaceName, role: row.role },
  };
}
