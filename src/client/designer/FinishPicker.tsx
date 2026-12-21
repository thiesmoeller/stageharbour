import { useMemo, useState } from 'react';
import { RAL_PAINT_SWATCHES, ralHex, ralLabel } from '../../shared/ral.js';
import {
  DEFAULT_LIBRARY_SCALE_MM, SURFACE_ROTATIONS_DEG,
  type SurfaceFinish, type SurfaceRotationDeg,
} from '../../shared/surfaces.js';
import { MATERIAL_ASSET_BASE_URL } from '../../shared/assetHosts.js';
import { useLocale } from '../i18n.js';
import { MATERIAL_LIBRARY, libraryMaterial, toLibraryRef } from '../stage/materialLibrary.js';
import { SurfaceTextureImage, useSurfaceRegistry } from '../editor/SurfaceRegistryContext.js';

type FinishTab = 'library' | 'paint' | 'custom';

const CATEGORY_LABELS: Record<string, [string, string]> = {
  all: ['All', 'Alle'],
  wood: ['Wood', 'Holz'],
  metal: ['Metal', 'Metall'],
  stone: ['Stone', 'Stein'],
  concrete: ['Concrete', 'Beton'],
  brick: ['Brick', 'Ziegel'],
  tile: ['Tile', 'Fliesen'],
  fabric: ['Fabric', 'Stoff'],
  leather: ['Leather', 'Leder'],
  plaster: ['Plaster', 'Putz'],
  laminate: ['Laminate', 'Laminat'],
  paint: ['Paint', 'Farbe'],
  glass: ['Glass', 'Glas'],
  roofing: ['Roofing', 'Dach'],
  ground: ['Ground', 'Boden'],
};

function describeFinish(
  finish: SurfaceFinish | undefined,
  surfaces: ReadonlyArray<{ id: string; name: string }>,
  t: (en: string, de: string) => string,
  emptyLabel: string,
): { label: string; swatch?: string } {
  if (!finish) return { label: emptyLabel };
  if (finish.kind === 'paint') return { label: ralLabel(finish.ral), swatch: ralHex(finish.ral) ?? '#ffffff' };
  if (finish.kind === 'library') {
    const item = libraryMaterial(finish.ref);
    return { label: item?.label ?? finish.ref, swatch: item?.previewColor ?? '#c9cfd2' };
  }
  const custom = surfaces.find(entry => entry.id === finish.surfaceId);
  return { label: custom?.name ?? t('Custom surface', 'Eigene Oberfläche') };
}

export function FinishPicker({
  label,
  value,
  emptyLabel,
  disabled,
  onChange,
  testId,
}: {
  label: string;
  value: SurfaceFinish | undefined;
  emptyLabel?: string;
  disabled?: boolean;
  onChange: (next: SurfaceFinish | undefined) => void;
  testId?: string;
}) {
  const { t } = useLocale();
  const registry = useSurfaceRegistry();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<FinishTab>(() =>
    value?.kind === 'paint' ? 'paint' : value?.kind === 'registry' ? 'custom' : 'library',
  );
  const [category, setCategory] = useState<string>('all');
  const [query, setQuery] = useState('');

  const availableSurfaces = useMemo(
    () => registry.surfaces.filter(surface => !surface.archived),
    [registry.surfaces],
  );
  const categories = useMemo(() => {
    const set = new Set(MATERIAL_LIBRARY.map(item => item.category));
    return ['all', ...Object.keys(CATEGORY_LABELS).filter(key => key !== 'all' && set.has(key as never))];
  }, []);

  const filteredLibrary = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return MATERIAL_LIBRARY.filter(item => {
      if (category !== 'all' && item.category !== category) return false;
      if (!needle) return true;
      return item.label.toLowerCase().includes(needle)
        || item.category.toLowerCase().includes(needle)
        || (item.description?.toLowerCase().includes(needle) ?? false)
        || item.id.toLowerCase().includes(needle);
    });
  }, [category, query]);

  const fallbackLabel = emptyLabel ?? t('Default (stock material)', 'Standard (Stücklisten-Material)');
  const summary = describeFinish(value, availableSurfaces, t, fallbackLabel);

  return (
    <div className="finish-picker" data-testid={testId}>
      <div className="finish-picker-header">
        <span className="finish-picker-label">{label}</span>
        <div className="finish-picker-actions">
          <button
            type="button"
            className="quiet finish-picker-trigger"
            disabled={disabled}
            aria-expanded={open}
            onClick={() => setOpen(current => !current)}
          >
            {summary.swatch && <span className="finish-picker-dot" style={{ background: summary.swatch }} />}
            <span className="finish-picker-value">{summary.label}</span>
          </button>
          {value && !disabled && (
            <button
              type="button"
              className="quiet icon-button"
              title={t('Clear finish override', 'Oberfläche zurücksetzen')}
              aria-label={t('Clear finish override', 'Oberfläche zurücksetzen')}
              onClick={() => onChange(undefined)}
            >
              ×
            </button>
          )}
        </div>
      </div>

      {open && !disabled && (
        <div className="finish-picker-popover">
          <div className="segmented finish-picker-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'library'} aria-pressed={tab === 'library'} onClick={() => setTab('library')}>
              {t('Material library', 'Materialbibliothek')} ({MATERIAL_LIBRARY.length})
            </button>
            <button type="button" role="tab" aria-selected={tab === 'paint'} aria-pressed={tab === 'paint'} onClick={() => setTab('paint')}>
              RAL ({RAL_PAINT_SWATCHES.length})
            </button>
            {availableSurfaces.length > 0 && (
              <button type="button" role="tab" aria-selected={tab === 'custom'} aria-pressed={tab === 'custom'} onClick={() => setTab('custom')}>
                {t('Workspace', 'Eigene')} ({availableSurfaces.length})
              </button>
            )}
          </div>

          {tab === 'library' && (
            <div className="finish-picker-library">
              <div className="finish-picker-filters">
                <input
                  type="search"
                  className="finish-picker-search"
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                  placeholder={t('Search wood, metal, fabric…', 'Holz, Metall, Stoff suchen …')}
                />
                <select value={category} onChange={event => setCategory(event.target.value)} aria-label={t('Category', 'Kategorie')}>
                  {categories.map(cat => {
                    const pair = CATEGORY_LABELS[cat] ?? [cat, cat];
                    return <option key={cat} value={cat}>{t(pair[0], pair[1])}</option>;
                  })}
                </select>
              </div>
              <div className="finish-picker-grid">
                {filteredLibrary.map(item => {
                  const ref = toLibraryRef(item.id);
                  const active = value?.kind === 'library' && value.ref === ref;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`finish-tile${active ? ' active' : ''}`}
                      aria-pressed={active}
                      title={`${item.label} (${item.category})`}
                      onClick={() => onChange({
                        kind: 'library',
                        ref,
                        ...(value?.kind === 'library' && value.scaleMm ? { scaleMm: value.scaleMm } : {}),
                        ...(value?.kind === 'library' && value.rotationDeg ? { rotationDeg: value.rotationDeg } : {}),
                      })}
                    >
                      <span className="finish-tile-thumb" style={{ background: item.previewColor }}>
                        {item.thumbnail && (
                          <img src={`${MATERIAL_ASSET_BASE_URL}/${item.thumbnail}`} alt="" loading="lazy" />
                        )}
                      </span>
                      <span className="finish-tile-name">{item.label}</span>
                    </button>
                  );
                })}
                {filteredLibrary.length === 0 && (
                  <p className="muted">{t('No matching materials.', 'Keine passenden Materialien.')}</p>
                )}
              </div>
            </div>
          )}

          {tab === 'paint' && (
            <div className="finish-picker-swatches">
              {RAL_PAINT_SWATCHES.map(swatch => {
                const active = value?.kind === 'paint' && value.ral === swatch.code;
                return (
                  <button
                    key={swatch.code}
                    type="button"
                    className={`finish-swatch${active ? ' active' : ''}`}
                    aria-pressed={active}
                    title={ralLabel(swatch.code)}
                    onClick={() => onChange({ kind: 'paint', ral: swatch.code })}
                  >
                    <span className="finish-swatch-chip" style={{ background: swatch.hex }} />
                    <span className="finish-swatch-code">RAL {swatch.code}</span>
                  </button>
                );
              })}
            </div>
          )}

          {tab === 'custom' && (
            <div className="finish-picker-grid">
              {availableSurfaces.map(surface => {
                const active = value?.kind === 'registry' && value.surfaceId === surface.id;
                return (
                  <button
                    key={surface.id}
                    type="button"
                    className={`finish-tile${active ? ' active' : ''}`}
                    aria-pressed={active}
                    title={surface.name}
                    onClick={() => onChange({
                      kind: 'registry',
                      surfaceId: surface.id,
                      ...(value?.kind === 'registry' && value.scaleMm ? { scaleMm: value.scaleMm } : {}),
                      ...(value?.kind === 'registry' && value.rotationDeg ? { rotationDeg: value.rotationDeg } : {}),
                    })}
                  >
                    <span className="finish-tile-thumb">
                      {surface.definition.maps.baseColor ? (
                        <SurfaceTextureImage workspaceId={registry.workspaceId} fileId={surface.definition.maps.baseColor} alt="" loading="lazy" />
                      ) : null}
                    </span>
                    <span className="finish-tile-name">{surface.name}</span>
                  </button>
                );
              })}
            </div>
          )}

          {(value?.kind === 'library' || value?.kind === 'registry') && (
            <div className="finish-picker-tuning">
              <label>
                {t('Scale (mm)', 'Mustergröße (mm)')}
                <input
                  type="number"
                  min={50}
                  max={20000}
                  step={50}
                  value={value.scaleMm ?? DEFAULT_LIBRARY_SCALE_MM}
                  onChange={event => {
                    const num = Number(event.target.value);
                    if (Number.isFinite(num) && num >= 50 && num <= 20000) {
                      onChange({ ...value, scaleMm: num });
                    }
                  }}
                />
              </label>
              <label>
                {t('Rotation', 'Ausrichtung')}
                <select
                  value={value.rotationDeg ?? 0}
                  onChange={event => onChange({ ...value, rotationDeg: Number(event.target.value) as SurfaceRotationDeg })}
                >
                  {SURFACE_ROTATIONS_DEG.map(deg => <option key={deg} value={deg}>{deg}°</option>)}
                </select>
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
