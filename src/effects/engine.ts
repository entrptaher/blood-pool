import type { DestinationContext, DestinationDriver, EffectRecord, SendResult } from '../contract.js';
import type { EffectEngine, EffectStore, JobStore } from '../ports.js';

export interface EffectEngineOptions {
  store: Pick<EffectStore, 'beginEffect' | 'recordAttempt'>;
  jobStore: Pick<JobStore, 'hold'>;
  drivers: readonly DestinationDriver[] | ReadonlyMap<string, DestinationDriver>;
  timeout_ms?: number;
  signal?: AbortSignal;
}

async function dispatch(
  driver: DestinationDriver,
  effect: EffectRecord,
  created: boolean,
  resendAuthorized: boolean,
  ctx: DestinationContext,
): Promise<SendResult> {
  const { effect_key, request } = effect;
  try {
    ctx.signal.throwIfAborted();
    if (!created) {
      // Even an intent with zero recorded attempts can have a POST in flight.
      if (!driver.capabilities.query) {
        return { outcome: 'unknown', reason: 'prior dispatch cannot be queried' };
      }
      const result = await driver.query(effect_key, request, ctx);
      if (result.found) return { outcome: 'accepted', receipt: result.receipt };
      ctx.signal.throwIfAborted();
      // A destination that does not deduplicate can only be asked about effects it has already
      // applied, so a miss cannot exclude a request that is still in flight. A key with no recorded
      // outcome, or one whose last outcome is unknown, is therefore never sent again automatically:
      // only an operator decision, which records an outcome, authorises another send.
      if (!driver.capabilities.dedupe && !resendAuthorized) {
        return {
          outcome: 'unknown',
          reason: 'a previous dispatch of this effect may still be in flight and the destination does not deduplicate',
        };
      }
    }
  } catch (error) {
    // A failed lookup is never evidence that the effect is missing.
    return { outcome: 'unknown', reason: error instanceof Error ? error.message : 'destination unavailable' };
  }

  let sent: SendResult;
  try {
    sent = await driver.send(effect_key, request, ctx);
  } catch (error) {
    sent = { outcome: 'unknown', reason: error instanceof Error ? error.message : 'destination unavailable' };
  }

  // A lost reply can hide a successful send. Ask once under the driver's
  // normal query deadline. A miss or failed read never grants another send.
  if (sent.outcome === 'unknown' && driver.capabilities.query && !ctx.signal.aborted) {
    try {
      const result = await driver.query(effect_key, request, ctx);
      if (result.found === true) return { outcome: 'accepted', receipt: result.receipt };
    } catch {
      // Preserve the original delivery error for review.
    }
  }
  return sent;
}

export function createEffectEngine({
  store, jobStore, drivers, timeout_ms = 30_000, signal = new AbortController().signal,
}: EffectEngineOptions): EffectEngine {
  const registry = new Map<string, DestinationDriver>();
  for (const driver of drivers.values()) {
    if (registry.has(driver.id)) throw new Error(`duplicate destination: ${driver.id}`);
    registry.set(driver.id, driver);
  }

  return {
    drivers: () => new Map(registry),

    async perform(claim, req) {
      const start = await store.beginEffect(claim, req);
      if (!start.ok) return start;
      const { effect, created } = start.value;
      if (effect.job_id !== claim.job.job_id || effect.destination !== req.destination) {
        return { ok: true, value: { status: 'failed', reason: 'effect key belongs to another job or destination' } };
      }
      switch (effect.state) {
        case 'confirmed':
          return { ok: true, value: { status: 'confirmed', receipt: effect.receipt, attempts: effect.attempts } };
        case 'abandoned':
          return { ok: true, value: { status: 'failed', reason: 'abandoned by operator' } };
        case 'failed':
          return { ok: true, value: { status: 'failed', reason: effect.last_error ?? 'destination refused' } };
      }

      const driver = registry.get(effect.destination);
      if (!driver) throw new Error(`unconfigured destination: ${effect.destination}`);
      const result = await dispatch(driver, effect, created, start.value.resendAuthorized === true, {
        job_id: claim.job.job_id, attempt: claim.attempt, timeout_ms, signal,
      });
      const attempt = result.outcome === 'accepted'
        ? result
        : { outcome: result.outcome, error: result.reason };
      const saved = await store.recordAttempt(claim, effect.effect_key, attempt);
      if (!saved.ok) return saved;

      switch (result.outcome) {
        case 'accepted': {
          const { receipt, attempts } = saved.value;
          return { ok: true, value: { status: 'confirmed', receipt, attempts } };
        }
        case 'refused':
          return { ok: true, value: { status: 'failed', reason: result.reason } };
        case 'unknown': {
          const held = await jobStore.hold(claim, result.reason);
          if (!held.ok) return held;
          const { effect_key, destination, attempts } = saved.value;
          const evidence = { effect_key, destination, attempts };
          return { ok: true, value: { status: 'unknown', reason: result.reason, evidence } };
        }
      }
    },
  };
}
