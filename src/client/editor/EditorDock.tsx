import { useLocale } from '../i18n.js';
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { ToolIcon } from './ToolIcon.js';
import { SpatialPreferenceScope } from '../workbench/spatialPreferenceScope.js';
import { scopedStorageKey } from '../local/storageScope.js';
import { useNarrowEditor } from './useNarrowEditor.js';

type Panel = 'properties' | 'library' | 'lighting' | 'display';
const panelLabels = {
  properties: ['Properties', 'Eigenschaften'],
  library: ['Library', 'Bibliothek'],
  lighting: ['Lighting', 'Licht'],
  display: ['Display', 'Anzeige'],
} as const;
const icons = { properties: 'tray', library: 'library', lighting: 'light', display: 'settings' } as const;


export function readWorkspacePreference(key: string): string | null {
  try { return localStorage.getItem(scopedStorageKey(`stage-planner.editor.${key}`)); } catch { return null; }
}
export function writeWorkspacePreference(key: string, value: string) {
  try { localStorage.setItem(scopedStorageKey(`stage-planner.editor.${key}`), value); } catch { /* Private browsing may disable storage. */ }
}

/** One persistent dock per editor. Hidden panes stay mounted to retain unapplied inputs. */
export function useEditorDock(scope: 'scene' | 'venue' | 'workbench-v3' | 'workbench-v3-venue') {
  const accountScope = useContext(SpatialPreferenceScope);
  const preference = scope.startsWith('workbench-v3') ? `${scope}.${accountScope}` : scope;
  // An overlay obscures the drawing. Only the side-by-side dock should reopen automatically.
  const narrow = useNarrowEditor();
  const [overlay, setOverlay] = useState<Panel | null>(null);
  const [desktop, setDesktop] = useState<Panel | null>(() => {
    const saved = readWorkspacePreference(`${preference}.panel`);
    if (saved && Object.hasOwn(panelLabels, saved)) return saved as Panel;
    return saved !== 'closed' && scope.startsWith('workbench-v3') ? 'properties' : null;
  });
  const active = narrow ? overlay : desktop;
  const setActive = narrow ? setOverlay : setDesktop;
  const [pinned, setPinned] = useState(() => readWorkspacePreference(`${preference}.pinned`) === 'true');
  const [libraryVisited, setLibraryVisited] = useState(active === 'library');
  const [lightingHost, setLightingHost] = useState<HTMLDivElement | null>(null);
  const [propertiesHost, setPropertiesHost] = useState<HTMLDivElement | null>(null);
  const [displayHost, setDisplayHost] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!narrow) writeWorkspacePreference(`${preference}.panel`, active ?? 'closed');
    if (active === 'library') setLibraryVisited(true);
  }, [preference, active, narrow]);
  useEffect(() => { writeWorkspacePreference(`${preference}.pinned`, String(pinned)); }, [preference, pinned]);
  function setOpen(panel: Panel, value: SetStateAction<boolean>) {
    setActive(current => {
      const next = typeof value === 'function' ? value(current === panel) : value;
      return next ? panel : current === panel ? null : current;
    });
  }
  return { active, setActive, pinned, setPinned, libraryVisited, setOpen,
    lightingHost, setLightingHost, propertiesHost, setPropertiesHost, displayHost, setDisplayHost,
    closeAfterPlacement() { if (!pinned) setActive(null); },
  };
}

type Dock = ReturnType<typeof useEditorDock>;
export const EditorDockContext = createContext<Dock | null>(null);

/** Also works for standalone report previews, which have no editor dock. */
export function DockPortal({ panel, children }: { panel: 'lighting' | 'properties' | 'display'; children: ReactNode }) {
  const dock = useContext(EditorDockContext);
  if (!dock) return <>{children}</>;
  const host = panel === 'lighting' ? dock.lightingHost : panel === 'display' ? dock.displayHost : dock.propertiesHost;
  return host ? createPortal(children, host) : null;
}

export function EditorDock({ dock, properties, library, display, stageVisible, onShowStage, sideLibrary }: {
  dock: Dock; properties: ReactNode; library: ReactNode; display: ReactNode;
  stageVisible: boolean; onShowStage: () => void;
  sideLibrary?: { close: () => void };
}) {
  const { t, language } = useLocale();
  const label = (panel: Panel) => panelLabels[panel][language === "en" ? 0 : 1];
  const id = useId();
  const rail = useRef<HTMLElement>(null);
  const [sideLibraryVisited, setSideLibraryVisited] = useState(false);
  useEffect(() => { if (sideLibrary) setSideLibraryVisited(true); }, [!!sideLibrary]);
  function close() {
    const active = dock.active;
    dock.setActive(null);
    rail.current?.querySelector<HTMLButtonElement>(`[data-panel="${active}"]`)?.focus();
  }
  function closeLibrary() {
    sideLibrary?.close();
    rail.current?.querySelector<HTMLButtonElement>('[data-panel="library"]')?.focus();
  }
  const libraryVisible = !!sideLibrary || dock.active === 'library';
  const primaryVisible = !!dock.active && !(sideLibrary && dock.active === 'library');
  return <>
    <div className="editor-dock" hidden={!primaryVisible && !sideLibrary} data-side-library-only={!primaryVisible && !!sideLibrary || undefined}
      onKeyDown={event => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault(); event.stopPropagation(); close();
      }
    }}>
      <div className="dock-heading" hidden={!primaryVisible}>
        <h3>{dock.active ? label(dock.active) : t("Sidebar", "Seitenleiste")}</h3>
        <button type="button" className="quiet" aria-label={t("Pin sidebar", "Seitenleiste anheften")} title={t("Keep open after placement", "Nach dem Platzieren geöffnet lassen")}
          aria-pressed={dock.pinned} onClick={() => dock.setPinned(value => !value)}>{t("Pin", "Anheften")}</button>
        <button type="button" className="quiet" aria-label={t("Close sidebar", "Seitenleiste schließen")} onClick={close}>×</button>
      </div>
      <div id={`${id}-properties`} className="dock-pane" role="region" aria-label={label("properties")} hidden={dock.active !== 'properties'}>
        {properties}<div ref={dock.setPropertiesHost} />
      </div>
      <div id={`${id}-library`} className="dock-pane" role="region" aria-label={label("library")} hidden={!libraryVisible}
        data-side-library={!!sideLibrary || undefined} onKeyDown={event => {
          if (sideLibrary && event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault(); event.stopPropagation(); closeLibrary();
          }
        }}>
        {sideLibrary && <div className="dock-heading"><h3>{label("library")}</h3>
          <button type="button" className="quiet" aria-label={t("Close library", "Bibliothek schließen")} onClick={closeLibrary}>×</button>
        </div>}
        {(dock.libraryVisited || sideLibraryVisited || libraryVisible) && library}
      </div>
      <div id={`${id}-lighting`} className="dock-pane" role="region" aria-label={label("lighting")} hidden={dock.active !== 'lighting'}>
        {!stageVisible && <div className="dock-empty"><p>{t("Adjust lighting in the 3D view and preview it on stage.", "Licht in der Raumansicht einstellen und direkt auf der Bühne prüfen.")}</p><button type="button" onClick={onShowStage}>{t("Open 3D view", "Raumansicht öffnen")}</button></div>}
        <div ref={dock.setLightingHost} />
      </div>
      <div id={`${id}-display`} className="dock-pane" role="region" aria-label={label("display")} hidden={dock.active !== 'display'}>
        {display}<div ref={dock.setDisplayHost} />
      </div>
    </div>
    <nav ref={rail} className="panel-rail" aria-label={t("Sidebars", "Seitenleisten")}>
      {(Object.keys(panelLabels) as Panel[]).map(panel => <button key={panel} type="button" className="quiet" data-panel={panel}
        aria-label={panel === 'properties' ? `Details · ${label(panel)}` : label(panel)} title={label(panel)} aria-expanded={panel === 'library' ? libraryVisible : dock.active === panel}
        aria-controls={`${id}-${panel}`}
        onClick={() => panel === 'library' && sideLibrary ? closeLibrary() : dock.setOpen(panel, open => !open)}>
        <ToolIcon name={icons[panel]} /><span>{panel === 'properties' ? 'Details' : label(panel)}</span>
      </button>)}
    </nav>
  </>;
}
