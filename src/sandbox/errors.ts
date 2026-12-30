import type { SandboxCapabilities } from '../ports.js';

export type Boundary = Exclude<keyof SandboxCapabilities, 'detail'>;

export const BOUNDARIES: readonly Boundary[] = [
  'filesystem',
  'pid',
  'network',
  'egress_allowlist',
  'cgroup_cpu',
  'cgroup_memory',
  'cgroup_pids',
];

export class ManifestError extends Error {
  override readonly name = 'ManifestError';
  constructor(readonly problems: string[]) {
    super(`invalid adapter manifest: ${problems.join('; ')}`);
  }
}

export class IsolationUnavailableError extends Error {
  override readonly name = 'IsolationUnavailableError';
  readonly reason = 'isolation_unavailable' as const;
  constructor(
    readonly trust: string,
    readonly missing: Boundary[],
    detail: Record<string, string>,
  ) {
    const described = missing.map((b) => (detail[b] ? `${b} (${detail[b]})` : b)).join(', ');
    super(`refusing to launch ${trust} adapter: missing required boundary: ${described}`);
  }
}

export class LaunchError extends Error {
  override readonly name = 'LaunchError';
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
