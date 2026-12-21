import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  evaluateGastspiel,
  gastspielOverviewSchema,
  gastspielScenarioSchema,
  productionRoyaltyTermsSchema,
  venueFinancialConditionsSchema,
  type GastspielOverview,
  type GastspielRentBasis,
  type GastspielRoyaltyBasis,
  type GastspielScenario,
  type GastspielStatus,
  type GastspielTicketOwner,
  type VenueFinancialConditions,
} from '../../shared/gastspielPlanning.js';
import { ApiError, request } from '../api.js';
import { useLocale } from '../i18n.js';

function formatEur(cents: number, language: string): string {
  return new Intl.NumberFormat(language === 'de' ? 'de-DE' : 'en-GB', {
    style: 'currency',
    currency: 'EUR',
  }).format(cents / 100);
}

function parseEur(raw: string): number {
  const normalized = raw.trim().replace(',', '.');
  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) : 0;
}

function parsePctToBps(raw: string): number {
  const normalized = raw.trim().replace(',', '.');
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(10_000, Math.round(num * 100));
}

function formatConditionsSummary(v: VenueFinancialConditions, language: string, t: (en: string, de: string) => string): string {
  if (!v.configured) return t('Not configured yet', 'Noch nicht hinterlegt');
  const parts: string[] = [];
  const { terms } = v;
  parts.push(terms.ticketOwner === 'group' ? t('Group tickets', 'Eigenkasse') : t('Host tickets', 'Veranstalterkasse'));
  if (terms.rentCents > 0) {
    const basis = terms.rentBasis === 'day' ? t('/day', '/Tag') : terms.rentBasis === 'performance' ? t('/show', '/Vorst.') : '';
    parts.push(`${t('Rent', 'Miete')} ${formatEur(terms.rentCents, language)}${basis}`);
  }
  if (terms.shareBps > 0) {
    const pct = (terms.shareBps / 100).toFixed(terms.shareBps % 100 === 0 ? 0 : 1);
    parts.push(terms.ticketOwner === 'group' ? `${pct}% ${t('venue share', 'Hausanteil')}` : `${pct}% ${t('group share', 'Gruppenanteil')}`);
  }
  if (terms.guaranteeCents > 0) parts.push(`${t('Guarantee', 'Garantie')} ${formatEur(terms.guaranteeCents, language)}`);
  if (terms.hostFeeCents > 0) parts.push(`${t('Fee', 'Gage')} ${formatEur(terms.hostFeeCents, language)}`);
  if (terms.perTicketCents > 0) parts.push(`${formatEur(terms.perTicketCents, language)}/${t('ticket', 'Ticket')}`);
  if (terms.hourlyCents > 0 && terms.hours > 0) {
    parts.push(`${terms.hours}h × ${formatEur(terms.hourlyCents, language)}`);
  }
  return parts.join(' · ');
}

export function GastspielPlanner({ workspaceId, canEdit }: { workspaceId: string; canEdit: boolean }) {
  const { language, t } = useLocale();
  const base = `/api/workspaces/${workspaceId}/finance/gastspiel`;

  const [overview, setOverview] = useState<GastspielOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Venue conditions inline editor state
  const [editingVenueId, setEditingVenueId] = useState<string | null>(null);
  const [vcSeats, setVcSeats] = useState('');
  const [vcTicketOwner, setVcTicketOwner] = useState<GastspielTicketOwner>('group');
  const [vcRent, setVcRent] = useState('0');
  const [vcRentBasis, setVcRentBasis] = useState<GastspielRentBasis>('booking');
  const [vcSharePct, setVcSharePct] = useState('0');
  const [vcGuarantee, setVcGuarantee] = useState('0');
  const [vcHostFee, setVcHostFee] = useState('0');
  const [vcPerTicket, setVcPerTicket] = useState('0');
  const [vcHourly, setVcHourly] = useState('0');
  const [vcHours, setVcHours] = useState('0');
  const [vcNotes, setVcNotes] = useState('');

  // Production text rights editor state
  const [selectedProdId, setSelectedProdId] = useState('');
  const [royaltyHolder, setRoyaltyHolder] = useState('');
  const [royaltyPct, setRoyaltyPct] = useState('10');
  const [royaltyMinEur, setRoyaltyMinEur] = useState('75.00');
  const [royaltyBasis, setRoyaltyBasis] = useState<GastspielRoyaltyBasis>('gross');
  const [royaltyNotes, setRoyaltyNotes] = useState('');

  // Interactive Gastspiel calculator state
  const [editingScenarioId, setEditingScenarioId] = useState<string | null>(null);
  const [calcVenueId, setCalcVenueId] = useState('');
  const [calcVenueName, setCalcVenueName] = useState('');
  const [calcTitle, setCalcTitle] = useState('');
  const [calcStatus, setCalcStatus] = useState<GastspielStatus>('evaluating');
  const [calcShows, setCalcShows] = useState('1');
  const [calcDays, setCalcDays] = useState('1');
  const [calcMaxSeats, setCalcMaxSeats] = useState('100');
  const [calcFreeSeats, setCalcFreeSeats] = useState('5');
  const [calcExpectedPaid, setCalcExpectedPaid] = useState('60');
  const [calcTicketPrice, setCalcTicketPrice] = useState('15.00');
  const [calcTransport, setCalcTransport] = useState('0');
  const [calcExtra, setCalcExtra] = useState('0');
  const [calcNotes, setCalcNotes] = useState('');
  // Calculator terms snapshot (auto-filled from venue, editable per offer)
  const [calcTicketOwner, setCalcTicketOwner] = useState<GastspielTicketOwner>('group');
  const [calcRent, setCalcRent] = useState('0');
  const [calcRentBasis, setCalcRentBasis] = useState<GastspielRentBasis>('booking');
  const [calcSharePct, setCalcSharePct] = useState('0');
  const [calcGuarantee, setCalcGuarantee] = useState('0');
  const [calcHostFee, setCalcHostFee] = useState('0');
  const [calcPerTicket, setCalcPerTicket] = useState('0');
  const [calcHourly, setCalcHourly] = useState('0');
  const [calcHours, setCalcHours] = useState('0');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = gastspielOverviewSchema.parse(await request(`${base}/overview`));
      setOverview(data);
      if (!selectedProdId && data.productions.length > 0) {
        const first = data.productions[0]!;
        setSelectedProdId(first.productionId);
        setRoyaltyHolder(first.royalty.rightsHolder);
        setRoyaltyPct((first.royalty.royaltyBps / 100).toString());
        setRoyaltyMinEur((first.royalty.minPerPerformanceCents / 100).toFixed(2));
        setRoyaltyBasis(first.royalty.basis);
        setRoyaltyNotes(first.notes);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not load Gastspiel planner.', 'Gastspiel-Planer konnte nicht geladen werden.'));
    } finally {
      setLoading(false);
    }
  }, [base, selectedProdId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  function selectProduction(prodId: string) {
    setSelectedProdId(prodId);
    const prod = overview?.productions.find(p => p.productionId === prodId);
    if (prod) {
      setRoyaltyHolder(prod.royalty.rightsHolder);
      setRoyaltyPct((prod.royalty.royaltyBps / 100).toString());
      setRoyaltyMinEur((prod.royalty.minPerPerformanceCents / 100).toFixed(2));
      setRoyaltyBasis(prod.royalty.basis);
      setRoyaltyNotes(prod.notes);
    }
  }

  function openVenueEditor(v: VenueFinancialConditions) {
    setEditingVenueId(v.venueId);
    setVcSeats(v.maxSeatsOverride ? String(v.maxSeatsOverride) : '');
    setVcTicketOwner(v.terms.ticketOwner);
    setVcRent((v.terms.rentCents / 100).toFixed(2));
    setVcRentBasis(v.terms.rentBasis);
    setVcSharePct((v.terms.shareBps / 100).toString());
    setVcGuarantee((v.terms.guaranteeCents / 100).toFixed(2));
    setVcHostFee((v.terms.hostFeeCents / 100).toFixed(2));
    setVcPerTicket((v.terms.perTicketCents / 100).toFixed(2));
    setVcHourly((v.terms.hourlyCents / 100).toFixed(2));
    setVcHours(String(v.terms.hours));
    setVcNotes(v.notes);
  }

  function applyVenueToCalculator(v: VenueFinancialConditions) {
    setEditingScenarioId(null);
    setCalcVenueId(v.venueId);
    setCalcVenueName(v.venueName);
    setCalcTitle(`${v.venueName} Gastspiel`);
    const seats = v.effectiveMaxSeats ?? 100;
    setCalcMaxSeats(String(seats));
    setCalcExpectedPaid(String(Math.round(Math.max(0, seats - 5) * 0.6)));
    setCalcTicketOwner(v.terms.ticketOwner);
    setCalcRent((v.terms.rentCents / 100).toFixed(2));
    setCalcRentBasis(v.terms.rentBasis);
    setCalcSharePct((v.terms.shareBps / 100).toString());
    setCalcGuarantee((v.terms.guaranteeCents / 100).toFixed(2));
    setCalcHostFee((v.terms.hostFeeCents / 100).toFixed(2));
    setCalcPerTicket((v.terms.perTicketCents / 100).toFixed(2));
    setCalcHourly((v.terms.hourlyCents / 100).toFixed(2));
    setCalcHours(String(v.terms.hours));
    setNotice(t(`Loaded conditions for ${v.venueName} into calculator.`, `Konditionen für ${v.venueName} in den Kalkulator übernommen.`));
  }

  function loadScenarioIntoCalculator(s: GastspielScenario) {
    setEditingScenarioId(s.id);
    selectProduction(s.productionId);
    setCalcVenueId(s.venueId ?? '');
    setCalcVenueName(s.venueName);
    setCalcTitle(s.title);
    setCalcStatus(s.status);
    setCalcShows(String(s.performancesCount));
    setCalcDays(String(s.rentalDays));
    setCalcMaxSeats(String(s.maxSeats));
    setCalcFreeSeats(String(s.complimentarySeatsPerShow));
    setCalcExpectedPaid(String(s.expectedPaidPerShow));
    setCalcTicketPrice((s.ticketPriceCents / 100).toFixed(2));
    setCalcTransport((s.transportCents / 100).toFixed(2));
    setCalcExtra((s.extraCostsCents / 100).toFixed(2));
    setCalcNotes(s.notes);
    setCalcTicketOwner(s.terms.ticketOwner);
    setCalcRent((s.terms.rentCents / 100).toFixed(2));
    setCalcRentBasis(s.terms.rentBasis);
    setCalcSharePct((s.terms.shareBps / 100).toString());
    setCalcGuarantee((s.terms.guaranteeCents / 100).toFixed(2));
    setCalcHostFee((s.terms.hostFeeCents / 100).toFixed(2));
    setCalcPerTicket((s.terms.perTicketCents / 100).toFixed(2));
    setCalcHourly((s.terms.hourlyCents / 100).toFixed(2));
    setCalcHours(String(s.terms.hours));
  }

  const liveEvaluation = useMemo(() => {
    const maxSeats = Math.max(1, Math.round(Number(calcMaxSeats) || 1));
    const shows = Math.max(1, Math.round(Number(calcShows) || 1));
    const days = Math.max(1, Math.round(Number(calcDays) || shows));
    return evaluateGastspiel({
      performancesCount: shows,
      rentalDays: days,
      maxSeats,
      complimentarySeatsPerShow: Math.max(0, Math.round(Number(calcFreeSeats) || 0)),
      expectedPaidPerShow: Math.max(0, Math.round(Number(calcExpectedPaid) || 0)),
      ticketPriceCents: parseEur(calcTicketPrice),
      terms: {
        ticketOwner: calcTicketOwner,
        rentCents: parseEur(calcRent),
        rentBasis: calcRentBasis,
        shareBps: parsePctToBps(calcSharePct),
        guaranteeCents: parseEur(calcGuarantee),
        hostFeeCents: parseEur(calcHostFee),
        perTicketCents: parseEur(calcPerTicket),
        hourlyCents: parseEur(calcHourly),
        hours: Math.max(0, Number(calcHours.replace(',', '.')) || 0),
      },
      royalty: {
        rightsHolder: royaltyHolder.trim(),
        royaltyBps: parsePctToBps(royaltyPct),
        minPerPerformanceCents: parseEur(royaltyMinEur),
        basis: royaltyBasis,
      },
      transportCents: parseEur(calcTransport),
      extraCostsCents: parseEur(calcExtra),
    });
  }, [
    calcMaxSeats, calcShows, calcDays, calcFreeSeats, calcExpectedPaid, calcTicketPrice,
    calcTicketOwner, calcRent, calcRentBasis, calcSharePct, calcGuarantee, calcHostFee,
    calcPerTicket, calcHourly, calcHours, royaltyHolder, royaltyPct, royaltyMinEur, royaltyBasis,
    calcTransport, calcExtra,
  ]);

  async function saveVenueConditions(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingVenueId) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      venueFinancialConditionsSchema.parse(await request(`${base}/venues/${editingVenueId}/conditions`, {
        maxSeatsOverride: vcSeats.trim() ? Math.round(Number(vcSeats)) : null,
        ticketOwner: vcTicketOwner,
        rentCents: parseEur(vcRent),
        rentBasis: vcRentBasis,
        shareBps: parsePctToBps(vcSharePct),
        guaranteeCents: parseEur(vcGuarantee),
        hostFeeCents: parseEur(vcHostFee),
        perTicketCents: parseEur(vcPerTicket),
        hourlyCents: parseEur(vcHourly),
        hours: Math.max(0, Number(vcHours.replace(',', '.')) || 0),
        notes: vcNotes.trim(),
      }, 'PUT'));
      setEditingVenueId(null);
      setNotice(t('Venue financial conditions saved.', 'Spielstätten-Konditionen gespeichert.'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not save venue conditions.', 'Konditionen konnten nicht gespeichert werden.'));
    } finally {
      setBusy(false);
    }
  }

  async function saveRoyalties(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProdId) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      productionRoyaltyTermsSchema.parse(await request(`${base}/productions/${selectedProdId}/royalties`, {
        rightsHolder: royaltyHolder.trim(),
        royaltyBps: parsePctToBps(royaltyPct),
        minPerPerformanceCents: parseEur(royaltyMinEur),
        basis: royaltyBasis,
        notes: royaltyNotes.trim(),
      }, 'PUT'));
      setNotice(t('Text rights (Tantiemen) saved for production.', 'Aufführungsrechte (Tantiemen) für die Produktion gespeichert.'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not save text rights.', 'Aufführungsrechte konnten nicht gespeichert werden.'));
    } finally {
      setBusy(false);
    }
  }

  async function saveScenario(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProdId || !calcTitle.trim() || !calcVenueName.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const shows = Math.max(1, Math.round(Number(calcShows) || 1));
      const days = Math.max(1, Math.round(Number(calcDays) || shows));
      gastspielScenarioSchema.parse(await request(`${base}/scenarios`, {
        ...(editingScenarioId ? { id: editingScenarioId } : {}),
        productionId: selectedProdId,
        venueId: calcVenueId || null,
        venueName: calcVenueName.trim(),
        title: calcTitle.trim(),
        status: calcStatus,
        performancesCount: shows,
        rentalDays: days,
        maxSeats: Math.max(1, Math.round(Number(calcMaxSeats) || 1)),
        complimentarySeatsPerShow: Math.max(0, Math.round(Number(calcFreeSeats) || 0)),
        expectedPaidPerShow: Math.max(0, Math.round(Number(calcExpectedPaid) || 0)),
        ticketPriceCents: parseEur(calcTicketPrice),
        terms: {
          ticketOwner: calcTicketOwner,
          rentCents: parseEur(calcRent),
          rentBasis: calcRentBasis,
          shareBps: parsePctToBps(calcSharePct),
          guaranteeCents: parseEur(calcGuarantee),
          hostFeeCents: parseEur(calcHostFee),
          perTicketCents: parseEur(calcPerTicket),
          hourlyCents: parseEur(calcHourly),
          hours: Math.max(0, Number(calcHours.replace(',', '.')) || 0),
        },
        royalty: {
          rightsHolder: royaltyHolder.trim(),
          royaltyBps: parsePctToBps(royaltyPct),
          minPerPerformanceCents: parseEur(royaltyMinEur),
          basis: royaltyBasis,
        },
        transportCents: parseEur(calcTransport),
        extraCostsCents: parseEur(calcExtra),
        notes: calcNotes.trim(),
      }, 'PUT'));
      setEditingScenarioId(null);
      setNotice(t('Gastspiel calculation saved.', 'Gastspiel-Kalkulation gespeichert.'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not save calculation.', 'Kalkulation konnte nicht gespeichert werden.'));
    } finally {
      setBusy(false);
    }
  }

  async function deleteScenario(id: string) {
    setBusy(true);
    setError('');
    try {
      await request(`${base}/scenarios/${id}`, undefined, 'DELETE');
      setNotice(t('Calculation deleted.', 'Kalkulation gelöscht.'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Delete failed.', 'Löschen fehlgeschlagen.'));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !overview) {
    return <p className="muted" role="status">{t('Loading Gastspiel planner…', 'Gastspiel-Planer wird geladen …')}</p>;
  }
  if (!overview) return null;

  const verdictLabel = liveEvaluation.verdict === 'profitable'
    ? t('Financially solid', 'Lohnt sich')
    : liveEvaluation.verdict === 'tight'
      ? t('Tight margin', 'Knapp')
      : t('Expected loss', 'Verlust erwartet');

  return (
    <div style={{ display: 'grid', gap: '1.5rem' }}>
      {error && <p role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}

      {/* 1. Venue Conditions Overview Table */}
      <section>
        <h3>{t('Venue conditions at a glance', 'Spielstätten-Konditionen im Überblick')}</h3>
        <p className="muted">
          {t(
            'Compare seat capacities and financial terms across all venues. Click "Calculate" to pre-fill a Gastspiel offer.',
            'Sitzplatzkapazitäten und Konditionen aller Spielstätten auf einen Blick vergleichen. Mit „Kalkulieren“ direkt ein Gastspiel durchrechnen.',
          )}
        </p>
        <table>
          <thead>
            <tr>
              <th>{t('Venue', 'Spielstätte')}</th>
              <th>{t('Max seats', 'Max. Plätze')}</th>
              <th>{t('Conditions', 'Konditionen')}</th>
              <th>{t('Notes', 'Hinweise')}</th>
              <th>{t('Actions', 'Aktionen')}</th>
            </tr>
          </thead>
          <tbody>
            {overview.venues.map(v => (
              <tr key={v.venueId}>
                <td><strong>{v.venueName}</strong></td>
                <td>{v.effectiveMaxSeats ?? <span className="muted">—</span>}</td>
                <td>{formatConditionsSummary(v, language, t)}</td>
                <td>{v.notes || <span className="muted">—</span>}</td>
                <td style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                  <button type="button" className="primary" onClick={() => applyVenueToCalculator(v)}>
                    {t('Calculate', 'Kalkulieren')}
                  </button>
                  {canEdit && (
                    <button type="button" className="quiet" onClick={() => openVenueEditor(v)}>
                      {t('Edit terms', 'Konditionen')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {canEdit && editingVenueId && (
          <form className="pm-card" style={{ marginTop: '0.75rem' }} onSubmit={e => void saveVenueConditions(e)}>
            <h4>
              {t('Edit venue conditions:', 'Konditionen bearbeiten:')}{' '}
              {overview.venues.find(v => v.venueId === editingVenueId)?.venueName}
            </h4>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.5rem' }}>
              <label>{t('Max seats override', 'Max. Sitzplätze (Override)')}<input type="number" min={1} max={20000} placeholder={t('from venue geometry', 'aus Spielstätte')} value={vcSeats} onChange={e => setVcSeats(e.target.value)} /></label>
              <label>{t('Ticket owner', 'Kasse / Tickets')}
                <select value={vcTicketOwner} onChange={e => setVcTicketOwner(e.target.value as GastspielTicketOwner)}>
                  <option value="group">{t('Group (Eigenkasse)', 'Gruppe (Eigenkasse)')}</option>
                  <option value="host">{t('Host (Veranstalter)', 'Veranstalter')}</option>
                </select>
              </label>
              <label>{t('Rent (EUR)', 'Miete (EUR)')}<input value={vcRent} onChange={e => setVcRent(e.target.value)} /></label>
              <label>{t('Rent basis', 'Miet-Basis')}
                <select value={vcRentBasis} onChange={e => setVcRentBasis(e.target.value as GastspielRentBasis)}>
                  <option value="booking">{t('Per booking', 'Pauschal')}</option>
                  <option value="performance">{t('Per show', 'Pro Vorstellung')}</option>
                  <option value="day">{t('Per day', 'Pro Tag')}</option>
                </select>
              </label>
              <label>{vcTicketOwner === 'group' ? t('Venue share (%)', 'Hausanteil (%)') : t('Group share (%)', 'Gruppenanteil (%)')}<input value={vcSharePct} onChange={e => setVcSharePct(e.target.value)} /></label>
              <label>{t('Min guarantee (EUR)', 'Mindestgarantie (EUR)')}<input value={vcGuarantee} onChange={e => setVcGuarantee(e.target.value)} /></label>
              <label>{t('Host fee / Festgage (EUR)', 'Festgage (EUR)')}<input value={vcHostFee} onChange={e => setVcHostFee(e.target.value)} /></label>
              <label>{t('Fee / ticket (EUR)', 'Gebühr / Ticket (EUR)')}<input value={vcPerTicket} onChange={e => setVcPerTicket(e.target.value)} /></label>
              <label>{t('Tech rate (EUR/h)', 'Technik (EUR/Std.)')}<input value={vcHourly} onChange={e => setVcHourly(e.target.value)} /></label>
              <label>{t('Default hours', 'Standard-Stunden')}<input value={vcHours} onChange={e => setVcHours(e.target.value)} /></label>
            </div>
            <label style={{ display: 'block', marginTop: '0.5rem' }}>{t('Notes', 'Hinweise')}<input value={vcNotes} onChange={e => setVcNotes(e.target.value)} /></label>
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem' }}>
              <button type="submit" className="primary" disabled={busy}>{t('Save conditions', 'Konditionen speichern')}</button>
              <button type="button" className="quiet" onClick={() => setEditingVenueId(null)}>{t('Cancel', 'Abbrechen')}</button>
            </div>
          </form>
        )}
      </section>

      {/* 2. Production Text Rights (Aufführungsrechte / Tantiemen) */}
      <section className="pm-card">
        <h3>{t('Text rights / Tantiemen per production', 'Aufführungsrechte / Tantiemen pro Produktion')}</h3>
        <form onSubmit={e => void saveRoyalties(e)}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.5rem', alignItems: 'end' }}>
            <label>{t('Production', 'Produktion')}
              <select value={selectedProdId} onChange={e => selectProduction(e.target.value)}>
                {overview.productions.map(p => <option key={p.productionId} value={p.productionId}>{p.productionName}</option>)}
              </select>
            </label>
            <label>{t('Rights holder / Verlag', 'Verlag / Rechteinhaber')}<input value={royaltyHolder} onChange={e => setRoyaltyHolder(e.target.value)} placeholder="z. B. Deutscher Theaterverlag" /></label>
            <label>{t('Royalty (%)', 'Tantieme (%)')}<input value={royaltyPct} onChange={e => setRoyaltyPct(e.target.value)} /></label>
            <label>{t('Minimum / show (EUR)', 'Mindestgebühr / Vorst. (EUR)')}<input value={royaltyMinEur} onChange={e => setRoyaltyMinEur(e.target.value)} /></label>
            <label>{t('Basis', 'Bemessung')}
              <select value={royaltyBasis} onChange={e => setRoyaltyBasis(e.target.value as GastspielRoyaltyBasis)}>
                <option value="gross">{t('Gross ticket sales', 'Brutto-Kasse')}</option>
                <option value="net_after_venue">{t('After venue share', 'Nach Hausanteil')}</option>
              </select>
            </label>
            {canEdit && <button type="submit" className="primary" disabled={busy || !selectedProdId}>{t('Save rights', 'Rechte speichern')}</button>}
          </div>
        </form>
      </section>

      {/* 3. Interactive Gastspiel Calculator + Instant Break-Even & Verdict */}
      <section className="pm-card">
        <h3>{t('Gastspiel financial calculator', 'Gastspiel-Kalkulator')}</h3>

        {/* Instant decision KPIs */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: '0.6rem', marginBottom: '1rem' }}>
          <div className="pm-card">
            <small>{t('Verdict', 'Bewertung')}</small>
            <strong style={{ fontSize: '1.2rem', display: 'block' }}>{verdictLabel}</strong>
            <small>
              {liveEvaluation.reachable
                ? t(`Break-even: ${liveEvaluation.breakEvenPaidPerShow} / ${liveEvaluation.sellablePerShow} seats (${liveEvaluation.breakEvenOccupancyPct}%)`, `Break-even: ${liveEvaluation.breakEvenPaidPerShow} / ${liveEvaluation.sellablePerShow} Plätze (${liveEvaluation.breakEvenOccupancyPct}%)`)
                : t('Break-even unreachable at this price', 'Break-even bei diesem Preis nicht erreichbar')}
            </small>
          </div>
          {[
            { title: t('Expected', 'Erwartet'), p: liveEvaluation.expected },
            { title: '50% ' + t('seats', 'Auslastung'), p: liveEvaluation.occupancy50 },
            { title: '75% ' + t('seats', 'Auslastung'), p: liveEvaluation.occupancy75 },
            { title: '100% ' + t('sold out', 'Ausverkauft'), p: liveEvaluation.occupancy100 },
          ].map(card => (
            <div className="pm-card" key={card.title}>
              <small>{card.title} ({card.p.paidPerShow}/{liveEvaluation.sellablePerShow})</small>
              <strong style={{ fontSize: '1.2rem', display: 'block' }}>{formatEur(card.p.netCents, language)}</strong>
              <small>
                {t('Gross', 'Brutto')} {formatEur(card.p.grossCents, language)} · {t('Rights', 'Tantiemen')} {formatEur(card.p.royaltyCents, language)}
              </small>
            </div>
          ))}
        </div>

        <form onSubmit={e => void saveScenario(e)}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.5rem' }}>
            <label>{t('Offer title', 'Titel der Kalkulation')}<input required value={calcTitle} onChange={e => setCalcTitle(e.target.value)} placeholder="z. B. Honigfabrik Herbst" /></label>
            <label>{t('Venue name', 'Spielstätte')}<input required value={calcVenueName} onChange={e => setCalcVenueName(e.target.value)} /></label>
            <label>{t('Status', 'Status')}
              <select value={calcStatus} onChange={e => setCalcStatus(e.target.value as GastspielStatus)}>
                <option value="draft">{t('Draft', 'Entwurf')}</option>
                <option value="evaluating">{t('Evaluating', 'In Prüfung')}</option>
                <option value="viable">{t('Viable', 'Lohnt sich')}</option>
                <option value="confirmed">{t('Confirmed', 'Bestätigt')}</option>
                <option value="declined">{t('Declined', 'Abgesagt')}</option>
              </select>
            </label>
            <label>{t('Shows', 'Vorstellungen')}<input type="number" min={1} max={50} value={calcShows} onChange={e => setCalcShows(e.target.value)} /></label>
            <label>{t('Rental days', 'Miettage')}<input type="number" min={1} max={365} value={calcDays} onChange={e => setCalcDays(e.target.value)} /></label>
            <label>{t('Max seats', 'Max. Plätze')}<input type="number" min={1} max={20000} value={calcMaxSeats} onChange={e => setCalcMaxSeats(e.target.value)} /></label>
            <label>{t('Free seats / show', 'Freikarten / Vorst.')}<input type="number" min={0} max={20000} value={calcFreeSeats} onChange={e => setCalcFreeSeats(e.target.value)} /></label>
            <label>{t('Expected paid / show', 'Erwartet bezahlt / Vorst.')}<input type="number" min={0} max={20000} value={calcExpectedPaid} onChange={e => setCalcExpectedPaid(e.target.value)} /></label>
            <label>{t('Ticket price (EUR)', 'Ticketpreis (EUR)')}<input value={calcTicketPrice} onChange={e => setCalcTicketPrice(e.target.value)} /></label>
            <label>{t('Transport (EUR)', 'Transport (EUR)')}<input value={calcTransport} onChange={e => setCalcTransport(e.target.value)} /></label>
            <label>{t('Extra costs (EUR)', 'Sonstige Kosten (EUR)')}<input value={calcExtra} onChange={e => setCalcExtra(e.target.value)} /></label>
            <label>{t('Rent (EUR)', 'Miete (EUR)')}<input value={calcRent} onChange={e => setCalcRent(e.target.value)} /></label>
            <label>{calcTicketOwner === 'group' ? t('Venue share (%)', 'Hausanteil (%)') : t('Group share (%)', 'Gruppenanteil (%)')}<input value={calcSharePct} onChange={e => setCalcSharePct(e.target.value)} /></label>
            <label>{t('Tech rate (EUR/h)', 'Technik (EUR/Std.)')}<input value={calcHourly} onChange={e => setCalcHourly(e.target.value)} /></label>
            <label>{t('Tech hours', 'Technik-Std.')}<input value={calcHours} onChange={e => setCalcHours(e.target.value)} /></label>
          </div>
          <label style={{ display: 'block', marginTop: '0.5rem' }}>{t('Notes', 'Notizen')}<input value={calcNotes} onChange={e => setCalcNotes(e.target.value)} /></label>
          {canEdit && (
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem' }}>
              <button type="submit" className="primary" disabled={busy || !selectedProdId}>
                {editingScenarioId ? t('Update calculation', 'Kalkulation aktualisieren') : t('Save calculation', 'Kalkulation speichern')}
              </button>
              {editingScenarioId && (
                <button type="button" className="quiet" onClick={() => setEditingScenarioId(null)}>
                  {t('New calculation', 'Neue Kalkulation')}
                </button>
              )}
            </div>
          )}
        </form>
      </section>

      {/* 4. Saved Gastspiel Calculations Comparison */}
      <section>
        <h3>{t('Saved Gastspiel calculations', 'Gespeicherte Gastspiel-Kalkulationen')}</h3>
        {overview.scenarios.length === 0 ? (
          <p className="muted">{t('No saved Gastspiel calculations yet.', 'Noch keine Gastspiel-Kalkulationen gespeichert.')}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>{t('Title', 'Titel')}</th>
                <th>{t('Venue', 'Spielstätte')}</th>
                <th>{t('Shows / Seats', 'Vorst. / Plätze')}</th>
                <th>{t('Break-even', 'Break-even')}</th>
                <th>{t('Expected net', 'Erwartet Netto')}</th>
                <th>75%</th>
                <th>100%</th>
                <th>{t('Status', 'Status')}</th>
                <th>{t('Actions', 'Aktionen')}</th>
              </tr>
            </thead>
            <tbody>
              {overview.scenarios.map(s => (
                <tr key={s.id}>
                  <td><strong>{s.title}</strong><div className="muted">{s.productionName ?? ''}</div></td>
                  <td>{s.venueName}</td>
                  <td>{s.performancesCount}× · {s.maxSeats} {t('seats', 'Plätze')}</td>
                  <td>
                    {s.evaluation.reachable
                      ? `${s.evaluation.breakEvenPaidPerShow} (${s.evaluation.breakEvenOccupancyPct}%)`
                      : t('Unreachable', 'Nicht erreichbar')}
                  </td>
                  <td><strong>{formatEur(s.evaluation.expected.netCents, language)}</strong></td>
                  <td>{formatEur(s.evaluation.occupancy75.netCents, language)}</td>
                  <td>{formatEur(s.evaluation.occupancy100.netCents, language)}</td>
                  <td><code>{s.status}</code></td>
                  <td style={{ display: 'flex', gap: '0.35rem' }}>
                    <button type="button" className="quiet" onClick={() => loadScenarioIntoCalculator(s)}>{t('Open', 'Öffnen')}</button>
                    {canEdit && <button type="button" className="quiet" disabled={busy} onClick={() => void deleteScenario(s.id)}>{t('Delete', 'Löschen')}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
