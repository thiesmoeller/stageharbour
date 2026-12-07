import { useState } from 'react';
import { drawingScaleSchema, paperSizeSchema, type DrawingScale, type PaperSize } from '../../shared/export.js';
import { getBlob } from '../api.js';
import { downloadBlob } from '../downloadBlob.js';
import { useLocale } from '../i18n.js';
import type { ProductionScene } from './sceneReview.js';

export function LocalConstructionPdf({ workspaceId, productionId, scenes }: {
  workspaceId: string; productionId: string; scenes: readonly ProductionScene[];
}) {
  const { t } = useLocale();
  const [selection, setSelection] = useState<string>();
  const [paper, setPaper] = useState<PaperSize>('A3');
  const [scale, setScale] = useState<DrawingScale>(50);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const selected = selection === 'all' && scenes.length > 1 ? undefined
    : scenes.find(scene => scene.id === selection) ?? scenes[0];

  if (!scenes.length) return <p>{t('Add a stage layout to download a construction PDF.', 'Füge ein Bühnenbild hinzu, um einen Konstruktionsplan als PDF herunterzuladen.')}</p>;

  async function download() {
    if (busy) return;
    setBusy(true);
    setError(false);
    const query = new URLSearchParams({ paper, scale: String(scale) });
    if (selected) query.set('sceneId', selected.id);
    try {
      const pdf = await getBlob(`/api/workspaces/${workspaceId}/productions/${productionId}/construction-pdf?${query}`);
      const name = (selected?.name ?? t('Construction package', 'Konstruktionspaket'))
        .replace(/[^\p{L}\p{N}\-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80);
      downloadBlob(pdf, `${name || 'StageHarbour'}-${paper}-1-${scale}.pdf`);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label={t('Construction PDF', 'Konstruktionsplan als PDF')}>
    <form className="document-actions" onSubmit={event => { event.preventDefault(); void download(); }}>
      {scenes.length > 1 && <label>{t('Stage layout', 'Bühnenbild')}
        <select value={selected?.id ?? 'all'} onChange={event => setSelection(event.target.value)} disabled={busy}>
          <option value="all">{t('All stage layouts', 'Alle Bühnenbilder')}</option>
          {scenes.map(scene => <option key={scene.id} value={scene.id}>{scene.name} · {scene.venueName}</option>)}
        </select>
      </label>}
      <label>{t('Paper size', 'Papierformat')}
        <select value={paper} onChange={event => setPaper(paperSizeSchema.parse(event.target.value))} disabled={busy}>
          {paperSizeSchema.options.map(size => <option key={size}>{size}</option>)}
        </select>
      </label>
      <label>{t('Drawing scale', 'Maßstab')}
        <select value={scale} onChange={event => setScale(drawingScaleSchema.parse(Number(event.target.value)))} disabled={busy}>
          {[25, 50, 100].map(value => <option key={value} value={value}>1:{value}</option>)}
        </select>
      </label>
      <button type="submit" aria-disabled={busy}>{busy ? t('Generating PDF…', 'PDF wird erstellt …') : t('Download PDF', 'PDF herunterladen')}</button>
    </form>
    {error && <p role="alert">{t('Could not generate the PDF. Try again.', 'Das PDF konnte nicht erstellt werden. Versuche es erneut.')}</p>}
    <p>{t('Print at actual size (100%) to keep the drawing scale.', 'Drucke in tatsächlicher Größe (100 %), damit der Maßstab erhalten bleibt.')}</p>
  </section>;
}
