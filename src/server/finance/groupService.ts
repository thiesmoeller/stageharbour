import crypto from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Role } from '../../shared/contracts.js';
import {
  DEFAULT_APPROVAL_THRESHOLD_CENTS,
  MAX_FINANCE_RECEIPT_BYTES,
  defaultDirectionForKind,
  requiresApproval,
  summarizeFinance,
  type CreateFinanceEntryBody,
  type FinanceAuditChainStatus,
  type FinanceAuditEntry,
  type FinanceAuditList,
  type FinanceAuthChannel,
  type FinanceEntry,
  type FinanceEntryKind,
  type FinanceEntryStatus,
  type FinanceMemberDues,
  type FinanceOverview,
  type FinanceReceiptMediaType,
  type FinanceReceiptSummary,
  type FinanceRecurringCost,
  type FinanceRole,
  type FinanceRoleAssignment,
  type FinanceSettings,
  type UpdateFinanceSettingsBody,
  type UpsertMemberDuesBody,
  type UpsertRecurringCostBody,
} from '../../shared/groupFinance.js';
import type { Database } from '../db/connection.js';
import {
  financeAuditEvent,
  financeEntry,
  financeMemberDues,
  financeReceipt,
  financeRecurringCost,
  financeRoleAssignment,
  financeSettings,
  membership,
  production,
  user,
} from '../db/schema.js';
import type { FileStorage } from '../exports/storage.js';

export class GroupFinanceError extends Error {
  constructor(
    public readonly statusCode: 400 | 403 | 404 | 409 | 500,
    message: string,
  ) {
    super(message);
    this.name = 'GroupFinanceError';
  }
}

export type FinanceActor = {
  userId: string;
  workspaceId: string;
  workspaceRole: Role;
  authChannel: FinanceAuthChannel;
  tokenId?: string | null;
};

type DbLike = Pick<Database, 'select' | 'insert' | 'update' | 'execute'>;

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIG = Buffer.from([0xff, 0xd8, 0xff]);
const PDF_SIG = Buffer.from('%PDF-');

export function sniffReceiptMediaType(bytes: Buffer): FinanceReceiptMediaType | null {
  if (bytes.length >= PDF_SIG.length && bytes.subarray(0, PDF_SIG.length).equals(PDF_SIG)) return 'application/pdf';
  if (bytes.length >= PNG_SIG.length && bytes.subarray(0, PNG_SIG.length).equals(PNG_SIG)) return 'image/png';
  if (bytes.length >= JPEG_SIG.length && bytes.subarray(0, JPEG_SIG.length).equals(JPEG_SIG)) return 'image/jpeg';
  return null;
}

function sanitizeFilename(raw: string | undefined, mediaType: FinanceReceiptMediaType): string {
  const ext = mediaType === 'application/pdf' ? '.pdf' : mediaType === 'image/png' ? '.png' : '.jpg';
  const base = (raw ?? '')
    .replace(/[/\\]/g, '_')
    .replace(/[^\w.\- äöüÄÖÜß]/g, '_')
    .trim()
    .slice(0, 120);
  if (!base) return `receipt${ext}`;
  return /\.[a-z0-9]{2,5}$/i.test(base) ? base : `${base}${ext}`;
}

function receiptAad(workspaceId: string, receiptId: string, mediaType: FinanceReceiptMediaType, sha256: string): Buffer {
  return Buffer.from(JSON.stringify(['group-finance-receipt', 1, workspaceId, receiptId, mediaType, sha256]), 'utf8');
}

function encryptReceiptBytes(plain: Buffer, keyHex: string, aad: Buffer): Buffer {
  const key = Buffer.from(keyHex, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]);
}

function decryptReceiptBytes(stored: Buffer, keyHex: string, aad: Buffer): Buffer {
  if (stored.length < 29) throw new GroupFinanceError(500, 'Stored receipt envelope is corrupted.');
  const key = Buffer.from(keyHex, 'hex');
  const iv = stored.subarray(0, 12);
  const tag = stored.subarray(12, 28);
  const ciphertext = stored.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function computeFinanceAuditHash(input: {
  prevHash: string;
  workspaceId: string;
  actorUserId: string;
  authChannel: FinanceAuthChannel;
  tokenId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  details: Record<string, unknown>;
  createdAtIso: string;
}): string {
  const payload = canonicalJson({
    prevHash: input.prevHash,
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    authChannel: input.authChannel,
    tokenId: input.tokenId,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    summary: input.summary,
    details: input.details,
    createdAtIso: input.createdAtIso,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function workspaceLockKey(workspaceId: string): [number, number] {
  const digest = crypto.createHash('sha256').update(`finance-audit:${workspaceId}`).digest();
  return [digest.readInt32BE(0), digest.readInt32BE(4)];
}

export async function appendFinanceAudit(
  db: DbLike,
  actor: FinanceActor,
  event: {
    action: string;
    entityType: string;
    entityId: string;
    summary: string;
    details?: Record<string, unknown>;
  },
  now: Date,
): Promise<void> {
  const [k1, k2] = workspaceLockKey(actor.workspaceId);
  await db.execute(sql`SELECT pg_advisory_xact_lock(${k1}, ${k2})`);

  const [last] = await db.select({ entryHash: financeAuditEvent.entryHash })
    .from(financeAuditEvent)
    .where(eq(financeAuditEvent.workspaceId, actor.workspaceId))
    .orderBy(desc(financeAuditEvent.seq))
    .limit(1);

  const prevHash = last?.entryHash ?? 'GENESIS';
  const details = event.details ?? {};
  const createdAtIso = now.toISOString();
  const entryHash = computeFinanceAuditHash({
    prevHash,
    workspaceId: actor.workspaceId,
    actorUserId: actor.userId,
    authChannel: actor.authChannel,
    tokenId: actor.tokenId ?? null,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    summary: event.summary,
    details,
    createdAtIso,
  });

  await db.insert(financeAuditEvent).values({
    id: crypto.randomUUID(),
    workspaceId: actor.workspaceId,
    actorUserId: actor.userId,
    authChannel: actor.authChannel,
    tokenId: actor.tokenId ?? null,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    summary: event.summary,
    details,
    prevHash,
    entryHash,
    createdAt: now,
  });
}

export async function getUserFinanceRole(db: Database, workspaceId: string, userId: string): Promise<FinanceRole> {
  const [row] = await db.select({ financeRole: financeRoleAssignment.financeRole })
    .from(financeRoleAssignment)
    .where(and(
      eq(financeRoleAssignment.workspaceId, workspaceId),
      eq(financeRoleAssignment.userId, userId),
    ));
  return row?.financeRole ?? 'none';
}

function isFinanceStaff(role: FinanceRole): boolean {
  return role === 'treasurer' || role === 'auditor';
}

async function loadSettings(db: DbLike, workspaceId: string): Promise<FinanceSettings> {
  const [row] = await db.select().from(financeSettings).where(eq(financeSettings.workspaceId, workspaceId));
  if (!row) {
    return {
      currency: 'EUR',
      treasurerName: null,
      treasurerUserId: null,
      approvalThresholdCents: DEFAULT_APPROVAL_THRESHOLD_CENTS,
      updatedAt: null,
    };
  }
  return {
    currency: 'EUR',
    treasurerName: row.treasurerName,
    treasurerUserId: row.treasurerUserId,
    approvalThresholdCents: row.approvalThresholdCents,
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function hydrateEntries(
  db: Database,
  workspaceId: string,
  rows: (typeof financeEntry.$inferSelect)[],
): Promise<FinanceEntry[]> {
  if (rows.length === 0) return [];

  const userIds = new Set<string>();
  const productionIds = new Set<string>();
  const receiptIds = new Set<string>();
  const entryIds = rows.map(r => r.id);

  for (const r of rows) {
    userIds.add(r.submittedByUserId);
    if (r.approvedByUserId) userIds.add(r.approvedByUserId);
    if (r.productionId) productionIds.add(r.productionId);
    if (r.receiptId) receiptIds.add(r.receiptId);
  }

  const [users, prods, receipts, reversals] = await Promise.all([
    userIds.size > 0
      ? db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, [...userIds]))
      : Promise.resolve([]),
    productionIds.size > 0
      ? db.select({ id: production.id, name: production.name }).from(production)
        .where(and(eq(production.workspaceId, workspaceId), inArray(production.id, [...productionIds])))
      : Promise.resolve([]),
    receiptIds.size > 0
      ? db.select({ id: financeReceipt.id, filename: financeReceipt.filename }).from(financeReceipt)
        .where(and(eq(financeReceipt.workspaceId, workspaceId), inArray(financeReceipt.id, [...receiptIds])))
      : Promise.resolve([]),
    db.select({ id: financeEntry.id, reversesEntryId: financeEntry.reversesEntryId }).from(financeEntry)
      .where(and(eq(financeEntry.workspaceId, workspaceId), inArray(financeEntry.reversesEntryId, entryIds))),
  ]);

  const userName = new Map(users.map(u => [u.id, u.name]));
  const prodName = new Map(prods.map(p => [p.id, p.name]));
  const receiptName = new Map(receipts.map(r => [r.id, r.filename]));
  const reversedBy = new Map<string, string>();
  for (const rev of reversals) {
    if (rev.reversesEntryId) reversedBy.set(rev.reversesEntryId, rev.id);
  }

  return rows.map(r => ({
    id: r.id,
    entryDate: r.entryDate,
    kind: r.kind,
    direction: r.direction,
    amountCents: r.amountCents,
    currency: 'EUR',
    description: r.description,
    counterparty: r.counterparty,
    periodMonth: r.periodMonth,
    memberDuesId: r.memberDuesId,
    recurringCostId: r.recurringCostId,
    productionId: r.productionId,
    productionName: r.productionId ? (prodName.get(r.productionId) ?? null) : null,
    receiptId: r.receiptId,
    receiptFilename: r.receiptId ? (receiptName.get(r.receiptId) ?? null) : null,
    reversesEntryId: r.reversesEntryId,
    reversedByEntryId: reversedBy.get(r.id) ?? null,
    status: r.status,
    submittedByUserId: r.submittedByUserId,
    submittedByName: userName.get(r.submittedByUserId) ?? null,
    approvedByUserId: r.approvedByUserId,
    approvedByName: r.approvedByUserId ? (userName.get(r.approvedByUserId) ?? null) : null,
    approvedAt: r.approvedAt?.toISOString() ?? null,
    rejectionReason: r.rejectionReason,
    notes: r.notes,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function getFinanceOverview(db: Database, actor: FinanceActor): Promise<FinanceOverview> {
  const myFinanceRole = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  const canManageRoles = actor.workspaceRole === 'administrator';
  if (myFinanceRole === 'none' && !canManageRoles) {
    throw new GroupFinanceError(403, 'Sie haben keine Berechtigung für die Gruppenfinanzen.');
  }

  const [settings, duesRows, recurringRows, prodRows, memberRows, roleRows, entryRows] = await Promise.all([
    loadSettings(db, actor.workspaceId),
    db.select().from(financeMemberDues)
      .where(eq(financeMemberDues.workspaceId, actor.workspaceId))
      .orderBy(asc(financeMemberDues.name)),
    db.select().from(financeRecurringCost)
      .where(eq(financeRecurringCost.workspaceId, actor.workspaceId))
      .orderBy(asc(financeRecurringCost.title)),
    db.select({ id: production.id, name: production.name }).from(production)
      .where(eq(production.workspaceId, actor.workspaceId))
      .orderBy(asc(production.name)),
    (canManageRoles || isFinanceStaff(myFinanceRole))
      ? db.select({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        workspaceRole: membership.role,
      }).from(membership)
        .innerJoin(user, eq(membership.userId, user.id))
        .where(eq(membership.workspaceId, actor.workspaceId))
        .orderBy(asc(user.name))
      : Promise.resolve([]),
    (canManageRoles || isFinanceStaff(myFinanceRole))
      ? db.select().from(financeRoleAssignment).where(eq(financeRoleAssignment.workspaceId, actor.workspaceId))
      : Promise.resolve([]),
    myFinanceRole === 'none'
      ? Promise.resolve([])
      : db.select().from(financeEntry)
        .where(eq(financeEntry.workspaceId, actor.workspaceId))
        .orderBy(desc(financeEntry.entryDate), desc(financeEntry.createdAt)),
  ]);

  const roleMap = new Map(roleRows.map(r => [r.userId, r]));
  const roles: FinanceRoleAssignment[] = memberRows.map(m => {
    const assigned = roleMap.get(m.userId);
    return {
      userId: m.userId,
      userName: m.userName,
      userEmail: m.userEmail,
      workspaceRole: m.workspaceRole,
      financeRole: assigned?.financeRole ?? 'none',
      updatedAt: assigned?.updatedAt.toISOString() ?? null,
    };
  });

  const duesRoster: FinanceMemberDues[] = duesRows.map(d => ({
    id: d.id,
    name: d.name,
    userId: d.userId,
    scheduleMemberId: d.scheduleMemberId,
    monthlyCents: d.monthlyCents,
    effectiveFrom: d.effectiveFrom,
    effectiveTo: d.effectiveTo,
    notes: d.notes,
    active: d.active,
    updatedAt: d.updatedAt.toISOString(),
  }));

  const recurringCosts: FinanceRecurringCost[] = recurringRows.map(c => ({
    id: c.id,
    title: c.title,
    payee: c.payee,
    payerName: c.payerName,
    amountCents: c.amountCents,
    interval: c.interval,
    effectiveFrom: c.effectiveFrom,
    effectiveTo: c.effectiveTo,
    category: c.category,
    notes: c.notes,
    active: c.active,
    updatedAt: c.updatedAt.toISOString(),
  }));

  const summary = summarizeFinance(entryRows, duesRoster, recurringCosts);

  // Members see only their own submitted entries in the detailed list; staff see all.
  const visibleEntries = isFinanceStaff(myFinanceRole)
    ? entryRows.slice(0, 100)
    : myFinanceRole === 'member'
      ? entryRows.filter(e => e.submittedByUserId === actor.userId).slice(0, 100)
      : [];

  const recentEntries = await hydrateEntries(db, actor.workspaceId, visibleEntries);

  return {
    myFinanceRole,
    canManageRoles,
    settings,
    summary,
    duesRoster: myFinanceRole === 'none' ? [] : duesRoster,
    recurringCosts: myFinanceRole === 'none' ? [] : recurringCosts,
    roles,
    productions: prodRows,
    recentEntries,
  };
}

export async function listFinanceEntries(
  db: Database,
  actor: FinanceActor,
  filters: {
    kind?: FinanceEntryKind;
    status?: FinanceEntryStatus;
    productionId?: string;
    continuousOnly?: boolean;
    from?: string;
    to?: string;
    limit?: number;
  } = {},
): Promise<FinanceEntry[]> {
  const role = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  if (role === 'none') {
    throw new GroupFinanceError(403, 'Sie haben keine Berechtigung für die Gruppenfinanzen.');
  }

  const conditions = [eq(financeEntry.workspaceId, actor.workspaceId)];
  if (!isFinanceStaff(role)) {
    conditions.push(eq(financeEntry.submittedByUserId, actor.userId));
  }
  if (filters.kind) conditions.push(eq(financeEntry.kind, filters.kind));
  if (filters.status) conditions.push(eq(financeEntry.status, filters.status));
  if (filters.productionId) conditions.push(eq(financeEntry.productionId, filters.productionId));
  if (filters.continuousOnly) conditions.push(isNull(financeEntry.productionId));
  if (filters.from) conditions.push(gte(financeEntry.entryDate, filters.from));
  if (filters.to) conditions.push(lte(financeEntry.entryDate, filters.to));

  const limit = Math.min(Math.max(filters.limit ?? 200, 1), 500);
  const rows = await db.select().from(financeEntry)
    .where(and(...conditions))
    .orderBy(desc(financeEntry.entryDate), desc(financeEntry.createdAt))
    .limit(limit);

  return hydrateEntries(db, actor.workspaceId, rows);
}

export async function setFinanceRole(
  db: Database,
  actor: FinanceActor,
  targetUserId: string,
  financeRole: FinanceRole,
  now: Date,
): Promise<FinanceRoleAssignment> {
  if (actor.workspaceRole !== 'administrator') {
    throw new GroupFinanceError(403, 'Nur Arbeitsbereichs-Administratoren können Finanzrollen zuweisen.');
  }

  const [member] = await db.select({
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    workspaceRole: membership.role,
  }).from(membership)
    .innerJoin(user, eq(membership.userId, user.id))
    .where(and(eq(membership.workspaceId, actor.workspaceId), eq(membership.userId, targetUserId)));

  if (!member) {
    throw new GroupFinanceError(404, 'Mitglied im Arbeitsbereich nicht gefunden.');
  }

  await db.transaction(async tx => {
    const [existing] = await tx.select().from(financeRoleAssignment)
      .where(and(
        eq(financeRoleAssignment.workspaceId, actor.workspaceId),
        eq(financeRoleAssignment.userId, targetUserId),
      ));
    const previousRole = existing?.financeRole ?? 'none';

    await tx.insert(financeRoleAssignment).values({
      workspaceId: actor.workspaceId,
      userId: targetUserId,
      financeRole,
      updatedByUserId: actor.userId,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: [financeRoleAssignment.workspaceId, financeRoleAssignment.userId],
      set: { financeRole, updatedByUserId: actor.userId, updatedAt: now },
    });

    await appendFinanceAudit(tx, actor, {
      action: 'role.updated',
      entityType: 'role',
      entityId: targetUserId,
      summary: `Finanzrolle für ${member.userName}: ${previousRole} → ${financeRole}`,
      details: { targetUserId, targetName: member.userName, previousRole, financeRole },
    }, now);
  });

  return {
    userId: member.userId,
    userName: member.userName,
    userEmail: member.userEmail,
    workspaceRole: member.workspaceRole,
    financeRole,
    updatedAt: now.toISOString(),
  };
}

export async function updateFinanceSettings(
  db: Database,
  actor: FinanceActor,
  input: UpdateFinanceSettingsBody,
  now: Date,
): Promise<FinanceSettings> {
  const role = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  if (role !== 'treasurer' && actor.workspaceRole !== 'administrator') {
    throw new GroupFinanceError(403, 'Nur Kassenwart oder Administrator können Finanzeinstellungen ändern.');
  }

  return db.transaction(async tx => {
    const previous = await loadSettings(tx, actor.workspaceId);
    const nextTreasurerName = input.treasurerName !== undefined ? input.treasurerName : previous.treasurerName;
    const nextTreasurerUserId = input.treasurerUserId !== undefined ? input.treasurerUserId : previous.treasurerUserId;
    const nextThreshold = input.approvalThresholdCents !== undefined
      ? input.approvalThresholdCents
      : previous.approvalThresholdCents;

    await tx.insert(financeSettings).values({
      workspaceId: actor.workspaceId,
      currency: 'EUR',
      treasurerName: nextTreasurerName,
      treasurerUserId: nextTreasurerUserId,
      approvalThresholdCents: nextThreshold,
      updatedByUserId: actor.userId,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: [financeSettings.workspaceId],
      set: {
        treasurerName: nextTreasurerName,
        treasurerUserId: nextTreasurerUserId,
        approvalThresholdCents: nextThreshold,
        updatedByUserId: actor.userId,
        updatedAt: now,
      },
    });

    await appendFinanceAudit(tx, actor, {
      action: 'settings.updated',
      entityType: 'settings',
      entityId: actor.workspaceId,
      summary: `Finanzeinstellungen aktualisiert (Freigabegrenze ${(nextThreshold / 100).toFixed(2)} €)`,
      details: {
        previous: {
          treasurerName: previous.treasurerName,
          treasurerUserId: previous.treasurerUserId,
          approvalThresholdCents: previous.approvalThresholdCents,
        },
        next: {
          treasurerName: nextTreasurerName,
          treasurerUserId: nextTreasurerUserId,
          approvalThresholdCents: nextThreshold,
        },
      },
    }, now);

    return {
      currency: 'EUR',
      treasurerName: nextTreasurerName,
      treasurerUserId: nextTreasurerUserId,
      approvalThresholdCents: nextThreshold,
      updatedAt: now.toISOString(),
    };
  });
}

export async function upsertMemberDues(
  db: Database,
  actor: FinanceActor,
  input: UpsertMemberDuesBody,
  now: Date,
): Promise<FinanceMemberDues> {
  const role = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  if (role !== 'treasurer') {
    throw new GroupFinanceError(403, 'Nur der Kassenwart kann Monatsbeiträge verwalten.');
  }

  return db.transaction(async tx => {
    const id = input.id ?? crypto.randomUUID();
    const [existing] = input.id
      ? await tx.select().from(financeMemberDues)
        .where(and(eq(financeMemberDues.workspaceId, actor.workspaceId), eq(financeMemberDues.id, input.id)))
      : [];

    if (input.id && !existing) {
      throw new GroupFinanceError(404, 'Beitragseintrag nicht gefunden.');
    }

    const rowValues = {
      name: input.name,
      userId: input.userId !== undefined ? input.userId : (existing?.userId ?? null),
      scheduleMemberId: input.scheduleMemberId !== undefined ? input.scheduleMemberId : (existing?.scheduleMemberId ?? null),
      monthlyCents: input.monthlyCents,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo !== undefined ? input.effectiveTo : (existing?.effectiveTo ?? null),
      notes: input.notes ?? existing?.notes ?? '',
      active: input.active ?? existing?.active ?? true,
      updatedAt: now,
    };

    if (existing) {
      await tx.update(financeMemberDues).set(rowValues)
        .where(and(eq(financeMemberDues.workspaceId, actor.workspaceId), eq(financeMemberDues.id, id)));
    } else {
      await tx.insert(financeMemberDues).values({
        id,
        workspaceId: actor.workspaceId,
        ...rowValues,
        createdAt: now,
      });
    }

    await appendFinanceAudit(tx, actor, {
      action: existing ? 'dues.updated' : 'dues.created',
      entityType: 'member_dues',
      entityId: id,
      summary: `Monatsbeitrag ${rowValues.name}: ${(rowValues.monthlyCents / 100).toFixed(2)} €/Monat ab ${rowValues.effectiveFrom}`,
      details: {
        previous: existing ? { name: existing.name, monthlyCents: existing.monthlyCents, active: existing.active } : null,
        next: { name: rowValues.name, monthlyCents: rowValues.monthlyCents, effectiveFrom: rowValues.effectiveFrom, effectiveTo: rowValues.effectiveTo, active: rowValues.active },
      },
    }, now);

    return {
      id,
      ...rowValues,
      updatedAt: now.toISOString(),
    };
  });
}

export async function upsertRecurringCost(
  db: Database,
  actor: FinanceActor,
  input: UpsertRecurringCostBody,
  now: Date,
): Promise<FinanceRecurringCost> {
  const role = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  if (role !== 'treasurer') {
    throw new GroupFinanceError(403, 'Nur der Kassenwart kann laufende Kosten verwalten.');
  }

  return db.transaction(async tx => {
    const id = input.id ?? crypto.randomUUID();
    const [existing] = input.id
      ? await tx.select().from(financeRecurringCost)
        .where(and(eq(financeRecurringCost.workspaceId, actor.workspaceId), eq(financeRecurringCost.id, input.id)))
      : [];

    if (input.id && !existing) {
      throw new GroupFinanceError(404, 'Laufende Kostenposition nicht gefunden.');
    }

    const rowValues = {
      title: input.title,
      payee: input.payee,
      payerName: input.payerName !== undefined ? input.payerName : (existing?.payerName ?? null),
      amountCents: input.amountCents,
      interval: input.interval,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo !== undefined ? input.effectiveTo : (existing?.effectiveTo ?? null),
      category: input.category,
      notes: input.notes ?? existing?.notes ?? '',
      active: input.active ?? existing?.active ?? true,
      updatedAt: now,
    };

    if (existing) {
      await tx.update(financeRecurringCost).set(rowValues)
        .where(and(eq(financeRecurringCost.workspaceId, actor.workspaceId), eq(financeRecurringCost.id, id)));
    } else {
      await tx.insert(financeRecurringCost).values({
        id,
        workspaceId: actor.workspaceId,
        ...rowValues,
        createdAt: now,
      });
    }

    await appendFinanceAudit(tx, actor, {
      action: existing ? 'recurring.updated' : 'recurring.created',
      entityType: 'recurring_cost',
      entityId: id,
      summary: `Laufende Kosten ${rowValues.title} (${rowValues.payee}): ${(rowValues.amountCents / 100).toFixed(2)} € (${rowValues.interval})`,
      details: {
        previous: existing ? { title: existing.title, payee: existing.payee, amountCents: existing.amountCents, active: existing.active } : null,
        next: { title: rowValues.title, payee: rowValues.payee, payerName: rowValues.payerName, amountCents: rowValues.amountCents, interval: rowValues.interval, active: rowValues.active },
      },
    }, now);

    return {
      id,
      ...rowValues,
      updatedAt: now.toISOString(),
    };
  });
}

export async function uploadFinanceReceipt(
  db: Database,
  storage: FileStorage,
  receiptKeyHex: string | undefined,
  actor: FinanceActor,
  input: { bytes: Buffer; filename?: string; notes?: string },
  now: Date,
): Promise<FinanceReceiptSummary> {
  const role = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  if (role !== 'member' && role !== 'treasurer') {
    throw new GroupFinanceError(403, 'Nur Mitglieder oder Kassenwart können Belege hochladen.');
  }

  if (input.bytes.length === 0 || input.bytes.length > MAX_FINANCE_RECEIPT_BYTES) {
    throw new GroupFinanceError(400, 'Beleg muss zwischen 1 Byte und 10 MiB groß sein.');
  }

  const mediaType = sniffReceiptMediaType(input.bytes);
  if (!mediaType) {
    throw new GroupFinanceError(400, 'Ungültiges Dateiformat. Erlaubt sind nur PDF, PNG oder JPEG.');
  }

  const receiptId = crypto.randomUUID();
  const sha256 = crypto.createHash('sha256').update(input.bytes).digest('hex');
  const filename = sanitizeFilename(input.filename, mediaType);
  const storageKey = `${actor.workspaceId}/finance/receipts/${receiptId}`;
  const encrypted = Boolean(receiptKeyHex);
  const bytesToStore = receiptKeyHex
    ? encryptReceiptBytes(input.bytes, receiptKeyHex, receiptAad(actor.workspaceId, receiptId, mediaType, sha256))
    : input.bytes;

  await storage.put(storageKey, bytesToStore);

  try {
    await db.transaction(async tx => {
      await tx.insert(financeReceipt).values({
        id: receiptId,
        workspaceId: actor.workspaceId,
        uploadedByUserId: actor.userId,
        filename,
        mediaType,
        sizeBytes: input.bytes.length,
        sha256,
        storageKey,
        encrypted,
        notes: (input.notes ?? '').trim().slice(0, 1000),
        createdAt: now,
      });

      await appendFinanceAudit(tx, actor, {
        action: 'receipt.uploaded',
        entityType: 'receipt',
        entityId: receiptId,
        summary: `Beleg hochgeladen: ${filename} (${input.bytes.length} Bytes)`,
        details: { filename, mediaType, sizeBytes: input.bytes.length, sha256, encrypted },
      }, now);
    });
  } catch (err) {
    await storage.remove?.(storageKey);
    throw err;
  }

  const [uploader] = await db.select({ name: user.name }).from(user).where(eq(user.id, actor.userId));
  return {
    id: receiptId,
    filename,
    mediaType,
    sizeBytes: input.bytes.length,
    sha256,
    encrypted,
    uploadedByUserId: actor.userId,
    uploadedByName: uploader?.name ?? null,
    notes: (input.notes ?? '').trim().slice(0, 1000),
    createdAt: now.toISOString(),
  };
}

export async function downloadFinanceReceipt(
  db: Database,
  storage: FileStorage,
  receiptKeyHex: string | undefined,
  actor: FinanceActor,
  receiptId: string,
  now: Date,
): Promise<{ filename: string; mediaType: FinanceReceiptMediaType; bytes: Buffer; sha256: string }> {
  const role = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  if (role === 'none') {
    throw new GroupFinanceError(403, 'Sie haben keine Berechtigung für Belege.');
  }

  const [row] = await db.select().from(financeReceipt)
    .where(and(eq(financeReceipt.workspaceId, actor.workspaceId), eq(financeReceipt.id, receiptId)));

  if (!row) {
    throw new GroupFinanceError(404, 'Beleg nicht gefunden.');
  }
  if (!isFinanceStaff(role) && row.uploadedByUserId !== actor.userId) {
    throw new GroupFinanceError(403, 'Sie dürfen nur eigene Belege abrufen.');
  }

  const stored = await storage.get(row.storageKey);
  let plain: Buffer;
  if (row.encrypted) {
    if (!receiptKeyHex) {
      throw new GroupFinanceError(500, 'FINANCE_RECEIPT_KEY fehlt zum Entschlüsseln des Belegs.');
    }
    plain = decryptReceiptBytes(stored, receiptKeyHex, receiptAad(actor.workspaceId, row.id, row.mediaType, row.sha256));
  } else {
    plain = stored;
  }

  const actualSha = crypto.createHash('sha256').update(plain).digest('hex');
  if (actualSha !== row.sha256) {
    throw new GroupFinanceError(500, 'Integritätsprüfung für Beleg fehlgeschlagen (SHA-256 stimmt nicht überein).');
  }

  // Audit the sensitive read before returning plaintext bytes.
  await db.transaction(async tx => {
    await appendFinanceAudit(tx, actor, {
      action: 'receipt.downloaded',
      entityType: 'receipt',
      entityId: row.id,
      summary: `Beleg abgerufen: ${row.filename}`,
      details: { filename: row.filename, mediaType: row.mediaType, sha256: row.sha256 },
    }, now);
  });

  return {
    filename: row.filename,
    mediaType: row.mediaType,
    bytes: plain,
    sha256: row.sha256,
  };
}

export async function createFinanceEntry(
  db: Database,
  actor: FinanceActor,
  input: CreateFinanceEntryBody,
  now: Date,
): Promise<FinanceEntry> {
  const role = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  if (role !== 'member' && role !== 'treasurer') {
    throw new GroupFinanceError(403, 'Sie haben keine Schreibberechtigung für Buchungen.');
  }
  if (role === 'member' && input.kind !== 'reimbursement') {
    throw new GroupFinanceError(403, 'Mitglieder können nur Auslagen (reimbursement) einreichen.');
  }

  const direction = defaultDirectionForKind(input.kind, input.direction);
  const entryId = crypto.randomUUID();

  await db.transaction(async tx => {
    const settings = await loadSettings(tx, actor.workspaceId);

    if (input.receiptId) {
      const [rec] = await tx.select({ id: financeReceipt.id, uploadedByUserId: financeReceipt.uploadedByUserId })
        .from(financeReceipt)
        .where(and(eq(financeReceipt.workspaceId, actor.workspaceId), eq(financeReceipt.id, input.receiptId)));
      if (!rec) throw new GroupFinanceError(404, 'Verknüpfter Beleg nicht gefunden.');
      if (role === 'member' && rec.uploadedByUserId !== actor.userId) {
        throw new GroupFinanceError(403, 'Sie können nur eigene Belege anhängen.');
      }
    }
    if (input.productionId) {
      const [prod] = await tx.select({ id: production.id }).from(production)
        .where(and(eq(production.workspaceId, actor.workspaceId), eq(production.id, input.productionId)));
      if (!prod) throw new GroupFinanceError(404, 'Produktion nicht gefunden.');
    }
    if (input.memberDuesId) {
      const [dues] = await tx.select({ id: financeMemberDues.id }).from(financeMemberDues)
        .where(and(eq(financeMemberDues.workspaceId, actor.workspaceId), eq(financeMemberDues.id, input.memberDuesId)));
      if (!dues) throw new GroupFinanceError(404, 'Beitragseintrag nicht gefunden.');
    }
    if (input.recurringCostId) {
      const [recCost] = await tx.select({ id: financeRecurringCost.id }).from(financeRecurringCost)
        .where(and(eq(financeRecurringCost.workspaceId, actor.workspaceId), eq(financeRecurringCost.id, input.recurringCostId)));
      if (!recCost) throw new GroupFinanceError(404, 'Laufende Kostenposition nicht gefunden.');
    }

    const needsApproval = requiresApproval(role, input.kind, input.amountCents, settings.approvalThresholdCents);
    const status: FinanceEntryStatus = needsApproval ? 'pending_approval' : 'posted';

    await tx.insert(financeEntry).values({
      id: entryId,
      workspaceId: actor.workspaceId,
      entryDate: input.entryDate,
      kind: input.kind,
      direction,
      amountCents: input.amountCents,
      currency: 'EUR',
      description: input.description,
      counterparty: input.counterparty ?? null,
      periodMonth: input.periodMonth ?? null,
      memberDuesId: input.memberDuesId ?? null,
      recurringCostId: input.recurringCostId ?? null,
      productionId: input.productionId ?? null,
      receiptId: input.receiptId ?? null,
      reversesEntryId: null,
      status,
      submittedByUserId: actor.userId,
      approvedByUserId: needsApproval ? null : actor.userId,
      approvedAt: needsApproval ? null : now,
      rejectionReason: null,
      notes: input.notes ?? '',
      createdAt: now,
    });

    await appendFinanceAudit(tx, actor, {
      action: needsApproval ? 'entry.submitted' : 'entry.posted',
      entityType: 'entry',
      entityId: entryId,
      summary: `${input.kind} ${direction === 'in' ? '+' : '-'}${(input.amountCents / 100).toFixed(2)} €: ${input.description} (${status})`,
      details: {
        kind: input.kind,
        direction,
        amountCents: input.amountCents,
        status,
        counterparty: input.counterparty ?? null,
        periodMonth: input.periodMonth ?? null,
        productionId: input.productionId ?? null,
        receiptId: input.receiptId ?? null,
      },
    }, now);
  });

  const [created] = await db.select().from(financeEntry)
    .where(and(eq(financeEntry.workspaceId, actor.workspaceId), eq(financeEntry.id, entryId)));
  const [hydrated] = await hydrateEntries(db, actor.workspaceId, [created!]);
  return hydrated!;
}

export async function approveFinanceEntry(
  db: Database,
  actor: FinanceActor,
  entryId: string,
  now: Date,
): Promise<FinanceEntry> {
  const role = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  if (!isFinanceStaff(role)) {
    throw new GroupFinanceError(403, 'Nur Kassenwart oder Kassenprüfer können Buchungen freigeben.');
  }

  await db.transaction(async tx => {
    const [entry] = await tx.select().from(financeEntry)
      .where(and(eq(financeEntry.workspaceId, actor.workspaceId), eq(financeEntry.id, entryId)));
    if (!entry) throw new GroupFinanceError(404, 'Buchung nicht gefunden.');
    if (entry.status !== 'pending_approval') {
      throw new GroupFinanceError(409, 'Diese Buchung wartet nicht auf Freigabe.');
    }
    if (entry.submittedByUserId === actor.userId) {
      throw new GroupFinanceError(403, 'Vier-Augen-Prinzip: Eigene Einreichungen können nicht selbst freigegeben werden.');
    }

    await tx.update(financeEntry)
      .set({ status: 'posted', approvedByUserId: actor.userId, approvedAt: now })
      .where(and(eq(financeEntry.workspaceId, actor.workspaceId), eq(financeEntry.id, entryId)));

    await appendFinanceAudit(tx, actor, {
      action: 'entry.approved',
      entityType: 'entry',
      entityId: entryId,
      summary: `Buchung freigegeben: ${entry.description} (${(entry.amountCents / 100).toFixed(2)} €)`,
      details: {
        amountCents: entry.amountCents,
        kind: entry.kind,
        submittedByUserId: entry.submittedByUserId,
        approvedByUserId: actor.userId,
      },
    }, now);
  });

  const [updated] = await db.select().from(financeEntry)
    .where(and(eq(financeEntry.workspaceId, actor.workspaceId), eq(financeEntry.id, entryId)));
  const [hydrated] = await hydrateEntries(db, actor.workspaceId, [updated!]);
  return hydrated!;
}

export async function rejectFinanceEntry(
  db: Database,
  actor: FinanceActor,
  entryId: string,
  reason: string,
  now: Date,
): Promise<FinanceEntry> {
  const role = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  if (!isFinanceStaff(role)) {
    throw new GroupFinanceError(403, 'Nur Kassenwart oder Kassenprüfer können Buchungen ablehnen.');
  }

  await db.transaction(async tx => {
    const [entry] = await tx.select().from(financeEntry)
      .where(and(eq(financeEntry.workspaceId, actor.workspaceId), eq(financeEntry.id, entryId)));
    if (!entry) throw new GroupFinanceError(404, 'Buchung nicht gefunden.');
    if (entry.status !== 'pending_approval') {
      throw new GroupFinanceError(409, 'Nur offene Einreichungen können abgelehnt werden.');
    }

    await tx.update(financeEntry)
      .set({ status: 'rejected', rejectionReason: reason, approvedByUserId: actor.userId, approvedAt: now })
      .where(and(eq(financeEntry.workspaceId, actor.workspaceId), eq(financeEntry.id, entryId)));

    await appendFinanceAudit(tx, actor, {
      action: 'entry.rejected',
      entityType: 'entry',
      entityId: entryId,
      summary: `Einreichung abgelehnt: ${entry.description} — ${reason}`,
      details: { amountCents: entry.amountCents, kind: entry.kind, reason },
    }, now);
  });

  const [updated] = await db.select().from(financeEntry)
    .where(and(eq(financeEntry.workspaceId, actor.workspaceId), eq(financeEntry.id, entryId)));
  const [hydrated] = await hydrateEntries(db, actor.workspaceId, [updated!]);
  return hydrated!;
}

export async function reverseFinanceEntry(
  db: Database,
  actor: FinanceActor,
  entryId: string,
  reason: string,
  entryDate: string | undefined,
  now: Date,
): Promise<FinanceEntry> {
  const role = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  if (role !== 'treasurer') {
    throw new GroupFinanceError(403, 'Nur der Kassenwart kann Stornobuchungen erstellen.');
  }

  const reversalId = crypto.randomUUID();

  await db.transaction(async tx => {
    const [original] = await tx.select().from(financeEntry)
      .where(and(eq(financeEntry.workspaceId, actor.workspaceId), eq(financeEntry.id, entryId)));
    if (!original) throw new GroupFinanceError(404, 'Buchung nicht gefunden.');
    if (original.status !== 'posted') {
      throw new GroupFinanceError(409, 'Nur gebuchte Einträge können storniert werden.');
    }
    if (original.kind === 'reversal') {
      throw new GroupFinanceError(409, 'Eine Stornobuchung kann nicht erneut storniert werden.');
    }

    const [alreadyReversed] = await tx.select({ id: financeEntry.id }).from(financeEntry)
      .where(and(eq(financeEntry.workspaceId, actor.workspaceId), eq(financeEntry.reversesEntryId, original.id)));
    if (alreadyReversed) {
      throw new GroupFinanceError(409, 'Diese Buchung wurde bereits storniert.');
    }

    const reversedDirection = original.direction === 'in' ? 'out' : 'in';
    const date = entryDate ?? now.toISOString().slice(0, 10);

    await tx.insert(financeEntry).values({
      id: reversalId,
      workspaceId: actor.workspaceId,
      entryDate: date,
      kind: 'reversal',
      direction: reversedDirection,
      amountCents: original.amountCents,
      currency: 'EUR',
      description: `Storno: ${original.description}`.slice(0, 300),
      counterparty: original.counterparty,
      periodMonth: original.periodMonth,
      memberDuesId: original.memberDuesId,
      recurringCostId: original.recurringCostId,
      productionId: original.productionId,
      receiptId: original.receiptId,
      reversesEntryId: original.id,
      status: 'posted',
      submittedByUserId: actor.userId,
      approvedByUserId: actor.userId,
      approvedAt: now,
      rejectionReason: null,
      notes: reason,
      createdAt: now,
    });

    await appendFinanceAudit(tx, actor, {
      action: 'entry.reversed',
      entityType: 'entry',
      entityId: reversalId,
      summary: `Storno für „${original.description}“ (${(original.amountCents / 100).toFixed(2)} €): ${reason}`,
      details: {
        originalEntryId: original.id,
        reversalEntryId: reversalId,
        amountCents: original.amountCents,
        direction: reversedDirection,
        reason,
      },
    }, now);
  });

  const [created] = await db.select().from(financeEntry)
    .where(and(eq(financeEntry.workspaceId, actor.workspaceId), eq(financeEntry.id, reversalId)));
  const [hydrated] = await hydrateEntries(db, actor.workspaceId, [created!]);
  return hydrated!;
}

export async function verifyFinanceAuditChain(db: Database, workspaceId: string): Promise<FinanceAuditChainStatus> {
  const rows = await db.select().from(financeAuditEvent)
    .where(eq(financeAuditEvent.workspaceId, workspaceId))
    .orderBy(asc(financeAuditEvent.seq));

  let expectedPrev = 'GENESIS';
  for (const row of rows) {
    const expectedHash = computeFinanceAuditHash({
      prevHash: row.prevHash,
      workspaceId: row.workspaceId,
      actorUserId: row.actorUserId,
      authChannel: row.authChannel,
      tokenId: row.tokenId,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      summary: row.summary,
      details: row.details,
      createdAtIso: row.createdAt.toISOString(),
    });
    if (row.prevHash !== expectedPrev || row.entryHash !== expectedHash) {
      return { valid: false, checkedCount: rows.length, brokenAtSeq: row.seq };
    }
    expectedPrev = row.entryHash;
  }

  return { valid: true, checkedCount: rows.length, brokenAtSeq: null };
}

export async function listFinanceAudit(
  db: Database,
  actor: FinanceActor,
  limit = 150,
): Promise<FinanceAuditList> {
  const role = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  if (!isFinanceStaff(role) && actor.workspaceRole !== 'administrator') {
    throw new GroupFinanceError(403, 'Nur Kassenwart, Kassenprüfer oder Administratoren können das Prüfprotokoll einsehen.');
  }

  const capped = Math.min(Math.max(limit, 1), 500);
  const [chain, rows] = await Promise.all([
    verifyFinanceAuditChain(db, actor.workspaceId),
    db.select().from(financeAuditEvent)
      .where(eq(financeAuditEvent.workspaceId, actor.workspaceId))
      .orderBy(desc(financeAuditEvent.seq))
      .limit(capped),
  ]);

  const actorIds = [...new Set(rows.map(r => r.actorUserId))];
  const users = actorIds.length > 0
    ? await db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, actorIds))
    : [];
  const nameMap = new Map(users.map(u => [u.id, u.name]));

  const events: FinanceAuditEntry[] = rows.map(r => ({
    seq: r.seq,
    id: r.id,
    actorUserId: r.actorUserId,
    actorName: nameMap.get(r.actorUserId) ?? null,
    authChannel: r.authChannel,
    tokenId: r.tokenId,
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityId,
    summary: r.summary,
    details: r.details,
    prevHash: r.prevHash,
    entryHash: r.entryHash,
    createdAt: r.createdAt.toISOString(),
  }));

  return { chain, events };
}
