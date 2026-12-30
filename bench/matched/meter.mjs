// Linux only. Start after preload, stop after all children have been reaped.
// Keep other clients off the service cgroups: CPU includes their background work.
// The meter shares the Node event loop (its overhead counts, stalls can miss peaks).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = path => readFileSync(path, 'utf8').trim();
const round = value => Math.round(value * 1000) / 1000;
const mib = bytes => round(bytes / 1048576);
const hz = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }));
const slice = '/sys/fs/cgroup/system.slice';

function childTicks() {
  // /proc/<pid>/stat fields 16,17: waited-for descendants, including ones
  // moved to other systemd scopes. The command name can contain spaces or ')'.
  const stat = read('/proc/self/stat');
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  return Number(fields[13]) + Number(fields[14]);
}

// Overrides take an absolute cgroup directory, "self", "pid:<pid>" or "off".
// Only select a dedicated group. Never silently substitute the entire machine.
function group(override, ...defaults) {
  if (override === 'off') return null;
  let cgroup = override ?? defaults.find(path => existsSync(join(path, 'cpu.stat')));
  if (!cgroup) return null;
  if (/^(self|pid:\d+)$/.test(cgroup)) {
    const proc = cgroup.replace(/^pid:/, '');
    const path = read('/proc/' + proc + '/cgroup').match(/^0::(\/.+)$/m)?.[1];
    if (!path) throw new Error('No dedicated cgroup v2 for ' + proc);
    cgroup = join('/sys/fs/cgroup', path);
  }
  const cpu = () => Number(read(join(cgroup, 'cpu.stat')).match(/^usage_usec (\d+)$/m)?.[1]);
  const memory = () => Number(read(join(cgroup, 'memory.current')));
  const initial = memory();
  let peak = initial;
  const start = cpu();
  return {
    sample() {
      const current = memory();
      peak = Math.max(peak, current);
      return current;
    },
    stop() {
      const delta = cpu() - start;
      if (!(delta >= 0 && Number.isFinite(peak))) throw new Error('Invalid counters at ' + cgroup);
      // Total charged memory, including page cache and pre-existing data. These
      // peaks are neither RSS sums nor additive across independently timed peaks.
      return { cgroup, cpuMs: delta / 1000, startMemoryMiB: mib(initial), peakMemoryMiB: mib(peak) };
    },
  };
}

export function startMeter() {
  const postgres = group(process.env.BP_POSTGRES_CGROUP,
    slice + '/system-postgresql.slice/postgresql@17-main.service',
    slice + '/postgresql@17-main.service');
  const redis = group(process.env.BP_REDIS_CGROUP, slice + '/redis-server.service', slice + '/redis.service');
  const app = group(process.env.BP_APP_CGROUP);
  let peak = 0, combined = 0, samples = 0;
  function sample() {
    peak = Math.max(peak, process.memoryUsage.rss());
    // Combine charges at the same sample, never sum independent peaks.
    const appBytes = app?.sample() ?? 0;
    const pgBytes = postgres?.sample() ?? 0;
    const redisBytes = redis?.sample() ?? 0;
    combined = Math.max(combined, appBytes + pgBytes + redisBytes);
    samples++;
  }
  sample();
  const timer = setInterval(sample, 25).unref();
  const children = childTicks();
  const cpu = process.cpuUsage();
  const start = performance.now();
  return function stop() {
    const elapsedMs = round(performance.now() - start);
    clearInterval(timer);
    const { user, system } = process.cpuUsage(cpu);
    const nodeCpuMs = (user + system) / 1000;
    const childCpuMs = (childTicks() - children) * 1000 / hz;
    sample();
    return {
      elapsedMs, samples, nodeCpuMs, childCpuMs: round(childCpuMs), cpuMs: round(nodeCpuMs + childCpuMs),
      peakCombinedMiB: mib(combined), // All enabled cgroups, including their page cache.
      peakRssMiB: mib(peak), // Sampled Node process only, including worker threads.
      // Optional cgroup view overlaps cpuMs. It excludes jobs in separate scopes.
      app: app?.stop() ?? null, postgres: postgres?.stop() ?? null, redis: redis?.stop() ?? null,
    };
  };
}
