import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { cliPath, runCli, sleep, testApi } from './helpers.js';

const t = await testApi();

// Fixture manifests: the wiring must validate destinations without depending on the sdk package's
// adapters directory being synced to the build host.
const adaptersDir = mkdtempSync(join(tmpdir(), 'bp-api-wiring-adapters-'));
for (const name of ['echo', 'report']) {
  mkdirSync(join(adaptersDir, name));
  writeFileSync(
    join(adaptersDir, name, 'manifest.json'),
    JSON.stringify({
      name,
      version: '1.0.0',
      command: ['node', `adapters/${name}/adapter.mjs`],
      trust: 'untrusted',
      resources: { timeout_ms: 30000 },
      egress: [],
      destinations: { [name]: {} },
      stop: { signal: 'SIGTERM', grace_ms: 2000 },
    }),
  );
}
after(() => rmSync(adaptersDir, { recursive: true, force: true }));

const children: ChildProcess[] = [];
after(() => {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
});

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function procEnv(port: number, overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DATABASE_URL: t.url,
    BP_ADAPTERS_DIR: adaptersDir,
    BP_WORK_ROOT: join(adaptersDir, 'work'),
    BP_API_PORT: String(port),
    BP_API_URL: `http://127.0.0.1:${port}`,
    BP_DESTINATION_ECHO_URL: 'http://127.0.0.1:1/echo',
    BP_DESTINATION_REPORT_URL: 'http://127.0.0.1:1/report',
    BP_ALLOW_DEGRADED_ISOLATION: '1',
    ...overrides,
  };
}

interface ApiProc {
  base: string;
  err(): string;
  stop(): Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

async function startApi(overrides: NodeJS.ProcessEnv = {}): Promise<ApiProc> {
  const port = await freePort();
  const child = spawn(process.execPath, [cliPath(), 'api'], { cwd: process.cwd(), env: procEnv(port, overrides) });
  children.push(child);
  let err = '';
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  let exited: { code: number | null; signal: NodeJS.Signals | null } | null = null;
  child.on('close', (code, signal) => {
    exited = { code, signal };
  });
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 20_000;
  let healthy = false;
  while (Date.now() < deadline && !healthy) {
    if (exited) throw new Error(`bp api exited before serving: ${JSON.stringify(exited)} ${err.slice(-600)}`);
    try {
      const response = await fetch(`${base}/v1/health`);
      healthy = response.status === 200;
    } catch {
      /* not up yet */
    }
    if (!healthy) await sleep(200);
  }
  assert.ok(healthy, `bp api never became healthy: ${out.slice(-200)} ${err.slice(-600)}`);
  return {
    base,
    err: () => err,
    stop: async () => {
      if (exited) return exited;
      child.kill('SIGTERM');
      const stopDeadline = Date.now() + 15_000;
      while (!exited && Date.now() < stopDeadline) await sleep(100);
      if (!exited) {
        child.kill('SIGKILL');
        throw new Error('bp api did not exit within 15 s of SIGTERM');
      }
      return exited;
    },
  };
}

test('bp api serves /v1/health with a real held_effects count and never claims jobs', async () => {
  const { jobId: heldJobId } = await t.seedHeldEffect();
  const pending = await t.req('POST', '/v1/jobs', { body: { adapter: 'echo', payload: { stay: 'pending' } } });
  assert.equal(pending.status, 201);

  const proc = await startApi();
  try {
    const health = await (await fetch(`${proc.base}/v1/health`)).json();
    assert.deepEqual(health, { status: 'ok', jobs_running: 0, held_effects: 1 });

    await sleep(1500);
    const still = await t.req('GET', `/v1/jobs/${pending.json.job_id}`);
    assert.equal(still.json.state, 'pending', 'bp api must never claim jobs');
    assert.equal(still.json.attempts, 0);
    const held = await t.req('GET', `/v1/jobs/${heldJobId}`);
    assert.equal(held.json.state, 'held');
  } finally {
    const exit = await proc.stop();
    assert.equal(exit.code, 0, `bp api must exit 0 on SIGTERM: ${JSON.stringify(exit)} ${proc.err()}`);
  }
});

test('bp resolve confirms a held effect through the bp api process wiring', async () => {
  const { jobId, effectKey } = await t.seedHeldEffect();
  const proc = await startApi();
  try {
    const res = await runCli(
      ['resolve', effectKey, '--decision', 'confirm', '--reason', 'wiring test', '--operator', 'wiring-tester', '--json'],
      { BP_API_URL: proc.base },
    );
    assert.equal(res.code, 0, res.err);
    const body = JSON.parse(res.out);
    assert.equal(body.effect.effect_key, effectKey);
    assert.equal(body.effect.state, 'confirmed');
    assert.equal(body.job.job_id, jobId);
    assert.equal(body.job.state, 'pending');
    const job = await t.store.getJob(jobId);
    assert.equal(job?.state, 'pending');
  } finally {
    const exit = await proc.stop();
    assert.equal(exit.code, 0, `bp api must exit 0 on SIGTERM: ${JSON.stringify(exit)} ${proc.err()}`);
  }
});

test('bp api refuses to start when a manifest destination has no driver variable', async () => {
  const res = await runCli(['api'], procEnv(18_999, { BP_DESTINATION_ECHO_URL: '' }));
  assert.notEqual(res.code, 0);
  assert.ok(res.err.includes('echo'), `error must name the destination: ${res.err}`);
  assert.ok(res.err.includes('BP_DESTINATION_ECHO_URL'), `error must name the variable: ${res.err}`);
});

test('bp worker refuses to start when a manifest destination has no driver variable', async () => {
  const res = await runCli(['worker'], procEnv(18_999, { BP_DESTINATION_REPORT_URL: '' }));
  assert.notEqual(res.code, 0);
  assert.ok(res.err.includes('report'), `error must name the destination: ${res.err}`);
  assert.ok(res.err.includes('BP_DESTINATION_REPORT_URL'), `error must name the variable: ${res.err}`);
});