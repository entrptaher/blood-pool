/**
 * Postgres access shared by every package.
 *
 * `bigint` columns (`lease_generation`) arrive as strings unless a parser is installed; callers
 * parse them explicitly so a generation above 2^53 is never silently rounded.
 */
import pg from 'pg';

export type QueryResult<T> = { rows: T[]; rowCount: number };

export interface Db {
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<QueryResult<T>>;
}

/** Session operations shared by server-backed pools and single-session PGlite. */
interface Session {
  query<T extends pg.QueryResultRow = any>(text: string, values?: unknown[]): Promise<{ rows: T[]; rowCount: number | null }>;
}

export interface Pool extends Session {
  connect(): Promise<Session & { release(error?: Error | boolean): void }>;
  end(): Promise<void>;
}

export function createPool(connectionString: string | undefined = process.env.DATABASE_URL): pg.Pool {
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  return new pg.Pool({
    connectionString,
    max: Number(process.env.BP_POOL_MAX ?? 10),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    application_name: process.env.BP_NAME ?? 'blood-pool',
  });
}

/** Runs `fn` in a transaction. The client is released even when `fn` throws. */
export async function withTransaction<T>(pool: Pool, fn: (tx: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client as unknown as Db);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Single statement outside a transaction. */
export async function query<T = Record<string, unknown>>(
  pool: Pool,
  text: string,
  values?: unknown[],
  statement?: string,
): Promise<QueryResult<T>> {
  // Only stable SQL shapes can be named. Opt in on connections that support
  // session-scoped prepared statements (some transaction poolers do not).
  if (statement && process.env.BP_PREPARED === '1' && pool instanceof pg.Pool) {
    return (await pool.query({ name: statement, text, values })) as unknown as QueryResult<T>;
  }
  return (await pool.query(text, values)) as unknown as QueryResult<T>;
}

export async function closePool(pool: Pool): Promise<void> {
  await pool.end();
}
