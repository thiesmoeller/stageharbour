import { z } from 'zod';
import { productionPlanSchema, type ProductionPlan } from '../../shared/productionPlanning.js';
import { allowFinance, type FinanceSession } from './access.js';
import type { FinanceJournalConnection, FinanceJournalDependencies } from './journal.js';

const guid = z.guid();
const productionPlanUpdateSchema = z.strictObject({
  revision: z.int().nonnegative(),
  plan: productionPlanSchema,
});

export interface SavedProductionPlan {
  revision: number;
  plan: ProductionPlan | null;
}

export interface ProductionPlanSummary {
  id: string;
  revision: number;
  name: string;
}

export class FinancePlanningError extends Error {
  constructor(readonly code: 'denied' | 'invalid-plan' | 'conflict' | 'unavailable') {
    super(code);
    this.name = 'FinancePlanningError';
  }
}

function planningError(error: unknown): FinancePlanningError {
  if (error instanceof FinancePlanningError) return error;
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  return new FinancePlanningError(code === '42501' ? 'denied' : 'unavailable');
}

function productionId(value: string) {
  const id = guid.safeParse(value);
  if (!id.success) throw new FinancePlanningError('invalid-plan');
  return id.data.toLowerCase();
}

function revision(value: string) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new FinancePlanningError('unavailable');
  return parsed;
}

type PlanRow = { revision: string; plan: unknown };
type Identity = Pick<FinanceSession, 'actorId' | 'workspaceId'>;

export class FinancePlanningStore {
  constructor(private readonly dependencies: FinanceJournalDependencies) {}

  list(session: FinanceSession): Promise<ProductionPlanSummary[]> {
    return this.withActor(session, 'overview', async (connection, actor) => {
      const { rows } = await connection.query<{ id: string; revision: string; name: string }>(
        'SELECT * FROM finance.list_production_plans($1::uuid, $2::uuid)',
        [actor.workspaceId, actor.actorId],
      );
      return rows.map(row => ({ id: row.id, revision: revision(row.revision), name: row.name }));
    });
  }

  read(session: FinanceSession, id: string): Promise<SavedProductionPlan> {
    const key = productionId(id);
    return this.withActor(session, 'overview', async (connection, actor) => {
      const { rows: [row] } = await connection.query<PlanRow>(
        'SELECT * FROM finance.read_production_plan($1::uuid, $2::uuid, $3::uuid)',
        [actor.workspaceId, actor.actorId, key],
      );
      return row
        ? { revision: revision(row.revision), plan: productionPlanSchema.parse(row.plan) }
        : { revision: 0, plan: null };
    });
  }

  save(session: FinanceSession, id: string, input: unknown): Promise<SavedProductionPlan> {
    const key = productionId(id);
    const parsed = productionPlanUpdateSchema.safeParse(input);
    if (!parsed.success) throw new FinancePlanningError('invalid-plan');
    return this.withActor(session, 'settle', async (connection, actor) => {
      const { rows: [row] } = await connection.query<PlanRow>(
        'SELECT * FROM finance.save_production_plan($1::uuid, $2::uuid, $3::uuid, $4::bigint, $5::jsonb)',
        [actor.workspaceId, actor.actorId, key, parsed.data.revision, JSON.stringify(parsed.data.plan)],
      );
      if (!row) throw new FinancePlanningError('conflict');
      return { revision: revision(row.revision), plan: productionPlanSchema.parse(row.plan) };
    });
  }

  private async withActor<T>(
    session: FinanceSession,
    action: 'overview' | 'settle',
    operation: (connection: FinanceJournalConnection, actor: Identity) => Promise<T>,
  ): Promise<T> {
    const actor = { ...session, roles: [...session.roles], actorId: session.actorId.toLowerCase(),
      workspaceId: session.workspaceId.toLowerCase() };
    const identity = { actorId: actor.actorId, workspaceId: actor.workspaceId };
    function checkAccess() {
      if (!actor.roles.includes('treasurer') || !guid.safeParse(actor.actorId).success ||
        !guid.safeParse(actor.workspaceId).success || !allowFinance(actor, { workspaceId: actor.workspaceId, action }, Date.now())) {
        throw new FinancePlanningError('denied');
      }
    }

    checkAccess();
    let connection: FinanceJournalConnection;
    try {
      connection = await this.dependencies.connect(identity);
    } catch (error) {
      throw planningError(error);
    }
    let discard = false;
    try {
      await connection.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      checkAccess();
      const result = await operation(connection, identity);
      checkAccess();
      await connection.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await connection.query('ROLLBACK');
      } catch {
        discard = true;
      }
      throw planningError(error);
    } finally {
      connection.release(discard);
    }
  }
}
