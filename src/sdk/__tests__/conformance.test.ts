/**
 * SDK conformance suite: runs the reference adapters as real child processes against the real
 * control server over real unix sockets, with an in-memory ControlApi. No database is involved.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { AdapterInvocation, ControlApi, EffectOutcome, StepRecord } from '../../contract.js';
import { startControlServer } from '../../control/server.js';
import { ControlClient, FencedOutError, effectKey } from '../index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PRELOAD = path.join(ROOT, 'src', 'sdk', '__tests__', 'fixtures', 'no-net.cjs');

/* ------------------------------------------------------- in-memory ControlApi */

class MemoryControlApi implements ControlApi {
  readonly calls: Array<{ method: string; params: unknown }> = [];
  readonly steps = new Map<number, StepRecord>();
  readonly effects = new Map<string, { request: unknown; count: number }>();
  readonly artifacts: Array<{ uri: string; digest?: string; bytes?: number; step_ordinal?: number }> = [];
  fenceOn?: (method: string, params: unknown) => boolean;
  delayMs?: (method: string) => number;
  effectOutcome?: EffectOutcome;

  constructor(private readonly jobId: string) {}

  private async gate(method: string, params: unknown): Promise<void> {
    this.calls.push({ method, params });
    const delay = this.delayMs?.(method) ?? 0;
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
    this.fenceCheck(method, params);
  }

  private fenceCheck(method: string, params: unknown): void {
    if (this.fenceOn?.(method, params)) {
      throw Object.assign(new Error('lease generation no longer current'), { code: 'fenced_out' });
    }
  }

  async stepStart(req: { ordinal: number; name: string; input_version?: string }): Promise<StepRecord> {
    await this.gate('stepStart', req);
    const existing = this.steps.get(req.ordinal);
    if (existing && existing.name === req.name) return existing;
    const rec: StepRecord = {
      job_id: this.jobId,
      ordinal: req.ordinal,
      name: req.name,
      state: 'running',
      input_version: req.input_version ?? null,
      code_version: null,
      output: null,
      started_at: new Date().toISOString(),
      completed_at: null,
    };
    this.steps.set(req.ordinal, rec);
    return rec;
  }

  async stepComplete(req: { ordinal: number; output: unknown }): Promise<StepRecord> {
    await this.gate('stepComplete', req);
    const rec = this.steps.get(req.ordinal);
    if (!rec) throw Object.assign(new Error('step not started'), { code: 'bad_request' });
    const updated: StepRecord = { ...rec, state: 'completed', output: req.output, completed_at: new Date().toISOString() };
    this.steps.set(req.ordinal, updated);
    return updated;
  }

  async artifact(req: { uri: string; digest?: string; bytes?: number; step_ordinal?: number }): Promise<{ artifact_id: number }> {
    await this.gate('artifact', req);
    this.artifacts.push(req);
    return { artifact_id: this.artifacts.length };
  }

  async effect(req: { effect_key: string; destination: string; request: unknown; step_ordinal?: number }): Promise<EffectOutcome> {
    this.calls.push({ method: 'effect', params: req });
    // The declaration is observed even when the call is fenced: the key arrived on the wire.
    const entry = this.effects.get(req.effect_key) ?? { request: req.request, count: 0 };
    entry.count += 1;
    this.effects.set(req.effect_key, entry);
    const delay = this.delayMs?.('effect') ?? 0;
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
    this.fenceCheck('effect', req);
    return this.effectOutcome ?? { status: 'confirmed', receipt: { effect_key: req.effect_key, delivered: true }, attempts: entry.count };
  }

  async progress(req: { message: string; percent?: number }): Promise<void> {
    await this.gate('progress', req);
  }

  async log(req: { level: 'debug' | 'info' | 'warn' | 'error'; message: string }): Promise<void> {
    await this.gate('log', req);
  }
}

/* ------------------------------------------------------------------- helpers */

function makeInvocation(jobId: string, over: Partial<AdapterInvocation> = {}): AdapterInvocation {
  return {
    job_id: jobId,
    tenant: 't1',
    adapter: 'echo',
    payload: { message: 'hello' },
    attempt: 1,
    generation: 1,
    resume_step: 0,
    steps: [],
    work_dir: '',
    control_socket: '',
    ...over,
  };
}

interface AdapterRun {
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  netLog: string | null;
}

async function runAdapter(
  name: 'echo' | 'report',
  inv: AdapterInvocation,
  api: MemoryControlApi,
  opts: { preload?: boolean; extraEnv?: Record<string, string> } = {},
): Promise<AdapterRun> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-sdk-'));
  const socketPath = path.join(dir, 'control.sock');
  const server = await startControlServer(api, socketPath);
  try {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      BP_CONTROL_SOCKET: socketPath,
      BP_JOB_ID: inv.job_id,
      BP_ATTEMPT: String(inv.attempt),
      BP_GENERATION: String(inv.generation),
      BP_WORK_DIR: dir,
      BP_TENANT: inv.tenant,
      ...opts.extraEnv,
    };
    delete env.BP_EGRESS_SOCKET;
    const netLogPath = path.join(dir, 'net.log');
    if (opts.preload) {
      env.NODE_OPTIONS = `--require ${PRELOAD}`;
      env.BP_NET_LOG = netLogPath;
    }
    const child = spawn(process.execPath, [path.join(ROOT, 'adapters', name, 'adapter.mjs')], {
      cwd: ROOT,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdin.write(JSON.stringify({ ...inv, control_socket: socketPath, work_dir: dir }) + '\n');
    child.stdin.end();
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    const { code, signal } = await new Promise<{ code: number | null; signal: string | null }>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`${name} adapter timed out`));
      }, 20000);
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.once('close', (c, s) => {
        clearTimeout(timer);
        resolve({ code: c, signal: s });
      });
    });
    const netLog = fs.existsSync(netLogPath) ? fs.readFileSync(netLogPath, 'utf8') : null;
    return { code, signal, stdout, stderr, netLog };
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function ordinals(api: MemoryControlApi, method: string): number[] {
  return api.calls.filter((c) => c.method === method).map((c) => (c.params as { ordinal: number }).ordinal);
}

/** Two attempts of the report job: attempt 1 is fenced at its effect; attempt 2 resumes at step 1. */
async function replayReport() {
  const job = 'job-report-replay';
  const payload = { items: ['a', 'b'] };
  const api1 = new MemoryControlApi(job);
  api1.fenceOn = (m) => m === 'effect';
  const run1 = await runAdapter('report', makeInvocation(job, { adapter: 'report', payload, attempt: 1, generation: 1 }), api1);
  const step0 = api1.steps.get(0);
  assert.ok(step0 && step0.state === 'completed');
  const api2 = new MemoryControlApi(job);
  const run2 = await runAdapter(
    'report',
    makeInvocation(job, {
      adapter: 'report',
      payload,
      attempt: 2,
      generation: 7,
      resume_step: 1,
      steps: [{ ordinal: 0, name: 'collect', output: step0.output }],
    }),
    api2,
  );
  return { job, api1, api2, run1, run2 };
}

/* --------------------------------------------------------------------- tests */

test('echo adapter completes two steps and one effect through the control socket', async () => {
  const job = 'job-echo-happy';
  const api = new MemoryControlApi(job);
  const run = await runAdapter('echo', makeInvocation(job, { payload: { message: 'hi' } }), api);
  assert.equal(run.code, 0);
  assert.match(run.stdout, /echo: success/);
  assert.deepEqual(ordinals(api, 'stepStart'), [0, 1]);
  assert.deepEqual(ordinals(api, 'stepComplete'), [0, 1]);
  assert.equal(api.effects.size, 1);
  const entry = api.effects.get(`${job}:1:echo`);
  assert.ok(entry);
  assert.equal(entry.count, 1);
  assert.deepEqual(entry.request, { message: 'hi' });
});

test('report adapter resumes at resume_step and skips completed steps', async () => {
  const { api1, api2, run1, run2 } = await replayReport();
  assert.equal(run1.code, 9);
  assert.equal(api1.steps.get(0)?.state, 'completed');
  assert.equal(run2.code, 0);
  assert.match(run2.stdout, /report: success/);
  assert.deepEqual(ordinals(api2, 'stepStart'), [1, 2]);
  assert.deepEqual(ordinals(api2, 'stepComplete'), [1, 2]);
  assert.equal(api2.steps.has(0), false);
  assert.equal(api2.artifacts.length, 1);
  assert.equal(api2.artifacts[0]?.step_ordinal, 2);
});

test('effect keys are identical across a replay of the same job (invariant 8)', async () => {
  const { job, api1, api2 } = await replayReport();
  const keys1 = [...api1.effects.keys()];
  const keys2 = [...api2.effects.keys()];
  assert.equal(keys1.length, 1);
  assert.equal(keys2.length, 1);
  assert.equal(keys1[0], keys2[0]);
  assert.equal(keys1[0], effectKey(job, 1, 'notify'));
  assert.equal(api2.effects.get(keys2[0] as string)?.count, 1);
});

test('a fenced-out adapter stops and exits without reporting success (invariant 9)', async () => {
  const job = 'job-echo-fenced';
  const api = new MemoryControlApi(job);
  api.fenceOn = (m) => m === 'effect';
  const run = await runAdapter('echo', makeInvocation(job), api);
  assert.equal(run.code, 9);
  assert.doesNotMatch(run.stdout, /success/);
  assert.match(run.stderr, /fenced_out/);
  assert.equal(api.effects.get(`${job}:1:echo`)?.count, 1);
  assert.equal(api.calls[api.calls.length - 1]?.method, 'effect');
});

test('control client rejects every call after fenced_out without touching the wire', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-sdk-'));
  const socketPath = path.join(dir, 'control.sock');
  const api = new MemoryControlApi('job-client-fenced');
  api.fenceOn = (m) => m === 'effect';
  const server = await startControlServer(api, socketPath);
  try {
    const client = await ControlClient.connect(socketPath);
    await assert.rejects(client.effect({ effect_key: 'k', destination: 'd', request: {} }), FencedOutError);
    assert.equal(client.fenced, true);
    await assert.rejects(client.progress({ message: 'x' }), FencedOutError);
    await assert.rejects(client.log({ level: 'info', message: 'x' }), FencedOutError);
    assert.equal(api.calls.length, 1);
    await client.close();
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every effect goes through the control API and the adapter opens no direct connection', async () => {
  const job = 'job-echo-nonet';
  const api = new MemoryControlApi(job);
  const run = await runAdapter('echo', makeInvocation(job), api, { preload: true });
  assert.equal(run.code, 0, `adapter stderr: ${run.stderr}`);
  assert.equal(api.effects.size, 1);
  assert.equal(run.netLog, null);

  // Positive control: the preload really does block a direct TCP connect.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-sdk-'));
  const netLog = path.join(dir, 'net.log');
  try {
    const child = spawn(
      process.execPath,
      ['-e', "try { require('node:net').connect({ host: '127.0.0.1', port: 9 }); } catch (e) { console.log('blocked:' + e.message); }"],
      { cwd: ROOT, env: { ...process.env, NODE_OPTIONS: `--require ${PRELOAD}`, BP_NET_LOG: netLog }, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('positive control timed out'));
      }, 10000);
      child.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    assert.match(out, /blocked:/);
    assert.match(fs.readFileSync(netLog, 'utf8'), /"kind":"tcp"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('control server pipelines requests, answers out of order, and rejects malformed lines and unknown methods', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-sdk-'));
  const socketPath = path.join(dir, 'control.sock');
  const api = new MemoryControlApi('job-wire');
  api.delayMs = (m) => (m === 'stepStart' ? 80 : 0);
  const server = await startControlServer(api, socketPath);
  try {
    const socket = net.connect(socketPath);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('error', reject);
    });
    const responses: Array<{ id: number; ok: boolean; result?: unknown; error?: { code: string; message: string } }> = [];
    const waiters: Array<() => void> = [];
    const decoder = new StringDecoder('utf8');
    let buf = '';
    socket.on('data', (chunk: Buffer) => {
      buf += decoder.write(chunk);
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        responses.push(JSON.parse(line));
        for (const w of waiters.splice(0)) w();
      }
    });
    const waitFor = (n: number) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout waiting for ${n} responses`)), 5000);
        const check = () => {
          if (responses.length >= n) {
            clearTimeout(timer);
            resolve();
          } else {
            waiters.push(check);
          }
        };
        check();
      });

    // Pipelined in one write; stepStart is slow, so responses must arrive out of order.
    socket.write(
      [
        JSON.stringify({ id: 1, method: 'stepStart', params: { ordinal: 0, name: 's' } }),
        JSON.stringify({ id: 2, method: 'log', params: { level: 'info', message: 'm' } }),
        JSON.stringify({ id: 3, method: 'progress', params: { message: 'p' } }),
      ].join('\n') + '\n',
    );
    await waitFor(3);
    assert.deepEqual(responses.slice(0, 3).map((r) => r.id), [2, 3, 1]);
    assert.equal(responses[2]?.ok, true);
    assert.equal((responses[2]?.result as StepRecord).ordinal, 0);

    socket.write('this is not json\n');
    await waitFor(4);
    assert.equal(responses[3]?.ok, false);
    assert.equal(responses[3]?.error?.code, 'bad_request');

    socket.write(JSON.stringify({ id: 4, method: 'bogus', params: {} }) + '\n');
    await waitFor(5);
    assert.equal(responses[4]?.id, 4);
    assert.equal(responses[4]?.error?.code, 'bad_request');

    socket.write(JSON.stringify({ id: 5, method: 'stepStart', params: { ordinal: 'x', name: 's' } }) + '\n');
    await waitFor(6);
    assert.equal(responses[5]?.id, 5);
    assert.equal(responses[5]?.error?.code, 'bad_request');

    api.fenceOn = (m) => m === 'effect';
    socket.write(JSON.stringify({ id: 6, method: 'effect', params: { effect_key: 'k', destination: 'd', request: {} } }) + '\n');
    await waitFor(7);
    assert.equal(responses[6]?.id, 6);
    assert.equal(responses[6]?.error?.code, 'fenced_out');

    socket.destroy();
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('bp.fetch reaches the egress proxy and surfaces a denial as a typed error', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-sdk-'));
  const controlSock = path.join(dir, 'control.sock');
  const egressSock = path.join(dir, 'egress.sock');
  const api = new MemoryControlApi('job-egress');
  const server = await startControlServer(api, controlSock);

  const seen: Array<Record<string, unknown>> = [];
  const proxy = net.createServer((conn) => {
    const decoder = new StringDecoder('utf8');
    let buf = '';
    conn.on('data', (chunk: Buffer) => {
      buf += decoder.write(chunk);
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        const req = JSON.parse(line) as { id: number; params: Record<string, unknown> };
        seen.push(req.params);
        const url = String(req.params.url);
        let resp: unknown;
        if (url === 'https://allowed.example/text') {
          resp = { id: req.id, ok: true, result: { status: 200, headers: { 'x-test': '1' }, body: 'hello', body_encoding: 'utf8' } };
        } else if (url === 'https://allowed.example/bin') {
          resp = { id: req.id, ok: true, result: { status: 200, headers: {}, body: Buffer.from([0, 255, 13, 10]).toString('base64'), body_encoding: 'base64' } };
        } else {
          resp = { id: req.id, ok: false, error: { code: 'denied', message: 'host not in manifest egress allowlist' } };
        }
        conn.write(JSON.stringify(resp) + '\n');
      }
    });
    conn.on('error', () => conn.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    proxy.once('error', reject);
    proxy.listen(egressSock, resolve);
  });

  try {
    const sdkUrl = pathToFileURL(path.join(ROOT, 'dist', 'sdk', 'index.js')).href;
    const script = `
import { readInvocation, connect, EgressError } from ${JSON.stringify(sdkUrl)};
const inv = await readInvocation();
const bp = await connect(inv);
const out = {};
const r = await bp.fetch('https://allowed.example/text', { method: 'POST', headers: { 'x-a': 'b' }, body: 'ping' });
out.text = { status: r.status, body: r.text(), header: r.headers['x-test'] };
const b = await bp.fetch('https://allowed.example/bin', { body: new Uint8Array([1, 2, 255]) });
out.bin = { status: b.status, bytes: Array.from(b.body), encoding: b.bodyEncoding };
try { await bp.fetch('https://evil.example/'); out.denied = null; }
catch (e) { out.denied = { name: e.name, code: e.code, typed: e instanceof EgressError }; }
await bp.close();
console.log(JSON.stringify(out));
`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      cwd: ROOT,
      env: { ...process.env, BP_CONTROL_SOCKET: controlSock, BP_EGRESS_SOCKET: egressSock },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdin.write(JSON.stringify(makeInvocation('job-egress', { control_socket: controlSock })) + '\n');
    child.stdin.end();
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    const code = await new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('egress probe timed out'));
      }, 15000);
      child.once('close', (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
    assert.equal(code, 0, `egress probe failed: ${stderr}`);
    const out = JSON.parse(stdout.trim());
    assert.deepEqual(out.text, { status: 200, body: 'hello', header: '1' });
    assert.deepEqual(out.bin, { status: 200, bytes: [0, 255, 13, 10], encoding: 'base64' });
    assert.deepEqual(out.denied, { name: 'EgressError', code: 'denied', typed: true });

    assert.equal(seen.length, 3);
    assert.equal(seen[0]?.method, 'POST');
    assert.equal(seen[0]?.body, 'ping');
    assert.equal(seen[0]?.body_encoding, 'utf8');
    assert.deepEqual(seen[0]?.headers, { 'x-a': 'b' });
    assert.equal(seen[1]?.body_encoding, 'base64');
    assert.deepEqual([...Buffer.from(String(seen[1]?.body), 'base64')], [1, 2, 255]);
    assert.equal(seen[2]?.url, 'https://evil.example/');
  } finally {
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});