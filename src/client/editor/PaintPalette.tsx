import { useState, type FormEvent } from 'react';
import { RAL_PAINT_SWATCHES, ralHex, ralLabel } from '../../shared/ral.js';
import {
  DEFAULT_LIBRARY_SCALE_MM, SURFACE_ROTATIONS_DEG,
  type SurfaceFinish, type SurfaceRotationDeg,
} from '../../shared/surfaces.js';
import {
  createSurfaceSchema, surfaceFileResultSchema, surfaceRecordSchema,
  type SurfaceRecord,
} from '../../shared/surfaceRegistry.js';
import { ApiError, request, upload } from '../api.js';
import { useLocale } from '../i18n.js';
import { MATERIAL_LIBRARY, libraryMaterial, toLibraryRef } from '../stage/materialLibrary.js';
import { SurfaceTextureImage, useSurfaceRegistry, useSurfaceTextureSrc } from './SurfaceRegistryContext.js';

const TEXTURED_CATEGORIES = new Set([
  'wood', 'stone', 'brick', 'tile', 'concrete', 'laminate', 'metal', 'fabric', 'leather', 'roofing', 'ground', 'glass',
]);
const libraryItems = MATERIAL_LIBRARY.filter(item => TEXTURED_CATEGORIES.has(item.category));

const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp';
const ROLL_PRESETS = [
  { label: 'Euro-Rolle (530 mm)', widthMm: 530, heightMm: 530 },
  { label: '1 m × 1 m', widthMm: 1000, heightMm: 1000 },
  { label: '2 m × 2 m', widthMm: 2000, heightMm: 2000 },
] as const;

type PaletteTab = 'tapeten' | 'paint' | 'library' | 'erase';

function brushSummary(
  finish: SurfaceFinish | undefined,
  surfaces: readonly SurfaceRecord[],
  t: (en: string, de: string) => string,
): { label: string; swatch?: string; thumbUrl?: string } {
  if (!finish) return { label: t('Default (clear finish)', 'Standard (Oberfläche entfernen)') };
  if (finish.kind === 'paint') {
    return { label: ralLabel(finish.ral), swatch: ralHex(finish.ral) ?? '#ffffff' };
  }
  if (finish.kind === 'library') {
    const item = libraryMaterial(finish.ref);
    return { label: item?.label ?? finish.ref, swatch: item?.previewColor ?? '#c9cfd2' };
  }
  const record = surfaces.find(entry => entry.id === finish.surfaceId);
  return { label: record?.name ?? t('Custom surface', 'Eigene Oberfläche') };
}

export function PaintPalette({
  brush,
  status,
  onBrushChange,
  onClose,
}: {
  brush: SurfaceFinish | undefined;
  status?: string;
  onBrushChange: (next: SurfaceFinish | undefined) => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const registry = useSurfaceRegistry();
  const availableSurfaces = registry.surfaces.filter(surface => !surface.archived);
  const [tab, setTab] = useState<PaletteTab>(() => {
    if (!brush) return 'erase';
    if (brush.kind === 'registry') return 'tapeten';
    if (brush.kind === 'library') return 'library';
    return 'paint';
  });
  const [libraryQuery, setLibraryQuery] = useState('');
  const [librarySource, setLibrarySource] = useState<'all' | 'pascal' | 'polyhaven'>('all');
  const [uploading, setUploading] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [tileWidthMm, setTileWidthMm] = useState(530);
  const [tileHeightMm, setTileHeightMm] = useState(530);

  const summary = brushSummary(brush, registry.surfaces, t);
  const selectedRegistry = brush?.kind === 'registry'
    ? registry.surfaces.find(surface => surface.id === brush.surfaceId)
    : undefined;
  const thumbUrl = useSurfaceTextureSrc(registry.workspaceId, selectedRegistry?.definition.maps.baseColor);

  const filteredLibrary = libraryItems.filter(item => {
    const source = item.source ?? 'pascal';
    if (librarySource !== 'all' && source !== librarySource) return false;
    const query = libraryQuery.trim().toLowerCase();
    return !query || `${item.label} ${item.category} ${item.id}`.toLowerCase().includes(query);
  });

  async function uploadWallpaper(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const file = form.get('image');
    if (!(file instanceof File) || !file.size) return;
    const nameRaw = String(form.get('name') ?? '').trim();
    const name = nameRaw || file.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'Tapete';
    setUploading(true);
    setUploadError('');
    try {
      const uploaded = surfaceFileResultSchema.parse(
        await upload(`/api/workspaces/${registry.workspaceId}/surfaces/files`, file),
      );
      const scope = registry.productionId ? 'production' : 'workspace';
      const payload = createSurfaceSchema.parse({
        scope,
        productionId: scope === 'production' ? registry.productionId : undefined,
        name,
        description: '',
        definition: {
          workflow: 'metallic-roughness',
          tileWidthMm: Math.max(10, tileWidthMm),
          tileHeightMm: Math.max(10, tileHeightMm),
          maps: { baseColor: uploaded.fileId },
          baseColorFactor: '#ffffff',
          roughnessFactor: 0.9,
          metallicFactor: 0,
          normalScale: 1,
          displacementScaleMm: 0,
          normalConvention: 'opengl',
        },
      });
      const created = surfaceRecordSchema.parse(
        await request(`/api/workspaces/${registry.workspaceId}/surfaces`, payload),
      );
      formElement.reset();
      setUploadOpen(false);
      registry.reload();
      onBrushChange({ kind: 'registry', surfaceId: created.id, rotationDeg: 0 });
      setTab('tapeten');
    } catch (caught) {
      setUploadError(caught instanceof ApiError ? caught.message : t('Upload failed.', 'Hochladen fehlgeschlagen.'));
    } finally {
      setUploading(false);
    }
  }

  return <aside className="paint-palette" data-testid="paint-palette" aria-label={t('Material & Wallpaper Painter', 'Material- & Tapeten-Pinsel')}>
    <div className="paint-palette-header">
      <div className="paint-brush-preview">
        {thumbUrl
          ? <img className="paint-brush-swatch" src={thumbUrl} alt="" />
          : <span className="paint-brush-swatch" style={{ background: summary.swatch ?? 'repeating-linear-gradient(45deg, #e5e8e6 0 4px, #ffffff 4px 8px)' }} />}
        <div className="paint-brush-meta">
          <strong>{t('Paint & Wallpaper', 'Material & Tapete')}</strong>
          <span>{summary.label}</span>
        </div>
      </div>
      <button type="button" className="quiet" onClick={onClose} aria-label={t('Close painter (Esc)', 'Pinsel schließen (Esc)')} title={t('Close (Esc)', 'Schließen (Esc)')}>×</button>
    </div>

    <div className="paint-palette-tabs" role="tablist" aria-label={t('Material source', 'Materialquelle')}>
      <button type="button" role="tab" aria-selected={tab === 'tapeten'} className={tab === 'tapeten' ? 'is-active' : ''} onClick={() => setTab('tapeten')}>{t('Wallpapers', 'Tapeten')}</button>
      <button type="button" role="tab" aria-selected={tab === 'paint'} className={tab === 'paint' ? 'is-active' : ''} onClick={() => setTab('paint')}>{t('RAL', 'RAL')}</button>
      <button type="button" role="tab" aria-selected={tab === 'library'} className={tab === 'library' ? 'is-active' : ''} onClick={() => setTab('library')}>{t('Library', 'Bibliothek')}</button>
      <button type="button" role="tab" aria-selected={tab === 'erase'} className={tab === 'erase' ? 'is-active' : ''} onClick={() => { setTab('erase'); onBrushChange(undefined); }}>{t('Clear', 'Standard')}</button>
    </div>

    {tab === 'tapeten' && <div className="paint-palette-body">
      <div className="paint-tapeten-actions">
        <button type="button" className="quiet" onClick={() => setUploadOpen(open => !open)}>
          {uploadOpen ? t('Cancel upload', 'Abbrechen') : t('+ Upload wallpaper', '+ Tapete hochladen')}
        </button>
      </div>
      {uploadOpen && <form className="paint-upload-form" onSubmit={event => void uploadWallpaper(event)}>
        <label>{t('Name', 'Name')}<input name="name" type="text" maxLength={120} placeholder={t('e.g. Floral wallpaper', 'z. B. Blumentapete')} /></label>
        <label>{t('Image (PNG/JPG/WebP)', 'Bild (PNG/JPG/WebP)')}<input name="image" type="file" accept={IMAGE_ACCEPT} required /></label>
        <div className="paint-roll-presets">
          {ROLL_PRESETS.map(preset => (
            <button key={preset.label} type="button" className="quiet"
              onClick={() => { setTileWidthMm(preset.widthMm); setTileHeightMm(preset.heightMm); }}>
              {preset.label}
            </button>
          ))}
        </div>
        <div className="paint-tile-inputs">
          <label>{t('Tile W (mm)', 'Kachel B (mm)')}<input type="number" min={10} max={100000} value={tileWidthMm} onChange={e => setTileWidthMm(Number(e.target.value) || 530)} /></label>
          <label>{t('Tile H (mm)', 'Kachel H (mm)')}<input type="number" min={10} max={100000} value={tileHeightMm} onChange={e => setTileHeightMm(Number(e.target.value) || 530)} /></label>
        </div>
        {uploadError && <p className="error" role="alert">{uploadError}</p>}
        <button type="submit" disabled={uploading}>{uploading ? t('Uploading…', 'Lädt hoch …') : t('Save & equip', 'Speichern & nutzen')}</button>
      </form>}
      {availableSurfaces.length === 0 && !uploadOpen && (
        <p className="muted">{t('No custom wallpapers yet. Upload a PNG/JPG/WebP image above to paint it directly onto walls and parts.', 'Noch keine eigenen Tapeten. Lade oben ein Bild hoch, um Wände und Bauteile direkt zu tapezieren.')}</p>
      )}
      {availableSurfaces.length > 0 && <div className="paint-surface-grid">
        {availableSurfaces.map(surface => {
          const active = brush?.kind === 'registry' && brush.surfaceId === surface.id;
          return <button key={surface.id} type="button"
            className={`paint-surface-card${active ? ' is-selected' : ''}`}
            aria-pressed={active}
            onClick={() => onBrushChange({
              kind: 'registry',
              surfaceId: surface.id,
              scaleMm: surface.definition.tileWidthMm,
              rotationDeg: brush && 'rotationDeg' in brush ? brush.rotationDeg : 0,
            })}>
            <SurfaceTextureImage workspaceId={registry.workspaceId} fileId={surface.definition.maps.baseColor} loading="lazy" />
            <span>{surface.name}</span>
          </button>;
        })}
      </div>}
    </div>}

    {tab === 'paint' && <div className="paint-palette-body">
      <div className="ral-swatches" role="listbox" aria-label={t('RAL wall paint', 'RAL-Wandfarbe')}>
        {RAL_PAINT_SWATCHES.map(swatch => {
          const active = brush?.kind === 'paint' && brush.ral === swatch.code;
          return <button key={swatch.code} type="button" role="option"
            className={`ral-swatch${active ? ' is-selected' : ''}`}
            aria-selected={active}
            title={ralLabel(swatch.code)}
            style={{ background: swatch.hex }}
            onClick={() => onBrushChange({ kind: 'paint', ral: swatch.code })} />;
        })}
      </div>
    </div>}

    {tab === 'library' && <div className="paint-palette-body">
      <input type="search" className="paint-search" value={libraryQuery}
        onChange={event => setLibraryQuery(event.target.value)}
        placeholder={t('Filter materials…', 'Material filtern …')}
        aria-label={t('Filter materials', 'Material filtern')} />
      <label>
        {t('Source', 'Quelle')}
        <select value={librarySource} onChange={event => setLibrarySource(event.target.value as typeof librarySource)}
          aria-label={t('Material source', 'Materialquelle')}>
          <option value="all">{t('All libraries', 'Alle Bibliotheken')}</option>
          <option value="pascal">{t('Pascal library', 'Pascal-Bibliothek')}</option>
          <option value="polyhaven">{t('Poly Haven (CC0)', 'Poly Haven (CC0)')}</option>
        </select>
      </label>
      <div className="paint-library-list">
        {filteredLibrary.map(item => {
          const ref = toLibraryRef(item.id);
          const active = brush?.kind === 'library' && brush.ref === ref;
          return <button key={item.id} type="button"
            className={`paint-library-item${active ? ' is-selected' : ''}`}
            aria-pressed={active}
            onClick={() => onBrushChange({
              kind: 'library',
              ref,
              scaleMm: item.tileWidthMm ?? (brush?.kind === 'library' ? brush.scaleMm : DEFAULT_LIBRARY_SCALE_MM),
              rotationDeg: brush && 'rotationDeg' in brush ? brush.rotationDeg : 0,
            })}>
            <span className="paint-library-dot" style={{ background: item.previewColor }} />
            <span>{item.label}</span>
          </button>;
        })}
      </div>
    </div>}

    {tab === 'erase' && <div className="paint-palette-body">
      <p className="muted">{t('Click any face in 3D to remove its finish and restore the raw stock material.', 'Klicke eine Fläche in 3D an, um die Oberfläche zu entfernen und das Grundmaterial wiederherzustellen.')}</p>
    </div>}

    {brush && brush.kind !== 'paint' && <div className="paint-texture-controls">
      <label>
        {t('Pattern (mm)', 'Muster (mm)')}
        <input type="number" min={50} max={20000} step={50}
          value={brush.scaleMm ?? (selectedRegistry?.definition.tileWidthMm ?? DEFAULT_LIBRARY_SCALE_MM)}
          onChange={event => {
            const value = Number(event.target.value);
            if (!Number.isFinite(value) || value < 10) return;
            onBrushChange({ ...brush, scaleMm: value });
          }} />
      </label>
      <label>
        {t('Rotation', 'Drehung')}
        <select value={brush.rotationDeg ?? 0}
          onChange={event => onBrushChange({ ...brush, rotationDeg: Number(event.target.value) as SurfaceRotationDeg })}>
          {SURFACE_ROTATIONS_DEG.map(deg => <option key={deg} value={deg}>{deg}°</option>)}
        </select>
      </label>
    </div>}

    <div className="paint-palette-footer">
      {status ? <span className="paint-status">{status}</span> : null}
      <span className="muted">{t('Click: face · Shift: all same parts · Alt: eyedropper · Esc: done', 'Klick: Fläche · Shift: gleiche Bauteile · Alt: Pipette · Esc: fertig')}</span>
    </div>
  </aside>;
}
