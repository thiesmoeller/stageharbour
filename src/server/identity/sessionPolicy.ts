import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { and, eq, gt, sql } from 'drizzle-orm';
import type { Database } from '../db/connection.js';
import * as schema from '../db/schema.js';

export const sessionLifetimeSeconds = 12 * 60 * 60;
const sessionIdleSeconds = 60 * 60;

export function planningSessionAdapter(db: Database) {
  const createAdapter = drizzleAdapter(db, { provider: 'pg', schema });
  return (options: Parameters<typeof createAdapter>[0]): ReturnType<typeof createAdapter> => {
    const adapter = createAdapter(options);
    return {
      ...adapter,
      async findOne(input) {
        if (input.model !== 'session') return adapter.findOne(input);
        // Better Auth resolves signed cookie sessions by token, including inside its plugins.
        const [condition, extra] = input.where;
        if (extra || condition?.field !== 'token' || typeof condition.value !== 'string'
          || (condition.operator !== undefined && condition.operator !== 'eq')) return null;
        const now = sql`statement_timestamp()`;
        const { session } = schema;
        // Check both limits and record activity in one statement. The creation-time limit also
        // applies to sessions issued before the database expiry was reduced.
        const [active] = await db.update(session)
          .set({ updatedAt: sql`greatest(${session.updatedAt}, ${now})` })
          .where(and(
            eq(session.token, condition.value),
            gt(session.expiresAt, now),
            gt(session.createdAt, sql`${now} - ${sessionLifetimeSeconds} * interval '1 second'`),
            gt(session.updatedAt, sql`${now} - ${sessionIdleSeconds} * interval '1 second'`),
          ))
          .returning({ id: session.id });
        if (!active) return null;
        return adapter.findOne(input);
      },
    };
  };
}
