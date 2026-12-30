import { createPool } from '../../../dist/db/pool.js';
import { migrate } from '../../../dist/db/migrate.js';

// Keep even a BP_PG_URL override away from the application's public tables.
// The startup option applies to every connection the shared pool creates.
export function benchmarkPool(schema) {
  if (!['bp_correctness', 'bp_throughput'].includes(schema)) throw new Error('unexpected schema');
  const url = new URL(process.env.BP_PG_URL || process.env.DATABASE_URL);
  url.searchParams.set('options', `-c search_path=${schema}`);
  return createPool(url.href);
}

export async function reset(pool) {
  const { rows: [row] } = await pool.query('show search_path');
  if (!['bp_correctness', 'bp_throughput'].includes(row.search_path)) {
    throw new Error('refusing to reset outside a benchmark schema');
  }
  await pool.query(`create schema if not exists ${row.search_path}`);
  await migrate(pool);
  await pool.query('truncate bp_events, bp_attempts, bp_artifacts, bp_effects, bp_steps, bp_jobs');
}
