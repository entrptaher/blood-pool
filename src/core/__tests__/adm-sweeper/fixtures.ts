import { randomBytes, randomUUID } from 'node:crypto';
import { after, beforeEach } from 'node:test';
import type { EffectState, JobState } from '../../../contract.js';
import { migrate } from '../../../db/migrate.js';
import { closePool, createPool, query, type Pool } from '../../../db/pool.js';

export interface JobSeed {
  id?: string;
  tenant?: string;
  state?: JobState;
  attempts?: number;
  maxAttempts?: number;
  /** Seconds from database now until the lease ends; negative is expired, null is no lease. */
  lease?: number | null;
}

export interface Fixtures {
  pool: Pool;
  sql<T = Record<string, any>>(text: string, values?: unknown[]): Promise<T[]>;
  job(seed?: JobSeed): Promise<string>;
  effect(jobId: string, destination: string, state?: EffectState): Promise<void>;
  /** The reference claim statement from schema.sql. */
  claim(worker?: string): Promise<Record<string, any> | undefined>;
  /** Every row that belongs to the job, exactly as stored. */
  snapshot(jobId: string): Promise<unknown>;
}

/** A private schema per test file: sweeps and global counts see every job in their tables. */
export async function fixtures(): Promise<Fixtures> {
  const schema = `bp_adm_test_${randomBytes(6).toString('hex')}`;
  const admin = createPool();
  await query(admin, `create schema ${schema}`);
  const scoped = new URL(process.env.DATABASE_URL!);
  scoped.searchParams.set('options', `-c search_path=${schema}`);
  const pool = createPool(scoped.toString());
  await migrate(pool);

  after(async () => {
    await closePool(pool);
    await query(admin, `drop schema ${schema} cascade`);
    await closePool(admin);
  });
  beforeEach(async () => {
    await query(pool, 'truncate bp_jobs, bp_limits cascade');
  });

  const sql = async <T = Record<string, any>>(text: string, values?: unknown[]): Promise<T[]> =>
    (await query<T>(pool, text, values)).rows;

  return {
    pool,
    sql,
    async job({ id = randomUUID(), tenant = 'acme', state = 'running', attempts = 1, maxAttempts = 3, lease = -10 } = {}) {
      await sql(
        `with created as (
           insert into bp_jobs (job_id, tenant, adapter, payload_digest, state, attempts, max_attempts,
                                lease_owner, lease_generation, lease_until, run_after, updated_at)
           values ($1, $2, 'echo', 'digest', $3, $4, $5,
                   case when $6::float8 is null then null else 'w1' end, 1,
                   now() + make_interval(secs => $6::float8),
                   now() - interval '1 hour', now() - interval '1 hour')
           returning job_id
         )
         insert into bp_attempts (job_id, generation, worker_id, started_at, detail)
         select job_id, 1, 'w1', now() - interval '1 hour', '{"code_version": null}' from created`,
        [id, tenant, state, attempts, maxAttempts, lease],
      );
      return id;
    },
    async effect(jobId, destination, state = 'intent') {
      await sql(`insert into bp_effects (effect_key, job_id, destination, state, request) values ($1, $2, $3, $4, '{}')`, [
        randomUUID(),
        jobId,
        destination,
        state,
      ]);
    },
    async claim(worker = 'w2') {
      const [row] = await sql(
        `with candidate as (
           select job_id from bp_jobs
            where attempts < max_attempts
              and ( (state = 'pending' and run_after <= now())
                 or (state = 'running' and lease_until < now()) )
            order by priority desc, run_after, created_at
            for update skip locked
            limit 1
         )
         update bp_jobs j
            set state = 'running', lease_owner = $1, lease_generation = j.lease_generation + 1,
                lease_until = now() + make_interval(secs => 60), attempts = j.attempts + 1, updated_at = now()
           from candidate c
          where j.job_id = c.job_id
         returning j.*`,
        [worker],
      );
      return row;
    },
    async snapshot(jobId) {
      const [row] = await sql(
        `select jsonb_build_object(
                  'job', (select to_jsonb(j) from bp_jobs j where job_id = $1),
                  'attempts', (select jsonb_agg(to_jsonb(a) order by generation) from bp_attempts a where job_id = $1),
                  'events', (select jsonb_agg(to_jsonb(v) order by event_id) from bp_events v where job_id = $1),
                  'effects', (select jsonb_agg(to_jsonb(e) order by effect_key) from bp_effects e where job_id = $1)
                ) as rows`,
        [jobId],
      );
      return row!.rows;
    },
  };
}
