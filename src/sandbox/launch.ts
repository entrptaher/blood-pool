import { spawn } from 'node:child_process';
import { closeSync, constants, existsSync, fstatSync, ftruncateSync, mkdtempSync, openSync, realpathSync, rmSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { AdapterInvocation } from '../contract.js';
import type { SandboxExit, SandboxHandle, SandboxPlan } from '../ports.js';
import { bwrapArgs, checkMountPoint, isWithin, SANDBOX_WORK_DIR, type Bind } from './bwrap.js';
import {
  cgroupOf, cgroupProcs, cpuPercentFor, killCgroup, limitMismatches, newUnitName,
  readCounter, RESOURCE_DEFAULTS, scopeArgs, systemdEnv, type ScopeLimits,
} from './cgroup.js';
import { startEgressProxy, type EgressEvent, type EgressOptions, type EgressProxy } from './egress.js';
import { errorMessage, IsolationUnavailableError, LaunchError, type Boundary } from './errors.js';
import { findBinary } from './exec.js';
import { validateManifest } from './manifest.js';
import { assertIsolation } from './policy.js';
import type { ProbeOptions, ProbeReport } from './probe.js';
import { childrenOf, decodeStatus, onLines, signalPid, SUPERVISOR_SCRIPT } from './supervisor.js';

export const SANDBOX_EGRESS_SOCKET = '/run/bp/egress.sock';
const START_TIMEOUT_MS = 15_000;

export interface LaunchOptions extends ProbeOptions {
  /** Lets untrusted adapters run without the `pid` boundary. */
  allowDegradedIsolation?: boolean;
  /** Host paths exposed read-only at the same path inside the sandbox, e.g. adapter code. */
  readOnlyBinds?: string[];
  /** Called for every request through an egress proxy that launch created. */
  onEgressRequest?: (event: EgressEvent, invocation: AdapterInvocation) => void | Promise<void>;
  egress?: Omit<EgressOptions, 'onRequest'>;
  /** File names, inside the work dir, that receive stdout and stderr. */
  outputFiles?: { stdout?: string; stderr?: string };
}

export interface LaunchedSandbox extends SandboxHandle {
  /** Host paths of the captured output. */
  stdoutPath: string;
  stderrPath: string;
  unit: string;
  /** Host path of the scope's cgroup directory. */
  cgroupPath: string;
}

function hostPath(path: unknown, what: string, kind: 'dir' | 'socket' | 'any'): string {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new LaunchError(`${what} must be an absolute path`);
  try {
    const real = realpathSync(path);
    const st = statSync(real);
    if (kind === 'dir' && !st.isDirectory()) throw new Error('not a directory');
    if (kind === 'socket' && !st.isSocket()) throw new Error('not a unix socket');
    return real;
  } catch (err) {
    throw new LaunchError(`${what} ${path}: ${errorMessage(err)}`);
  }
}

function mountPoint(path: string, what: string): string {
  try {
    return checkMountPoint(path, what);
  } catch (err) {
    throw new LaunchError(errorMessage(err));
  }
}

function checkInvocation(inv: AdapterInvocation): void {
  if (!inv || typeof inv !== 'object') throw new LaunchError('invocation is required');
  for (const k of ['job_id', 'tenant'] as const) {
    if (typeof inv[k] !== 'string' || inv[k].includes('\0')) throw new LaunchError(`invocation.${k} must be a string`);
  }
  for (const k of ['attempt', 'generation'] as const) {
    if (!Number.isSafeInteger(inv[k])) throw new LaunchError(`invocation.${k} must be an integer`);
  }
}

/** The bundled reference adapters import the built SDK from ../../dist/sdk. */
function bundledCode(command: string[]): string[] {
  const pkg = resolve(fileURLToPath(import.meta.url), '../../..');
  const adapters = [join(pkg, 'adapters'), join(pkg, 'examples', 'local')].find(dir =>
    command.some(a => isAbsolute(a) && isWithin(resolve(a), dir)));
  if (!adapters) return [];
  return [adapters, join(pkg, 'dist', 'sdk'), join(pkg, 'package.json')].filter((p) => existsSync(p));
}

function openOutput(dir: string, name: string): { path: string; fd: number } {
  if (!/^[\w.-]+$/.test(name) || name === '.' || name === '..') throw new LaunchError(`invalid output file name ${name}`);
  const path = join(dir, name);
  let fd: number;
  try {
    // The work dir may hold leftovers from an earlier attempt, so never follow a planted link.
    fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  } catch (err) {
    throw new LaunchError(`cannot open ${path}: ${errorMessage(err)}`);
  }
  const st = fstatSync(fd);
  if (!st.isFile() || st.nlink !== 1) {
    closeSync(fd);
    throw new LaunchError(`refusing to write output to ${path}: not a regular unshared file`);
  }
  ftruncateSync(fd, 0);
  return { path, fd };
}

export async function launchSandbox(plan: SandboxPlan, report: ProbeReport, opts: LaunchOptions = {}): Promise<LaunchedSandbox> {
  const manifest = structuredClone(validateManifest(plan.manifest));
  const caps = report.capabilities;
  assertIsolation(manifest, caps, opts.allowDegradedIsolation === true);
  checkInvocation(plan.invocation);

  if (manifest.runtime === 'olostep') throw new LaunchError('offline VM job cannot run in bubblewrap');
  const bwrap = findBinary('bwrap', opts.bwrapPath);
  if (!bwrap) throw new IsolationUnavailableError(manifest.trust, ['filesystem'], { filesystem: 'bwrap not found' });
  const systemdRun = findBinary('systemd-run', opts.systemdRunPath);
  if (!systemdRun) throw new IsolationUnavailableError(manifest.trust, ['cgroup_memory'], { cgroup_memory: 'systemd-run not found' });

  const workDir = hostPath(plan.workDir, 'workDir', 'dir');
  if (workDir === '/' || workDir === '/tmp') throw new LaunchError(`workDir ${workDir} is too broad`);
  const controlHost = hostPath(plan.controlSocket, 'controlSocket', 'socket');
  const controlInside = mountPoint(plan.invocation.control_socket, 'invocation.control_socket');
  if (controlInside === SANDBOX_WORK_DIR || controlInside === SANDBOX_EGRESS_SOCKET || isWithin(SANDBOX_WORK_DIR, controlInside)) {
    throw new LaunchError(`invocation.control_socket ${controlInside} collides with another mount`);
  }
  const externalEgress = plan.egressSocket === undefined ? null : hostPath(plan.egressSocket, 'egressSocket', 'socket');

  const binds: Bind[] = [];
  for (const p of new Set([...bundledCode(manifest.command), ...(opts.readOnlyBinds ?? [])])) {
    const inside = mountPoint(p, 'readOnlyBinds entry');
    if (isWithin(inside, SANDBOX_WORK_DIR)) throw new LaunchError(`readOnlyBinds entry ${inside} collides with /work`);
    binds.push({ host: hostPath(p, 'readOnlyBinds entry', 'any'), inside });
  }
  binds.push({ host: controlHost, inside: controlInside, socket: true });

  const r = manifest.resources;
  const limits: ScopeLimits = {
    memoryBytes: r.memory_bytes ?? RESOURCE_DEFAULTS.memoryBytes,
    cpuPercent: caps.cgroup_cpu ? cpuPercentFor(r) : undefined,
    pids: caps.cgroup_pids ? (r.pids ?? RESOURCE_DEFAULTS.pids) : undefined,
  };

  const invocation: AdapterInvocation = { ...plan.invocation, work_dir: SANDBOX_WORK_DIR, control_socket: controlInside };
  const input = JSON.stringify(invocation) + '\n';

  const cleanups: Array<() => void | Promise<void>> = [];
  const cleanup = async () => {
    while (cleanups.length) {
      try {
        await cleanups.pop()!();
      } catch {
        // best effort
      }
    }
  };

  try {
    let proxyDir = '';
    let egressHost = externalEgress;
    if (!egressHost) {
      const dir = mkdtempSync('/tmp/bp-egress-');
      proxyDir = dir;
      cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
      const hook = opts.onEgressRequest;
      const proxy: EgressProxy = await startEgressProxy({
        ...opts.egress,
        socketPath: join(dir, 'egress.sock'),
        allowlist: manifest.egress,
        onRequest: hook ? (ev) => hook(ev, plan.invocation) : undefined,
      });
      cleanups.push(() => proxy.close());
      egressHost = proxy.socketPath;
    }
    binds.push({ host: egressHost, inside: SANDBOX_EGRESS_SOCKET, socket: true });

    const out = openOutput(workDir, opts.outputFiles?.stdout ?? 'stdout.log');
    let err: { path: string; fd: number };
    try {
      err = openOutput(workDir, opts.outputFiles?.stderr ?? 'stderr.log');
    } catch (e) {
      closeSync(out.fd);
      throw e;
    }

    const unit = newUnitName();
    const args = [
      ...scopeArgs(unit, limits),
      '/bin/sh', '-c', SUPERVISOR_SCRIPT, 'bp-supervisor', proxyDir,
      bwrap,
      ...bwrapArgs({
        workDir,
        binds,
        pidNamespace: report.pidNamespace,
        freshProc: report.freshProc && caps.pid,
        netNamespace: caps.network,
        statusFd: 5,
        command: manifest.command,
        env: {
          BP_CONTROL_SOCKET: controlInside,
          BP_EGRESS_SOCKET: SANDBOX_EGRESS_SOCKET,
          BP_JOB_ID: invocation.job_id,
          BP_ATTEMPT: String(invocation.attempt),
          BP_GENERATION: String(invocation.generation),
          BP_WORK_DIR: SANDBOX_WORK_DIR,
          BP_TENANT: invocation.tenant,
        },
      }),
    ];

    const child = spawn(systemdRun, args, { env: systemdEnv(), stdio: ['pipe', out.fd, err.fd, 'pipe', 'pipe', 'pipe'] });
    closeSync(out.fd);
    closeSync(err.fd);
    const fromSup = child.stdio[3] as Readable;
    const toSup = child.stdio[4] as Writable;
    const status = (child.stdio as Array<Readable | Writable | null>)[5] as Readable;
    for (const s of [child.stdin!, fromSup, toSup, status]) s.on('error', () => {});

    let cgroup: string | null = null;
    let outer = 0;
    let init = 0;
    let exited = false;
    let timedOut = false;
    let oom = false;
    let rc: number | null = null;
    let startError: Error | null = null;
    const timers = new Set<NodeJS.Timeout>();
    const later = (ms: number, fn: () => void) => {
      const t = setTimeout(() => {
        timers.delete(t);
        fn();
      }, ms);
      timers.add(t);
      return t;
    };
    const clearTimers = () => {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    };

    const inScope = (pid: number) => pid > 0 && cgroup !== null && cgroupProcs(cgroup).includes(pid);
    const hardKill = () => {
      if (exited) return;
      const target = outer || childrenOf(child.pid!).find((p) => childrenOf(p).includes(init)) || 0;
      if (inScope(target)) signalPid(target, 'SIGKILL');
      if (inScope(init)) signalPid(init, 'SIGKILL');
    };
    const softKill = (tries = 50) => {
      if (exited || !inScope(init)) return;
      const target = report.pidNamespace ? childrenOf(init)[0] : init;
      if (target) signalPid(target, 'SIGTERM');
      else if (tries > 0) later(10, () => softKill(tries - 1));
    };
    const kill = (signal: 'SIGTERM' | 'SIGKILL') => (signal === 'SIGKILL' ? hardKill() : softKill());

    let markStarted!: () => void;
    let markFailed!: (e: Error) => void;
    const started = new Promise<void>((res, rej) => {
      markStarted = res;
      markFailed = rej;
    });
    const abortStart = (e: Error) => {
      startError ??= e;
      if (cgroup) killCgroup(cgroup);
      child.kill('SIGKILL');
    };

    onLines(fromSup, (line) => {
      const [kind, value] = line.split(' ');
      if (kind === 'ready') {
        cgroup = cgroupOf(Number(value), unit);
        if (!cgroup) return abortStart(new LaunchError(`supervisor is not inside scope ${unit}`));
        const bad = limitMismatches(cgroup, limits);
        const map = { memory: 'cgroup_memory', cpu: 'cgroup_cpu', pids: 'cgroup_pids' } as const;
        const keys = Object.keys(bad) as Array<keyof typeof map>;
        if (keys.length) {
          const detail: Record<string, string> = {};
          for (const k of keys) detail[map[k]] = bad[k]!;
          return abortStart(new IsolationUnavailableError(manifest.trust, keys.map((k): Boundary => map[k]), detail));
        }
        toSup.write('go\n');
      } else if (kind === 'started') {
        outer = Number(value);
      } else if (kind === 'exit') {
        exited = true;
        clearTimers();
        rc = Number(value);
        oom = cgroup !== null && (readCounter(cgroup, 'memory.events', 'oom_kill') ?? 0) > 0;
        toSup.end();
      }
    });
    onLines(status, (line) => {
      try {
        const msg = JSON.parse(line) as { 'child-pid'?: number };
        if (typeof msg['child-pid'] === 'number') {
          init = msg['child-pid'];
          markStarted();
        }
      } catch {
        // ignore malformed status
      }
    });

    const done = new Promise<SandboxExit>((res) => {
      let finished = false;
      const finish = (code: number | null, signal: string | null) => {
        if (finished) return;
        finished = true;
        exited = true;
        clearTimers();
        toSup.destroy();
        const result = rc !== null ? decodeStatus(rc) : { code, signal };
        void cleanup().then(() => {
          markFailed(startError ?? new LaunchError(`sandbox failed to start (${signal ?? `exit ${code}`}); see ${err.path}`));
          res({ ...result, timedOut, oom });
        });
      };
      child.on('error', (e) => {
        startError ??= new LaunchError(`cannot start systemd-run: ${e.message}`);
        finish(null, null);
      });
      child.on('close', finish);
    });

    const startTimer = later(START_TIMEOUT_MS, () => abortStart(new LaunchError('timed out starting the sandbox')));
    child.stdin!.end(input);
    await started;
    clearTimeout(startTimer);
    timers.delete(startTimer);

    if (!exited) {
      later(r.timeout_ms, () => {
        if (exited) return;
        timedOut = true;
        kill(manifest.stop.signal);
        if (manifest.stop.signal !== 'SIGKILL') later(manifest.stop.grace_ms, hardKill);
      });
    }

    return {
      pid: child.pid!,
      wait: () => done,
      kill,
      stdoutPath: out.path,
      stderrPath: err.path,
      unit,
      cgroupPath: cgroup!,
    };
  } catch (e) {
    await cleanup();
    throw e;
  }
}
