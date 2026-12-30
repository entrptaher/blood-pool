import assert from 'node:assert/strict';
import test from 'node:test';
import { TEST_CAPABILITIES, testApi } from './helpers.js';

const t = await testApi();

test('submit, get and list round trip, including steps, effects and events', async () => {
  const created = await t.req('POST', '/v1/jobs', {
    headers: { 'idempotency-key': 'round-trip-1' },
    body: { tenant: 'acme', adapter: 'echo', payload: { message: 'round trip' }, priority: 3 },
  });
  assert.equal(created.status, 201);
  const jobId = created.json.job_id;
  assert.ok(jobId);
  assert.equal(created.json.state, 'pending');
  assert.equal(created.json.tenant, 'acme');
  assert.equal(created.json.submission_key, 'round-trip-1');
  assert.equal(created.json.priority, 3);

  const plain = await t.req('GET', `/v1/jobs/${jobId}`);
  assert.equal(plain.status, 200);
  assert.equal(plain.json.job_id, jobId);
  assert.equal(plain.json.state, 'pending');
  assert.equal(plain.json.steps, undefined);
  assert.equal(plain.json.effects, undefined);
  assert.equal(plain.json.events, undefined);

  const pendingList = await t.req('GET', '/v1/jobs?tenant=acme&adapter=echo&state=pending&limit=10');
  assert.equal(pendingList.status, 200);
  assert.ok(pendingList.json.jobs.some((j: any) => j.job_id === jobId));

  // Drive the job to completion through the stores so there is history to include.
  const claim = await t.store.claim('round-trip-worker', 30);
  assert.ok(claim);
  assert.equal(claim.job.job_id, jobId);
  const started = await t.store.stepStart(claim, { ordinal: 0, name: 'prepare' });
  assert.ok(started.ok);
  const completedStep = await t.store.stepComplete(claim, 0, { prepared: true });
  assert.ok(completedStep.ok);
  const effectKey = `${jobId}:0:send`;
  const begun = await t.effects.beginEffect(claim, { effect_key: effectKey, destination: 'echo', request: { hello: 'world' }, step_ordinal: 0 });
  assert.ok(begun.ok);
  const recorded = await t.effects.recordAttempt(claim, effectKey, { outcome: 'accepted', receipt: { id: 'receipt-1' } });
  assert.ok(recorded.ok);
  const done = await t.store.complete(claim, { receipt: { id: 'receipt-1' } });
  assert.ok(done.ok);

  const full = await t.req('GET', `/v1/jobs/${jobId}?include=steps,effects,events`);
  assert.equal(full.status, 200);
  assert.equal(full.json.job_id, jobId);
  assert.equal(full.json.state, 'completed');
  assert.equal(full.json.steps.length, 1);
  assert.equal(full.json.steps[0].name, 'prepare');
  assert.equal(full.json.steps[0].state, 'completed');
  assert.equal(full.json.effects.length, 1);
  assert.equal(full.json.effects[0].effect_key, effectKey);
  assert.equal(full.json.effects[0].state, 'confirmed');
  const kinds = full.json.events.map((e: any) => e.kind);
  for (const kind of ['submitted', 'claimed', 'effect_intent', 'effect_confirmed', 'completed']) {
    assert.ok(kinds.includes(kind), `events missing ${kind}: ${kinds.join(',')}`);
  }

  const listed = await t.req('GET', '/v1/jobs?tenant=acme&adapter=echo&state=completed&limit=10');
  assert.equal(listed.status, 200);
  assert.ok(listed.json.jobs.some((j: any) => j.job_id === jobId));

  const second = await t.req('POST', '/v1/jobs', { body: { adapter: 'echo', payload: { message: 'still pending' } } });
  assert.equal(second.status, 201);
  const both = await t.req('GET', '/v1/jobs?state=pending&state=completed&limit=10');
  assert.equal(both.status, 200);
  assert.ok(both.json.jobs.some((j: any) => j.job_id === jobId));
  assert.ok(both.json.jobs.some((j: any) => j.job_id === second.json.job_id));

  const limited = await t.req('GET', '/v1/jobs?limit=1');
  assert.equal(limited.json.jobs.length, 1);
});

test('the same Idempotency-Key and payload returns 200 and one job; a different payload returns 409', async () => {
  const body = { adapter: 'echo', payload: { message: 'same' } };
  const headers = { 'idempotency-key': 'dup-key-1' };
  const first = await t.req('POST', '/v1/jobs', { body, headers });
  assert.equal(first.status, 201);
  const second = await t.req('POST', '/v1/jobs', { body, headers });
  assert.equal(second.status, 200);
  assert.equal(second.json.job_id, first.json.job_id);

  const listed = await t.req('GET', '/v1/jobs?limit=100');
  assert.equal(listed.json.jobs.length, 1, 'the duplicate must not enqueue a second job');

  const conflict = await t.req('POST', '/v1/jobs', {
    body: { adapter: 'echo', payload: { message: 'different' } },
    headers,
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json.error.code, 'conflict');
  assert.equal(conflict.json.job.job_id, first.json.job_id);

  const keyless1 = await t.req('POST', '/v1/jobs', { body: { adapter: 'echo', payload: {} } });
  const keyless2 = await t.req('POST', '/v1/jobs', { body: { adapter: 'echo', payload: {} } });
  assert.equal(keyless1.status, 201);
  assert.equal(keyless2.status, 201);
  assert.notEqual(keyless1.json.job_id, keyless2.json.job_id);
  assert.equal(keyless1.json.submission_key, null);
});

test('an unknown job is 404', async () => {
  const res = await t.req('GET', '/v1/jobs/00000000-0000-0000-0000-000000000000');
  assert.equal(res.status, 404);
  assert.equal(res.json.error.code, 'not_found');
});

test('a malformed body is 400', async () => {
  const malformed = await t.req('POST', '/v1/jobs', { body: '{not json' });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.json.error.code, 'bad_request');

  const empty = await t.req('POST', '/v1/jobs', { body: '' });
  assert.equal(empty.status, 400);

  const noAdapter = await t.req('POST', '/v1/jobs', { body: { payload: {} } });
  assert.equal(noAdapter.status, 400);

  const noPayload = await t.req('POST', '/v1/jobs', { body: { adapter: 'echo' } });
  assert.equal(noPayload.status, 400);

  const badPriority = await t.req('POST', '/v1/jobs', { body: { adapter: 'echo', payload: {}, priority: 'high' } });
  assert.equal(badPriority.status, 400);

  const badRunAfter = await t.req('POST', '/v1/jobs', { body: { adapter: 'echo', payload: {}, run_after: 'tomorrow' } });
  assert.equal(badRunAfter.status, 400);
});

test('a body larger than 1 MiB is 413 and the server keeps serving', async () => {
  const oversized = await t.req('POST', '/v1/jobs', {
    body: JSON.stringify({ adapter: 'echo', payload: { blob: 'x'.repeat(1_500_000) } }),
  });
  assert.equal(oversized.status, 413);
  assert.equal(oversized.json.error.code, 'payload_too_large');

  const health = await t.req('GET', '/v1/health');
  assert.equal(health.status, 200, 'the server must survive the oversized request');
});

test('an unknown route is 404', async () => {
  const res = await t.req('GET', '/v1/nope');
  assert.equal(res.status, 404);
  assert.equal(res.json.error.code, 'not_found');
  const wrongMethod = await t.req('DELETE', '/v1/jobs');
  assert.equal(wrongMethod.status, 404);
});

test('resolving an unknown effect returns the effect and the job and moves the job back to pending', async () => {
  const { jobId, effectKey } = await t.seedHeldEffect();
  const before = await t.req('GET', `/v1/jobs/${jobId}`);
  assert.equal(before.json.state, 'held');

  const res = await t.req('POST', `/v1/effects/${encodeURIComponent(effectKey)}/resolve`, {
    body: { decision: 'confirm', reason: 'verified at the destination', operator: 'tester', receipt: { id: 'manual-1' } },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.effect.effect_key, effectKey);
  assert.equal(res.json.effect.state, 'confirmed');
  assert.deepEqual(res.json.effect.receipt, { id: 'manual-1' });
  assert.equal(res.json.job.job_id, jobId);
  assert.equal(res.json.job.state, 'pending');

  const after = await t.req('GET', `/v1/jobs/${jobId}`);
  assert.equal(after.json.state, 'pending');
  const health = await t.req('GET', '/v1/health');
  assert.equal(health.json.held_effects, 0);
});

test('resolving a confirmed effect is 409', async () => {
  const { effectKey } = await t.seedCompletedJob();
  const res = await t.req('POST', `/v1/effects/${encodeURIComponent(effectKey)}/resolve`, {
    body: { decision: 'resend', reason: 'should not apply', operator: 'tester' },
  });
  assert.equal(res.status, 409);
  assert.equal(res.json.error.code, 'conflict');
});

test('resolving an unknown effect key is 404', async () => {
  const res = await t.req('POST', '/v1/effects/no-such-job%3A0%3Asend/resolve', {
    body: { decision: 'confirm', reason: 'r', operator: 'o' },
  });
  assert.equal(res.status, 404);
  assert.equal(res.json.error.code, 'not_found');
});

test('resend and abandon decisions move the effect and the job as the contract says', async () => {
  const resend = await t.seedHeldEffect();
  const r1 = await t.req('POST', `/v1/effects/${encodeURIComponent(resend.effectKey)}/resolve`, {
    body: { decision: 'resend', reason: 'not applied', operator: 'tester' },
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.effect.state, 'intent');
  assert.equal(r1.json.job.state, 'pending');

  const abandon = await t.seedHeldEffect();
  const r2 = await t.req('POST', `/v1/effects/${encodeURIComponent(abandon.effectKey)}/resolve`, {
    body: { decision: 'abandon', reason: 'give up', operator: 'tester' },
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.json.effect.state, 'abandoned');
  assert.equal(r2.json.job.state, 'pending');
});

test('a resolve body with a bad decision is 400', async () => {
  const { effectKey } = await t.seedHeldEffect();
  const res = await t.req('POST', `/v1/effects/${encodeURIComponent(effectKey)}/resolve`, {
    body: { decision: 'retry', reason: 'r', operator: 'o' },
  });
  assert.equal(res.status, 400);
  assert.equal(res.json.error.code, 'bad_request');
});

test('health counts running jobs and held effects', async () => {
  const empty = await t.req('GET', '/v1/health');
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.json, { status: 'ok', jobs_running: 0, held_effects: 0 });

  await t.seedHeldEffect();
  await t.store.submit({ adapter: 'echo', payload: { flow: 'running' } });
  const claim = await t.store.claim('health-worker', 30);
  assert.ok(claim);

  const health = await t.req('GET', '/v1/health');
  assert.equal(health.json.status, 'ok');
  assert.equal(health.json.jobs_running, 1);
  assert.equal(health.json.held_effects, 1);
});

test('capabilities returns the sandbox probe verbatim, detail included', async () => {
  const res = await t.req('GET', '/v1/capabilities');
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, TEST_CAPABILITIES);
});

test('an unknown include token or state filter is 400', async () => {
  const { jobId } = await t.seedCompletedJob();
  const badInclude = await t.req('GET', `/v1/jobs/${jobId}?include=artifacts`);
  assert.equal(badInclude.status, 400);
  const badState = await t.req('GET', '/v1/jobs?state=bogus');
  assert.equal(badState.status, 400);
  const badLimit = await t.req('GET', '/v1/jobs?limit=many');
  assert.equal(badLimit.status, 400);
});