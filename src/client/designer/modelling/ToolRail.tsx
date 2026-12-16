import { useTouchControls } from '../../editor/useNarrowEditor.js';
import { ToolIcon } from '../../editor/ToolIcon.js';
import { useLocale } from '../../i18n.js';
import { MODEL_TOOL_ICONS, MODEL_TOOLS, VIEW_TOOLS, type ModelToolId } from './tools.js';

/** The modelling tools down the left edge of the canvas. */
export function ToolRail({ tool, onTool, readOnly, canUndo, canRedo, onUndo, onRedo }: {
  tool: ModelToolId; onTool: (tool: ModelToolId) => void; readOnly: boolean;
  canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void;
}) {
  const { language, t } = useLocale();
  const touch = useTouchControls();
  const translation = language === "en" ? 0 : 1;
  const railLabels: Partial<Record<ModelToolId, string>> = {
    select: t('Select', 'Auswahl'),
    move: t('Move', 'Bewegen'),
    pushpull: t('Push / Pull', 'Drück / Zieh'),
    rect: t('Rect.', 'Rechteck'),
    tape: t('Measure', 'Messen'),
    interact: t('Try out', 'Probe'),
  };
  return <nav className="model-tool-rail" aria-label={t("Tools", "Werkzeuge")} data-testid="designer-tool-rail">
    {MODEL_TOOLS.map(item => {
      const disabled = readOnly && !VIEW_TOOLS.includes(item.id);
      return <button key={item.id} type="button" className={item.id === tool ? 'model-tool active' : 'model-tool'} aria-pressed={item.id === tool}
        disabled={disabled} data-testid={`designer-tool-${item.id}`} aria-label={item.label[translation]} title={touch ? undefined : `${item.label[translation]} (${item.keyLabel[translation]}) – ${item.hint[translation]}`} aria-keyshortcuts={item.key === ' ' ? 'Space' : item.key.toUpperCase()}
        onClick={() => onTool(item.id)}>
        <span className="model-tool-icon" aria-hidden="true"><ToolIcon name={MODEL_TOOL_ICONS[item.id]} /></span>
        <span className="model-tool-label">{railLabels[item.id] ?? item.label[translation]}</span>
      </button>;
    })}
    {!touch && <>
      <span className="model-tool-gap" />
      <button type="button" className="model-tool" disabled={readOnly || !canUndo} data-testid="designer-undo" title={t("Undo (Ctrl+Z)", "Rückgängig (Strg+Z)")} aria-keyshortcuts="Control+Z" onClick={onUndo}>
        <span className="model-tool-icon" aria-hidden="true"><ToolIcon name="undo" /></span><span className="model-tool-label">{t("Undo", "Rückgängig")}</span>
      </button>
      <button type="button" className="model-tool" disabled={readOnly || !canRedo} data-testid="designer-redo" title={t("Redo (Ctrl+Shift+Z)", "Wiederholen (Strg+Umschalt+Z)")} aria-keyshortcuts="Control+Shift+Z" onClick={onRedo}>
        <span className="model-tool-icon" aria-hidden="true"><ToolIcon name="redo" /></span><span className="model-tool-label">{t("Redo", "Wiederholen")}</span>
      </button>
    </>}
  </nav>;
}
