import { useLocale } from '../i18n.js';
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isTypingTarget, modalOwnsKeyboard } from '../keyboard.js';
import { DocumentCommands } from './DocumentTabs.js';
import { writeWorkspaceLocation, type WorkspaceLocation } from '../workspaceRoutes.js';

import { dispatchCommand, uniqueCommands, type WorkbenchCommand } from './commands.js';

export function CommandButton({ command }: { command: WorkbenchCommand }) {
  const reason = command.unavailable?.();
  return <button type="button" disabled={!!reason} title={reason ?? command.shortcut}
    onClick={() => dispatchCommand(command)}>{command.label}</button>;
}

const navigation: { id: string; label: string; germanLabel: string; route: WorkspaceLocation }[] = [
  { id: 'productions', label: 'Open productions', germanLabel: 'Produktionen öffnen', route: { section: 'plans', workbench: true } },
  { id: 'venues', label: 'Open venues', germanLabel: 'Spielstätten öffnen', route: { section: 'venues', workbench: true } },
  { id: 'stock', label: 'Open inventory', germanLabel: 'Bestand öffnen', route: { section: 'bestand', workbench: true } },
  { id: 'designer', label: 'Open parts library', germanLabel: 'Bauteilbibliothek öffnen', route: { section: 'designer', workbench: true } },
];

export function CommandPalette({ commands = [], canOpen }: { commands?: WorkbenchCommand[]; canOpen?: () => boolean }) {
  const { locale, t } = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [query, setQuery] = useState('');
  const documentCommands = useContext(DocumentCommands);
  const entries = uniqueCommands([...commands, ...documentCommands, ...navigation.map(({ id, label, germanLabel, route }) => ({
    id, label: t(label, germanLabel), run: () => writeWorkspaceLocation(route),
  }))]);
  const terms = query.toLocaleLowerCase(locale).trim().split(/\s+/).filter(Boolean);
  const matching = entries.filter(command => {
    const text = `${command.label} ${command.keywords ?? ''}`.toLocaleLowerCase(locale);
    return terms.every(term => text.includes(term));
  });

  function open() {
    if (!dialog.current || modalOwnsKeyboard() || canOpen?.() === false) return false;
    setQuery('');
    dialog.current.showModal();
    search.current?.focus({ preventScroll: true });
    return true;
  }
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat || isTypingTarget(event.target)) return;
      const modifier = event.ctrlKey || event.metaKey;
      if (event.key.toLowerCase() !== 'p' || !event.shiftKey || modifier === event.altKey) return;
      if (open()) event.preventDefault();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function choose(action: WorkbenchCommand) {
    if (action.unavailable?.()) return;
    dialog.current?.close();
    dispatchCommand(action);
  }

  return <>
    <button className="quiet command-palette-trigger" type="button" aria-haspopup="dialog"
      title={t("Search commands (Ctrl/⌘+Shift+P or Alt+Shift+P)", "Befehle suchen (Strg/⌘+Umschalt+P oder Alt+Umschalt+P)")}
      aria-keyshortcuts="Control+Shift+P Meta+Shift+P Alt+Shift+P" onClick={open}>{t("Commands", "Befehle")}</button>
    {createPortal(<dialog className="command-palette" ref={dialog} aria-labelledby={titleId}>
      <header>
        <h1 id={titleId}>{t("Commands", "Befehle")}</h1>
        <form method="dialog"><button className="quiet" type="submit">{t("Close", "Schließen")}</button></form>
      </header>
      <input ref={search} type="text" role="searchbox" enterKeyHint="search" aria-label={t("Search commands", "Befehl suchen")} placeholder={t("Search commands", "Befehl suchen")} value={query}
        onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          const first = matching.find(command => !command.unavailable?.());
          if (!first) return;
          if (event.key === 'Enter' && terms.length) { event.preventDefault(); choose(first); }
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            dialog.current?.querySelector<HTMLButtonElement>('.command-results li button:not(:disabled)')?.focus();
          }
        }} />
      {matching.length ? <ul className="command-results">
        {matching.map(command => {
          const reason = command.unavailable?.();
          return <li key={command.id}>
            <button type="button" className="quiet" disabled={!!reason} onClick={() => choose(command)}>
              <span>{command.label}</span>
              {reason ? <small>{reason}</small> : command.shortcut && <kbd>{command.shortcut}</kbd>}
            </button>
          </li>;
        })}
      </ul> : <p role="status">{t("No matching commands.", "Keine passenden Befehle.")}</p>}
    </dialog>, document.body)}
  </>;
}
