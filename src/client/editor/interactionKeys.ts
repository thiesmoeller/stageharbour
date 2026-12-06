import { isDocumentNavigation, isTypingTarget, modalOwnsKeyboard } from '../keyboard.js';

export function editingText(target: EventTarget | null) {
  return isTypingTarget(target);
}

export type EditorCommand = 'cancel' | 'delete' | 'undo' | 'redo' | 'copy' | 'cut' | 'paste' | 'save' | 'group';

export function editorCommand(event: KeyboardEvent): EditorCommand | undefined {
  if (event.defaultPrevented || event.isComposing || isDocumentNavigation(event.target) || modalOwnsKeyboard()) return;
  if (isTypingTarget(event.target)) return;
  if (event.key === 'Escape') return 'cancel';
  if (event.key === 'Delete' || event.key === 'Backspace') return 'delete';
  const key = event.key.toLowerCase();
  // Bare G matches Designer; Ctrl/Cmd+G is the browser-style chord (both form/dissolve groups).
  if (!event.altKey && key === 'g' && !(event.ctrlKey || event.metaKey)) return 'group';
  if (!(event.ctrlKey || event.metaKey)) return;
  switch (key) {
    case 'z': return event.shiftKey ? 'redo' : 'undo';
    case 'y': return 'redo';
    case 'c': return 'copy';
    case 'x': return 'cut';
    case 'v': return 'paste';
    case 's': return 'save';
    case 'g': return 'group';
  }
}

/** Document shortcuts for the workbench, leaving modified browser/OS chords available. */
export function workbenchEditShortcut(event: KeyboardEvent): EditorCommand | 'rename' | undefined {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.repeat || isTypingTarget(event.target)) return;
  if (event.key === 'F2' && !event.ctrlKey && !event.metaKey && !event.shiftKey) return 'rename';
  const command = editorCommand(event);
  if (event.shiftKey && !(command === 'redo' && event.key.toLowerCase() === 'z')) return;
  if (command === 'delete' && (event.ctrlKey || event.metaKey)) return;
  return command;
}
