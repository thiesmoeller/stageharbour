import { useLocale } from '../i18n.js';
import { ToolIcon } from './ToolIcon.js';
import { useTouchControls } from './useNarrowEditor.js';

type HistoryProps = {
  scope?: 'venue' | 'studio';
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
};

/** Each editor owns its history. The buttons and their input hints are shared. */
export function HistoryButtons({ scope, canUndo, canRedo, onUndo, onRedo }: HistoryProps) {
  const { t } = useLocale();
  const touch = useTouchControls();
  const studio = scope === 'studio';
  const undo = t('Undo', 'Rückgängig');
  const redo = t('Redo', 'Wiederholen');
  return <div className={studio ? 'studio-history' : 'document-history'} role="group"
    aria-label={t('Document history', 'Dokumentverlauf')} data-touch={touch || undefined}>
    <button type="button" className={studio ? 'studio-icon' : 'quiet'} disabled={!canUndo} onClick={onUndo}
      title={touch ? undefined : t('Undo (Ctrl+Z)', 'Rückgängig (Strg+Z)')}
      aria-label={scope === 'venue' ? t('Undo venue', 'Spielstätte rückgängig') : undo}>
      <ToolIcon name="undo" />{touch && <span>{undo}</span>}
    </button>
    <button type="button" className={studio ? 'studio-icon' : 'quiet'} disabled={!canRedo} onClick={onRedo}
      title={touch ? undefined : t('Redo (Ctrl+Shift+Z)', 'Wiederholen (Strg+Umschalt+Z)')}
      aria-label={scope === 'venue' ? t('Redo venue', 'Spielstätte wiederholen') : redo}>
      <ToolIcon name="redo" />{touch && <span>{redo}</span>}
    </button>
  </div>;
}
