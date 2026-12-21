import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { PartSummary, SetStockCountRequest, StockCount } from '../../shared/parts/catalog.js';
import type { PartMaterial } from '../../shared/parts/definition.js';
import { listMaterials, listStockCounts, setStockCount } from '../partsApi.js';
import { useLocale } from '../i18n.js';
import { SortableHeader, sortByColumn, toggleSort, type SortState } from './tableSort.js';

type CountTarget = { materialKey: string } | { partId: string; variantKey: string | null };
type CountRow = { key: string; name: string; variantLabel: string | null; quantity: number | null; target: CountTarget };
type CountSortColumn = 'name' | 'variantLabel' | 'quantity';

const rowKey = (target: CountTarget) =>
  'materialKey' in target ? `material:${target.materialKey}` : `part:${target.partId}:${target.variantKey ?? ''}`;

const errorMessages = {
  load: ["Could not load stock counts.", "Stückzahlen konnten nicht geladen werden."],
  save: ["Could not save the stock count.", "Stückzahl konnte nicht gespeichert werden."],
} as const;

/** Counted stock: count-stocked parts per variant and pieces of hardware such as ballast slabs. */
export function StockCounts({ workspaceId, parts, readOnly }: { workspaceId: string; parts: readonly PartSummary[]; readOnly: boolean }) {
  const { t, locale } = useLocale();
  const [counts, setCounts] = useState<StockCount[]>([]);
  const [materials, setMaterials] = useState<PartMaterial[]>([]);
  const [sort, setSort] = useState<SortState<CountSortColumn>>({ column: 'name', direction: 'asc' });
  const [error, setError] = useState<keyof typeof errorMessages>();
  const [busy, setBusy] = useState(false);
  async function load() {
    const [nextCounts, nextMaterials] = await Promise.all([listStockCounts(workspaceId), listMaterials(workspaceId)]);
    setCounts(nextCounts);
    setMaterials(nextMaterials);
  }
  useEffect(() => {
    let active = true;
    void load().catch(() => { if (active) setError('load'); });
    return () => { active = false; };
  }, [workspaceId]);
  const stored = new Map(counts.map(count => [rowKey(count.materialKey
    ? { materialKey: count.materialKey } : { partId: count.partId!, variantKey: count.variantKey }), count]));
  const candidates: CountRow[] = [
    ...parts.filter(part => !part.archived && part.stock === 'count').flatMap(part =>
      (part.variants.length ? part.variants : [{ key: null, label: null }]).map(variant => {
        const target = { partId: part.id, variantKey: variant.key };
        return { key: rowKey(target), name: part.name, variantLabel: variant.label, quantity: null, target };
      })),
    ...materials.filter(material => material.kind === 'hardware' && material.weightKgPerPiece > 0).map(material => {
      const target = { materialKey: material.key };
      return { key: rowKey(target), name: material.name, variantLabel: null, quantity: null, target };
    }),
  ];
  const rows = candidates.map(row => ({ ...row, quantity: stored.get(row.key)?.quantity ?? null }));
  async function save(event: FormEvent<HTMLFormElement>, row: CountRow) {
    event.preventDefault();
    const quantity = Number(new FormData(event.currentTarget).get('quantity'));
    if (!Number.isInteger(quantity) || quantity < 0) return;
    setBusy(true); setError(undefined);
    try {
      await setStockCount(workspaceId, { ...row.target, quantity } satisfies SetStockCountRequest);
      await load();
    } catch {
      setError('save');
    } finally {
      setBusy(false);
    }
  }
  const sortedRows = useMemo(() => sortByColumn(
    rows,
    sort,
    (row, col) => (col === 'name' ? row.name : col === 'variantLabel' ? row.variantLabel : row.quantity),
    locale,
    (a, b) => a.name.localeCompare(b.name, locale, { numeric: true, sensitivity: 'base' }),
  ), [rows, sort, locale]);
  return <div className="inventory-panel" data-testid="bestand-counts">
    <p className="muted">{t("Counted stock. Shortages are only reported when a quantity has been entered.", "Gezählter Bestand. Ohne Stückzahl wird kein Fehlbestand gemeldet.")}</p>
    {error && <p role="alert" className="error">{t(errorMessages[error][0], errorMessages[error][1])}</p>}
    <table><thead><tr>
      <SortableHeader column="name" label={t("Item", "Artikel")} sort={sort} onSort={col => setSort(s => toggleSort(s, col))} />
      <SortableHeader column="variantLabel" label={t("Variant", "Variante")} sort={sort} onSort={col => setSort(s => toggleSort(s, col))} />
      <SortableHeader column="quantity" label={t("In stock", "Im Bestand")} sort={sort} onSort={col => setSort(s => toggleSort(s, col))} />
    </tr></thead><tbody>
      {sortedRows.map(row => <tr key={row.key}>
        <td>{row.name}</td><td>{row.variantLabel ?? '—'}</td>
        <td><form className="inline-form" onSubmit={event => void save(event, row)}><fieldset disabled={readOnly || busy}>
          <input name="quantity" type="number" min={0} step={1} defaultValue={row.quantity ?? ''} key={`${row.key}:${row.quantity}`}
            aria-label={`${t("Quantity", "Stückzahl")} ${row.name}${row.variantLabel ? ` · ${row.variantLabel}` : ''}`} required />
          {!readOnly && <button type="submit" className="quiet">{t("Save", "Speichern")}</button>}
        </fieldset></form></td>
      </tr>)}
    </tbody></table>
  </div>;
}
