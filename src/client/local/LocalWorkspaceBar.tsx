import { useLocale } from '../i18n.js';
import { useRef, useState } from 'react';
import { askConfirm } from '../ConfirmDialog.js';
import { getLocalStore } from './boot.js';
import { loadWorkspaceFromDisk, saveWorkspaceToDisk } from './fileBackup.js';
import { localCapabilities } from './mode.js';
export function LocalWorkspaceBar() {
  const { t } = useLocale();
  const handleRef = useRef<FileSystemFileHandle | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!localCapabilities.local) return null;

  async function save() {
    setBusy(true);
    setError('');
    try {
      const store = getLocalStore();
      await store.refresh?.();
      const handle = await saveWorkspaceToDisk(store.getSnapshot(), handleRef.current);
      handleRef.current = handle;
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setError(cause instanceof Error ? cause.message : t("Save failed.", "Speichern fehlgeschlagen."));
    } finally {
      setBusy(false);
    }
  }

  async function load() {
    const ok = await askConfirm({
      title: t("Load workspace?", "Arbeitsbereich laden?"),
      message: t("The file will replace your local workspace. Unsaved changes will be lost.", "Der aktuelle lokale Stand wird durch die Datei ersetzt. Ungespeicherte Änderungen gehen verloren."),
      confirmLabel: t("Load file", "Datei laden"),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      const snapshot = await loadWorkspaceFromDisk();
      await getLocalStore().replaceSnapshot(snapshot);
      window.location.reload();
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setError(cause instanceof Error ? cause.message : t("Could not load the workspace.", "Laden fehlgeschlagen."));
      setBusy(false);
    }
  }

  async function reset() {
    const ok = await askConfirm({
      title: t("Reset sample workspace?", "Auf Beispiel zurücksetzen?"),
      message: t("The sample workspace will replace your local workspace. This cannot be undone.", "Der lokale Arbeitsbereich wird gelöscht und durch die Beispiel-Theatergruppe ersetzt. Das lässt sich nicht rückgängig machen."),
      confirmLabel: t("Reset", "Zurücksetzen"),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      await getLocalStore().resetToSeed();
      window.location.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Reset failed.", "Zurücksetzen fehlgeschlagen."));
      setBusy(false);
    }
  }

  return <details className="local-workspace-bar">
    <summary>{t("Local workspace", "Lokaler Arbeitsbereich")}</summary>
    <p className="local-workspace-note">{t("Stored on this device. Save a workspace file to back it up.", "Auf diesem Gerät gespeichert. Sichern Sie den Arbeitsbereich als Datei.")}</p>
    <div className="local-workspace-actions">
      <button type="button" className="quiet" disabled={busy} onClick={() => void save()}>{t("Save workspace…", "Arbeitsbereich speichern…")}</button>
      <button type="button" className="quiet" disabled={busy} onClick={() => void load()}>{t("Load workspace…", "Arbeitsbereich laden…")}</button>
      <button type="button" className="quiet" disabled={busy} onClick={() => void reset()}>{t("Reset sample workspace", "Auf Beispiel zurücksetzen")}</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </details>;
}
