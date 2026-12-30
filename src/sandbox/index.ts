import type { Sandbox, SandboxCapabilities, SandboxPlan } from '../ports.js';
import { launchSandbox, type LaunchedSandbox, type LaunchOptions } from './launch.js';
import { probeSandbox, type ProbeReport } from './probe.js';

export interface SandboxOptions extends LaunchOptions {
  /** Use this probe result instead of measuring the host. */
  capabilities?: SandboxCapabilities;
}

export interface BwrapSandbox extends Sandbox {
  launch(plan: SandboxPlan): Promise<LaunchedSandbox>;
}

export function createSandbox(opts: SandboxOptions = {}): BwrapSandbox {
  let report: Promise<ProbeReport> | null = null;
  if (opts.capabilities) {
    const capabilities = structuredClone(opts.capabilities);
    const pidNamespace = capabilities.pid || capabilities.detail?.pid_namespace === 'available';
    report = Promise.resolve({ capabilities, pidNamespace, freshProc: capabilities.pid && capabilities.detail?.procfs !== 'empty' });
  }
  const measure = () => {
    report ??= probeSandbox(opts).catch((err) => {
      report = null;
      throw err;
    });
    return report;
  };
  return {
    probe: async () => structuredClone((await measure()).capabilities),
    launch: async (plan) => launchSandbox(plan, await measure(), opts),
  };
}

export * from './errors.js';
export * from './manifest.js';
export * from './policy.js';
export * from './egress.js';
export { probeSandbox, type ProbeOptions, type ProbeReport } from './probe.js';
export { launchSandbox, SANDBOX_EGRESS_SOCKET, type LaunchedSandbox, type LaunchOptions } from './launch.js';
export { SANDBOX_WORK_DIR } from './bwrap.js';
export { cpuPercentFor, RESOURCE_DEFAULTS } from './cgroup.js';
export { isNonPublicAddress } from './netpolicy.js';
