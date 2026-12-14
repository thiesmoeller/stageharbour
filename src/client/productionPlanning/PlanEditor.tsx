import { useState } from 'react';
import { blankTerms, performancePaidCount, type ActualEntry, type Booking, type Cost, type Performance, type ProductionPlan, type Terms, type TicketTier, type VehicleRental, type VenueTerms } from '../../shared/productionPlanning.js';
import { useLocale } from '../i18n.js';

type Choice = { id: string; name: string };
type Task = ProductionPlan['tasks'][number];
type TaskArea = Task['area'];
const maxCents = 100_000_000;
const maxLabelLength = 160;
const maxCapacity = 20_000;

export function PlanEditor({ plan, onChange, venues, layouts }: {
  plan: ProductionPlan;
  onChange: (plan: ProductionPlan) => void;
  venues: readonly Choice[];
  layouts: readonly Choice[];
}) {
  const { t } = useLocale();
  const [openedCard, setOpenedCard] = useState('');
  function setTasks(area: TaskArea, tasks: Task[]) {
    onChange({ ...plan, tasks: [...plan.tasks.filter(task => task.area !== area), ...tasks] });
  }
  function addTemplate() {
    const id = crypto.randomUUID();
    setOpenedCard(id);
    onChange({ ...plan, venues: [...plan.venues, { id, name: t('New template', 'Neue Vorlage'), terms: blankTerms() }] });
  }
  function addBooking() {
    const id = crypto.randomUUID();
    setOpenedCard(id);
    onChange({
      ...plan,
      bookings: [...plan.bookings, {
        id,
        label: t('New booking', 'Neues Gastspiel'),
        status: 'option',
        terms: blankTerms(),
        performances: [],
        costs: [],
      }],
    });
  }

  return <div className="production-plan-editor">
    <TaskEditor area="artistic" tasks={plan.tasks.filter(task => task.area === 'artistic')} atLimit={plan.tasks.length >= 150}
      onChange={tasks => setTasks('artistic', tasks)} />
    <TaskEditor area="construction" tasks={plan.tasks.filter(task => task.area === 'construction')} atLimit={plan.tasks.length >= 150}
      onChange={tasks => setTasks('construction', tasks)} />
    <section className="production-plan-section">
      <div className="section-heading">
        <h3>{t('Bookings', 'Gastspiele')}</h3>
        <button type="button" disabled={plan.bookings.length >= 50} onClick={addBooking}>{t('Add booking', 'Gastspiel hinzufügen')}</button>
      </div>
      {plan.bookings.length === 0 && <p>{t('No bookings yet.', 'Bisher sind keine Gastspiele eingetragen.')}</p>}
      {plan.bookings.map(booking => <BookingEditor key={booking.id} booking={booking}
        initiallyOpen={booking.id === openedCard} templates={plan.venues} venues={venues} layouts={layouts}
        onChange={next => onChange({ ...plan, bookings: replace(plan.bookings, next) })}
        onRemove={() => onChange({
          ...plan,
          bookings: remove(plan.bookings, booking.id),
          actuals: plan.actuals?.map(entry => entry.bookingId === booking.id ? { ...entry, bookingId: undefined } : entry),
        })} />)}
    </section>
    <section className="production-plan-section">
      <div className="section-heading">
        <h3>{t('Venue terms templates', 'Vorlagen für Spielstättenkonditionen')}</h3>
        <button type="button" disabled={plan.venues.length >= 50} onClick={addTemplate}>{t('Add template', 'Vorlage hinzufügen')}</button>
      </div>
      {plan.venues.length === 0 && <p>{t('No venue terms templates yet.', 'Bisher sind keine Vorlagen für Spielstättenkonditionen eingetragen.')}</p>}
      {plan.venues.map(template => <TemplateEditor key={template.id} template={template}
        initiallyOpen={template.id === openedCard} venues={venues}
        onChange={next => onChange({ ...plan, venues: replace(plan.venues, next) })}
        onRemove={() => onChange({ ...plan, venues: remove(plan.venues, template.id) })} />)}
    </section>
    <section className="production-plan-section">
      <CostEditor heading={t('Production expenses', 'Produktionskosten')} costs={plan.costs}
        onChange={costs => onChange({ ...plan, costs })} />
    </section>
    <section className="production-plan-section">
      <ActualsEditor actuals={plan.actuals ?? []}
        bookings={plan.bookings.map(booking => ({ id: booking.id, name: booking.label || t('Untitled booking', 'Unbenanntes Gastspiel') }))}
        onChange={actuals => onChange({ ...plan, actuals })} />
    </section>
  </div>;
}

export function TaskEditor({ area, tasks, atLimit, onChange, showHeading = true }: {
  area: TaskArea;
  tasks: Task[];
  atLimit: boolean;
  onChange: (tasks: Task[]) => void;
  showHeading?: boolean;
}) {
  const { t } = useLocale();
  const [title, setTitle] = useState('');
  function addTask() {
    const label = title.trim();
    if (!label || atLimit) return;
    onChange([...tasks, { id: crypto.randomUUID(), area, label, done: false }]);
    setTitle('');
  }

  return <div className="production-plan-task-list">
    {showHeading && <h3>{area === 'artistic' ? t('Artistic tasks', 'Künstlerische Aufgaben') : t('Construction tasks', 'Bauaufgaben')}</h3>}
    {tasks.map(task => <div key={task.id} className={`production-plan-task-row${task.done ? ' is-done' : ''}`}>
      <input type="checkbox" checked={task.done}
        aria-label={t(`Completed: ${task.label}`, `Erledigt: ${task.label}`)}
        onChange={event => onChange(replace(tasks, { ...task, done: event.target.checked }))} />
      <input type="text" required maxLength={maxLabelLength} value={task.label}
        aria-label={t('Task', 'Aufgabe')}
        aria-invalid={!task.label.trim() || undefined}
        onChange={event => onChange(replace(tasks, { ...task, label: event.target.value }))} />
      <button type="button" className="quiet" aria-label={t(`Remove task: ${task.label}`, `Aufgabe entfernen: ${task.label}`)}
        onClick={() => onChange(remove(tasks, task.id))}>{t('Remove', 'Entfernen')}</button>
    </div>)}
    <div className="production-plan-task-add">
      <input value={title} maxLength={maxLabelLength}
        aria-label={t('New task', 'Neue Aufgabe')}
        placeholder={t('Add a task…', 'Neue Aufgabe hinzufügen…')}
        onChange={event => setTitle(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            addTask();
          }
        }} />
      <button type="button" disabled={atLimit || !title.trim()} onClick={addTask}>{t('Add task', 'Aufgabe hinzufügen')}</button>
    </div>
  </div>;
}

export function TemplateEditor({ template, venues, initiallyOpen, onChange, onRemove }: {
  template: VenueTerms;
  venues: readonly Choice[];
  initiallyOpen: boolean;
  onChange: (template: VenueTerms) => void;
  onRemove: () => void;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(initiallyOpen);
  const venue = venues.find(choice => choice.id === template.venueId);
  return <details className="production-plan-card" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      {template.name || t('Untitled template', 'Unbenannte Vorlage')}
      {venue && <> <small>{venue.name}</small></>}
    </summary>
    <div className="production-plan-card-body">
      <div className="production-plan-fields">
        <TextField label={t('Template name', 'Vorlagenname')} value={template.name} onChange={name => onChange({ ...template, name })} />
        {(venues.length > 0 || template.venueId) && <ChoiceField label={t('Venue', 'Spielstätte')} value={template.venueId} placeholder={t('Any venue', 'Beliebige Spielstätte')}
          options={venues} unavailable={t('Unavailable venue', 'Nicht verfügbare Spielstätte')}
          onChange={venueId => onChange({ ...template, venueId })} />}
      </div>
      <TermsEditor terms={template.terms} onChange={terms => onChange({ ...template, terms })} />
      <div className="production-plan-actions">
        <button type="button" className="quiet" onClick={onRemove}>{t('Remove template', 'Vorlage entfernen')}</button>
      </div>
    </div>
  </details>;
}

export function BookingEditor({ booking, templates, venues, layouts, initiallyOpen, inline = false, onChange, onRemove }: {
  booking: Booking;
  templates: readonly VenueTerms[];
  venues: readonly Choice[];
  layouts: readonly Choice[];
  initiallyOpen: boolean;
  inline?: boolean;
  onChange: (booking: Booking) => void;
  onRemove: () => void;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(initiallyOpen);
  const [templateId, setTemplateId] = useState<string>();
  const [appliedTemplateId, setAppliedTemplateId] = useState<string>();
  const template = templates.find(item => item.id === templateId);
  const statuses: Record<Booking['status'], string> = {
    option: t('Option', 'Option'),
    confirmed: t('Confirmed', 'Bestätigt'),
    cancelled: t('Cancelled', 'Abgesagt'),
  };

  function addPerformance() {
    const now = new Date();
    const date = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    const performance = { id: crypto.randomUUID(), date, capacity: 0, paid: 0, free: 0, priceCents: 0 };
    onChange({ ...booking, performances: [...booking.performances, performance] });
  }

  const body = <div className="production-plan-card-body">
    <div className="production-plan-fields">
      <TextField label={t('Booking name', 'Gastspielname')} value={booking.label} onChange={label => onChange({ ...booking, label })} />
      <label>{t('Booking status', 'Gastspielstatus')}
        <select value={booking.status} onChange={event => onChange({ ...booking, status: event.target.value as Booking['status'] })}>
          <option value="option">{statuses.option}</option>
          <option value="confirmed">{statuses.confirmed}</option>
          <option value="cancelled">{statuses.cancelled}</option>
        </select>
      </label>
      {(venues.length > 0 || booking.venueId) && <ChoiceField label={t('Venue', 'Spielstätte')} value={booking.venueId} placeholder={t('Choose venue', 'Spielstätte wählen')}
        options={venues} unavailable={t('Unavailable venue', 'Nicht verfügbare Spielstätte')}
        onChange={venueId => onChange({ ...booking, venueId })} />}
      <TextField label={t('Prospective venue', 'Vorgesehene Spielstätte')} value={booking.venueName ?? ''}
        optional onChange={venueName => onChange({ ...booking, venueName: venueName.trim() ? venueName : undefined })} />
      {(layouts.length > 0 || booking.layoutId) && <ChoiceField label={t('Stage layout', 'Bühnenbild')} value={booking.layoutId} placeholder={t('Choose stage layout', 'Bühnenbild wählen')}
        options={layouts} unavailable={t('Unavailable stage layout', 'Nicht verfügbares Bühnenbild')}
        onChange={layoutId => onChange({ ...booking, layoutId })} />}
    </div>
    {templates.length > 0 && <div className="production-plan-actions">
      <ChoiceField label={t('Venue terms template', 'Vorlage für Spielstättenkonditionen')} value={template?.id}
        placeholder={t('Choose template', 'Vorlage wählen')} unavailable={t('Unavailable template', 'Nicht verfügbare Vorlage')}
        options={templates.map(item => ({ id: item.id, name: item.name || t('Untitled template', 'Unbenannte Vorlage') }))}
        onChange={id => { setTemplateId(id); setAppliedTemplateId(undefined); }} />
      <button type="button" className="quiet" disabled={!template} onClick={() => {
        if (!template) return;
        onChange({ ...booking, venueId: booking.venueId ?? template.venueId, terms: { ...template.terms } });
        setAppliedTemplateId(template.id);
      }}>{t('Copy terms to booking', 'Konditionen ins Gastspiel übernehmen')}</button>
      {template && appliedTemplateId === template.id && <span role="status">{t('Terms copied.', 'Konditionen übernommen.')}</span>}
    </div>}
    <TermsEditor terms={booking.terms} onChange={terms => {
      setAppliedTemplateId(undefined);
      onChange({ ...booking, terms });
    }} />
    <div className="production-plan-subsection">
      <div className="section-heading">
        <h4>{t('Performances', 'Vorstellungen')}</h4>
        <button type="button" disabled={booking.performances.length >= 50}
          onClick={addPerformance}>{t('Add performance', 'Vorstellung hinzufügen')}</button>
      </div>
      {booking.performances.map((performance, index) => <PerformanceEditor key={performance.id} performance={performance}
        number={index + 1} onChange={next => onChange({ ...booking, performances: replace(booking.performances, next) })}
        onRemove={() => onChange({ ...booking, performances: remove(booking.performances, performance.id) })} />)}
    </div>
    <TransportEditor transport={booking.transport ?? []}
      onChange={transport => onChange({ ...booking, transport })} />
    <CostEditor booking heading={t('Booking expenses', 'Gastspielkosten')} costs={booking.costs}
      onChange={costs => onChange({ ...booking, costs })} />
    <div className="production-plan-actions">
      <button type="button" className="quiet" onClick={onRemove}>{t('Remove booking', 'Gastspiel entfernen')}</button>
    </div>
  </div>;

  if (inline) {
    return <div className="production-plan-inline-editor">{body}</div>;
  }

  return <details className="production-plan-card" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      {booking.label || t('Untitled booking', 'Unbenanntes Gastspiel')}{' '}
      <small>{statuses[booking.status]}</small>
    </summary>
    {body}
  </details>;
}

function TermsEditor({ terms, onChange }: { terms: Terms; onChange: (terms: Terms) => void }) {
  const { t } = useLocale();
  const hostOwnsTickets = terms.ticketOwner === 'host';
  return <fieldset className="production-plan-group">
    <legend>{t('Commercial terms', 'Spielstättenkonditionen')}</legend>
    <div className="production-plan-fields">
      <label>{t('Ticket revenue goes to', 'Karteneinnahmen gehen an')}
        <select value={terms.ticketOwner} onChange={event => {
          const ticketOwner = event.target.value === 'host' ? 'host' : 'group';
          onChange({ ...terms, ticketOwner, guaranteeCents: ticketOwner === 'host' ? terms.guaranteeCents : 0 });
        }}>
          <option value="group">{t('Theatre group', 'Theatergruppe')}</option>
          <option value="host">{t('Host', 'Veranstalter')}</option>
        </select>
      </label>
      <NumberField label={t('Venue rent (€)', 'Spielstättenmiete (€)')} value={terms.rentCents} scale={100} max={maxCents}
        onChange={rentCents => onChange({ ...terms, rentCents })} />
      <label>{t('Rent charged per', 'Miete berechnet pro')}
        <select value={terms.rentBasis} onChange={event => onChange({ ...terms, rentBasis: event.target.value as Terms['rentBasis'] })}>
          <option value="booking">{t('Booking', 'Gastspiel')}</option>
          <option value="performance">{t('Performance', 'Vorstellung')}</option>
          <option value="day">{t('Day', 'Tag')}</option>
        </select>
      </label>
      {terms.rentBasis === 'day' && <NumberField label={t('Rental days', 'Miettage')}
        value={terms.rentalDays} max={365} optional placeholder={t('Use performance dates', 'Vorstellungstage zählen')}
        onChange={rentalDays => onChange({ ...terms, rentalDays })} />}
      <NumberField label={hostOwnsTickets
        ? t('Theatre group’s ticket share (%)', 'Anteil der Theatergruppe am Kartenumsatz (%)')
        : t('Host’s ticket share (%)', 'Anteil des Veranstalters am Kartenumsatz (%)')}
        value={terms.shareBps} scale={100} max={10_000} onChange={shareBps => onChange({ ...terms, shareBps })} />
      {hostOwnsTickets && <NumberField label={t('Minimum payout from host (€)', 'Garantiegage vom Veranstalter (€)')}
        value={terms.guaranteeCents} scale={100} max={maxCents} onChange={guaranteeCents => onChange({ ...terms, guaranteeCents })} />}
      <NumberField label={t('Additional fee paid by host (€)', 'Zusätzliches Honorar vom Veranstalter (€)')}
        value={terms.hostFeeCents} scale={100} max={maxCents} onChange={hostFeeCents => onChange({ ...terms, hostFeeCents })} />
      <NumberField label={t('Fee per paid ticket (€)', 'Gebühr pro verkaufter Karte (€)')}
        value={terms.perTicketCents ?? 0} scale={100} max={maxCents}
        onChange={perTicketCents => onChange({ ...terms, perTicketCents })} />
      <NumberField label={t('Hourly venue charge (€)', 'Stundensatz der Spielstätte (€)')}
        value={terms.hourlyCents} scale={100} max={maxCents} onChange={hourlyCents => onChange({ ...terms, hourlyCents })} />
      <NumberField label={t('Billable hours', 'Abrechenbare Stunden')} value={terms.hours} step={0.25} max={500}
        onChange={hours => onChange({ ...terms, hours })} />
    </div>
  </fieldset>;
}

function PerformanceEditor({ performance, number, onChange, onRemove }: {
  performance: Performance;
  number: number;
  onChange: (performance: Performance) => void;
  onRemove: () => void;
}) {
  const { t } = useLocale();
  const tiers = performance.tiers ?? [];
  const hasTiers = tiers.length > 0;
  const totalPaid = performancePaidCount(performance);

  function addTier() {
    if (tiers.length >= 12) return;
    if (!hasTiers) {
      const initial: TicketTier[] = [
        { id: crypto.randomUUID(), label: t('Standard', 'Normalpreis'), paid: performance.paid, priceCents: performance.priceCents },
        { id: crypto.randomUUID(), label: t('Reduced', 'Ermäßigt'), paid: 0, priceCents: 0 },
      ];
      onChange({ ...performance, tiers: initial });
      return;
    }
    onChange({
      ...performance,
      tiers: [...tiers, { id: crypto.randomUUID(), label: t('New tier', 'Neue Preiskategorie'), paid: 0, priceCents: 0 }],
    });
  }

  function updateTier(next: TicketTier) {
    const updated = replace(tiers, next);
    onChange({ ...performance, tiers: updated });
  }

  function removeTier(tierId: string) {
    const remaining = remove(tiers, tierId);
    if (remaining.length === 0) {
      const { tiers: _dropped, ...rest } = performance;
      onChange(rest);
      return;
    }
    onChange({ ...performance, tiers: remaining });
  }

  return <fieldset className="production-plan-group">
    <legend>{t(`Performance ${number}`, `Vorstellung ${number}`)}</legend>
    <div className="production-plan-fields">
      <label>{t('Date', 'Datum')}
        <input type="date" value={performance.date} onChange={event => {
          if (event.target.value) onChange({ ...performance, date: event.target.value });
        }} />
      </label>
      <NumberField label={t('Seat capacity', 'Platzkapazität')} value={performance.capacity} max={maxCapacity}
        onChange={capacity => onChange({ ...performance, capacity })} />
      {!hasTiers && <NumberField label={t('Expected paid tickets', 'Erwartete verkaufte Karten')} value={performance.paid} max={maxCapacity}
        onChange={paid => onChange({ ...performance, paid })} />}
      <NumberField label={t('Expected free tickets', 'Erwartete Freikarten')} value={performance.free} max={maxCapacity}
        onChange={free => onChange({ ...performance, free })} />
      {!hasTiers && <NumberField label={t('Ticket price (€)', 'Kartenpreis (€)')} value={performance.priceCents} scale={100} max={maxCents}
        onChange={priceCents => onChange({ ...performance, priceCents })} />}
    </div>
    {hasTiers && <div className="production-plan-subsection">
      {tiers.map((tier, index) => <div key={tier.id} className="production-plan-task">
        <TextField label={t(`Price tier ${index + 1}`, `Preiskategorie ${index + 1}`)} value={tier.label}
          onChange={label => updateTier({ ...tier, label })} />
        <NumberField label={t('Paid tickets', 'Verkaufte Karten')} value={tier.paid} max={maxCapacity}
          onChange={paid => updateTier({ ...tier, paid })} />
        <NumberField label={t('Price (€)', 'Preis (€)')} value={tier.priceCents} scale={100} max={maxCents}
          onChange={priceCents => updateTier({ ...tier, priceCents })} />
        <button type="button" className="quiet"
          aria-label={t(`Remove price tier: ${tier.label}`, `Preiskategorie entfernen: ${tier.label}`)}
          onClick={() => removeTier(tier.id)}>{t('Remove', 'Entfernen')}</button>
      </div>)}
    </div>}
    {totalPaid + performance.free > performance.capacity && <p className="production-plan-validation" role="status">{t(
      'Paid and free tickets exceed seat capacity.',
      'Verkaufte Karten und Freikarten überschreiten die Platzkapazität.',
    )}</p>}
    <div className="production-plan-actions">
      <button type="button" className="quiet" disabled={tiers.length >= 12} onClick={addTier}>
        {t('Add price tier', 'Preiskategorie hinzufügen')}
      </button>
      <button type="button" className="quiet" onClick={onRemove}>{t('Remove performance', 'Vorstellung entfernen')}</button>
    </div>
  </fieldset>;
}

export function ActualsEditor({ actuals, bookings, onChange }: {
  actuals: ActualEntry[];
  bookings: readonly Choice[];
  onChange: (actuals: ActualEntry[]) => void;
}) {
  const { t } = useLocale();
  function addActual() {
    if (actuals.length >= 500) return;
    const now = new Date();
    const date = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    onChange([...actuals, {
      id: crypto.randomUUID(),
      date,
      kind: 'expense',
      label: t('Actual entry', 'Ist-Buchung'),
      cents: 0,
    }]);
  }
  return <div className="production-plan-subsection">
    <div className="section-heading">
      <h3>{t('Theaterkasse actuals (reconciliation)', 'Abgleich Theaterkasse (Ist-Buchungen)')}</h3>
      <button type="button" disabled={actuals.length >= 500} onClick={addActual}>
        {t('Add actual entry', 'Ist-Buchung hinzufügen')}
      </button>
    </div>
    {actuals.length === 0 && <p>{t(
      'Record posted Theaterkasse income and expenses here to compare actuals against the production forecast.',
      'Gebuchte Einnahmen und Ausgaben aus der Theaterkasse hier erfassen, um Ist-Werte mit der Kalkulation abzugleichen.',
    )}</p>}
    {actuals.map(entry => <div key={entry.id} className="production-plan-fields production-plan-entry-row">
      <label>{t('Date', 'Datum')}
        <input type="date" value={entry.date} onChange={event => {
          if (event.target.value) onChange(replace(actuals, { ...entry, date: event.target.value }));
        }} />
      </label>
      <label>{t('Type', 'Art')}
        <select value={entry.kind} onChange={event => onChange(replace(actuals, {
          ...entry, kind: event.target.value === 'income' ? 'income' : 'expense',
        }))}>
          <option value="income">{t('Income', 'Einnahme')}</option>
          <option value="expense">{t('Expense', 'Ausgabe')}</option>
        </select>
      </label>
      <ChoiceField label={t('Allocation', 'Zuordnung')} value={entry.bookingId}
        placeholder={t('Shared production', 'Gemeinsame Produktion')}
        unavailable={t('Unavailable booking', 'Nicht verfügbares Gastspiel')}
        options={bookings}
        onChange={bookingId => onChange(replace(actuals, bookingId ? { ...entry, bookingId } : {
          id: entry.id, date: entry.date, kind: entry.kind, label: entry.label, cents: entry.cents,
          ...(entry.journalRef ? { journalRef: entry.journalRef } : {}),
        }))} />
      <TextField label={t('Description', 'Beschreibung')} value={entry.label}
        onChange={label => onChange(replace(actuals, { ...entry, label }))} />
      <NumberField label={t('Amount (€)', 'Betrag (€)')} value={entry.cents} scale={100} max={maxCents}
        onChange={cents => onChange(replace(actuals, { ...entry, cents }))} />
      <TextField label={t('Journal ref.', 'Journal-Ref.')} value={entry.journalRef ?? ''} optional
        onChange={journalRef => onChange(replace(actuals, journalRef.trim()
          ? { ...entry, journalRef }
          : { id: entry.id, date: entry.date, kind: entry.kind, label: entry.label, cents: entry.cents,
              ...(entry.bookingId ? { bookingId: entry.bookingId } : {}) }))} />
      <button type="button" className="quiet" aria-label={t(`Remove actual: ${entry.label}`, `Ist-Buchung entfernen: ${entry.label}`)}
        onClick={() => onChange(remove(actuals, entry.id))}>{t('Remove', 'Entfernen')}</button>
    </div>)}
  </div>;
}

export function TransportEditor({ transport, onChange }: {
  transport: VehicleRental[];
  onChange: (transport: VehicleRental[]) => void;
}) {
  const { t } = useLocale();
  return <div className="production-plan-subsection">
    <div className="section-heading">
      <h4>{t('Transport & rental vehicles', 'Transport & Mietfahrzeuge')}</h4>
      <button type="button" disabled={transport.length >= 20} onClick={() => onChange([...transport, {
        id: crypto.randomUUID(), vehicle: t('3.5t Van / Sprinter', 'Transporter 3,5t'), count: 1, days: 1, dailyRateCents: 0,
      }])}>{t('Add vehicle', 'Fahrzeug hinzufügen')}</button>
    </div>
    {transport.length === 0 && <p>{t('No rental vehicles planned for this booking.', 'Für dieses Gastspiel sind keine Mietfahrzeuge eingetragen.')}</p>}
    {transport.map(item => <div key={item.id} className="production-plan-fields production-plan-entry-row">
      <TextField label={t('Vehicle / truck', 'Fahrzeug / LKW')} value={item.vehicle}
        onChange={vehicle => onChange(replace(transport, { ...item, vehicle }))} />
      <NumberField label={t('Count', 'Anzahl')} value={item.count} max={50}
        onChange={count => onChange(replace(transport, { ...item, count: Math.max(1, count) }))} />
      <NumberField label={t('Days', 'Tage')} value={item.days} max={365}
        onChange={days => onChange(replace(transport, { ...item, days: Math.max(1, days) }))} />
      <NumberField label={t('Rate / day (€)', 'Tagespreis (€)')} value={item.dailyRateCents} scale={100} max={maxCents}
        onChange={dailyRateCents => onChange(replace(transport, { ...item, dailyRateCents }))} />
      <NumberField label={t('Fuel & extras (€)', 'Sprit & Nebenkosten (€)')} value={item.fuelAndExtraCents ?? 0} scale={100} max={maxCents}
        onChange={fuelAndExtraCents => onChange(replace(transport, { ...item, fuelAndExtraCents }))} />
      <label className="production-plan-check">
        <input type="checkbox" checked={item.incurred ?? false}
          onChange={event => onChange(replace(transport, { ...item, incurred: event.target.checked }))} />
        {t('Incurred', 'Bereits angefallen')}
      </label>
      <button type="button" className="quiet" aria-label={t(`Remove vehicle: ${item.vehicle}`, `Fahrzeug entfernen: ${item.vehicle}`)}
        onClick={() => onChange(remove(transport, item.id))}>{t('Remove', 'Entfernen')}</button>
    </div>)}
  </div>;
}

export function CostEditor({ heading, costs, onChange, booking = false }: {
  heading: string;
  costs: Cost[];
  onChange: (costs: Cost[]) => void;
  booking?: boolean;
}) {
  const { t } = useLocale();
  const Heading = booking ? 'h4' : 'h3';
  return <div className="production-plan-subsection">
    <div className="section-heading">
      <Heading>{heading}</Heading>
      <button type="button" disabled={costs.length >= 100} onClick={() => onChange([...costs, {
        id: crypto.randomUUID(), label: t('New expense', 'Neue Ausgabe'), cents: 0,
      }])}>{t('Add expense', 'Ausgabe hinzufügen')}</button>
    </div>
    {costs.map(cost => <div key={cost.id} className="production-plan-task">
      <TextField label={t('Expense', 'Ausgabe')} value={cost.label}
        onChange={label => onChange(replace(costs, { ...cost, label }))} />
      <NumberField label={t('Amount (€)', 'Betrag (€)')} value={cost.cents} scale={100} max={maxCents}
        onChange={cents => onChange(replace(costs, { ...cost, cents }))} />
      {booking && <label className="production-plan-check">
        <input type="checkbox" checked={cost.incurred ?? false}
          onChange={event => onChange(replace(costs, { ...cost, incurred: event.target.checked }))} />
        {t('Incurred', 'Bereits angefallen')}
      </label>}
      <button type="button" className="quiet" aria-label={t(`Remove expense: ${cost.label}`, `Ausgabe entfernen: ${cost.label}`)}
        onClick={() => onChange(remove(costs, cost.id))}>{t('Remove', 'Entfernen')}</button>
    </div>)}
  </div>;
}

function TextField({ label, value, optional = false, onChange }: {
  label: string;
  value: string;
  optional?: boolean;
  onChange: (value: string) => void;
}) {
  return <label>{label}<input required={!optional} maxLength={maxLabelLength} value={value}
    aria-invalid={(!optional && !value.trim()) || undefined} onChange={event => onChange(event.target.value)} /></label>;
}

function ChoiceField({ label, value, options, placeholder, unavailable, onChange }: {
  label: string;
  value?: string;
  options: readonly Choice[];
  placeholder: string;
  unavailable: string;
  onChange: (value?: string) => void;
}) {
  return <label>{label}
    <select value={value ?? ''} onChange={event => onChange(event.target.value || undefined)}>
      <option value="">{placeholder}</option>
      {value && !options.some(choice => choice.id === value) && <option value={value} disabled>{unavailable}</option>}
      {options.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
    </select>
  </label>;
}

type NumberFieldProps = {
  label: string;
  scale?: number;
  step?: number;
  max: number;
  placeholder?: string;
} & (
  | { value: number; onChange: (value: number) => void; optional?: false }
  | { value?: number; onChange: (value?: number) => void; optional: true }
);

function NumberField(props: NumberFieldProps) {
  const { label, value, scale = 1, step = 1, max, placeholder } = props;
  const { locale } = useLocale();
  const [editing, setEditing] = useState<string>();
  const isDecimal = scale > 1 || step < 1;
  const display = value === undefined ? '' : new Intl.NumberFormat(locale, {
    useGrouping: false, minimumFractionDigits: scale === 1 ? 0 : 2, maximumFractionDigits: isDecimal ? 2 : 0,
  }).format(value / scale);
  function parse(input: string) {
    if (!(isDecimal ? /^\d*(?:[.,]\d{0,2})?$/ : /^\d*$/).test(input)) return;
    const decimal = Number(input.replace(',', '.'));
    const next = scale === 1 ? decimal : Math.round(decimal * scale);
    if (Number.isInteger(next / step) && next <= max) return next;
  }
  return <label>{label}
    <input inputMode={isDecimal ? 'decimal' : 'numeric'} value={editing ?? display} placeholder={placeholder}
      aria-invalid={editing !== undefined && parse(editing) === undefined || undefined}
      onFocus={event => event.currentTarget.select()}
      onBlur={() => setEditing(undefined)}
      onChange={event => {
        const input = event.target.value;
        setEditing(input);
        const next = parse(input);
        if (props.optional && input === '') props.onChange(undefined);
        else if (next !== undefined) props.onChange(next);
      }} />
  </label>;
}

function replace<T extends { id: string }>(items: readonly T[], next: T): T[] {
  return items.map(item => item.id === next.id ? next : item);
}

function remove<T extends { id: string }>(items: readonly T[], id: string): T[] {
  return items.filter(item => item.id !== id);
}
