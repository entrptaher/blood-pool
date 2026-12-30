/**
 * Applies `src/db/schema.sql`. The schema is idempotent (`create table if not exists`), so
 * running it twice is safe; the applied version is recorded in `bp_schema_version`.
 *
 *   node dist/db/migrate.js
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, createPool, withTransaction, type Pool } from './pool.js';

function schemaPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, 'schema.sql'),
    join(here, '..', '..', 'src', 'db', 'schema.sql'),
    join(process.cwd(), 'src', 'db', 'schema.sql'),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error(`schema.sql not found (looked in ${candidates.join(', ')})`);
  return found;
}

export async function migrate(pool: Pool = createPool()): Promise<number> {
  const sql = readFileSync(schemaPath(), 'utf8');
  await withTransaction(pool, async (tx) => {
    await tx.query(sql);
  });
  const { rows } = await pool.query<{ version: number }>(
    'select max(version) as version from bp_schema_version',
  );
  return Number(rows[0]?.version ?? 0);
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === `file://${process.argv[1]}`;

if (invokedDirectly) {
  const pool = createPool();
  migrate(pool)
    .then(async (version) => {
      process.stdout.write(`schema version ${version}\n`);
      await closePool(pool);
    })
    .catch(async (error: unknown) => {
      process.stderr.write(`migrate failed: ${error instanceof Error ? error.message : String(error)}\n`);
      await closePool(pool).catch(() => undefined);
      process.exit(1);
    });
}
