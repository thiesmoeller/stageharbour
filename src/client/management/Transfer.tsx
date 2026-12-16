import { useState, type FormEvent } from 'react';
import { blankTask, newRow, type ManagementRecord, type Row } from '../../shared/management.js';
import { handoffSchema, type Handoff } from '../../shared/managementTransfer.js';
import { addDaysIso } from '../../shared/schedule.js';
import { useLocale } from '../i18n.js';
import { useManagement } from './context.js';

export function Transfer() {
  const { t } = useLocale();
  const { productionId, records, save, busy } = useManagement();
  const [file, setFile] = useState<Handoff>();
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  const [chosen,setChosen] = useState<string[]>([]);
  const taken = new Set(records.flatMap(r => 'sourceId' in r && r.productionId === productionId ? [r.sourceId] : []));
  const options = file ? [
    ...file.tasks.map((task, i) => ({id: task.id, booking: false,
      label: [task.area === 'artistic' ? t('Artistic task','Künstlerische Aufgabe') : t('Construction','Bau'), i+1, task.done ? '✓' : '○'].join(' · ')})),
    ...file.bookings.map((stop,i) => ({id:stop.id, booking:true,
      label: [t('Booking','Gastspiel'),i+1, {option:t('Option','Option'),confirmed:t('Confirmed','Bestätigt'),cancelled:t('Cancelled','Abgesagt')}[stop.status],
        ...stop.performances.map(p => p.date)].join(' · ')})),
  ] : [];
  async function review(input: File) {
    setError(''); setMessage(''); setFile(undefined); setChosen([]);
    try {
      if (input.size > 512 * 1024) throw new Error();
      const safe = handoffSchema.parse(JSON.parse(await input.text()));
      if (safe.productionId !== productionId) {
        setError(t('The file is for a different production.', 'Die Datei gehört zu einer anderen Produktion.'));
        return;
      }
      setFile(safe);
    } catch { setError(t('Choose an operational transfer file. Private plans are not accepted.',
      'Bitte eine Datei zur operativen Übernahme wählen. Private Pläne werden nicht angenommen.')); }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) return;
    const form = new FormData(e.currentTarget);
    const put: ManagementRecord[] = [];
    const selected = (id: string) => chosen.includes(id) && !taken.has(id);
    for (const task of file.tasks.filter(task => selected(task.id))) {
      put.push({...blankTask(productionId), title: String(form.get(task.id)), department:task.area,
        state:task.done ? 'done' : 'open', sourceId:task.id });
    }
    for (const stop of file.bookings.filter(stop => selected(stop.id))) {
      const title = String(form.get(stop.id));
      const booking: Row<'booking'> = {...newRow(),kind:'booking',productionId,sourceId:stop.id,title,status:stop.status,
        venueName:String(form.get('venue-' + stop.id)), technical:'open',access:'',equipment:'',staffing:'',parking:'',loadIn:'',loadOut:'',
        settlement:'pending',delivered:false,returned:false,retrospective:'',closed:false};
      put.push(booking);
      stop.performances.forEach((show,i) => put.push({...newRow(),kind:'performance',productionId,bookingId:booking.id,
        sourceId:show.id,title:title.trim().slice(0,190) + ' · ' + (i+1),location:booking.venueName,allDay:true,start:show.date,
        end:addDaysIso(show.date,1),crewCall:'',runningOrder:'',delivered:false}));
    }
    if (put.length > 500) { setError(t('Select fewer than 500 records per batch.', 'Bitte maximal 500 Einträge je Übernahme wählen.')); return; }
    if (put.length && await save(put)) {
      setChosen([]); setError(''); setMessage(t(`${put.length} records transferred.`, `${put.length} Einträge übernommen.`));
    }
  }
  return <section className="pm-panel">
    <h3>{t('Review operational data', 'Operative Daten prüfen')}</h3>
    <p>{t('Download the transfer file from the private planning checklist. Only selected dates, statuses, departments and reference IDs are used. Give each selection a new public title.',
      'Übernahmedatei in der privaten Checkliste herunterladen. Nur ausgewählte Termine, Status, Bereiche und Referenz-IDs werden verwendet. Vergeben Sie jeweils einen neuen öffentlichen Titel.')}</p>
    <p className="pm-muted">{t('Production ID','Produktions-ID')} · {productionId}</p>
    <label>{t('Operational file','Übernahmedatei')}<input type="file" accept="application/json,.json" disabled={busy}
      onChange={e => { if (e.target.files?.[0]) void review(e.target.files[0]); }} /></label>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {file && <form className="pm-list" onSubmit={submit}>
      {options.map(o => <div key={o.id} className="pm-card">
        <label><input type="checkbox" checked={chosen.includes(o.id)} disabled={busy || taken.has(o.id)}
          onChange={e => setChosen(e.target.checked ? [...chosen,o.id] : chosen.filter(id => id !== o.id))} />
          {o.label} {taken.has(o.id) && t('Already transferred','Bereits übernommen')}</label>
        {chosen.includes(o.id) && <div className="pm-fields">
          <label>{t('Public title','Öffentlicher Titel')}<input name={o.id} required maxLength={190} /></label>
          {o.booking && <label>{t('Venue name','Spielstättenname')}<input name={'venue-' + o.id} required maxLength={200} /></label>}
        </div>}
      </div>)}
      <p className="pm-muted">{t('Shows are imported as all-day entries. Review their start and end times under Bookings & shows.',
        'Vorstellungen werden ganztägig übernommen. Bitte die Uhrzeiten unter Gastspiele & Vorstellungen prüfen.')}</p>
      <button disabled={!chosen.length || busy}>{t('Confirm selected records', 'Auswahl verbindlich übernehmen')}</button>
    </form>}
  </section>;
}
