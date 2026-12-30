import { resolve } from 'node:path';
import type { AdapterInvocation, Claim, DestinationDriver } from './contract.js';
import { startControlServer } from './control/server.js';
import { createAdmission } from './core/admission.js';
import { createEffectStore, createJobStore } from './core/store.js';
import type { Pool } from './db/pool.js';
import { createEffectEngine } from './effects/index.js';
import type { EffectEngine, EffectStore, JobStore, Sandbox } from './ports.js';
import { createOlostepSandbox } from './sandbox/olostep.js';
import { createSandbox, type EgressEvent } from './sandbox/index.js';
import { createWorker } from './worker.js';

export interface RuntimeOptions {
  pool: Pool;
  /** Keep a caller-managed pool open after this runtime shuts down. */
  keepPoolOpen?: boolean;
  requireFinalStep?: boolean;
  /** Host capability, never taken from a job payload. One broker per attempt. */
  preventBrowserReplay?: boolean;
  liveSession?: boolean;
  browserFactory?: (workDir: string, claim: Claim) => {request(value: unknown): Promise<unknown>; close(): Promise<void>};
  adaptersDir: string;
  olostepBinary?: string;
  workRoot: string;
  drivers?: Map<string, DestinationDriver>;
  concurrency?: number;
  leaseSeconds?: number;
  allowDegradedIsolation?: boolean;
}

export interface Runtime {
  store: JobStore;
  effectStore: EffectStore;
  effects: EffectEngine;
  sandbox: Sandbox;
  /** Each attempt needs a separate server bound to its own claim. */
  control: typeof startControlServer;
  /** Resolves after validation and probing, with the worker running in the background. */
  start(): Promise<void>;
  /** Stops the worker and closes the supplied pool. */
  stop(options?: { drain?: boolean }): Promise<void>;
}

export function createRuntime(opts: RuntimeOptions): Runtime {
  const { pool, drivers = new Map(), allowDegradedIsolation = false } = opts;
  const store = createJobStore(pool);
  const effectStore = createEffectStore(pool);
  const effects = createEffectEngine({ store: effectStore, jobStore: store, drivers });
  const admission = createAdmission(pool, { allowDegradedIsolation });

  // launch passes the original invocation to its proxy hook. Even two generations of the
  // same job in this process must write through their own fence.
  const egress = new WeakMap<AdapterInvocation, (event: EgressEvent) => Promise<void>>();
  const adaptersDir = resolve(opts.adaptersDir);
  const sandbox = opts.olostepBinary !== undefined ? createOlostepSandbox(opts.olostepBinary) : createSandbox({
    allowDegradedIsolation,
    readOnlyBinds: [adaptersDir],
    onEgressRequest: (event, invocation) => egress.get(invocation)?.(event),
  });

  const services = { store, effectStore, effects, sandbox, control: startControlServer };
  const worker = createWorker({
    ...opts, adaptersDir, workRoot: resolve(opts.workRoot), ...services, admission, egress,
  });
  return { ...services, ...worker };
}
