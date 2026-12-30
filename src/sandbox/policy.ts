import type { AdapterManifest, TrustLevel } from '../contract.js';
import type { SandboxCapabilities } from '../ports.js';
import { IsolationUnavailableError, type Boundary } from './errors.js';

export function requiredBoundaries(trust: TrustLevel, allowDegradedIsolation = false): Boundary[] {
  if (trust === 'trusted') return ['filesystem', 'cgroup_memory'];
  const required: Boundary[] = ['filesystem', 'network', 'egress_allowlist', 'cgroup_memory', 'cgroup_pids'];
  if (!allowDegradedIsolation) required.push('pid');
  return required;
}

export function assertIsolation(manifest: AdapterManifest, caps: SandboxCapabilities, allowDegradedIsolation = false): void {
  const required = requiredBoundaries(manifest.trust, allowDegradedIsolation);
  const missing = required.filter((b) => caps[b] !== true);
  if (missing.length > 0) throw new IsolationUnavailableError(manifest.trust, missing, caps.detail ?? {});
}
