import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createJobStore } from '../store.js';
import { FENCED_OUT, testCore } from './helpers.js';

const core = await testCore();
const store = createJobStore(core.pool);

test('batch claims are disjoint, bounded and respect the filter', async () => {
  await assert.rejects(store.claimMany('a', 30, 0), /invalid batch/);
  await core.submit({ adapter: 'other' });
  for (let i = 0; i < 9; i++) await core.submit({ payload: { i } });
  const groups = await Promise.all(['a', 'b'].map(w => store.claimMany(w, 30, 5, { adapters: ['echo'] })));
  const claims = groups.flat();
  assert.equal(new Set(claims.map(c => c.job.job_id)).size, 9);
  assert.equal(claims.length, 9);
  assert(groups.every(g => g.length <= 5));
  assert(claims.every(c => c.job.adapter === 'echo' && c.attempt === 1));
  assert.equal((await core.claim()).job.adapter, 'other');
  assert.deepEqual(await store.claimMany('c', 30, 5), []);
  assert.deepEqual(await store.completeMany([]), []);
});

test('batch results keep their order, reject duplicates and independently fence stale owners', async () => {
  const a = await core.start();
  const b = await core.start();
  const old = await core.start({}, { lease: 0.1 });
  await core.leaseEnds(old.job.job_id);
  const [fresh] = await store.claimMany('new', 30, 3);
  assert(fresh && fresh.generation === old.generation + 1);
  const entry = { claim: a, result: { x: 'ok' } };
  await assert.rejects(store.completeMany([entry, entry]), /duplicate/);
  const results = await store.completeMany([
    { claim: b, result: null }, { claim: old, result: 'bad' }, entry,
  ]);
  assert.deepEqual(results[1], FENCED_OUT);
  assert.deepEqual(results[0], { ok: true, value: await core.job(b.job.job_id) });
  assert.deepEqual(results[2], { ok: true, value: await core.job(a.job.job_id) });
  assert.equal((await core.job(old.job.job_id)).state, 'running');
  assert.deepEqual((await core.job(a.job.job_id)).result, entry.result);
  assert.deepEqual(await store.completeMany([entry]), [FENCED_OUT]);
  assert.equal((await store.completeMany([{ claim: fresh, result: 42 }]))[0]?.ok, true);
  const rows = await core.sql("select outcome from bp_attempts where ended_at is not null order by outcome");
  assert.deepEqual(rows.map(r => r.outcome), ['completed', 'completed', 'completed', 'lease_expired']);
  assert.equal((await core.sql("select * from bp_events where kind = 'completed'")).length, 3);
});
