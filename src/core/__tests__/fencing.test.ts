import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { Claim, FencedResult } from '../../contract.js';
import type { Pool } from '../../db/pool.js';
import { createEffectStore, createJobStore } from '../store.js';
import { FENCED_OUT, testCore, value } from './helpers.js';

const core = await testCore();
const { store, effects } = core;

type Stores = Pick<typeof core, 'store' | 'effects'>;

/** Every way an attempt can write. `prepare` leaves the step and the effect they refer to. */
const writes: Record<string, (claim: Claim, on: Stores) => Promise<FencedResult<unknown>>> = {
  renew: (claim, on) => on.store.renew(claim, 60),
  stepStart: (claim, on) => on.store.stepStart(claim, { ordinal: 1, name: 'late' }),
  stepComplete: (claim, on) => on.store.stepComplete(claim, 0, { late: true }),
  recordArtifact: (claim, on) => on.store.recordArtifact(claim, { uri: 'file:///late' }),
  event: (claim, on) => on.store.event(claim, claim.job.job_id, 'late'),
  beginEffect: (claim, on) =>
    on.effects.beginEffect(claim, { effect_key: 'late', destination: 'mail', request: {} }),
  recordAttempt: (claim, on) =>
    on.effects.recordAttempt(claim, 'known', { outcome: 'accepted', receipt: { late: true } }),
  complete: (claim, on) => on.store.complete(claim, { late: true }),
  fail: (claim, on) => on.store.fail(claim, 'late'),
  hold: (claim, on) => on.store.hold(claim, 'late'),
  release: (claim, on) => on.store.release(claim, 'late'),
};

async function prepare(claim: Claim): Promise<void> {
  value(await store.stepStart(claim, { ordinal: 0, name: 'fetch' }));
  value(await effects.beginEffect(claim, { effect_key: 'known', destination: 'mail', request: {} }));
}

/** Everything the store has written, apart from the evidence kept about a fenced-out outcome. */
async function snapshot(): Promise<unknown> {
  const tables = ['bp_jobs', 'bp_steps', 'bp_effects', 'bp_attempts', 'bp_artifacts', 'bp_events'];
  const contents: Record<string, unknown> = {};
  for (const table of tables) {
    const evidence = table === 'bp_events' ? `where kind <> 'effect_outcome_fenced_out'` : '';
    contents[table] = await core.sql(`select to_jsonb(t) as row from ${table} t ${evidence} order by to_jsonb(t)::text`);
  }
  return contents;
}

async function assertEveryWriteIsFencedOut(claim: Claim): Promise<void> {
  const before = await snapshot();
  for (const [name, write] of Object.entries(writes)) {
    assert.deepEqual(await write(claim, core), FENCED_OUT, name);
  }
  assert.deepEqual(await snapshot(), before, 'a fenced-out write changed something');
}

test('a write from a stale generation is fenced out', async () => {
  const first = await core.start({}, { worker: 'w1', lease: 0.3 });
  await prepare(first);
  await core.leaseEnds(first.job.job_id);
  const second = await core.claim('w2');
  assert.equal(second.job.job_id, first.job.job_id);
  assert.equal(second.generation, first.generation + 1);

  assert.deepEqual(await store.complete(first, { from: 'w1' }), FENCED_OUT);
  assert.deepEqual(await store.stepComplete(first, 0, { from: 'w1' }), FENCED_OUT);
  assert.deepEqual(await store.renew(first, 30), FENCED_OUT);
  await assertEveryWriteIsFencedOut(first);

  // The new owner is unaffected and its result is the one that counts.
  value(await store.stepComplete(second, 0, { from: 'w2' }));
  assert.deepEqual(value(await store.complete(second, { from: 'w2' })).result, { from: 'w2' });
});

test('an older generation of the same worker is fenced out', async () => {
  const first = await core.start({}, { worker: 'w1', lease: 0.3 });
  await prepare(first);
  await core.leaseEnds(first.job.job_id);
  const second = await core.claim('w1');
  assert.equal(second.worker_id, first.worker_id);
  await assertEveryWriteIsFencedOut(first);
});

test('another worker quoting the live generation is fenced out', async () => {
  const claim = await core.start();
  await prepare(claim);
  await assertEveryWriteIsFencedOut({ ...claim, worker_id: 'intruder' });
  value(await store.renew(claim, 30));
});

test('an expired lease fences its owner out even when nobody has taken over', async () => {
  const claim = await core.start({}, { lease: 0.3 });
  await prepare(claim);
  await core.leaseEnds(claim.job.job_id);
  await assertEveryWriteIsFencedOut(claim);
});

for (const end of ['complete', 'fail', 'hold', 'release'] as const) {
  test(`an attempt that ended with ${end} cannot write again`, async () => {
    const claim = await core.start();
    await prepare(claim);
    value(await writes[end]!(claim, core));
    await assertEveryWriteIsFencedOut(claim);
  });
}

test('an attempt whose job an operator cancelled is fenced out while its lease is still running', async () => {
  const claim = await core.start();
  await prepare(claim);
  await core.sql(`update bp_jobs set state = 'cancelled' where job_id = $1`, [claim.job.job_id]);
  await assertEveryWriteIsFencedOut(claim);
});

test('a write already in flight when the lease ends delays the takeover instead of landing after it', async () => {
  const first = await core.start({}, { worker: 'w1', lease: 1 });
  await prepare(first);
  const jobId = first.job.job_id;

  // Block the write on the step row, after it has checked who owns the job.
  const blocker = await core.pool.connect();
  await blocker.query('begin');
  const { rows: [{ pid }] } = await blocker.query('select pg_backend_pid() as pid');
  await blocker.query('select 1 from bp_steps where job_id = $1 for update', [jobId]);
  const inFlight = store.stepComplete(first, 0, { from: 'w1' });
  while ((await core.sql('select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))', [pid])).length === 0) {
    await delay(5);
  }

  await core.leaseEnds(jobId);
  const takeover = await store.claim('w2', 30);
  await blocker.query('commit');
  blocker.release();
  const write = await inFlight;

  assert.ok(!(takeover && write.ok), 'a stale write landed after another worker had taken over');
  assert.equal(takeover, null);
  const next = await core.claim('w2');
  assert.equal(next.resume_step, 1, 'the new owner sees the step that made it in time');
});

test('a live but frozen worker does not block a takeover, and is fenced out when it thaws', async (t) => {
  const job = await core.submit();
  const child = fork(fileURLToPath(new URL('./stalled-worker.js', import.meta.url)), ['0.5'], {
    env: { ...process.env, DATABASE_URL: core.url },
    execArgv: [],
  });
  t.after(() => child.kill('SIGKILL'));
  const [{ generation }] = await once(child, 'message');
  child.kill('SIGSTOP');

  await core.leaseEnds(job.job_id);
  const takeover = await core.claim('rescuer');
  assert.equal(takeover.job.job_id, job.job_id);
  assert.equal(takeover.generation, generation + 1);
  assert.equal(child.exitCode, null, 'the first worker is still alive');
  value(await store.stepStart(takeover, { ordinal: 0, name: 'fetch' }));

  child.send('go on');
  child.kill('SIGCONT');
  const [results] = await once(child, 'message');
  assert.deepEqual(results, { renew: FENCED_OUT, stepComplete: FENCED_OUT, complete: FENCED_OUT });
  assert.equal((await core.job(job.job_id)).lease_owner, 'rescuer');
});

test('no write for an attempt drives a transaction from the worker process', async () => {
  // A begin/commit pair would leave the job locked if the worker froze between the two.
  const statements: string[] = [];
  const recording = new Proxy(core.pool, {
    get(pool, property) {
      if (property === 'connect') return () => assert.fail('a connection was checked out');
      if (property !== 'query') return Reflect.get(pool, property);
      return (text: string, values: unknown[]) => {
        statements.push(text);
        return pool.query(text, values);
      };
    },
  }) as Pool;
  const on: Stores = { store: createJobStore(recording), effects: createEffectStore(recording) };

  for (const [name, write] of Object.entries(writes)) {
    await core.submit();
    statements.length = 0;
    const claim = await on.store.claim('w1', 30);
    assert.ok(claim);
    assert.equal(statements.length, 1, 'claim is one statement');
    await store.stepStart(claim, { ordinal: 0, name: 'fetch' });
    await core.sql(
      `insert into bp_effects (effect_key, job_id, destination, request) values ('known', $1, 'mail', '{}')`,
      [claim.job.job_id],
    );
    statements.length = 0;
    value(await write(claim, on));
    assert.equal(statements.length, 1, `${name} is one statement`);
    await core.sql('delete from bp_jobs');
  }
});
