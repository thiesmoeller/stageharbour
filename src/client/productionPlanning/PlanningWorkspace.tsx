import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  MAX_VENUE_TEMPLATES, blankTerms, bookingTransportSummary, forecastBooking, performancePaidCount, reconcileProduction,
  summarizeTourLogistics, vehicleRentalCost, type Booking, type ForecastScenario, type ProductionPlan,
} from '../../shared/productionPlanning.js';
import {
  addDaysIso, findAvailabilityConflicts, findHolidayOverlaps,
  type ScheduleConflict,
} from '../../shared/schedule.js';
import { useLocale } from '../i18n.js';
import { syncProductionBookingsToSchedule, useWorkspaceSchedule } from '../schedule/scheduleStore.js';
import { ActualsEditor, BookingEditor, CostEditor, TemplateEditor } from './PlanEditor.js';
import { makeHandoff } from '../../shared/managementTransfer.js';
import { downloadBlob } from '../downloadBlob.js';
import './productionPlanning.css';

type Choice = { id: string; name: string };
type TabId = 'venues' | 'schedule' | 'checklist' | 'finances' | 'templates';

export function PlanningWorkspace({ plan, onChange, productionId, transferId = productionId, links = [], venues = [], layouts = [] }: {
  plan: ProductionPlan;
  onChange: (plan: ProductionPlan) => void;
  productionId?: string;
  transferId?: string;
  links?: { href: string; label: string; id?: string }[];
  venues?: readonly Choice[];
  layouts?: readonly Choice[];
}) {
  const { t, locale } = useLocale();
  const schedule = useWorkspaceSchedule();
  const tabIdPrefix = useId();
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const [activeTab, setActiveTab] = useState<TabId>('venues');
  const [transferError, setTransferError] = useState(false);
  const [includeOptions, setIncludeOptions] = useState(false);
  const [scenario, setScenario] = useState<ForecastScenario>('expected');
  const [editingBookingId, setEditingBookingId] = useState<string>();
  const [openedTemplateId, setOpenedTemplateId] = useState('');

  const venueNameMap = useMemo(() => new Map(venues.map(v => [v.id, v.name])), [venues]);

  useEffect(() => {
    if (!productionId) return;
    syncProductionBookingsToSchedule(productionId, plan, venueNameMap);
  }, [productionId, plan, venueNameMap]);

  const productionScheduleEvents = useMemo(
    () => productionId
      ? schedule.events.filter(e => e.eventType !== 'nicht_da' && e.productionId === productionId)
      : [],
    [productionId, schedule.events],
  );

  function bookingAvailabilityConflicts(booking: Booking): ScheduleConflict[] {
    if (!productionId || booking.status === 'cancelled') return [];
    const dates = [...new Set(booking.performances.map(p => p.date))];
    const byMember = new Map<string, ScheduleConflict>();
    for (const date of dates) {
      const found = findAvailabilityConflicts(schedule.events, schedule.members, {
        start: date, end: addDaysIso(date, 1), allDay: true,
      });
      for (const c of found) byMember.set(c.memberId, c);
    }
    return [...byMember.values()].sort((a, b) => a.memberName.localeCompare(b.memberName));
  }

  const seatsValid = plan.bookings.every(b => b.status === 'cancelled' || b.performances.every(p => performancePaidCount(p) + p.free <= p.capacity));
  const reconciliation = seatsValid ? reconcileProduction(plan, includeOptions, scenario) : undefined;
  const summary = reconciliation?.forecast;
  const logistics = summarizeTourLogistics(plan, includeOptions);

  const currency = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' });
  const percent = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const money = (c: number) => currency.format(c / 100);
  const signedMoney = (c: number) => (c > 0 ? `+${money(c)}` : money(c));

  const formatShows = (count: number) =>
    count === 1 ? t('1 show', '1 Vorstellung') : t(`${count} shows`, `${count} Vorstellungen`);
  const formatVehicleDays = (count: number) =>
    count === 1 ? t('1 vehicle-day', '1 Fahrzeugtag') : t(`${count} vehicle-days`, `${count} Fahrzeugtage`);

  const artisticTasks = plan.tasks.filter(task => task.area === 'artistic');
  const constructionTasks = plan.tasks.filter(task => task.area === 'construction');
  const artisticDone = artisticTasks.filter(task => task.done).length;
  const constructionDone = constructionTasks.filter(task => task.done).length;
  const totalTasks = plan.tasks.length;
  const doneTasks = artisticDone + constructionDone;

  const areas = [
    { key: 'artistic' as const, title: t('Artistic preparation', 'Künstlerische Vorbereitung'), tasks: artisticTasks, done: artisticDone },
    { key: 'construction' as const, title: t('Construction & setup', 'Bau & Aufbau'), tasks: constructionTasks, done: constructionDone },
  ];
  const bookingStatuses = { option: t('Option', 'Option'), confirmed: t('Confirmed', 'Bestätigt'), cancelled: t('Cancelled', 'Abgesagt') };
  const rentBasisLabels = {
    booking: t('per booking', 'pro Gastspiel'),
    performance: t('per show', 'pro Vorstellung'),
    day: t('per day', 'pro Tag'),
  };

  const sortedBookings = plan.bookings.toSorted((a, b) => firstDate(a).localeCompare(firstDate(b)));
  const resolveVenueName = (booking: Booking) =>
    venues.find(venue => venue.id === booking.venueId)?.name ?? booking.venueName;

  function conditionChips(booking: Booking): string[] {
    const { terms } = booking;
    const chips: string[] = [];
    if (terms.ticketOwner === 'host') {
      chips.push(t('Host keeps tickets', 'Veranstalter behält Karten'));
      if (terms.shareBps > 0) chips.push(t(`${percent.format(terms.shareBps / 100)}% group share`, `${percent.format(terms.shareBps / 100)} % Anteil Gruppe`));
      if (terms.guaranteeCents > 0) chips.push(t(`Min. guarantee ${money(terms.guaranteeCents)}`, `Mindestgage ${money(terms.guaranteeCents)}`));
    } else {
      chips.push(t('Group keeps tickets', 'Gruppe behält Karten'));
      if (terms.shareBps > 0) chips.push(t(`${percent.format(terms.shareBps / 100)}% venue share`, `${percent.format(terms.shareBps / 100)} % Anteil Spielstätte`));
    }
    if (terms.rentCents > 0) {
      const daysNote = terms.rentBasis === 'day' && terms.rentalDays !== undefined
        ? t(` (${terms.rentalDays} d)`, ` (${terms.rentalDays} T.)`) : '';
      chips.push(`${t('Rent', 'Miete')}: ${money(terms.rentCents)} ${rentBasisLabels[terms.rentBasis]}${daysNote}`);
    }
    if (terms.hourlyCents > 0 && terms.hours > 0) {
      chips.push(`${t('Tech', 'Technik')}: ${terms.hours} h × ${money(terms.hourlyCents)}`);
    }
    if (terms.perTicketCents) {
      chips.push(`+${money(terms.perTicketCents)} / ${t('ticket', 'Karte')}`);
    }
    if (terms.hostFeeCents > 0) {
      chips.push(`+${money(terms.hostFeeCents)} ${t('host fee', 'Honorar')}`);
    }
    return chips;
  }

  function addBooking() {
    const id = crypto.randomUUID();
    setActiveTab('venues');
    setEditingBookingId(id);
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

  function addTemplate() {
    const id = crypto.randomUUID();
    setOpenedTemplateId(id);
    onChange({ ...plan, venues: [...plan.venues, { id, name: t('New template', 'Neue Vorlage'), terms: blankTerms() }] });
  }

  function selectTab(next: TabId, focus = false) {
    setActiveTab(next);
    const el = tabRefs.current[next];
    if (el) {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (focus) el.focus();
    }
  }

  const tabs: { id: TabId; label: string; badge?: string }[] = [
    { id: 'venues', label: t('Venues & Transport', 'Spielstätten & Transport'), badge: String(plan.bookings.length) },
    ...(productionId ? [{ id: 'schedule' as const, label: t('Schedule', 'Termine'), badge: String(productionScheduleEvents.length) }] : []),
    { id: 'checklist', label: t('Checklist', 'Checkliste'), badge: `${doneTasks}/${totalTasks}` },
    { id: 'finances', label: t('Finances & Actuals', 'Finanzen & Ist'), badge: reconciliation?.hasActuals ? String(plan.actuals?.length ?? 0) : undefined },
    { id: 'templates', label: t('Venue Templates', 'Konditions-Vorlagen'), badge: String(plan.venues.length) },
  ];
  const tabOrder = tabs.map(tab => tab.id);

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, current: TabId) {
    const index = tabOrder.indexOf(current);
    let next: TabId | undefined;
    if (event.key === 'ArrowRight') next = tabOrder[(index + 1) % tabOrder.length];
    else if (event.key === 'ArrowLeft') next = tabOrder[(index - 1 + tabOrder.length) % tabOrder.length];
    else if (event.key === 'Home') next = tabOrder[0];
    else if (event.key === 'End') next = tabOrder[tabOrder.length - 1];
    if (next) {
      event.preventDefault();
      selectTab(next, true);
    }
  }

  const tabDomId = (id: TabId) => `${tabIdPrefix}-tab-${id}`;

  return <div className="production-plan-workspace">
    <header className="production-plan-sticky-bar" aria-label={t('Live production summary', 'Live-Produktionsübersicht')}>
      <dl className="production-plan-summary-kpis">
        <div>
          <dt>{t('Production result', 'Produktionsergebnis')}</dt>
          <dd>
            {summary ? money(summary.result) : t('Check seats', 'Plätze prüfen')}
            <small>
              {reconciliation?.hasActuals
                ? t(
                  `Actual ${money(reconciliation.actual.result)} (${signedMoney(reconciliation.variance.result)})`,
                  `Ist ${money(reconciliation.actual.result)} (${signedMoney(reconciliation.variance.result)})`,
                )
                : summary
                  ? t(
                    `Bookings ${money(summary.contribution)} − Shared ${money(summary.sharedCosts)}`,
                    `Gastspiele ${money(summary.contribution)} − Gemeinsam ${money(summary.sharedCosts)}`,
                  )
                  : t('Seat counts exceed capacity', 'Platzanzahl überschreitet Kapazität')}
            </small>
          </dd>
        </div>
        <div>
          <dt>{t('Booked venues', 'Gebuchte Spielstätten')}</dt>
          <dd>
            {logistics.activeBookingCount}
            <small>{t(
              `${logistics.confirmedCount} confirmed · ${logistics.optionCount} option · ${formatShows(logistics.performanceCount)}`,
              `${logistics.confirmedCount} bestätigt · ${logistics.optionCount} Option · ${formatShows(logistics.performanceCount)}`,
            )}</small>
          </dd>
        </div>
        <div>
          <dt>{t('Trucks to rent', 'LKW / Fahrzeuge')}</dt>
          <dd>
            {logistics.totalVehicles}
            <small>{`${formatVehicleDays(logistics.totalVehicleDays)} · ${money(logistics.totalTransportCents)}`}</small>
          </dd>
        </div>
        <div>
          <dt>{t('Checklist', 'Checkliste')}</dt>
          <dd>
            {doneTasks}/{totalTasks}
            <small>{t(
              `${artisticDone}/${artisticTasks.length} artistic · ${constructionDone}/${constructionTasks.length} build`,
              `${artisticDone}/${artisticTasks.length} künstlerisch · ${constructionDone}/${constructionTasks.length} Bau`,
            )}</small>
          </dd>
        </div>
      </dl>

      <div className="production-plan-bar-footer">
        <div role="tablist" className="production-plan-tablist"
          aria-label={t('Production planning sections', 'Bereiche der Produktionsplanung')}>
          {tabs.map(tab => {
            const selected = activeTab === tab.id;
            return <button
              key={tab.id}
              ref={el => { tabRefs.current[tab.id] = el; }}
              id={tabDomId(tab.id)}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => selectTab(tab.id)}
              onKeyDown={event => onTabKeyDown(event, tab.id)}
            >
              <span>{tab.label}</span>
              {tab.badge && <span className="production-plan-tab-badge">{tab.badge}</span>}
            </button>;
          })}
        </div>

        <div className="production-plan-scenario-controls">
          <label className="production-plan-inline-select">
            <span>{t('Attendance scenario', 'Auslastungsszenario')}</span>
            <select value={scenario} onChange={event => {
              const value = event.target.value;
              if (value === 'expected' || value === 'conservative' || value === 'capacity') setScenario(value);
            }}>
              <option value="expected">{t('Expected', 'Erwartet')}</option>
              <option value="conservative">{t('75% of expected ticket sales', '75 % der erwarteten Verkäufe')}</option>
              <option value="capacity">{t('Full capacity', 'Ausverkauft')}</option>
            </select>
          </label>
          <label className="production-plan-check">
            <input type="checkbox" checked={includeOptions} onChange={event => setIncludeOptions(event.target.checked)} />
            <span>{t('Include booking options', 'Gastspieloptionen einrechnen')}</span>
          </label>
        </div>
      </div>
    </header>

    {activeTab === 'venues' && <div role="tabpanel" aria-labelledby={tabDomId('venues')}>
      <div className="production-plan-panel-body">
        {!!links.length && <nav aria-label={t('Construction documents', 'Bauunterlagen')} className="production-plan-links">
          <span className="production-plan-links-label">{t('Stage layouts', 'Bühnenbilder')}:</span>
          {links.map(link => <a key={link.href} href={link.href} rel="noreferrer">{link.label}</a>)}
        </nav>}

        <article className="production-plan-card" aria-label={t('Booked venues, conditions and transport', 'Gebuchte Spielstätten, Konditionen & Transport')}>
          <div className="section-heading">
            <h3>{t('Booked venues, conditions & transport', 'Gebuchte Spielstätten, Konditionen & Transport')}</h3>
            <button type="button" disabled={plan.bookings.length >= 50} onClick={addBooking}>
              {t('Add booking', 'Gastspiel hinzufügen')}
            </button>
          </div>

          {sortedBookings.length === 0 ? <p>{t('No bookings yet.', 'Bisher sind keine Gastspiele eingetragen.')}</p> : <>
            <dl className="production-plan-logistics-kpis">
              <div>
                <dt>{t('Venues & shows', 'Spielstätten & Vorstellungen')}</dt>
                <dd>
                  {logistics.activeBookingCount}
                  <small>{t(
                    `${logistics.confirmedCount} confirmed · ${logistics.optionCount} option · ${formatShows(logistics.performanceCount)}`,
                    `${logistics.confirmedCount} bestätigt · ${logistics.optionCount} Option · ${formatShows(logistics.performanceCount)}`,
                  )}</small>
                </dd>
              </div>
              <div>
                <dt>{t('Trucks / vehicles to rent', 'LKW / Fahrzeuge zu mieten')}</dt>
                <dd>
                  {logistics.totalVehicles}
                  <small>{t(
                    `${formatVehicleDays(logistics.totalVehicleDays)} · peak ${logistics.maxVehiclesPerBooking}/booking`,
                    `${formatVehicleDays(logistics.totalVehicleDays)} · max. ${logistics.maxVehiclesPerBooking}/Gastspiel`,
                  )}</small>
                </dd>
              </div>
              <div>
                <dt>{t('Transport costs', 'Transportkosten')}</dt>
                <dd>
                  {money(logistics.totalTransportCents)}
                  <small>{t('Rentals, fuel & extras', 'Miete, Sprit & Nebenkosten')}</small>
                </dd>
              </div>
              <div>
                <dt>{t('Fixed venue & tech costs', 'Fixe Miete & Technik')}</dt>
                <dd>
                  {money(logistics.totalVenueFixedCents)}
                  <small>{t('Rent + billable hours', 'Miete + abrechenbare Stunden')}</small>
                </dd>
              </div>
            </dl>

            <div className="production-plan-venue-grid">
              {sortedBookings.map(booking => {
                const totals = seatsValid ? forecastBooking(booking, scenario) : undefined;
                const transport = bookingTransportSummary(booking);
                const dates = [...new Set(booking.performances.map(p => p.date))].sort();
                const totalSeats = booking.performances.reduce((sum, p) => sum + p.capacity, 0);
                const totalPaid = booking.performances.reduce((sum, p) => sum + performancePaidCount(p), 0);
                const stage = links.find(link => link.id && link.id === booking.layoutId);
                const venueLabel = resolveVenueName(booking);
                const chips = conditionChips(booking);
                const undecided = booking.status === 'option' && !includeOptions;
                const isEditing = editingBookingId === booking.id;
                const conflicts = bookingAvailabilityConflicts(booking);

                return <section key={booking.id}
                  className={`production-plan-venue-card status-${booking.status}${undecided ? ' excluded' : ''}${isEditing ? ' is-editing' : ''}`}>
                  <div className="production-plan-venue-head">
                    <div>
                      <h4>{booking.label || t('Untitled booking', 'Unbenanntes Gastspiel')}</h4>
                      {venueLabel && <small>{venueLabel}</small>}
                    </div>
                    <div className="production-plan-venue-head-actions">
                      <span className={`production-plan-badge status-${booking.status}`}>
                        {bookingStatuses[booking.status]}{undecided ? t(' (excl.)', ' (o. Wertung)') : ''}
                      </span>
                      <button type="button" className={isEditing ? '' : 'quiet'}
                        aria-expanded={isEditing}
                        onClick={() => setEditingBookingId(isEditing ? undefined : booking.id)}>
                        {isEditing ? t('Done', 'Fertig') : t('Edit', 'Bearbeiten')}
                      </button>
                    </div>
                  </div>
                  <p className="production-plan-venue-meta">
                    {dates.map(date => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(date))).join(' · ') || t('No dates yet', 'Noch keine Termine')}
                    {' · '}
                    {formatShows(booking.performances.length)}
                    {totalSeats > 0 && ` · ${totalPaid}/${totalSeats} ${t('seats', 'Plätze')}`}
                    {stage && <> · <a rel="noreferrer" href={stage.href}>{t('Stage layout', 'Bühnenbild')}</a></>}
                  </p>
                  {productionId && dates.length > 0 && booking.status !== 'cancelled' && (
                    <div className="production-plan-availability-row">
                      {conflicts.length > 0 ? (
                        <span className="production-plan-badge status-option">
                          ⚠ {t(
                            `${conflicts.length} unavailable: ${conflicts.map(c => c.memberName).join(', ')}`,
                            `${conflicts.length} nicht da: ${conflicts.map(c => c.memberName).join(', ')}`,
                          )}
                        </span>
                      ) : (
                        <span className="production-plan-badge status-confirmed">
                          ✓ {t(`All ${schedule.members.length} available`, `Alle ${schedule.members.length} verfügbar`)}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="production-plan-venue-block">
                    <h5>{t('Conditions', 'Konditionen')}</h5>
                    <ul className="production-plan-chips">
                      {chips.map(chip => <li key={chip}>{chip}</li>)}
                    </ul>
                  </div>
                  <div className="production-plan-venue-block">
                    <h5>{t('Transport & trucks', 'Transport & Fahrzeuge')}</h5>
                    {transport.items.length > 0 ? <ul className="production-plan-transport-list">
                      {transport.items.map(item => <li key={item.id}>
                        <span>{item.count}× {item.vehicle} · {t(`${item.days} d`, `${item.days} T.`)}</span>
                        <strong>{money(vehicleRentalCost(item))}</strong>
                      </li>)}
                    </ul> : <p className="muted">{t('No rental vehicles planned.', 'Keine Mietfahrzeuge eingetragen.')}</p>}
                  </div>
                  {totals && <dl className="production-plan-venue-costs">
                    <div><dt>{t('Income', 'Einnahmen')}</dt><dd>{money(totals.income)}</dd></div>
                    <div><dt>{t('Venue & tech', 'Miete & Technik')}</dt><dd>{money(totals.rent + totals.hourly + totals.share)}</dd></div>
                    <div><dt>{t('Transport', 'Transport')}</dt><dd>{money(totals.transport)}</dd></div>
                    <div><dt>{t('Contribution', 'Deckungsbeitrag')}</dt><dd>{money(totals.contribution)}</dd></div>
                  </dl>}
                  {isEditing && <BookingEditor
                    inline
                    booking={booking}
                    initiallyOpen
                    templates={plan.venues}
                    venues={venues}
                    layouts={layouts}
                    onChange={next => onChange({ ...plan, bookings: replace(plan.bookings, next) })}
                    onRemove={() => {
                      setEditingBookingId(undefined);
                      onChange({
                        ...plan,
                        bookings: remove(plan.bookings, booking.id),
                        actuals: plan.actuals?.map(entry => entry.bookingId === booking.id ? { ...entry, bookingId: undefined } : entry),
                      });
                    }}
                  />}
                </section>;
              })}
            </div>
          </>}
        </article>
      </div>
    </div>}

    {activeTab === 'schedule' && productionId && <div role="tabpanel" aria-labelledby={tabDomId('schedule')}>
      <div className="production-plan-panel-body">
        <article className="production-plan-card">
          <div className="section-heading">
            <h3>{t('Production schedule & team availability', 'Produktionszeitplan & Team-Verfügbarkeit')}</h3>
            <a href="#/next/schedule">{t('Open full team calendar', 'Gesamten Team-Kalender öffnen')}</a>
          </div>
          <p className="muted" style={{ marginTop: 0 }}>
            {t(
              'Bookings automatically sync here as confirmed or option performances. Rehearsals, build days and absences (Nicht da) are checked for conflicts.',
              'Gastspiele erscheinen hier automatisch als bestätigte oder geplante Aufführungen. Proben, Aufbautermine und Abwesenheiten (Nicht da) werden auf Konflikte geprüft.',
            )}
          </p>
          {productionScheduleEvents.length === 0 ? (
            <p>{t('No scheduled dates for this production yet.', 'Für diese Produktion sind noch keine Termine eingetragen.')}</p>
          ) : (
            <div className="production-plan-schedule-list">
              {productionScheduleEvents.map(evt => {
                const conflicts = findAvailabilityConflicts(schedule.events, schedule.members, evt);
                const holidays = findHolidayOverlaps(schedule.holidays, evt);
                const dateFmt = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
                const startText = dateFmt.format(new Date(`${evt.start.slice(0, 10)}T00:00:00Z`));
                const timeText = evt.allDay ? '' : ` · ${evt.start.slice(11, 16)}–${evt.end.slice(11, 16)}`;
                return <div key={evt.id} className="production-plan-schedule-row">
                  <div>
                    <strong>{evt.title}</strong>
                    <small>{startText}{timeText}{evt.location ? ` · ${evt.location}` : ''}{evt.comment ? ` · ${evt.comment}` : ''}</small>
                  </div>
                  <div className="production-plan-venue-head-actions">
                    {holidays.map(h => <span key={h.id} className="production-plan-badge status-cancelled">{h.name}</span>)}
                    {conflicts.length > 0 ? (
                      <span className="production-plan-badge status-option">
                        ⚠ {t(
                          `${conflicts.length} unavailable: ${conflicts.map(c => c.memberName).join(', ')}`,
                          `${conflicts.length} nicht da: ${conflicts.map(c => c.memberName).join(', ')}`,
                        )}
                      </span>
                    ) : (
                      <span className="production-plan-badge status-confirmed">
                        ✓ {t(`All ${schedule.members.length} available`, `Alle ${schedule.members.length} verfügbar`)}
                      </span>
                    )}
                  </div>
                </div>;
              })}
            </div>
          )}
        </article>
      </div>
    </div>}

    {activeTab === 'checklist' && <div role="tabpanel" aria-labelledby={tabDomId('checklist')}>
      <div className="production-plan-panel-body">
        <p>{t('This legacy checklist is read-only. Plan new tasks in Production management.',
          'Diese frühere Checkliste ist schreibgeschützt. Neue Aufgaben in der Produktionsleitung anlegen.')}</p>
        {transferId && <>
          <p>{t('The operational file includes reference IDs, departments, task completion, booking status and show dates. It excludes titles, notes, prices and budgets.',
            'Die Übernahmedatei enthält Referenz-IDs, Bereiche, Aufgabenfortschritt, Buchungsstatus und Vorstellungstage. Titel, Notizen, Preise und Budgets bleiben privat.')}</p>
          <div className="production-plan-actions">
            <button type="button" className="quiet" onClick={() => {
              setTransferError(false);
              try {
                const file = makeHandoff(plan, transferId);
                downloadBlob(new Blob([JSON.stringify(file)], { type: 'application/json' }), 'stageharbour-operational.json');
              } catch { setTransferError(true); }
            }}>{t('Download operational file', 'Übernahmedatei herunterladen')}</button>
            {productionId && <a href={`#/next/productions/${productionId}/management/transfer`}>{t('Review transfer', 'Übernahme prüfen')}</a>}
          </div>
          {transferError && <p role="alert">{t('Check show dates before exporting.', 'Vor dem Export die Vorstellungstage prüfen.')}</p>}
        </>}
        <div className="production-plan-readiness">
          {areas.map(({ key, title, tasks, done }) => <article className="production-plan-card" key={key}>
            <div className="production-plan-checklist-head">
              <h3>{title}</h3>
              <span className="production-plan-checklist-count">
                {t(`${done} of ${tasks.length} complete`, `${done} von ${tasks.length} erledigt`)}
              </span>
            </div>
            {tasks.length > 0 && <progress value={done} max={tasks.length} aria-label={title} />}
            <ul>{tasks.map(task => <li key={task.id}>{task.done ? '✓ ' : '○ '}{task.label}</li>)}</ul>
          </article>)}
        </div>
      </div>
    </div>}

    {activeTab === 'finances' && <div role="tabpanel" aria-labelledby={tabDomId('finances')}>
      <div className="production-plan-panel-body">
        <article className="production-plan-card">
          <h3>{t('Production forecast', 'Produktionskalkulation')}</h3>
          {!summary && <p role="status">{t('Correct the seat counts to calculate a production forecast.', 'Platzanzahl korrigieren, um die Produktion zu kalkulieren.')}</p>}
          {summary && <dl className="production-plan-totals">
            <div><dt>{t('Booking contribution', 'Deckungsbeitrag Gastspiele')}</dt><dd>{money(summary.contribution)}</dd></div>
            <div><dt>{t('Shared production costs', 'Gemeinsame Produktionskosten')}</dt><dd>{money(summary.sharedCosts)}</dd></div>
            <div><dt>{t('Production result', 'Produktionsergebnis')}</dt><dd>{money(summary.result)}</dd></div>
            {reconciliation?.hasActuals && <>
              <div><dt>{t('Actual result (Theaterkasse)', 'Ist-Ergebnis (Theaterkasse)')}</dt><dd>{money(reconciliation.actual.result)}</dd></div>
              <div><dt>{t('Variance (actual vs. forecast)', 'Abweichung (Ist − Plan)')}</dt><dd>{signedMoney(reconciliation.variance.result)}</dd></div>
            </>}
          </dl>}
          {reconciliation?.hasActuals && reconciliation.shared.count > 0 && <p className="muted">
            {t(
              `Shared actuals: ${money(reconciliation.shared.income)} income · ${money(reconciliation.shared.costs)} costs (budget ${money(summary!.sharedCosts)})`,
              `Gemeinsame Ist-Buchungen: ${money(reconciliation.shared.income)} Einnahmen · ${money(reconciliation.shared.costs)} Ausgaben (Plan ${money(summary!.sharedCosts)})`,
            )}
          </p>}
          {plan.bookings.length > 0 && <div className="table-scroll"><table>
            <thead><tr>{[t('Booking', 'Gastspiel'), t('Date', 'Termin'), t('Status', 'Status'), t('Income', 'Einnahmen'),
              t('Direct costs', 'Direkte Kosten'), t('Contribution', 'Deckungsbeitrag'),
              ...(reconciliation?.hasActuals ? [t('Actual', 'Ist'), t('Variance', 'Abweichung')] : []),
              '',
            ].map((col, idx) => <th key={col || `actions-${idx}`} scope="col">{col}</th>)}</tr></thead>
            <tbody>{sortedBookings.map(booking => {
              const totals = seatsValid ? forecastBooking(booking, scenario) : undefined;
              const actual = reconciliation?.bookings.get(booking.id);
              const dates = [...new Set(booking.performances.map(p => p.date))].sort();
              const stage = links.find(link => link.id && link.id === booking.layoutId);
              const venueLabel = resolveVenueName(booking);
              const undecided = booking.status === 'option' && !includeOptions;
              return <tr key={booking.id}>
                <th scope="row">{booking.label}{venueLabel && <small>{venueLabel}</small>} {stage && <a rel="noreferrer" href={stage.href}>{t('Stage layout', 'Bühnenbild')}</a>}</th>
                <td>{dates.map(date => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(date))).join(' · ') || '–'}</td>
                <td>{bookingStatuses[booking.status]}{undecided && t(' · excluded', ' · nicht eingerechnet')}</td>
                <td>{totals ? money(totals.income) : '–'}</td>
                <td>{totals ? <details><summary>{money(totals.directCosts)}</summary>
                  <dl><dt>{t('Rent', 'Miete')}</dt><dd>{money(totals.rent)}</dd>
                    <dt>{t('Transport / vehicles', 'Transport / Fahrzeuge')}</dt><dd>{money(totals.transport)}</dd>
                    <dt>{t('Hours', 'Stundenkosten')}</dt><dd>{money(totals.hourly)}</dd>
                    <dt>{t('Venue share', 'Anteil Spielstätte')}</dt><dd>{money(totals.share)}</dd>
                    <dt>{t('Other expenses', 'Weitere Kosten')}</dt><dd>{money(totals.directCosts - totals.rent - totals.transport - totals.hourly - totals.share)}</dd></dl>
                </details> : '–'}</td>
                <td>{totals ? money(totals.contribution) : '–'}</td>
                {reconciliation?.hasActuals && <>
                  <td>{actual && actual.actualCount > 0 ? <details><summary>{money(actual.actualContribution)}</summary>
                    <dl><dt>{t('Actual income', 'Ist-Einnahmen')}</dt><dd>{money(actual.actualIncome)}</dd>
                      <dt>{t('Actual costs', 'Ist-Ausgaben')}</dt><dd>{money(actual.actualCosts)}</dd></dl>
                  </details> : '–'}</td>
                  <td>{actual && actual.actualCount > 0 ? signedMoney(actual.variance) : '–'}</td>
                </>}
                <td>
                  <button type="button" className="quiet" onClick={() => {
                    setEditingBookingId(booking.id);
                    selectTab('venues');
                  }}>{t('Edit', 'Bearbeiten')}</button>
                </td>
              </tr>;
            })}</tbody>
          </table></div>}
        </article>

        <section className="production-plan-card production-plan-editor">
          <CostEditor heading={t('Production expenses', 'Produktionskosten')} costs={plan.costs}
            onChange={costs => onChange({ ...plan, costs })} />
        </section>

        <section className="production-plan-card production-plan-editor">
          <ActualsEditor actuals={plan.actuals ?? []}
            bookings={plan.bookings.map(booking => ({ id: booking.id, name: booking.label || t('Untitled booking', 'Unbenanntes Gastspiel') }))}
            onChange={actuals => onChange({ ...plan, actuals })} />
        </section>
      </div>
    </div>}

    {activeTab === 'templates' && <div role="tabpanel" aria-labelledby={tabDomId('templates')}>
      <div className="production-plan-panel-body">
        <section className="production-plan-card production-plan-editor">
          <div className="section-heading">
            <h3>{t('Venue terms templates', 'Vorlagen für Spielstättenkonditionen')}</h3>
            <button type="button" disabled={plan.venues.length >= MAX_VENUE_TEMPLATES} onClick={addTemplate}>
              {t('Add template', 'Vorlage hinzufügen')}
            </button>
          </div>
          <p className="muted">{t(
            'Templates copy their terms into a booking as a snapshot. Editing a template later does not change existing bookings.',
            'Vorlagen kopieren ihre Konditionen als Momentaufnahme in ein Gastspiel. Spätere Änderungen an einer Vorlage verändern bestehende Gastspiele nicht.',
          )}</p>
          {plan.venues.length === 0 && <p>{t('No venue terms templates yet.', 'Bisher sind keine Vorlagen für Spielstättenkonditionen eingetragen.')}</p>}
          {plan.venues.map(template => <TemplateEditor key={template.id} template={template}
            initiallyOpen={template.id === openedTemplateId} venues={venues}
            onChange={next => onChange({ ...plan, venues: replace(plan.venues, next) })}
            onRemove={() => onChange({ ...plan, venues: remove(plan.venues, template.id) })} />)}
        </section>
      </div>
    </div>}
  </div>;
}

function firstDate(booking: ProductionPlan['bookings'][number]) {
  return booking.performances.map(p => p.date).sort()[0] ?? '9999-12-31';
}

function replace<T extends { id: string }>(items: readonly T[], next: T): T[] {
  return items.map(item => item.id === next.id ? next : item);
}

function remove<T extends { id: string }>(items: readonly T[], id: string): T[] {
  return items.filter(item => item.id !== id);
}
