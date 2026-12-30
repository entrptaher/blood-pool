import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Claim, EffectResolveRequest, EffectState } from '../../contract.js';
import { createEffectEngine } from '../../effects/engine.js';
import { Receiver } from '../../effects/__tests__/fakes.js';
import { migrate } from '../../db/migrate.js';
import { FENCED_OUT, testCore, value } from './helpers.js';

const core = await testCore();
const { store, effects } = core;

const mail = { effect_key: 'job:1:mail', destination: 'mail', request: { to: 'a@example.com' }, step_ordinal: 1 };
const operator = { reason: 'checked the inbox', operator: 'ada' };

/** A job parked because the outcome of its effect is unknown. */
async function heldEffect(req: { max_attempts?: number } = {}): Promise<Claim> {
  const claim = await core.start(req);
  value(await effects.beginEffect(claim, mail));
  value(await effects.recordAttempt(claim, mail.effect_key, { outcome: 'unknown', error: 'ack lost' }));
  value(await store.hold(claim, 'ack lost'));
  return claim;
}

test('beginEffect is idempotent on effect_key, within an attempt and across attempts', async () => {
  const claim = await core.start();
  const first = value(await effects.beginEffect(claim, mail));
  assert.equal(first.created, true);
  const { created_at, updated_at, ...row } = first.effect;
  assert.ok(created_at && updated_at);
  assert.deepEqual(row, {
    ...mail, job_id: claim.job.job_id, state: 'intent', receipt: null, attempts: 0, last_error: null, confirmed_at: null,
  });

  const again = value(await effects.beginEffect(claim, { ...mail, request: { to: 'b@example.com' }, destination: 'sms' }));
  assert.deepEqual(again, { effect: first.effect, created: false }, 'nothing about the row changed');

  value(await store.release(claim, 'crash'));
  assert.deepEqual(value(await effects.beginEffect(await core.claim(), mail)), { effect: first.effect, created: false });
  assert.equal((await effects.listEffects(claim.job.job_id)).length, 1);
});

test('concurrent declarations of one effect create it once', async () => {
  const claim = await core.start();
  const results = await Promise.all(Array.from({ length: 6 }, () => effects.beginEffect(claim, mail)));
  assert.equal(results.filter((result) => value(result).created).length, 1);
  for (const result of results) assert.equal(value(result).effect.effect_key, mail.effect_key);
});

test('recordAttempt counts every dispatch and records receipts and state changes', async () => {
  const claim = await core.start();
  value(await effects.beginEffect(claim, mail));

  const unknown = value(await effects.recordAttempt(claim, mail.effect_key, { outcome: 'unknown', error: 'timeout' }));
  assert.equal(unknown.state, 'unknown');
  assert.equal(unknown.attempts, 1);
  assert.equal(unknown.last_error, 'timeout');
  assert.equal(unknown.confirmed_at, null);

  const accepted = value(await effects.recordAttempt(claim, mail.effect_key, { outcome: 'accepted', receipt: { id: 7 } }));
  assert.equal(accepted.state, 'confirmed');
  assert.equal(accepted.attempts, 2);
  assert.deepEqual(accepted.receipt, { id: 7 });
  assert.equal(accepted.last_error, null);
  assert.ok(accepted.confirmed_at);
  assert.deepEqual(await effects.getEffect(mail.effect_key), accepted);

  value(await effects.beginEffect(claim, { ...mail, effect_key: 'job:1:sms' }));
  const refused = value(await effects.recordAttempt(claim, 'job:1:sms', { outcome: 'refused', error: '422' }));
  assert.equal(refused.state, 'failed');
  assert.equal(refused.attempts, 1);
  assert.equal(refused.last_error, '422');

  const kinds = (await store.listEvents(claim.job.job_id)).map((event) => event.kind).slice(2);
  assert.deepEqual(kinds, ['effect_intent', 'effect_unknown', 'effect_confirmed', 'effect_intent', 'effect_failed']);
  await assert.rejects(
    effects.recordAttempt(claim, 'never declared', { outcome: 'unknown', error: 'x' }),
    { name: 'StoreError', code: 'not_found' },
  );
});

test('a confirmed effect stays confirmed whatever a later dispatch reports', async () => {
  const claim = await core.start();
  value(await effects.beginEffect(claim, mail));
  const confirmed = value(await effects.recordAttempt(claim, mail.effect_key, { outcome: 'accepted', receipt: { id: 7 } }));
  for (const outcome of ['unknown', 'refused'] as const) {
    const late = value(await effects.recordAttempt(claim, mail.effect_key, { outcome, error: 'late' }));
    assert.equal(late.state, 'confirmed', outcome);
    assert.deepEqual(late.receipt, { id: 7 });
    assert.equal(late.confirmed_at, confirmed.confirmed_at);
  }
  assert.equal((await effects.getEffect(mail.effect_key))?.attempts, 3);
});

test('an outcome that arrives after a takeover is fenced out but kept as evidence', async () => {
  const stale = await core.start({}, { lease: 0.3 });
  value(await effects.beginEffect(stale, mail));
  await core.leaseEnds(stale.job.job_id);
  await core.claim('w2');

  const before = await effects.getEffect(mail.effect_key);
  assert.deepEqual(
    await effects.recordAttempt(stale, mail.effect_key, { outcome: 'accepted', receipt: { id: 7 } }),
    FENCED_OUT,
  );
  assert.deepEqual(await effects.getEffect(mail.effect_key), before);
  const last = (await store.listEvents(stale.job.job_id)).at(-1);
  assert.equal(last?.kind, 'effect_outcome_fenced_out');
  assert.deepEqual(last?.detail, {
    effect_key: mail.effect_key, generation: 1, worker_id: 'w1', outcome: 'accepted', receipt: { id: 7 },
  });
});

test('an effect of another job is never modified', async () => {
  const owner = await core.start();
  value(await effects.beginEffect(owner, mail));
  const other = await core.start({}, { worker: 'w2' });
  const seen = value(await effects.beginEffect(other, mail));
  assert.equal(seen.created, false);
  assert.equal(seen.effect.job_id, owner.job.job_id, 'the caller can tell whose effect it is');
  await assert.rejects(
    effects.recordAttempt(other, mail.effect_key, { outcome: 'accepted', receipt: {} }),
    { name: 'StoreError', code: 'not_found' },
  );
  assert.equal((await effects.getEffect(mail.effect_key))?.state, 'intent');
});

test('a receipt Postgres cannot store verbatim still confirms the effect', async () => {
  const claim = await core.start();
  value(await effects.beginEffect(claim, mail));
  const effect = value(
    await effects.recordAttempt(claim, mail.effect_key, { outcome: 'accepted', receipt: { body: 'ok\u0000\ud800' } }),
  );
  assert.equal(effect.state, 'confirmed');
  assert.deepEqual(effect.receipt, { body: 'ok\ufffd\ufffd' });
});

const decisions: Array<{ req: EffectResolveRequest; state: EffectState; receipt: unknown }> = [
  { req: { ...operator, decision: 'confirm', receipt: { id: 7 } }, state: 'confirmed', receipt: { id: 7 } },
  { req: { ...operator, decision: 'resend' }, state: 'intent', receipt: null },
  { req: { ...operator, decision: 'abandon' }, state: 'abandoned', receipt: null },
];
for (const { req, state, receipt } of decisions) {
  test(`resolveEffect ${req.decision} leaves the effect ${state} and the job pending`, async () => {
    const held = await heldEffect();
    const { effect, job } = await effects.resolveEffect(mail.effect_key, req);

    assert.equal(effect.state, state);
    assert.deepEqual(effect.receipt, receipt);
    assert.equal(effect.confirmed_at !== null, state === 'confirmed');
    assert.equal(effect.attempts, 1, 'a decision is not a dispatch');
    assert.deepEqual(await effects.getEffect(mail.effect_key), effect);

    assert.equal(job.state, 'pending');
    assert.equal(job.terminal_reason, null);
    assert.deepEqual(await core.job(held.job.job_id), job);

    const last = (await store.listEvents(job.job_id)).at(-1);
    assert.equal(last?.kind, 'effect_resolved');
    assert.deepEqual(last?.detail, {
      effect_key: mail.effect_key, previous_state: 'unknown', generation: 1, ...req,
    });

    const next = await core.claim('w2');
    assert.equal(next.job.job_id, held.job.job_id);
    const replays = await Promise.all([effects.beginEffect(next, mail), effects.beginEffect(next, mail)]);
    assert.equal(replays.filter(r => value(r).resendAuthorized).length, req.decision === 'resend' ? 1 : 0);
    assert.deepEqual(value(await effects.beginEffect(next, mail)), { effect, created: false });
  });
}

test('a decision on the last attempt still lets the job run again', async () => {
  const held = await heldEffect({ max_attempts: 1 });
  assert.equal(held.attempt, 1);
  await effects.resolveEffect(mail.effect_key, { ...operator, decision: 'confirm', receipt: { id: 7 } });
  const next = await core.claim();
  assert.equal(next.job.job_id, held.job.job_id);
  assert.equal(value(await store.complete(next, null)).state, 'completed');
});

test('a decision is refused, and changes nothing, when it is not awaited', async () => {
  const resolve = (decision: string, key = mail.effect_key) =>
    effects.resolveEffect(key, { ...operator, decision } as EffectResolveRequest);

  await assert.rejects(resolve('confirm', 'nope'), { name: 'StoreError', code: 'not_found' });

  await heldEffect();
  for (const decision of ['ignore', 'constructor']) {
    await assert.rejects(resolve(decision), { name: 'StoreError', code: 'bad_request' });
  }
  await resolve('confirm');
  await assert.rejects(resolve('resend'), { name: 'StoreError', code: 'conflict', message: /pending, not held/ });

  // Held again for another reason: the confirmed effect must not become sendable.
  const claim = await core.claim();
  value(await store.hold(claim, 'other effect'));
  await assert.rejects(resolve('resend'), { name: 'StoreError', code: 'conflict', message: /already confirmed/ });
  await assert.rejects(resolve('abandon'), { name: 'StoreError', code: 'conflict' });
  assert.equal((await effects.getEffect(mail.effect_key))?.state, 'confirmed');
  assert.equal((await core.job(claim.job.job_id)).state, 'held');
});

test('two operators cannot both decide the same effect', async () => {
  await heldEffect();
  const results = await Promise.allSettled([
    effects.resolveEffect(mail.effect_key, { ...operator, decision: 'confirm', receipt: { id: 7 } }),
    effects.resolveEffect(mail.effect_key, { ...operator, decision: 'resend' }),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
});

test('listHeldEffects returns unknown effects of held jobs, oldest first', async () => {
  const jobs: string[] = [];
  for (const key of ['b', 'a', 'c']) {
    const claim = await core.start();
    for (const suffix of ['unknown', 'intent']) {
      value(await effects.beginEffect(claim, { ...mail, effect_key: `${key}:${suffix}` }));
    }
    value(await effects.recordAttempt(claim, `${key}:unknown`, { outcome: 'unknown', error: 'x' }));
    // The last job is not held: its worker is still running.
    if (key !== 'c') value(await store.hold(claim, 'x'));
    jobs.push(claim.job.job_id);
  }
  const held = await effects.listHeldEffects(10);
  assert.deepEqual(held.map(({ effect, job }) => [effect.effect_key, job.job_id]), [['b:unknown', jobs[0]], ['a:unknown', jobs[1]]]);
  assert.deepEqual(held[0]!.effect, await effects.getEffect('b:unknown'));
  assert.deepEqual(held[0]!.job, await core.job(jobs[0]!));
  assert.equal((await effects.listHeldEffects(1)).length, 1);
});

for (const cause of ['expired', 'failed']) {
  test(`final ${cause} attempt with a pending intent remains resolvable`, async () => {
    const claim = await core.start({ max_attempts: 1 });
    value(await effects.beginEffect(claim, mail));
    if (cause === 'expired') {
      await core.sql("update bp_jobs set lease_until = now() - interval '1 second'");
      const { sweep } = await import('../sweeper.js');
      assert.deepEqual(await sweep(core.pool), { scanned: 1, released: 0, failed: 0 });
    } else {
      value(await store.fail(claim, 'crashed'));
    }
    assert.equal((await core.job(claim.job.job_id)).state, 'held');
    assert.equal((await effects.listHeldEffects(1))[0]?.effect.state, 'unknown');
    await effects.resolveEffect(mail.effect_key, { ...operator, decision: 'confirm', receipt: 42 });
    assert.equal(value(await store.complete(await core.claim(), 42)).state, 'completed');
  });
}

test('Postgres takeover cannot reuse the previous worker’s in-flight resend grant', async () => {
  const receiver = new Receiver();
  receiver.id = 'mail';
  const engine = createEffectEngine({ store: effects, jobStore: store, drivers: [receiver] });
  await heldEffect();
  await effects.resolveEffect(mail.effect_key, { ...operator, decision: 'resend' });
  const gate = receiver.freezeNext();
  const original = engine.perform(await core.claim('sending'), mail);
  await gate.entered;
  try {
    await core.sql("update bp_jobs set lease_until=now() - interval '1 second'");
    const replay = value(await engine.perform(await core.claim('replacement'), mail));
    assert.equal(replay.status, 'unknown');
    assert.equal((await effects.listHeldEffects(1)).length, 1);
  } finally {
    gate.release();
  }
  assert.deepEqual(await original, FENCED_OUT);
  assert.equal(receiver.applied.length, 1);
  assert.deepEqual(receiver.calls, ['query:2', 'send:2', 'query:3']);
});

test('migrating a legacy intent twice never invents permission to send', async () => {
  await heldEffect();
  await effects.resolveEffect(mail.effect_key, { ...operator, decision: 'resend' });
  // Simulate the previous schema in this test file's private search_path.
  await core.sql('alter table bp_effects drop column resend_authorized');
  await core.sql('delete from bp_schema_version where version >= 2');
  assert.equal(await migrate(core.pool), 3);
  assert.equal(await migrate(core.pool), 3);
  const replay = value(await effects.beginEffect(await core.claim(), mail));
  assert.equal(replay.effect.attempts, 1);
  assert.equal(replay.resendAuthorized, undefined);
});
