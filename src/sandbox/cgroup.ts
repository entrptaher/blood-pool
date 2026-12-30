import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import type { AdapterManifest } from '../contract.js';

export const CGROUP_ROOT = '/sys/fs/cgroup';

export const RESOURCE_DEFAULTS = {
  memoryBytes: 512 * 1024 * 1024,
  pids: 256,
  cpuPercent: 100,
};

/** Environment systemd-run needs to reach the user manager. Nothing else is inherited. */
export function systemdEnv(): NodeJS.ProcessEnv {
  const uid = process.getuid?.() ?? 0;
  const runtime = process.env.XDG_RUNTIME_DIR || `/run/user/${uid}`;
  const env: NodeJS.ProcessEnv = { PATH: '/usr/local/bin:/usr/bin:/bin', XDG_RUNTIME_DIR: runtime };
  const bus = process.env.DBUS_SESSION_BUS_ADDRESS || (existsSync(`${runtime}/bus`) ? `unix:path=${runtime}/bus` : '');
  if (bus) env.DBUS_SESSION_BUS_ADDRESS = bus;
  return env;
}

export interface ScopeLimits {
  memoryBytes?: number;
  cpuPercent?: number;
  pids?: number;
}

export function newUnitName(prefix = 'bp'): string {
  return `${prefix}-${randomBytes(8).toString('hex')}.scope`;
}

export function scopeArgs(unit: string, limits: ScopeLimits): string[] {
  // OOMPolicy=continue keeps the supervisor alive so memory.events can be read after an OOM kill.
  const a = ['--user', '--scope', '--quiet', '--collect', '--expand-environment=no', `--unit=${unit}`, '-p', 'OOMPolicy=continue'];
  if (limits.memoryBytes !== undefined) a.push('-p', `MemoryMax=${limits.memoryBytes}`, '-p', 'MemorySwapMax=0');
  if (limits.cpuPercent !== undefined) a.push('-p', `CPUQuota=${limits.cpuPercent}%`);
  if (limits.pids !== undefined) a.push('-p', `TasksMax=${limits.pids}`);
  a.push('--');
  return a;
}

/** cpu_ms is a CPU budget over timeout_ms, so the quota is their ratio. */
export function cpuPercentFor(r: AdapterManifest['resources']): number {
  if (r.cpu_ms === undefined) return RESOURCE_DEFAULTS.cpuPercent;
  const max = availableParallelism() * 100;
  const pct = Math.round((r.cpu_ms / r.timeout_ms) * 10_000) / 100;
  return Math.min(max, Math.max(1, pct));
}

export function readCgroupFile(dir: string, file: string): string | null {
  try {
    return readFileSync(join(dir, file), 'utf8').trim();
  } catch {
    return null;
  }
}

/** Returns the cgroup directory of pid only if it is the named scope. */
export function cgroupOf(pid: number, unit: string): string | null {
  const text = readCgroupFile(`/proc/${pid}`, 'cgroup');
  const line = text?.split('\n').find((l) => l.startsWith('0::'));
  if (!line) return null;
  const rel = line.slice(3);
  return rel.endsWith(`/${unit}`) ? join(CGROUP_ROOT, rel) : null;
}

export function readCounter(dir: string, file: string, key: string): number | null {
  const text = readCgroupFile(dir, file);
  const m = text?.match(new RegExp(`^${key} (\\d+)$`, 'm'));
  return m ? Number(m[1]) : null;
}

export function cgroupProcs(dir: string): number[] {
  return (readCgroupFile(dir, 'cgroup.procs') ?? '').split('\n').filter(Boolean).map(Number);
}

/** Describes every limit the kernel did not actually apply. */
export function limitMismatches(dir: string, limits: ScopeLimits): Partial<Record<'memory' | 'cpu' | 'pids', string>> {
  const out: Partial<Record<'memory' | 'cpu' | 'pids', string>> = {};
  if (limits.memoryBytes !== undefined) {
    const max = Number(readCgroupFile(dir, 'memory.max') ?? NaN);
    // The kernel rounds down to a page boundary.
    if (!(max <= limits.memoryBytes && max > limits.memoryBytes - 65536)) {
      out.memory = `memory.max is ${readCgroupFile(dir, 'memory.max')}, expected ${limits.memoryBytes}`;
    } else {
      const swap = readCgroupFile(dir, 'memory.swap.max');
      if (swap !== null && swap !== '0') out.memory = `memory.swap.max is ${swap}, expected 0`;
      else if (readCounter(dir, 'memory.events', 'oom_kill') === null) out.memory = 'memory.events has no oom_kill counter';
    }
  }
  if (limits.cpuPercent !== undefined) {
    const raw = readCgroupFile(dir, 'cpu.max');
    const [quota, period] = (raw ?? '').split(' ').map(Number);
    const actual = ((quota ?? NaN) / (period ?? NaN)) * 100;
    if (!(Math.abs(actual - limits.cpuPercent) <= 1)) out.cpu = `cpu.max is ${raw}, expected ${limits.cpuPercent}%`;
  }
  if (limits.pids !== undefined) {
    const raw = readCgroupFile(dir, 'pids.max');
    if (raw !== String(limits.pids)) out.pids = `pids.max is ${raw}, expected ${limits.pids}`;
  }
  return out;
}

export function killCgroup(dir: string): void {
  try {
    writeFileSync(join(dir, 'cgroup.kill'), '1');
  } catch {
    for (const pid of cgroupProcs(dir)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
  }
}
