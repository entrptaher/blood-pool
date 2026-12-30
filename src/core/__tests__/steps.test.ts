import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Claim } from '../../contract.js';
import { testCore, value } from './helpers.js';

const core = await testCore();
const { store } = core;

async function runStep(claim: Claim, ordinal: number, output: unknown = { ordinal }): Promise<void> {
  value(await store.stepStart(claim, { ordinal, name: `step-${ordinal}` }));
  value(await store.stepComplete(claim, ordinal, output));
}

/** Ends the attempt and starts the next one, as after a crash. */
async function nextAttempt(claim: Claim): Promise<Claim> {
  value(await store.release(claim, 'crash'));
  return core.claim();
}

test('resume_step skips completed steps and replays a step whose code_version changed', async () => {
  let claim = await core.start({ code_version: 'v1' });
  assert.equal(claim.resume_step, 0, 'a job with no steps starts at the beginning');

  await runStep(claim, 0);
  await runStep(claim, 1);
  value(await store.stepStart(claim, { ordinal: 2, name: 'step-2' }));
  claim = await nextAttempt(claim);
  assert.equal(claim.resume_step, 2, 'the step that was running when the attempt ended');

  await runStep(claim, 2);
  claim = await nextAttempt(claim);
  assert.equal(claim.resume_step, 3, 'everything recorded is done');

  await core.sql(`update bp_steps set code_version = 'v0' where ordinal = 1`);
  claim = await nextAttempt(claim);
  assert.equal(claim.resume_step, 1, 'only steps after the stale one are in doubt');

  await core.sql(`update bp_jobs set code_version = 'v2'`);
  claim = await nextAttempt(claim);
  assert.equal(claim.resume_step, 0, 'a new version replays everything');
  await runStep(claim, 0);
  claim = await nextAttempt(claim);
  assert.equal(claim.resume_step, 1, 'and advances as steps complete under it');
});

test('declaring a step again returns it as it is, completed or not', async () => {
  const claim = await core.start({ code_version: 'v1' });
  const req = { ordinal: 0, name: 'fetch', input_version: 'i1' };
  const started = value(await store.stepStart(claim, req));
  assert.equal(started.state, 'running');
  assert.deepEqual(value(await store.stepStart(claim, req)), started);

  const completed = value(await store.stepComplete(claim, 0, { rows: 3 }));
  assert.equal(completed.state, 'completed');
  assert.equal(completed.started_at, started.started_at);
  const replayed = await nextAttempt(claim);
  assert.deepEqual(value(await store.stepStart(replayed, req)), completed);
  assert.deepEqual(value(await store.stepStart(replayed, { ordinal: 0, name: 'fetch' })), completed);
  assert.deepEqual(await store.listSteps(claim.job.job_id), [completed]);
});

test('a step restarts without its old output when its code or its input changed', async () => {
  let claim = await core.start({ code_version: 'v1' });
  value(await store.stepStart(claim, { ordinal: 0, name: 'fetch', input_version: 'i1' }));
  value(await store.stepComplete(claim, 0, { rows: 3 }));

  const newInput = value(await store.stepStart(claim, { ordinal: 0, name: 'fetch', input_version: 'i2' }));
  assert.equal(newInput.state, 'running');
  assert.equal(newInput.output, null);
  assert.equal(newInput.completed_at, null);
  assert.equal(newInput.input_version, 'i2');
  value(await store.stepComplete(claim, 0, { rows: 4 }));

  await core.sql(`update bp_jobs set code_version = 'v2'`);
  claim = await nextAttempt(claim);
  const newCode = value(await store.stepStart(claim, { ordinal: 0, name: 'fetch-all', input_version: 'i2' }));
  assert.equal(newCode.state, 'running');
  assert.equal(newCode.output, null);
  assert.equal(newCode.name, 'fetch-all', 'a new version may rename its steps');
  assert.equal(newCode.code_version, 'v2');
});

test('a different step under a recorded ordinal is refused, not silently replaced', async () => {
  const claim = await core.start();
  await runStep(claim, 0, { rows: 3 });
  await assert.rejects(store.stepStart(claim, { ordinal: 0, name: 'other' }), {
    name: 'StoreError',
    code: 'bad_request',
    message: /recorded as "step-0", not "other"/,
  });
  assert.deepEqual((await store.listSteps(claim.job.job_id))[0]?.output, { rows: 3 });
});

test('an attempt records steps under the version it was granted, even after a deploy', async () => {
  const claim = await core.start({ code_version: 'v1' });
  await core.sql(`update bp_jobs set code_version = 'v2'`);
  const renewed = value(await store.renew(claim, 30));
  await runStep(renewed, 0);
  assert.equal((await store.listSteps(claim.job.job_id))[0]?.code_version, 'v1');
  assert.equal((await nextAttempt(renewed)).resume_step, 0, 'v2 does not trust what v1 produced');
});

test('completing a step that was never started is an error, not a lost claim', async () => {
  const claim = await core.start();
  await assert.rejects(store.stepComplete(claim, 4, null), { name: 'StoreError', code: 'not_found' });
  await assert.rejects(store.stepStart(claim, { ordinal: -1, name: 'x' }), { code: 'bad_request' });
  value(await store.renew(claim, 30));
});

test('concurrent declarations of one step agree', async () => {
  const claim = await core.start();
  const results = await Promise.all(
    Array.from({ length: 6 }, () => store.stepStart(claim, { ordinal: 0, name: 'fetch' })),
  );
  for (const result of results) assert.deepEqual(value(result), value(results[0]!));
});
