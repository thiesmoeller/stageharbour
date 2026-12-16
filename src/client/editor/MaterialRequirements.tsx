import { useEffect, useState } from 'react';
import { materialRequirementsSchema } from '../../shared/ballast.js';
import { buildListsSchema, type BuildLists } from '../../shared/partLists.js';
import { useLocale } from '../i18n.js';
import { request } from '../api.js';
import type { z } from 'zod';

export function MaterialRequirements({ workspaceId, productionId, venueId, revisionKey }: { workspaceId: string; productionId: string; venueId: string; revisionKey: string }) {
  const { t, locale } = useLocale();
  const number = new Intl.NumberFormat(locale);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<z.infer<typeof materialRequirementsSchema>>();
  const [demand, setDemand] = useState<BuildLists>();
  const [error, setError] = useState(false);
  useEffect(() => {
    setData(undefined); setDemand(undefined); setError(false);
    if (!open) return;
    let cancelled = false;
    const visit = `/api/workspaces/${workspaceId}/productions/${productionId}/venues/${venueId}`;
    Promise.all([request(`${visit}/requirements`), request(`${visit}/stock-demand`)])
      .then(([value, lists]) => {
        if (cancelled) return;
        setData(materialRequirementsSchema.parse(value));
        setDemand(buildListsSchema.parse(lists));
      })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [open, workspaceId, productionId, venueId, revisionKey]);
  const warnings = demand?.stock.warnings.filter(warning => warning.kind !== 'shortage' && warning.kind !== 'unassigned') ?? [];
  return <details data-testid={`material-requirements-${venueId}`} onToggle={event => setOpen(event.currentTarget.open)}><summary>{t('Material requirements', 'Materialbedarf')}</summary>
    <p className="muted">{t('Peak demand for each item across all stage layouts of this production at this venue.', 'Höchster Bedarf je Artikel über alle Bühnenbilder dieser Produktion an dieser Spielstätte.')}</p>
    {error && <p role="alert">{t('Could not load material requirements.', 'Materialbedarf konnte nicht geladen werden.')}</p>}
    {!data && !error && <p>{t('Loading …', 'Lädt …')}</p>}
    {data && <table><thead><tr><th>{t('Item', 'Artikel')}</th><th>{t('Required', 'Benötigt')}</th><th>{t('Available', 'Verfügbar')}</th><th>{t('Shortfall', 'Fehlend')}</th></tr></thead><tbody>
      <tr><td>{t('Braces', 'Stützen')}</td><td>{number.format(data.required.braces)}</td><td>—</td><td>—</td></tr>
      <tr><td>{t('Paving slabs · 400 × 400 × 50 mm', 'Gehwegplatten · 400 × 400 × 50 mm')}</td><td>{number.format(data.required.slabs)}</td><td>{number.format(data.available.slabs)}</td><td>{number.format(data.shortage.slabs)}</td></tr>
      <tr><td>{t('Ratchet straps', 'Spanngurte')}</td><td>{number.format(data.required.straps)}</td><td>{number.format(data.available.straps)}</td><td>{number.format(data.shortage.straps)}</td></tr>
    </tbody></table>}
    {demand && <div className="stock-demand" data-testid={`stock-demand-${venueId}`}>
      <h4>{t('Inventory requirements', 'Bestandsbedarf')}</h4>
      {demand.stock.rows.length ? <table><thead><tr><th>{t('Part / material', 'Bauteil / Material')}</th><th>{t('Variant', 'Variante')}</th><th>{t('Required', 'Benötigt')}</th><th>{t('Assigned', 'Zugeordnet')}</th><th>{t('In stock', 'Im Bestand')}</th><th>{t('Shortfall', 'Fehlend')}</th></tr></thead><tbody>
        {demand.stock.rows.map(row => <tr key={row.key} className={row.shortage ? 'shortage' : undefined}>
          <td>{row.name}</td><td>{row.variantLabel ?? '—'}</td><td>{number.format(row.required)}</td>
          <td>{row.assigned == null ? '—' : number.format(row.assigned)}</td><td>{row.available == null ? t('Uncounted', 'nicht gezählt') : number.format(row.available)}</td><td>{row.shortage ? number.format(row.shortage) : '—'}</td>
        </tr>)}
      </tbody></table> : <p className="muted">{t('No parts tracked in inventory.', 'Keine Bauteile mit Bestand.')}</p>}
      {warnings.length > 0 && <ul className="warning">{warnings.map(warning => <li key={`${warning.kind}:${warning.key}:${warning.scene?.id ?? ''}`}>
        {warning.scene ? `${warning.scene.name}: ` : ''}{warning.message}
      </li>)}</ul>}
    </div>}
  </details>;
}
