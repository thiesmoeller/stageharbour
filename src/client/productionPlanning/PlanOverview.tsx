import { useState } from 'react';
import {
  bookingTransportSummary, forecastBooking, performancePaidCount, reconcileProduction,
  summarizeTourLogistics, vehicleRentalCost, type Booking, type ForecastScenario, type ProductionPlan,
} from '../../shared/productionPlanning.js';
import { useLocale } from '../i18n.js';
import './productionPlanning.css';

export function PlanOverview({ plan, links = [], venues = [] }: {
  plan: ProductionPlan;
  links?: { href: string; label: string; id?: string }[];
  venues?: readonly { id: string; name: string }[];
}) {
  const { t, locale } = useLocale();
  const [includeOptions, setIncludeOptions] = useState(false);
  const [scenario, setScenario] = useState<ForecastScenario>('expected');
  const seatsValid = plan.bookings.every(b => b.status === 'cancelled' || b.performances.every(p => performancePaidCount(p) + p.free <= p.capacity));
  const reconciliation = seatsValid ? reconcileProduction(plan, includeOptions, scenario) : undefined;
  const summary = reconciliation?.forecast;
  const logistics = summarizeTourLogistics(plan, includeOptions);
  const currency = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' });
  const percent = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const money = (c: number) => currency.format(c / 100);
  const signedMoney = (c: number) => (c > 0 ? `+${money(c)}` : money(c));
  const areas = [
    { key: 'artistic', title: t('Artistic preparation', 'Künstlerische Vorbereitung') },
    { key: 'construction', title: t('Construction & setup', 'Bau & Aufbau') },
  ] as const;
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
  return <section className="production-plan-section">
    <div className="production-plan-readiness">{areas.map(({ key, title }) => {
      const tasks = plan.tasks.filter(task => task.area === key);
      const done = tasks.filter(task => task.done).length;
      return <article className="production-plan-card" key={key}>
        <h3>{title}</h3>
        {tasks.length ? <><progress value={done} max={tasks.length} aria-label={title} />
          <p>{t(`${done} of ${tasks.length} complete`, `${done} von ${tasks.length} erledigt`)}</p>
          <ul>{tasks.map(task => <li key={task.id}>{task.done ? '✓ ' : '○ '}{task.label}</li>)}</ul></> :
          <p>{t('No tasks yet.', 'Bisher keine Aufgaben.')}</p>}
      </article>;
    })}</div>
    {!!links.length && <nav aria-label={t('Construction documents', 'Bauunterlagen')} className="production-plan-actions">
      {links.map(link => <a key={link.href} href={link.href} rel="noreferrer">{link.label}</a>)}
    </nav>}
    <article className="production-plan-card">
      <h3>{t('Production forecast', 'Produktionskalkulation')}</h3>
      <div className="production-plan-fields">
        <label>{t('Attendance scenario', 'Auslastungsszenario')}
          <select value={scenario} onChange={event => {
            const value = event.target.value;
            if (value === 'expected' || value === 'conservative' || value === 'capacity') setScenario(value);
          }}>
            <option value="expected">{t('Expected', 'Erwartet')}</option>
            <option value="conservative">{t('75% of expected ticket sales', '75 % der erwarteten Verkäufe')}</option>
            <option value="capacity">{t('Full capacity', 'Ausverkauft')}</option>
          </select>
        </label>
        <label className="production-plan-check"><input type="checkbox" checked={includeOptions} onChange={event => setIncludeOptions(event.target.checked)} />
          {t('Include booking options', 'Gastspieloptionen einrechnen')}</label>
      </div>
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
        ].map(col => <th key={col} scope="col">{col}</th>)}</tr></thead>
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
            </details> : '–'}</td><td>{totals ? money(totals.contribution) : '–'}</td>
            {reconciliation?.hasActuals && <>
              <td>{actual && actual.actualCount > 0 ? <details><summary>{money(actual.actualContribution)}</summary>
                <dl><dt>{t('Actual income', 'Ist-Einnahmen')}</dt><dd>{money(actual.actualIncome)}</dd>
                  <dt>{t('Actual costs', 'Ist-Ausgaben')}</dt><dd>{money(actual.actualCosts)}</dd></dl>
              </details> : '–'}</td>
              <td>{actual && actual.actualCount > 0 ? signedMoney(actual.variance) : '–'}</td>
            </>}
          </tr>;
        })}</tbody>
      </table></div>}
    </article>
    {sortedBookings.length > 0 && <article className="production-plan-card" aria-label={t('Booked venues, conditions and transport', 'Gebuchte Spielstätten, Konditionen & Transport')}>
      <h3>{t('Booked venues, conditions & transport', 'Gebuchte Spielstätten, Konditionen & Transport')}</h3>
      <dl className="production-plan-logistics-kpis">
        <div>
          <dt>{t('Venues & shows', 'Spielstätten & Vorstellungen')}</dt>
          <dd>
            {logistics.activeBookingCount}
            <small>{t(
              `${logistics.confirmedCount} confirmed · ${logistics.optionCount} option · ${logistics.performanceCount} shows`,
              `${logistics.confirmedCount} bestätigt · ${logistics.optionCount} Option · ${logistics.performanceCount} Vorstellungen`,
            )}</small>
          </dd>
        </div>
        <div>
          <dt>{t('Trucks / vehicles to rent', 'LKW / Fahrzeuge zu mieten')}</dt>
          <dd>
            {logistics.totalVehicles}
            <small>{t(
              `${logistics.totalVehicleDays} vehicle-days · peak ${logistics.maxVehiclesPerBooking}/booking`,
              `${logistics.totalVehicleDays} Fahrzeugtage · max. ${logistics.maxVehiclesPerBooking}/Gastspiel`,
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
          return <section key={booking.id} className={`production-plan-venue-card status-${booking.status}${undecided ? ' excluded' : ''}`}>
            <div className="production-plan-venue-head">
              <div>
                <h4>{booking.label}</h4>
                {venueLabel && <small>{venueLabel}</small>}
              </div>
              <span className={`production-plan-badge status-${booking.status}`}>
                {bookingStatuses[booking.status]}{undecided ? t(' (excl.)', ' (o. Wertung)') : ''}
              </span>
            </div>
            <p className="production-plan-venue-meta">
              {dates.map(date => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(date))).join(' · ') || t('No dates yet', 'Noch keine Termine')}
              {' · '}
              {booking.performances.length === 1
                ? t('1 show', '1 Vorstellung')
                : t(`${booking.performances.length} shows`, `${booking.performances.length} Vorstellungen`)}
              {totalSeats > 0 && ` · ${totalPaid}/${totalSeats} ${t('seats', 'Plätze')}`}
              {stage && <> · <a rel="noreferrer" href={stage.href}>{t('Stage layout', 'Bühnenbild')}</a></>}
            </p>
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
          </section>;
        })}
      </div>
    </article>}
  </section>;
}

function firstDate(booking: ProductionPlan['bookings'][number]) {
  return booking.performances.map(p => p.date).sort()[0] ?? '9999-12-31';
}
