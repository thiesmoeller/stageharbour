import { ToolIcon } from '../../editor/ToolIcon.js';
import { useLocale } from '../../i18n.js';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { PIE_INNER_RADIUS, PIE_ITEM_EXTENT, PIE_RING_RADIUS, pieSectorAt, pieWedgeCenter } from './pieMenu.js';
import {
  MODEL_TOOL_ICONS, MODEL_TOOLS, PIE_TOOL_LABELS, PIE_TOOLS, VIEW_TOOLS, type ModelToolId,
} from './tools.js';

type PieOpen = {
  x: number;
  y: number;
  /** Pointer still held — release selects the highlighted wedge. */
  marking: boolean;
  highlight: number | 'dead';
};

function pieItems(readOnly: boolean) {
  return PIE_TOOLS
    .filter(id => !readOnly || VIEW_TOOLS.includes(id))
    .map(id => MODEL_TOOLS.find(item => item.id === id)!);
}

/**
 * Ctrl/Cmd+right-click marking menu over the modelling canvas.
 * Plain right-drag still pans; this chord owns the gesture so OrbitControls never sees it.
 */
export function ToolPieMenu({ hostRef, tool, readOnly, onTool }: {
  hostRef: RefObject<HTMLElement | null>;
  tool: ModelToolId;
  readOnly: boolean;
  onTool: (tool: ModelToolId) => void;
}) {
  const { language, t } = useLocale();
  const translation = language === "en" ? 0 : 1;
  const menuId = useId();
  const [open, setOpen] = useState<PieOpen | undefined>();
  const openRef = useRef(open);
  openRef.current = open;
  const items = pieItems(readOnly);

  useEffect(() => {
    const node = hostRef.current;
    if (!(node instanceof HTMLElement)) return;
    const host: HTMLElement = node;

    function close() {
      setOpen(undefined);
    }

    function onDown(event: PointerEvent) {
      if (event.button !== 2 || !(event.ctrlKey || event.metaKey)) return;
      // Own the chord so the camera does not pan and the browser menu stays away.
      event.preventDefault();
      event.stopPropagation();
      const rect = host.getBoundingClientRect();
      setOpen({
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        marking: true,
        highlight: 'dead',
      });
      try { host.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    }

    function onMove(event: PointerEvent) {
      const state = openRef.current;
      if (!state?.marking) return;
      const list = pieItems(readOnly);
      const rect = host.getBoundingClientRect();
      const highlight = pieSectorAt(
        event.clientX - rect.left - state.x,
        event.clientY - rect.top - state.y,
        list.length,
      );
      if (highlight !== state.highlight) setOpen({ ...state, highlight });
    }

    function onUp(event: PointerEvent) {
      if (event.button !== 2) return;
      const state = openRef.current;
      if (!state?.marking) return;
      event.preventDefault();
      event.stopPropagation();
      try { host.releasePointerCapture(event.pointerId); } catch { /* already released */ }
      if (state.highlight === 'dead') {
        // Sticky: leave open for a left-click on a wedge.
        setOpen({ ...state, marking: false });
        return;
      }
      const chosen = pieItems(readOnly)[state.highlight];
      if (chosen) onTool(chosen.id);
      close();
    }

    function onContextMenu(event: MouseEvent) {
      if (event.ctrlKey || event.metaKey || openRef.current) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    function onKey(event: KeyboardEvent) {
      if (!openRef.current) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    }

    function onDocPointerDown(event: PointerEvent) {
      const state = openRef.current;
      if (!state || state.marking) return;
      const pie = host.querySelector('[data-testid="designer-tool-pie"]');
      if (pie && event.target instanceof Node && pie.contains(event.target)) return;
      close();
    }

    host.addEventListener('pointerdown', onDown, true);
    host.addEventListener('pointermove', onMove, true);
    host.addEventListener('pointerup', onUp, true);
    host.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDocPointerDown, true);
    return () => {
      host.removeEventListener('pointerdown', onDown, true);
      host.removeEventListener('pointermove', onMove, true);
      host.removeEventListener('pointerup', onUp, true);
      host.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDocPointerDown, true);
    };
  }, [hostRef, onTool, readOnly]);

  if (!open || !items.length) return null;

  const highlighted = open.highlight === 'dead' ? undefined : items[open.highlight];
  const size = (PIE_RING_RADIUS + PIE_ITEM_EXTENT) * 2;

  return <div
    className="model-tool-pie"
    data-testid="designer-tool-pie"
    id={menuId}
    role="menu"
    aria-label={t("Tools", "Werkzeuge")}
    style={{ left: open.x, top: open.y, width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2 }}
  >
    <div className="model-tool-pie-hub" aria-hidden="true" style={{ width: PIE_INNER_RADIUS * 2, height: PIE_INNER_RADIUS * 2 }}>
      <span className="model-tool-pie-hub-label">{highlighted ? highlighted.label : 'Esc'}</span>
    </div>
    {items.map((item, index) => {
      const { x, y } = pieWedgeCenter(index, items.length, PIE_RING_RADIUS);
      const active = item.id === tool;
      const hot = open.highlight === index;
      return <button
        key={item.id}
        type="button"
        role="menuitem"
        className={`model-tool-pie-item${active ? ' active' : ''}${hot ? ' hot' : ''}`}
        data-testid={`designer-pie-${item.id}`}
        style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }}
        title={`${item.label[translation]} (${item.keyLabel[translation]})`}
        aria-keyshortcuts={item.key === ' ' ? 'Space' : item.key.toUpperCase()}
        onClick={event => {
          event.stopPropagation();
          onTool(item.id);
          setOpen(undefined);
        }}
        onPointerEnter={() => setOpen(current => current && { ...current, highlight: index })}
      >
        <span className="model-tool-pie-icon" aria-hidden="true"><ToolIcon name={MODEL_TOOL_ICONS[item.id]} /></span>
        <span className="model-tool-pie-name">{(PIE_TOOL_LABELS[item.id] ?? item.label)[translation]}</span>
      </button>;
    })}
  </div>;
}
