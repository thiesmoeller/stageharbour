import { useState } from 'react';
import { forecastBooking, performancePaidCount, reconcileProduction, type ForecastScenario, type ProductionPlan } from '../../shared/productionPlanning.js';
import { useLocale } from '../i18n.js';
import './productionPlanning.css';

export function PlanOverview({ plan, links = [] }: {
  plan: ProductionPlan;
  links?: { href: string; label: string; id?: string }[];
}) {
  const { t, locale } = useLocale();
  const [includeOptions, setIncludeOptions] = useState(false);
  const [scenario, setScenario] = useState<ForecastScenario>('expected');
  const seatsValid = plan.bookings.every(b => b.status === 'cancelled' || b.performances.every(p => performancePaidCount(p) + p.free <= p.capacity));
  const reconciliation = seatsValid ? reconcileProduction(plan, includeOptions, scenario) : undefined;
  const summary = reconciliation?.forecast;
  const currency = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' });
  const money = (c: number) => currency.format(c / 100);
  const signedMoney = (c: number) => (c > 0 ? `+${money(c)}` : money(c));
  const areas = [
    { key: 'artistic', title: t('Artistic preparation', 'Künstlerische Vorbereitung') },
    { key: 'construction', title: t('Construction & setup', 'Bau & Aufbau') },
  ] as const;
  const bookingStatuses = { option: t('Option', 'Option'), confirmed: t('Confirmed', 'Bestätigt'), cancelled: t('Cancelled', 'Abgesagt') };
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
        <tbody>{plan.bookings.toSorted((a, b) => firstDate(a).localeCompare(firstDate(b))).map(booking => {
          const totals = seatsValid ? forecastBooking(booking, scenario) : undefined;
          const actual = reconciliation?.bookings.get(booking.id);
          const dates = [...new Set(booking.performances.map(p => p.date))].sort();
          const stage = links.find(link => link.id && link.id === booking.layoutId);
          const undecided = booking.status === 'option' && !includeOptions;
          return <tr key={booking.id}>
            <th scope="row">{booking.label}{booking.venueName && <small>{booking.venueName}</small>} {stage && <a rel="noreferrer" href={stage.href}>{t('Stage layout', 'Bühnenbild')}</a>}</th>
            <td>{dates.map(date => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(date))).join(' · ') || '–'}</td>
            <td>{bookingStatuses[booking.status]}{undecided && t(' · excluded', ' · nicht eingerechnet')}</td>
            <td>{totals ? money(totals.income) : '–'}</td>
            <td>{totals ? <details><summary>{money(totals.directCosts)}</summary>
              <dl><dt>{t('Rent', 'Miete')}</dt><dd>{money(totals.rent)}</dd>
                <dt>{t('Hours', 'Stundenkosten')}</dt><dd>{money(totals.hourly)}</dd>
                <dt>{t('Venue share', 'Anteil Spielstätte')}</dt><dd>{money(totals.share)}</dd>
                <dt>{t('Other expenses', 'Weitere Kosten')}</dt><dd>{money(totals.directCosts - totals.rent - totals.hourly - totals.share)}</dd></dl>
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
  </section>;
}

function firstDate(booking: ProductionPlan['bookings'][number]) {
  return booking.performances.map(p => p.date).sort()[0] ?? '9999-12-31';
}
