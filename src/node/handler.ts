/** This module belongs to the sandbox bundle. Never import worker-side code here. */
import { connect, effectKey, FencedOutError, readInvocation, type Bp } from '../sdk/index.js';
import { createBrowserClient } from './browser-client.js';

export interface Job<Data = any> {
  id: string;
  name: string;
  data: Data;
  attempt: number;
}

export interface Context {
  /** Checkpoints are sequential. On replay the callback is skipped and the saved JSON is returned. */
  step<T>(name: string, run: () => T | Promise<T>): Promise<T>;
  /** A separate checkpoint. The runtime dispatches the request and returns the confirmed receipt. */
  effect<Receipt = unknown>(destination: string, request: unknown, name?: string): Promise<Receipt>;
  fetch: Bp['fetch'];
  browser: ReturnType<typeof createBrowserClient>;
}

export type Processor<Data = any, Result = unknown> = (job: Job<Data>, ctx: Context) => Result | Promise<Result>;

const FINAL = '$result';
class Held extends Error {}

/** Entry point called by pack() in the adapter process, never by the supervisor. */
export async function runHandler(queue: string, load: () => Promise<Processor>): Promise<void> {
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

  const ctx: Context = {
    fetch: bp.fetch,
    browser: createBrowserClient(bp),
    step(name, run) {
      if (typeof name !== 'string' || !name.trim() || name.startsWith('$')) {
        throw new Error('Step names must be non-empty and cannot start with $');
      }
      return checkpoint(name, () => run());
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

  try {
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
    await bp.close();
  }
}
