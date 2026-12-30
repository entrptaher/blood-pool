import { existsSync } from 'node:fs';
import { isAbsolute, normalize, sep } from 'node:path';

export const SANDBOX_WORK_DIR = '/work';
export const SANDBOX_PATH = '/usr/local/bin:/usr/bin:/bin';
const SYSTEM_DIRS = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/etc'];
const RESERVED = [...SYSTEM_DIRS, '/dev', '/proc', '/sys'];

export interface Bind {
  host: string;
  inside: string;
  /** Sockets are mounted after /work so they may live inside it. */
  socket?: boolean;
}

export interface BwrapSpec {
  workDir: string;
  binds: Bind[];
  pidNamespace: boolean;
  freshProc: boolean;
  /** Only the built-in mount/network diagnostic needs a read-only host procfs view. */
  diagnosticProc?: boolean;
  netNamespace: boolean;
  env: Record<string, string>;
  command: string[];
  statusFd?: number;
}

export function isWithin(path: string, dir: string): boolean {
  return path === dir || path.startsWith(dir === '/' ? '/' : dir + sep);
}

export function isSystemPath(path: string): boolean {
  return SYSTEM_DIRS.some((d) => isWithin(path, d));
}

/** Normalises a mount point and refuses ones that would shadow the sandbox's own mounts. */
export function checkMountPoint(path: string, what: string): string {
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) {
    throw new Error(`${what} must be an absolute path, got ${JSON.stringify(path)}`);
  }
  const p = normalize(path).replace(/(.)\/+$/, '$1');
  if (p === '/' || p === '/tmp' || RESERVED.some((d) => isWithin(p, d))) {
    throw new Error(`${what} ${p} collides with a reserved sandbox path`);
  }
  return p;
}

export function bwrapArgs(spec: BwrapSpec): string[] {
  const a: string[] = ['--unshare-user'];
  for (const d of SYSTEM_DIRS) if (existsSync(d)) a.push('--ro-bind', d, d);
  a.push('--dev', '/dev', '--tmpfs', '/tmp');
  for (const b of spec.binds) if (!b.socket) a.push('--ro-bind', b.host, b.inside);
  a.push('--bind', spec.workDir, SANDBOX_WORK_DIR);
  // A unix socket stays connectable through a read-only bind but cannot be unlinked.
  for (const b of spec.binds) if (b.socket) a.push('--ro-bind', b.host, b.inside);

  if (spec.pidNamespace) a.push('--unshare-pid');
  a.push('--unshare-ipc', '--unshare-uts');
  if (spec.netNamespace) a.push('--unshare-net');
  a.push('--die-with-parent', '--new-session', '--uid', '65534', '--gid', '65534');
  if (spec.freshProc) a.push('--proc', '/proc');
  else if (spec.diagnosticProc) a.push('--ro-bind', '/proc', '/proc');
  else a.push('--dir', '/proc'); // empty under the read-only root, never expose host processes
  a.push('--remount-ro', '/', '--chdir', SANDBOX_WORK_DIR);
  if (spec.statusFd !== undefined) a.push('--json-status-fd', String(spec.statusFd));

  a.push('--clearenv');
  const env = { PATH: SANDBOX_PATH, HOME: SANDBOX_WORK_DIR, TMPDIR: '/tmp', ...spec.env };
  for (const [k, v] of Object.entries(env)) a.push('--setenv', k, v);
  a.push('--', ...spec.command);
  return a;
}
