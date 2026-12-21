import { LanguageSelect, LocaleProvider, useLocale } from './i18n.js';
import { awaitLocalMode } from './local/boot.js';
import { LocalWorkspaceBar } from './local/LocalWorkspaceBar.js';
import { isLocalMode, localCapabilities } from './local/mode.js';
import { FeedbackProvider, FeedbackButton } from './feedback/Feedback.js';
import { lazy, StrictMode, Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import { invitationSchema, loginOptionsSchema, meSchema, membersSchema, invitationPreviewSchema, passwordResetPreviewSchema, brandingSchema, DEFAULT_BRANDING, type Branding, type Me, type Member, type Role } from '../shared/contracts.js';
import { ApiError, request, upload } from './api.js';
import { authClient } from './authClient.js';
import { Venues } from './editor/Venues.js';
import { Plans } from './editor/Plans.js';
import { Bestand } from './editor/Bestand.js';
import { ToolIcon } from './editor/ToolIcon.js';
import { Help } from './Help.js';
import { McpTokensCard } from './account/McpTokensCard.js';
import { can } from '../shared/permissions.js';
import { AuditLog } from './AuditLog.js';
import { parseWorkspaceLocation, workspaceHash, workspaceHome, writeWorkspaceLocation, type WorkspaceLocation } from './workspaceRoutes.js';
import { askConfirm, ConfirmHost } from './ConfirmDialog.js';
import { shouldBlockDirtyRouteChange, UNSAVED_ROUTE_LEAVE_CONFIRM } from './dirtyRouteChange.js';
import { isStageCanvasHarnessRoute } from './stage/harnessRoute.js';
import './style.css';
import './workspace.css';
import './workbench/workbench.css';
import './workbench/presentation.css';
import { DocumentTabs } from './workbench/DocumentTabs.js';
import { CommandPalette } from './workbench/CommandPalette.js';
import { SpatialPreferenceScope } from './workbench/spatialPreferenceScope.js';

const Management = lazy(() => import('./management/Management.js'));
const SchedulePage = lazy(() => import('./schedule/SchedulePage.js'));
const FinancePage = lazy(() => import('./finance/FinancePage.js'));
const TreasuryDemo = import.meta.env.VITE_LOCAL_MODE === '1' || import.meta.env.VITE_LOCAL_MODE === 'true'
  ? lazy(() => import('./treasury/TreasuryDemo.js')) : null;

const englishRoles: Record<Role, string> = { administrator: 'Administrator', editor: 'Editor', viewer: 'Viewer' };
const roleNames: Record<Role, string> = { administrator: 'Administration', editor: 'Bearbeitung', viewer: 'Ansicht' };
const linkedSchema = z.array(z.object({ id: z.string(), providerId: z.string() }));
const roles: Role[] = ['administrator', 'editor', 'viewer'];
type Screen = { kind: 'loading' } | { kind: 'login' } | { kind: 'workspace'; me: Me } | { kind: 'error'; message: string; denied: boolean };
type HashRoute =
  | { kind: 'app'; location: WorkspaceLocation }
  | { kind: 'invite'; token: string }
  | { kind: 'reset'; token: string }
  | { kind: 'forgot' };

function hashForRoute(route: HashRoute): string {
  if (route.kind === 'invite') return `#/einladung/${route.token}`;
  if (route.kind === 'reset') return `#/passwort/${route.token}`;
  if (route.kind === 'forgot') return '#/passwort-vergessen';
  return workspaceHash(route.location);
}

function readHash(): HashRoute {
  const raw = location.hash.replace(/^#/, '');
  const invite = /^\/einladung\/([^/]+)$/.exec(raw);
  if (invite) return { kind: 'invite', token: invite[1]! };
  const reset = /^\/passwort\/([^/]+)$/.exec(raw);
  if (reset) return { kind: 'reset', token: reset[1]! };
  if (raw === '/passwort-vergessen') return { kind: 'forgot' };
  return { kind: 'app', location: parseWorkspaceLocation(raw) ?? workspaceHome() };
}

async function startPocketId(path: '/api/auth/sign-in/social' | '/api/auth/link-social') {
  const data = z.object({ url: z.string() }).parse(await request(path, {
    provider: 'pocket-id', callbackURL: '/', errorCallbackURL: '/', disableRedirect: true,
  }));
  window.location.assign(data.url);
}

function App() {
  const { t } = useLocale();
  const [route, setRoute] = useState(readHash);
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' });
  const [signOutError, setSignOutError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [dirty, setDirtyState] = useState(false);
  const dirtyRef = useRef(false);
  const setDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
    setDirtyState(value);
  }, []);
  const routeRef = useRef(route);
  routeRef.current = route;
  const suppressHashChange = useRef(false);
  const [branding, setBranding] = useState<Branding>(DEFAULT_BRANDING);
  const [logoKey, setLogoKey] = useState(0);
  useEffect(() => {
    if (!dirty) return;
    function protectPendingWork(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', protectPendingWork);
    return () => window.removeEventListener('beforeunload', protectPendingWork);
  }, [dirty]);
  const approveRoute = useCallback((current: HashRoute, next: HashRoute) => {
    if (!shouldBlockDirtyRouteChange(dirtyRef.current, hashForRoute(current), hashForRoute(next))) return Promise.resolve(true);
    return askConfirm({
      title: t("Leave this page?", "Ort wechseln?"),
      message: t('Discard unsaved changes and leave this page?', UNSAVED_ROUTE_LEAVE_CONFIRM),
      confirmLabel: t("Discard and leave", "Verwerfen und wechseln"),
      cancelLabel: t("Stay here", "Hier bleiben"),
      danger: true,
    });
  }, [t]);
  const applyRoute = useCallback((next: HashRoute) => {
    if (hashForRoute(routeRef.current) !== hashForRoute(next)) {
      setDirty(false);
    }
    routeRef.current = next;
    setRoute(next);
  }, []);
  const navigate = useCallback(async (location: WorkspaceLocation, ready: () => boolean) => {
    const current = routeRef.current;
    const next = { kind: 'app', location } as const;
    if (hashForRoute(current) === hashForRoute(next)) return true;
    if (!ready() || !await approveRoute(current, next) || routeRef.current !== current || !ready()) return false;
    window.history.pushState(null, '', hashForRoute(next));
    applyRoute(next);
    return true;
  }, [approveRoute, applyRoute]);
  useEffect(() => {
    const onHash = async () => {
      if (suppressHashChange.current) {
        suppressHashChange.current = false;
        return;
      }
      const next = readHash();
      const current = routeRef.current;
      if (hashForRoute(current) === hashForRoute(next)) return;
      const requestedHash = window.location.hash;
      const approved = await approveRoute(current, next);
      if (routeRef.current !== current || window.location.hash !== requestedHash) return;
      if (approved) applyRoute(next);
      else {
        suppressHashChange.current = true;
        window.location.hash = hashForRoute(current);
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [approveRoute, applyRoute]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        if (isLocalMode()) await awaitLocalMode();
        const data = await request('/api/branding');
        if (cancelled) return;
        const next = brandingSchema.parse(data);
        setBranding(next);
        document.title = next.productName;
      } catch { /* branding is optional on load */ }
    })();
    return () => { cancelled = true; };
  }, []);
  const applyBranding = useCallback((next: Branding) => {
    setBranding(next);
    setLogoKey(value => value + 1);
    document.title = next.productName;
  }, []);
  const load = useCallback(async () => {
    setScreen({ kind: 'loading' });
    try {
      if (isLocalMode()) await awaitLocalMode();
      const me = meSchema.parse(await request('/api/me'));
      const returnTo = new URLSearchParams(window.location.search).get('returnTo');
      if (returnTo && returnTo.startsWith('/oauth/authorize?') && !returnTo.startsWith('//')) {
        window.location.replace(returnTo);
        return;
      }
      setScreen({ kind: 'workspace', me });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setScreen({ kind: 'login' });
      else {
        const denied = error instanceof ApiError && [403, 404].includes(error.status);
        setScreen({ kind: 'error', denied, message: denied
          ? 'Ihr Konto hat keinen Zugang zu diesem Arbeitsbereich. Bitte wenden Sie sich an die Administration Ihrer Theatergruppe.'
          : 'Der Arbeitsbereich konnte nicht geladen werden. Bitte prüfen Sie Ihre Verbindung und versuchen Sie es erneut.' });
      }
    }
  }, []);
  useEffect(() => { if (route.kind === 'app') void load(); }, [load, route.kind]);
  async function signOut() {
    setSigningOut(true);
    setSignOutError('');
    try { await request('/api/auth/sign-out', {}); setScreen({ kind: 'login' }); }
    catch { setSignOutError(t("Sign-out failed. Please try again.", "Abmeldung fehlgeschlagen. Bitte versuchen Sie es erneut.")); }
    finally { setSigningOut(false); }
  }
  const tagline = branding.tagline === DEFAULT_BRANDING.tagline
    ? t('MAKE THEATRE TOGETHER', DEFAULT_BRANDING.tagline) : branding.tagline;
  const footer = branding.footerText === DEFAULT_BRANDING.footerText
    ? t('For the stage. For the people behind it.', DEFAULT_BRANDING.footerText) : branding.footerText;
  const homeLabel = t(`${branding.productName} home`, `${branding.productName} Startseite`);
  return <FeedbackProvider me={screen.kind === 'workspace' && route.kind === 'app' ? screen.me : undefined}><div className="app">
    <header className="masthead">
      <a className="brand" href={import.meta.env.BASE_URL} aria-label={homeLabel}>
        {branding.hasLogo
          ? <img className="brand-logo" src={`/api/branding/logo?v=${logoKey}`} alt="" />
          : <span className="brand-icon" aria-hidden="true">▱</span>}
        {branding.productName}
      </a>
      {localCapabilities.local && <span className="local-badge">{t("Local", "Lokal")}</span>}
      <div id="editor-menu-slot" />
      <div id="document-tabs-slot" />
      <LanguageSelect />
      {!localCapabilities.local && <FeedbackButton />}
      {tagline ? <span className="edition">{tagline}</span> : null}
      {!localCapabilities.local && (screen.kind === 'workspace' || (screen.kind === 'error' && screen.denied)) && route.kind === 'app' && <button className="quiet" onClick={() => void signOut()} disabled={signingOut || dirty} title={dirty ? t("Save or back up your changes first.", "Bitte zuerst Änderungen speichern oder sichern.") : undefined}>{signingOut ? t("Signing out…", "Abmeldung …") : t("Sign out", "Abmelden")}</button>}
    </header>
    {signOutError && <p className="error banner" role="alert">{signOutError}</p>}
    {route.kind === 'invite' && <AcceptInvite token={route.token} />}
    {route.kind === 'reset' && <CompleteReset token={route.token} />}
    {route.kind === 'forgot' && <ForgotPassword />}
    {route.kind === 'app' && screen.kind === 'loading' && <main className="loading" role="status">{t("Loading workspace…", "Arbeitsbereich wird geladen …")}</main>}
    {route.kind === 'app' && screen.kind === 'login' && <Login onSuccess={load} />}
    {route.kind === 'app' && screen.kind === 'workspace' && <Workspace key={`${screen.me.workspace.id}:${screen.me.user.id}`} me={screen.me} dirty={dirty} navigate={navigate} branding={branding} onBranding={applyBranding} onDirty={setDirty} location={route.location} />}
    {route.kind === 'app' && screen.kind === 'error' && <main className="error-page"><p className="eyebrow">{t("WORKSPACE", "ARBEITSBEREICH")}</p><h1>{screen.denied ? t("Access required", "Zugang erforderlich") : t("Connection lost", "Verbindung unterbrochen")}</h1><p role="alert">{screen.message}</p><button onClick={() => void load()}>{t("Try again", "Erneut versuchen")}</button></main>}
    <footer>{footer}</footer>
    <ConfirmHost />
  </div></FeedbackProvider>;
}

function Login({ onSuccess }: { onSuccess: () => Promise<void> }) {
  const { t } = useLocale();
  const searchError = new URLSearchParams(window.location.search).get('error');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(() => searchError === 'magic-link'
    ? t("The sign-in link is invalid or has expired. Request a new one.", "Der Anmeldelink ist ungültig oder abgelaufen. Bitte fordern Sie einen neuen an.")
    : searchError
      ? t("Pocket ID sign-in failed. Please try again.", "Anmeldung mit Pocket ID fehlgeschlagen. Bitte versuchen Sie es erneut.")
      : '');
  const [oidc, setOidc] = useState(false);
  const [version, setVersion] = useState('');
  const [mode, setMode] = useState<'magic' | 'password'>('magic');
  const [magicSent, setMagicSent] = useState(false);
  const [passkeyAvailable, setPasskeyAvailable] = useState(false);
  useEffect(() => {
    setPasskeyAvailable(typeof PublicKeyCredential !== 'undefined');
    let cancelled = false;
    void (async () => {
      try {
        if (isLocalMode()) await awaitLocalMode();
        const data = await request('/api/login-options');
        if (cancelled) return;
        const options = loginOptionsSchema.parse(data);
        setOidc(options.oidc);
        setVersion(options.version);
      } catch { /* login options optional */ }
    })();
    return () => { cancelled = true; };
  }, []);
  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError('');
    try {
      if (isLocalMode()) await awaitLocalMode();
      await request('/api/auth/sign-in/email', { email: data.get('email'), password: data.get('password'), rememberMe: false });
      await onSuccess();
    } catch (error) {
      setError(error instanceof ApiError && [400, 401, 403].includes(error.status)
        ? t("Sign-in failed. Check your email address and password.", "Anmeldung fehlgeschlagen. Bitte prüfen Sie E-Mail-Adresse und Passwort.")
        : error instanceof Error ? error.message : t("Sign-in failed.", "Anmeldung fehlgeschlagen."));
    } finally { setPending(false); }
  }
  async function submitMagic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true); setError(''); setMagicSent(false);
    try {
      const returnTo = new URLSearchParams(window.location.search).get('returnTo');
      const callbackURL = returnTo && returnTo.startsWith('/oauth/authorize?') && !returnTo.startsWith('//') ? returnTo : '/';
      await request('/api/auth/sign-in/magic-link', {
        email: data.get('email'), callbackURL, errorCallbackURL: '/?error=magic-link',
      });
      setMagicSent(true);
    } catch (caught) {
      setError(caught instanceof ApiError && caught.status === 429
        ? caught.message
        : t("The sign-in link could not be sent. Please try again.", "Der Anmeldelink konnte nicht gesendet werden. Bitte versuchen Sie es erneut."));
    } finally { setPending(false); }
  }
  async function signInPasskey() {
    setPending(true); setError('');
    try {
      const result = await authClient.signIn.passkey({ autoFill: false });
      if (result.error) throw new Error(result.error.message || t("Passkey sign-in failed.", "Passkey-Anmeldung fehlgeschlagen."));
      await onSuccess();
    } catch {
      setError(t("Passkey sign-in failed. Use the email link or your password.", "Passkey-Anmeldung fehlgeschlagen. Bitte nutzen Sie den E-Mail-Link oder Ihr Passwort."));
    } finally { setPending(false); }
  }
  async function signInOidc() {
    setPending(true); setError('');
    try { await startPocketId('/api/auth/sign-in/social'); }
    catch { setError(t("Pocket ID sign-in failed. Please try again.", "Anmeldung mit Pocket ID fehlgeschlagen. Bitte versuchen Sie es erneut.")); setPending(false); }
  }
  return <main className="login-layout">
    <section className="introduction">
      <p className="eyebrow">{t("YOUR STAGE STARTS HERE", "EURE BÜHNE BEGINNT HIER")}</p>
      <h1>{t("One stage.", "Eine Bühne.")}<br />{t("Many possibilities.", "Viele Möglichkeiten.")}</h1>
      <p className="lead">{t("A shared workspace for your theatre group.", "Der gemeinsame Arbeitsbereich für eure Theatergruppe.")}</p>
      <div className="stage-art" aria-hidden="true"><div className="stage-grid" /><div className="wall wall-one" /><div className="wall wall-two" /><div className="wall wall-three" /><span className="stage-caption">{t("ROOM FOR YOUR IDEAS", "RAUM FÜR EURE IDEEN")}</span></div>
    </section>
    <section className="login-card" aria-labelledby="login-title">
      <span className="card-mark" aria-hidden="true">↗</span><h2 id="login-title">{t("Welcome back", "Willkommen zurück")}</h2>
      <p>{t("Sign in with your personal account.", "Meldet euch mit eurem persönlichen Konto an.")}</p>
      {oidc && <button className="oidc" type="button" onClick={() => void signInOidc()} disabled={pending}>{t("Sign in with Pocket ID", "Mit Pocket ID anmelden")}</button>}
      {passkeyAvailable && <button className="primary" type="button" onClick={() => void signInPasskey()} disabled={pending}>
        {pending ? t("Signing in…", "Anmeldung läuft …") : t("Sign in with a passkey", "Mit Passkey anmelden")}<span aria-hidden="true">→</span>
      </button>}
      <div className="login-modes" role="tablist" aria-label={t("Sign-in method", "Anmeldeweg")}>
        <button type="button" role="tab" aria-selected={mode === 'magic'} className={mode === 'magic' ? 'quiet active' : 'quiet'}
          onClick={() => { setMode('magic'); setError(''); setMagicSent(false); }} disabled={pending}>{t("Email link", "Link per E-Mail")}</button>
        <button type="button" role="tab" aria-selected={mode === 'password'} className={mode === 'password' ? 'quiet active' : 'quiet'}
          onClick={() => { setMode('password'); setError(''); }} disabled={pending}>{t("Password", "Passwort")}</button>
      </div>
      {mode === 'magic' && (magicSent
        ? <p role="status">{t("If there is an account for this email address, we will send a sign-in link. It is valid for 15 minutes.", "Wenn ein Konto mit dieser E-Mail-Adresse existiert, senden wir einen Anmeldelink. Er ist 15 Minuten gültig.")}</p>
        : <form onSubmit={event => void submitMagic(event)}>
          <label htmlFor="email">{t("Email address", "E-Mail-Adresse")}</label>
          <input id="email" name="email" type="email" autoComplete="username webauthn" required disabled={pending} />
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" type="submit" disabled={pending}>{pending ? t("Sending…", "Wird gesendet …") : t("Send link", "Link senden")}<span aria-hidden="true">→</span></button>
        </form>)}
      {mode === 'password' && <form onSubmit={event => void submitPassword(event)}>
        <label htmlFor="email">{t("Email address", "E-Mail-Adresse")}</label><input id="email" name="email" type="email" autoComplete="username" required disabled={pending} />
        <label htmlFor="password">{t("Password", "Passwort")}</label><input id="password" name="password" type="password" autoComplete="current-password" required disabled={pending} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={pending}>{pending ? t("Signing in…", "Anmeldung läuft …") : t("Sign in", "Anmelden")}<span aria-hidden="true">→</span></button>
      </form>}
      {mode === 'password' && <p className="forgot"><a href="#/passwort-vergessen">{t("Forgot your password?", "Passwort vergessen?")}</a></p>}
      <p className="access-note">{t("Your administrator sets up access. Public registration is unavailable.", "Der Zugang wird von eurer Administration eingerichtet. Eine öffentliche Registrierung ist nicht möglich.")}</p>
      {version && <p className="app-version" title={t("Git version of this installation", "Git-Version dieser Installation")}>Version {version}</p>}
    </section>
  </main>;
}

function TokenCard({ title, children }: { title: string; children: ReactNode }) {
  return <main className="login-layout"><section className="login-card" aria-labelledby="token-title">
    <span className="card-mark" aria-hidden="true">↗</span><h2 id="token-title">{title}</h2>{children}
  </section></main>;
}

function AcceptInvite({ token }: { token: string }) {
  const { t } = useLocale();
  const [preview, setPreview] = useState<ReturnType<typeof invitationPreviewSchema.parse>>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let cancelled = false;
    request(`/api/invitations/${token}`).then(data => { if (!cancelled) setPreview(invitationPreviewSchema.parse(data)); })
      .catch(() => { if (!cancelled) setError(t("This invitation is no longer valid.", "Diese Einladung ist nicht mehr gültig.")); });
    return () => { cancelled = true; };
  }, [token]);
  async function join() {
    setPending(true); setError('');
    try {
      await request(`/api/invitations/${token}/accept`, {});
      location.hash = '';
    } catch {
      setError(t("The invitation could not be accepted. The link may have expired.", "Die Einladung konnte nicht angenommen werden. Der Link ist möglicherweise abgelaufen."));
    } finally { setPending(false); }
  }
  if (!preview && !error) return <main className="loading" role="status">{t("Checking invitation…", "Einladung wird geprüft …")}</main>;
  if (!preview) return <TokenCard title={t("Invalid invitation", "Einladung ungültig")}><p role="alert">{error}</p><p className="forgot"><a href={import.meta.env.BASE_URL}>{t("Back to sign-in", "Zur Anmeldung")}</a></p></TokenCard>;
  return <TokenCard title={t("Accept invitation", "Einladung annehmen")}>
    <p>{t(`${preview.name}, you have been invited to ${preview.workspaceName} as a ${englishRoles[preview.role]}.`, `${preview.name}, Sie wurden als ${roleNames[preview.role]} zum Arbeitsbereich ${preview.workspaceName} eingeladen.`)}</p>
    <p>{t("Open the workspace now. Use an email link or passkey to sign in next time.", "Ein Klick öffnet den Arbeitsbereich. Später melden Sie sich per E-Mail-Link oder Passkey an — ohne Passwort.")}</p>
    {error && <p className="error" role="alert">{error}</p>}
    <button className="primary" type="button" onClick={() => void join()} disabled={pending}>
      {pending ? t("Opening…", "Wird geöffnet …") : t("Open workspace", "Arbeitsbereich öffnen")}<span aria-hidden="true">→</span>
    </button>
  </TokenCard>;
}

function ForgotPassword() {
  const { t } = useLocale();
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true); setError('');
    try {
      await request('/api/password-resets', { email: data.get('email') });
      setDone(true);
    } catch { setError(t("The request could not be sent. Please try again.", "Die Anfrage konnte nicht gesendet werden. Bitte versuchen Sie es erneut.")); }
    finally { setPending(false); }
  }
  return <TokenCard title={t("Reset password", "Passwort zurücksetzen")}>
    {done ? <p role="status">{t("If there is an account for this email address, we will send a reset link.", "Wenn ein Konto mit dieser E-Mail-Adresse existiert, senden wir einen Link zum Zurücksetzen.")}</p>
      : <form onSubmit={event => void submit(event)}>
        <label htmlFor="reset-email">{t("Email address", "E-Mail-Adresse")}</label><input id="reset-email" name="email" type="email" autoComplete="username" required disabled={pending} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={pending}>{pending ? t("Sending…", "Wird gesendet …") : t("Send link", "Link senden")}<span aria-hidden="true">→</span></button>
      </form>}
    <p className="forgot"><a href="#/">{t("Back to sign-in", "Zur Anmeldung")}</a></p>
  </TokenCard>;
}

function CompleteReset({ token }: { token: string }) {
  const { t } = useLocale();
  const [preview, setPreview] = useState<ReturnType<typeof passwordResetPreviewSchema.parse>>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let cancelled = false;
    request(`/api/password-resets/${token}`).then(data => { if (!cancelled) setPreview(passwordResetPreviewSchema.parse(data)); })
      .catch(() => { if (!cancelled) setError(t("This reset link is no longer valid.", "Dieser Link zum Zurücksetzen ist nicht mehr gültig.")); });
    return () => { cancelled = true; };
  }, [token]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password') ?? '');
    if (password !== String(data.get('confirm'))) { setError(t("The passwords do not match.", "Die Passwörter stimmen nicht überein.")); return; }
    setPending(true); setError('');
    try {
      await request(`/api/password-resets/${token}`, { password });
      location.hash = '';
    } catch { setError(t("The password could not be changed. The link may have expired.", "Das Passwort konnte nicht geändert werden. Der Link ist möglicherweise abgelaufen.")); }
    finally { setPending(false); }
  }
  if (!preview && !error) return <main className="loading" role="status">{t("Checking link…", "Link wird geprüft …")}</main>;
  if (!preview) return <TokenCard title={t("Invalid link", "Link ungültig")}><p role="alert">{error}</p><p className="forgot"><a href={import.meta.env.BASE_URL}>{t("Back to sign-in", "Zur Anmeldung")}</a></p></TokenCard>;
  return <TokenCard title={t("New password", "Neues Passwort")}>
    <p>{t(`Choose a new password for ${preview.email}.`, `Legen Sie ein neues Passwort für ${preview.email} fest.`)}</p>
    <form onSubmit={event => void submit(event)}>
      <label htmlFor="new-password">{t("New password", "Neues Passwort")}</label><input id="new-password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required disabled={pending} />
      <label htmlFor="new-confirm">{t("Confirm password", "Passwort bestätigen")}</label><input id="new-confirm" name="confirm" type="password" autoComplete="new-password" minLength={12} maxLength={128} required disabled={pending} />
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" type="submit" disabled={pending}>{pending ? t("Saving…", "Wird gespeichert …") : t("Save password", "Passwort speichern")}<span aria-hidden="true">→</span></button>
    </form>
  </TokenCard>;
}

function Workspace({ me, branding, onBranding, onDirty, dirty, navigate, location }: {
  me: Me; branding: Branding; onBranding: (value: Branding) => void; onDirty: (value: boolean) => void; location: WorkspaceLocation;
  dirty: boolean; navigate: (next: WorkspaceLocation, ready: () => boolean) => Promise<boolean>;
}) {
  const { t } = useLocale();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => setMenuOpen(false), [location]);
  const section = location.section;
  const productionLocation = location.section === 'plans' ? ('workbench' in location ? location : workspaceHome()) : undefined;
  const editing = ('sceneId' in location && !!location.sceneId)
    || ('venueId' in location && !!location.venueId)
    || (section === 'designer' && 'partId' in location && !!location.partId);
  const isAdmin = can(me.workspace.role, 'members');
  const showAccount = localCapabilities.identity;
  const showAdmin = localCapabilities.members && localCapabilities.brandingAdmin && isAdmin;
  const showFinance = !localCapabilities.local;
  useEffect(() => {
    if (section === 'account' && !showAccount || section === 'admin' && !showAdmin || section === 'finance' && !showFinance || section === 'treasuryDemo' && !TreasuryDemo) {
      writeWorkspaceLocation(workspaceHome());
    }
  }, [section, showAccount, showAdmin, showFinance]);
  return <SpatialPreferenceScope value={`${me.workspace.id}:${me.user.id}`}><DocumentTabs location={location} dirty={dirty} navigate={navigate}><main className="workspace" data-workbench="v3">
    {!editing && <aside className="workbench-sidebar" onKeyDown={event => {
      if (event.key === 'Escape' && menuOpen && !event.defaultPrevented) {
        setMenuOpen(false);
        menuToggle.current?.focus();
      }
    }}>
      <div className="workbench-workspace-name"><h1>{me.workspace.name}</h1>
        <button ref={menuToggle} type="button" className="workbench-menu-toggle" aria-expanded={menuOpen}
          aria-controls="workspace-navigation" onClick={() => setMenuOpen(open => !open)}>
          {t('Menu', 'Menü')} <span aria-hidden="true">{menuOpen ? '▴' : '▾'}</span>
        </button>
        {!localCapabilities.local && <><span>{t(`Signed in as ${me.user.name}`, `Angemeldet als ${me.user.name}`)}</span>
          <span>{t(englishRoles[me.workspace.role], roleNames[me.workspace.role])}</span></>}
      </div>
      <nav id="workspace-navigation" className="workbench-navigation" aria-label={t("Workspaces", "Arbeitsbereiche")}>
        <a href="#/next/productions" aria-current={section === 'plans' ? 'page' : undefined}><ToolIcon name="productions" />{t("Productions", "Produktionen")}</a>
        <a href="#/next/my-work" aria-current={section === 'myWork' ? 'page' : undefined}><ToolIcon name="person" />{t("My tasks", "Meine Aufgaben")}</a>
        <a href="#/next/schedule"  aria-current={section === 'schedule' ? 'page' : undefined}><ToolIcon name="calendar" />{t("Schedule", "Termine")}</a>
        <a href="#/next/venues" aria-current={section === 'venues' ? 'page' : undefined}><ToolIcon name="top" />{t("Venues", "Spielstätten")}</a>
        <a href="#/next/inventory" aria-current={section === 'bestand' ? 'page' : undefined}><ToolIcon name="box" />{t("Inventory", "Bestand")}</a>
        <a href="#/next/designer" aria-current={section === 'designer' ? 'page' : undefined}><ToolIcon name="library" />{t("Parts library", "Bühnentechnik")}</a>
        {showFinance && <a href="#/next/finance" aria-current={section === 'finance' ? 'page' : undefined}><ToolIcon name="wallet" />{t("Finances", "Finanzen")}</a>}
        {TreasuryDemo && <a href="#/next/treasury" aria-current={section === 'treasuryDemo' ? 'page' : undefined}><ToolIcon name="wallet" />{t("Treasury", "Theaterkasse")}</a>}
        <a href="#/help" aria-current={section === 'help' ? 'page' : undefined}><ToolIcon name="help" />{t("Help", "Hilfe")}</a>
        {showAccount && <a href="#/account" aria-current={section === 'account' ? 'page' : undefined}><ToolIcon name="person" />{t("My account", "Mein Konto")}</a>}
        {showAdmin && <a href="#/administration" aria-current={section === 'admin' ? 'page' : undefined}><ToolIcon name="settings" />{t("Administration", "Verwaltung")}</a>}
        <CommandPalette />
      </nav>
      <LocalWorkspaceBar />
    </aside>}
    {productionLocation && <Plans key={workspaceHash(productionLocation)} me={me} onDirty={onDirty} location={productionLocation} />}
    {section === 'venues' && <Venues me={me} onDirty={onDirty} venueId={location.venueId} workbench />}
    {section === 'bestand' && <Bestand me={me} initialTab={location.tab} workbench />}
    {section === 'designer' && <Suspense fallback={<p className="loading" role="status">{t("Loading the parts library…", "Bühnentechnik wird geladen …")}</p>}>
      <Designer me={me} onDirty={onDirty} partId={location.partId} fromStock={location.fromStock} workbench />
    </Suspense>}
    {section === 'myWork' && <section className="plans"><Suspense fallback={<p role="status">{t('Loading…', 'Wird geladen …')}</p>}>
      <Management me={me} tab="mine" />
    </Suspense></section>}
    {section === 'schedule' && <Suspense fallback={<p className="loading" role="status">{t('Loading schedule…', 'Termine werden geladen …')}</p>}>
      <SchedulePage workspaceId={me.workspace.id} canEdit={me.workspace.role !== 'viewer'} isAdmin={me.workspace.role === 'administrator'} />
    </Suspense>}
    {section === 'finance' && showFinance && <Suspense fallback={<p className="loading" role="status">{t('Loading group finances…', 'Gruppenfinanzen werden geladen …')}</p>}>
      <FinancePage me={me} />
    </Suspense>}
    {section === 'treasuryDemo' && TreasuryDemo && <Suspense fallback={<p role="status">{t('Loading…', 'Wird geladen …')}</p>}><TreasuryDemo /></Suspense>}
    {section === 'help' && <Help topic={'topic' in location ? location.topic : undefined} />}
    {section === 'account' && showAccount && <div className="workspace-management">
      <LinkedAccounts me={me} />
      <McpTokensCard me={me} />
    </div>}
    {section === 'admin' && showAdmin && <div className="workspace-management">
      <SiteBranding workspaceId={me.workspace.id} branding={branding} onBranding={onBranding} />
      <Members me={me} />
      <AuditLog workspaceId={me.workspace.id} />
    </div>}
  </main></DocumentTabs></SpatialPreferenceScope>;
}

function SiteBranding({ workspaceId, branding, onBranding }: {
  workspaceId: string; branding: Branding; onBranding: (value: Branding) => void;
}) {
  const { t } = useLocale();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [logoRevision, setLogoRevision] = useState(0);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true); setError(''); setNotice('');
    try {
      const next = brandingSchema.parse(await request(`/api/workspaces/${workspaceId}/branding`, {
        productName: data.get('productName'),
        tagline: data.get('tagline'),
        footerText: data.get('footerText'),
      }, 'PUT'));
      onBranding(next);
      setNotice(t("Appearance saved.", "Darstellung wurde gespeichert."));
    } catch { setError(t("Could not save appearance settings.", "Die Darstellung konnte nicht gespeichert werden.")); }
    finally { setPending(false); }
  }
  async function replaceLogo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get('logo');
    if (!(file instanceof File) || !file.size) { setError(t("Choose a PNG or JPEG file.", "Bitte eine PNG- oder JPEG-Datei wählen.")); return; }
    setPending(true); setError(''); setNotice('');
    try {
      const next = brandingSchema.parse(await upload(`/api/workspaces/${workspaceId}/branding/logo`, file));
      onBranding(next);
      setLogoRevision(value => value + 1);
      setNotice(t("Logo uploaded.", "Logo wurde übernommen."));
      form.reset();
    } catch { setError(t("Could not upload the logo. Use a PNG or JPEG file up to 2 MB.", "Das Logo konnte nicht übernommen werden. Bitte PNG oder JPEG bis 2 MB verwenden.")); }
    finally { setPending(false); }
  }
  async function clearLogo() {
    setPending(true); setError(''); setNotice('');
    try {
      const next = brandingSchema.parse(await request(`/api/workspaces/${workspaceId}/branding/logo`, undefined, 'DELETE'));
      onBranding(next);
      setNotice(t("Logo removed.", "Logo wurde entfernt."));
    } catch { setError(t("Could not remove the logo.", "Das Logo konnte nicht entfernt werden.")); }
    finally { setPending(false); }
  }
  return <section className="members site-branding" aria-labelledby="branding-title">
    <div className="section-heading"><h2 id="branding-title">{t("Appearance", "Darstellung")}</h2><span>{t("Visible to administrators only", "Nur für die Administration sichtbar")}</span></div>
    <p>{t("The product name, tagline, footer, and logo appear on the sign-in page and in the header for everyone using this installation.", "Name, Unterzeile, Fußzeile und Logo erscheinen auf der Anmeldeseite und im Kopfbereich für alle Nutzer dieser Installation.")}</p>
    <form className="invite-form" onSubmit={event => void save(event)}>
      <label htmlFor="product-name">{t("Product name", "Produktname")}</label>
      <input id="product-name" name="productName" required maxLength={80} defaultValue={branding.productName} key={`name-${branding.productName}`} disabled={pending} />
      <label htmlFor="tagline">{t("Tagline", "Unterzeile")}</label>
      <input id="tagline" name="tagline" maxLength={120} defaultValue={branding.tagline} key={`tag-${branding.tagline}`} disabled={pending} />
      <label htmlFor="footer-text">{t("Footer", "Fußzeile")}</label>
      <input id="footer-text" name="footerText" maxLength={200} defaultValue={branding.footerText} key={`foot-${branding.footerText}`} disabled={pending} />
      <button className="primary" type="submit" disabled={pending}>{pending ? t("Saving…", "Wird gespeichert …") : t("Save appearance", "Darstellung speichern")}<span aria-hidden="true">→</span></button>
    </form>
    <form className="invite-form" onSubmit={event => void replaceLogo(event)}>
      <h3>Logo</h3>
      {branding.hasLogo
        ? <p className="branding-preview"><img src={`/api/branding/logo?v=${logoRevision}`} alt={t("Current logo", "Aktuelles Logo")} /></p>
        : <p>{t("Default logo ▱", "Noch kein eigenes Logo · Standardzeichen ▱")}</p>}
      <label htmlFor="brand-logo">{t("PNG or JPEG", "PNG oder JPEG")}</label>
      <input id="brand-logo" name="logo" type="file" accept="image/png,image/jpeg" disabled={pending} />
      <div className="member-actions">
        <button className="primary" type="submit" disabled={pending}>{t("Upload logo", "Logo hochladen")}</button>
        {branding.hasLogo && <button className="quiet" type="button" disabled={pending} onClick={() => void clearLogo()}>{t("Remove logo", "Logo entfernen")}</button>}
      </div>
    </form>
    {notice && <p className="success" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}

function LinkedAccounts({ me }: { me: Me }) {
  const { t } = useLocale();
  const [oidc, setOidc] = useState(false);
  const [pocketId, setPocketId] = useState<{ id: string } | undefined>();
  const [passkeys, setPasskeys] = useState<Array<{ id: string; name?: string | null }>>([]);
  const [status, setStatus] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const passkeyAvailable = typeof PublicKeyCredential !== 'undefined';
  const load = useCallback(async () => {
    try {
      const options = loginOptionsSchema.parse(await request('/api/login-options'));
      setOidc(options.oidc);
      if (options.oidc) {
        const linked = linkedSchema.parse(await request('/api/auth/list-accounts')).find(row => row.providerId === 'pocket-id');
        setPocketId(linked ? { id: linked.id } : undefined);
      } else {
        setPocketId(undefined);
      }
      const listed = await authClient.passkey.listUserPasskeys();
      setPasskeys(listed.data ?? []);
      setLoadError(false);
      setStatus('');
    } catch { setLoadError(true); }
    finally { setLoaded(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function link() {
    setBusy(true); setStatus('');
    try { await startPocketId('/api/auth/link-social'); }
    catch { setStatus(t("Could not link Pocket ID. Sign in again and retry.", "Pocket ID konnte nicht verknüpft werden. Bitte erneut anmelden und es noch einmal versuchen.")); setBusy(false); }
  }
  async function unlink() {
    if (!pocketId) return;
    setBusy(true); setStatus('');
    try { await request('/api/auth/unlink-account', { accountId: pocketId.id }); await load(); }
    catch { setStatus(t("Could not unlink the account.", "Die Verknüpfung konnte nicht aufgehoben werden.")); }
    finally { setBusy(false); }
  }
  async function addPasskey() {
    setBusy(true); setStatus(''); setNotice('');
    try {
      const result = await authClient.passkey.addPasskey({ name: me.user.email });
      if (result.error) throw new Error(result.error.message || 'Could not save the passkey.');
      setNotice(t("Passkey saved. You can use it the next time you sign in.", "Passkey wurde gespeichert. Beim nächsten Besuch können Sie sich damit anmelden."));
      await load();
    } catch {
      setStatus(t("Could not set up a passkey. Check whether your device supports passkeys.", "Passkey konnte nicht eingerichtet werden. Prüfen Sie, ob Ihr Gerät Passkeys unterstützt."));
    } finally { setBusy(false); }
  }
  async function removePasskey(id: string) {
    setBusy(true); setStatus(''); setNotice('');
    try {
      const result = await authClient.passkey.deletePasskey({ id });
      if (result.error) throw new Error(result.error.message || 'Could not remove the passkey.');
      await load();
    } catch { setStatus(t("Could not remove the passkey.", "Der Passkey konnte nicht entfernt werden.")); }
    finally { setBusy(false); }
  }
  return <section className="members linked-accounts" aria-labelledby="linked-title">
    <div className="section-heading"><h2 id="linked-title">{t("My account", "Mein Konto")}</h2><span>{t("Visible to you only", "Nur für Ihr Konto")}</span></div>
    <p><strong>{me.user.name}</strong> · {me.user.email}</p>
    <p className="muted">{t(`Role in this workspace: ${englishRoles[me.workspace.role]}.`, `Rolle in diesem Arbeitsbereich: ${roleNames[me.workspace.role]}.`)}</p>
    {loadError && <p role="alert">{t("Could not load account information.", "Kontoinformationen konnten nicht geladen werden.")}</p>}
    {status && <p role="alert">{status}</p>}
    {notice && <p className="success" role="status">{notice}</p>}
    <h3>Passkey</h3>
    {passkeyAvailable
      ? <>
        <p>{t("Save a passkey on this device to sign in next time without an email link.", "Speichern Sie einen Passkey auf diesem Gerät für die nächste Anmeldung ohne E-Mail-Link.")}</p>
        {passkeys.length > 0 && <ul className="member-list">{passkeys.map(item => (
          <li key={item.id}><span>{item.name || 'Passkey'}</span>
            <button className="quiet" type="button" disabled={busy} onClick={() => void removePasskey(item.id)}>{t("Remove", "Entfernen")}</button>
          </li>
        ))}</ul>}
        <button className="quiet" type="button" onClick={() => void addPasskey()} disabled={busy}>{t("Save passkey", "Passkey speichern")}</button>
      </>
      : <p>{t("This device does not report passkey support. Use an email sign-in link.", "Dieses Gerät meldet keine Passkey-Unterstützung. Nutzen Sie den Anmeldelink per E-Mail.")}</p>}
    <h3>Pocket ID</h3>
    {loaded && !oidc && !loadError && !status && <p>{t("Pocket ID linking is unavailable on this installation.", "Eine Verknüpfung mit Pocket ID ist in dieser Installation nicht eingerichtet.")}</p>}
    {oidc && pocketId && <p>{t("Pocket ID is linked to this account.", "Pocket ID ist mit diesem Konto verknüpft.")}</p>}
    {oidc && !pocketId && <p>{t("Sign in to Pocket ID to verify the account before linking it.", "Eine übereinstimmende E-Mail-Adresse allein verbindet die Konten nicht. Die Verknüpfung bestätigt die Anmeldung bei Pocket ID.")}</p>}
    {oidc && (pocketId
      ? <button className="quiet" onClick={() => void unlink()} disabled={busy}>{t("Unlink account", "Verknüpfung aufheben")}</button>
      : <button className="quiet" onClick={() => void link()} disabled={busy}>{t("Link Pocket ID account", "Pocket ID-Konto verknüpfen")}</button>)}
  </section>;
}

function Members({ me }: { me: Me }) {
  const { language, t } = useLocale();
  const [members, setMembers] = useState<Member[]>([]);
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const base = `/api/workspaces/${me.workspace.id}`;
  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    request(`${base}/members`).then(data => {
      if (!cancelled) { setMembers(membersSchema.parse(data)); setStatus('ready'); }
    }).catch(() => { if (!cancelled) setStatus('error'); });
    return () => { cancelled = true; };
  }, [base, attempt]);
  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setPending(true); setError(''); setNotice('');
    try {
      const invited = await request(`${base}/invitations`, { email: data.get('email'), name: data.get('name'), role: data.get('role') });
      const parsed = invitationSchema.parse(invited);
      setNotice(t(`Invitation sent to ${parsed.email}.`, `Einladung wurde an ${parsed.email} gesendet.`));
      form.reset();
    } catch (caught) {
      setError(caught instanceof ApiError && caught.status === 409
        ? t("This person already belongs to the workspace.", "Diese Person gehört bereits zum Arbeitsbereich.")
        : caught instanceof ApiError && caught.status === 503
          ? t("The invitation was saved. Email delivery failed. Send the invitation again.", "Die Einladung wurde gespeichert, die E-Mail konnte nicht gesendet werden. Bitte erneut einladen.")
          : t("Could not send the invitation.", "Die Einladung konnte nicht gesendet werden."));
    } finally { setPending(false); }
  }
  async function changeRole(userId: string, role: Role) {
    setError('');
    try {
      await request(`${base}/members/${userId}`, { role }, 'PATCH');
      setAttempt(value => value + 1);
    } catch { setError(t("Could not change the role.", "Die Berechtigung konnte nicht geändert werden.")); }
  }
  async function revoke(userId: string, name: string) {
    if (!await askConfirm({
      title: t("Revoke access?", "Zugang entziehen?"),
      message: t(`Revoke access for “${name}”? They will lose access to this workspace.`, `Zugang für „${name}“ wirklich entziehen? Die Person kann diesen Arbeitsbereich danach nicht mehr öffnen.`),
      confirmLabel: t("Revoke access", "Zugang entziehen"),
      danger: true,
    })) return;
    setPending(true); setError(''); setNotice('');
    try {
      await request(`${base}/members/${userId}`, undefined, 'DELETE');
      setNotice(t(`Access revoked for ${name}.`, `Zugang für ${name} wurde entzogen.`));
      setAttempt(value => value + 1);
    } catch (caught) {
      setError(caught instanceof ApiError && caught.status === 409
        ? t("The last administrator cannot be removed or demoted.", "Die letzte Administration kann nicht entfernt oder herabgestuft werden.")
        : t("Could not revoke access.", "Der Zugang konnte nicht entzogen werden."));
    } finally { setPending(false); }
  }
  return <section className="members" aria-labelledby="members-title"><div className="section-heading"><h2 id="members-title">{t("Members", "Mitglieder")}</h2><span>{t("Visible to administrators only", "Nur für die Administration sichtbar")}</span></div>
    {status !== 'ready' ? <div><p role="status">{status === 'loading' ? t('Loading members…', 'Mitglieder werden geladen …') : t('Could not load members.', 'Mitglieder konnten nicht geladen werden.')}</p>{status === 'error' && <button className="quiet" onClick={() => setAttempt(value => value + 1)}>{t("Try again", "Erneut versuchen")}</button>}</div>
      : <div className="table-scroll"><table><thead><tr><th scope="col">Name</th><th scope="col">{t("Email address", "E-Mail-Adresse")}</th><th scope="col">{t("Role", "Berechtigung")}</th></tr></thead>
        <tbody>{members.map(member => <tr key={member.userId}><td>{member.name}</td><td>{member.email}</td><td>
          <div className="member-actions"><select className="member-role" aria-label={t(`Role for ${member.name}`, `Berechtigung für ${member.name}`)} value={member.role} disabled={pending} onChange={event => void changeRole(member.userId, event.target.value as Role)}>
            {roles.map(role => <option key={role} value={role}>{language === 'de' ? roleNames[role] : englishRoles[role]}</option>)}
          </select><button className="quiet" type="button" disabled={pending} onClick={() => void revoke(member.userId, member.name)}>{t("Revoke access", "Zugang entziehen")}</button></div>
        </td></tr>)}</tbody></table></div>}
    <form className="invite-form" onSubmit={event => void invite(event)}>
      <h3>{t("Invite a member", "Mitglied einladen")}</h3>
      <label htmlFor="invite-name">Name</label><input id="invite-name" name="name" required maxLength={120} disabled={pending} />
      <label htmlFor="invite-email">{t("Email address", "E-Mail-Adresse")}</label><input id="invite-email" name="email" type="email" required disabled={pending} />
      <label htmlFor="invite-role">{t("Role", "Berechtigung")}</label>
      <select id="invite-role" name="role" defaultValue="editor" disabled={pending}>{roles.map(role => <option key={role} value={role}>{language === 'de' ? roleNames[role] : englishRoles[role]}</option>)}</select>
      {notice && <p className="success" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" type="submit" disabled={pending}>{pending ? t("Sending invitation…", "Einladung wird gesendet …") : t("Invite", "Einladen")}<span aria-hidden="true">→</span></button>
    </form>
  </section>;
}

const Designer = lazy(() => import('./designer/Designer.js').then(module => ({ default: module.Designer })));
const StageCanvasHarness = lazy(() => import('./stage/StageCanvasHarness.js').then(module => ({ default: module.StageCanvasHarness })));

createRoot(document.getElementById('root')!).render(<StrictMode>
  {isStageCanvasHarnessRoute(location, import.meta.env.DEV) ? <Suspense fallback={null}><StageCanvasHarness /></Suspense> : <LocaleProvider><App /></LocaleProvider>}
</StrictMode>);
