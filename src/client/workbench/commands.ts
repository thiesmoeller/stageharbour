import type { Translate } from '../i18n.js';

export interface WorkbenchCommand {
  id: string;
  label: string;
  shortcut?: string;
  keywords?: string;
  unavailable?: () => string | undefined;
  run: () => void;
}

/** Local commands take precedence over document and navigation commands with the same ID. */
export function uniqueCommands(commands: readonly WorkbenchCommand[]) {
  const unique = new Map<string, WorkbenchCommand>();
  for (const command of commands) {
    if (!unique.has(command.id)) unique.set(command.id, command);
  }
  return [...unique.values()];
}

export function dispatchCommand(command: WorkbenchCommand) {
  if (command.unavailable?.()) return false;
  command.run();
  return true;
}

type HistoryAction = Required<Pick<WorkbenchCommand, 'run' | 'unavailable'>>;

export function historyCommands(t: Translate, undo: HistoryAction, redo: HistoryAction) {
  return {
    undo: { id: 'undo', label: t('Undo', 'Rückgängig'), shortcut: t('Ctrl/⌘+Z', 'Strg/⌘+Z'), ...undo },
    redo: { id: 'redo', label: t('Redo', 'Wiederholen'), shortcut: t('Ctrl/⌘+Shift+Z', 'Strg/⌘+Umschalt+Z'), ...redo },
  };
}
