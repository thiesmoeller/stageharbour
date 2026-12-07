import { useLocale } from '../i18n.js';
export function ClipboardPanel({ selection, canPaste, busy, readOnly, onCopy, onCut, onPaste }: {
  selection: { id: string }[]; canPaste: boolean; busy: boolean; readOnly: boolean;
  onCopy: () => void; onCut: () => void; onPaste: () => void;
}) {
  const { t } = useLocale();
  const canCopy = selection.length > 0;
  return <div className="clipboard-panel">
    <h3>{t("Clipboard", "Zwischenablage")}</h3>
    <p className="muted">{t("Drag on the plan to select several objects · Hold Shift to extend the current selection", "Auf freiem Plan ziehen für Mehrfachauswahl · Shift hält die bisherige Auswahl")}
      {selection.length > 0 && t(` · ${selection.length} selected`, ` · ${selection.length} ausgewählt`)}.</p>
    {!readOnly && <div className="form-actions">
      <button type="button" disabled={busy || !canCopy} onClick={onCopy}>{t("Copy", "Kopieren")}</button>
      <button type="button" disabled={busy || !canCopy} onClick={onCut}>{t("Cut", "Ausschneiden")}</button>
      <button type="button" disabled={busy || !canPaste} onClick={onPaste}>{t("Paste", "Einfügen")}</button>
    </div>}
  </div>;
}
