/** Shared keyboard helpers for editor, venue and Designer canvases. */

export function modalOwnsKeyboard() {
  return typeof document !== 'undefined' && !!document.querySelector('dialog:modal, [aria-modal="true"]');
}

export function isDocumentNavigation(target: EventTarget | null) {
  return typeof Element !== 'undefined' && target instanceof Element && !!target.closest('.document-tabs');
}

export function isCommandMenuTarget(target: EventTarget | null) {
  return typeof Element !== 'undefined' && target instanceof Element && !!target.closest('.command-context-menu');
}

/** Whether a key press belongs to an editable control and must not reach canvas shortcuts. */
export function isTypingTarget(target: EventTarget | null) {
  if (!target || typeof target !== 'object') return false;
  const el = target as { isContentEditable?: boolean; tagName?: string; type?: string };
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  const type = el.type ?? '';
  return !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'].includes(type);
}

/** Raumsicht tool modes that share Designer letters (Space / M / Q / P / B). */
export type StageViewTool = 'select' | 'translate' | 'rotate' | 'pushPull' | 'paint';

/** Map a key to a Raumsicht tool. Returns undefined for keys that are not tool shortcuts. */
export function stageViewToolForKey(key: string): StageViewTool | undefined {
  switch (key.toLowerCase()) {
    case ' ': return 'select';
    case 'm': return 'translate';
    case 'q': return 'rotate';
    case 'p': return 'pushPull';
    case 'b': return 'paint';
    default: return undefined;
  }
}
