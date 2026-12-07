import { useEffect, useState, type FormEvent } from 'react';
import { ballastStockSchema, type BallastStock as Stock } from '../../shared/ballast.js';
import { inventorySchema } from '../../shared/inventory.js';
import { ApiError, request } from '../api.js';
import { useEditingLease } from './useEditingLease.js';
import { useLocale } from '../i18n.js';

const errorMessages = {
  load: ["Could not load ballast stock.", "Beschwerungsbestand konnte nicht geladen werden."],
  invalid: ["Enter whole numbers of zero or more.", "Bitte ganze, nicht negative Stückzahlen eingeben."],
  save: ["Could not save stock.", "Bestand konnte nicht gespeichert werden."],
} as const;

export function BallastStock({ workspaceId, readOnly }: { workspaceId: string; readOnly: boolean }) {
  const { t } = useLocale();
  const base = `/api/workspaces/${workspaceId}/inventory`;
  const lease = useEditingLease(base, !readOnly);
  const [stock, setStock] = useState<Stock>();
  const [error, setError] = useState<{ kind: keyof typeof errorMessages; detail?: string }>();
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  async function load() {
    const data = inventorySchema.parse(await request(base));
    setStock(data.ballast); setVersion(value => value + 1);
  }
  useEffect(() => {
    let cancelled = false;
    request(base).then(data => { if (!cancelled) setStock(inventorySchema.parse(data).ballast); })
      .catch(() => { if (!cancelled) setError({ kind: 'load' }); });
    return () => { cancelled = true; };
  }, [base]);
  async function acquire() {
    setBusy(true); setError(undefined);
    try { if (await lease.acquire()) await load(); }
    catch { setError({ kind: 'load' }); }
    finally { setBusy(false); }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const parsed = ballastStockSchema.safeParse({ slabs: Number(data.get('slabs')), straps: Number(data.get('straps')) });
    if (!parsed.success) { setError({ kind: 'invalid' }); return; }
    setBusy(true); setError(undefined);
    try { setStock(ballastStockSchema.parse(await request(`${base}/ballast`, parsed.data, 'PUT'))); setVersion(value => value + 1); }
    catch (caught) { setError({ kind: 'save', detail: caught instanceof ApiError ? caught.message : undefined }); }
    finally { setBusy(false); }
  }
  return <div className="inventory-panel" data-testid="ballast-stock">
    <h3>{t("Ballast", "Beschwerung")}</h3><p>{t("Available paving slabs and straps for braces.", "Verfügbare Gehwegplatten und Spanngurte für Stützen.")}</p>
    {error && <p role="alert">{error.detail ?? t(errorMessages[error.kind][0], errorMessages[error.kind][1])}</p>}
    {lease.message && <p role="status">{lease.message}</p>}
    {!readOnly && !lease.holding && <button type="button" disabled={busy} onClick={() => void acquire()}>{t("Edit stock", "Bestand bearbeiten")}</button>}
    {stock && <form key={version} onSubmit={event => void save(event)}><fieldset disabled={!lease.holding || busy}>
      <label htmlFor="ballast-slabs">{t("Paving slabs \u00b7 400 \u00d7 400 \u00d7 50 mm", "Gehwegplatten · 400 × 400 × 50 mm")}</label>
      <input id="ballast-slabs" name="slabs" type="number" min="0" max="2147483647" step="1" required defaultValue={stock.slabs} />
      <label htmlFor="ballast-straps">{t("Straps", "Spanngurte")}</label>
      <input id="ballast-straps" name="straps" type="number" min="0" max="2147483647" step="1" required defaultValue={stock.straps} />
      {!readOnly && <button type="submit">{t("Save", "Speichern")}</button>}
    </fieldset></form>}
  </div>;
}
