import { startAuthentication } from '@simplewebauthn/browser';
import { createRoot } from 'react-dom/client';
import { useEffect, useState, type FormEvent } from 'react';
import { z } from 'zod';
import { MAX_VENUE_TEMPLATES, emptyProductionPlan, productionPlanSchema, type ProductionPlan } from '../../shared/productionPlanning.js';
import { LanguageSelect, LocaleProvider, useLocale } from '../i18n.js';
import { PlanningWorkspace } from './PlanningWorkspace.js';
import '../style.css';

const summaries = z.object({ productions: z.array(z.object({ id: z.guid(), revision: z.int(), name: z.string() })) });
const sessionSchema = z.object({ actorId: z.string(), workspaceId: z.string() });
const savedPlan = z.object({ revision: z.int(), plan: productionPlanSchema.nullable() });
type Summary = z.infer<typeof summaries>['productions'][number];

class RequestFailure extends Error {
  constructor(readonly status: number) { super('Finance request failed'); }
}

async function request(path: string, method = 'GET', body?: unknown) {
  const reply = await fetch('/api/finance/' + path, {
    method, cache: 'no-store', credentials: 'same-origin',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!reply.ok) throw new RequestFailure(reply.status);
  return reply.status === 204 ? undefined : reply.json();
}

function plannerLinks(id: string, t: ReturnType<typeof useLocale>['t']) {
  try {
    const origin = new URL(import.meta.env.VITE_PRIVATE_STAGE_ORIGIN);
    if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/' || origin.origin === location.origin) return [];
    return [
      { href: origin.origin + '/#/next/productions/' + id + '/management/transfer', label: t('Review transfer', 'Übernahme prüfen') },
      { href: origin.origin + '/#/next/productions/' + id, label: t('Stage layouts', 'Bühnenbilder') },
      { href: origin.origin + '/#/next/productions/' + id + '/review', label: t('Setup & review', 'Aufbau & Prüfung') },
    ];
  } catch { return []; }
}

function App() {
  const { t } = useLocale();
  const [identity, setIdentity] = useState<z.infer<typeof sessionSchema>>();
  const [list, setList] = useState<Summary[]>([]);
  const [draft, setDraft] = useState<{ id: string; revision: number; plan: ProductionPlan }>();
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [create, setCreate] = useState(false);

  function clearWorkspace() {
    setList([]);
    setCreate(false);
    setDraft(undefined);
    setDirty(false);
  }

  useEffect(() => {
    if (!dirty) return;
    function leave(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, [dirty]);

  useEffect(() => {
    if (!identity || pending) return;
    let timer: ReturnType<typeof setTimeout>;
    function idle() {
      setIdentity(undefined);
      clearWorkspace();
      setMessage('');
      setError(t('The view locked after inactivity. Unsaved changes were discarded.',
        'Die Ansicht wurde wegen Inaktivität gesperrt. Ungespeicherte Änderungen wurden verworfen.'));
      void request('logout', 'POST').catch(() => undefined);
    }
    function resetIdle() {
      clearTimeout(timer);
      timer = setTimeout(idle, 15 * 60_000);
    }
    resetIdle();
    window.addEventListener('pointerdown', resetIdle);
    window.addEventListener('keydown', resetIdle);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', resetIdle);
      window.removeEventListener('keydown', resetIdle);
    };
  }, [identity, pending, t]);

  function discard() {
    return !dirty || window.confirm(t('Discard unsaved changes?', 'Ungespeicherte Änderungen verwerfen?'));
  }

  async function run(operation: () => Promise<void>) {
    setPending(true);
    setError('');
    setMessage('');
    try { await operation(); }
    catch (failure) {
      const status = failure instanceof RequestFailure ? failure.status : 0;
      setError(status === 409
        ? t('Someone saved a newer version. Your draft is still open. Reopening the plan discards this draft.',
            'Eine neuere Fassung wurde gespeichert. Ihr Entwurf ist noch geöffnet. Erneutes Öffnen verwirft diesen Entwurf.')
        : status === 401 || status === 403
          ? t('Access requires a current treasurer passkey session. Sign in again to continue.',
              'Der Zugriff erfordert eine aktuelle Passkey-Sitzung für Kassenverantwortliche. Melden Sie sich erneut an.')
          : t('The operation failed. Check the connection and try again.', 'Der Vorgang ist fehlgeschlagen. Prüfen Sie die Verbindung und versuchen Sie es erneut.'));
    } finally { setPending(false); }
  }

  async function signIn() {
    await run(async () => {
      const optionsJSON = await request('passkey', 'POST');
      const assertion = await startAuthentication({ optionsJSON });
      await request('passkey/verify', 'POST', assertion);
      let current: z.infer<typeof sessionSchema>;
      try { current = sessionSchema.parse(await request('planning-session')); }
      catch (error) {
        setIdentity(undefined);
        clearWorkspace();
        throw error;
      }
      const sameSessionOwner = identity?.actorId === current.actorId && identity.workspaceId === current.workspaceId;
      if (!sameSessionOwner) clearWorkspace();
      setIdentity(current);
      setList(summaries.parse(await request('productions')).productions);
      const target = location.hash.match(/^#\/(?:production|produktion)\/([0-9a-f-]{36})$/i)?.[1];
      if ((!sameSessionOwner || !draft) && target && z.guid().safeParse(target).success) {
        const id = target.toLowerCase();
        const loaded = savedPlan.parse(await request('productions/' + id));
        setDraft({ id, revision: loaded.revision, plan: loaded.plan ?? emptyProductionPlan('') });
        setDirty(!loaded.plan);
      }
    });
  }

  function build(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!discard()) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get('name') ?? '').trim();
    const id = String(data.get('plannerId') ?? '').trim().toLowerCase() || crypto.randomUUID();
    if (!z.guid().safeParse(id).success || !name) {
      setError(t('Enter a production name and, if linking StageHarbour, a valid production ID.',
        'Bitte einen Produktionsnamen und für eine Verknüpfung eine gültige StageHarbour-Produktions-ID eingeben.'));
      return;
    }
    setDraft({ id, revision: 0, plan: emptyProductionPlan(name) });
    setDirty(true);
    setCreate(false);
  }

  async function open(id: string) {
    if (!discard()) return;
    await run(async () => {
      const loaded = savedPlan.parse(await request('productions/' + id));
      if (!loaded.plan) throw new Error('Production plan missing');
      setDraft({ id, revision: loaded.revision, plan: loaded.plan });
      setDirty(false);
      setCreate(false);
    });
  }

  async function save() {
    if (!draft) return;
    const validated = productionPlanSchema.safeParse(draft.plan);
    if (!validated.success) {
      setError(t('Check required names, dates, seat counts and amounts before saving.',
        'Bitte Namen, Termine, Platzanzahl und Beträge vor dem Speichern prüfen.'));
      return;
    }
    await run(async () => {
      const saved = z.object({ revision: z.int().positive() }).parse(
        await request('productions/' + draft.id, 'PUT', { plan: validated.data, revision: draft.revision }),
      );
      setDraft({ id: draft.id, plan: validated.data, revision: saved.revision });
      setList(current => [...current.filter(entry => entry.id !== draft.id),
        { id: draft.id, revision: saved.revision, name: validated.data.name }]);
      setDirty(false);
      setMessage(t('Production saved.', 'Produktion gespeichert.'));
    });
  }

  return <main className="private-planning">
    <div className="production-plan-actions"><LanguageSelect /></div>
    <h1>{t('Production planning', 'Produktionsplanung')}</h1>
    <div className="production-plan-actions">
      <button disabled={pending} onClick={() => void signIn()}>{identity ? t('Verify again with passkey', 'Erneut mit Passkey bestätigen') : t('Sign in with passkey', 'Mit Passkey anmelden')}</button>
      {identity && <button className="quiet" disabled={pending} onClick={() => {
        if (!discard()) return;
        void run(async () => {
          await request('logout', 'POST');
          setIdentity(undefined);
          clearWorkspace();
        });
      }}>{t('Sign out', 'Abmelden')}</button>}
    </div>
    {message && <p className="success" role="status">{message}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {identity && <fieldset disabled={pending}>
      <div className="production-plan-fields">
        <label>{t('Open a production', 'Produktion öffnen')}
          <select value={list.some(item => item.id === draft?.id) ? draft?.id : ''} onChange={event => {
            if (event.target.value) void open(event.target.value);
          }}>
            <option value="">{t('Select a production', 'Produktion auswählen')}</option>
            {list.toSorted((a, b) => a.name.localeCompare(b.name)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <button className="quiet" onClick={() => setCreate(!create)}>{t('New production', 'Neue Produktion')}</button>
        {!!draft?.revision && <button className="quiet" onClick={() => void open(draft.id)}>{t('Reload saved version', 'Gespeicherte Fassung öffnen')}</button>}
      </div>
      {create && <form className="production-plan-fields" onSubmit={build}>
        <label>{t('Production name', 'Produktionsname')}<input name="name" required maxLength={160} /></label>
        <label>{t('StageHarbour production ID (optional)', 'StageHarbour-Produktions-ID (optional)')}<input name="plannerId" maxLength={36} /></label>
        <button>{t('Create draft', 'Entwurf anlegen')}</button>
      </form>}
      {draft && <>
        {list.some(p => p.id !== draft.id) && <label>{t('Copy venue templates from another production', 'Spielstättenvorlagen aus anderer Produktion kopieren')}
          <select value="" onChange={event => {
            const sourceId = event.target.value;
            if (!sourceId) return;
            void run(async () => {
              const source = savedPlan.parse(await request('productions/' + sourceId));
              if (!source.plan) throw new Error('Production plan missing');
              const copies = source.plan.venues.filter(v => !draft.plan.venues.some(own => own.name === v.name && own.venueId === v.venueId))
                .map(v => ({ ...v, id: crypto.randomUUID() }));
              if (copies.length) {
                const available = MAX_VENUE_TEMPLATES - draft.plan.venues.length;
                if (copies.length > available) {
                  setError(t(
                    `No templates copied. New templates: ${copies.length}. Free slots: ${available} of ${MAX_VENUE_TEMPLATES}. Remove some templates and try again.`,
                    `Keine Vorlagen kopiert. Neue Vorlagen: ${copies.length}. Freie Plätze: ${available} von ${MAX_VENUE_TEMPLATES}. Entfernen Sie einige Vorlagen und versuchen Sie es erneut.`,
                  ));
                  return;
                }
                setDraft({ ...draft, plan: { ...draft.plan, venues: [...draft.plan.venues, ...copies] } });
                setDirty(true);
              }
              setMessage(t(`${copies.length} venue templates copied.`, `${copies.length} Spielstättenvorlagen kopiert.`));
            });
          }}>
            <option value="">{t('Choose source production', 'Quellproduktion auswählen')}</option>
            {list.filter(p => p.id !== draft.id).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>}
        <label>{t('Production name', 'Produktionsname')}<input value={draft.plan.name} required maxLength={160} onChange={event => {
          setDraft({ ...draft, plan: { ...draft.plan, name: event.target.value } }); setDirty(true);
        }} /></label>
        <div className="production-plan-actions"><button disabled={!dirty} onClick={() => void save()}>{t('Save production', 'Produktion speichern')}</button></div>
        <PlanningWorkspace transferId={draft.id} plan={draft.plan} onChange={plan => { setDraft({ ...draft, plan }); setDirty(true); }}
          links={plannerLinks(draft.id, t)} venues={[]} layouts={[]} />
      </>}
    </fieldset>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<LocaleProvider><App /></LocaleProvider>);
