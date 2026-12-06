import { useLocale, type Translate } from '../i18n.js';
import { useEffect, useId, useMemo, useRef, useState, type DragEvent } from 'react';
import { fittingStockItems, partCountAvailable, stockVariantOf, type InventoryCount } from '../../shared/partLists.js';
import type { LayoutPartIndex } from '../../shared/layoutObjects.js';
import type { LayoutObject } from '../../shared/layout.js';
import type { PartSummary, StockItem } from '../../shared/parts/catalog.js';
import { resolvePart, type ResolvedPart } from '../../shared/parts/resolve.js';

export type InsertChoice = { partId: string; revision: number; label: string; variant?: string };

export function insertChoices(part: PartSummary): InsertChoice[] {
  return part.variants.length
    ? part.variants.map(variant => ({ partId: part.id, revision: part.latestRevision, label: `${part.name} · ${variant.label}`, variant: variant.key }))
    : [{ partId: part.id, revision: part.latestRevision, label: part.name }];
}

function CatalogueThumbnail({ part, context }: { part: ResolvedPart; context: LayoutPartIndex['context'] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    let active = true;
    void import('./catalogueThumbnail.js').then(({ drawCatalogueThumbnail }) => {
      if (active) target.dataset.drawn = String(drawCatalogueThumbnail(target, part, context));
    }).catch(() => {
      if (active) target.dataset.drawn = 'false';
    });
    return () => { active = false; };
  }, [part, context]);
  return <canvas ref={canvas} className="catalogue-thumbnail" width={136} height={112} aria-hidden="true" />;
}

function dimensions(part: ResolvedPart, number: Intl.NumberFormat) {
  const { min, max } = part.bounds;
  return [max.x - min.x, max.z - min.z, max.y - min.y].map(value => number.format(value)).join(' × ') + ' mm';
}

function availability(part: ResolvedPart, variant: string | undefined, free: readonly StockItem[],
  status: 'loading' | 'ready' | 'failed', number: Intl.NumberFormat, t: Translate, counts?: readonly InventoryCount[]) {
  if (part.stock === 'none') return;
  const shape = { object: { part: part.part, variant }, resolved: part };
  if (part.stock === 'item') {
    if (status !== 'ready') return status === 'loading' ? t("Loading stock…", "Bestand wird geladen …") : t("Stock unavailable", "Bestand nicht verfügbar");
    const pieces = fittingStockItems(free, shape).length;
    return pieces === 1 ? t('1 matching item available', '1 passendes Bestandsstück frei') : t(`${number.format(pieces)} matching items available`, `${number.format(pieces)} passende Bestandsstücke frei`);
  }
  if (!counts) return status === 'loading' ? t("Loading stock…", "Bestand wird geladen …") : t("Quantity unavailable", "Stückzahl nicht verfügbar");
  const quantity = partCountAvailable(counts, part.part.id, stockVariantOf(shape));
  return quantity === null ? t("No quantity recorded", "Ohne Stückzahl") : t(`${number.format(quantity)} in stock`, `${number.format(quantity)} im Bestand`);
}

type CatalogueRow = { key: string; category: string; choice: InsertChoice };
type CatalogueProps = {
  parts: readonly PartSummary[];
  index: LayoutPartIndex;
  objects: readonly LayoutObject[];
  stock: readonly StockItem[];
  stockStatus: 'loading' | 'ready' | 'failed';
  counts?: readonly InventoryCount[];
  loading: boolean;
  readOnly: boolean;
  onDrag?: { start: (choice: InsertChoice, category: string, event: DragEvent<HTMLButtonElement>) => void; end: () => void };
  onInsert: (choice: InsertChoice, category: string) => void;
};

export function InsertionCatalogue({ parts, index, objects, stock, stockStatus, counts, loading, readOnly, onInsert, onDrag }: CatalogueProps) {
  const { locale, t } = useLocale();
  const [query, setQuery] = useState('');
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const terms = query.toLocaleLowerCase(locale).trim().split(/\s+/).filter(Boolean);
  const allRows = useMemo(() => parts.flatMap(part => part.archived ? [] : insertChoices(part).map(choice => ({
    key: JSON.stringify([choice.partId, choice.revision, choice.variant ?? null]), category: part.category, choice,
  }))), [parts]);
  const rows = allRows.filter(({ choice, category }) => {
    const text = `${category} ${choice.label} Revision ${choice.revision}`.toLocaleLowerCase(locale);
    return terms.every(term => text.includes(term));
  });
  const free = useMemo(() => {
    const occupied = new Set(objects.flatMap(object => object.stockItemId ? [object.stockItemId] : []));
    return stock.filter(item => item.usable && !item.archived && !occupied.has(item.id));
  }, [objects, stock]);

  useEffect(() => {
    const reveal = (keys: string[]) => {
      if (!keys.length) return;
      setSeen(current => keys.every(key => current.has(key)) ? current : new Set([...current, ...keys]));
    };
    const cards = list.current?.querySelectorAll<HTMLLIElement>('[data-catalogue-choice]');
    if (!cards?.length) return;
    if (typeof IntersectionObserver !== 'function') {
      reveal([...cards].map(card => card.dataset.catalogueChoice!));
      return;
    }
    const observer = new IntersectionObserver(entries => {
      const keys = entries.flatMap(entry => {
        if (!entry.isIntersecting || !entry.intersectionRect.width || !entry.intersectionRect.height) return [];
        observer.unobserve(entry.target);
        return [(entry.target as HTMLElement).dataset.catalogueChoice!];
      });
      reveal(keys);
    }, { root: list.current?.closest('.dock-pane') });
    cards.forEach(card => observer.observe(card));
    return () => observer.disconnect();
  }, [allRows, query]);

  return <>
    <search className="catalogue-search">
      <label htmlFor={id}>{t("Search parts", "Bauteile suchen")}</label>
      <input id={id} type="search" value={query} onChange={event => setQuery(event.target.value)} />
    </search>
    {!rows.length && <p className="muted" role="status">{loading ? t("Loading parts…", "Bauteile werden geladen …") : t("No matching parts.", "Keine passenden Bauteile.")}</p>}
    <ul className="catalogue-results" ref={list}>
      {rows.map(row => <CatalogueCard key={row.key} row={row} index={index} visible={seen.has(row.key)} free={free}
        stockStatus={stockStatus} counts={counts} loading={loading} readOnly={readOnly} onInsert={onInsert} onDrag={onDrag} />)}
    </ul>
  </>;
}

function CatalogueCard({ row, index, free, counts, stockStatus, readOnly, loading, visible, onInsert, onDrag }: {
  row: CatalogueRow; index: LayoutPartIndex; visible: boolean; free: readonly StockItem[];
  counts?: readonly InventoryCount[]; stockStatus: CatalogueProps['stockStatus'];
  readOnly: boolean; loading: boolean; onInsert: CatalogueProps['onInsert']; onDrag?: CatalogueProps['onDrag'];
}) {
  const { locale, t } = useLocale();
  const number = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }), [locale]);
  const { choice } = row;
  const definition = index.part({ id: choice.partId, revision: choice.revision });
  const exact = !!definition && (choice.variant === undefined || definition.variants?.some(variant => variant.key === choice.variant));
  const resolved = useMemo(() => visible && exact && definition ? resolvePart(definition, { variant: choice.variant }, index.context) : undefined,
    [visible, exact, definition, choice.variant, index.context]);
  const geometry = resolved && (resolved.placementMesh?.indices.length || resolved.solids.length) ? resolved : undefined;
  const hasErrors = resolved?.issues.some(issue => issue.severity === 'error');
  const disabled = readOnly || loading || !exact || !!hasErrors;
  return <li className="catalogue-card" data-catalogue-choice={row.key}>
    <div className="catalogue-image">{geometry && <CatalogueThumbnail part={geometry} context={index.context} />}</div>
    <div className="catalogue-card-text">
      <strong>{choice.label}</strong>
      <small>{row.category} · Revision {choice.revision}</small>
      {geometry && <span title={t("Width × depth × height", "Breite × Tiefe × Höhe")}>{dimensions(geometry, number)}</span>}
      {resolved && <small>{availability(resolved, choice.variant, free, stockStatus, number, t, counts)}</small>}
      {((!exact && !loading) || hasErrors) && <small className="warning">{t("Part revision or variant could not be resolved", "Bauteilrevision oder Variante nicht aufgelöst")}</small>}
    </div>
    <button type="button" disabled={disabled} aria-label={t(`Insert ${choice.label}`, `${choice.label} einsetzen`)}
      draggable={!!onDrag && !disabled} title={onDrag && !disabled ? t("Click or drag into the plan", "Klicken oder in den Grundriss ziehen") : undefined}
      onDragStart={event => onDrag?.start(choice, row.category, event)} onDragEnd={onDrag?.end}
      onClick={() => onInsert(choice, row.category)}>{t("Insert", "Einsetzen")}</button>
  </li>;
}
