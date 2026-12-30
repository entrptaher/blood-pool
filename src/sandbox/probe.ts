import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SandboxCapabilities } from '../ports.js';
import { bwrapArgs, isSystemPath, type Bind, type BwrapSpec } from './bwrap.js';
import { CGROUP_ROOT, limitMismatches, newUnitName, scopeArgs, systemdEnv, type ScopeLimits } from './cgroup.js';
import { startEgressProxy } from './egress.js';
import { BOUNDARIES, errorMessage } from './errors.js';
import { exec, findBinary } from './exec.js';

export interface ProbeOptions {
  bwrapPath?: string;
  systemdRunPath?: string;
}

/** What launch needs beyond the public capabilities. */
export interface ProbeReport {
  capabilities: SandboxCapabilities;
  pidNamespace: boolean;
  freshProc: boolean;
}

const PROBE_LIMITS: ScopeLimits = { memoryBytes: 64 * 1024 * 1024, cpuPercent: 25, pids: 32 };

// Runs inside a trial sandbox and prints what it observed as one JSON line.
const INSIDE = `
const fs = require('fs'), net = require('net');
const a = JSON.parse(process.argv[1]);
const can = (f) => { try { f(); return true; } catch { return false; } };
const tryWrite = (p) => can(() => { fs.writeFileSync(p, 'x', { flag: 'wx' }); fs.unlinkSync(p); });
const connect = (opts, send) => new Promise((res) => {
  const s = net.connect(opts);
  let buf = '';
  const t = setTimeout(() => { s.destroy(); res(null); }, 2000);
  const done = (v) => { clearTimeout(t); s.destroy(); res(v); };
  s.on('error', () => done(null));
  s.on('connect', () => { if (send) s.write(send); else done('ok'); });
  s.on('data', (d) => { buf += d; if (buf.includes('\\n')) done(buf.trim()); });
});
(async () => {
  const mounts = {};
  const masked = fs.readdirSync('/proc').length === 0;
  if (!masked) for (const l of fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\\n')) {
    const f = l.split(' ');
    if (f.length > 6) mounts[f[4]] = { ro: f[5].split(',').includes('ro'), type: f[f.indexOf('-') + 1] };
  }
  const r = {
    pid: process.pid,
    seesHostFile: fs.existsSync(a.hostFile),
    seesHostTmp: fs.existsSync(a.hostTmp),
    rootWritable: tryWrite('/bp-probe'),
    usrRo: !!mounts['/usr'] && mounts['/usr'].ro,
    etcRo: !!mounts['/etc'] && mounts['/etc'].ro,
    tmpfs: !!mounts['/tmp'] && mounts['/tmp'].type === 'tmpfs',
    workWritable: can(() => fs.writeFileSync('/work/probe', 'ok')),
    seesHostProc: can(() => { if (fs.readFileSync('/proc/' + a.hostPid + '/stat', 'utf8').split(') ').pop().split(' ')[19] !== a.hostStart) throw 0; }),
    selfIsSelf: (() => { try { return fs.readlinkSync('/proc/self') === String(process.pid); } catch { return false; } })(),
    signalsHost: a.hostPid !== process.pid && can(() => process.kill(a.hostPid, 0)),
    masked, netns: masked ? null : fs.readlinkSync('/proc/self/ns/net'),
    interfaces: Object.keys(require('os').networkInterfaces()),
    reachedTcp: (await connect({ host: '127.0.0.1', port: a.port })) !== null,
    egress: a.egress ? await connect({ path: a.egress }, JSON.stringify({ id: 1, method: 'fetch', params: { url: 'http://probe.invalid/' } }) + '\\n') : null,
  };
  console.log(JSON.stringify(r));
})();
`;

interface Observed {
  pid: number;
  seesHostFile: boolean;
  seesHostTmp: boolean;
  rootWritable: boolean;
  usrRo: boolean;
  etcRo: boolean;
  tmpfs: boolean;
  workWritable: boolean;
  seesHostProc: boolean;
  selfIsSelf: boolean;
  signalsHost: boolean;
  masked: boolean;
  netns: string | null;
  interfaces: string[];
  reachedTcp: boolean;
  egress: string | null;
}

function emptyCapabilities(reason: string): SandboxCapabilities {
  const detail: Record<string, string> = {};
  for (const b of BOUNDARIES) detail[b] = reason;
  return { filesystem: false, pid: false, network: false, egress_allowlist: false, cgroup_cpu: false, cgroup_memory: false, cgroup_pids: false, detail };
}

export async function probeSandbox(opts: ProbeOptions = {}): Promise<ProbeReport> {
  if (process.platform !== 'linux') {
    return { capabilities: emptyCapabilities(`unsupported platform ${process.platform}`), pidNamespace: false, freshProc: false };
  }
  const caps = emptyCapabilities('not measured');
  const report: ProbeReport = { capabilities: caps, pidNamespace: false, freshProc: false };
  await Promise.all([probeNamespaces(opts, report), probeCgroups(opts, caps)]);
  return report;
}

async function probeCgroups(opts: ProbeOptions, caps: SandboxCapabilities): Promise<void> {
  const fail = (why: string) => {
    for (const b of ['cgroup_cpu', 'cgroup_memory', 'cgroup_pids'] as const) caps.detail[b] = why;
  };
  const systemdRun = findBinary('systemd-run', opts.systemdRunPath);
  if (!systemdRun) return fail('systemd-run not found');
  if (!existsSync(join(CGROUP_ROOT, 'cgroup.controllers'))) return fail('cgroup v2 is not mounted');

  const unit = newUnitName('bp-probe');
  // The trial scope prints its own cgroup files while it is still alive.
  const script = `read -r line < /proc/self/cgroup; d="${CGROUP_ROOT}\${line#0::}"; echo "$d";
for f in memory.max memory.swap.max memory.events cpu.max pids.max; do echo "@@$f"; cat "$d/$f" 2>/dev/null; done; true`;
  const r = await exec(systemdRun, [...scopeArgs(unit, PROBE_LIMITS), '/bin/sh', '-c', script], systemdEnv());
  if (r.code !== 0) return fail(`systemd-run --user --scope failed: ${r.stderr || `exit ${r.code}`}`);
  const [dir, ...sections] = r.stdout.split('@@');
  if (!dir?.trim().endsWith(`/${unit}`)) return fail(`process did not land in its scope (${dir?.trim()})`);

  const snap = mkdtempSync(join(tmpdir(), 'bp-cg-'));
  try {
    for (const s of sections) {
      const nl = s.indexOf('\n');
      const body = s.slice(nl + 1);
      if (body.trim()) writeFileSync(join(snap, s.slice(0, nl)), body);
    }
    const bad = limitMismatches(snap, PROBE_LIMITS);
    caps.cgroup_memory = !bad.memory;
    caps.cgroup_cpu = !bad.cpu;
    caps.cgroup_pids = !bad.pids;
    caps.detail.cgroup_memory = bad.memory ?? 'MemoryMax and MemorySwapMax=0 applied in a systemd user scope';
    caps.detail.cgroup_cpu = bad.cpu ?? 'CPUQuota applied in a systemd user scope';
    caps.detail.cgroup_pids = bad.pids ?? 'TasksMax applied in a systemd user scope';
  } finally {
    rmSync(snap, { recursive: true, force: true });
  }
}

async function probeNamespaces(opts: ProbeOptions, report: ProbeReport): Promise<void> {
  const caps = report.capabilities;
  const set = (b: 'filesystem' | 'pid' | 'network' | 'egress_allowlist', ok: boolean, why: string) => {
    caps[b] = ok;
    caps.detail[b] = why;
  };
  const failAll = (why: string) => {
    for (const b of ['filesystem', 'pid', 'network', 'egress_allowlist'] as const) set(b, false, why);
  };
  const bwrap = findBinary('bwrap', opts.bwrapPath);
  if (!bwrap) return failAll('bwrap not found');

  const env = { PATH: '/usr/local/bin:/usr/bin:/bin' };
  const root = realpathSync(mkdtempSync('/tmp/bp-probe-'));
  const workDir = join(root, 'work');
  mkdirSync(workDir);
  const hostTmp = join(root, 'sentinel');
  writeFileSync(hostTmp, 'host');
  const node = realpathSync(process.execPath);
  const baseBinds: Bind[] = isSystemPath(node) ? [] : [{ host: node, inside: node }];
  const hostFile = ['/var', '/home', '/root', '/opt', '/srv', '/data'].find((p) => existsSync(p) && !node.startsWith(p + '/')) ?? hostTmp;

  const server = net.createServer((s) => s.destroy());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as net.AddressInfo).port;
  const hostStart = readFileSync('/proc/self/stat', 'utf8').split(') ').pop()!.split(' ')[19];

  const trial = async (o: Partial<BwrapSpec>, egress?: string): Promise<{ seen?: Observed; err: string }> => {
    const arg = JSON.stringify({ hostFile, hostTmp, hostPid: process.pid, hostStart, port, egress });
    const args = bwrapArgs({
      workDir, binds: baseBinds, pidNamespace: false, freshProc: false, netNamespace: false, env: {},
      command: [node, '-e', INSIDE, '--', arg], ...o,
    });
    const r = await exec(bwrap, args, env);
    if (r.code !== 0) return { err: r.stderr || `bwrap exited ${r.code}` };
    try {
      return { seen: JSON.parse(r.stdout) as Observed, err: '' };
    } catch (err) {
      return { err: `unreadable probe output: ${errorMessage(err)}` };
    }
  };

  try {
    const [base, fresh, ns] = await Promise.all([
      trial({ diagnosticProc: true }),
      trial({ pidNamespace: true, freshProc: true }),
      trial({ pidNamespace: true }),
    ]);
    if (!base.seen) return failAll(`bwrap failed: ${base.err}`);

    const f = base.seen;
    const leaks = [
      f.seesHostFile && 'host files visible',
      f.seesHostTmp && 'host /tmp visible',
      f.rootWritable && 'root writable',
      !f.usrRo && '/usr not read-only',
      !f.etcRo && '/etc not read-only',
      !f.tmpfs && '/tmp is not tmpfs',
      (!f.workWritable || !existsSync(join(workDir, 'probe'))) && '/work not writable',
    ].filter(Boolean);
    set('filesystem', leaks.length === 0, leaks.length ? leaks.join(', ') : 'read-only root, private /tmp, writable /work only');

    report.pidNamespace = !!ns.seen && ns.seen.pid <= 2 && ns.seen.masked && !ns.seen.seesHostProc && !ns.seen.signalsHost;
    const p = fresh.seen;
    if (p && p.pid <= 2 && p.selfIsSelf && !p.seesHostProc && !p.signalsHost) {
      report.pidNamespace = true;
      report.freshProc = true;
      set('pid', true, 'private pid namespace with its own procfs');
    } else if (report.pidNamespace) {
      set('pid', true, 'private pid namespace with empty read-only /proc (fresh procfs unavailable)');
    } else {
      set('pid', false, `host process visibility is not isolated and no private pid namespace: ${ns.err || 'host pid reachable'}`);
    }
    caps.detail.procfs = report.freshProc ? 'private' : 'empty';
    caps.detail.pid_namespace = report.pidNamespace ? 'available' : 'unavailable';

    const sock = join(root, `e-${randomBytes(4).toString('hex')}.sock`);
    const proxy = await startEgressProxy({ socketPath: sock, allowlist: ['allowed.invalid'] });
    try {
      const n = await trial({ pidNamespace: report.pidNamespace, freshProc: report.freshProc, diagnosticProc: !report.freshProc, netNamespace: true, binds: [...baseBinds, { host: sock, inside: sock, socket: true }] }, sock);
      if (!n.seen) {
        set('network', false, `bwrap --unshare-net failed: ${n.err}`);
        set('egress_allowlist', false, 'requires a private network namespace');
        return;
      }
      const isolated = !n.seen.reachedTcp && !!n.seen.netns && n.seen.netns !== readlinkSync('/proc/self/ns/net') && n.seen.interfaces.every((i) => i === 'lo');
      set('network', isolated, isolated ? 'private network namespace; host TCP port unreachable' : 'sandbox could reach the host network');
      let code: unknown;
      try {
        code = JSON.parse(n.seen.egress ?? 'null')?.error?.code;
      } catch {
        code = undefined;
      }
      if (!isolated) set('egress_allowlist', false, 'requires a private network namespace');
      else if (code !== 'denied') set('egress_allowlist', false, 'egress proxy did not deny a request over its unix socket');
      else set('egress_allowlist', true, 'egress proxy reachable over a unix socket and denies unlisted hosts');
    } finally {
      await proxy.close();
    }
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
}
