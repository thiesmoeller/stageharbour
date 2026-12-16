import { useLocale } from '../i18n.js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createDocumentMemory, DocumentMemoryScope } from './documentMemory.js';
import { createPortal } from 'react-dom';
import { workspaceHash, type WorkspaceLocation } from '../workspaceRoutes.js';
import { dispatchCommand, type WorkbenchCommand } from './commands.js';

function documentKey(location: WorkspaceLocation) {
  if (!('workbench' in location && location.workbench)) return;
  if (location.section === 'plans') {
    if (location.sceneId) return `scene:${JSON.stringify([location.productionId, location.sceneId])}`;
    if (location.page === 'adaptations') return `comparison:${location.productionId}`;
  }
  if (location.section === 'venues' && location.venueId) return `venue:${location.venueId}`;
  if (location.section === 'designer' && location.partId) return `part:${location.partId}`;
}

function documentHome(location: WorkspaceLocation): WorkspaceLocation {
  if (location.section === 'plans' && 'workbench' in location) {
    return { section: 'plans', workbench: true, productionId: location.productionId };
  }
  if (location.section === 'venues') return { section: 'venues', workbench: true };
  if (location.section === 'designer' && location.fromStock) return { section: 'bestand', tab: 'parts', workbench: true };
  return { section: 'designer', workbench: true };
}

type DocumentInfo = { name: string; scope: string; readOnly: boolean; saving: boolean };
type OpenDocument = DocumentInfo & { key: string; location: WorkspaceLocation };
const DocumentReport = createContext<((info: DocumentInfo) => void) | undefined>(undefined);
export const DocumentCommands = createContext<WorkbenchCommand[]>([]);

/** Publish display state from the active document owner after it has resolved its data. */
export function useDocumentTab(name: string | undefined, scope: string, readOnly: boolean, saving = false) {
  const report = useContext(DocumentReport);
  useEffect(() => {
    if (name) report?.({ name, scope, readOnly, saving });
  }, [report, name, scope, readOnly, saving]);
}

export function DocumentTabs({ location, dirty, navigate, children }: {
  location: WorkspaceLocation;
  dirty: boolean;
  navigate: (next: WorkspaceLocation, ready: () => boolean) => Promise<boolean>;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const [documents, setDocuments] = useState<OpenDocument[]>([]);
  const [retained] = useState(createDocumentMemory);
  const strip = useRef<HTMLElement>(null);
  const focusAfterClose = useRef(false);
  const active = documentKey(location);
  const memory = useMemo(() => active ? retained.visit(active) : undefined, [active, retained]);
  const activeDocument = documents.find(document => document.key === active);
  const saving = useRef(false);
  saving.current = !!activeDocument?.saving;
  const ready = () => !saving.current;
  const visible = 'workbench' in location && location.workbench;
  const report = useCallback((info: DocumentInfo) => {
    if (!active) return;
    const entry = { ...info, key: active, location };
    setDocuments(current => {
      const existing = current.find(document => document.key === active);
      if (!existing) return [...current, entry];
      if (existing.name === info.name && existing.scope === info.scope && existing.readOnly === info.readOnly
        && existing.saving === info.saving && workspaceHash(existing.location) === workspaceHash(location)) return current;
      return current.map(document => document.key === active ? entry : document);
    });
  }, [active, location]);

  useEffect(() => {
    const scroller = strip.current?.getClientRects().length ? strip.current : undefined;
    const current = scroller?.querySelector<HTMLButtonElement>('[aria-current="page"]');
    const bounds = current?.parentElement?.getBoundingClientRect();
    if (bounds && scroller) {
      const viewport = scroller.getBoundingClientRect();
      if (bounds.left < viewport.left) scroller.scrollLeft += bounds.left - viewport.left;
      if (bounds.right > viewport.right) scroller.scrollLeft += bounds.right - viewport.right;
    }
    if (!focusAfterClose.current) return;
    focusAfterClose.current = false;
    (current ?? scroller?.querySelector<HTMLButtonElement>('.document-tab')
      ?? document.querySelector<HTMLElement>('.workbench-navigation a, .command-palette-trigger'))
      ?.focus({ preventScroll: true });
  }, [active, documents]);

  async function close(entry: OpenDocument) {
    if (entry.key === active) {
      if (activeDocument?.saving) return;
      const neighbor = documents[documents.indexOf(entry) + 1] ?? documents[documents.indexOf(entry) - 1];
      if (!await navigate(neighbor?.location ?? documentHome(entry.location), ready)) return;
    }
    retained.close(entry.key);
    focusAfterClose.current = true;
    setDocuments(current => current.filter(document => document.key !== entry.key));
  }

  const slot = visible && document.getElementById('document-tabs-slot');
  const switchBlocked = () => ready() ? undefined : t("Saving…", "Speichern läuft");
  const tabs = documents.map(entry => {
    const selected = entry.key === active;
    return {
      entry, selected,
      activate: {
        id: `tab-open:${entry.key}`, label: t(`Switch to · ${entry.name}`, `Wechseln · ${entry.name}`), keywords: entry.scope,
        unavailable: () => selected ? undefined : switchBlocked(),
        run: () => { if (!selected) void navigate(entry.location, ready); },
      },
      close: {
        id: `tab-close:${entry.key}`, label: t(`Close document · ${entry.name}`, `Dokument schließen · ${entry.name}`),
        unavailable: () => selected ? switchBlocked() : undefined,
        run: () => void close(entry),
      },
    };
  });
  const currentIndex = tabs.findIndex(tab => tab.selected);
  const adjacentCommands: WorkbenchCommand[] = currentIndex >= 0 && tabs.length > 1 ? [
    { ...tabs[(currentIndex + tabs.length - 1) % tabs.length]!.activate, id: 'tab-previous', label: t("Previous document", "Vorheriges Dokument") },
    { ...tabs[(currentIndex + 1) % tabs.length]!.activate, id: 'tab-next', label: t("Next document", "Nächstes Dokument") },
  ] : [];
  const commands = visible ? [...tabs.flatMap(tab => tab.selected ? [tab.close] : [tab.activate, tab.close]), ...adjacentCommands] : [];

  return <DocumentReport value={active ? report : undefined}><DocumentCommands value={commands}>
    <DocumentMemoryScope value={memory}>{children}</DocumentMemoryScope>
    {slot && documents.length > 0 && createPortal(<nav className="document-tabs" aria-label={t("Open documents", "Offene Dokumente")} ref={strip}>
      <ul>{tabs.map(({ entry, selected, activate, close }) => {
        const status = selected && entry.saving ? t("Saving", "Speichert") : selected && dirty ? t("Unsaved", "Ungespeichert") : entry.readOnly ? t("Read only", "Nur Ansicht") : '';
        return <li key={entry.key}>
          <button type="button" className="document-tab quiet" aria-current={selected ? 'page' : undefined} disabled={!!activate.unavailable()}
            title={`${entry.name} · ${entry.scope}${status ? ` · ${status}` : ''}`}
            onClick={() => dispatchCommand(activate)}>
            <span>{entry.name}</span><small>{entry.scope}{status && ` · ${status}`}</small>
          </button>
          <button type="button" className="quiet" aria-label={t(`Close ${entry.name}`, `${entry.name} schließen`)} disabled={!!close.unavailable()}
            onClick={() => dispatchCommand(close)}>×</button>
        </li>;
      })}</ul>
    </nav>, slot)}
  </DocumentCommands></DocumentReport>;
}
