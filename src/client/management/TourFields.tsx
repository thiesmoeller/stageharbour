import type { ReactNode } from 'react';
import type { Row } from '../../shared/management.js';
import type { Translate } from '../i18n.js';

export function value(data: FormData, name: string) {
  return String(data.get(name) ?? '').trim();
}

export const bookingStateName = (state: Row<'booking'>['status'], t: Translate) => ({
  enquiry: t('Enquiry', 'Anfrage'),
  option: t('Option', 'Option'),
  confirmed: t('Confirmed', 'Bestätigt'),
  declined: t('Declined', 'Abgelehnt'),
  cancelled: t('Cancelled', 'Abgesagt'),
})[state];

export const technicalStateName = (state: Row<'booking'>['technical'], t: Translate) => ({
  open: t('Open', 'Offen'),
  checking: t('Checks in progress', 'In Prüfung'),
  confirmed: t('Confirmed', 'Bestätigt'),
})[state];

export const settlementStateName = (state: Row<'booking'>['settlement'], t: Translate) => ({
  pending: t('Pending', 'Ausstehend'),
  followUp: t('Follow-up needed', 'Nachfassen'),
  complete: t('Complete', 'Erledigt'),
})[state];

export function localTimeInput(data: FormData, name: string) {
  const timestamp = value(data, name);
  return timestamp.length === 16 ? `${timestamp}:00` : timestamp;
}

export function formatCall(timestamp: string) {
  return timestamp.replace(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::00)?$/, '$1 $2');
}

export function TourFacts({ entries }: { entries: [string, ReactNode][] }) {
  const visible = entries.filter(([, entry]) => entry !== '' && entry != null && entry !== false);
  return visible.length > 0 && <dl className="management-tour-data">
    {visible.map(([label, entry]) => <div key={label}><dt className="pm-muted">{label}</dt><dd>{entry}</dd></div>)}
  </dl>;
}

export function TourChangedCalls({ calls, people, label }: {
  calls: readonly (Row<'session'> | Row<'performance'>)[];
  people: readonly Row<'person'>[];
  label: string;
}) {
  return calls.length > 0 && <div className="management-tour-changes">
    <p><strong>{label}</strong></p>
    <ul className="pm-list">{calls.map(call => <li key={call.id}>
      {call.title} · {formatCall(call.kind === 'performance' ? call.crewCall : call.start)}
      {call.kind === 'session' && call.invitations.length > 0 && ` · ${call.invitations
        .filter(invitation => invitation.reply !== 'declined')
        .flatMap(invitation => people.find(person => person.id === invitation.personId)?.name ?? []).join(', ')}`}
    </li>)}</ul>
  </div>;
}
