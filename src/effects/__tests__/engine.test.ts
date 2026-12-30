import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEffectEngine } from '../index.js';
import { fenced, Receiver, Stores } from './fakes.js';

const req = {
  effect_key: 'job:0:deliver', step_ordinal: 0, destination: 'receiver', request: { amount: 10 },
};
const operator = { operator: 'reviewer', reason: 'checked delivery' };
const receipt = { sequence: 1 };

function setup(capabilities?: Receiver['capabilities']) {
  const store = new Stores();
  const receiver = new Receiver(capabilities);
  const engine = createEffectEngine({ store, jobStore: store, drivers: [receiver] });
  const effect = () => store.effects.get(req.effect_key);
  return { engine, store, receiver, effect };
}

test('a positive lookup resolves a lost reply within the sending attempt, with or without dedupe', async () => {
  for (const dedupe of [false, true]) {
    const { store, engine, receiver, effect } = setup({ dedupe, query: true });
    receiver.dropAck = true;
    const result = await engine.perform(await store.take(), req);
    assert.deepEqual(result, { ok: true, value: { status: 'confirmed', receipt, attempts: 1 } });
    assert.deepEqual(receiver.calls, ['send:1', 'query:1']);
    assert.equal(receiver.applied.length, 1);
    assert.deepEqual(store.calls, ['begin', 'record:accepted']);
    assert.equal(effect()?.state, 'confirmed');
    assert.equal(store.job.state, 'running');
  }
});

test('a failed post-send lookup preserves the delivery error and never repeats the POST', async () => {
  const { store, engine, receiver } = setup({ dedupe: true, query: true });
  receiver.dropAck = true;
  let lookups = 0;
  receiver.query = async () => { lookups++; throw new Error('lookup unavailable'); };
  const result = await engine.perform(await store.take(), req);
  assert.ok(result.ok && result.value.status === 'unknown');
  assert.equal(result.value.reason, 'lost acknowledgement');
  assert.equal(lookups, 1);
  assert.deepEqual(receiver.calls, ['send:1']);
  assert.deepEqual(store.calls, ['begin', 'record:unknown', 'hold']);
});

test('a positive lookup after lease loss cannot commit a stale result', async () => {
  const { store, engine, receiver, effect } = setup();
  receiver.dropAck = true;
  const query = receiver.query.bind(receiver);
  receiver.query = async (...args) => {
    store.expire();
    await store.take('B');
    return query(...args);
  };
  assert.deepEqual(await engine.perform(await store.take(), req), fenced);
  assert.equal(effect()?.state, 'intent');
  assert.equal(store.job.lease_owner, 'B');
  assert.deepEqual(receiver.calls, ['send:1', 'query:1']);
  assert.deepEqual(store.calls, ['begin', 'record:accepted']);
});

test('a lookup miss holds once, then a later lookup confirms without resending', async () => {
  const { store, engine, receiver, effect } = setup();
  receiver.dropAck = true;
  const query = receiver.query.bind(receiver);
  receiver.query = async (...args) => {
    await query(...args);
    return { found: false };
  };
  const first = await engine.perform(await store.take(), req);
  assert.deepEqual(first, {
    ok: true,
    value: {
      status: 'unknown', reason: 'lost acknowledgement',
      evidence: { effect_key: req.effect_key, destination: req.destination, attempts: 1 },
    },
  });
  assert.deepEqual(store.calls, ['begin', 'record:unknown', 'hold']);
  assert.equal(effect()?.state, 'unknown');
  assert.equal(effect()?.last_error, 'lost acknowledgement');
  assert.equal(store.job.state, 'held');
  assert.equal(store.job.terminal_reason, 'lost acknowledgement');
  assert.equal(await store.claim('B', 10), null);
  assert.deepEqual(receiver.calls, ['send:1', 'query:1']);
  assert.equal(receiver.applied.length, 1);
  receiver.query = query;

  await store.resolveEffect(req.effect_key, { ...operator, decision: 'resend' });
  const second = await engine.perform(await store.take('B'), req);
  assert.deepEqual(second, { ok: true, value: { status: 'confirmed', receipt, attempts: 2 } });
  assert.deepEqual(receiver.calls, ['send:1', 'query:1', 'query:2']);
  assert.deepEqual(receiver.applied, [{ key: req.effect_key, request: req.request, receipt }]);
  assert.deepEqual(store.calls, ['begin', 'record:unknown', 'hold', 'begin', 'record:accepted']);
  assert.equal(effect()?.state, 'confirmed');
  assert.equal(store.job.state, 'running');
});

test('frozen sender and takeover query before a deduplicated resend and fence the late success', async () => {
  const { store, engine, receiver, effect } = setup({ dedupe: true, query: true });
  const gate = receiver.freezeNext();
  const first = engine.perform(await store.take(), req);
  await gate.entered;
  assert.equal(effect()?.state, 'intent');
  assert.equal(effect()?.step_ordinal, 0);
  assert.equal(effect()?.attempts, 0);
  assert.equal(receiver.applied.length, 0);
  store.expire();
  const second = await engine.perform(await store.take('B'), req);
  assert.deepEqual(second, { ok: true, value: { status: 'confirmed', receipt, attempts: 1 } });
  assert.deepEqual(receiver.calls, ['send:1', 'query:2', 'send:2']);
  gate.release();
  assert.deepEqual(await first, fenced);
  assert.equal(receiver.applied.length, 1);
  assert.equal(effect()?.state, 'confirmed');
  assert.equal(effect()?.attempts, 1);
  assert.equal(store.job.lease_owner, 'B');
  assert.equal(store.calls.includes('hold'), false);
});

test('in-flight takeover without dedupe or query holds once and never resends', async () => {
  const { store, engine, receiver, effect } = setup({ dedupe: false, query: false });
  receiver.dropAck = true;
  const gate = receiver.freezeNext();
  const first = engine.perform(await store.take(), req);
  await gate.entered;
  assert.equal(effect()?.state, 'intent');
  store.expire();
  const second = await engine.perform(await store.take('B'), req);
  assert.ok(second.ok && second.value.status === 'unknown');
  assert.equal(store.job.state, 'held');
  assert.equal(effect()?.state, 'unknown');
  assert.deepEqual(receiver.calls, ['send:1']);
  assert.equal(receiver.applied.length, 0);
  gate.release();
  assert.deepEqual(await first, fenced);
  assert.deepEqual(receiver.applied, [{ key: req.effect_key, request: req.request, receipt }]);
  assert.deepEqual(store.calls, ['begin', 'begin', 'record:unknown', 'hold', 'record:unknown']);
  assert.equal(effect()?.attempts, 1);
  assert.equal(store.job.state, 'held');
});

test('an in-flight takeover holds instead of resending to a destination that cannot exclude it', async () => {
  const { store, engine, receiver, effect } = setup({ dedupe: false, query: true });
  const gate = receiver.freezeNext();
  const first = engine.perform(await store.take(), req);
  await gate.entered;
  assert.equal(effect()?.state, 'intent');
  assert.equal(effect()?.attempts, 0);
  store.expire();
  const second = await engine.perform(await store.take('B'), req);
  assert.ok(second.ok && second.value.status === 'unknown');
  assert.match(second.value.reason, /may still be in flight/);
  assert.equal(store.job.state, 'held');
  assert.equal(effect()?.state, 'unknown');
  assert.deepEqual(receiver.calls, ['send:1', 'query:2']);
  assert.equal(receiver.applied.length, 0);

  gate.release();
  assert.deepEqual(await first, fenced);
  assert.equal(receiver.applied.length, 1);
  assert.equal(effect()?.attempts, 1);

  // Only an operator decision, which records an outcome, authorises another send.
  await store.resolveEffect(req.effect_key, { ...operator, decision: 'resend' });
  const third = await engine.perform(await store.take('B'), req);
  assert.deepEqual(third, { ok: true, value: { status: 'confirmed', receipt, attempts: 2 } });
  assert.deepEqual(receiver.calls, ['send:1', 'query:2', 'query:3']);
  assert.equal(receiver.applied.length, 1);
  assert.deepEqual(store.calls, [
    'begin', 'begin', 'record:unknown', 'hold', 'record:accepted', 'begin', 'record:accepted',
  ]);
});

test('confirmed replay returns the stored receipt and attempt count without contacting the receiver', async () => {
  const { store, engine, receiver } = setup();
  const first = await engine.perform(await store.take(), req);
  assert.deepEqual(first, { ok: true, value: { status: 'confirmed', receipt, attempts: 1 } });
  store.expire();
  assert.deepEqual(await engine.perform(await store.take('B'), req), first);
  assert.deepEqual(receiver.calls, ['send:1']);
  assert.equal(receiver.applied.length, 1);
  assert.deepEqual(store.calls, ['begin', 'record:accepted', 'begin']);
});

test('operator abandonment returns failed without a query or resend', async () => {
  const { store, engine, receiver, effect } = setup({ dedupe: false, query: false });
  receiver.dropAck = true;
  await engine.perform(await store.take(), req);
  await store.resolveEffect(req.effect_key, { ...operator, decision: 'abandon' });
  const replay = await engine.perform(await store.take('B'), req);
  assert.deepEqual(replay, { ok: true, value: { status: 'failed', reason: 'abandoned by operator' } });
  assert.equal(effect()?.state, 'abandoned');
  assert.deepEqual(receiver.calls, ['send:1']);
  assert.deepEqual(store.calls, ['begin', 'record:unknown', 'hold', 'begin']);
});

test('deterministic refusal persists the reason and replays without holding or resending', async () => {
  const { store, engine, receiver, effect } = setup();
  const claim = await store.take();
  let sends = 0;
  receiver.send = async () => {
    sends++;
    return { outcome: 'refused', reason: 'invalid amount' };
  };
  const result = await engine.perform(claim, req);
  assert.deepEqual(result, { ok: true, value: { status: 'failed', reason: 'invalid amount' } });
  assert.equal(effect()?.state, 'failed');
  assert.equal(effect()?.last_error, 'invalid amount');
  assert.deepEqual(await engine.perform(claim, req), result);
  assert.equal(sends, 1);
  assert.deepEqual(receiver.calls, []);
  assert.deepEqual(store.calls, ['begin', 'record:refused', 'begin']);
  assert.equal(store.job.state, 'running');
});

test('fenced begin returns fenced_out without dispatch or changes to the new owner', async () => {
  const { store, engine, receiver } = setup();
  const stale = await store.take();
  store.expire();
  const current = await store.take();
  assert.deepEqual(await engine.perform(stale, req), fenced);
  assert.deepEqual(store.job, current.job);
  assert.equal(store.effects.size, 0);
  assert.deepEqual(receiver.calls, []);
  assert.deepEqual(store.calls, ['begin']);
});

test('fenced hold returns fenced_out and an unknown replay without query still holds', async () => {
  const { store, engine, receiver, effect } = setup({ dedupe: true, query: false });
  receiver.dropAck = true;
  const hold = store.hold.bind(store);
  store.hold = async (claim, reason) => {
    store.expire();
    return hold(claim, reason);
  };
  const first = await store.take();
  assert.deepEqual(await engine.perform(first, req), fenced);
  assert.deepEqual(store.job, first.job);
  assert.equal(effect()?.state, 'unknown');
  store.hold = hold;
  const replay = await engine.perform(await store.take('B'), req);
  assert.ok(replay.ok && replay.value.status === 'unknown');
  assert.equal(store.job.state, 'held');
  assert.equal(effect()?.attempts, 2);
  assert.deepEqual(receiver.calls, ['send:1']);
});

test('query failure records unknown and holds without treating the failure as a miss', async () => {
  const { store, engine, receiver, effect } = setup();
  await store.beginEffect(await store.take(), req);
  store.expire();
  receiver.query = async () => { throw new Error('lookup unavailable'); };
  const result = await engine.perform(await store.take('B'), req);
  assert.ok(result.ok && result.value.status === 'unknown');
  assert.equal(result.value.reason, 'lookup unavailable');
  assert.equal(effect()?.state, 'unknown');
  assert.equal(store.job.state, 'held');
  assert.equal(receiver.applied.length, 0);
  assert.deepEqual(store.calls, ['begin', 'begin', 'record:unknown', 'hold']);
});

test('send exception holds after one call with the configured context', async () => {
  const { store, receiver } = setup();
  const { signal } = new AbortController();
  const engine = createEffectEngine({
    store, jobStore: store, drivers: new Map([[receiver.id, receiver]]), timeout_ms: 750, signal,
  });
  let sends = 0;
  receiver.send = async (key, request, ctx) => {
    sends++;
    assert.equal(key, req.effect_key);
    assert.deepEqual(request, req.request);
    assert.deepEqual(ctx, { job_id: 'job', attempt: 1, timeout_ms: 750, signal });
    throw new Error('connection reset');
  };
  const result = await engine.perform(await store.take(), req);
  assert.ok(result.ok && result.value.status === 'unknown');
  assert.equal(result.value.reason, 'connection reset');
  assert.equal(sends, 1);
  assert.deepEqual(receiver.calls, ['query:1']);
  assert.equal(store.job.state, 'held');
  assert.deepEqual(store.calls, ['begin', 'record:unknown', 'hold']);
});

test('operator confirmation replays the supplied receipt even without a query endpoint', async () => {
  const { store, engine, receiver } = setup({ dedupe: false, query: false });
  receiver.dropAck = true;
  await engine.perform(await store.take(), req);
  const proof = { reference: 'manual-review' };
  await store.resolveEffect(req.effect_key, { ...operator, decision: 'confirm', receipt: proof });
  const replay = await engine.perform(await store.take('B'), req);
  assert.deepEqual(replay, { ok: true, value: { status: 'confirmed', receipt: proof, attempts: 1 } });
  assert.deepEqual(receiver.calls, ['send:1']);
});

test('cancellation during a query prevents a second dispatch after a negative answer', async () => {
  const { store, receiver } = setup({ dedupe: true, query: true });
  const controller = new AbortController();
  const engine = createEffectEngine({ store, jobStore: store, drivers: [receiver], signal: controller.signal });
  await store.beginEffect(await store.take(), req);
  store.expire();
  receiver.query = async () => {
    controller.abort(new Error('stopped'));
    return { found: false };
  };
  const result = await engine.perform(await store.take('B'), req);
  assert.ok(result.ok && result.value.status === 'unknown');
  assert.equal(result.value.reason, 'stopped');
  assert.equal(store.job.state, 'held');
  assert.deepEqual(receiver.calls, []);
  assert.equal(receiver.applied.length, 0);
});

test('an authorized resend is consumed once even if its worker dies during dispatch', async () => {
  const { store, engine, receiver } = setup({ dedupe: false, query: true });
  const initial = await store.take();
  await store.beginEffect(initial, req);
  await store.recordAttempt(initial, req.effect_key, { outcome: 'unknown', error: 'interrupted' });
  await store.hold(initial, 'interrupted');
  await store.resolveEffect(req.effect_key, { ...operator, decision: 'resend' });
  const gate = receiver.freezeNext();
  const resend = engine.perform(await store.take('B'), req);
  await gate.entered;
  store.expire();
  const takeover = await engine.perform(await store.take('C'), req);
  gate.release();
  assert.deepEqual(await resend, fenced);
  assert.ok(takeover.ok && takeover.value.status === 'unknown');
  assert.equal(store.job.state, 'held');
  assert.deepEqual(receiver.calls, ['query:2', 'send:2', 'query:3']);
  assert.equal(receiver.applied.length, 1);
});
