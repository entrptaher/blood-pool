/**
 * Postgres access shared by every package.
 *
 * `bigint` columns (`lease_generation`) arrive as strings unless a parser is installed; callers
 * parse them explicitly so a generation above 2^53 is never silently rounded.
 */
import { EventEmitter } from 'node:events';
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
  const pool = new pg.Pool({
    connectionString,
    max: Number(process.env.BP_POOL_MAX ?? 10),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    application_name: process.env.BP_NAME ?? 'blood-pool',
  });
  // pg-pool removes the idle client before notifying us. An unhandled
  // EventEmitter error would otherwise terminate every worker in this process.
  pool.on('error', () => console.warn('Blood Pool dropped an idle PostgreSQL connection'));
  return pool;
}

/** Runs `fn` in a transaction. The client is released even when `fn` throws. */
export async function withTransaction<T>(pool: Pool, fn: (tx: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  // pg detaches its pool error listener while a client is checked out.
  // A lost socket both rejects the active query and emits a client error.
  const events = client instanceof EventEmitter ? client : undefined;
  let disconnected: Error | undefined;
  const onError = (error: Error) => { disconnected ??= error; };
  events?.on('error', onError);
  try {
    await client.query('begin');
    if (disconnected) throw disconnected;
    const result = await fn(client as unknown as Db);
    if (disconnected) throw disconnected;
    await client.query('commit');
    if (disconnected) throw disconnected;
    return result;
  } catch (error) {
    if (!disconnected) {
      try { await client.query('rollback'); }
      catch { disconnected = new Error('Rollback failed'); }
    }
    throw error;
  } finally {
    events?.off('error', onError);
    client.release(disconnected);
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
