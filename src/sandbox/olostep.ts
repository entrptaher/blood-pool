import { spawn } from 'node:child_process';
import { isAbsolute } from 'node:path';
import type { AdapterManifest } from '../contract.js';
import type { Sandbox, SandboxCapabilities, SandboxExit, SandboxHandle } from '../ports.js';
import { validateManifest } from './manifest.js';

const MAX_BYTES = 1_048_576;
const VM_MEMORY = 512 * 1024 * 1024;

// This is a different contract from the mounted SDK socket. Only operator-reviewed,
// offline commands can participate. No automatic fallback in either direction.
export function validateOffline(input: unknown): AdapterManifest {
  const m = validateManifest(input);
  if (m.runtime !== 'olostep' || m.trust !== 'trusted' ||
      m.egress.length || Object.keys(m.destinations).length) {
    throw new Error('Olostep requires an explicit trusted offline manifest with no egress or destinations');
  }
  const r = m.resources;
  if ((r.memory_bytes !== undefined && r.memory_bytes !== VM_MEMORY) ||
      r.cpu_ms !== undefined || r.pids !== undefined || r.timeout_ms > 3_600_000) {
    throw new Error('Olostep base VM has fixed 512 MiB, CPU and PID limits and a maximum one-hour TTL');
  }
  return m;
}

// The CLI reads a non-interactive shell program on stdin. Only fixed operator argv
// becomes shell syntax. JSON is a single line inside a literal, unexpanded here-doc.
function program(argv: string[], payload: unknown): string {
  const command = argv.map(s => "'" + s.replaceAll("'", "'\\''") + "'").join(' ');
  const input = JSON.stringify(payload ?? null);
  if (typeof input !== 'string' || input.includes('\n')) throw new Error('expected one JSON value');
  const script = "exec " + command + " <<'BP_PAYLOAD'\n" + input + "\nBP_PAYLOAD\n";
  if (Buffer.byteLength(script) > MAX_BYTES) throw new Error('Olostep input exceeds 1 MiB');
  return script;
}

function run(binary: string, script: string, ms: number): SandboxHandle {
  const child = spawn(binary, ['shell', '--languages', 'none', '--ttl', Math.ceil(ms / 1000) + 's'], {
    env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: process.env.HOME },
    stdio: 'pipe',
  });
  let timedOut = false;
  let failure: Error | undefined;
  const out: Buffer[] = [];
  let bytes = 0;
  const done = new Promise<SandboxExit>((resolve, reject) => {
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, ms);
    const collect = (chunk: Buffer, stdout: boolean) => {
      bytes += chunk.length;
      if (bytes > MAX_BYTES) {
        failure ??= new Error('Olostep output exceeds 1 MiB');
        child.kill('SIGKILL');
      } else if (stdout) out.push(chunk);
    };
    child.stdout.on('data', chunk => collect(chunk, true));
    child.stderr.on('data', chunk => collect(chunk, false));
    child.on('error', error => { failure ??= error; });
    child.stdin.on('error', error => { failure ??= error; });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (failure && !timedOut) return reject(failure);
      const exit = { code, signal, timedOut, oom: false };
      if (timedOut || code !== 0) return resolve(exit);
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(out));
        resolve({ ...exit, output: JSON.parse(text) });
      } catch {
        reject(new Error('Olostep command must return one UTF-8 JSON value'));
      }
    });
    child.stdin.end(script);
  });
  return { pid: child.pid ?? -1, wait: () => done, kill: signal => { child.kill(signal); } };
}

export function createOlostepSandbox(binary: string): Sandbox {
  if (!isAbsolute(binary)) throw new Error('BP_OLOSTEP_BIN must be an absolute path');
  let ready: Promise<SandboxCapabilities> | undefined;
  async function inspect(): Promise<SandboxCapabilities> {
    // Check the actual guest, not just --version. No guest can set its own trust level.
    const probe = `set -eu
test "$(uname -s)" = Linux
test "$(id -u)" = 1000
test "$(ls /sys/class/net)" = lo
read -r field memory unit < /proc/meminfo
test "$field" = MemTotal: && test "$unit" = kB || exit 1
test "$memory" -gt 0
test "$memory" -le 524288
echo true
`;
    const result = await run(binary, probe, 15000).wait();
    if (result.output !== true) throw new Error('Olostep offline base VM probe failed');
    return {
      filesystem: true, pid: true, network: true, egress_allowlist: false,
      cgroup_cpu: false, cgroup_memory: false, cgroup_pids: false,
      detail: { backend: 'olostep', memory: '512 MiB base VM', network: 'offline guest',
        filesystem: 'disposable guest workspace', pid: 'separate guest kernel' },
    };
  }
  const probe = () => ready ??= inspect();
  return {
    probe,
    async launch({ manifest, invocation }) {
      validateOffline(manifest);
      await probe();
      return run(binary, program(manifest.command, invocation.payload), manifest.resources.timeout_ms);
    },
  };
}
