import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { after, beforeEach } from 'node:test';
import { join } from 'node:path';
import type { Claim } from '../../contract.js';
import { createEffectStore, createJobStore } from '../../core/store.js';
import { migrate } from '../../db/migrate.js';
import { closePool, createPool, query, type Pool } from '../../db/pool.js';
import type { EffectStore, JobStore, Sandbox, SandboxCapabilities } from '../../ports.js';
import { createSandbox } from '../../sandbox/index.js';
import { PACKAGE_ROOT } from '../config.js';
import { createApiServer, type ApiServer } from '../server.js';

export const TEST_CAPABILITIES: SandboxCapabilities = {
  filesystem: true,
  pid: false,
  network: true,
  egress_allowlist: true,
  cgroup_cpu: true,
  cgroup_memory: true,
  cgroup_pids: true,
  detail: { pid: 'injected for api tests', pid_namespace: 'available' },
};

export interface WireResult {
  status: number;
  json: any;
  text: string;
}

export interface TestApi {
  pool: Pool;
  /** Scoped connection string a child process must use to see these tables. */
  url: string;
  store: JobStore;
  effects: EffectStore;
  api: ApiServer;
  base: string;
  req(method: string, path: string, opts?: { body?: unknown; headers?: Record<string, string> }): Promise<WireResult>;
  /** A job parked in `held` with one `unknown` effect, seeded through the stores only. */
  seedHeldEffect(): Promise<{ jobId: string; effectKey: string; claim: Claim }>;
  /** A completed job with one completed step and one confirmed effect. */
  seedCompletedJob(): Promise<{ jobId: string; effectKey: string }>;
}

/** Real Postgres in a schema of its own, so parallel test files never see each other's jobs. */
export async function testApi(opts: { sandbox?: Sandbox } = {}): Promise<TestApi> {
  const schema = `bp_api_test_${randomBytes(6).toString('hex')}`;
  const admin = createPool();
  await query(admin, `create schema ${schema}`);
  const scoped = new URL(process.env.DATABASE_URL!);
  scoped.searchParams.set('options', `-c search_path=${schema}`);
  const url = scoped.toString();
  const pool = createPool(url);
  await migrate(pool);

  after(async () => {
    await closePool(pool);
    await query(admin, `drop schema ${schema} cascade`);
    await closePool(admin);
  });
  beforeEach(async () => {
    await query(pool, 'truncate bp_jobs, bp_limits cascade');
  });

  const store = createJobStore(pool);
  const effects = createEffectStore(pool);
  const sandbox = opts.sandbox ?? createSandbox({ capabilities: TEST_CAPABILITIES });
  const api = createApiServer({ store, effects, sandbox, port: 0 });
  await api.start();
  const base = `http://127.0.0.1:${api.port}`;
  after(async () => {
    await api.stop();
  });

  async function req(method: string, path: string, { body, headers }: { body?: unknown; headers?: Record<string, string> } = {}): Promise<WireResult> {
    const response = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(headers ?? {}) },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await response.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* non-JSON body */
    }
    return { status: response.status, json, text };
  }

  return {
    pool,
    url,
    store,
    effects,
    api,
    base,
    req,
    async seedHeldEffect() {
      // A unique tenant keeps the claim deterministic even when an earlier resolved job is pending.
      const tenant = `seed-${randomBytes(4).toString('hex')}`;
      const job = (await store.submit({ adapter: 'echo', tenant, payload: { flow: 'held' } })).job;
      const claim = await store.claim('api-test-worker', 30, { tenant });
      assert.ok(claim, 'nothing was claimable');
      assert.equal(claim.job.job_id, job.job_id);
      const effectKey = `${job.job_id}:0:send`;
      const begun = await effects.beginEffect(claim, { effect_key: effectKey, destination: 'echo', request: { hello: 'world' }, step_ordinal: 0 });
      assert.ok(begun.ok);
      const recorded = await effects.recordAttempt(claim, effectKey, { outcome: 'unknown', error: 'destination timeout' });
      assert.ok(recorded.ok);
      const held = await store.hold(claim, 'effect outcome unknown');
      assert.ok(held.ok);
      return { jobId: job.job_id, effectKey, claim };
    },
    async seedCompletedJob() {
      const tenant = `seed-${randomBytes(4).toString('hex')}`;
      const job = (await store.submit({ adapter: 'echo', tenant, payload: { flow: 'completed' } })).job;
      const claim = await store.claim('api-test-worker', 30, { tenant });
      assert.ok(claim, 'nothing was claimable');
      assert.equal(claim.job.job_id, job.job_id);
      const started = await store.stepStart(claim, { ordinal: 0, name: 'prepare' });
      assert.ok(started.ok);
      const completed = await store.stepComplete(claim, 0, { prepared: true });
      assert.ok(completed.ok);
      const effectKey = `${job.job_id}:0:send`;
      const begun = await effects.beginEffect(claim, { effect_key: effectKey, destination: 'echo', request: { hello: 'world' }, step_ordinal: 0 });
      assert.ok(begun.ok);
      const recorded = await effects.recordAttempt(claim, effectKey, { outcome: 'accepted', receipt: { id: 'receipt-1' } });
      assert.ok(recorded.ok);
      const done = await store.complete(claim, { receipt: { id: 'receipt-1' } });
      assert.ok(done.ok);
      return { jobId: job.job_id, effectKey };
    },
  };
}

export interface CliRun {
  code: number | null;
  signal: NodeJS.Signals | null;
  out: string;
  err: string;
}

export function cliPath(): string {
  return join(PACKAGE_ROOT, 'dist', 'cli.js');
}

export function runCli(args: string[], env: NodeJS.ProcessEnv = {}): Promise<CliRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath(), ...args], {
      cwd: PACKAGE_ROOT,
      env: { ...process.env, ...env },
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code, signal, out, err }));
  });
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));