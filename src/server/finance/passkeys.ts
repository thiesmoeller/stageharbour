import { createHash, randomBytes } from 'node:crypto';
import { generateAuthenticationOptions, verifyAuthenticationResponse,
  type AuthenticationResponseJSON, type WebAuthnCredential } from '@simplewebauthn/server';
import { decodeClientDataJSON } from '@simplewebauthn/server/helpers';
import { allowFinance, financeIdleMs, financeLifetimeMs, type FinanceSession } from './access.js';

interface Enrollment {
  actorId: string;
  workspaceId: string;
  roles: FinanceSession['roles'];
  userHandle: string;
  authenticatorCount: number;
  credential: WebAuthnCredential;
  revision: string;
}

interface FinanceDirectory {
  // Only active, independently enrolled finance credentials. Change revision on any access change.
  load(credentialId: string): Promise<Enrollment | null>;
  // Atomically check active enrollment, revision and old counter before storing the new counter.
  advanceCounter(enrollment: Enrollment, counter: number): Promise<boolean>;
}

type Active = Pick<Enrollment, 'revision' | 'actorId' | 'workspaceId'> & {
  credentialId: string; issuedAt: number; lastActive: number;
};

const secret = () => randomBytes(32).toString('base64url');
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const timeout = 60_000;

// One finance service process. Restart invalidates every challenge and session.
// Bind the challenge and session separately using Secure, HttpOnly, SameSite=Strict __Host- cookies.
export class FinancePasskeys {
  private readonly rpID: string;
  private readonly challenges = new Map<string, { challenge: string; expires: number }>();
  private readonly sessions = new Map<string, Active>();

  constructor(readonly origin: string, plannerOrigin: string, private readonly directory: FinanceDirectory) {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || origin !== url.origin || url.hostname === new URL(plannerOrigin).hostname) {
      throw new Error('Dedicated HTTPS finance hostname required');
    }
    this.rpID = url.hostname;
  }

  async begin() {
    const options = await generateAuthenticationOptions({ rpID: this.rpID, userVerification: 'required', timeout });
    const now = Date.now();
    for (const [id, item] of this.challenges) if (now >= item.expires) this.challenges.delete(id);
    for (const [id, item] of this.sessions) {
      if (now - item.lastActive >= financeIdleMs || now - item.issuedAt >= financeLifetimeMs) this.sessions.delete(id);
    }
    if (this.challenges.size >= 256 || this.sessions.size >= 256) throw new Error('Finance login temporarily unavailable');
    const binding = secret();
    this.challenges.set(digest(binding), { challenge: options.challenge, expires: now + timeout });
    return { binding, options };
  }

  async finish(binding: string, response: AuthenticationResponseJSON): Promise<string | null> {
    const key = digest(binding);
    const pending = this.challenges.get(key);
    this.challenges.delete(key);
    if (!pending || Date.now() >= pending.expires) return null;
    const enrollment = await this.directory.load(response.id);
    if (!enrollment || enrollment.credential.id !== response.id ||
      enrollment.userHandle !== response.response.userHandle) return null;
    let counter: number;
    try {
      if (decodeClientDataJSON(response.response.clientDataJSON).crossOrigin) return null;
      const result = await verifyAuthenticationResponse({
        response, credential: enrollment.credential, expectedChallenge: pending.challenge,
        expectedOrigin: this.origin, expectedRPID: this.rpID, requireUserVerification: true,
      });
      if (!result.verified || !result.authenticationInfo.userVerified) return null;
      counter = result.authenticationInfo.newCounter;
    } catch { return null; }
    if (!await this.directory.advanceCounter(enrollment, counter)) return null;
    const now = Date.now();
    if (now >= pending.expires || this.sessions.size >= 256) return null;
    const token = secret();
    const { workspaceId, actorId, revision } = enrollment;
    this.sessions.set(digest(token), { workspaceId, actorId, revision, credentialId: enrollment.credential.id,
      issuedAt: now, lastActive: now });
    if (!await this.resolve(token)) return null;
    return token;
  }

  async resolve(token: string): Promise<FinanceSession | null> {
    const key = digest(token);
    const active = this.sessions.get(key);
    if (!active) return null;
    const current = await this.directory.load(active.credentialId);
    if (!current || current.revision !== active.revision || current.actorId !== active.actorId ||
        current.workspaceId !== active.workspaceId || current.credential.id !== active.credentialId) {
      this.sessions.delete(key);
      return null;
    }
    const now = Date.now();
    const session: FinanceSession = {
      actorId: active.actorId, workspaceId: active.workspaceId, roles: current.roles, active: true,
      authenticatorCount: current.authenticatorCount,
      method: 'passkey-uv', issuedAt: active.issuedAt, verifiedAt: active.issuedAt, lastActive: active.lastActive,
    };
    if (this.sessions.get(key) !== active || !allowFinance(session, { workspaceId: active.workspaceId, action: 'overview' }, now)) {
      this.sessions.delete(key);
      return null;
    }
    active.lastActive = now;
    return { ...session, lastActive: now };
  }

  revoke(token: string) {
    this.sessions.delete(digest(token));
  }
}
