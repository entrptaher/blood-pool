import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, beforeEach } from 'node:test';
import type { Claim, FencedResult, JobRecord } from '../../contract.js';
import { migrate } from '../../db/migrate.js';
import { closePool, createPool, query, type Pool } from '../../db/pool.js';
import type { EffectStore, JobStore, SubmitRequest } from '../../ports.js';
import { createEffectStore, createJobStore } from '../store.js';

export interface TestCore {
  pool: Pool;
  /** Connection string for a second process that must see the same tables. */
  url: string;
  store: JobStore;
  effects: EffectStore;
  submit(req?: Partial<SubmitRequest>): Promise<JobRecord>;
  /** Submits a job and claims it. */
  start(req?: Partial<SubmitRequest>, opts?: { worker?: string; lease?: number }): Promise<Claim>;
  /** Claims whatever is next, failing the test when nothing is claimable. */
  claim(worker?: string, lease?: number): Promise<Claim>;
  /** Waits until the job's lease is over by the database's clock, never this process's. */
  leaseEnds(jobId: string): Promise<void>;
  job(jobId: string): Promise<JobRecord>;
  sql<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<T[]>;
}

/**
 * Real Postgres in a schema of its own, dropped afterwards. Test files run in parallel processes and
 * `claim` takes any job it can see, so sharing tables would let them steal each other's work.
 */
export async function testCore(): Promise<TestCore> {
  const schema = `bp_core_test_${randomBytes(6).toString('hex')}`;
  const admin = createPool();
  await query(admin, `create schema ${schema}`);

  const scoped = new URL(process.env.DATABASE_URL!);
  scoped.searchParams.set('options', `-c search_path=${schema}`);
  const url = scoped.toString();
  const pool = createPool(url);
  await migrate(pool);

  after(async () => {
    await closePool(pool);
    await query(admin, `drop schema ${schema} cascade`);
    await closePool(admin);
  });
  beforeEach(async () => {
    await query(pool, 'truncate bp_jobs, bp_limits cascade');
  });

  const store = createJobStore(pool);
  const core: TestCore = {
    pool,
    url,
    store,
    effects: createEffectStore(pool),
    async submit(req = {}) {
      return (await store.submit({ adapter: 'echo', payload: {}, ...req })).job;
    },
    async start(req = {}, { worker = 'w1', lease = 30 } = {}) {
      const job = await core.submit(req);
      const claim = await core.claim(worker, lease);
      assert.equal(claim.job.job_id, job.job_id);
      return claim;
    },
    async claim(worker = 'w1', lease = 30) {
      const claim = await store.claim(worker, lease);
      assert.ok(claim, 'nothing was claimable');
      return claim;
    },
    async leaseEnds(jobId) {
      await query(
        pool,
        `select pg_sleep(greatest(0, extract(epoch from lease_until - clock_timestamp()))::float8 + 0.01)
           from bp_jobs where job_id = $1`,
        [jobId],
      );
    },
    async job(jobId) {
      const job = await store.getJob(jobId);
      assert.ok(job);
      return job;
    },
    async sql<T>(text: string, values?: unknown[]) {
      return (await query<T>(pool, text, values)).rows;
    },
  };
  return core;
}

export const FENCED_OUT = { ok: false, reason: 'fenced_out' };

export function value<T>(result: FencedResult<T>): T {
  assert.ok(result.ok, 'the write was fenced out');
  return result.value;
}
