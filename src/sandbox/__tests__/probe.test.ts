import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { BOUNDARIES, createSandbox, probeSandbox } from '../index.js';
import { hostReport, hostSandbox, makePlan, manifest, nodeCommand, readJson, requireHost, tempDir, wrapper } from './helpers.js';

const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 15_000 });

test('probe reports every boundary as a boolean with a detail', async (t) => {
  const caps = await createSandbox().probe();
  for (const b of BOUNDARIES) {
    assert.equal(typeof caps[b], 'boolean', b);
    assert.ok(caps.detail[b], b);
  }
  t.diagnostic(`capabilities ${JSON.stringify(caps)}`);
});

test('probe requires a private pid namespace and hides the host with private or empty procfs', async t => {
  const { capabilities: caps } = await hostReport();
  const r = run('bwrap', ['--ro-bind', '/', '/', '--unshare-pid', '--proc', '/proc', '/bin/sh', '-c', `cat /proc/${process.pid}/stat 2>/dev/null; echo ok`]);
  const hostStart = readFileSync('/proc/self/stat', 'utf8').split(') ').pop()!.split(' ')[19]!;
  const isolated = r.status === 0 && !r.stdout.includes(hostStart);
  assert.equal(caps.detail.procfs, isolated ? 'private' : 'empty');
  if (!caps.pid) {
    assert.equal(caps.detail.pid_namespace, 'unavailable');
    return;
  }
  const plan = await makePlan(t, manifest({
    command: nodeCommand(`emit({pid: process.pid, host: fs.existsSync('/proc/${process.pid}/stat'),
      empty: fs.readdirSync('/proc').length === 0})`),
  }));
  const h = await (await hostSandbox()).launch(plan);
  assert.equal((await h.wait()).code, 0);
  const actual = readJson(h.stdoutPath);
  assert.ok(actual.pid <= 2);
  assert.equal(actual.host, false);
  assert.equal(actual.empty, !isolated);
});

test('probe network flag matches reachability of a host TCP port', async (t) => {
  const { capabilities: caps } = await hostReport();
  const server = net.createServer((c) => c.destroy());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const port = (server.address() as net.AddressInfo).port;
  const r = run('bwrap', ['--ro-bind', '/', '/', '--unshare-net', '/bin/true']);
  assert.equal(caps.network, r.status === 0, caps.detail.network);
  if (!caps.network) {
    assert.equal(caps.egress_allowlist, false);
    return;
  }
  const plan = await makePlan(t, manifest({
    command: nodeCommand(`const s = net.connect(${port}, '127.0.0.1'); s.on('connect', () => { emit({ reached: true }); s.destroy(); }); s.on('error', (e) => emit({ reached: false, code: e.code }));`),
  }));
  const h = await (await hostSandbox()).launch(plan);
  await h.wait();
  assert.equal(readJson(h.stdoutPath).reached, false);
});

test('probe filesystem flag matches a read-only root and hidden host files', async (t) => {
  const { capabilities: caps } = await hostReport();
  const r = run('bwrap', ['--ro-bind', '/', '/', '/bin/true']);
  assert.equal(caps.filesystem, r.status === 0, caps.detail.filesystem);
  if (!(await requireHost(t, ['filesystem']))) return;
  const secret = join(tempDir(t), 'secret');
  writeFileSync(secret, 's');
  const plan = await makePlan(t, manifest({
    command: nodeCommand(`
      const w = (p) => { try { fs.writeFileSync(p, 'x'); return true; } catch { return false; } };
      emit({ secret: fs.existsSync(${JSON.stringify(secret)}), cwd: fs.existsSync(${JSON.stringify(process.cwd())}),
        root: w('/x'), usr: w('/usr/x'), etc: w('/etc/x'), work: w('/work/out'), tmp: w('/tmp/bp-private-${process.pid}') });`),
  }));
  const h = await (await hostSandbox()).launch(plan);
  await h.wait();
  assert.deepEqual(readJson(h.stdoutPath), { secret: false, cwd: false, root: false, usr: false, etc: false, work: true, tmp: true });
  assert.ok(existsSync(join(plan.workDir, 'out')));
  assert.ok(!existsSync(`/tmp/bp-private-${process.pid}`));
});

test('probe cgroup flags match limits observed in a systemd user scope', () => hostReport().then(({ capabilities: caps }) => {
  const r = run('systemd-run', ['--user', '--scope', '--quiet', '-p', 'MemoryMax=32M', '-p', 'CPUQuota=50%', '-p', 'TasksMax=20', '--', '/bin/sh', '-c',
    'd=/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup); for f in memory.max cpu.max pids.max; do echo "$f=$(cat $d/$f 2>/dev/null)"; done']);
  const out = r.status === 0 ? r.stdout : '';
  assert.equal(caps.cgroup_memory, out.includes('memory.max=33554432'), caps.detail.cgroup_memory);
  assert.equal(caps.cgroup_cpu, out.includes('cpu.max=50000 100000'), caps.detail.cgroup_cpu);
  assert.equal(caps.cgroup_pids, out.includes('pids.max=20'), caps.detail.cgroup_pids);
}));

test('probe turns flags off when the underlying tools stop providing them', async (t) => {
  const none = (await probeSandbox({ bwrapPath: '/nonexistent', systemdRunPath: '/nonexistent' })).capabilities;
  for (const b of BOUNDARIES) assert.equal(none[b], false, b);

  if (!(await requireHost(t, ['cgroup_cpu']))) return;
  const dir = tempDir(t);
  const [noNet, noCpu, noPids, noMem] = await Promise.all([
    probeSandbox({ bwrapPath: wrapper(dir, '/usr/bin/bwrap', ['--unshare-net']) }),
    probeSandbox({ systemdRunPath: wrapper(dir, '/usr/bin/systemd-run', ['CPUQuota=']) }),
    probeSandbox({ systemdRunPath: wrapper(dir, '/usr/bin/systemd-run', ['TasksMax=']) }),
    probeSandbox({ systemdRunPath: wrapper(dir, '/usr/bin/systemd-run', ['MemoryMax=']) }),
  ]);
  assert.equal(noNet.capabilities.filesystem, true, noNet.capabilities.detail.filesystem);
  assert.equal(noNet.capabilities.network, false);
  assert.equal(noNet.capabilities.egress_allowlist, false);
  assert.deepEqual([noCpu.capabilities.cgroup_cpu, noCpu.capabilities.cgroup_memory, noCpu.capabilities.cgroup_pids], [false, true, true]);
  assert.deepEqual([noPids.capabilities.cgroup_cpu, noPids.capabilities.cgroup_memory, noPids.capabilities.cgroup_pids], [true, true, false]);
  assert.deepEqual([noMem.capabilities.cgroup_cpu, noMem.capabilities.cgroup_memory, noMem.capabilities.cgroup_pids], [true, false, true]);
});
