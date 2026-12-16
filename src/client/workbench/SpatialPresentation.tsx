import { useContext, useEffect, useRef, useState, type CSSProperties } from 'react';
import { readWorkspacePreference, writeWorkspacePreference } from '../editor/EditorDock.js';
import { canvasModeForWidth } from '../editor/useNarrowEditor.js';
import { ToolIcon } from '../editor/ToolIcon.js';
import { SpatialPreferenceScope } from './spatialPreferenceScope.js';
import { isTypingTarget } from '../keyboard.js';
import { dispatchCommand, type WorkbenchCommand } from './commands.js';

const DEFAULT_DOCK_WIDTH = 256;
const MIN_DOCK_WIDTH = 232;
const MAX_DOCK_WIDTH = 340;
const DEFAULT_SPLIT_SHARE = 55;
const MIN_SPLIT_SHARE = 30;
const MAX_SPLIT_SHARE = 70;
type SpatialEditor = 'scene' | 'venue' | 'part';
type SpatialViewport = 'plan' | 'stage';
type FocusKey = 'F' | 'J' | 'off';
type SplitLayout = { share: number; stacked: boolean };

function readSplitLayout(preference: string, enabled: boolean): SplitLayout {
  const saved = enabled ? readWorkspacePreference(preference) : null;
  if (saved === 'stacked') return { share: DEFAULT_SPLIT_SHARE, stacked: true };
  if (saved) {
    try {
      const { version, share, stacked } = JSON.parse(saved);
      if (version === 1 && typeof stacked === 'boolean' && Number.isInteger(share)
        && share >= MIN_SPLIT_SHARE && share <= MAX_SPLIT_SHARE) return { share, stacked };
    } catch { /* Older or invalid layouts fall back to the default. */ }
  }
  return { share: DEFAULT_SPLIT_SHARE, stacked: false };
}

/** Presentation state is scoped to the editor kind. Document content and canvases stay with the caller. */
export function useSpatialPresentation(enabled: boolean, kind: SpatialEditor) {
  const scope = useContext(SpatialPreferenceScope);
  const widthKey = `workbench-v3.${scope}.${kind}.dock-width`;
  const dockSideKey = `workbench-v3.${scope}.${kind}.dock-side-v1`;
  const densityKey = `workbench-v3.${scope}.density`;
  const focusKeyPreference = `workbench-v3.${scope}.${kind}.focus-key-v1`;
  const [dockWidth, setDockWidth] = useState(() => {
    const saved = enabled ? Number(readWorkspacePreference(widthKey)) : 0;
    return saved >= MIN_DOCK_WIDTH && saved <= MAX_DOCK_WIDTH ? saved : DEFAULT_DOCK_WIDTH;
  });
  const [dockOnLeft, setDockOnLeft] = useState(() =>
    enabled && kind !== 'part' && readWorkspacePreference(dockSideKey) === 'left',
  );
  const [comfortable, setComfortable] = useState(() => enabled && readWorkspacePreference(densityKey) === 'comfortable');
  const [focused, setFocused] = useState(false);
  const [focusKey, setFocusKey] = useState<FocusKey>(() => {
    const saved = enabled ? readWorkspacePreference(focusKeyPreference) : null;
    return saved === 'J' || saved === 'off' ? saved : 'F';
  });
  const restore = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement | SVGElement | null>(null);
  const pendingFrame = useRef(0);

  useEffect(() => {
    if (enabled) writeWorkspacePreference(widthKey, String(dockWidth));
  }, [enabled, widthKey, dockWidth]);
  useEffect(() => {
    if (enabled && kind !== 'part') writeWorkspacePreference(dockSideKey, dockOnLeft ? 'left' : 'right');
  }, [enabled, kind, dockSideKey, dockOnLeft]);
  useEffect(() => {
    if (enabled) writeWorkspacePreference(densityKey, comfortable ? 'comfortable' : 'compact');
  }, [enabled, comfortable]);
  useEffect(() => {
    if (enabled) writeWorkspacePreference(focusKeyPreference, focusKey);
  }, [enabled, focusKeyPreference, focusKey]);
  useEffect(() => () => cancelAnimationFrame(pendingFrame.current), []);

  function toggle() {
    if (!focused) {
      const active = document.activeElement;
      returnTo.current = active instanceof HTMLElement || active instanceof SVGElement
        ? active.closest('details')?.querySelector('summary') ?? active : null;
    }
    const target = focused ? returnTo.current : undefined;
    setFocused(!focused);
    cancelAnimationFrame(pendingFrame.current);
    pendingFrame.current = requestAnimationFrame(() => (target ?? restore.current)?.focus({ preventScroll: true }));
  }
  function reset() {
    if (focused) toggle();
    setDockWidth(DEFAULT_DOCK_WIDTH);
    setDockOnLeft(false);
    setComfortable(false);
  }
  const focusCommand: WorkbenchCommand = {
    id: 'focus-mode', label: focused ? 'Fokusmodus beenden' : 'Fokusmodus',
    shortcut: focusKey === 'off' ? undefined : `Alt+Shift+${focusKey}`, run: toggle,
  };
  function handleFocusKey(event: KeyboardEvent, blocked: boolean) {
    if (blocked || !enabled || focusKey === 'off' || event.repeat || !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey ||
      event.code !== `Key${focusKey}` || isTypingTarget(event.target)) return false;
    if (!dispatchCommand(focusCommand)) return false;
    event.preventDefault();
    return true;
  }

  return {
    focused, restore, toggle, reset, dockWidth, setDockWidth, dockOnLeft, setDockOnLeft, comfortable, setComfortable,
    focusKey, setFocusKey, focusCommand, handleFocusKey,
    attributes: enabled ? {
      'data-spatial': kind,
      'data-focus': focused || undefined,
      'data-density': comfortable ? 'comfortable' : undefined,
      'data-dock-side': dockOnLeft ? 'left' : undefined,
      style: { '--workbench-dock': `${dockWidth}px` } as CSSProperties,
    } : {},
  };
}
/** The 2D and 3D surfaces keep their hosts when a split changes direction. */
export function useSpatialSplit(enabled: boolean, kind: 'scene' | 'venue') {
  const scope = useContext(SpatialPreferenceScope);
  const preference = `workbench-v3.${scope}.${kind}.split`;
  const [{ share, stacked }, setLayout] = useState(() => readSplitLayout(preference, enabled));
  const [maximized, setMaximized] = useState<SpatialViewport>();
  useEffect(() => {
    if (enabled) writeWorkspacePreference(preference, JSON.stringify({ version: 1, share, stacked }));
  }, [enabled, preference, share, stacked]);

  const panes = `minmax(0, ${share}fr) minmax(0, ${100 - share}fr)`;
  return {
    share, stacked, maximized, setMaximized,
    setShare(next: number) { setLayout(current => ({ ...current, share: next })); },
    setStacked(next: boolean) { setLayout(current => ({ ...current, stacked: next })); },
    view(mode: SpatialViewport | 'split', narrow: boolean) {
      return mode === 'split' && maximized ? maximized : canvasModeForWidth(mode, narrow);
    },
    style: stacked
      ? { gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: panes }
      : { gridTemplateColumns: panes },
    reset() {
      setMaximized(undefined);
      setLayout({ share: DEFAULT_SPLIT_SHARE, stacked: false });
    },
  };
}

export function SpatialViewportToggle({ split, viewport, disabled = false }: {
  split: ReturnType<typeof useSpatialSplit>;
  viewport: SpatialViewport;
  disabled?: boolean;
}) {
  const maximized = split.maximized === viewport;
  const label = maximized ? 'Geteilte Ansicht wiederherstellen'
    : viewport === 'plan' ? 'Grundriss maximieren' : 'Raumsicht maximieren';
  return <button type="button" className="quiet" title={label} aria-label={label} disabled={disabled}
    onClick={() => split.setMaximized(maximized ? undefined : viewport)}>
    <ToolIcon name={maximized ? 'split' : 'expand'} />
  </button>;
}

export function SpatialSplitOptions({ split, visible, canStack }: {
  split: ReturnType<typeof useSpatialSplit>; visible: boolean; canStack: boolean;
}) {
  return <>
    {canStack && <label className="split-control" hidden={!visible}>
      Anordnung
      <select value={split.stacked ? 'stacked' : 'beside'} onChange={event => split.setStacked(event.target.value === 'stacked')}>
        <option value="beside">Nebeneinander</option>
        <option value="stacked">Übereinander</option>
      </select>
    </label>}
    <label className="split-control" hidden={!visible}>Aufteilung
      <input aria-label="Ansichten aufteilen" type="range" min={MIN_SPLIT_SHARE} max={MAX_SPLIT_SHARE} value={split.share}
        onChange={event => split.setShare(Number(event.target.value))} />
    </label>
  </>;
}

type Presentation = ReturnType<typeof useSpatialPresentation>;

export function SpatialViewOptions({ presentation, onReset, showWidth = true, canMoveDock = false, disabled = false }: {
  presentation: Presentation; onReset: () => void; showWidth?: boolean; canMoveDock?: boolean; disabled?: boolean;
}) {
  return <>
    <button type="button" disabled={disabled} onClick={() => dispatchCommand(presentation.focusCommand)}
      aria-keyshortcuts={presentation.focusCommand.shortcut}>
      {presentation.focusCommand.label}
    </button>
    <label className="split-control">Fokusmodus-Tastenkürzel
      <select value={presentation.focusKey} onChange={event => {
        const key = event.target.value;
        if (key === 'F' || key === 'J' || key === 'off') presentation.setFocusKey(key);
      }}>
        <option value="F">Alt+Umschalt+F</option>
        <option value="J">Alt+Umschalt+J</option>
        <option value="off">Aus</option>
      </select>
    </label>
    <button type="button" disabled={disabled} onClick={onReset}>Arbeitsbereich zurücksetzen</button>
    <label className="split-control"><input type="checkbox" checked={presentation.comfortable}
      onChange={event => presentation.setComfortable(event.target.checked)} /> Größere Bedienelemente</label>
    {showWidth && <label className="split-control">Breite der Seitenleiste
      <input type="range" min={MIN_DOCK_WIDTH} max={MAX_DOCK_WIDTH} value={presentation.dockWidth}
        onChange={event => presentation.setDockWidth(Number(event.target.value))} />
    </label>}
    {canMoveDock && <label className="split-control"><input type="checkbox" checked={presentation.dockOnLeft} disabled={disabled}
      onChange={event => presentation.setDockOnLeft(event.target.checked)} /> Seitenleiste links andocken</label>}
  </>;
}

export function SpatialFocusRestore({ presentation }: { presentation: Presentation }) {
  if (!presentation.focused) return null;
  return <button type="button" className="quiet focus-restore" ref={presentation.restore}
    onClick={() => dispatchCommand(presentation.focusCommand)}>Fokus beenden</button>;
}
