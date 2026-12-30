import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { testCore, value } from './helpers.js';

const core = await testCore();
const { store } = core;

test('a claim grants a fresh generation, a lease set by the database and an attempt row', async () => {
  const job = await core.submit({ tenant: 'acme', payload: { n: 1 }, code_version: 'v1' });
  const claim = await core.claim('w1', 30);

  assert.equal(claim.job.job_id, job.job_id);
  assert.equal(claim.job.state, 'running');
  assert.equal(claim.worker_id, 'w1');
  assert.equal(claim.generation, 1);
  assert.equal(claim.attempt, 1);
  assert.equal(claim.resume_step, 0);
  assert.equal(claim.lease_until, claim.job.lease_until);
  assert.deepEqual(await core.job(job.job_id), claim.job);

  const [lease] = await core.sql<{ seconds: number }>(
    'select extract(epoch from lease_until - updated_at)::float8 as seconds from bp_jobs',
  );
  assert.equal(lease?.seconds, 30);
  const attempts = await core.sql('select generation, worker_id, ended_at, outcome, detail from bp_attempts');
  assert.deepEqual(attempts, [
    { generation: '1', worker_id: 'w1', ended_at: null, outcome: null, detail: { code_version: 'v1' } },
  ]);
  assert.equal(await store.claim('w2', 30), null, 'a live lease is exclusive');
});

test('an expired lease is claimable by a second worker while the first is still alive', async () => {
  const first = await core.start({}, { worker: 'w1', lease: 0.3 });
  assert.equal(await store.claim('w2', 30), null, 'not before the lease ends');
  await core.leaseEnds(first.job.job_id);

  const second = await core.claim('w2');
  assert.equal(second.job.job_id, first.job.job_id);
  assert.equal(second.generation, 2);
  assert.equal(second.attempt, 2);

  const attempts = await core.sql(
    'select worker_id, outcome, ended_at is not null as ended from bp_attempts order by generation',
  );
  assert.deepEqual(attempts, [
    { worker_id: 'w1', outcome: 'lease_expired', ended: true },
    { worker_id: 'w2', outcome: null, ended: false },
  ]);
  const kinds = (await store.listEvents(first.job.job_id)).map((event) => event.kind);
  assert.deepEqual(kinds, ['submitted', 'claimed', 'lease_expired', 'claimed']);
});

test('a renewed lease outlives the original one', async () => {
  const claim = await core.start({}, { lease: 0.3 });
  const renewed = value(await store.renew(claim, 30));
  assert.ok(renewed.lease_until > claim.lease_until);
  assert.equal(renewed.generation, claim.generation);
  await delay(400);
  assert.equal(await store.claim('w2', 30), null);
  value(await store.complete(claim, null));
});

test('claiming holds no lock: another connection updates the claimed row without waiting', async () => {
  const claim = await core.start();
  const other = await core.pool.connect();
  try {
    await other.query(`set statement_timeout = '500ms'`);
    const updated = await other.query('update bp_jobs set priority = 9 where job_id = $1', [claim.job.job_id]);
    assert.equal(updated.rowCount, 1);
  } finally {
    other.release(true);
  }
});

test('claims go by priority, then run_after, then age, and never before run_after', async () => {
  const at = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
  const young = await core.submit({ run_after: at(-60) });
  const later = await core.submit({ run_after: at(-30) });
  const urgent = await core.submit({ priority: 5, run_after: at(-1) });
  const older = await core.submit({ run_after: at(-60) });
  await core.submit({ priority: 9, run_after: at(3600) });
  await core.sql('update bp_jobs set run_after = $2 where job_id = $1', [older.job_id, young.run_after]);
  await core.sql(`update bp_jobs set created_at = now() - interval '1 day' where job_id = $1`, [older.job_id]);

  const order = [];
  for (let claim = await store.claim('w1', 30); claim; claim = await store.claim('w1', 30)) {
    order.push(claim.job.job_id);
  }
  assert.deepEqual(order, [urgent, older, young, later].map((job) => job.job_id));
});

test('a claim can be restricted to adapters and to a tenant', async () => {
  const echo = await core.submit({ adapter: 'echo', tenant: 'a' });
  const report = await core.submit({ adapter: 'report', tenant: 'b' });
  assert.equal(await store.claim('w1', 30, { adapters: [] }), null);
  assert.equal(await store.claim('w1', 30, { adapters: ['report'], tenant: 'a' }), null);
  assert.equal((await store.claim('w1', 30, { adapters: ['report', 'other'] }))?.job.job_id, report.job_id);
  assert.equal((await store.claim('w1', 30, { tenant: 'a' }))?.job.job_id, echo.job_id);
});

test('concurrent workers never claim the same job', async () => {
  const jobs = 40;
  for (let n = 0; n < jobs; n += 1) await core.submit();
  const claimed: string[] = [];
  await Promise.all(
    Array.from({ length: 8 }, async (_, worker) => {
      while (claimed.length < jobs) {
        const claim = await store.claim(`w${worker}`, 30);
        if (claim) claimed.push(claim.job.job_id);
        else await delay(2);
      }
    }),
  );
  assert.equal(new Set(claimed).size, jobs);
  assert.equal(claimed.length, jobs);
  const [{ attempts }] = await core.sql<{ attempts: number }>('select count(*)::int as attempts from bp_attempts') as [{ attempts: number }];
  assert.equal(attempts, jobs);
});

test('a job at max_attempts is not claimable, whether pending or expired', async () => {
  const job = await core.submit({ max_attempts: 2 });
  await core.sql('update bp_jobs set attempts = 2');
  assert.equal(await store.claim('w1', 30), null);
  await core.sql(`update bp_jobs set state = 'running', lease_owner = 'w0', lease_until = now() - interval '1 minute'`);
  assert.equal(await store.claim('w1', 30), null);
  assert.deepEqual((await store.listExpiredLeases(10)).map((expired) => expired.job_id), [job.job_id]);
  await core.sql('update bp_jobs set attempts = 1');
  assert.equal((await core.claim()).attempt, 2);
});

test('only pending and expired running jobs are claimable', async () => {
  const job = await core.submit();
  for (const state of ['held', 'completed', 'failed', 'cancelled']) {
    // Even with every other condition of a claim met.
    await core.sql(
      `update bp_jobs set state = $1, lease_owner = 'w0', lease_until = now() - interval '1 minute',
                          run_after = now() - interval '1 minute'`,
      [state],
    );
    assert.equal(await store.claim('w1', 30), null, state);
  }
  assert.equal((await core.job(job.job_id)).attempts, 0);
});

test('a generation too large for a JS number is refused, never rounded', async () => {
  const job = await core.submit();
  await core.sql('update bp_jobs set lease_generation = 9007199254740991');
  assert.equal((await core.job(job.job_id)).lease_generation, Number.MAX_SAFE_INTEGER);
  await core.sql('update bp_jobs set lease_generation = 9007199254740993');
  await assert.rejects(store.getJob(job.job_id), RangeError);
});

test('a lease must be a positive number of seconds', async () => {
  const claim = await core.start();
  for (const seconds of [0, -1, NaN, Infinity]) {
    await assert.rejects(store.claim('w1', seconds), { name: 'StoreError', code: 'bad_request' });
    await assert.rejects(store.renew(claim, seconds), { name: 'StoreError', code: 'bad_request' });
  }
});
