/** This module belongs to the sandbox bundle. Never import worker-side code here. */
import { connect, effectKey, FencedOutError, readInvocation, type Bp } from '../sdk/index.js';
import type { Browser } from 'playwright-core';
import type { PlaywrightEngine } from './playwright.js';
import { createBrowserClient } from './browser-client.js';

export interface Job<Data = any> {
  id: string;
  name: string;
  data: Data;
  attempt: number;
}

export interface BrowserWrite<Receipt> {
  /** Include this reference in the actual write and return a JSON receipt. */
  submit(reference: string): Promise<Receipt>;
  /** Return null only for a missing receipt. Throw for network or validation errors. */
  lookup(reference: string): Promise<Receipt | null>;
  /** Only when the destination atomically enforces uniqueness of this reference. */
  destinationDeduplicates?: boolean;
}

export interface Context<B = ReturnType<typeof createBrowserClient>> {
  /** Checkpoints are sequential. On replay the callback is skipped and the saved JSON is returned. */
  step<T>(name: string, run: () => T | Promise<T>): Promise<T>;
  /** A separate checkpoint. The runtime dispatches the request and returns the confirmed receipt. */
  effect<Receipt = unknown>(destination: string, request: unknown, name?: string): Promise<Receipt>;
  /** Persist intent before submit. Look up an uncertain outcome before considering a retry. */
  browserWrite<R>(name: string, action: BrowserWrite<R>): Promise<{ via: 'lookup' | 'post'; receipt: R }>;
  fetch: Bp['fetch'];
  browser: B;
  /** Set for checkpoint failover workers. A recovered page has a new JS runtime. */
  browserSession?: 'created' | 'resumed' | 'recovered';
}

export type Processor<Data = any, Result = unknown, B = ReturnType<typeof createBrowserClient>> =
  (job: Job<Data>, ctx: Context<B>) => Result | Promise<Result>;
export type PlaywrightContext = Context<Browser>;
export type PlaywrightProcessor<Data = any, Result = unknown> = Processor<Data, Result, Browser>;

const FINAL = '$result';
class Held extends Error {}

/** Entry point called by pack() in the adapter process, never by the supervisor. */
export async function runHandler(
  queue: string, load: () => Promise<Processor<any, unknown, any>>, engine?: PlaywrightEngine, live = false,
): Promise<void> {
  const inv = await readInvocation();
  if (inv.adapter !== queue) throw new Error('Processor queue mismatch');
  const payload = inv.payload as { name: string; data: unknown };
  if (!payload || typeof payload.name !== 'string' || !Object.hasOwn(payload, 'data')) {
    throw new Error('Expected a job submitted with Queue.add(name, data)');
  }
  const saved = new Map(inv.steps.map(step => [step.ordinal, step]));
  // The previous process can die between saving the return value and acknowledging
  // the job. Don't even initialize its handler module again in that case.
  if (saved.get(inv.resume_step - 1)?.name === FINAL && saved.size === inv.resume_step) return;

  const bp = await connect(inv);
  let ordinal = 0;
  let busy = false;
  let failure: { error: unknown } | undefined;

  async function checkpoint<T>(name: string, fn: (index: number) => T | Promise<T>): Promise<T> {
    if (failure) throw failure.error;
    if (busy) throw new Error('Await each step or effect before starting another');
    busy = true;
    const index = ordinal++;
    try {
      const prior = saved.get(index);
      if (prior && prior.name !== name) {
        throw new Error(`Step ${index} was "${prior.name}", now "${name}". Keep the checkpoint order stable.`);
      }
      if (prior) return prior.output as T;
      if (index < inv.resume_step) throw new Error(`Missing saved step ${index}`);
      const started = await bp.stepStart({ ordinal: index, name });
      if (started.state === 'completed') return started.output as T;
      const output = await fn(index);
      // Use exactly the same JSON representation on initial execution and replay.
      const done = await bp.stepComplete({ ordinal: index, output: output ?? null });
      return done.output as T;
    } catch (error) {
      // A handler that catches an interrupted step must not commit a later
      // result with an incomplete gap in its history.
      failure = { error };
      throw error;
    } finally {
      busy = false;
    }
  }

  const ctx: Context<Browser | ReturnType<typeof createBrowserClient>> = {
    fetch: bp.fetch,
    browser: createBrowserClient(bp),
    step(name, run) {
      if (typeof name !== 'string' || !name.trim() || name.startsWith('$')) {
        throw new Error('Step names must be non-empty and cannot start with $');
      }
      return checkpoint(name, () => run());
    },
    async browserWrite<R>(name: string, action: BrowserWrite<R>) {
      if (!name?.trim() || typeof action?.lookup !== 'function' || typeof action.submit !== 'function') {
        throw new Error('Expected a named browser write with lookup and submit callbacks');
      }
      const dedupe = action.destinationDeduplicates === true;
      // Bind the recovery policy into the step name. A rollout must never
      // upgrade an ambiguous non-idempotent write to a retryable one.
      const label = JSON.stringify([name, dedupe]);
      let fresh = false;
      const reference = await checkpoint('$intent:' + label, async index => {
        fresh = true;
        return effectKey(inv.job_id, index, name);
      });
      return checkpoint('$receipt:' + label, async () => {
        if (!fresh) {
          const receipt = await action.lookup(reference);
          if (receipt === undefined) throw new Error('Missing lookup result');
          if (receipt !== null) return { via: 'lookup' as const, receipt };
          if (!dedupe) throw new Error('Unconfirmed browser write. Reconcile before resubmitting.');
        }
        const receipt = await action.submit(reference);
        if (receipt == null) throw new Error('Missing submission receipt');
        return { via: 'post' as const, receipt };
      });
    },
    effect<Receipt>(destination: string, request: unknown, name = destination) {
      if (!destination?.trim() || !name?.trim()) throw new Error('Expected an effect destination and name');
      return checkpoint('$effect:' + JSON.stringify([destination, name]), async index => {
        const result = await bp.effect({
          destination, request, step_ordinal: index, effect_key: effectKey(inv.job_id, index, name),
        });
        if (result.status === 'unknown') throw new Held(result.reason);
        if (result.status === 'failed') throw new Error(result.reason);
        return result.receipt as Receipt;
      });
    },
  };

  let browser: Browser | undefined;
  try {
    if (engine) {
      const pw = await import('playwright-core');
      const connection = await bp.browser({ op: 'connect' });
      let endpoint = connection;
      if (live && connection && typeof connection === 'object' && 'endpoint' in connection && 'state' in connection) {
        endpoint = connection.endpoint;
        const state = connection.state;
        if (state !== 'created' && state !== 'resumed' && state !== 'recovered') throw new Error('Invalid session state');
        ctx.browserSession = state;
      }
      if (typeof endpoint !== 'string') throw new Error('Missing Playwright socket');
      browser = live
        ? await pw.chromium.connectOverCDP(endpoint, { timeout: 30000, noDefaults: true })
        : await pw[engine].connect(endpoint, { timeout: 15000 });
      ctx.browser = browser;
    }
    const processJob = await load();
    if (typeof processJob !== 'function') throw new Error('The processor module must export a default function');
    const result = await processJob({
      id: inv.job_id, name: payload.name, data: payload.data, attempt: inv.attempt,
    }, ctx);
    await checkpoint(FINAL, () => result);
  } catch (error) {
    if (error instanceof FencedOutError || bp.fenced) process.exitCode = 9;
    else if (error instanceof Held) process.exitCode = 2;
    else throw error;
  } finally {
    await browser?.close().catch(() => {});
    await bp.close();
  }
}
