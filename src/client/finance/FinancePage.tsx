import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  financeAuditListSchema,
  financeEntrySchema,
  financeMemberDuesSchema,
  financeOverviewSchema,
  financeReceiptSummarySchema,
  financeRecurringCostSchema,
  financeRoleAssignmentSchema,
  financeSettingsSchema,
  type FinanceAuditList,
  type FinanceEntry,
  type FinanceOverview,
  type FinanceRecurringCategory,
  type FinanceRecurringInterval,
  type FinanceRole,
} from '../../shared/groupFinance.js';
import type { Me } from '../../shared/contracts.js';
import { ApiError, request } from '../api.js';
import { useLocale } from '../i18n.js';
import { GastspielPlanner } from './GastspielPlanner.js';

type Tab = 'ledger' | 'dues' | 'gastspiel' | 'audit' | 'access';

function formatEur(cents: number, language: string): string {
  return new Intl.NumberFormat(language === 'de' ? 'de-DE' : 'en-GB', {
    style: 'currency',
    currency: 'EUR',
  }).format(cents / 100);
}

function parseEurToCents(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const cents = Math.round(Number(normalized) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

export default function FinancePage({ me }: { me: Me }) {
  const { language, t } = useLocale();
  const base = `/api/workspaces/${me.workspace.id}/finance`;

  const [tab, setTab] = useState<Tab>('ledger');
  const [overview, setOverview] = useState<FinanceOverview | null>(null);
  const [audit, setAudit] = useState<FinanceAuditList | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // New entry form state
  const [entryDate, setEntryDate] = useState(todayIso);
  const [entryKind, setEntryKind] = useState<'dues' | 'recurring_cost' | 'reimbursement' | 'production_income' | 'production_expense' | 'settlement'>('reimbursement');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryDesc, setEntryDesc] = useState('');
  const [entryCounterparty, setEntryCounterparty] = useState('');
  const [entryPeriodMonth, setEntryPeriodMonth] = useState(currentMonth);
  const [entryProductionId, setEntryProductionId] = useState('');
  const [entryNotes, setEntryNotes] = useState('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);

  // Dues form state
  const [duesName, setDuesName] = useState('');
  const [duesAmount, setDuesAmount] = useState('15.00');
  const [duesFrom, setDuesFrom] = useState(currentMonth);
  const [duesNotes, setDuesNotes] = useState('');

  // Recurring cost form state
  const [recTitle, setRecTitle] = useState('');
  const [recPayee, setRecPayee] = useState('');
  const [recPayer, setRecPayer] = useState('');
  const [recAmount, setRecAmount] = useState('');
  const [recInterval, setRecInterval] = useState<FinanceRecurringInterval>('monthly');
  const [recCategory, setRecCategory] = useState<FinanceRecurringCategory>('storage');
  const [recFrom, setRecFrom] = useState(currentMonth);
  const [recNotes, setRecNotes] = useState('');

  // Settings form state
  const [treasurerName, setTreasurerName] = useState('');
  const [thresholdEur, setThresholdEur] = useState('50.00');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = financeOverviewSchema.parse(await request(`${base}/overview`));
      setOverview(data);
      setTreasurerName(data.settings.treasurerName ?? '');
      setThresholdEur((data.settings.approvalThresholdCents / 100).toFixed(2));
      if (data.myFinanceRole === 'none' && data.canManageRoles) {
        setTab('access');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not load group finances.', 'Gruppenfinanzen konnten nicht geladen werden.'));
    } finally {
      setLoading(false);
    }
  }, [base, t]);

  const loadAudit = useCallback(async () => {
    try {
      const data = financeAuditListSchema.parse(await request(`${base}/audit?limit=200`));
      setAudit(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not load audit trail.', 'Prüfprotokoll konnte nicht geladen werden.'));
    }
  }, [base, t]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (tab === 'audit' && overview && (overview.myFinanceRole === 'treasurer' || overview.myFinanceRole === 'auditor' || overview.canManageRoles)) {
      void loadAudit();
    }
  }, [tab, overview, loadAudit]);

  async function uploadReceiptFile(file: File): Promise<string> {
    const allowed = new Set(['application/pdf', 'image/png', 'image/jpeg']);
    const mediaType = allowed.has(file.type)
      ? file.type
      : file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf'
      : file.name.toLowerCase().endsWith('.png') ? 'image/png'
      : 'image/jpeg';

    const res = await fetch(`${base}/receipts`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': mediaType,
        'X-Receipt-Filename': encodeURIComponent(file.name),
      },
      body: await file.arrayBuffer(),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({ message: res.statusText })) as { message?: string };
      throw new ApiError(res.status, body.message ?? res.statusText);
    }
    const parsed = financeReceiptSummarySchema.parse(await res.json());
    return parsed.id;
  }

  async function submitEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = parseEurToCents(entryAmount);
    if (!cents || cents <= 0) {
      setError(t('Enter a positive EUR amount (e.g. 15.00).', 'Bitte einen positiven Betrag in EUR eingeben (z. B. 15,00).'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      let receiptId: string | null = null;
      if (receiptFile) {
        receiptId = await uploadReceiptFile(receiptFile);
      }
      const created = financeEntrySchema.parse(await request(`${base}/entries`, {
        entryDate,
        kind: entryKind,
        amountCents: cents,
        description: entryDesc.trim(),
        counterparty: entryCounterparty.trim() || null,
        periodMonth: (entryKind === 'dues' || entryKind === 'recurring_cost') && entryPeriodMonth ? entryPeriodMonth : null,
        productionId: (entryKind === 'production_income' || entryKind === 'production_expense') && entryProductionId ? entryProductionId : null,
        receiptId,
        notes: entryNotes.trim(),
      }, 'POST'));
      setEntryAmount('');
      setEntryDesc('');
      setEntryCounterparty('');
      setEntryNotes('');
      setReceiptFile(null);
      setNotice(
        created.status === 'pending_approval'
          ? t('Submitted for 4-eyes approval.', 'Zur Vier-Augen-Freigabe eingereicht.')
          : t('Entry posted to ledger.', 'Buchung im Kassenbuch verbucht.'),
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not record entry.', 'Buchung konnte nicht gespeichert werden.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove(entry: FinanceEntry) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request(`${base}/entries/${entry.id}/approve`, {}, 'POST');
      setNotice(t('Entry approved and posted.', 'Buchung freigegeben und verbucht.'));
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Approval failed.', 'Freigabe fehlgeschlagen.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleReject(entry: FinanceEntry) {
    const reason = window.prompt(t('Reason for rejection:', 'Grund für die Ablehnung:'));
    if (!reason || !reason.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request(`${base}/entries/${entry.id}/reject`, { reason: reason.trim() }, 'POST');
      setNotice(t('Submission rejected.', 'Einreichung abgelehnt.'));
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Rejection failed.', 'Ablehnung fehlgeschlagen.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleReverse(entry: FinanceEntry) {
    const reason = window.prompt(t('Reason for reversal (Storno):', 'Grund für das Storno:'));
    if (!reason || !reason.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request(`${base}/entries/${entry.id}/reverse`, { reason: reason.trim() }, 'POST');
      setNotice(t('Reversal (Storno) posted.', 'Stornobuchung erstellt.'));
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Reversal failed.', 'Storno fehlgeschlagen.'));
    } finally {
      setBusy(false);
    }
  }

  async function submitDues(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = parseEurToCents(duesAmount);
    if (cents === null || cents < 0) {
      setError(t('Enter a valid non-negative amount (0 for exempt).', 'Bitte einen gültigen Betrag eingeben (0 für beitragsfrei).'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      financeMemberDuesSchema.parse(await request(`${base}/dues`, {
        name: duesName.trim(),
        monthlyCents: cents,
        effectiveFrom: duesFrom,
        notes: duesNotes.trim(),
        active: true,
      }, 'PUT'));
      setDuesName('');
      setDuesNotes('');
      setNotice(t('Member dues saved.', 'Monatsbeitrag gespeichert.'));
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not save member dues.', 'Monatsbeitrag konnte nicht gespeichert werden.'));
    } finally {
      setBusy(false);
    }
  }

  async function submitRecurring(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = parseEurToCents(recAmount);
    if (!cents || cents <= 0) {
      setError(t('Enter a positive EUR amount.', 'Bitte einen positiven Betrag in EUR eingeben.'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      financeRecurringCostSchema.parse(await request(`${base}/recurring`, {
        title: recTitle.trim(),
        payee: recPayee.trim(),
        payerName: recPayer.trim() || null,
        amountCents: cents,
        interval: recInterval,
        category: recCategory,
        effectiveFrom: recFrom,
        notes: recNotes.trim(),
        active: true,
      }, 'PUT'));
      setRecTitle('');
      setRecPayee('');
      setRecPayer('');
      setRecAmount('');
      setRecNotes('');
      setNotice(t('Recurring cost saved.', 'Laufende Kostenposition gespeichert.'));
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not save recurring cost.', 'Laufende Kosten konnten nicht gespeichert werden.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleRoleChange(userId: string, financeRole: FinanceRole) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      financeRoleAssignmentSchema.parse(await request(`${base}/roles/${encodeURIComponent(userId)}`, { financeRole }, 'PUT'));
      setNotice(t('Finance role updated and audited.', 'Finanzrolle aktualisiert und protokolliert.'));
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not update role.', 'Rolle konnte nicht geändert werden.'));
    } finally {
      setBusy(false);
    }
  }

  async function submitSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const thresholdCents = parseEurToCents(thresholdEur);
    if (thresholdCents === null || thresholdCents < 0) {
      setError(t('Enter a valid threshold amount in EUR.', 'Bitte eine gültige Freigabegrenze in EUR eingeben.'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      financeSettingsSchema.parse(await request(`${base}/settings`, {
        treasurerName: treasurerName.trim() || null,
        approvalThresholdCents: thresholdCents,
      }, 'PUT'));
      setNotice(t('Finance settings saved.', 'Finanzeinstellungen gespeichert.'));
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not save settings.', 'Einstellungen konnten nicht gespeichert werden.'));
    } finally {
      setBusy(false);
    }
  }

  const role = overview?.myFinanceRole ?? 'none';
  const isTreasurer = role === 'treasurer';
  const isStaff = role === 'treasurer' || role === 'auditor';
  const canSeeAudit = isStaff || Boolean(overview?.canManageRoles);
  const canSubmit = role === 'member' || role === 'treasurer';

  const roleLabels: Record<FinanceRole, string> = {
    none: t('No access', 'Kein Zugriff'),
    member: t('Member (submit receipts & view own)', 'Mitglied (Belege einreichen & eigene sehen)'),
    treasurer: t('Treasurer (Kassenwart)', 'Kassenwart'),
    auditor: t('Auditor (Kassenprüfer, read-only + 4-eyes)', 'Kassenprüfer (Lesen + Vier-Augen)'),
  };

  if (loading && !overview) {
    return <section className="plans"><p className="loading" role="status">{t('Loading group finances…', 'Gruppenfinanzen werden geladen …')}</p></section>;
  }

  return (
    <section className="plans" aria-labelledby="group-finance-heading">
      <div className="section-heading">
        <div>
          <h2 id="group-finance-heading">{t('Group Finances', 'Gruppenfinanzen')}</h2>
          <p className="muted">
            {t(
              'Hosted workspace ledger with immutable entries, Kassenzettel uploads, pragmatic 4-eyes approval, and hash-chained audit trail.',
              'Laufende Gruppenkasse und Produktionsfinanzen mit unveränderlichem Kassenbuch, Kassenzettel-Upload, Vier-Augen-Freigabe und verkettetem Prüfprotokoll.',
            )}
          </p>
        </div>
        {overview && (
          <span>{t('Your role:', 'Ihre Rolle:')} <strong>{roleLabels[overview.myFinanceRole]}</strong></span>
        )}
      </div>

      {error && <p role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}

      {overview && (
        <>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }} role="tablist">
            {role !== 'none' && (
              <>
                <button type="button" role="tab" aria-selected={tab === 'ledger'} className={tab === 'ledger' ? 'primary' : 'quiet'} onClick={() => setTab('ledger')}>
                  {t('Ledger', 'Kassenbuch')}
                  {overview.summary.pendingApprovalCount > 0 ? ` (${overview.summary.pendingApprovalCount})` : ''}
                </button>
                <button type="button" role="tab" aria-selected={tab === 'dues'} className={tab === 'dues' ? 'primary' : 'quiet'} onClick={() => setTab('dues')}>
                  {t('Dues & Recurring', 'Beiträge & Laufend')}
                </button>
                <button type="button" role="tab" aria-selected={tab === 'gastspiel'} className={tab === 'gastspiel' ? 'primary' : 'quiet'} onClick={() => setTab('gastspiel')}>
                  {t('Gastspiel Planner', 'Gastspiel-Planer')}
                </button>
              </>
            )}
            {canSeeAudit && (
              <button type="button" role="tab" aria-selected={tab === 'audit'} className={tab === 'audit' ? 'primary' : 'quiet'} onClick={() => setTab('audit')}>
                {t('Audit Trail', 'Prüfprotokoll')}
              </button>
            )}
            {(overview.canManageRoles || isTreasurer) && (
              <button type="button" role="tab" aria-selected={tab === 'access'} className={tab === 'access' ? 'primary' : 'quiet'} onClick={() => setTab('access')}>
                {t('Access & Settings', 'Zugriff & Regeln')}
              </button>
            )}
          </div>

          {tab === 'ledger' && role !== 'none' && (
            <div style={{ display: 'grid', gap: '1.25rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
                <div className="pm-card">
                  <small>{t('Net balance (posted)', 'Kassenstand (gebucht)')}</small>
                  <strong style={{ fontSize: '1.35rem', display: 'block' }}>{formatEur(overview.summary.netBalanceCents, language)}</strong>
                  <small>+{formatEur(overview.summary.totalInCents, language)} / −{formatEur(overview.summary.totalOutCents, language)}</small>
                </div>
                <div className="pm-card">
                  <small>{t('Continuous (workspace)', 'Laufend (Gruppe)')}</small>
                  <strong style={{ fontSize: '1.25rem', display: 'block' }}>{formatEur(overview.summary.continuousNetCents, language)}</strong>
                  <small>+{formatEur(overview.summary.continuousInCents, language)} / −{formatEur(overview.summary.continuousOutCents, language)}</small>
                </div>
                <div className="pm-card">
                  <small>{t('Per production', 'Produktionen')}</small>
                  <strong style={{ fontSize: '1.25rem', display: 'block' }}>{formatEur(overview.summary.productionNetCents, language)}</strong>
                  <small>+{formatEur(overview.summary.productionInCents, language)} / −{formatEur(overview.summary.productionOutCents, language)}</small>
                </div>
                <div className="pm-card">
                  <small>{t('Monthly run-rate', 'Monatlicher Plan')}</small>
                  <strong style={{ fontSize: '1.25rem', display: 'block' }}>{formatEur(overview.summary.monthlyExpectedNetCents, language)}</strong>
                  <small>{t('Dues', 'Beiträge')} {formatEur(overview.summary.monthlyExpectedDuesCents, language)} − {t('Costs', 'Kosten')} {formatEur(overview.summary.monthlyRecurringCostsCents, language)}</small>
                </div>
              </div>

              {canSubmit && (
                <form className="pm-card" onSubmit={e => void submitEntry(e)}>
                  <h3>{t('Record entry / submit Kassenzettel', 'Buchung erfassen / Kassenzettel einreichen')}</h3>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.6rem' }}>
                    <label>
                      {t('Date', 'Datum')}
                      <input type="date" required value={entryDate} onChange={e => setEntryDate(e.target.value)} />
                    </label>
                    <label>
                      {t('Type', 'Buchungsart')}
                      <select value={entryKind} onChange={e => setEntryKind(e.target.value as typeof entryKind)}>
                        <option value="reimbursement">{t('Reimbursement / Kassenzettel (out)', 'Auslage / Kassenzettel (Ausgabe)')}</option>
                        {isTreasurer && <option value="dues">{t('Monthly dues (in)', 'Monatsbeitrag (Einnahme)')}</option>}
                        {isTreasurer && <option value="recurring_cost">{t('Recurring cost (out)', 'Laufende Kosten (Ausgabe)')}</option>}
                        {isTreasurer && <option value="production_income">{t('Production income (in)', 'Produktionseinnahme')}</option>}
                        {isTreasurer && <option value="production_expense">{t('Production expense (out)', 'Produktionsausgabe')}</option>}
                        {isTreasurer && <option value="settlement">{t('Settlement (out)', 'Erstattung / Ausgleich')}</option>}
                      </select>
                    </label>
                    <label>
                      {t('Amount (EUR)', 'Betrag (EUR)')}
                      <input type="text" required placeholder="15.00" value={entryAmount} onChange={e => setEntryAmount(e.target.value)} />
                    </label>
                    <label>
                      {t('Description', 'Beschreibung')}
                      <input type="text" required maxLength={300} placeholder={t('e.g. Storage rent Dec / Screws', 'z. B. Lagermiete Dez / Schrauben')} value={entryDesc} onChange={e => setEntryDesc(e.target.value)} />
                    </label>
                    <label>
                      {t('Counterparty', 'Gegenpartei / Mitglied')}
                      <input type="text" maxLength={200} placeholder={t('e.g. Landlord / Hardware Store', 'z. B. Vermieter / Baumarkt')} value={entryCounterparty} onChange={e => setEntryCounterparty(e.target.value)} />
                    </label>
                    {(entryKind === 'dues' || entryKind === 'recurring_cost') && (
                      <label>
                        {t('Month (YYYY-MM)', 'Monat (JJJJ-MM)')}
                        <input type="month" value={entryPeriodMonth} onChange={e => setEntryPeriodMonth(e.target.value)} />
                      </label>
                    )}
                    {(entryKind === 'production_income' || entryKind === 'production_expense') && (
                      <label>
                        {t('Production', 'Produktion')}
                        <select value={entryProductionId} onChange={e => setEntryProductionId(e.target.value)}>
                          <option value="">{t('Workspace-wide', 'Gruppenweit')}</option>
                          {overview.productions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                      </label>
                    )}
                    <label>
                      {t('Receipt (PDF/PNG/JPG, max 10 MiB)', 'Kassenzettel (PDF/PNG/JPG, max. 10 MiB)')}
                      <input type="file" accept="application/pdf,image/png,image/jpeg" onChange={e => setReceiptFile(e.target.files?.[0] ?? null)} />
                    </label>
                  </div>
                  <label style={{ display: 'block', marginTop: '0.5rem' }}>
                    {t('Notes', 'Notizen')}
                    <input type="text" maxLength={1000} value={entryNotes} onChange={e => setEntryNotes(e.target.value)} />
                  </label>
                  <div style={{ marginTop: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <button className="primary" type="submit" disabled={busy}>
                      {t('Save entry', 'Buchung speichern')}
                    </button>
                    <small className="muted">
                      {t(
                        `4-eyes rule: reimbursements above ${formatEur(overview.settings.approvalThresholdCents, language)} (or from non-treasurers) require a 2nd approver.`,
                        `Vier-Augen-Regel: Auslagen über ${formatEur(overview.settings.approvalThresholdCents, language)} (oder von Nicht-Kassenwarten) erfordern eine zweite Freigabe.`,
                      )}
                    </small>
                  </div>
                </form>
              )}

              <div>
                <h3>{t('Recent ledger entries', 'Letzte Buchungen')}</h3>
                {overview.recentEntries.length === 0 ? (
                  <p className="muted">{t('No entries yet.', 'Noch keine Buchungen vorhanden.')}</p>
                ) : (
                  <table>
                    <thead>
                      <tr>
                        <th>{t('Date', 'Datum')}</th>
                        <th>{t('Kind', 'Art')}</th>
                        <th>{t('Description', 'Beschreibung')}</th>
                        <th>{t('Scope', 'Bereich')}</th>
                        <th>{t('Amount', 'Betrag')}</th>
                        <th>{t('Status', 'Status')}</th>
                        <th>{t('Receipt', 'Beleg')}</th>
                        <th>{t('Actions', 'Aktionen')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.recentEntries.map(entry => (
                        <tr key={entry.id}>
                          <td>{entry.entryDate}</td>
                          <td><code>{entry.kind}</code></td>
                          <td>
                            <strong>{entry.description}</strong>
                            {entry.counterparty && <div className="muted">{entry.counterparty}</div>}
                            {entry.notes && <div className="muted">{entry.notes}</div>}
                          </td>
                          <td>{entry.productionName ?? t('Continuous', 'Laufend')}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {entry.direction === 'in' ? '+' : '−'}{formatEur(entry.amountCents, language)}
                          </td>
                          <td>
                            <code>{entry.status}</code>
                            {entry.reversedByEntryId && <div className="muted">{t('Reversed', 'Storniert')}</div>}
                            {entry.rejectionReason && <div className="muted">{entry.rejectionReason}</div>}
                          </td>
                          <td>
                            {entry.receiptId ? (
                              <a href={`${base}/receipts/${entry.receiptId}`} target="_blank" rel="noreferrer">
                                {entry.receiptFilename ?? t('Download', 'Herunterladen')}
                              </a>
                            ) : '—'}
                          </td>
                          <td style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                            {entry.status === 'pending_approval' && isStaff && entry.submittedByUserId !== me.user.id && (
                              <>
                                <button type="button" className="primary" disabled={busy} onClick={() => void handleApprove(entry)}>
                                  {t('Approve', 'Freigeben')}
                                </button>
                                <button type="button" className="quiet" disabled={busy} onClick={() => void handleReject(entry)}>
                                  {t('Reject', 'Ablehnen')}
                                </button>
                              </>
                            )}
                            {entry.status === 'posted' && isTreasurer && entry.kind !== 'reversal' && !entry.reversedByEntryId && (
                              <button type="button" className="quiet" disabled={busy} onClick={() => void handleReverse(entry)}>
                                {t('Storno', 'Storno')}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {tab === 'dues' && role !== 'none' && (
            <div style={{ display: 'grid', gap: '1.5rem' }}>
              <div>
                <h3>{t('Monthly member dues', 'Monatliche Mitgliedsbeiträge')}</h3>
                <table>
                  <thead>
                    <tr>
                      <th>{t('Member', 'Mitglied')}</th>
                      <th>{t('Monthly', 'Monatlich')}</th>
                      <th>{t('From', 'Ab')}</th>
                      <th>{t('Notes', 'Hinweise')}</th>
                      <th>{t('Status', 'Status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.duesRoster.map(item => (
                      <tr key={item.id}>
                        <td><strong>{item.name}</strong></td>
                        <td>{item.monthlyCents === 0 ? t('0,00 € (exempt)', '0,00 € (befreit)') : formatEur(item.monthlyCents, language)}</td>
                        <td>{item.effectiveFrom}{item.effectiveTo ? ` – ${item.effectiveTo}` : ''}</td>
                        <td>{item.notes || '—'}</td>
                        <td>{item.active ? t('Active', 'Aktiv') : t('Inactive', 'Inaktiv')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {isTreasurer && (
                  <form className="pm-card" style={{ marginTop: '0.75rem' }} onSubmit={e => void submitDues(e)}>
                    <h4>{t('Add member dues rule', 'Mitgliedsbeitrag anlegen')}</h4>
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                      <label>{t('Name', 'Name')}<input required value={duesName} onChange={e => setDuesName(e.target.value)} /></label>
                      <label>{t('EUR / month', 'EUR / Monat')}<input required value={duesAmount} onChange={e => setDuesAmount(e.target.value)} /></label>
                      <label>{t('From', 'Ab')}<input type="month" required value={duesFrom} onChange={e => setDuesFrom(e.target.value)} /></label>
                      <label>{t('Notes', 'Hinweis')}<input value={duesNotes} onChange={e => setDuesNotes(e.target.value)} /></label>
                      <button className="primary" type="submit" disabled={busy}>{t('Save', 'Speichern')}</button>
                    </div>
                  </form>
                )}
              </div>

              <div>
                <h3>{t('Continuous recurring costs', 'Laufende Gruppenkosten')}</h3>
                <table>
                  <thead>
                    <tr>
                      <th>{t('Item', 'Position')}</th>
                      <th>{t('Payee', 'Empfänger')}</th>
                      <th>{t('Paid by', 'Zahler')}</th>
                      <th>{t('Amount', 'Betrag')}</th>
                      <th>{t('Interval', 'Turnus')}</th>
                      <th>{t('From', 'Ab')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recurringCosts.map(cost => (
                      <tr key={cost.id}>
                        <td><strong>{cost.title}</strong>{cost.notes && <div className="muted">{cost.notes}</div>}</td>
                        <td>{cost.payee}</td>
                        <td>{cost.payerName ?? '—'}</td>
                        <td>{formatEur(cost.amountCents, language)}</td>
                        <td>{cost.interval}</td>
                        <td>{cost.effectiveFrom}{cost.effectiveTo ? ` – ${cost.effectiveTo}` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {isTreasurer && (
                  <form className="pm-card" style={{ marginTop: '0.75rem' }} onSubmit={e => void submitRecurring(e)}>
                    <h4>{t('Add recurring workspace cost', 'Laufende Kostenposition anlegen')}</h4>
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                      <label>{t('Title', 'Bezeichnung')}<input required placeholder={t('Storage rent', 'Lagermiete')} value={recTitle} onChange={e => setRecTitle(e.target.value)} /></label>
                      <label>{t('Payee', 'Empfänger')}<input required placeholder={t('Landlord / Organization', 'Vermieter / Organisation')} value={recPayee} onChange={e => setRecPayee(e.target.value)} /></label>
                      <label>{t('Paid by', 'Bezahlt von')}<input placeholder={t('Treasurer', 'Kassenwart')} value={recPayer} onChange={e => setRecPayer(e.target.value)} /></label>
                      <label>{t('Amount (EUR)', 'Betrag (EUR)')}<input required placeholder="60.00" value={recAmount} onChange={e => setRecAmount(e.target.value)} /></label>
                      <label>{t('Interval', 'Turnus')}
                        <select value={recInterval} onChange={e => setRecInterval(e.target.value as FinanceRecurringInterval)}>
                          <option value="monthly">{t('Monthly', 'Monatlich')}</option>
                          <option value="quarterly">{t('Quarterly', 'Quartalsweise')}</option>
                          <option value="yearly">{t('Yearly', 'Jährlich')}</option>
                        </select>
                      </label>
                      <label>{t('Category', 'Kategorie')}
                        <select value={recCategory} onChange={e => setRecCategory(e.target.value as FinanceRecurringCategory)}>
                          <option value="storage">{t('Storage', 'Lager')}</option>
                          <option value="insurance">{t('Insurance', 'Versicherung')}</option>
                          <option value="software">{t('Software', 'Software')}</option>
                          <option value="venue">{t('Venue', 'Spielstätte')}</option>
                          <option value="other">{t('Other', 'Sonstiges')}</option>
                        </select>
                      </label>
                      <label>{t('From', 'Ab')}<input type="month" required value={recFrom} onChange={e => setRecFrom(e.target.value)} /></label>
                      <label>{t('Notes', 'Hinweis')}<input value={recNotes} onChange={e => setRecNotes(e.target.value)} /></label>
                      <button className="primary" type="submit" disabled={busy}>{t('Save', 'Speichern')}</button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}

          {tab === 'gastspiel' && role !== 'none' && (
            <GastspielPlanner workspaceId={me.workspace.id} canEdit={isTreasurer || overview.canManageRoles} />
          )}

          {tab === 'audit' && canSeeAudit && (
            <div style={{ display: 'grid', gap: '1rem' }}>
              {audit && (
                <div className="pm-card" role="status">
                  <strong>
                    {audit.chain.valid
                      ? t(`Audit hash chain verified (${audit.chain.checkedCount} events)`, `Prüfprotokoll-Hashkette intakt (${audit.chain.checkedCount} Einträge)`)
                      : t(`Audit hash chain broken at #${audit.chain.brokenAtSeq}!`, `Prüfprotokoll-Hashkette bei #${audit.chain.brokenAtSeq} beschädigt!`)}
                  </strong>
                </div>
              )}
              {!audit ? (
                <p className="muted">{t('Loading audit trail…', 'Prüfprotokoll wird geladen …')}</p>
              ) : audit.events.length === 0 ? (
                <p className="muted">{t('No finance audit events recorded yet.', 'Noch keine Finanz-Prüfeinträge vorhanden.')}</p>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>{t('Time', 'Zeitpunkt')}</th>
                      <th>{t('Actor', 'Person')}</th>
                      <th>{t('Channel', 'Kanal')}</th>
                      <th>{t('Action', 'Aktion')}</th>
                      <th>{t('Summary', 'Zusammenfassung')}</th>
                      <th>{t('Hash', 'Hash')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {audit.events.map(ev => (
                      <tr key={ev.id}>
                        <td>{ev.seq}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{new Date(ev.createdAt).toLocaleString(language === 'de' ? 'de-DE' : 'en-GB')}</td>
                        <td>{ev.actorName ?? ev.actorUserId}</td>
                        <td><code>{ev.authChannel}</code></td>
                        <td><code>{ev.action}</code></td>
                        <td>{ev.summary}</td>
                        <td><code>{ev.entryHash.slice(0, 12)}…</code></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {tab === 'access' && (overview.canManageRoles || isTreasurer) && (
            <div style={{ display: 'grid', gap: '1.25rem' }}>
              <form className="pm-card" onSubmit={e => void submitSettings(e)}>
                <h3>{t('Finance rules & treasurer', 'Finanzregeln & Kassenwart')}</h3>
                <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <label>
                    {t('Treasurer name', 'Kassenwart (Name)')}
                    <input value={treasurerName} onChange={e => setTreasurerName(e.target.value)} placeholder={t('Treasurer', 'Kassenwart')} />
                  </label>
                  <label>
                    {t('4-eyes approval threshold (EUR)', 'Vier-Augen-Grenze für Auslagen (EUR)')}
                    <input value={thresholdEur} onChange={e => setThresholdEur(e.target.value)} />
                  </label>
                  <button className="primary" type="submit" disabled={busy}>{t('Save settings', 'Regeln speichern')}</button>
                </div>
              </form>

              {overview.canManageRoles && (
                <div>
                  <h3>{t('Workspace finance roles', 'Finanzrollen im Arbeitsbereich')}</h3>
                  <p className="muted">
                    {t(
                      'Assign finance roles explicitly. Every role change is logged in the finance audit trail. MCP access additionally requires an opt-in finance token scope in My Account.',
                      'Finanzrollen werden explizit vergeben. Jede Änderung wird im Prüfprotokoll festgehalten. Für MCP-Zugriff ist zusätzlich ein Opt-in-Finanz-Scope im persönlichen Token nötig.',
                    )}
                  </p>
                  <table>
                    <thead>
                      <tr>
                        <th>{t('Member', 'Mitglied')}</th>
                        <th>{t('Workspace role', 'Arbeitsbereich')}</th>
                        <th>{t('Finance role', 'Finanzrolle')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.roles.map(member => (
                        <tr key={member.userId}>
                          <td><strong>{member.userName}</strong><div className="muted">{member.userEmail}</div></td>
                          <td><code>{member.workspaceRole}</code></td>
                          <td>
                            <select
                              value={member.financeRole}
                              disabled={busy}
                              onChange={e => void handleRoleChange(member.userId, e.target.value as FinanceRole)}
                            >
                              <option value="none">{roleLabels.none}</option>
                              <option value="member">{roleLabels.member}</option>
                              <option value="treasurer">{roleLabels.treasurer}</option>
                              <option value="auditor">{roleLabels.auditor}</option>
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
