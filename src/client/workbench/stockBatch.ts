import type { Layout } from '../../shared/layout.js';
import type { ResolvedLayoutObject } from '../../shared/layoutObjects.js';
import { fittingStockItems, stockItemFits } from '../../shared/partLists.js';
import type { StockItem } from '../../shared/parts/catalog.js';

export type StockBatchMode = 'assign' | 'clear';
export type StockBatchRow = {
  objectId: string;
  label: string;
  position: string;
  description: string;
  change?: { stockItemId?: string };
};

export function planStockBatch(mode: StockBatchMode, layout: Layout, resolved: readonly ResolvedLayoutObject[],
  selected: ReadonlySet<string>, stock: readonly StockItem[]): StockBatchRow[] {
  const targets = layout.objects.filter(object => selected.has(object.id));
  const sources = new Map(resolved.map(item => [item.object.id, item]));
  const pieces = new Map(stock.map(item => [item.id, item]));
  const occupied = new Set(layout.objects.flatMap(object => object.stockItemId ? [object.stockItemId] : []));
  const candidates = new Map(targets.flatMap(object => {
    const item = sources.get(object.id);
    if (mode === 'clear' || object.stockItemId || item?.resolved.stock !== 'item') return [];
    return [[object.id, fittingStockItems(stock, item)] as const];
  }));
  const free = new Map([...candidates].map(([id, items]) =>
    [id, items.filter(item => item.usable && !occupied.has(item.id))]));
  const owners = new Map<string, string>();

  // One piece can fit several objects when some of its dimensions are unspecified.
  // Reassign suggestions along an alternate path before declaring a shortage.
  function findPiece(objectId: string, visited: Set<string>): boolean {
    const choices = free.get(objectId) ?? [];
    const unused = choices.find(piece => !owners.has(piece.id) && !visited.has(piece.id));
    if (unused) {
      owners.set(unused.id, objectId);
      return true;
    }
    for (const piece of choices) {
      if (visited.has(piece.id)) continue;
      visited.add(piece.id);
      if (!findPiece(owners.get(piece.id)!, visited)) continue;
      owners.set(piece.id, objectId);
      return true;
    }
    return false;
  }
  for (const id of free.keys()) findPiece(id, new Set());
  const assignments = new Map([...owners].map(([stockId, objectId]) => [objectId, stockId]));

  return targets.map(object => {
    const row = { objectId: object.id, label: object.label, position: `X ${object.x} / Y ${object.y} mm` };
    const existing = object.stockItemId ? pieces.get(object.stockItemId) : undefined;
    const source = sources.get(object.id);
    if (mode === 'clear') return object.stockItemId
      ? { ...row, description: `${existing?.label ?? 'Bisheriges Bestandsstück'} lösen`, change: {} }
      : { ...row, description: 'Keine Zuordnung' };
    if (object.stockItemId) {
      let description = `${existing?.label ?? 'Bisheriges Bestandsstück'} bleibt zugeordnet`;
      if (!existing || existing.archived || !existing.usable) description += ' · nicht verfügbar';
      else if (source && !stockItemFits(existing, source)) description += ' · passt nicht zu Variante und Maßen';
      return { ...row, description };
    }
    if (!source) return { ...row, description: 'Bauteilrevision nicht aufgelöst' };
    if (source.resolved.stock !== 'item') return { ...row, description: 'Keine Einzelstück-Zuordnung für dieses Bauteil' };
    const stockItemId = assignments.get(object.id);
    if (stockItemId) return { ...row, description: `${pieces.get(stockItemId)!.label} zuordnen`, change: { stockItemId } };
    const fitting = candidates.get(object.id) ?? [];
    if (!fitting.length) return { ...row, description: 'Kein passendes Bestandsstück für Variante und Maße' };
    if (!fitting.some(piece => piece.usable)) return { ...row, description: 'Passende Bestandsstücke sind nicht verwendbar' };
    return { ...row, description: 'Nicht genug freie, passende Bestandsstücke' };
  });
}

export function applyStockBatch(layout: Layout, rows: readonly StockBatchRow[]): Layout {
  const changes = new Map(rows.flatMap(row => row.change ? [[row.objectId, row.change] as const] : []));
  if (!changes.size) return layout;
  return { ...layout, objects: layout.objects.map(object => {
    const change = changes.get(object.id);
    if (!change) return object;
    const { stockItemId: _previous, ...fields } = object;
    return { ...fields, ...change };
  }) };
}
