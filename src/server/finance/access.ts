// Inputs are trusted server records reloaded for each operation, never request JSON or planner roles.
export interface FinanceSession {
  actorId: string;
  workspaceId: string;
  active: boolean;
  method: string;
  authenticatorCount: number;
  roles: readonly ('member' | 'treasurer' | 'auditor')[];
  issuedAt: number;
  lastActive: number;
  verifiedAt: number;
}

type FinanceRequest = { workspaceId: string } & (
  | { action: 'overview' }
  | { action: 'receipt' | 'balance'; ownerId: string }
  | { action: 'approve'; submitterId: string; beneficiaryId: string }
  | { action: 'export' | 'settle' }
);

const minute = 60_000;
export const financeIdleMs = 15 * minute;
export const financeLifetimeMs = 480 * minute;

export function allowFinance(session: FinanceSession, request: FinanceRequest, now: number): boolean {
  if (session.active !== true || session.method !== 'passkey-uv' || !session.actorId ||
    !session.workspaceId || session.workspaceId !== request.workspaceId ||
    !session.roles.includes('member')) return false;
  const { issuedAt, lastActive, verifiedAt } = session;
  if (![issuedAt, lastActive, verifiedAt, now].every(Number.isSafeInteger) ||
    issuedAt > verifiedAt || verifiedAt > lastActive || lastActive > now ||
    now - issuedAt >= financeLifetimeMs || now - lastActive >= financeIdleMs) return false;
  const treasurer = session.roles.includes('treasurer');
  const staff = treasurer || session.roles.includes('auditor');
  if (!Number.isSafeInteger(session.authenticatorCount) || session.authenticatorCount < (staff ? 2 : 1)) return false;
  const recent = now - verifiedAt < 5 * minute;
  switch (request.action) {
    case 'overview': return true;
    case 'receipt':
    case 'balance': return Boolean(request.ownerId) && (staff || session.actorId === request.ownerId);
    case 'approve':
      return treasurer && recent && Boolean(request.submitterId && request.beneficiaryId)
        && session.actorId !== request.submitterId && session.actorId !== request.beneficiaryId;
    case 'settle': return treasurer && recent;
    case 'export': return staff && recent;
    default: return false;
  }
}
