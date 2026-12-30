import { existsSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { isWithin, SANDBOX_PATH } from './bwrap.js';
import type { AdapterManifest } from '../contract.js';
import { ManifestError } from './errors.js';
import { parseAllowEntry } from './netpolicy.js';

export const RESOURCE_BOUNDS = {
  maxTimerMs: 2_147_483_647,
  minMemoryBytes: 8 * 1024 * 1024,
  maxMemoryBytes: 1024 ** 4,
  minPids: 4,
  maxPids: 65_536,
  maxCpuMs: 2_147_483_647,
} as const;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function nonEmpty(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0 && !v.includes('\0');
}

function intIn(v: unknown, min: number, max: number): boolean {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
}

/** Returns every problem found; an empty list means the manifest is valid. */
export function manifestProblems(input: unknown): string[] {
  if (!isObject(input)) return ['manifest must be an object'];
  const p: string[] = [];
  const b = RESOURCE_BOUNDS;

  if (input.runtime !== undefined && input.runtime !== 'olostep' && input.runtime !== 'bubblewrap') {
    p.push("runtime must be 'bubblewrap' or 'olostep'");
  }
  if (!nonEmpty(input.name)) p.push('name must be a non-empty string');
  if (!nonEmpty(input.version)) p.push('version must be a non-empty string');
  if (input.trust !== 'trusted' && input.trust !== 'untrusted') {
    p.push("trust must be 'trusted' or 'untrusted'");
  }

  const cmd = input.command;
  if (!Array.isArray(cmd) || cmd.length === 0) {
    p.push('command must be a non-empty argv array');
  } else {
    if (!cmd.every((a) => typeof a === 'string' && !a.includes('\0'))) {
      p.push('command arguments must be strings without NUL');
    } else if (!isAbsolute(cmd[0] as string)) {
      p.push(`command[0] must be an absolute path, got ${JSON.stringify(cmd[0])}`);
    }
  }

  const r = input.resources;
  if (!isObject(r)) {
    p.push('resources must be an object');
  } else {
    if (!intIn(r.timeout_ms, 1, b.maxTimerMs)) p.push(`resources.timeout_ms must be an integer in 1..${b.maxTimerMs}`);
    if (r.cpu_ms !== undefined && !intIn(r.cpu_ms, 1, b.maxCpuMs)) {
      p.push(`resources.cpu_ms must be an integer in 1..${b.maxCpuMs}`);
    }
    if (r.memory_bytes !== undefined && !intIn(r.memory_bytes, b.minMemoryBytes, b.maxMemoryBytes)) {
      p.push(`resources.memory_bytes must be an integer in ${b.minMemoryBytes}..${b.maxMemoryBytes}`);
    }
    if (r.pids !== undefined && !intIn(r.pids, b.minPids, b.maxPids)) {
      p.push(`resources.pids must be an integer in ${b.minPids}..${b.maxPids}`);
    }
  }

  if (!Array.isArray(input.egress)) {
    p.push('egress must be an array of hostnames');
  } else {
    for (const e of input.egress) {
      if (!parseAllowEntry(e)) p.push(`egress entry ${JSON.stringify(e)} is not a hostname, IP or CIDR`);
    }
  }

  if (!isObject(input.destinations)) p.push('destinations must be an object');

  const s = input.stop;
  if (!isObject(s)) {
    p.push('stop must be an object');
  } else {
    if (s.signal !== 'SIGTERM' && s.signal !== 'SIGKILL') p.push("stop.signal must be 'SIGTERM' or 'SIGKILL'");
    if (!intIn(s.grace_ms, 0, b.maxTimerMs)) p.push(`stop.grace_ms must be an integer in 0..${b.maxTimerMs}`);
  }
  return p;
}

export function validateManifest(input: unknown): AdapterManifest {
  const problems = manifestProblems(input);
  if (problems.length > 0) throw new ManifestError(problems);
  return input as AdapterManifest;
}

/**
 * Opt-in bridge for manifests written with a bare program name and relative script paths.
 * Resolves command[0] on the sandbox PATH and makes relative arguments that name existing files
 * under baseDir absolute. validateManifest itself still requires an absolute command.
 */
export function resolveCommand(manifest: AdapterManifest, baseDir: string): AdapterManifest {
  const base = resolve(baseDir);
  const [prog = '', ...rest] = manifest.command;
  let exe = prog;
  if (!isAbsolute(prog)) {
    exe = prog.includes('/')
      ? resolve(base, prog)
      : (SANDBOX_PATH.split(':').map((d) => join(d, prog)).find((c) => existsSync(c)) ?? prog);
  }
  const args = rest.map((a) => {
    if (!a || isAbsolute(a) || a.startsWith('-')) return a;
    const abs = resolve(base, a);
    return abs !== base && isWithin(abs, base) && existsSync(abs) ? abs : a;
  });
  return { ...manifest, command: [exe, ...args] };
}
