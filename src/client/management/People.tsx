import { useState, type FormEvent } from 'react';
import { newRow, type Row } from '../../shared/management.js';
import { useLocale } from '../i18n.js';
import { useManagement, type Choice } from './context.js';

export function People() {
  const { t } = useLocale();
  const { admin, rows, accounts, schedule, busy, canManage, save } = useManagement();
  const people = rows('person');
  const [editing, setEditing] = useState<Row<'person'>>();
  const free = schedule.members.filter(m => !people.some(p => p.scheduleMemberId === m.id && p.id !== editing?.id));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const form = new FormData(event.currentTarget);
    const skills = [...new Set(String(form.get('skills')).split(',').map(s => s.trim()).filter(Boolean))];
    if (await save([{ ...editing, name: String(form.get('name')), skills, scheduleMemberId: String(form.get('calendar')) || undefined }])) {
      setEditing(undefined);
    }
  }

  return <div className="pm-grid">
    <section className="pm-panel">
      <h3>{t('Workspace crew', 'Team im Arbeitsbereich')}</h3>
      <p className="pm-muted">{t('Volunteers need no account. Link a calendar member to check availability across productions.',
        'Auch Helfer ohne Konto mitplanen. Für die Verfügbarkeitsprüfung ein Kalendermitglied zuordnen.')}{' '}
        <a href="#/next/schedule">{t('Manage calendar members', 'Kalendermitglieder verwalten')}</a></p>
      {canManage && !editing && <div className="pm-actions">
        <button onClick={() => setEditing({ ...newRow(), kind: 'person', name: '', skills: [] })}>{t('Add person', 'Person anlegen')}</button>
        {free.length > 0 && <button className="quiet" disabled={busy} onClick={() => void save(free.map(m => ({
          ...newRow(), kind: 'person', name: m.name, skills: m.role ? m.role.split('/').map(s => s.trim()).filter(Boolean) : [], scheduleMemberId: m.id,
        })))}>{t(`Add unlinked calendar members (${free.length})`, `Freie Kalendermitglieder übernehmen (${free.length})`)}</button>}
      </div>}
      {canManage && editing && <form className="pm-card" key={editing.id} onSubmit={submit}>
        <label>{t('Name', 'Name')}<input name="name" required maxLength={120} defaultValue={editing.name} /></label>
        <label>{t('Skills, comma separated', 'Fähigkeiten, mit Komma trennen')}<input name="skills" defaultValue={editing.skills.join(', ')} /></label>
        <label>{t('Calendar member', 'Kalendermitglied')}<select name="calendar" defaultValue={editing.scheduleMemberId ?? ''}>
          <option value="">{t('Unlinked', 'Ohne Zuordnung')}</option>
          {free.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select></label>
        <div className="pm-actions">
          <button disabled={busy}>{t('Save person', 'Person speichern')}</button>
          <button className="quiet" type="button" onClick={() => setEditing(undefined)}>{t('Cancel', 'Abbrechen')}</button>
          {editing.revision > 0 && <button type="button" disabled={busy} className="quiet"
            onClick={async () => { if (await save([], [editing])) setEditing(undefined); }}>{t('Remove', 'Entfernen')}</button>}
        </div>
      </form>}
      {people.map(p => <div className="pm-row" key={p.id}><div>
        <strong>{p.name}</strong><small>{p.skills.join(' · ')}</small>
        <small>{t('Availability', 'Verfügbarkeit')} · {schedule.members.find(m => m.id === p.scheduleMemberId)?.name ?? t('Unlinked', 'Ohne Zuordnung')}</small>
      </div>{canManage && <button className="quiet" disabled={busy || !!editing} onClick={() => setEditing(p)}>{t('Edit', 'Bearbeiten')}</button>}</div>)}
    </section>
    {admin && <section className="pm-panel">
      <h3>{t('Account permissions', 'Kontoberechtigungen')}</h3>
      <p className="pm-muted">{t('Participation allows replies and updates to assigned work. Coordinators see private venue contacts and correspondence. Only editors and administrators can change those details.',
        'Teilnehmende können Einladungen beantworten und eigene Aufgaben aktualisieren. Koordinatoren sehen private Kontakte und Gesprächsnotizen. Ändern dürfen diese nur Bearbeiter und Administratoren.')}</p>
      {accounts.map(account => {
        const grant = rows('grant').find(g => g.userId === account.id);
        return <Account key={account.id + '/' + grant?.revision} account={account} grant={grant} />;
      })}
    </section>}
  </div>;
}

function Account({ account, grant }: { account: Choice; grant?: Row<'grant'> }) {
  const { t } = useLocale();
  const { rows, busy, save } = useManagement();
  const [person, setPerson] = useState(grant?.personId ?? '');
  const [participate, setParticipate] = useState(grant?.participate ?? false);
  const [coordinate, setCoordinate] = useState(grant?.coordinate ?? false);
  const taken = new Set(rows('grant').filter(g => g.userId !== account.id).map(g => g.personId));
  return <form className="pm-card" onSubmit={e => {
    e.preventDefault();
    void save([{ ...grant ?? newRow(), kind: 'grant', userId: account.id, personId: person || undefined, coordinate, participate }]);
  }}>
    <strong>{account.name}</strong>
    <label>{t('Crew member', 'Teammitglied')}
      <select value={person} onChange={e => { setPerson(e.target.value); if (!e.target.value) setParticipate(false); }}>
        <option value="">{t('No assignment', 'Keine Zuordnung')}</option>
        {rows('person').filter(p => !taken.has(p.id)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
    <label><input type="checkbox" checked={participate} disabled={!person} onChange={e => setParticipate(e.target.checked)} />
      {t('Participation', 'Teilnahme')}</label>
    <label><input type="checkbox" checked={coordinate} onChange={e => setCoordinate(e.target.checked)} />
      {t('Venue coordination', 'Spielstättenkoordination')}</label>
    <div className="pm-actions">
      <button disabled={busy || (!coordinate && !person)}>{t('Save access', 'Zugriff speichern')}</button>
      {grant && <button type="button" className="quiet" disabled={busy} onClick={() => void save([], [grant])}>{t('Revoke grant', 'Freigabe aufheben')}</button>}
    </div>
  </form>;
}
