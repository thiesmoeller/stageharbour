import type { Role } from './contracts.js';
import type { ManagementChange, ManagementRecord, ManagementView, Row } from './management.js';
import { can } from './permissions.js';
import { CATALOG_LIMITS } from './parts/catalog.js';
import { bookingCloseoutIssues } from './tour.js';

export class ManagementError extends Error {
  constructor(public statusCode: 400 | 403 | 409 | 423, message: string) { super(message); }
}

function invalid(message: string): never { throw new ManagementError(400, message); }
function conflict(message: string): never { throw new ManagementError(409, message); }
function denied(): never { throw new ManagementError(403, 'Dafür fehlen Ihnen die Berechtigungen.'); }

export type ManagementActor = { userId: string; role: Role };
export type ManagementReferences = {
  accounts: ManagementView['accounts'];
  calendar: Set<string>;
  productions: Set<string>;
  venues: Set<string>;
  scenes: Map<string, { productionId: string; revision: number }>;
  exports: Map<string, string>;
  parts: Set<string>;
  items: Map<string, string>;
  counts: Set<string>;
};

const isPrivate = (row: ManagementRecord) => row.kind === 'contact' || row.kind === 'conversation';

export function managementView(records: ManagementRecord[], actor: ManagementActor, accounts: ManagementView['accounts']): ManagementView {
  const grant = records.find((row): row is Row<'grant'> => row.kind === 'grant' && row.userId === actor.userId);
  const admin = can(actor.role, 'members');
  const canCoordinate = can(actor.role, 'coordination') || grant?.coordinate === true;
  return {
    records: records.filter(row => row.kind === 'grant' ? admin : !isPrivate(row) || canCoordinate),
    accounts: admin ? accounts : [],
    canManage: can(actor.role, 'management'),
    canCoordinate,
    canParticipate: !!(grant?.participate && grant.personId),
    ...(grant?.personId && { personId: grant.personId }),
  };
}

// Both inputs have passed through the same strict Zod schema, including the
// stored JSONB row. Compare every field apart from the explicitly allowed edit.
function ownEdit(previous: ManagementRecord, next: ManagementRecord, personId: string) {
  if (previous.kind === 'task' && next.kind === 'task'
      && (previous.ownerId === personId || previous.contributors.includes(personId))) {
    const fixed = ({ state, notes, waitingReason, reviewOn, ...rest }: Row<'task'>) => JSON.stringify(rest);
    return fixed(previous) === fixed(next);
  }
  if (previous.kind === 'session' && next.kind === 'session') {
    const invitation = next.invitations.find(item => item.personId === personId);
    if (!invitation) return false;
    const invitations = previous.invitations.map(item => item.personId === personId ? invitation : item);
    return JSON.stringify({ ...previous, invitations }) === JSON.stringify(next);
  }
  return false;
}

export function assertManagementPeople(records: ManagementRecord[], calendar: Set<string>) {
  for (const row of records) {
    if (row.kind === 'person' && row.scheduleMemberId && !calendar.has(row.scheduleMemberId)) {
      conflict('Eine Person der Produktionsplanung ist mit einem fehlenden Kalendermitglied verknüpft.');
    }
  }
}

function unique(seen: Set<string>, key: string, message: string) {
  if (seen.has(key)) conflict(message);
  seen.add(key);
}

/** Topological traversal also propagates cancellations through milestones without recursion. */
function dependencies(nodes: { id: string; requires: string[]; state?: string }[]) {
  const remaining = new Map(nodes.map(node => [node.id, node.requires.length]));
  const blocked = new Set(nodes.filter(node => node.state === 'cancelled').map(node => node.id));
  const followers = new Map<string, string[]>();
  const ready: string[] = [];
  for (const node of nodes) {
    if (!node.requires.length) ready.push(node.id);
    for (const id of node.requires) {
      if (!remaining.has(id)) invalid('Unbekannte Voraussetzung.');
      const list = followers.get(id) ?? [];
      list.push(node.id);
      followers.set(id, list);
    }
  }
  for (const id of ready) {
    for (const dependent of followers.get(id) ?? []) {
      if (blocked.has(id)) blocked.add(dependent);
      const n = remaining.get(dependent)! - 1;
      remaining.set(dependent, n);
      if (!n) ready.push(dependent);
    }
  }
  if (ready.length !== nodes.length) invalid('Die Voraussetzungen bilden einen Kreis.');
  return blocked;
}

/** Validate the final state, so references can be created or removed in either order in one request. */
export function validateManagement(records: ManagementRecord[], refs: ManagementReferences) {
  const rows = new Map(records.map(row => [row.id, row]));
  if (rows.size !== records.length) invalid('Doppelte Datensatz-ID.');
  assertManagementPeople(records, refs.calendar);
  const links = new Map<string, Set<string>>();
  const origins = new Set<string>();
  const templates = new Map<string, Row<'template'>['scope']>();
  const accounts = new Set(refs.accounts.map(account => account.id));
  for (const row of records) {
    if (!row.revision) invalid('Eine gespeicherte Revision muss positiv sein.');
    const targets = new Set<string>();
    links.set(row.id, targets);
    const productionId = 'productionId' in row ? row.productionId : undefined;
    function link(id: string, ...kinds: ManagementRecord['kind'][]) {
      const target = rows.get(id);
      if (!target || !kinds.includes(target.kind) || ('productionId' in target && target.productionId !== productionId)) {
        return invalid('Verknüpfung fehlt oder gehört zu einer anderen Produktion.');
      }
      targets.add(id);
      return target;
    }
    if (productionId && !refs.productions.has(productionId)) invalid('Unbekannte Produktion.');
    if ('venueId' in row && row.venueId && !refs.venues.has(row.venueId)) invalid('Unbekannte Spielstätte.');
    if ('sourceId' in row && row.sourceId) {
      unique(origins, [row.kind, productionId, row.sourceId].join('/'), 'Dieser Eintrag wurde bereits übernommen.');
    }
    if ('stockId' in row && row.stockId && !refs.items.has(row.stockId)) invalid('Unbekanntes Bestandsstück.');
    if ('ownerId' in row && row.ownerId) link(row.ownerId, 'person');
    if ('bookingId' in row && row.bookingId) link(row.bookingId, 'booking');
    if ('performanceId' in row && row.performanceId) link(row.performanceId, 'performance');
    if ('taskIds' in row) for (const id of row.taskIds) link(id, 'task');
    if ('requires' in row) for (const id of row.requires) link(id, 'task', 'milestone');
    switch (row.kind) {
      case 'person':
        if (row.scheduleMemberId) unique(origins, 'calendar/' + row.scheduleMemberId, 'Kalendermitglied ist bereits zugeordnet.');
        break;
      case 'grant':
        if (!accounts.has(row.userId)) invalid('Unbekanntes Konto.');
        unique(origins, 'account/' + row.userId, 'Konto ist bereits zugeordnet.');
        if (row.participate && !row.personId) invalid('Teilnahme erfordert eine zugeordnete Person.');
        if (row.personId) {
          link(row.personId, 'person');
          unique(origins, 'person/' + row.personId, 'Person ist bereits einem Konto zugeordnet.');
        }
        break;
      case 'booking':
        if (row.closed && Object.values(bookingCloseoutIssues(row, records)).some(Boolean)) {
          conflict('Die Nachbereitung des Gastspiels ist noch offen.');
        }
        break;
      case 'conversation': {
        if (row.repliedOn && row.repliedOn < row.date) invalid('Die Antwort liegt vor dem Gespräch.');
        if (row.contactId) {
          const contact = link(row.contactId, 'contact');
          const booking = rows.get(row.bookingId);
          if (contact.kind === 'contact' && contact.venueId && booking?.kind === 'booking' && booking.venueId && contact.venueId !== booking.venueId) {
            invalid('Der Kontakt gehört zu einer anderen Spielstätte.');
          }
        }
        if (row.taskId) {
          const task = link(row.taskId, 'task');
          if (task.kind !== 'task' || task.bookingId !== row.bookingId || (!row.reply && (!task.ownerId || !task.due))) {
            invalid('Eine offene Rückfrage braucht eine Aufgabe zum Gastspiel mit Zuständigkeit und Frist.');
          }
        }
        break;
      }
      case 'task': {
        for (const id of row.contributors) link(id, 'person');
        if (row.anchorId) link(row.anchorId, 'milestone');
        if (row.templateItemId) {
          // Keep the provenance even after editing or retiring the template.
          unique(origins, ['item', row.templateItemId, productionId, row.bookingId, row.performanceId].join('/'),
            'Diese Vorlagenaufgabe ist hier bereits vorhanden.');
        }
        const scene = row.sceneId ? refs.scenes.get(row.sceneId) : undefined;
        if (row.sceneId && scene?.productionId !== productionId) invalid('Unbekanntes Bühnenbild.');
        if (row.drawingRevision !== undefined && (!scene || row.drawingRevision > scene.revision)) invalid('Unbekannte Zeichnungsrevision.');
        if (row.exportId && (!row.sceneId || refs.exports.get(row.exportId) !== row.sceneId)) invalid('Unbekannter Bauplan.');
        if (row.partId && (!refs.parts.has(row.partId) || (row.stockId && refs.items.get(row.stockId) !== row.partId))) {
          invalid('Bauteil fehlt oder passt nicht zum Bestandsstück.');
        }
        break;
      }
      case 'session':
        if (row.bookingId && row.performanceId) invalid('Bitte nur eine Zuordnung wählen.');
        for (const id of row.resourceIds) link(id, 'resource');
        for (const invite of row.invitations) link(invite.personId, 'person');
        break;
      case 'supply':
        if (row.countId && (row.stockId || !refs.counts.has(row.countId))) invalid('Ungültiger Zählbestand.');
        break;
      case 'template':
        for (const item of row.items) {
          if (templates.has(item.id)) conflict('Doppelte Vorlagenaufgabe.');
          templates.set(item.id, row.scope);
        }
        dependencies(row.items);
        break;
    }
  }
  const blocked = dependencies(records.filter(row => row.kind === 'task' || row.kind === 'milestone'));
  return { links, blocked, templates };
}

function stockChange(old: Row<'supply'> | undefined, next: Row<'supply'> | undefined, deltas: Map<string, number>) {
  const received = old && (old.status === 'received' || old.status === 'returned');
  if (received && (old.countId || next?.countId) &&
      (!next || old.countId !== next.countId || old.quantity !== next.quantity ||
       (next.status !== old.status && !(old.status === 'received' && next.status === 'returned')))) {
    conflict('Ein gebuchter Wareneingang kann nur noch zurückgegeben werden.');
  }
  if (!next?.countId || next.status === old?.status) return;
  if (next.status === 'returned' && old?.status !== 'received') conflict('Die Lieferung wurde noch nicht eingebucht.');
  if (next.status === 'received' || next.status === 'returned') {
    const delta = next.status === 'received' ? next.quantity : -next.quantity;
    deltas.set(next.countId, (deltas.get(next.countId) ?? 0) + delta);
  }
}

export function adjustedCount(quantity: number, delta: number) {
  const result = quantity + delta;
  if (result < 0 || result > CATALOG_LIMITS.stockCount) conflict('Die Buchung überschreitet die Bestandsgrenzen.');
  return result;
}

export function applyManagementChange(
  current: ManagementRecord[], change: ManagementChange, actor: ManagementActor, refs: ManagementReferences,
) {
  const rights = managementView(current, actor, refs.accounts);
  const rows = new Map(current.map(row => [row.id, row]));
  const changed = new Set<string>();
  const deltas = new Map<string, number>();
  const progressing: string[] = [];
  function apply(id: string, revision: number, next?: ManagementRecord) {
    unique(changed, id, 'Doppelte Änderung.');
    const old = rows.get(id);
    const row = old ?? next;
    if (!row) return conflict('Der Eintrag wurde bereits entfernt.');
    if (row.kind === 'grant' && !can(actor.role, 'members')) denied();
    if (isPrivate(row) && !rights.canCoordinate) denied();
    if (!rights.canManage && !rights.canParticipate) denied();
    if ((old?.revision ?? 0) !== revision || revision >= 2147483646) conflict('Der Eintrag wurde inzwischen geändert. Bitte neu laden.');
    if (!rights.canManage && !(old && next && rights.personId && ownEdit(old, next, rights.personId))) denied();
    if (next && old && next.kind !== old.kind) invalid('Die Art des Eintrags kann nicht geändert werden.');
    if (next?.kind === 'task' && (next.state === 'active' || next.state === 'done') && (old?.kind !== 'task' || old.state !== next.state)) {
      progressing.push(id);
    }
    if (row.kind === 'supply') stockChange(old?.kind === 'supply' ? old : undefined, next?.kind === 'supply' ? next : undefined, deltas);
    if (next) rows.set(id, { ...next, revision: revision + 1 });
    else rows.delete(id);
  }
  for (const row of change.put) apply(row.id, row.revision, row);
  for (const row of change.remove) apply(row.id, row.revision);
  if (!changed.size) invalid('Die Änderung ist leer.');
  if (deltas.size && !can(actor.role, 'inventory')) denied();
  const records = [...rows.values()];
  const { links, blocked, templates } = validateManagement(records, refs);
  const previous = new Map(current.map(row => [row.id, row]));
  for (const row of change.put) {
    const old = previous.get(row.id);
    if (old && 'sourceId' in old && old.sourceId && (!('sourceId' in row) || old.sourceId !== row.sourceId)) {
      invalid('Die Herkunft des Eintrags kann nicht geändert werden.');
    }
    if (row.kind !== 'task') continue;
    if (old?.kind === 'task' && old.templateItemId) {
      if (row.templateItemId !== old.templateItemId || row.productionId !== old.productionId ||
          row.performanceId !== old.performanceId || row.bookingId !== old.bookingId) {
        invalid('Die Zuordnung einer Vorlagenaufgabe kann nicht geändert werden.');
      }
    } else if (row.templateItemId) {
      const scope = row.performanceId ? 'performance' : row.bookingId ? 'booking' : 'production';
      if (templates.get(row.templateItemId) !== scope) invalid('Die Aufgabe passt zu keiner gespeicherten Vorlage.');
    }
  }
  if (progressing.some(id => blocked.has(id))) conflict('Bitte zuerst die abgesagte Voraussetzung prüfen.');
  return { records, links, deltas };
}
