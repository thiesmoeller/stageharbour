import { useState, type FormEvent } from 'react';
import { useLocale } from '../i18n.js';
import { balances, initialRegister, months, parseEuro, processClaim, year, type Register } from './demoModel.js';
import './treasury.css';

type Page = 'dues' | 'claims' | 'members' | 'history';
const shortMonth = (month: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { month: 'short' }).format(new Date(year, months.indexOf(month), 1));

export default function TreasuryDemo() {
  const { t, locale } = useLocale();
  const [book, setBook] = useState(initialRegister);
  const [page, setPage] = useState<Page>('dues');
  const [memberId, setMember] = useState('cleo');
  const [month, setMonth] = useState('2027-03');
  const [amount, setAmount] = useState('7,50');
  const [reviewer, setReviewer] = useState('ada');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const { rows, cash, expenses, payable, due, paid } = balances(book);
  const money = (cents: number) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(cents / 100);
  const name = (id: string) => book.members.find(member => member.id === id)!.name;
  const monthName = (value: string) => shortMonth(value, locale);
  const pages = {
    dues: t('Storage dues', 'Depotbeiträge'), claims: t('Expenses', 'Auslagen'),
    members: t('Members', 'Mitglieder'), history: t('Payments', 'Zahlungen'),
  };
  const categories = { set: t('Set construction', 'Bühnenbau'), costume: t('Costumes', 'Kostüme'), van: t('Rental vehicle', 'Mietwagen') };
  const people = book.members.map(m => <option key={m.id} value={m.id}>{m.name}</option>);
  const period = months.map(m => <option key={m} value={m}>{monthName(m)}</option>);
  const remaining = rows.filter(r => r.memberId === memberId && r.month >= month).reduce((sum, r) => sum + r.due - r.paid, 0);
  const eligible = rows.some(r => r.memberId === memberId && r.month === month);
  function notify(text = '', problem = '') { setMessage(text); setError(problem); }
  function changePage(next: Page) {
    notify();
    setPage(next);
    const selected = rows.find(row => row.month === month && row.memberId === memberId);
    setAmount(next === 'dues' && selected && selected.due > selected.paid ? ((selected.due - selected.paid) / 100).toFixed(2) : '');
  }
  function reset(empty: boolean) {
    const initial = initialRegister();
    setBook(empty ? { ...initial, payments: [], claims: [] } : initial);
    changePage('dues');
    setMember('cleo');
    setMonth(empty ? '2027-01' : '2027-03');
    setAmount(empty ? '15' : '7,50');
    setReviewer('ada');
  }
  function save(next: Register, text: string) {
    try { balances(next); }
    catch {
      notify('', t('Check the period and amount. All payments must fit within active months in 2027.',
        'Zeitraum und Betrag prüfen. Alle Zahlungen müssen in die aktiven Monate 2027 passen.'));
      return;
    }
    setBook(next);
    notify(text);
    setAmount('');
  }
  function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = parseEuro(amount);
    if (!cents) return notify('', t('Enter a positive amount with up to two decimals.', 'Positiven Betrag mit bis zu zwei Nachkommastellen eingeben.'));
    const item = { id: crypto.randomUUID(), cents, memberId };
    if (page === 'dues') {
      save({ ...book, payments: [...book.payments, { ...item, month }] },
        t(`Payment recorded for ${name(memberId)} · ${money(cents)}`, `Zahlung für ${name(memberId)} erfasst · ${money(cents)}`));
    } else {
      const category = new FormData(event.currentTarget).get('category') as keyof typeof categories;
      save({ ...book, claims: [...book.claims, { ...item, category }] }, t('Expense submitted.', 'Auslage eingereicht.'));
    }
  }
  function review(id: string, action: 'approve' | 'reimburse') {
    try {
      setBook(processClaim(book, id, reviewer, action));
      notify(action === 'approve' ? t('Approved.', 'Freigegeben.') : t('Reimbursement recorded.', 'Erstattung erfasst.'));
    } catch { notify('', t('Check reviewer and available cash.', 'Prüfperson und Kassenbestand prüfen.')); }
  }

  return <section className="treasury">
    <div className="treasury-title">
      <h2>{t('Treasury', 'Theaterkasse')} <span>{year}</span></h2>
      <div className="treasury-actions">
        <button className="quiet" onClick={() => reset(true)}>{t('Start empty', 'Leer starten')}</button>
        <button className="quiet" onClick={() => reset(false)}>{t('Reset demo', 'Demo zurücksetzen')}</button>
      </div>
    </div>
    <p className="treasury-note">{t('Demo with fictional members. Changes are discarded when you leave this page.',
      'Demo mit fiktiven Mitgliedern. Änderungen werden beim Verlassen dieser Seite verworfen.')}</p>
    <div className="treasury-totals">
      {[[t('Cash balance', 'Kassenbestand'), cash], [t('Dues received', 'Beiträge erhalten'), paid],
        [t('Approved expenses', 'Freigegebene Auslagen'), expenses], [t('Awaiting reimbursement', 'Noch zu erstatten'), payable]
      ].map(([label, value]) => <div key={label}>{label}<strong>{money(Number(value))}</strong></div>)}
    </div>
    <nav aria-label={t('Treasury views', 'Kassenansichten')}>
      {(Object.keys(pages) as Page[]).map(id => <button key={id} aria-pressed={page === id} onClick={() => changePage(id)}>{pages[id]}</button>)}
    </nav>
    {message && <p className="success" role="status">{message}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {page === 'dues' && <article>
      <div className="treasury-title"><h3>{t('Annual contributions', 'Jahresbeiträge')}</h3>
        <span>{money(paid)} / {money(due)} · {Math.round(100 * paid / due)} %</span></div>
      <progress value={paid} max={due} aria-label={t('Dues received', 'Beiträge erhalten')} />
      <div className="table-scroll"><table className="dues-grid"><thead><tr>
        <th>{t('Member', 'Mitglied')}</th>{months.map(m => <th key={m}>{monthName(m)}</th>)}
        <th>{t('Open for year', 'Jahr offen')}</th>
      </tr></thead><tbody>{book.members.map(member => {
        const entries = rows.filter(r => r.memberId === member.id);
        return <tr key={member.id}><th scope="row">{member.name}</th>{months.map(m => {
          const row = entries.find(r => r.month === m);
          if (!row) return <td key={m}>–</td>;
          const open = row.due - row.paid;
          const label = `${member.name} · ${monthName(m)} · ${money(row.paid)} / ${money(row.due)}`;
          return <td key={m}><button title={label} aria-label={label} data-state={!open ? 'paid' : row.paid ? 'partial' : 'open'}
            aria-pressed={member.id === memberId && m === month}
            onClick={() => { setMember(member.id); setMonth(m); setAmount(open ? (open / 100).toFixed(2) : ''); notify(); }}>
            {!open ? '✓' : row.paid ? '◐' : '○'}</button></td>;
        })}<td>{money(entries.reduce((sum, row) => sum + row.due - row.paid, 0))}</td></tr>;
      })}</tbody></table></div>
      <div className="treasury-legend"><span>✓ {t('Paid', 'Bezahlt')}</span><span>◐ {t('Partial', 'Teilzahlung')}</span>
        <span>○ {t('Open', 'Offen')}</span><span>– {t('Inactive', 'Inaktiv')}</span></div>
    </article>}
    {(page === 'dues' || page === 'claims') && <article>
      <h3>{page === 'dues' ? t('Record contribution', 'Beitrag erfassen') : t('New private expense', 'Neue private Auslage')}</h3>
      <form className="treasury-fields" autoComplete="off" onSubmit={record}>
        <label>{t('Member', 'Mitglied')}<select value={memberId} onChange={e => { setMember(e.target.value); notify(); }}>{people}</select></label>
        {page === 'dues' ? <label>{t('Starting month', 'Ab Monat')}<select value={month} onChange={e => { setMonth(e.target.value); notify(); }}>{period}</select></label>
          : <label>{t('Category', 'Kategorie')}<select name="category">{Object.entries(categories).map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></label>}
        <label>{t('Amount (€)', 'Betrag (€)')}<input required maxLength={9} inputMode="decimal" value={amount} placeholder="0,00" onChange={e => { setAmount(e.target.value); notify(); }} /></label>
        <button disabled={page === 'dues' && (!eligible || !remaining)}>{page === 'dues' ? t('Record payment', 'Zahlung erfassen') : t('Submit expense', 'Auslage einreichen')}</button>
      </form>
      {page === 'dues' && <p>{!eligible ? t('Inactive in this month.', 'In diesem Monat inaktiv.') :
        t(`Open from ${monthName(month)} · ${money(remaining)}. Advance payments cover the next open months.`,
          `Offen ab ${monthName(month)} · ${money(remaining)}. Vorauszahlungen decken die nächsten offenen Monate ab.`)}</p>}
    </article>}
    {page === 'claims' && <article>
      <div className="treasury-title"><h3>{t('Review and reimbursement', 'Prüfung und Erstattung')}</h3>
        <label>{t('Simulate reviewer', 'Prüfperson simulieren')}<select value={reviewer} onChange={e => { setReviewer(e.target.value); notify(); }}>{people}</select></label></div>
      {!book.claims.length && <p>{t('No expenses yet.', 'Bisher keine Auslagen.')}</p>}
      {book.claims.map(item => <div className="claim-row" key={item.id}>
        <strong>{name(item.memberId)} · {categories[item.category]}</strong><span>{money(item.cents)}</span>
        <span>{item.approvedBy ? t('Approved by ', 'Freigabe durch ') + name(item.approvedBy) : t('Pending review', 'Prüfung offen')}</span>
        {item.reimbursed ? <strong>✓ {t('Reimbursed', 'Erstattet')}</strong> : item.memberId === reviewer ? <span>{t('Choose another reviewer', 'Andere Prüfperson wählen')}</span>
          : item.approvedBy && cash < item.cents ? <span>{t('Insufficient funds', 'Kassenbestand zu niedrig')}</span>
          : <button onClick={() => review(item.id, item.approvedBy ? 'reimburse' : 'approve')}>{item.approvedBy ? t('Record reimbursement', 'Erstattung erfassen') : t('Approve', 'Freigeben')}</button>}
      </div>)}
    </article>}
    {page === 'members' && <article><h3>{t('Contribution periods', 'Beitragszeiträume')}</h3>
      <p>{t('Changing the rate recalculates the entire period. Existing payments must still fit.',
        'Der Beitrag gilt für den gesamten Zeitraum. Bereits erfasste Zahlungen müssen weiterhin zugeordnet werden können.')}</p>
      {book.members.map(m => <form className="treasury-fields" key={m.id} onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const updated = { ...m, from: String(data.get('from')), through: String(data.get('through')), monthlyCents: parseEuro(String(data.get('amount'))) };
        save({ ...book, members: book.members.map(item => item === m ? updated : item) }, t('Period updated.', 'Zeitraum aktualisiert.'));
      }}>
        <strong>{m.name}</strong>
        <label>{t('From', 'Von')}<select name="from" defaultValue={m.from}>{period}</select></label>
        <label>{t('Through', 'Bis einschließlich')}<select name="through" defaultValue={m.through ?? '2027-12'}>{period}</select></label>
        <label>{t('Per month (€)', 'Monatlich (€)')}<input name="amount" required inputMode="decimal" maxLength={9} defaultValue={m.monthlyCents / 100} /></label>
        <button className="quiet">{t('Apply', 'Übernehmen')}</button>
      </form>)}
    </article>}
    {page === 'history' && <article><h3>{t('Contribution payments', 'Beitragszahlungen')}</h3>
      {!book.payments.length && <p>{t('No payments yet.', 'Bisher keine Zahlungen.')}</p>}
      {book.payments.toReversed().map(payment => <div className="claim-row" key={payment.id}><strong>{name(payment.memberId)}</strong>
        <span>{t('From ', 'Ab ')}{monthName(payment.month)}</span><strong>+ {money(payment.cents)}</strong></div>)}
      <h3>{t('Reimbursements', 'Erstattungen')}</h3>
      {!book.claims.some(c => c.reimbursed) && <p>{t('No reimbursements yet.', 'Bisher keine Erstattungen.')}</p>}
      {book.claims.filter(c => c.reimbursed).map(c => <div className="claim-row" key={c.id}><strong>{name(c.memberId)}</strong><span>{categories[c.category]}</span><strong>− {money(c.cents)}</strong></div>)}
    </article>}
  </section>;
}
