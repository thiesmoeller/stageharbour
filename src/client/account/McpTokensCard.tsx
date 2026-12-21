import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  apiTokenListSchema,
  createdApiTokenSchema,
  type ApiTokenFinanceScope,
  type ApiTokenScope,
  type ApiTokenSummary,
  type CreatedApiToken,
} from '../../shared/apiTokens.js';
import type { Me } from '../../shared/contracts.js';
import { ApiError, request } from '../api.js';
import { askConfirm } from '../ConfirmDialog.js';
import { useLocale } from '../i18n.js';

function formatDate(iso: string | null, language: string): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function McpTokensCard({ me }: { me: Me }) {
  const { language, t } = useLocale();
  const base = `/api/workspaces/${me.workspace.id}/api-tokens`;
  const [mcpUrl, setMcpUrl] = useState('');
  const [tokens, setTokens] = useState<ApiTokenSummary[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [label, setLabel] = useState('');
  const [scope, setScope] = useState<ApiTokenScope>(me.workspace.role === 'viewer' ? 'read' : 'write');
  const [financeScope, setFinanceScope] = useState<ApiTokenFinanceScope>('none');
  const [expiresInDays, setExpiresInDays] = useState<string>('90');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [created, setCreated] = useState<CreatedApiToken | null>(null);

  const load = useCallback(async () => {
    setStatus('loading');
    try {
      const data = apiTokenListSchema.parse(await request(base));
      setMcpUrl(data.mcpUrl);
      setTokens(data.tokens);
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  async function copyText(value: string, confirmation: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(confirmation);
    } catch {
      setError(t('Could not copy to clipboard.', 'Konnte nicht in die Zwischenablage kopiert werden.'));
    }
  }

  async function createToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = label.trim();
    if (!trimmed) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const days = expiresInDays === 'never' ? null : Number(expiresInDays);
      const result = createdApiTokenSchema.parse(await request(base, {
        label: trimmed,
        scope,
        financeScope,
        expiresInDays: days,
      }, 'POST'));
      setCreated(result);
      setLabel('');
      setTokens(current => [{
        id: result.id,
        label: result.label,
        tokenPrefix: result.tokenPrefix,
        scope: result.scope,
        financeScope: result.financeScope,
        expiresAt: result.expiresAt,
        lastUsedAt: result.lastUsedAt,
        createdAt: result.createdAt,
      }, ...current]);
      setNotice(t('Personal access token created. Copy it now — it will not be shown again.', 'Persönlicher Zugriffstoken erstellt. Jetzt kopieren — er wird nicht erneut angezeigt.'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not create token.', 'Token konnte nicht erstellt werden.'));
    } finally {
      setBusy(false);
    }
  }

  async function revokeToken(token: ApiTokenSummary) {
    const confirmed = await askConfirm({
      title: t('Revoke access token?', 'Zugriffstoken widerrufen?'),
      message: t(
        `MCP clients using "${token.label}" (${token.tokenPrefix}…) will immediately lose access.`,
        `MCP-Clients mit „${token.label}“ (${token.tokenPrefix}…) verlieren sofort den Zugriff.`,
      ),
      confirmLabel: t('Revoke', 'Widerrufen'),
      danger: true,
    });
    if (!confirmed) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request(`${base}/${token.id}`, undefined, 'DELETE');
      setTokens(current => current.filter(item => item.id !== token.id));
      if (created?.id === token.id) setCreated(null);
      setNotice(t('Access token revoked.', 'Zugriffstoken widerrufen.'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not revoke token.', 'Token konnte nicht widerrufen werden.'));
    } finally {
      setBusy(false);
    }
  }

  const oauthConfigSnippet = mcpUrl
    ? JSON.stringify({
        mcpServers: {
          stageharbour: {
            url: mcpUrl,
          },
        },
      }, null, 2)
    : '';

  const clientConfigSnippet = created
    ? JSON.stringify({
        mcpServers: {
          stageharbour: {
            url: created.mcpUrl,
            headers: {
              Authorization: `Bearer ${created.token}`,
            },
          },
        },
      }, null, 2)
    : '';

  return (
    <section className="members mcp-tokens" aria-labelledby="mcp-tokens-title">
      <div className="section-heading">
        <h2 id="mcp-tokens-title">{t('MCP & API Access', 'MCP- & API-Zugriff')}</h2>
        <span>{t('Visible to you only', 'Nur für Ihr Konto')}</span>
      </div>
      <p className="muted">
        {t(
          'Connect AI assistants (Cursor, Claude Desktop, Grok) directly to StageHarbour over Streamable HTTP MCP to turn venue emails into bookings, performances, schedule events, and logged conversations.',
          'Verbinden Sie KI-Assistenten (Cursor, Claude Desktop, Grok) direkt per Streamable HTTP MCP mit StageHarbour, um Spielstätten-E-Mails in Buchungen, Vorstellungen, Termine und Gesprächsnotizen zu übernehmen.',
        )}
      </p>
      {mcpUrl && (
        <>
          <p>
            <strong>{t('MCP Endpoint:', 'MCP-Endpunkt:')}</strong>{' '}
            <code>{mcpUrl}</code>{' '}
            <button
              className="quiet"
              type="button"
              onClick={() => void copyText(mcpUrl, t('MCP URL copied.', 'MCP-URL kopiert.'))}
            >
              {t('Copy URL', 'URL kopieren')}
            </button>
          </p>
          <details>
            <summary>{t('Recommended: Connect via OAuth 2.1 (no token in config file)', 'Empfohlen: Per OAuth 2.1 verbinden (kein Token in der Konfigurationsdatei)')}</summary>
            <p className="muted">
              {t(
                'Cursor, Claude Desktop, and mcp-remote automatically open your browser to sign in and store OAuth tokens securely outside mcp.json.',
                'Cursor, Claude Desktop und mcp-remote öffnen automatisch den Browser zur Anmeldung und speichern OAuth-Tokens sicher außerhalb von mcp.json.',
              )}
            </p>
            <pre><code>{oauthConfigSnippet}</code></pre>
            <button
              className="quiet"
              type="button"
              onClick={() => void copyText(oauthConfigSnippet, t('OAuth MCP config copied.', 'OAuth-MCP-Konfiguration kopiert.'))}
            >
              {t('Copy OAuth JSON config', 'OAuth-JSON-Konfiguration kopieren')}
            </button>
          </details>
        </>
      )}

      {error && <p role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}

      {created && (
        <div className="mcp-token-secret" role="region" aria-label={t('New access token', 'Neuer Zugriffstoken')}>
          <h3>{t('Copy your new token now', 'Neuen Token jetzt kopieren')}</h3>
          <p className="muted">
            {t('For security, this secret is shown only once.', 'Aus Sicherheitsgründen wird dieses Geheimnis nur einmal angezeigt.')}
          </p>
          <p>
            <code>{created.token}</code>{' '}
            <button
              className="primary"
              type="button"
              onClick={() => void copyText(created.token, t('Token copied.', 'Token kopiert.'))}
            >
              {t('Copy token', 'Token kopieren')}
            </button>
          </p>
          <details open>
            <summary>{t('MCP client configuration (JSON)', 'MCP-Client-Konfiguration (JSON)')}</summary>
            <pre><code>{clientConfigSnippet}</code></pre>
            <button
              className="quiet"
              type="button"
              onClick={() => void copyText(clientConfigSnippet, t('MCP JSON config copied.', 'MCP-JSON-Konfiguration kopiert.'))}
            >
              {t('Copy JSON config', 'JSON-Konfiguration kopieren')}
            </button>
          </details>
        </div>
      )}

      <form onSubmit={event => void createToken(event)} className="mcp-token-form">
        <h3>{t('Create personal access token', 'Persönlichen Zugriffstoken erstellen')}</h3>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'flex-end' }}>
          <label>
            {t('Label', 'Bezeichnung')}
            <input
              type="text"
              required
              maxLength={120}
              placeholder={t('e.g. Cursor Laptop', 'z. B. Cursor Laptop')}
              value={label}
              onChange={event => setLabel(event.target.value)}
            />
          </label>
          <label>
            {t('Access scope', 'Berechtigung')}
            <select value={scope} onChange={event => setScope(event.target.value as ApiTokenScope)}>
              <option value="write">{t('Read & write', 'Lesen & Schreiben')}</option>
              <option value="read">{t('Read-only', 'Nur Lesen')}</option>
            </select>
          </label>
          <label>
            {t('Finance scope (opt-in)', 'Finanz-Zugriff (Opt-in)')}
            <select value={financeScope} onChange={event => setFinanceScope(event.target.value as ApiTokenFinanceScope)}>
              <option value="none">{t('None (default)', 'Keiner (Standard)')}</option>
              <option value="read">{t('Finance read-only', 'Finanzen nur Lesen')}</option>
              <option value="write">{t('Finance read & write', 'Finanzen Lesen & Schreiben')}</option>
            </select>
          </label>
          <label>
            {t('Expiration', 'Gültigkeit')}
            <select value={expiresInDays} onChange={event => setExpiresInDays(event.target.value)}>
              <option value="30">{t('30 days', '30 Tage')}</option>
              <option value="90">{t('90 days', '90 Tage')}</option>
              <option value="365">{t('1 year', '1 Jahr')}</option>
              <option value="never">{t('No expiration', 'Unbegrenzt')}</option>
            </select>
          </label>
          <button className="primary" type="submit" disabled={busy || !label.trim()}>
            {t('Create token', 'Token erstellen')}
          </button>
        </div>
        <p className="muted">
          {t(
            'Effective permissions never exceed your current workspace role and coordination grants.',
            'Die tatsächlichen Rechte überschreiten niemals Ihre aktuelle Rolle und Koordinationsfreigaben im Arbeitsbereich.',
          )}
        </p>
      </form>

      <h3>{t('Active tokens', 'Aktive Tokens')}</h3>
      {status === 'loading' && <p role="status">{t('Loading tokens…', 'Tokens werden geladen …')}</p>}
      {status === 'error' && (
        <p role="alert">
          {t('Could not load tokens.', 'Tokens konnten nicht geladen werden.')}{' '}
          <button className="quiet" type="button" onClick={() => void load()}>{t('Try again', 'Erneut versuchen')}</button>
        </p>
      )}
      {status === 'ready' && tokens.length === 0 && (
        <p className="muted">{t('No active personal access tokens yet.', 'Noch keine aktiven Zugriffstokens vorhanden.')}</p>
      )}
      {status === 'ready' && tokens.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>{t('Label', 'Bezeichnung')}</th>
              <th>{t('Token', 'Token')}</th>
              <th>{t('Scope', 'Rechte')}</th>
              <th>{t('Last used', 'Zuletzt genutzt')}</th>
              <th>{t('Expires', 'Läuft ab')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {tokens.map(item => (
              <tr key={item.id}>
                <td>{item.label}</td>
                <td><code>{item.tokenPrefix}…</code></td>
                <td>
                  {item.scope === 'write' ? t('Read & write', 'Lesen & Schreiben') : t('Read-only', 'Nur Lesen')}
                  {item.financeScope !== 'none' && (
                    <> · <code>finance:{item.financeScope}</code></>
                  )}
                </td>
                <td>{formatDate(item.lastUsedAt, language)}</td>
                <td>{item.expiresAt ? formatDate(item.expiresAt, language) : t('Never', 'Nie')}</td>
                <td>
                  <button className="quiet" type="button" disabled={busy} onClick={() => void revokeToken(item)}>
                    {t('Revoke', 'Widerrufen')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
