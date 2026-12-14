import { betterAuth } from 'better-auth';
import { genericOAuth, magicLink } from 'better-auth/plugins';
import { passkey } from '@better-auth/passkey';
import { oidcEnabled, planningOidcCallback, pocketIdProvider, type Config } from '../config.js';
import type { Database } from '../db/connection.js';
import type { MailTransport } from '../mail/transport.js';
import { planningSessionAdapter, sessionLifetimeSeconds } from './sessionPolicy.js';

export { pocketIdProvider };

function passkeyRpId(origin: string) {
  return new URL(origin).hostname;
}

export function createAuth(db: Database, config: Config, options: {
  rateLimit?: boolean;
  mail?: MailTransport;
} = {}) {
  const mail = options.mail;
  return betterAuth({
    appName: 'StageHarbour',
    database: planningSessionAdapter(db),
    baseURL: config.APP_ORIGIN,
    secret: config.BETTER_AUTH_SECRET,
    logger: {
      level: 'warn',
      // Better Auth diagnostics can contain OAuth payloads, user identifiers and database queries.
      log(level) {
        if (level === 'error') console.error('[Better Auth] Authentication operation failed');
        else if (level === 'warn') console.warn('[Better Auth] Authentication warning');
      },
    },
    trustedOrigins: [config.APP_ORIGIN],
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12 },
    account: { accountLinking: { enabled: true, disableImplicitLinking: true, trustedProviders: [pocketIdProvider] } },
    session: { expiresIn: sessionLifetimeSeconds, disableSessionRefresh: true, cookieCache: { enabled: false } },
    databaseHooks: {
      session: {
        create: {
          // Better Auth otherwise gives browser-only sessions a separate one-day server expiry.
          before: async session => ({
            data: {
              expiresAt: new Date(Math.min(session.expiresAt.getTime(), session.createdAt.getTime() + sessionLifetimeSeconds * 1000)),
            },
          }),
        },
      },
    },
    advanced: {
      useSecureCookies: config.APP_ORIGIN.startsWith('https://'),
      ipAddress: { ipAddressHeaders: ['x-stage-client-ip'] },
    },
    rateLimit: { enabled: options.rateLimit ?? true, window: 60, max: 60, customRules: {
      '/sign-in/email': { window: 60, max: 10 },
      '/sign-in/social': { window: 60, max: 10 },
      '/sign-in/magic-link': { window: 60, max: 5 },
      '/sign-in/passkey': { window: 60, max: 10 },
    } },
    plugins: [
      magicLink({
        disableSignUp: true,
        storeToken: 'hashed',
        expiresIn: 60 * 15,
        async sendMagicLink({ email, url }) {
          if (!mail) throw new Error('Mail transport is required for magic links');
          await mail.send({
            to: email,
            subject: 'Anmeldung bei StageHarbour',
            text: `Öffnen Sie diesen Link, um sich bei StageHarbour anzumelden:\n${url}\n\nDer Link ist 15 Minuten gültig und kann nur einmal verwendet werden. Wenn Sie diese E-Mail nicht angefordert haben, ignorieren Sie sie.`,
          });
        },
      }),
      passkey({
        rpID: passkeyRpId(config.APP_ORIGIN),
        rpName: 'StageHarbour',
        origin: config.APP_ORIGIN,
      }),
      ...(oidcEnabled(config) ? [genericOAuth({ config: [{
        providerId: pocketIdProvider,
        clientId: config.OIDC_CLIENT_ID,
        clientSecret: config.OIDC_CLIENT_SECRET,
        discoveryUrl: `${config.OIDC_ISSUER.replace(/\/$/, '')}/.well-known/openid-configuration`,
        redirectURI: config.OIDC_REDIRECT_URI ?? planningOidcCallback(config.APP_ORIGIN),
        scopes: ['openid', 'email', 'profile'],
        pkce: true,
        requireIdTokenVerification: true,
        disableProviderLogout: true,
      }] })] : []),
    ],
  });
}
export type Auth = ReturnType<typeof createAuth>;
