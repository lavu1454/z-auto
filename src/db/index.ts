import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export type ZAutoDb = NodePgDatabase<typeof schema>;

/**
 * Returns true only when all discrete Cloud SQL connection variables are configured.
 * Does not open a connection or perform a startup probe.
 */
export function isPostgresConfigured(): boolean {
  return Boolean(
    process.env['SQL_HOST'] &&
      process.env['SQL_USER'] &&
      process.env['SQL_PASSWORD'] &&
      process.env['SQL_DB_NAME'],
  );
}

/**
 * Lazy pg.Pool factory using discrete SQL_* parameters (Cloud SQL Auth Proxy Unix socket).
 * Never uses DATABASE_URL, startup probes, or automatic retry loops.
 */
export function getPostgresPool(): Pool {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: 10,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('[Z Auto DB] Unexpected error on idle PostgreSQL pool client:', err);
    });
  }
  return global._postgresPool;
}

export function createDatabase(pool: Pool = getPostgresPool()): ZAutoDb {
  return drizzle(pool, { schema });
}

export async function closePostgresPool(): Promise<void> {
  if (global._postgresPool) {
    const pool = global._postgresPool;
    global._postgresPool = undefined;
    await pool.end();
  }
}

/**
 * Executes a callback inside a PostgreSQL transaction with transaction-local tenant context
 * (`app.current_company_id` and `app.current_user_id`) so PostgreSQL Row-Level Security policies
 * enforce defense-in-depth isolation underneath application-layer repository checks.
 */
export async function withTenantTransaction<T>(
  companyId: string,
  userId: string | null,
  fn: (client: PoolClient, txDb: ZAutoDb) => Promise<T>,
  pool: Pool = getPostgresPool(),
): Promise<T> {
  const cleanCompany = companyId.trim();
  if (!cleanCompany) {
    throw new Error('Tenant context companyId is required for database transactions.');
  }

  let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_company_id', $1, true)", [cleanCompany]);
    await client.query("SELECT set_config('app.current_user_id', $1, true)", [userId ?? '']);
    const txDb = drizzle(client, { schema });
    const result = await fn(client, txDb);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    if (client) {
      await client.query('ROLLBACK').catch(() => undefined);
    }
    throw error;
  } finally {
    if (client) {
      client.release();
    }
  }
}

/**
 * Wraps raw database errors to prevent leaking internal SQL table/connection details to callers.
 */
export function sanitizeDbError(error: unknown, fallbackMessage = 'Database operation failed.'): Error {
  console.error('[Z Auto DB Error]', error);
  return new Error(fallbackMessage, { cause: error });
}
