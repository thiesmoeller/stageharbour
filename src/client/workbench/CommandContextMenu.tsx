import { useCallback, useId, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { isTypingTarget, modalOwnsKeyboard } from '../keyboard.js';
import { dispatchCommand, type WorkbenchCommand } from './commands.js';

export type CommandMenuAnchor = { x: number; y: number; invoker: HTMLElement | SVGElement };

export function useCommandContextMenu(enabled: boolean, blocked: () => string | undefined) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const press = useRef<{ pointerId: number; x: number; y: number }>(undefined);
  const [anchor, setAnchor] = useState<CommandMenuAnchor>();
  const close = useCallback(() => setAnchor(undefined), []);

  const canOpen = () => enabled && !blocked() && !modalOwnsKeyboard();
  function open(invoker: CommandMenuAnchor['invoker'], point?: { x: number; y: number }) {
    if (!canOpen()) return false;
    const box = invoker.getBoundingClientRect();
    setAnchor({ x: point?.x ?? box.left + 12, y: point?.y ?? Math.min(box.bottom, box.top + 32), invoker });
    return true;
  }
  function handleKey(event: KeyboardEvent, fallback: CommandMenuAnchor['invoker'] | null = button.current) {
    if (event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return false;
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return false;
    const target = event.target === document.body ? fallback : event.target;
    if (!(target instanceof HTMLElement || target instanceof SVGElement) || !open(target)) return false;
    event.preventDefault();
    return true;
  }
  const canvasHandlers = {
    onContextMenu(event: MouseEvent) {
      if (canOpen() && !event.ctrlKey && !event.metaKey && event.target instanceof HTMLCanvasElement) event.preventDefault();
    },
    onPointerDownCapture(event: PointerEvent) {
      press.current = canOpen() && event.button === 2 && !event.ctrlKey && !event.metaKey && event.target instanceof HTMLCanvasElement
        ? { pointerId: event.pointerId, x: event.clientX, y: event.clientY } : undefined;
    },
    onPointerUpCapture(event: PointerEvent) {
      const start = press.current;
      press.current = undefined;
      if (event.button !== 2 || !start || start.pointerId !== event.pointerId || !button.current) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 6) {
        open(button.current, { x: event.clientX, y: event.clientY });
      }
    },
    onPointerCancelCapture() { press.current = undefined; },
  };
  const reason = blocked();
  const trigger = {
    ref: button,
    'aria-haspopup': 'menu' as const,
    'aria-expanded': !!anchor,
    'aria-controls': anchor ? id : undefined,
    'aria-keyshortcuts': 'Shift+F10 ContextMenu',
    disabled: !!reason,
    title: reason,
    onClick: (event: MouseEvent<HTMLButtonElement>) => { if (anchor) close(); else open(event.currentTarget); },
  };
  return { id, anchor, close, open, handleKey, canvasHandlers, trigger };
}

export function CommandContextMenu({ id, label, anchor, commands, onClose }: {
  id: string;
  label: string;
  anchor: CommandMenuAnchor;
  commands: readonly WorkbenchCommand[];
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  const nativePopover = 'showPopover' in HTMLElement.prototype;
  const canAnchor = nativePopover && CSS.supports('position-area: block-end')
    && typeof ToggleEvent !== 'undefined' && 'source' in ToggleEvent.prototype;

  function close(restoreFocus: boolean) {
    if (restoreFocus && anchor.invoker.isConnected) anchor.invoker.focus({ preventScroll: true });
    if (nativePopover && panel.current?.matches(':popover-open')) panel.current.hidePopover();
    onClose();
  }

  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    function open() {
      if (!node) return;
      if (!canAnchor) {
        const { width, height } = node.getBoundingClientRect();
        node.style.left = `${Math.max(4, Math.min(anchor.x, document.documentElement.clientWidth - width - 4))}px`;
        node.style.top = `${Math.max(4, Math.min(anchor.y, document.documentElement.clientHeight - height - 4))}px`;
      }
      node.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    }
    function onToggle(event: Event) {
      if ((event as ToggleEvent).newState === 'closed') onClose();
    }
    function dismissOutside(event: Event) {
      if (event.target instanceof Node && !node?.contains(event.target)) onClose();
    }
    function dismissOnResize() { onClose(); }
    if (nativePopover) {
      node.addEventListener('toggle', onToggle);
      if (!node.matches(':popover-open')) node.showPopover({ source: marker.current ?? undefined });
    } else {
      document.addEventListener('pointerdown', dismissOutside);
    }
    open();
    document.addEventListener('focusin', dismissOutside);
    window.addEventListener('resize', dismissOnResize);
    return () => {
      node.removeEventListener('toggle', onToggle);
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      window.removeEventListener('resize', dismissOnResize);
    };
  }, [anchor, nativePopover, canAnchor, onClose]);

  return createPortal(<>
    <span ref={marker} className="command-context-anchor" aria-hidden="true" style={{ left: anchor.x, top: anchor.y }} />
    <div id={id} ref={panel} className="command-context-menu" popover={nativePopover ? 'auto' : undefined}
      data-anchored={canAnchor || undefined} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        event.stopPropagation();
        if (event.key === 'Escape' || event.key === 'Tab') {
          if (event.key === 'Escape') event.preventDefault();
          close(true);
          return;
        }
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        if (!buttons.length) return;
        event.preventDefault();
        const current = buttons.findIndex(button => button === document.activeElement);
        const step = event.key === 'ArrowUp' ? -1 : 1;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
          : (current + step + buttons.length) % buttons.length;
        buttons[next]?.focus({ preventScroll: true });
      }}>
      <div role="menu" aria-label={label}>
        {commands.map(command => {
          const reason = command.unavailable?.();
          return <button key={command.id} type="button" role="menuitem" disabled={!!reason}
            tabIndex={-1} title={reason ?? command.shortcut} onClick={() => {
              if (command.unavailable?.()) return;
              close(true);
              dispatchCommand(command);
            }}>
            <span>{command.label}</span>{command.shortcut && <kbd aria-hidden="true">{command.shortcut}</kbd>}
          </button>;
        })}
      </div>
    </div>
  </>, document.fullscreenElement ?? document.body);
}
