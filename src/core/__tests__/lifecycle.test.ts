import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testCore, value } from './helpers.js';

const core = await testCore();
const { store, effects } = core;

const attemptRows = () =>
  core.sql('select outcome, detail, ended_at is not null as ended from bp_attempts order by generation');

test('complete stores the result and ends the attempt', async () => {
  const claim = await core.start();
  const job = value(await store.complete(claim, { answer: 42 }));
  assert.equal(job.state, 'completed');
  assert.deepEqual(job.result, { answer: 42 });
  assert.equal(job.lease_owner, null);
  assert.equal(job.lease_until, null);
  assert.deepEqual(await attemptRows(), [{ outcome: 'completed', detail: { code_version: null }, ended: true }]);

  const events = await store.listEvents(job.job_id);
  assert.deepEqual(events.map((event) => event.kind), ['submitted', 'claimed', 'completed']);
  assert.deepEqual(events[2]!.detail, { state: 'completed', generation: 1, worker_id: 'w1' });
  assert.equal(typeof events[2]!.event_id, 'number');
  assert.deepEqual((await store.listEvents(job.job_id, 2)).map((event) => event.kind), ['claimed', 'completed']);
});

test('fail retries until max_attempts and then makes the job terminal', async () => {
  const claim = await core.start({ max_attempts: 2 });
  const retried = value(await store.fail(claim, 'exit 1'));
  assert.equal(retried.state, 'pending');
  assert.equal(retried.attempts, 1);
  assert.equal(retried.terminal_reason, null);

  const last = await core.claim();
  assert.equal(last.attempt, 2);
  const failed = value(await store.fail(last, 'exit 1 again'));
  assert.equal(failed.state, 'failed');
  assert.equal(failed.terminal_reason, 'exit 1 again');
  assert.equal(await store.claim('w1', 30), null);
  assert.deepEqual(await attemptRows(), [
    { outcome: 'failed', detail: { code_version: null, reason: 'exit 1' }, ended: true },
    { outcome: 'failed', detail: { code_version: null, reason: 'exit 1 again' }, ended: true },
  ]);
});

test('fail can refuse a retry or postpone it', async () => {
  const terminal = value(await store.fail(await core.start(), 'bad input', { retry: false }));
  assert.equal(terminal.state, 'failed');
  assert.equal(terminal.attempts, 1);

  const later = new Date(Date.now() + 3_600_000).toISOString();
  const postponed = value(await store.fail(await core.start(), 'busy', { run_after: later }));
  assert.equal(postponed.state, 'pending');
  assert.equal(Date.parse(postponed.run_after), Date.parse(later));
  assert.equal(await store.claim('w1', 30), null);
});

test('a failed job never buries an effect whose outcome is still unknown', async () => {
  const claim = await core.start({ max_attempts: 1 });
  value(await effects.beginEffect(claim, { effect_key: 'e1', destination: 'mail', request: {} }));
  value(await effects.recordAttempt(claim, 'e1', { outcome: 'unknown', error: 'timeout' }));
  // The worker lost its database connection before it could hold the job, and now reports the exit.
  const job = value(await store.fail(claim, 'exit 1', { retry: false }));
  assert.equal(job.state, 'held');
  assert.equal(job.terminal_reason, 'exit 1');
  assert.deepEqual((await effects.listHeldEffects(10)).map((held) => held.effect.effect_key), ['e1']);
});

test('hold parks the job with its reason, outside the reach of any claim', async () => {
  const claim = await core.start();
  const job = value(await store.hold(claim, 'ack lost'));
  assert.equal(job.state, 'held');
  assert.equal(job.terminal_reason, 'ack lost');
  assert.equal(job.lease_owner, null);
  assert.equal(await store.claim('w2', 30), null);
  assert.deepEqual(await attemptRows(), [
    { outcome: 'held', detail: { code_version: null, reason: 'ack lost' }, ended: true },
  ]);
});

test('release gives the attempt back, however often the job is declined', async () => {
  const { job_id } = await core.submit({ max_attempts: 1 });
  for (let round = 1; round <= 3; round += 1) {
    const claim = await core.claim();
    assert.equal(claim.attempt, 1);
    assert.equal(claim.generation, round);
    const released = value(await store.release(claim, 'tenant_concurrency'));
    assert.equal(released.state, 'pending');
    assert.equal(released.attempts, 0);
    assert.equal(released.lease_owner, null);
  }
  assert.deepEqual((await attemptRows()).map((row) => row.outcome), ['released', 'released', 'released']);
  assert.equal((await store.listEvents(job_id)).at(-1)?.kind, 'released');
});

test('a released or retried job queues behind the jobs that were already waiting', async () => {
  const declined = await core.submit({ tenant: 'busy' });
  const waiting = await core.submit({ tenant: 'quiet' });
  value(await store.release(await core.claim(), 'tenant_concurrency'));
  const next = await core.claim();
  assert.equal(next.job.job_id, waiting.job_id, 'a declined job must not starve the others');
  value(await store.fail(next, 'exit 1'));
  assert.equal((await core.claim()).job.job_id, declined.job_id);
});

test('events are fenced for an attempt and open to the system', async () => {
  const claim = await core.start();
  const jobId = claim.job.job_id;
  value(await store.event(claim, jobId, 'progress', { percent: 50 }));
  value(await store.event(null, jobId, 'note'));
  const events = (await store.listEvents(jobId)).slice(2);
  assert.deepEqual(events.map(({ kind, detail }) => ({ kind, detail })), [
    { kind: 'progress', detail: { percent: 50 } },
    { kind: 'note', detail: null },
  ]);
  await assert.rejects(store.event(null, 'nope', 'note'), { name: 'StoreError', code: 'not_found' });
  const other = await core.submit();
  await assert.rejects(store.event(claim, other.job_id, 'note'), { name: 'StoreError', code: 'bad_request' });
});

test('artifacts are recorded with a numeric id', async () => {
  const claim = await core.start();
  const { artifact_id } = value(
    await store.recordArtifact(claim, { uri: 's3://bucket/a', digest: 'd', bytes: 2 ** 40, step_ordinal: 1 }),
  );
  assert.equal(typeof artifact_id, 'number');
  assert.deepEqual(await core.sql('select artifact_id, step_ordinal, uri, digest, bytes from bp_artifacts'), [
    { artifact_id: String(artifact_id), step_ordinal: 1, uri: 's3://bucket/a', digest: 'd', bytes: String(2 ** 40) },
  ]);
});

test('a reason Postgres cannot store verbatim does not stop the job from failing', async () => {
  const job = value(await store.fail(await core.start(), 'stderr: \u0000\u0001', { retry: false }));
  assert.equal(job.state, 'failed');
  assert.equal(job.terminal_reason, 'stderr: \ufffd\u0001');
});
