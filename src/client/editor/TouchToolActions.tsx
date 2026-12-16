import { useLocale } from '../i18n.js';

export function TouchToolActions({ onCancel, onFinish, onRotate }: {
  onCancel: () => void;
  onFinish?: () => void;
  onRotate?: () => void;
}) {
  const { t } = useLocale();
  return <div className="touch-tool-actions">
    {onRotate && <button type="button" className="quiet" onClick={onRotate}>{t('Rotate 15°', '15° drehen')}</button>}
    {onFinish && <button type="button" onClick={onFinish}>{t('Finish', 'Fertig')}</button>}
    <button type="button" className="quiet" onClick={onCancel}>{t('Cancel', 'Abbrechen')}</button>
  </div>;
}

export function TouchPlanHelp() {
  const { t } = useLocale();
  return <>
    <p>{t('Tap to select. Move two fingers together to pan or pinch to zoom. Fit restores the whole plan.',
      'Zum Auswählen antippen. Mit zwei Fingern verschieben oder durch Spreizen und Zusammenziehen zoomen. „Passend“ zeigt den ganzen Plan.')}</p>
    <p>{t('Use Actions for the selection. Undo and Redo step through changes. Cancel stops the current tool.',
      'Unter „Aktionen“ findest du Befehle für die Auswahl. „Rückgängig“ und „Wiederholen“ gehen die Änderungen durch. „Abbrechen“ beendet das aktuelle Werkzeug.')}</p>
  </>;
}
