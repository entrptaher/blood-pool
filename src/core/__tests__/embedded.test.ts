import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Claim, DestinationDriver } from '../../contract.js';
import { createEmbeddedPool } from '../../db/embedded.js';
import { migrate } from '../../db/migrate.js';
import { query, withTransaction } from '../../db/pool.js';
import { createEffectEngine } from '../../effects/engine.js';
import { createEffectStore, createJobStore } from '../store.js';
import { FENCED_OUT, value } from './helpers.js';

test('PGlite memory isolates rolled-back writes and preserves independent batch results', async t => {
  const pool = await createEmbeddedPool();
  t.after(async () => { await pool.end(); });
  await migrate(pool);

  // Queue an unrelated write while the single connection is in a transaction.
  // It must survive rollback, and awaiting it inside the transaction would deadlock.
  let independent: Promise<unknown> | undefined;
  await assert.rejects(withTransaction(pool, async tx => {
    await tx.query("insert into bp_limits(scope) values ('rollback')");
    independent = query(pool, "insert into bp_limits(scope) values ('independent')");
    await tx.query('select 1');
    throw new Error('abort this transaction');
  }), /abort this transaction/);
  await independent;
  assert.deepEqual((await query(pool, 'select scope from bp_limits')).rows, [{ scope: 'independent' }]);

  const store = createJobStore(pool);
  await Promise.all([0, 1, 2].map(i => store.submit({ adapter: 'echo', payload: { i } })));
  const groups = await Promise.all(['a', 'b'].map(worker => store.claimMany(worker, 30, 2)));
  const claims = groups.flat();
  assert.equal(claims.length, 3);
  assert.equal(new Set(claims.map(c => c.job.job_id)).size, 3);
  assert(groups.every(g => g.length <= 2));
  const [old, ...live] = claims;
  assert(old);
  value(await store.release(old, 'handoff'));
  const fresh = await store.claim('replacement', 30);
  assert(fresh && fresh.job.job_id === old.job.job_id);
  const entries = claims.map(claim => ({ claim, result: claim.job.payload }));
  const results = await store.completeMany(entries);
  assert.deepEqual(results[0], FENCED_OUT);
  assert.deepEqual(results.slice(1).map(r => value(r).result), live.map(c => c.job.payload));
  assert.equal(value(await store.complete(fresh, 'done')).state, 'completed');
  assert.equal((await store.listJobs({ state: 'completed' })).length, 3);
});

test('PGlite disk reopens with the same submission, saved progress and delivery receipt', async t => {
  const root = await mkdtemp(join(tmpdir(), 'bp-embedded-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'queue');
  const request = { adapter: 'report', submission_key: 'report-42', payload: { id: 42 } };
  const receipt = { delivery: 1 };
  const calls: string[] = [];
  const driver: DestinationDriver = {
    id: 'webhook', capabilities: { query: true, dedupe: false },
    async send(key) {
      calls.push('send ' + key);
      return { outcome: 'unknown', reason: 'reply lost' };
    },
    async query(key) {
      calls.push('query ' + key);
      return { found: true, receipt };
    },
  };
  const effect = { destination: driver.id, effect_key: 'report-42:1:webhook', step_ordinal: 1, request: request.payload };
  const confirmed = { status: 'confirmed', receipt, attempts: 1 };

  async function open() {
    const pool = await createEmbeddedPool(directory);
    const store = createJobStore(pool);
    const engine = createEffectEngine({ store: createEffectStore(pool), jobStore: store, drivers: [driver] });
    return { pool, store, engine };
  }

  let old: Claim;
  const first = await open();
  try {
    await migrate(first.pool);
    assert.equal((await first.pool.query('show fsync')).rows[0]?.fsync, 'on');
    await assert.rejects(createEmbeddedPool(directory), 'a second owner must not open this directory');
    assert.equal((await first.store.submit(request)).status, 'created');
    const claim = await first.store.claim('original', 30);
    assert(claim);
    old = claim;
    value(await first.store.stepStart(old, { ordinal: 0, name: 'prepare' }));
    value(await first.store.stepComplete(old, 0, request.payload));
    value(await first.store.stepStart(old, { ordinal: 1, name: 'send' }));
    assert.deepEqual(value(await first.engine.perform(old, effect)), confirmed);
    // Stop between recording delivery and finishing the step.
  } finally {
    await first.pool.end();
  }

  const second = await open();
  try {
    await migrate(second.pool);
    const { pool, store, engine } = second;
    const duplicate = await store.submit(request);
    assert.equal(duplicate.status, 'duplicate');
    assert.equal(duplicate.job.job_id, old.job.job_id);
    assert.equal((await store.submit({ ...request, payload: { id: 43 } })).status, 'conflict');
    assert.equal((await store.getJob(old.job.job_id))?.state, 'running');
    // Expire the persisted lease by database time without relying on WASM startup speed.
    await query(pool, "update bp_jobs set lease_until = now() - interval '1 second' where job_id = $1", [old.job.job_id]);
    const next = await store.claim('replacement', 30);
    assert(next && next.generation === old.generation + 1);
    assert.equal(next.resume_step, 1);
    assert.deepEqual((await store.listSteps(next.job.job_id))[0]?.output, request.payload);
    assert.deepEqual(await store.complete(old, 'stale'), FENCED_OUT);
    assert.deepEqual(value(await engine.perform(next, effect)), confirmed);
    assert.deepEqual(calls, ['send ' + effect.effect_key, 'query ' + effect.effect_key]);
    value(await store.stepComplete(next, 1, receipt));
    assert.deepEqual(value(await store.complete(next, receipt)).result, receipt);
    assert.equal((await store.getJob(next.job.job_id))?.state, 'completed');
  } finally {
    await second.pool.end();
  }
});
