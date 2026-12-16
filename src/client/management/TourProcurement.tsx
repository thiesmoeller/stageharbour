import { useState, type FormEvent } from 'react';
import { newRow, type Row } from '../../shared/management.js';
import { useLocale, type Translate } from '../i18n.js';
import { workspaceHash } from '../workspaceRoutes.js';
import { useManagement } from './context.js';
import { TourFacts, value } from './TourFields.js';

type Supply = Row<'supply'>;
type SupplyState = Supply['status'];
const stockUrl = workspaceHash({ section: 'bestand', workbench: true });

const stateName = (state: SupplyState, t: Translate) => ({
  requested: t('Requested', 'Angefragt'), ordered: t('Ordered', 'Bestellt'), received: t('Received', 'Eingegangen'),
  returned: t('Returned', 'Zurückgegeben'), cancelled: t('Cancelled', 'Storniert'),
})[state];

export function Procurement() {
  const { t } = useLocale();
  const { rows, productionId, canManage, focusId, go } = useManagement();
  const [creating, setCreating] = useState<Supply>();
  const supplies = rows('supply').filter(supply => supply.productionId === productionId);
  const sorted = supplies.toSorted((a, b) => (a.expected ?? '9999').localeCompare(b.expected ?? '9999') || a.title.localeCompare(b.title));
  function create() {
    setCreating({ ...newRow(), kind: 'supply', productionId, title: '', taskIds: [], quantity: 1,
      supplier: '', status: 'requested', returnRequired: false, notes: '' });
  }
  return <section className="management-tour" aria-label={t('Procurement', 'Beschaffung')}>
    <div className="pm-toolbar">
      <h2>{t('Procurement', 'Beschaffung')}</h2>
      <div className="pm-actions">
        <a href={stockUrl}>{t('Open inventory', 'Bestand öffnen')}</a>
        {canManage && <button type="button" className="primary" aria-expanded={!!creating}
          onClick={() => creating ? setCreating(undefined) : create()}>
          {creating ? t('Close form', 'Formular schließen') : t('New material request', 'Neuer Materialbedarf')}
        </button>}
      </div>
    </div>
    {creating && <section className="pm-panel"><SupplyEditor supply={creating} onSaved={() => {
      go('procurement', creating.id);
      setCreating(undefined);
    }} /></section>}
    {sorted.length === 0 && <p className="pm-empty">{t('No material requests yet.', 'Noch kein Materialbedarf erfasst.')}</p>}
    <div className="pm-grid">{sorted.map(supply => <SupplyCard key={supply.id} supply={supply} focused={focusId === supply.id} />)}</div>
  </section>;
}

function SupplyCard({ supply, focused }: { supply: Supply; focused: boolean }) {
  const { t } = useLocale();
  const { rows, today, canManage, busy, save, go, stock, counts } = useManagement();
  const [proposed, setProposed] = useState<SupplyState>();
  const [checked, setChecked] = useState(false);
  const stockItem = stock.find(item => item.id === supply.stockId);
  const count = counts.find(item => item.id === supply.countId);
  const tasks = rows('task').filter(task => supply.taskIds.includes(task.id));
  const expectedLate = supply.expected && supply.expected < today && (supply.status === 'requested' || supply.status === 'ordered');
  const next = supply.status === 'requested' ? 'ordered' : supply.status === 'ordered' ? 'received'
    : supply.status === 'received' && supply.returnRequired ? 'returned' : undefined;
  const canCancel = supply.status === 'requested' || supply.status === 'ordered';
  const action = next === 'ordered' ? t('Mark ordered', 'Als bestellt markieren') :
    next === 'received' ? t('Record receipt', 'Wareneingang erfassen') : t('Record return', 'Rückgabe erfassen');
  const needsStockConfirmation = !!supply.stockId && (proposed === 'received' || proposed === 'returned');
  function propose(status: SupplyState) {
    setChecked(false);
    setProposed(status);
  }
  async function apply() {
    if (proposed && await save([{ ...supply, status: proposed }])) setProposed(undefined);
  }
  return <article className="pm-card" aria-label={supply.title}>
    <div className="management-tour-heading">
      <h3>{supply.title}</h3>
      <span className="pm-chip">{stateName(supply.status, t)}</span>
    </div>
    <TourFacts entries={[
      [t('Quantity', 'Menge'), supply.quantity],
      [t('Supplier', 'Lieferant'), supply.supplier],
      [t('Expected delivery', 'Erwartete Lieferung'), supply.expected],
      [t('Owner', 'Zuständig'), rows('person').find(person => person.id === supply.ownerId)?.name],
      [t('Return', 'Rückgabe'), supply.returnRequired ? t('Required', 'Erforderlich') : ''],
      [t('Inventory', 'Bestand'), count?.name ?? stockItem?.name],
      [t('Operational notes', 'Organisatorische Notizen'), supply.notes],
    ]} />
    {tasks.length > 0 && <ul className="management-tour-list" aria-label={t('Affected tasks', 'Betroffene Aufgaben')}>
      {tasks.map(task => <li key={task.id}>
        <button type="button" className="quiet" onClick={() => go('tasks', task.id)}>{task.title}</button>
      </li>)}
    </ul>}
    {expectedLate && <p className="pm-warning">{t('Delivery overdue', 'Lieferung überfällig')}</p>}
    {canManage && <div className="pm-actions">
      {next && <button type="button" className="primary" disabled={busy || !!proposed} onClick={() => propose(next)}>{action}</button>}
      {canCancel && <button type="button" className="quiet" disabled={busy || !!proposed} onClick={() => propose('cancelled')}>
        {supply.status === 'ordered' ? t('Cancel order', 'Bestellung stornieren') : t('Cancel request', 'Anfrage stornieren')}
      </button>}
    </div>}
    {proposed && <div className="management-tour-changes">
      <p><strong>{stateName(supply.status, t)} → {stateName(proposed, t)}</strong></p>
      {supply.countId && (proposed === 'received' || proposed === 'returned') && <p>
        {t('Inventory adjustment', 'Bestandsänderung')} · {count?.name} · {proposed === 'received' ? '+' : '−'}{supply.quantity}
      </p>}
      {needsStockConfirmation && <p>
        <label><input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} />
          {t('I updated the labelled stock item in Inventory.', 'Ich habe das Bestandsstück im Bestand aktualisiert.')}
        </label> <a href={stockUrl}>{t('Open inventory', 'Bestand öffnen')}</a>
      </p>}
      <div className="pm-actions">
        <button type="button" className="primary" disabled={busy || needsStockConfirmation && !checked} onClick={() => void apply()}>
          {t('Confirm status change', 'Statusänderung bestätigen')}
        </button>
        <button type="button" className="quiet" onClick={() => setProposed(undefined)}>{t('Back', 'Zurück')}</button>
      </div>
    </div>}
    {canManage && <details className="management-tour-details" open={focused && !proposed ? true : undefined}>
      <summary>{t('Edit material request', 'Materialbedarf bearbeiten')}</summary>
      <SupplyEditor key={supply.revision} supply={supply} locked={!!proposed} />
    </details>}
  </article>;
}

function SupplyEditor({ supply, onSaved, locked }: { supply: Supply; onSaved?: () => void; locked?: boolean }) {
  const { t } = useLocale();
  const { save, busy, rows, stock, counts, productionId } = useManagement();
  const people = rows('person');
  const tasks = rows('task').filter(task => task.productionId === productionId);
  const targetLocked = supply.status === 'received' || supply.status === 'returned';
  const target = supply.countId ? `count:${supply.countId}` : supply.stockId ? `item:${supply.stockId}` : '';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const [targetKind, targetId] = value(data, 'target').split(':');
    const next = { ...supply, title: value(data, 'title'), quantity: targetLocked ? supply.quantity : Number(data.get('quantity')),
      expected: value(data, 'expected') || undefined, supplier: value(data, 'supplier'), ownerId: value(data, 'ownerId') || undefined,
      taskIds: data.getAll('taskIds').map(String), returnRequired: data.has('returnRequired'), notes: value(data, 'notes'),
      countId: targetLocked ? supply.countId : targetKind === 'count' ? targetId : undefined,
      stockId: targetLocked ? supply.stockId : targetKind === 'item' ? targetId : undefined,
    };
    if (await save([next])) onSaved?.();
  }
  return <form onSubmit={event => void submit(event)}><fieldset className="management-tour-form" disabled={busy || locked}>
    <legend>{t('Material request', 'Materialbedarf')}</legend>
    <label>{t('Material or equipment', 'Material oder Ausstattung')}<input name="title" defaultValue={supply.title} maxLength={200} required /></label>
    <label>{t('Quantity', 'Menge')}<input name="quantity" type="number" step={1} min={1} max={1000000} defaultValue={supply.quantity}
      disabled={targetLocked} required /></label>
    <label>{t('Supplier', 'Lieferant')}<input name="supplier" defaultValue={supply.supplier} maxLength={200} /></label>
    <label>{t('Expected delivery', 'Erwartete Lieferung')}<input name="expected" defaultValue={supply.expected} type="date" /></label>
    <label>{t('Owner', 'Zuständig')}<select name="ownerId" defaultValue={supply.ownerId ?? ''}>
      <option value="">{t('Unassigned', 'Nicht zugewiesen')}</option>
      {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
    </select></label>
    <label>{t('Inventory target', 'Bestandszuordnung')}<select name="target" defaultValue={target} disabled={targetLocked}>
      <option value="">{t('No inventory link', 'Keine Bestandszuordnung')}</option>
      {counts.length > 0 && <optgroup label={t('Counted stock', 'Stückzahlen')}>{counts.map(count =>
        <option value={`count:${count.id}`} key={count.id}>{count.name}</option>)}</optgroup>}
      {stock.length > 0 && <optgroup label={t('Labelled stock items', 'Bestandsstücke')}>{stock.map(item =>
        <option value={`item:${item.id}`} key={item.id}>{item.name}</option>)}</optgroup>}
    </select></label>
    <label><input type="checkbox" name="returnRequired" defaultChecked={supply.returnRequired} />{t('Return required', 'Rückgabe erforderlich')}</label>
    <label className="management-tour-wide">{t('Required for tasks', 'Für Aufgaben erforderlich')}
      <select name="taskIds" multiple defaultValue={supply.taskIds} size={Math.max(2, Math.min(5, tasks.length))}>
        {tasks.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
      </select>
    </label>
    <label className="management-tour-wide">{t('Operational notes', 'Organisatorische Notizen')}
      <textarea name="notes" defaultValue={supply.notes} maxLength={4000} /></label>
    <div className="management-tour-wide pm-actions"><button type="submit" className="primary">{t('Save material request', 'Materialbedarf speichern')}</button></div>
  </fieldset></form>;
}
