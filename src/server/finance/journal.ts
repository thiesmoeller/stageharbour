import type { PoolClient } from 'pg';
import { allowFinance, type FinanceSession } from './access.js';

export type FinanceJournalConnection = Pick<PoolClient, 'query' | 'release'>;
export interface FinanceJournalDependencies {
  // Acquire an exclusive, clean PostgreSQL session authenticated as the actor's finance login.
  connect(identity: Readonly<Pick<FinanceSession, 'actorId' | 'workspaceId'>>): Promise<FinanceJournalConnection>;
}

type PostingKind = 'dues' | 'reimbursement';
const accounts = {
  dues: ['cash', 'dues_income'],
  reimbursement: ['reimbursement_expense', 'reimbursement_payable'],
} as const satisfies Record<PostingKind, readonly [string, string]>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxCents = 9_223_372_036_854_775_807n;

export class FinanceJournalError extends Error {
  constructor(readonly code: 'denied' | 'invalid-posting' | 'conflict' | 'unavailable') {
    super(code);
    this.name = 'FinanceJournalError';
  }
}

function postingId(value: string) {
  if (typeof value !== 'string' || value.length !== 36 || !uuid.test(value)) {
    throw new FinanceJournalError('invalid-posting');
  }
  return value.toLowerCase();
}

function postingError(error: unknown) {
  if (error instanceof FinanceJournalError) return error;
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  if (code === '42501') return new FinanceJournalError('denied');
  if (code === '22023' || code === '23505' || code === '55000') return new FinanceJournalError('conflict');
  return new FinanceJournalError('unavailable');
}

// Sessions must come from the finance passkey gate. Beneficiaries must come from the finance directory.
export class FinanceJournal {
  constructor(private readonly dependencies: FinanceJournalDependencies) {}

  async submit(session: FinanceSession, input: {
    kind: PostingKind; requestKey: string; beneficiaryId: string; cents: string;
  }): Promise<string> {
    const { kind, cents } = input;
    if ((kind !== 'dues' && kind !== 'reimbursement') || typeof cents !== 'string' ||
      !/^[1-9][0-9]{0,18}$/.test(cents) || cents.trim() !== cents || BigInt(cents) > maxCents) {
      throw new FinanceJournalError('invalid-posting');
    }
    const key = postingId(input.requestKey);
    const beneficiary = postingId(input.beneficiaryId);
    if (beneficiary !== session.actorId.toLowerCase() &&
      (kind !== 'dues' || !session.roles.includes('treasurer'))) throw new FinanceJournalError('denied');
    return this.withActor(session, 'submit', async (connection, actor) => {
      const [debit, credit] = accounts[kind];
      const result = await connection.query<{ entry_id: string }>(
        `SELECT finance.submit_entry($1::uuid, $2::uuid, 'EUR',
           ARRAY[ROW($3::text, $4::bigint)::finance.line, ROW($5::text, -$4::bigint)::finance.line],
           $6::uuid) AS entry_id`,
        [actor.workspaceId, key, debit, cents, credit, beneficiary],
      );
      return result.rows[0]!.entry_id;
    }, beneficiary);
  }

  async reverse(session: FinanceSession, input: { requestKey: string; entryId: string }): Promise<string> {
    const key = postingId(input.requestKey);
    const entryId = postingId(input.entryId);
    return this.withActor(session, 'reverse', async (connection, actor) => {
      const result = await connection.query<{ entry_id: string }>(
        'SELECT finance.submit_reversal($1::uuid, $2::uuid, $3::uuid) AS entry_id',
        [actor.workspaceId, key, entryId],
      );
      return result.rows[0]!.entry_id;
    });
  }

  async approve(session: FinanceSession, input: { entryId: string }): Promise<void> {
    const entryId = postingId(input.entryId);
    return this.withActor(session, 'approve', async (connection, actor) => {
      const result = await connection.query<{ submitted_by: string; beneficiary_id: string }>(
        'SELECT submitted_by, beneficiary_id FROM finance.entry WHERE workspace_id = $1::uuid AND entry_id = $2::uuid',
        [actor.workspaceId, entryId],
      );
      const target = result.rows[0];
      if (!target || !allowFinance(actor, {
        action: 'approve', workspaceId: actor.workspaceId,
        submitterId: target.submitted_by, beneficiaryId: target.beneficiary_id,
      }, Date.now())) throw new FinanceJournalError('denied');
      await connection.query('SELECT finance.approve_entry($1::uuid, $2::uuid)', [actor.workspaceId, entryId]);
    });
  }

  private async withActor<T>(
    session: FinanceSession,
    kind: 'submit' | 'reverse' | 'approve',
    operation: (connection: FinanceJournalConnection, actor: FinanceSession) => Promise<T>,
    beneficiary: string | null = null,
  ): Promise<T> {
    const actor = { ...session, roles: [...session.roles], actorId: session.actorId.toLowerCase() };
    const request = { workspaceId: actor.workspaceId, action: kind === 'submit' ? 'overview' : 'settle' } as const;
    if (!allowFinance(actor, request, Date.now())) throw new FinanceJournalError('denied');
    let connection: FinanceJournalConnection;
    try {
      connection = await this.dependencies.connect({ actorId: actor.actorId, workspaceId: actor.workspaceId });
    } catch (error) {
      throw postingError(error);
    }
    let discard = false;
    try {
      await connection.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      await connection.query('SELECT finance.lock_journal_actor($1::uuid, $2::uuid, $3::boolean, $4::uuid)',
        [actor.workspaceId, actor.actorId, kind === 'approve', beneficiary]);
      if (!allowFinance(actor, request, Date.now())) throw new FinanceJournalError('denied');
      const result = await operation(connection, actor);
      await connection.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await connection.query('ROLLBACK');
      } catch {
        discard = true;
      }
      throw postingError(error);
    } finally {
      connection.release(discard);
    }
  }
}
