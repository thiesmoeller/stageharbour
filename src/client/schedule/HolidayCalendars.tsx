import { useRef, useState } from 'react';
import { HAMBURG_HOLIDAYS, holidayCalendarsSchema, type HolidayCalendar, type HolidaySpan } from '../../shared/schedule.js';
import { useLocale } from '../i18n.js';

export function HolidayCalendars({ calendars, canEdit, saving, onSave }: {
  calendars: HolidayCalendar[];
  canEdit: boolean;
  saving: boolean;
  onSave: (calendars: HolidayCalendar[]) => Promise<boolean>;
}) {
  const { t } = useLocale();
  const picker = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<HolidaySpan['kind']>('public');
  const [pending, setPending] = useState<HolidayCalendar>();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [skipped, setSkipped] = useState(0);
  const busy = saving || reading;
  const sampleName = 'Hamburg 2026–2027';
  const replacing = calendars.some(c => c.name === pending?.name);

  async function read(file: File) {
    setError('');
    setPending(undefined);
    if (file.size > 2 * 1024 * 1024) {
      setError(t('Choose a file up to 2 MB.', 'Bitte eine Datei bis 2 MB wählen.'));
      return;
    }
    setReading(true);
    try {
      const { importHolidayIcs } = await import('./holidayImport.js');
      const { holidays, skipped } = importHolidayIcs(await file.text(), kind);
      if (!holidays.length) throw new Error();
      setSkipped(skipped);
      setPending({ name: file.name.slice(0, 150).trim(), holidays });
    } catch {
      setError(t('No usable holidays. Choose an .ics file with named, non-recurring all-day events.',
        'Keine passenden Einträge. Bitte eine .ics-Datei mit benannten, ganztägigen Einzelterminen wählen.'));
    } finally { setReading(false); }
  }

  async function apply(calendar: HolidayCalendar) {
    const next = [...calendars.filter(c => c.name !== calendar.name), calendar];
    if (!holidayCalendarsSchema.safeParse(next).success) {
      setError(t('Use up to 20 calendars with 2,000 entries in total.', 'Maximal 20 Kalender mit insgesamt 2.000 Einträgen.'));
      return;
    }
    if (await onSave(next)) {
      setPending(undefined);
      setError('');
    }
  }

  return <details className="schedule-calendar-card holiday-calendars">
    <summary>{t('Public & school holidays', 'Feiertage & Schulferien')} ({calendars.length})</summary>
    {calendars.map(c => <div className="schedule-header" key={c.name}>
      <span>{c.name} · {c.holidays.length} {t('entries', 'Einträge')}</span>
      {canEdit && <button type="button" className="quiet" disabled={busy}
        onClick={() => void onSave(calendars.filter(other => other.name !== c.name))}>
        {t('Remove calendar', 'Kalender entfernen')}
      </button>}
    </div>)}
    {canEdit && <>
      <p className="muted">{t('Import all-day dates for the whole workspace. Timed and recurring events are skipped. Holidays stay out of team exports.',
        'Ganztägige Einzeltermine für den gesamten Arbeitsbereich importieren. Termine mit Uhrzeit und Serien werden übersprungen. Feiertage und Ferien bleiben beim Team-Export außen vor.')}</p>
      <div className="schedule-header-actions">
        <select aria-label={t('Holiday type', 'Kalenderart')} value={kind} disabled={busy}
          onChange={event => { setKind(event.target.value as HolidaySpan['kind']); setPending(undefined); }}>
          <option value="public">{t('Public holidays', 'Feiertage')}</option>
          <option value="school">{t('School holidays', 'Schulferien')}</option>
        </select>
        <button type="button" disabled={busy} onClick={() => picker.current?.click()}>
          {t('Import holidays (.ics)', 'Kalender importieren (.ics)')}
        </button>
        <input ref={picker} hidden type="file" accept=".ics,text/calendar" disabled={busy} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void read(file);
        }} />
        {!pending && !calendars.some(c => c.name === sampleName) && <button type="button" className="quiet" disabled={busy}
          onClick={() => void apply({ name: sampleName, holidays: [...HAMBURG_HOLIDAYS] })}>
          {t('Add Hamburg example', 'Beispiel Hamburg hinzufügen')}
        </button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {pending && <div className="schedule-header-actions">
        <span>{pending.name} · {pending.holidays.length} {t('entries', 'Einträge')} · {skipped} {t('skipped', 'übersprungen')}</span>
        <button type="button" disabled={busy} onClick={() => void apply(pending)}>
          {replacing ? t('Replace calendar', 'Kalender ersetzen') : t('Add calendar', 'Kalender hinzufügen')}
        </button>
        <button type="button" className="quiet" disabled={busy} onClick={() => setPending(undefined)}>{t('Cancel', 'Abbrechen')}</button>
      </div>}
    </>}
  </details>;
}
