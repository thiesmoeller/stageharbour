import { useId, useRef, useState } from 'react';
import type { Layout } from '../../shared/layout.js';
import type { ResolvedLayoutObject } from '../../shared/layoutObjects.js';
import type { StockDemandRow } from '../../shared/partLists.js';
import type { StockItem } from '../../shared/parts/catalog.js';
import { applyStockBatch, planStockBatch, type StockBatchMode } from './stockBatch.js';

export function StockBatchPanel({ layout, resolved, selected, stock, stockStatus, demand, reason, onCommit }: {
  layout: Layout;
  resolved: readonly ResolvedLayoutObject[];
  selected: ReadonlySet<string>;
  stock: readonly StockItem[];
  stockStatus: 'loading' | 'ready' | 'failed';
  demand?: readonly StockDemandRow[];
  reason?: string;
  onCommit: (layout: Layout) => void;
}) {
  const title = useId();
  const checkButton = useRef<HTMLButtonElement>(null);
  const [mode, setMode] = useState<StockBatchMode>('assign');
  const [review, setReview] = useState<{
    layout: Layout; resolved: typeof resolved; stock: typeof stock; selected: typeof selected;
    rows: ReturnType<typeof planStockBatch>;
  }>();
  const current = review && layout === review.layout && resolved === review.resolved
    && stock === review.stock && selected === review.selected ? review : undefined;
  const changes = current?.rows.filter(row => row.change).length ?? 0;
  const blocker = reason ?? (!selected.size ? 'Im Grundriss oder unter Objekte Bauteile auswählen.' :
    stockStatus === 'loading' ? 'Bestand wird geladen …' :
      stockStatus === 'failed' && mode === 'assign' ? 'Bestand konnte nicht geladen werden.' : undefined);

  function cancelReview() {
    setReview(undefined);
    checkButton.current?.focus();
  }

  return <section className="workbench-stock wall-inspector" aria-labelledby={title} onKeyDown={event => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || !review) return;
    event.preventDefault();
    event.stopPropagation();
    cancelReview();
  }}>
    <h3 id={title}>Bestand zuordnen</h3>
    <p>{selected.size} Bauteile ausgewählt</p>
    <form method="post" aria-labelledby={title} onSubmit={event => {
      event.preventDefault();
      if (!blocker) setReview({ layout, resolved, stock, selected, rows: planStockBatch(mode, layout, resolved, selected, stock) });
    }}>
      <fieldset disabled={!!reason}>
        <legend>Vorgang</legend>
        <label><input type="radio" name="stock-batch-mode" value="assign" checked={mode === 'assign'}
          onChange={() => { setMode('assign'); setReview(undefined); }} /> Freie Bestandsstücke vorschlagen</label>
        <label><input type="radio" name="stock-batch-mode" value="clear" checked={mode === 'clear'}
          onChange={() => { setMode('clear'); setReview(undefined); }} /> Zuordnungen lösen</label>
      </fieldset>
      <button ref={checkButton} type="submit" disabled={!!blocker}>Zuordnungen prüfen</button>
    </form>
    {blocker && <p role="status">{blocker}</p>}
    {review && !current && <p role="status">Die Auswahl oder das Bühnenbild hat sich geändert. Bitte erneut prüfen.</p>}
    {current && <div>
      <p role="status">{changes} von {current.rows.length} Bauteilen werden geändert.</p>
      <ul>{current.rows.map(row => <li key={row.objectId}><strong>{row.label}</strong> <small>{row.position}</small><div>{row.description}</div></li>)}</ul>
      <div className="form-actions">
        <button type="button" className="primary" disabled={!!blocker || !changes} onClick={() => {
          if (blocker || !changes) return;
          onCommit(applyStockBatch(layout, current.rows));
          setReview(undefined);
        }}>Änderungen übernehmen</button>
        <button type="button" className="quiet" onClick={cancelReview}>Abbrechen</button>
      </div>
    </div>}
    {!!demand?.length && <details>
      <summary>Materialbedarf im Bühnenbild</summary>
      <ul>{demand.map(row => <li key={row.key}>
        <strong>{row.name}{row.variantLabel && ` · ${row.variantLabel}`}</strong>
        <div>{row.required} benötigt{row.assigned !== null && ` · ${row.assigned} zugeordnet`}
          {row.available !== null ? ` · ${row.available} verfügbar` : ' · Bestand ohne Zählung'}
          {row.shortage > 0 && ` · ${row.shortage} fehlen`}</div>
      </li>)}</ul>
    </details>}
  </section>;
}
