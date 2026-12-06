import { useEffect, useState } from 'react';
import { z } from 'zod';
import { request } from './api.js';
import { useLocale, type Translate } from './i18n.js';

const entries = z.array(z.object({ id: z.string(), actorId: z.string(), actorName: z.string().nullable(), action: z.string(), resourceId: z.string(), createdAt: z.string() }));

function label(action: string, t: Translate) {
  let area = t('Scene', 'Bühnenbild');
  if (action.includes('inventory') || action.includes('assets')) area = t('Inventory', 'Bestand');
  else if (action.includes('venue')) area = t('Venue', 'Spielstätte');
  else if (action.includes('members') || action.includes('invitations')) area = t('Members', 'Mitglieder');

  if (action.startsWith('lease.')) {
    if (action.includes('release')) return t(`${area}: Editing ended`, `${area}: Bearbeitung beendet`);
    if (action.includes('takeover')) return t(`${area}: Editing resumed after expiry`, `${area}: Bearbeitung nach Ablauf übernommen`);
    return t(`${area}: Editing started`, `${area}: Bearbeitung begonnen`);
  }
  if (action.includes('invitations')) return t('Member invited', 'Mitglied eingeladen');
  if (action.includes('members')) return action.startsWith('DELETE')
    ? t('Member access revoked', 'Mitgliedszugang entzogen')
    : t('Role changed', 'Berechtigung geändert');
  if (action.includes('recover')) return t('Draft saved as a scene template', 'Entwurf als Bühnenbildvorlage gesichert');
  if (action.startsWith('DELETE')) return t(`${area}: Removed or archived`, `${area}: entfernt / archiviert`);
  if (action.startsWith('POST')) return t(`${area}: Created`, `${area}: angelegt`);
  return t(`${area}: Saved`, `${area}: gespeichert`);
}

export function AuditLog({ workspaceId }: { workspaceId: string }) {
  const { locale, t } = useLocale();
  const [items, setItems] = useState<z.infer<typeof entries>>([]);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    request(`/api/workspaces/${workspaceId}/audit`).then(data => {
      if (active) { setItems(entries.parse(data)); setLoadError(false); }
    }).catch(() => { if (active) setLoadError(true); });
    return () => { active = false; };
  }, [workspaceId, attempt]);
  return <details className="members"><summary>{t('Workspace activity', 'Aktivitäten im Arbeitsbereich')}</summary>
    <p>{t('The latest 100 changes and editing sessions.', 'Letzte 100 Änderungen und Bearbeitungsfreigaben.')}</p>
    <button className="quiet" onClick={() => setAttempt(value => value + 1)}>{t('Refresh activity', 'Aktivitäten aktualisieren')}</button>
    {loadError && <p role="alert">{t('Could not load workspace activity.', 'Aktivitäten konnten nicht geladen werden.')}</p>}
    <ul>{items.map(item => <li key={item.id}>
      <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString(locale)}</time> · {item.actorName ?? t('Former member', 'Ehemaliges Mitglied')} · {label(item.action, t)}
    </li>)}</ul>
  </details>;
}
