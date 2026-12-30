import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { AdapterManifest } from '../../contract.js';
import type { SandboxCapabilities, SandboxPlan } from '../../ports.js';
import { createSandbox, IsolationUnavailableError, probeSandbox, type Boundary, type EgressResponse, type ProbeReport } from '../index.js';

let cached: Promise<ProbeReport> | null = null;
export const hostReport = () => (cached ??= probeSandbox());

export const ALL_CAPS: SandboxCapabilities = {
  filesystem: true, pid: true, network: true, egress_allowlist: true,
  cgroup_cpu: true, cgroup_memory: true, cgroup_pids: true, detail: {},
};

export function tempDir(t: TestContext): string {
  const dir = mkdtempSync('/tmp/bpt-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function manifest(over: Partial<AdapterManifest> = {}): AdapterManifest {
  return {
    name: 'test', version: '1', command: ['/bin/true'], trust: 'untrusted',
    resources: { timeout_ms: 20_000, memory_bytes: 256 * 1024 * 1024, pids: 64 },
    egress: [], destinations: {}, stop: { signal: 'SIGTERM', grace_ms: 500 }, ...over,
  };
}

export async function listenUnix(t: TestContext, path: string, greeting = 'hello\n'): Promise<void> {
  const s = net.createServer((c) => c.end(greeting));
  await new Promise<void>((r) => s.listen(path, r));
  t.after(() => s.close());
}

export async function listenHttp(t: TestContext, handler: http.RequestListener): Promise<number> {
  const s = http.createServer(handler);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => {
    s.closeAllConnections();
    s.close();
  });
  return (s.address() as net.AddressInfo).port;
}

export async function makePlan(t: TestContext, m: AdapterManifest, payload: unknown = {}): Promise<SandboxPlan> {
  const root = tempDir(t);
  const workDir = join(root, 'work');
  mkdirSync(workDir);
  const controlSocket = join(root, 'control.sock');
  await listenUnix(t, controlSocket);
  return {
    manifest: m, workDir, controlSocket,
    invocation: {
      job_id: 'job-1', tenant: 'acme', adapter: m.name, payload, attempt: 2, generation: 7,
      resume_step: 0, steps: [], work_dir: '/work', control_socket: '/run/bp/control.sock',
    },
  };
}

/** Runs `script` with node inside the sandbox; `input` is the parsed invocation. */
export function nodeCommand(script: string): string[] {
  return [process.execPath, '-e', `
const fs = require('fs'), net = require('net');
const raw = fs.readFileSync(0, 'utf8');
const input = JSON.parse(raw);
const emit = (v) => console.log(JSON.stringify(v));
${script}`];
}

export function readJson(path: string): any {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * Returns true when every boundary is present. Otherwise asserts that each missing one is
 * reported false with a reason and that launch refuses, and returns false.
 */
export async function requireHost(t: TestContext, needed: Boundary[]): Promise<boolean> {
  const { capabilities } = await hostReport();
  const all: Boundary[] = ['filesystem', 'network', 'egress_allowlist', 'cgroup_memory', 'cgroup_pids', ...needed];
  const missing = all.filter((b) => !capabilities[b]);
  if (missing.length === 0) return true;
  for (const b of missing) {
    assert.equal(capabilities[b], false);
    assert.ok(capabilities.detail[b], `${b} has a detail`);
  }
  t.diagnostic(`host lacks ${missing.join(', ')}; asserted that the probe reports it missing`);
  const sb = createSandbox({ capabilities, allowDegradedIsolation: true });
  const plan = await makePlan(t, manifest());
  if (missing.some((b) => b !== 'cgroup_cpu' && b !== 'pid')) {
    await assert.rejects(sb.launch(plan), IsolationUnavailableError);
  }
  return false;
}

export async function hostSandbox(extra: Parameters<typeof createSandbox>[0] = {}) {
  const { capabilities } = await hostReport();
  return createSandbox({ capabilities, allowDegradedIsolation: true, ...extra });
}

/** A stand-in binary that forwards to `real` with matching arguments removed. */
export function wrapper(dir: string, real: string, drop: string[]): string {
  const path = join(dir, `wrap-${Math.random().toString(16).slice(2)}`);
  // bash keeps inherited descriptors open across exec.
  const pat = drop.map((d) => `'${d}'*`).join('|');
  writeFileSync(path, `#!/bin/bash
out=()
while [ $# -gt 0 ]; do
  case "$1" in
    --) out+=("$@"); break ;;
    ${pat}) shift; continue ;;
    -p) case "$2" in ${pat}) shift 2; continue ;; esac ;;
  esac
  out+=("$1"); shift
done
exec ${real} "\${out[@]}"
`);
  chmodSync(path, 0o755);
  return path;
}

export function egressCall(path: string, req: unknown): Promise<EgressResponse> {
  return new Promise((resolve, reject) => {
    const s = net.connect(path, () => s.write((typeof req === 'string' ? req : JSON.stringify(req)) + '\n'));
    let buf = '';
    s.on('error', reject);
    s.on('data', (d) => {
      buf += d;
      if (buf.includes('\n')) {
        s.destroy();
        resolve(JSON.parse(buf));
      }
    });
  });
}

export const fetchReq = (url: string, extra: object = {}, id = 1) => ({
  id, method: 'fetch', params: { url, method: 'GET', headers: {}, body: null, ...extra },
});
