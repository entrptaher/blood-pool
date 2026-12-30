import { randomUUID } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type {
  AdapterInvocation, AdapterManifest, AdmissionDecision, Claim, ControlApi, FencedResult,
} from './contract.js';
import type { ControlServer } from './control/server.js';
import type { CandidateAdmission } from './core/admission.js';
import { StoreError } from './core/errors.js';
import { registerWorker } from './core/registry.js';
import { sweep } from './core/sweeper.js';
import { closePool } from './db/pool.js';
import type { Runtime, RuntimeOptions } from './index.js';
import type { SandboxCapabilities, SandboxExit, SandboxHandle } from './ports.js';
import {
  IsolationUnavailableError, resolveCommand, SANDBOX_WORK_DIR, validateManifest, type EgressEvent,
} from './sandbox/index.js';

import { validateOffline } from './sandbox/olostep.js';

type WorkerOptions = RuntimeOptions & Omit<Runtime, 'start' | 'stop'> & {
  admission: CandidateAdmission;
  egress: WeakMap<AdapterInvocation, (event: EgressEvent) => Promise<void>>;
};

const packageRoot = fileURLToPath(new URL('../', import.meta.url));

async function loadManifests({ adaptersDir, effects, olostepBinary }: WorkerOptions) {
  const drivers = effects.drivers();
  const manifests = new Map<string, AdapterManifest>();
  for (const entry of await readdir(adaptersDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = join(adaptersDir, entry.name, 'manifest.json');
    const raw = JSON.parse(await readFile(file, 'utf8'));
    // validateManifest requires an absolute executable, including for the bundled "node" commands.
    const argv = raw?.command;
    const resolvable = Array.isArray(argv) && argv.every(arg => typeof arg === 'string') && argv[0]?.trim();
    const backend = olostepBinary === undefined ? 'bubblewrap' : 'olostep';
    if ((raw?.runtime ?? 'bubblewrap') !== backend) throw new Error(`wrong worker backend for ${file}`);
    const manifest = backend === 'olostep' ? validateOffline(raw)
      : validateManifest(resolvable ? resolveCommand(raw, packageRoot) : raw);
    if (manifests.has(manifest.name)) throw new Error(`duplicate adapter: ${manifest.name}`);
    for (const id of Object.keys(manifest.destinations)) {
      if (!drivers.has(id)) throw new Error(`${file}: unconfigured destination: ${id}`);
    }
    manifests.set(manifest.name, manifest);
  }
  return manifests;
}

async function admit(
  { admission, effectStore }: WorkerOptions, claim: Claim, manifest: AdapterManifest,
  capabilities: SandboxCapabilities, capacity: number,
) {
  const { tenant, job_id } = claim.job;
  const destinations = Object.keys(manifest.destinations);
  const { limits, running } = await admission.measure(tenant, destinations);
  // measure sees the claim we just made. A service counts this job only if an earlier
  // attempt already declared an effect there, and counts it once per distinct destination.
  running.global--;
  running.tenant--;
  if (claim.generation > 1 && destinations.some(id => running.destinations[id])) {
    const previous = await effectStore.listEffects(job_id);
    const used = new Set(previous.map(effect => effect.destination));
    for (const id of destinations) {
      if (used.has(id)) running.destinations[id] = Math.max(0, (running.destinations[id] ?? 0) - 1);
    }
  }
  return admission.decide({
    tenant, destinations, limits, running, capacity, capabilities,
    runtime: manifest.runtime, trust: manifest.trust, resources: manifest.resources,
  });
}

type Decline = Pick<Extract<AdmissionDecision, { admit: false }>, 'reason' | 'detail'>;
type DeclineClaim = (claim: Claim, decision: Decline) => Promise<void>;

export function createWorker(opts: WorkerOptions): Pick<Runtime, 'start' | 'stop'> {
  const { pool, store, sandbox, concurrency = 4, leaseSeconds = 30 } = opts;
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new RangeError('invalid concurrency');
  if (!Number.isFinite(leaseSeconds) || leaseSeconds <= 0) throw new RangeError('invalid leaseSeconds');

  const workerId = randomUUID();
  const shutdown = new AbortController();
  const { signal } = shutdown;
  setMaxListeners(concurrency + 2, signal); // adapters, idle poll and sweep timer
  const backoff = new Map<string, { ms: number; until: number }>();
  let registration: Awaited<ReturnType<typeof registerWorker>> | undefined;
  let draining = false;
  const running = new Set<Promise<void>>();
  const pause = (ms: number) => delay(ms, undefined, { signal }).catch(() => {});

  const decline: DeclineClaim = async (claim, { reason, detail }) => {
    const { job_id, adapter } = claim.job;
    const previous = backoff.get(adapter);
    const ms = previous ? Math.min(4_000, previous.ms * 2) : 250;
    // release makes this job immediately eligible, also for every other slot in this worker.
    const wait = { ms, until: Infinity };
    backoff.set(adapter, wait);
    try {
      const logged = await store.event(claim, job_id, 'admission_declined', {
        reason, detail, backoff_ms: ms, generation: claim.generation,
      });
      if (logged.ok) await store.release(claim, reason);
    } finally {
      wait.until = performance.now() + ms;
    }
  };

  async function schedule(manifests: Map<string, AdapterManifest>, caps: SandboxCapabilities) {
    const names = [...manifests.keys()];
    while (!signal.aborted && !draining) {
      if (running.size >= concurrency) {
        await Promise.race(running);
        continue;
      }
      // Serialize claim and admission, then let the admitted attempts run concurrently.
      const now = performance.now();
      const adapters = names.filter(name => (backoff.get(name)?.until ?? 0) <= now);
      try {
        const claim = adapters.length ? await store.claim(workerId, leaseSeconds, { adapters }) : null;
        if (!claim) {
          await pause(100);
          continue;
        }
        const manifest = manifests.get(claim.job.adapter)!;
        if (signal.aborted || draining) {
          await store.release(claim, 'worker shutdown');
          break;
        }
        let decision: AdmissionDecision;
        try {
          decision = await admit(opts, claim, manifest, caps, concurrency - running.size);
        } catch (error) {
          await store.release(claim, 'admission measurement failed');
          throw error;
        }
        if (signal.aborted || draining) {
          await store.release(claim, 'worker shutdown');
          break;
        }
        if (!decision.admit) {
          await decline(claim, decision);
          continue;
        }
        const task = runAttempt(opts, claim, manifest, caps, leaseSeconds, signal, decline)
          .then(completed => { if (completed) backoff.delete(manifest.name); })
          .catch(error => console.error('worker attempt error', claim.job.job_id, error))
          .finally(() => running.delete(task));
        running.add(task);
      } catch (error) {
        console.error('worker claim or admission error', error);
        await pause(500);
      }
    }
    await Promise.all(running);
  }

  async function sweepLoop() {
    const interval = Math.min(10_000, Math.max(1_000, leaseSeconds * 1_000 / 3));
    while (!signal.aborted) {
      try {
        await sweep(pool);
      } catch (error) {
        console.error('worker sweep error', error);
      }
      await pause(interval);
    }
  }

  let starting: Promise<void> | undefined;
  let stopping: Promise<void> | undefined;
  let loops: Promise<void>[] = [];

  async function start() {
    const manifests = await loadManifests(opts);
    await mkdir(opts.workRoot, { recursive: true, mode: 0o700 });
    const caps = await sandbox.probe();
    console.info('sandbox capabilities', JSON.stringify(caps));
    if (!signal.aborted) {
      registration = await registerWorker(pool, workerId, [...manifests.keys()], concurrency);
      loops = [schedule(manifests, caps), sweepLoop()];
    }
  }

  async function stop({ drain = false } = {}) {
    draining = true;
    if (!drain) shutdown.abort();
    await starting?.catch(() => {}); // start() reports its own validation/probe errors.
    try {
      if (drain && registration) {
        await registration.drain().catch(err => console.error('worker drain heartbeat failed', err));
        await loops[0]; // Finish in-flight attempts with lease renewals still running.
        shutdown.abort();
      }
      await Promise.all(loops);
    } finally {
      shutdown.abort();
      try { await registration?.remove(); }
      finally { if (!opts.keepPoolOpen) await closePool(pool); }
    }
  }

  return {
    start: () => signal.aborted ? Promise.reject(new Error('worker stopped')) : starting ??= start(),
    stop: options => stopping ??= stop(options),
  };
}

function exitFailure(exit: SandboxExit): string | null {
  if (exit.oom) return 'adapter out of memory (oom)';
  if (exit.timedOut) return 'adapter timeout';
  if (exit.signal) return `adapter signal ${exit.signal}`;
  return exit.code === 0 ? null : `adapter exit ${exit.code}`;
}

/** A claim, its private control socket, and all outstanding writes share one lifetime. */
async function runAttempt(
  opts: WorkerOptions, claim: Claim, manifest: AdapterManifest, caps: SandboxCapabilities,
  leaseSeconds: number, signal: AbortSignal, decline: DeclineClaim,
): Promise<boolean> {
  const { store, effects } = opts;
  const { job, generation, attempt, resume_step } = claim;
  const { job_id, tenant, adapter, payload } = job;
  const pending = new Set<Promise<unknown>>();
  let owned = true;
  let handle: SandboxHandle | undefined;
  let server: ControlServer | undefined;
  let killTimer: NodeJS.Timeout | undefined;
  let renewing: Promise<void> | undefined;
  let browser: ReturnType<NonNullable<RuntimeOptions['browserFactory']>> | undefined;
  let workDir = '';
  let noReplay = false;
  const replayWarning = 'Playwright attempt interrupted. Check external actions before resubmitting.';
  let browserBusy = false;
  let browserClosed = false;
  function closeBrowser() {
    browserClosed = true;
    return browser?.close().catch(err => console.error('browser cleanup failed', err));
  }

  function stopAdapter() {
    if (!handle || killTimer) return;
    handle.kill(manifest.stop.signal);
    if (manifest.stop.signal !== 'SIGKILL') {
      killTimer = setTimeout(() => handle?.kill('SIGKILL'), manifest.stop.grace_ms);
    }
  }

  function lostClaim() {
    if (!owned) return;
    owned = false;
    void closeBrowser();
    clearInterval(heartbeat);
    clearTimeout(killTimer);
    // Reject every further RPC immediately. Give the socket a chance to deliver the fatal
    // response and the SDK a chance to exit before enforcing it on an uncooperative adapter.
    if (handle) killTimer = setTimeout(() => handle?.kill('SIGKILL'), 150);
  }

  function fenced(): never {
    lostClaim();
    throw Object.assign(new Error('fenced_out'), { code: 'fenced_out' });
  }

  async function write<T>(fn: () => Promise<FencedResult<T>>): Promise<T> {
    if (!owned) fenced();
    const operation = fn();
    pending.add(operation);
    try {
      const result = await operation;
      if (!result.ok || !owned) fenced();
      return result.value;
    } catch (error) {
      if (error instanceof StoreError && error.code === 'conflict') {
        throw new StoreError('bad_request', error.message);
      }
      throw error;
    } finally {
      pending.delete(operation);
    }
  }

  const event = (kind: string, detail: unknown) => write(() => store.event(claim, job_id, kind, detail));
  const api: ControlApi = {
    stepStart: req => write(() => store.stepStart(claim, req)),
    stepComplete: req => write(() => store.stepComplete(claim, req.ordinal, req.output)),
    artifact: req => write(() => store.recordArtifact(claim, req)),
    progress: req => event('progress', req),
    log: req => event('log', req),
    async browser(req) {
      if (!opts.browserFactory || browserClosed || signal.aborted) {
        throw new StoreError('bad_request', 'browser access disabled');
      }
      if (browserBusy) throw new StoreError('bad_request', 'await the previous browser operation');
      browserBusy = true;
      try {
        // Validate the live claim on the database clock before each host operation.
        // Do not record page content, URLs or arguments in the event log.
        await event('browser_request', {});
        if (!owned || browserClosed || signal.aborted) fenced();
        browser ??= opts.browserFactory(workDir, claim);
        const result = await browser.request(req);
        if (opts.preventBrowserReplay) {
          // Persist before returning a connection to the processor. A takeover
          // must see this even if we die before recording an attempt outcome.
          await event('playwright_no_replay', { generation });
          noReplay = true;
        }
        if (!owned || browserClosed || signal.aborted) fenced();
        return result;
      } finally {
        browserBusy = false;
      }
    },
    async effect(req) {
      if (!Object.hasOwn(manifest.destinations, req.destination)) {
        throw new StoreError('bad_request', 'destination is not declared by this adapter');
      }
      // Effect keys are globally unique. Only the job that owns the prefix may claim a key.
      if (!req.effect_key.startsWith(`${job_id}:`)) {
        throw new StoreError('bad_request', 'effect_key must start with this job id');
      }
      const outcome = await write(() => effects.perform(claim, req));
      if (outcome.status === 'unknown') {
        // The engine already ended the attempt with hold(). An operator may resolve it
        // before this adapter even exits. Never act on that newer state.
        lostClaim();
      }
      return outcome;
    },
  };

  const heartbeat = setInterval(() => {
    if (renewing || !owned) return;
    renewing = store.renew(claim, leaseSeconds)
      .then(result => { if (!result.ok) lostClaim(); })
      .catch(error => {
        console.error('worker lease renewal error', job_id, error);
        lostClaim();
      })
      .finally(() => { renewing = undefined; });
  }, Math.max(1, leaseSeconds * 1_000 / 3));

  const completedSteps = async () => (await store.listSteps(job_id))
    .filter(step => step.state === 'completed' && step.code_version === job.code_version);

  let exit: SandboxExit | undefined;
  let launchError: unknown;
  try {
    if (!signal.aborted) {
      const steps = await completedSteps();
      const offline = manifest.runtime === 'olostep';
      if (offline && steps.length) {
        // The previous worker committed the only output but lost the terminal write.
        return (await store.complete(claim, steps[0]!.output)).ok;
      }
      if (generation > 1) {
        // A previous attempt may have saved its final result before losing its lease.
        if (opts.requireFinalStep && steps.at(-1)?.name === '$result') {
          return (await store.complete(claim, steps.at(-1)!.output)).ok;
        }
        const prior = await opts.pool.query<{kind: string}>(
          "select kind from bp_events where job_id = $1 and kind in ('playwright_no_replay','live_browser')", [job_id]);
        const blocked = prior.rows.some(r => r.kind === 'playwright_no_replay');
        if (blocked || (!opts.liveSession && prior.rows.length)) {
          await store.fail(claim, blocked ? replayWarning : 'This job requires its original live browser host', { retry: false });
          return false;
        }
      }
      workDir = offline ? '' : await mkdtemp(join(opts.workRoot, 'attempt-'));
      const controlSocket = join(workDir, 'control.sock');
      const invocation: AdapterInvocation = {
        job_id, tenant, adapter, payload, attempt, generation, resume_step,
        steps: steps.map(({ ordinal, name, output }) => ({ ordinal, name, output })),
        work_dir: SANDBOX_WORK_DIR, control_socket: '/run/bp/control.sock',
      };
      if (offline) await api.stepStart({ ordinal: 0, name: 'offline' });
      else server = await opts.control(api, controlSocket);
      opts.egress.set(invocation, detail => event('egress', detail));
      if (manifest.trust === 'untrusted' && !caps.pid && opts.allowDegradedIsolation === true) {
        const detail = { adapter, generation, missing: ['pid'], reason: caps.detail.pid };
        await event('degraded_isolation', detail);
        console.warn('degraded isolation', job_id, JSON.stringify(detail));
      }
      if (owned && !signal.aborted) {
        // launch owns the per-manifest egress proxy and sends the invocation once, then EOF.
        handle = await opts.sandbox.launch({ manifest, invocation, workDir, controlSocket });
        signal.addEventListener('abort', stopAdapter, { once: true });
        if (!owned) handle.kill('SIGKILL');
        else if (signal.aborted) stopAdapter();
        exit = await handle.wait();
        if (offline && owned && !signal.aborted && !exitFailure(exit)) {
          if (exit.output === undefined) throw new Error('missing offline result');
          await api.stepComplete({ ordinal: 0, output: exit.output });
        }
      }
    }
  } catch (error) {
    launchError = error;
  } finally {
    signal.removeEventListener('abort', stopAdapter);
    handle = undefined;
    clearTimeout(killTimer);
    await server?.close();
    await closeBrowser();
    // Closing a socket does not cancel an already-dispatched effect. Account for its
    // result (possibly a hold) before deciding the job's outcome or closing the pool.
    await Promise.allSettled(pending);
    clearInterval(heartbeat);
    await renewing;
  }

  if (!owned || (manifest.runtime !== 'olostep' && exit?.code === 9 && !exit.timedOut && !exit.oom)) return false;
  if (signal.aborted) {
    await store.release(claim, 'worker shutdown');
    return false;
  }
  if (launchError instanceof IsolationUnavailableError) {
    await decline(claim, { reason: launchError.reason, detail: launchError.message });
    return false;
  }
  const failure = exit && !launchError ? exitFailure(exit) : `adapter launch failed: ${String(launchError)}`;
  if (failure) {
    await store.fail(claim, noReplay ? replayWarning : failure, { retry: !noReplay && attempt < job.max_attempts });
    return false;
  }
  const last = (await completedSteps()).at(-1);
  if (opts.requireFinalStep && last?.name !== '$result') {
    await store.fail(claim, noReplay ? replayWarning : 'processor exited without a result checkpoint', { retry: !noReplay && attempt < job.max_attempts });
    return false;
  }
  return (await store.complete(claim, last?.output ?? null)).ok;
}
