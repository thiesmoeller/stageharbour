import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  managementRecordSchema,
  type ManagementChange, type ManagementRecord, type ManagementView,
} from '../../shared/management.js';
import {
  adjustedCount, applyManagementChange, managementView, ManagementError,
  type ManagementActor, type ManagementReferences,
} from '../../shared/managementRules.js';
import { stockCountMaterialIssue, stockCountPartIssue, variantFromColumn } from '../../shared/parts/stock.js';
import type { Database } from '../db/connection.js';
import {
  adaptation, constructionPlanRevision, managementLink, managementRecord, membership, partDefinition, production,
  scene, stockCount, stockItem, user, venue, workspace, workspaceSchedule,
} from '../db/schema.js';
import { AccessError } from '../identity/access.js';
import { loadMaterials, type Store } from '../parts/data.js';
import { readParts } from '../parts/stockRoutes.js';
import type { Leases } from '../productions/leases.js';

export async function loadManagementRecords(db: Pick<Database, 'select'>, workspaceId: string): Promise<ManagementRecord[]> {
  const rows = await db.select({ record: managementRecord.record }).from(managementRecord)
    .where(eq(managementRecord.workspaceId, workspaceId)).orderBy(managementRecord.id);
  return rows.map(({ record }) => managementRecordSchema.parse(record));
}

export async function loadManagementAccounts(db: Store, workspaceId: string) {
  return db.select({ id: user.id, name: user.name }).from(membership)
    .innerJoin(user, eq(membership.userId, user.id)).where(eq(membership.workspaceId, workspaceId)).orderBy(user.name);
}

async function references(db: Store, workspaceId: string, accounts: ManagementView['accounts']): Promise<ManagementReferences> {
  const [calendar] = await db.select({ members: workspaceSchedule.members }).from(workspaceSchedule)
    .where(eq(workspaceSchedule.workspaceId, workspaceId));
  const scenes = await db.select({ id: scene.id, revision: scene.revision, productionId: adaptation.productionId })
    .from(scene).innerJoin(adaptation, eq(scene.adaptationId, adaptation.id)).where(eq(scene.workspaceId, workspaceId));
  const issued = await db.select({ id: constructionPlanRevision.id, sceneId: constructionPlanRevision.sceneId })
    .from(constructionPlanRevision).where(and(
      eq(constructionPlanRevision.workspaceId, workspaceId), eq(constructionPlanRevision.status, 'ready')));
  const items = await db.select({ id: stockItem.id, partId: stockItem.partId }).from(stockItem)
    .where(eq(stockItem.workspaceId, workspaceId));
  const ids = (rows: { id: string }[]) => new Set(rows.map(row => row.id));
  return {
    accounts, calendar: ids(calendar?.members ?? []),
    productions: ids(await db.select({ id: production.id }).from(production).where(eq(production.workspaceId, workspaceId))),
    venues: ids(await db.select({ id: venue.id }).from(venue).where(eq(venue.workspaceId, workspaceId))),
    parts: ids(await db.select({ id: partDefinition.id }).from(partDefinition).where(eq(partDefinition.workspaceId, workspaceId))),
    counts: ids(await db.select({ id: stockCount.id }).from(stockCount).where(eq(stockCount.workspaceId, workspaceId))),
    scenes: new Map(scenes.map(row => [row.id, row])),
    exports: new Map(issued.map(row => [row.id, row.sceneId])),
    items: new Map(items.map(row => [row.id, row.partId])),
  };
}

async function bookStock(tx: Store, workspaceId: string, deltas: Map<string, number>, now: Date) {
  const counts = await tx.select().from(stockCount).where(and(
    eq(stockCount.workspaceId, workspaceId), inArray(stockCount.id, [...deltas.keys()]),
  )).orderBy(stockCount.id).for('update');
  if (counts.length !== deltas.size) throw new ManagementError(409, 'Der Zählbestand wurde inzwischen entfernt.');
  const materials = await loadMaterials(tx, workspaceId);
  const parts = await readParts(tx, workspaceId, counts.flatMap(row => row.partId ? [row.partId] : []));
  for (const count of counts) {
    const issue = count.partId
      ? stockCountPartIssue(parts.get(count.partId), variantFromColumn(count.variantKey))
      : stockCountMaterialIssue(materials.get(count.materialKey!));
    if (issue) throw new ManagementError(409, issue);
    const quantity = adjustedCount(count.quantity, deltas.get(count.id)!);
    await tx.update(stockCount).set({ quantity, updatedAt: now })
      .where(and(eq(stockCount.workspaceId, workspaceId), eq(stockCount.id, count.id)));
  }
}

async function saveChanges(
  tx: Store, workspaceId: string, change: ManagementChange, plan: ReturnType<typeof applyManagementChange>,
) {
  const changed = new Set(change.put.map(row => row.id));
  const removed = change.remove.map(row => row.id);
  // Replace only the outgoing links of changed rows. Remove them first to allow
  // a batch to unlink and delete its targets in the same transaction.
  await tx.delete(managementLink).where(and(
    eq(managementLink.workspaceId, workspaceId), inArray(managementLink.sourceId, [...changed, ...removed]),
  ));
  if (removed.length) {
    await tx.delete(managementRecord).where(and(eq(managementRecord.workspaceId, workspaceId), inArray(managementRecord.id, removed)));
  }
  if (!changed.size) return;
  const rows = plan.records.filter(row => changed.has(row.id));
  await tx.insert(managementRecord).values(rows.map(record => ({ workspaceId, record })))
    .onConflictDoUpdate({ target: [managementRecord.workspaceId, managementRecord.id], set: { record: sql`excluded.record` } });
  const links = rows.flatMap(row => [...plan.links.get(row.id)!].map(targetId => ({ workspaceId, sourceId: row.id, targetId })));
  // Bound SQL parameters for dense dependency graphs.
  for (let i = 0; i < links.length; i += 5000) await tx.insert(managementLink).values(links.slice(i, i + 5000));
}

export async function readManagementView(
  db: Database,
  workspaceId: string,
  actor: ManagementActor,
): Promise<ManagementView> {
  const records = await loadManagementRecords(db, workspaceId);
  const accounts = actor.role === 'administrator' ? await loadManagementAccounts(db, workspaceId) : [];
  return managementView(records, actor, accounts);
}

export async function mutateManagementWithBuilder<R = void>(
  db: Database,
  workspaceId: string,
  actorUserId: string,
  builder: (current: ManagementRecord[], view: ManagementView) => { change: ManagementChange; result?: R },
  leases: Leases,
  clock: () => Date,
  onChanged?: (workspaceId: string) => void,
): Promise<{ view: ManagementView; result: R }> {
  const outcome = await db.transaction(async tx => {
    // Serialize graph validation while checking revisions only for the rows being edited.
    await tx.select({ id: workspace.id }).from(workspace).where(eq(workspace.id, workspaceId)).for('no key update');
    const [member] = await tx.select({ role: membership.role }).from(membership)
      .where(and(eq(membership.workspaceId, workspaceId), eq(membership.userId, actorUserId))).for('share');
    if (!member) throw new AccessError(404, 'Arbeitsbereich nicht verfügbar.');
    const current = await loadManagementRecords(tx, workspaceId);
    const accounts = await loadManagementAccounts(tx, workspaceId);
    const identity: ManagementActor = { userId: actorUserId, role: member.role };
    const currentView = managementView(current, identity, accounts);
    const built = builder(current, currentView);
    const plan = applyManagementChange(current, built.change, identity, await references(tx, workspaceId, accounts));
    if (plan.deltas.size) {
      await leases.requireAvailable(tx, workspaceId, 'inventory', workspaceId, actorUserId);
      await bookStock(tx, workspaceId, plan.deltas, clock());
    }
    await saveChanges(tx, workspaceId, built.change, plan);
    return {
      view: managementView(plan.records, identity, accounts),
      result: built.result as R,
    };
  });
  onChanged?.(workspaceId);
  return outcome;
}

export async function mutateManagement(
  db: Database,
  workspaceId: string,
  actorUserId: string,
  change: ManagementChange,
  leases: Leases,
  clock: () => Date,
  onChanged?: (workspaceId: string) => void,
): Promise<ManagementView> {
  const { view } = await mutateManagementWithBuilder(
    db, workspaceId, actorUserId, () => ({ change }), leases, clock, onChanged,
  );
  return view;
}
