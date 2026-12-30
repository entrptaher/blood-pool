import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { sweep } from '../../sweeper.js';
import { fixtures } from './fixtures.js';

const db = await fixtures();
const NONE = { scanned: 0, released: 0, failed: 0 };

const row = async (id: string) => (await db.sql('select * from bp_jobs where job_id = $1', [id]))[0]!;

/** Fails instead of hanging when `work` waits for a lock. */
async function promptly<T>(work: Promise<T>, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} blocked`)), 5000);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

test('sweeper fails a job at max_attempts and leaves a retryable one claimable', async () => {
  const last = await db.job({ attempts: 3, maxAttempts: 3 });
  const over = await db.job({ attempts: 4, maxAttempts: 3 });
  const retry = await db.job({ attempts: 2, maxAttempts: 3 });

  assert.deepEqual(await sweep(db.pool), { scanned: 3, released: 1, failed: 2 });

  for (const id of [last, over]) {
    const job = await row(id);
    assert.equal(job.state, 'failed');
    assert.match(job.terminal_reason, /lease expired/);
    assert.equal(job.lease_owner, null);
    assert.equal(job.lease_until, null);
  }
  const pending = await row(retry);
  assert.equal(pending.state, 'pending');
  assert.equal(pending.attempts, 2, 'the expired attempt stays counted');
  assert.equal(pending.terminal_reason, null);
  assert.equal(pending.lease_owner, null);

  const claimed = await db.claim('w2');
  assert.equal(claimed?.job_id, retry);
  assert.equal(claimed?.attempts, 3);
  assert.equal(await db.claim('w3'), undefined);
});

test('sweeper ends the attempt row and appends an event for every job it processes', async () => {
  const retry = await db.job({ attempts: 1 });
  const last = await db.job({ attempts: 3 });
  await db.sql(
    `insert into bp_attempts (job_id, generation, worker_id, ended_at, outcome)
     values ($1, 0, 'w0', now() - interval '2 hours', 'failed')`,
    [retry],
  );

  await sweep(db.pool);

  for (const [id, state] of [[retry, 'pending'], [last, 'failed']] as const) {
    const [attempt] = await db.sql(
      `select a.outcome, a.detail, a.ended_at = j.updated_at as ended
         from bp_attempts a join bp_jobs j using (job_id) where job_id = $1 and generation = 1`,
      [id],
    );
    assert.equal(attempt!.ended, true);
    assert.equal(attempt!.outcome, 'lease_expired');
    assert.ok('code_version' in attempt!.detail, 'existing attempt detail is kept');

    const events = await db.sql(
      `select v.kind, v.detail, v.at = j.updated_at as same_time from bp_events v join bp_jobs j using (job_id)
        where job_id = $1`,
      [id],
    );
    assert.equal(events.length, 1);
    assert.equal(events[0]!.kind, 'lease_expired');
    assert.equal(events[0]!.same_time, true);
    assert.equal(events[0]!.detail.state, state);
    assert.equal(events[0]!.detail.generation, 1);
    assert.equal(events[0]!.detail.worker_id, 'w1');
  }
  const [earlier] = await db.sql('select outcome from bp_attempts where job_id = $1 and generation = 0', [retry]);
  assert.equal(earlier!.outcome, 'failed');
});

test('sweeper never touches a held job or a job with a live lease', async () => {
  const untouched = [
    await db.job({ state: 'held', attempts: 1, lease: -60 }),
    await db.job({ state: 'held', attempts: 3, lease: -60 }),
    await db.job({ state: 'held', lease: null }),
    await db.job({ attempts: 1, lease: 600 }),
    await db.job({ attempts: 3, lease: 600 }),
    await db.job({ state: 'cancelled', lease: -60 }),
    await db.job({ state: 'pending', lease: null }),
  ];
  await db.effect(untouched[0]!, 'mail', 'unknown');
  const before = await Promise.all(untouched.map((id) => db.snapshot(id)));
  const expired = await db.job();

  assert.deepEqual(await sweep(db.pool), { scanned: 1, released: 1, failed: 0 });
  assert.equal((await row(expired)).state, 'pending');
  assert.deepEqual(await Promise.all(untouched.map((id) => db.snapshot(id))), before);
});

test('two concurrent sweepers do not double-process a job', async () => {
  const ids: string[] = [];
  for (let i = 0; i < 6; i += 1) ids.push(await db.job({ attempts: i % 2 ? 3 : 1, lease: -100 + i }));

  // Stall both sweeps while they write events, so their row locks are provably held at once.
  const gate = randomInt(1, 2 ** 31);
  await db.sql(`create function gate() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock_shared(${gate}); return new; end $$`);
  await db.sql('create trigger gate before insert on bp_events for each row execute function gate()');
  const holder = await db.pool.connect();
  const waiting = async (count: number) => {
    for (let i = 0; i < 250; i += 1) {
      const [r] = await db.sql(
        `select count(*)::int as n from pg_locks
          where locktype = 'advisory' and objid = $1 and not granted and database = (select oid from pg_database where datname = current_database())`,
        [gate],
      );
      if (r!.n >= count) return;
      await sleep(20);
    }
    assert.fail(`expected ${count} sweeps in progress at once`);
  };
  const sweeps: Array<ReturnType<typeof sweep>> = [];
  try {
    await holder.query('select pg_advisory_lock($1)', [gate]);
    sweeps.push(sweep(db.pool, { limit: 4 }));
    await waiting(1);
    sweeps.push(sweep(db.pool, { limit: 4 }));
    await waiting(2);
  } finally {
    await holder.query('select pg_advisory_unlock_all()');
    holder.release();
    await Promise.allSettled(sweeps);
    await db.sql('drop trigger gate on bp_events; drop function gate()');
  }

  const [first, second] = await Promise.all(sweeps);
  assert.deepEqual(first, { scanned: 4, released: 2, failed: 2 });
  assert.deepEqual(second, { scanned: 2, released: 1, failed: 1 });
  const events = await db.sql('select job_id, count(*)::int as n from bp_events group by job_id');
  assert.equal(events.length, ids.length);
  assert.ok(events.every((e) => e.n === 1));

  for (let i = 0; i < 20; i += 1) await db.job();
  const results = await Promise.all([sweep(db.pool), sweep(db.pool), sweep(db.pool)]);
  assert.equal(results.reduce((sum, r) => sum + r.released, 0), 20);
  const [total] = await db.sql('select count(*)::int as n, count(distinct job_id)::int as d from bp_events');
  assert.deepEqual(total, { n: 26, d: 26 });
});

test('sweeper skips a locked job, leaves a reclaimed job alone and holds no lock afterwards', async () => {
  const reclaimed = await db.job();
  assert.equal((await db.claim('w2'))?.job_id, reclaimed);
  const before = await db.snapshot(reclaimed);
  const locked = await db.job();
  const free = await db.job();

  const holder = await db.pool.connect();
  try {
    await holder.query('begin');
    await holder.query('select 1 from bp_jobs where job_id = $1 for update', [locked]);
    assert.deepEqual(await promptly(sweep(db.pool), 'sweep'), { scanned: 1, released: 1, failed: 0 });
    await holder.query('rollback');
    await holder.query('begin');
    const { rowCount } = await holder.query('select 1 from bp_jobs where job_id = $1 for update nowait', [free]);
    assert.equal(rowCount, 1);
    await holder.query('select 1 from bp_attempts where job_id = $1 for update nowait', [free]);
  } finally {
    await holder.query('rollback');
    holder.release();
  }
  assert.equal((await row(locked)).state, 'running');
  assert.deepEqual(await db.snapshot(reclaimed), before);
});

test('sweeper judges expiry by database time when the process clock is wrong', async (t) => {
  const live = await db.job({ lease: 3600 });
  const expired = await db.job({ lease: -60 });
  const real = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: real - 86_400_000 });
  try {
    assert.deepEqual(await sweep(db.pool), { scanned: 1, released: 1, failed: 0 });
    t.mock.timers.setTime(real + 86_400_000);
    assert.deepEqual(await sweep(db.pool), NONE);
  } finally {
    t.mock.timers.reset();
  }
  assert.equal((await row(expired)).state, 'pending');
  assert.equal((await row(live)).state, 'running');
});

test('sweeper honours limit, oldest expiry first, and rejects an invalid limit', async () => {
  const newer = await db.job({ lease: -10 });
  const older = await db.job({ lease: -100 });
  assert.deepEqual(await sweep(db.pool, { limit: 0 }), NONE);
  assert.deepEqual(await sweep(db.pool, { limit: 1 }), { scanned: 1, released: 1, failed: 0 });
  assert.equal((await row(older)).state, 'pending');
  assert.equal((await row(newer)).state, 'running');
  await assert.rejects(sweep(db.pool, { limit: -1 }), { code: 'bad_request' });
});

test('sweeper parks an exhausted job with an unknown effect for an operator', async () => {
  const id = await db.job({ attempts: 3 });
  await db.effect(id, 'mail', 'unknown');
  assert.deepEqual(await sweep(db.pool), { scanned: 1, released: 0, failed: 0 });
  assert.equal((await row(id)).state, 'held');
  const before = await db.snapshot(id);
  assert.deepEqual(await sweep(db.pool), NONE);
  assert.deepEqual(await db.snapshot(id), before);
});
