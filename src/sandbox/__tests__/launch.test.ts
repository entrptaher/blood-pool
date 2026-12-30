import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { IsolationUnavailableError, LaunchError, resolveCommand, startEgressProxy, type EgressEvent } from '../index.js';
import { hostReport, hostSandbox, listenHttp, makePlan, manifest, nodeCommand, readJson, requireHost, tempDir, wrapper } from './helpers.js';

const FETCH = `
const bpFetch = (url) => new Promise((res, rej) => {
  const s = net.connect(process.env.BP_EGRESS_SOCKET, () => s.write(JSON.stringify({ id: 1, method: 'fetch', params: { url, method: 'GET', headers: {}, body: null } }) + '\\n'));
  let b = ''; s.on('error', rej);
  s.on('data', (d) => { b += d; if (b.includes('\\n')) { s.destroy(); res(JSON.parse(b)); } });
});`;

test('adapter receives the invocation, BP_ environment and control socket', async (t) => {
  if (!(await requireHost(t, []))) return;
  process.env.BP_TEST_HOST_SECRET = 'leak';
  t.after(() => delete process.env.BP_TEST_HOST_SECRET);
  const plan = await makePlan(t, manifest({
    command: [...nodeCommand(`
      let c = ''; const s = net.connect(process.env.BP_CONTROL_SOCKET);
      s.on('data', (d) => (c += d));
      s.on('end', () => { console.error('to-stderr'); emit({ raw, env: process.env, c, arg: process.argv[1], uid: process.getuid(), cwd: process.cwd() }); process.exitCode = 3; });`), '$HOME'],
  }), { hello: 'wörld' });
  const h = await (await hostSandbox()).launch(plan);
  assert.deepEqual(await h.wait(), { code: 3, signal: null, timedOut: false, oom: false });
  const o = readJson(h.stdoutPath);
  assert.equal(o.raw, JSON.stringify(plan.invocation) + '\n');
  assert.equal(o.c, 'hello\n');
  assert.equal(o.arg, '$HOME');
  assert.equal(o.uid, 65534);
  assert.equal(o.cwd, '/work');
  assert.equal(o.env.BP_TEST_HOST_SECRET, undefined);
  assert.equal(o.env.DATABASE_URL, undefined);
  assert.deepEqual(
    [o.env.BP_CONTROL_SOCKET, o.env.BP_JOB_ID, o.env.BP_ATTEMPT, o.env.BP_GENERATION, o.env.BP_WORK_DIR, o.env.BP_TENANT],
    ['/run/bp/control.sock', 'job-1', '2', '7', '/work', 'acme'],
  );
  assert.ok(o.env.BP_EGRESS_SOCKET);
  assert.equal(h.stderrPath, join(plan.workDir, 'stderr.log'));
  assert.equal(readFileSync(h.stderrPath, 'utf8'), 'to-stderr\n');
});

test('sandboxed adapter cannot reach the network directly', async (t) => {
  if (!(await requireHost(t, ['network']))) return;
  let connections = 0;
  const server = net.createServer((c) => { connections++; c.destroy(); });
  await new Promise<void>((r) => server.listen(0, '0.0.0.0', r));
  t.after(() => server.close());
  const port = (server.address() as net.AddressInfo).port;
  const plan = await makePlan(t, manifest({
    command: nodeCommand(`
      const tryc = (host, port) => new Promise((res) => { const s = net.connect({ host, port }); s.setTimeout(1500, () => { s.destroy(); res('timeout'); });
        s.on('connect', () => { s.destroy(); res('connected'); }); s.on('error', (e) => res(e.code)); });
      Promise.all([tryc('127.0.0.1', ${port}), tryc('1.1.1.1', 443)]).then((r) => emit({ r, ifaces: Object.keys(require('os').networkInterfaces()) }));`),
  }));
  const h = await (await hostSandbox()).launch(plan);
  assert.equal((await h.wait()).code, 0, readFileSync(h.stderrPath, 'utf8'));
  const o = readJson(h.stdoutPath);
  assert.equal(o.r[0], 'ECONNREFUSED');
  assert.equal(o.r[1], 'ENETUNREACH');
  assert.deepEqual(o.ifaces.filter((i: string) => i !== 'lo'), []);
  assert.equal(connections, 0);
});

test('adapter reaches allowlisted hosts only through the egress socket', async (t) => {
  if (!(await requireHost(t, ['egress_allowlist']))) return;
  const port = await listenHttp(t, (_q, s) => s.end('via-proxy'));
  const command = nodeCommand(`${FETCH} (async () => emit([await bpFetch('http://127.0.0.1:${port}/'), await bpFetch('http://example.com/')]))();`);

  const events: EgressEvent[] = [];
  const sb = await hostSandbox({ onEgressRequest: (e, inv) => { assert.equal(inv.job_id, 'job-1'); events.push(e); } });
  const h = await sb.launch(await makePlan(t, manifest({ command, egress: ['127.0.0.1'] })));
  await h.wait();
  const [ok, denied] = readJson(h.stdoutPath);
  assert.equal(ok.result.body, 'via-proxy');
  assert.equal(denied.error.code, 'denied');
  assert.deepEqual(events.map((e) => e.outcome), ['allowed', 'denied']);

  const proxy = await startEgressProxy({ socketPath: join(tempDir(t), 'e.sock'), allowlist: [] });
  t.after(() => proxy.close());
  const plan = await makePlan(t, manifest({ command }));
  const h2 = await sb.launch({ ...plan, egressSocket: proxy.socketPath });
  await h2.wait();
  assert.equal(readJson(h2.stdoutPath)[0].error.code, 'denied');
});

test('MemoryMax is enforced and wait() reports oom', async (t) => {
  if (!(await requireHost(t, ['cgroup_memory']))) return;
  const sb = await hostSandbox();
  const resources = { timeout_ms: 20_000, memory_bytes: 96 * 1024 * 1024, pids: 64 };
  const hog = await sb.launch(await makePlan(t, manifest({ resources, command: nodeCommand(`const a = []; for (;;) a.push(Buffer.alloc(4 << 20, 1));`) })));
  assert.deepEqual(await hog.wait(), { code: null, signal: 'SIGKILL', timedOut: false, oom: true });

  // A plain SIGKILL is not mistaken for OOM.
  const self = await sb.launch(await makePlan(t, manifest({ resources, command: ['/bin/sh', '-c', 'kill -9 $$'] })));
  assert.deepEqual(await self.wait(), { code: null, signal: 'SIGKILL', timedOut: false, oom: false });
});

test('TasksMax is enforced', async (t) => {
  if (!(await requireHost(t, ['cgroup_pids']))) return;
  // Fork until the limit is hit, then stay alive so the host can inspect the cgroup.
  const script = `
    my $n = 0; my $err = '';
    for (1..100) {
      my $pid = fork();
      if (!defined $pid) { $err = $!{EAGAIN} ? 'EAGAIN' : "$!"; last; }
      if ($pid == 0) { sleep 60; exit 0; }
      $n++;
    }
    open(my $f, '>', '/work/tmp') or die; print $f qq({"n":$n,"err":"$err"}); close $f;
    rename '/work/tmp', '/work/result';
    sleep 60;`;
  const plan = await makePlan(t, manifest({ resources: { timeout_ms: 20_000, pids: 16 }, command: ['/usr/bin/perl', '-e', script] }));
  const h = await (await hostSandbox()).launch(plan);
  const result = join(plan.workDir, 'result');
  for (let i = 0; i < 100 && !existsSync(result); i++) await sleep(100);
  const limit = readFileSync(join(h.cgroupPath, 'pids.max'), 'utf8').trim();
  const events = readFileSync(join(h.cgroupPath, 'pids.events'), 'utf8');
  h.kill('SIGKILL');
  await h.wait();
  assert.equal(limit, '16');
  assert.match(events, /max [1-9]/);
  const o = readJson(result);
  assert.equal(o.err, 'EAGAIN');
  assert.ok(o.n > 0 && o.n < 16, `forked ${o.n}`);
});

test('CPUQuota is applied from cpu_ms', async (t) => {
  if (!(await requireHost(t, ['cgroup_cpu']))) return;
  const h = await (await hostSandbox()).launch(await makePlan(t, manifest({
    resources: { timeout_ms: 20_000, cpu_ms: 5_000, memory_bytes: 64 * 1024 * 1024 }, command: ['/bin/sleep', '30'],
  })));
  assert.equal(readFileSync(join(h.cgroupPath, 'cpu.max'), 'utf8').trim(), '25000 100000');
  assert.equal(readFileSync(join(h.cgroupPath, 'memory.max'), 'utf8').trim(), String(64 * 1024 * 1024));
  assert.equal(readFileSync(join(h.cgroupPath, 'memory.swap.max'), 'utf8').trim(), '0');
  h.kill('SIGKILL');
  assert.deepEqual(await h.wait(), { code: null, signal: 'SIGKILL', timedOut: false, oom: false });
});

test('timeout delivers SIGTERM first and reports timedOut', async (t) => {
  if (!(await requireHost(t, []))) return;
  const h = await (await hostSandbox()).launch(await makePlan(t, manifest({
    resources: { timeout_ms: 1500 }, stop: { signal: 'SIGTERM', grace_ms: 10_000 },
    command: nodeCommand(`process.on('SIGTERM', () => { console.log('got-term'); process.exit(0); }); setInterval(() => {}, 1000);`),
  })));
  const t0 = Date.now();
  assert.deepEqual(await h.wait(), { code: 0, signal: null, timedOut: true, oom: false });
  assert.ok(Date.now() - t0 < 8000);
  assert.equal(readFileSync(h.stdoutPath, 'utf8'), 'got-term\n');
});

test('timeout escalates to SIGKILL after grace_ms', async (t) => {
  if (!(await requireHost(t, []))) return;
  const t0 = Date.now();
  const h = await (await hostSandbox()).launch(await makePlan(t, manifest({
    resources: { timeout_ms: 1500 }, stop: { signal: 'SIGTERM', grace_ms: 700 },
    command: nodeCommand(`process.on('SIGTERM', () => console.log('ignored')); setInterval(() => {}, 1000);`),
  })));
  assert.deepEqual(await h.wait(), { code: null, signal: 'SIGKILL', timedOut: true, oom: false });
  assert.ok(Date.now() - t0 >= 2100);
  assert.equal(readFileSync(h.stdoutPath, 'utf8'), 'ignored\n');
  for (let i = 0; i < 50 && existsSync(h.cgroupPath); i++) await sleep(100);
  assert.ok(!existsSync(h.cgroupPath), 'scope cleaned up');
});

test('launch refuses when the scope does not apply the limits', async (t) => {
  if (!(await requireHost(t, []))) return;
  const sb = await hostSandbox({ systemdRunPath: wrapper(tempDir(t), '/usr/bin/systemd-run', ['MemoryMax=']) });
  const plan = await makePlan(t, manifest({ command: ['/bin/touch', '/work/ran'] }));
  await assert.rejects(sb.launch(plan), (e: unknown) => e instanceof IsolationUnavailableError && e.missing.includes('cgroup_memory'));
  assert.ok(!existsSync(join(plan.workDir, 'ran')));
});

test('launch refuses to follow a planted output symlink', async (t) => {
  if (!(await requireHost(t, []))) return;
  const target = join(tempDir(t), 'victim');
  writeFileSync(target, 'keep');
  const plan = await makePlan(t, manifest());
  symlinkSync(target, join(plan.workDir, 'stdout.log'));
  await assert.rejects((await hostSandbox()).launch(plan), LaunchError);
  assert.equal(readFileSync(target, 'utf8'), 'keep');
});

test('readOnlyBinds exposes adapter code read-only', async (t) => {
  if (!(await requireHost(t, []))) return;
  const dir = tempDir(t);
  writeFileSync(join(dir, 'a.sh'), 'cat "$0" >/dev/null && echo loaded; echo x > "$0" 2>/dev/null || echo readonly\n');
  const m = resolveCommand(manifest({ command: ['sh', 'a.sh'] }), dir);
  assert.deepEqual(m.command, ['/usr/bin/sh', join(dir, 'a.sh')]);
  const h = await (await hostSandbox({ readOnlyBinds: [dir] })).launch(await makePlan(t, m));
  assert.equal((await h.wait()).code, 0);
  assert.equal(readFileSync(h.stdoutPath, 'utf8'), 'loaded\nreadonly\n');
});

test('the sandbox dies with its launcher', async (t) => {
  if (!(await requireHost(t, []))) return;
  const { capabilities } = await hostReport();
  const base = await makePlan(t, manifest({ command: ['/bin/sleep', '60'] }));
  const plan = base;
  const index = new URL('../index.js', import.meta.url).href;
  const launcher = spawn(process.execPath, ['--input-type=module', '-e', `
    const { createSandbox } = await import(${JSON.stringify(index)});
    const h = await createSandbox({ capabilities: ${JSON.stringify(capabilities)}, allowDegradedIsolation: true }).launch(${JSON.stringify(plan)});
    const fs = await import('node:fs');
    const sockets = fs.readFileSync('/proc/net/unix', 'utf8').split(String.fromCharCode(10));
    const ids = new Set(fs.readdirSync('/proc/self/fd').map(fd => {
      try { return fs.readlinkSync('/proc/self/fd/' + fd); } catch { return ''; }
    }));
    const proxy = sockets.map(line => line.trim().split(/ +/)).find(fields =>
      fields[7]?.startsWith('/tmp/bp-egress-') && ids.has('socket:['+fields[6]+']'))?.[7];
    console.log(JSON.stringify([h.cgroupPath, proxy]));`], { stdio: ['ignore', 'pipe', 'inherit'] });
  const cg = await new Promise<string>((r) => launcher.stdout.once('data', (d) => r(String(d).trim())));
  const [scope, proxy] = JSON.parse(cg);
  assert.ok(existsSync(scope) && proxy && existsSync(proxy));
  launcher.kill('SIGKILL');
  for (let i = 0; i < 50 && existsSync(scope); i++) await sleep(100);
  assert.ok(!existsSync(scope), 'scope removed after launcher death');
  assert.ok(!existsSync(proxy), 'egress socket removed after launcher death');
});
