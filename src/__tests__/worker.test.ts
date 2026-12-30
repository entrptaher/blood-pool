import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';
import { after, beforeEach, test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { JobState } from '../contract.js';
import { createJobStore } from '../core/store.js';
import { migrate } from '../db/migrate.js';
import { createPool } from '../db/pool.js';
import { createHttpDriver } from '../effects/index.js';
import { createRuntime, type RuntimeOptions } from '../index.js';
import { effectKey } from '../sdk/index.js';

// All workers, including the process killed in the takeover test, use this private schema.
const schema = 'bp_worker_test_' + randomBytes(8).toString('hex');
const admin = createPool();
await admin.query(`create schema ${schema}`);
process.env.PGOPTIONS = '-c search_path=' + schema;
const db = createPool();
assert.equal((await db.query('select current_schema()')).rows[0].current_schema, schema);
await migrate(db);
const store = createJobStore(db);
const adaptersDir = fileURLToPath(new URL('../../adapters', import.meta.url));

beforeEach(async () => { await db.query('truncate bp_jobs, bp_limits cascade'); });
after(async () => {
  await db.end();
  await admin.query(`drop schema ${schema} cascade`);
  await admin.end();
});

async function until<T>(read: () => Promise<T>, ready: (value: T) => boolean) {
  const deadline = performance.now() + 12_000;
  for (;;) {
    const value = await read();
    if (ready(value)) return value;
    if (performance.now() >= deadline) assert.fail(`wait timed out, last observation ${JSON.stringify(value)}`);
    await delay(20);
  }
}

async function state(id: string, target: JobState) {
  const job = await until(() => store.getJob(id), job => job?.state === target);
  assert.ok(job);
  return job;
}

const receipt = { delivery: 17 };

async function setup(t: TestContext, status: number | 'delay' | 'drop' = 200, options: Partial<RuntimeOptions> = {}) {
  const root = await mkdtemp('/tmp/bp-worker-');
  const workRoot = join(root, 'work');
  const posts: { key: string; body: unknown }[] = [];
  const queries: string[] = [];
  const waiting: ServerResponse[] = [];
  const respond = (res: ServerResponse) => res.writeHead(200, { 'content-type': 'application/json' })
    .end(JSON.stringify(receipt));
  const receiver = createServer(async (req, res) => {
    if (req.method === 'GET') {
      const key = new URL(req.url!, 'http://localhost').searchParams.get('key')!;
      queries.push(key);
      const found = status !== 503 && posts.some(post => post.key === key);
      res.end(JSON.stringify(found ? { found, receipt } : { found }));
      return;
    }
    posts.push({ key: String(req.headers['idempotency-key']), body: await json(req) });
    if (status === 'delay') waiting.push(res);
    else if (status === 'drop') req.socket.destroy();
    else if (status === 200) respond(res);
    else res.writeHead(status).end();
  });
  receiver.listen(0, '127.0.0.1');
  await once(receiver, 'listening');
  const address = receiver.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/effect`;
  const drivers = new Map(['echo', 'report'].map(id => [id, createHttpDriver({ id, url, queryUrl: url })]));
  const runtime = createRuntime({
    pool: createPool(), workRoot, adaptersDir, drivers, allowDegradedIsolation: true, ...options,
  });
  const reply = () => waiting.splice(0).forEach(respond);
  t.after(async () => {
    reply();
    receiver.closeAllConnections();
    receiver.close();
    await runtime.stop();
    await rm(root, { recursive: true, force: true });
  });
  const postCount = (count: number) => until(async () => posts.length, n => n >= count);
  const submit = async (max_attempts = 3) =>
    (await runtime.store.submit({ adapter: 'echo', payload: { message: 'hello' }, max_attempts })).job.job_id;
  return { runtime, root, workRoot, posts, queries, reply, postCount, submit, url };
}

test('report completes in the sandbox with durable steps, artifact and engine receipt', async t => {
  const { runtime, posts } = await setup(t);
  assert.equal(typeof runtime.effects.perform, 'function');
  assert.equal(typeof runtime.effectStore.getEffect, 'function');
  const items = ['a', 'b'];
  const { job: { job_id } } = await runtime.store.submit({ adapter: 'report', payload: { items } });
  await runtime.start();
  const job = await state(job_id, 'completed');
  assert.equal(job.attempts, 1);
  const steps = await store.listSteps(job_id);
  assert.deepEqual(steps.map(s => [s.ordinal, s.name, s.state]), [
    [0, 'collect', 'completed'], [1, 'notify', 'completed'], [2, 'record', 'completed'],
  ]);
  const key = effectKey(job_id, 1, 'notify');
  assert.deepEqual(posts, [{ key, body: { job_id, summary: { items, count: 2 } } }]);
  const effect = await runtime.effectStore.getEffect(key);
  assert.equal(effect?.state, 'confirmed');
  assert.deepEqual(effect?.receipt, receipt);
  assert.deepEqual(steps[1]?.output, { receipt });
  const artifact = (await db.query('select * from bp_artifacts where job_id=$1', [job_id])).rows[0];
  assert.equal(artifact.step_ordinal, 2);
  assert.deepEqual(job.result, { artifact_id: Number(artifact.artifact_id) });
  const events = await store.listEvents(job_id);
  assert.ok(events.some(e => e.kind === 'log' && (e.detail as { message: string }).message === 'report complete'));
  assert.equal(events.filter(e => e.kind === 'degraded_isolation').length, (await runtime.sandbox.probe()).pid ? 0 : 1);
});

test('a dropped HTTP acknowledgement completes via one receipt query without a second POST', async t => {
  const { runtime, submit, posts, queries } = await setup(t, 'drop');
  const id = await submit();
  await runtime.start();
  const job = await state(id, 'completed');
  const key = effectKey(id, 1, 'echo');
  assert.equal(job.attempts, 1);
  assert.deepEqual(job.result, { receipt });
  assert.deepEqual(posts.map(p => p.key), [key]);
  assert.deepEqual(queries, [key]);
  assert.equal((await runtime.effectStore.getEffect(key))?.state, 'confirmed');
  assert.equal((await store.listEvents(id)).some(e => e.kind === 'held'), false);
});

test('HTTP 503 holds an unknown effect across further claims and sweeps', async t => {
  const { runtime, submit, posts } = await setup(t, 503, { leaseSeconds: 0.6 });
  const id = await submit();
  await runtime.start();
  await state(id, 'held');
  assert.equal((await runtime.effectStore.getEffect(effectKey(id, 1, 'echo')))?.state, 'unknown');
  await delay(1_200);
  assert.equal(await store.claim('watcher', 10), null);
  const job = await store.getJob(id);
  assert.equal(job?.state, 'held');
  assert.equal(job.lease_generation, 1);
  assert.equal(posts.length, 1);
  assert.equal((await store.listEvents(id)).at(-1)?.kind, 'held');
});

test('operator confirmation returns held work to pending and completes without another POST', async t => {
  const { runtime, posts, queries, submit } = await setup(t, 503);
  const id = await submit();
  await db.query("insert into bp_limits (scope, max_running) values ('service:echo', 1)");
  await runtime.start();
  await state(id, 'held');
  const key = effectKey(id, 1, 'echo');
  const resolved = await runtime.effectStore.resolveEffect(key, {
    operator: 'reviewer', reason: 'verified delivery', decision: 'confirm', receipt,
  });
  assert.equal(resolved.job.state, 'pending');
  const job = await state(id, 'completed');
  assert.equal(job.lease_generation, 2);
  assert.deepEqual(job.result, { receipt });
  assert.equal(posts.length, 1);
  assert.deepEqual(queries, [key]);
  assert.equal((await runtime.effectStore.getEffect(key))?.attempts, 1);
});

test('SIGKILL of a worker resumes report at step 1 on a second worker with step 0 intact', async t => {
  const { runtime, workRoot, postCount, posts, queries, url } = await setup(t, 'delay');
  const { job: { job_id } } = await store.submit({ adapter: 'report', payload: { items: [42] } });
  const first = spawn(process.execPath, ['--input-type=module', '-e', `
    import { createRuntime } from '${new URL('../index.js', import.meta.url).href}';
    import { createPool } from '${new URL('../db/pool.js', import.meta.url).href}';
    import { createHttpDriver } from '${new URL('../effects/index.js', import.meta.url).href}';
    const url = ${JSON.stringify(url)};
    const drivers = new Map(['echo', 'report'].map(id => [id, createHttpDriver({ id, url, queryUrl: url })]));
    await createRuntime({
      pool: createPool(), drivers, adaptersDir: ${JSON.stringify(adaptersDir)}, workRoot: ${JSON.stringify(workRoot)},
      leaseSeconds: 0.8, allowDegradedIsolation: true,
    }).start();
  `], { stdio: ['ignore', 'ignore', 'inherit'] });
  t.after(() => { if (first.exitCode === null && first.signalCode === null) first.kill('SIGKILL'); });
  await postCount(1);
  const original = await store.listSteps(job_id);
  assert.equal(original[0]?.state, 'completed');
  assert.equal(original[1]?.state, 'running');
  const died = once(first, 'exit');
  first.kill('SIGKILL');
  assert.deepEqual(await died, [null, 'SIGKILL']);
  await runtime.start();
  const job = await state(job_id, 'completed');
  assert.equal(job.attempts, 2);
  assert.equal(job.lease_generation, 2);
  const steps = await store.listSteps(job_id);
  assert.deepEqual(steps[0], original[0], 'repeating collect would change completed_at');
  assert.deepEqual(steps[1]?.output, { receipt });
  // report hashes the completed output it actually received in invocation.steps.
  const doc = JSON.stringify({ job_id, collected: original[0]!.output, notified: { receipt } });
  const { rows } = await db.query('select digest from bp_artifacts where job_id=$1', [job_id]);
  assert.deepEqual(rows, [{ digest: createHash('sha256').update(doc).digest('hex') }]);
  assert.equal(posts.length, 1);
  assert.deepEqual(queries, [effectKey(job_id, 1, 'notify')]);
  assert.ok((await store.listEvents(job_id)).some(e => e.kind === 'lease_expired'));
});

test('a stale effect reply reaches echo as fenced_out on the wire and stops it without success', async t => {
  const { runtime, submit, workRoot, postCount, reply } = await setup(t, 'delay', { concurrency: 1 });
  const id = await submit();
  await runtime.start();
  await postCount(1);
  const dir = join(workRoot, (await readdir(workRoot))[0]!);
  const socket = join(dir, 'control.sock');
  assert.ok(existsSync(socket));
  await db.query("update bp_jobs set lease_until=now()-interval '1 second' where job_id=$1", [id]);
  const owner = await store.claim('replacement', 30);
  assert.equal(owner?.generation, 2);
  reply();
  await until(async () => existsSync(socket), open => !open);
  assert.match(await readFile(join(dir, 'stderr.log'), 'utf8'), /echo: fenced_out; stopping without success/);
  assert.doesNotMatch(await readFile(join(dir, 'stdout.log'), 'utf8'), /success/);
  assert.deepEqual(await store.getJob(id), owner.job);
  assert.equal((await store.listSteps(id))[1]?.state, 'running');
  assert.equal((await runtime.effectStore.getEffect(effectKey(id, 1, 'echo')))?.state, 'intent');
  assert.equal((await store.listEvents(id)).at(-1)?.kind, 'effect_outcome_fenced_out');
});

test('non-zero echo exits retry up to max_attempts and then fail', async t => {
  const { runtime, submit, posts } = await setup(t, 422);
  const id = await submit(3);
  await runtime.start();
  const job = await state(id, 'failed');
  assert.equal(job.attempts, 3);
  assert.match(job.terminal_reason!, /exit 1$/);
  const failed = (await store.listEvents(id)).filter(e => e.kind === 'failed');
  assert.deepEqual(failed.map(e => (e.detail as { state: string }).state), ['pending', 'pending', 'failed']);
  assert.equal(posts.length, 1);
  assert.equal(await store.claim('another', 30), null);
});

test('tenant admission releases a claim without spending the last attempt', async t => {
  const { runtime, submit, posts } = await setup(t);
  await db.query("insert into bp_limits (scope, max_running) values ('tenant:default', 0)");
  const id = await submit(1);
  await runtime.start();
  await until(() => store.listEvents(id), events => events.at(-1)?.kind === 'released');
  const pending = await state(id, 'pending');
  assert.equal(pending.attempts, 0);
  assert.equal(pending.lease_owner, null);
  const event = (await store.listEvents(id)).find(e => e.kind === 'admission_declined');
  assert.equal((event?.detail as { reason: string }).reason, 'tenant_concurrency');
  assert.equal(posts.length, 0);
  const claim = await store.claim('other', 30);
  assert.equal(claim?.job.job_id, id);
  assert.equal(claim.attempt, 1);
  await db.query('update bp_limits set max_running=1');
  assert.ok((await store.release(claim, 'capacity available')).ok);
  assert.equal((await state(id, 'completed')).attempts, 1);
});

test('missing pid isolation keeps untrusted work pending with bounded exponential backoff', async t => {
  const { runtime, submit, posts, workRoot } = await setup(t, 200, { allowDegradedIsolation: undefined });
  const caps = await runtime.sandbox.probe();
  t.mock.method(runtime.sandbox, 'probe', async () => ({ ...caps, pid: false }));
  const id = await submit(1);
  await runtime.start();
  await until(() => store.listEvents(id), events => events.filter(e => e.kind === 'released').length >= 3);
  await delay(350);
  const job = await store.getJob(id);
  assert.equal(job?.state, 'pending');
  assert.equal(job.attempts, 0);
  assert.equal(job.lease_generation, 3, 'a fourth claim would be too early');
  const declined = (await store.listEvents(id)).filter(e => e.kind === 'admission_declined');
  assert.deepEqual(declined.map(e => (e.detail as { reason: string }).reason), Array(3).fill('isolation_unavailable'));
  const { rows } = await db.query(`
    select extract(epoch from started_at - lag(ended_at) over (order by generation))::float8 as gap
      from bp_attempts where job_id=$1 order by generation`, [id]);
  assert.ok(rows[1].gap >= 0.22 && rows[2].gap >= 0.47, JSON.stringify(rows));
  assert.equal(posts.length, 0);
  assert.deepEqual(await readdir(workRoot), []);
});

async function fixture(t: TestContext, command: string[], overrides: object = {}) {
  const dir = await mkdtemp('/tmp/bp-manifests-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'echo'));
  await writeFile(join(dir, 'echo', 'manifest.json'), JSON.stringify({
    name: 'echo', version: '1', command, trust: 'untrusted', destinations: {}, egress: [],
    resources: { timeout_ms: 15_000 }, stop: { signal: 'SIGTERM', grace_ms: 300 }, ...overrides,
  }));
  return dir;
}

test('startup rejects an unresolved program, an invalid manifest and a missing driver before claiming', async t => {
  const id = (await store.submit({ adapter: 'echo', payload: {} })).job.job_id;
  const invalid = await fixture(t, ['bp-nonexistent-program']);
  const { runtime } = await setup(t, 200, { adaptersDir: invalid });
  await assert.rejects(runtime.start(), /absolute path/);
  const bad = await fixture(t, ['node'], { resources: { timeout_ms: 0 } });
  await assert.rejects((await setup(t, 200, { adaptersDir: bad })).runtime.start(), /timeout_ms/);
  const missing = await setup(t, 200, { drivers: new Map() });
  await assert.rejects(missing.runtime.start(), /unconfigured destination: (echo|report)/);
  assert.equal((await store.getJob(id))?.lease_generation, 0);
});

test('two occupied slots renew their leases while the sweeper fails an expired final attempt', async t => {
  const { runtime, submit, posts, postCount, reply } = await setup(t, 'delay', { concurrency: 2, leaseSeconds: 0.6 });
  const jobs = [await submit(), await submit(), await submit()];
  await runtime.start();
  await postCount(2);
  const abandoned = (await store.submit({ adapter: 'offline', payload: {}, max_attempts: 1 })).job;
  assert.ok(await store.claim('crashed', 0.2, { adapters: ['offline'] }));
  assert.match((await state(abandoned.job_id, 'failed')).terminal_reason!, /lease expired/);
  await delay(650);
  assert.equal(posts.length, 2);
  assert.equal((await store.getJob(jobs[2]!))?.state, 'pending');
  const { rows } = await db.query("select lease_generation, lease_until > now() as live from bp_jobs where state='running'");
  assert.deepEqual(rows, Array(2).fill({ lease_generation: '1', live: true }));
  reply();
  await postCount(3);
  reply();
  for (const id of jobs) assert.equal((await state(id, 'completed')).attempts, 1);
});

test('shutdown signals both adapters, enforces grace, releases the claims and closes the pool', async t => {
  const dir = await fixture(t, ['node', '-e', `
    process.on('SIGTERM', () => console.log('received SIGTERM'));
    console.log('ready');
    setInterval(() => {}, 1000);
  `]);
  const { runtime, workRoot, submit } = await setup(t, 200, { adaptersDir: dir, concurrency: 2 });
  const ids = [await submit(), await submit(), await submit()];
  await Promise.all([runtime.start(), runtime.start()]);
  const dirs = await until(async () => {
    const paths = (await readdir(workRoot)).map(name => join(workRoot, name));
    const output = await Promise.all(paths.map(path => readFile(join(path, 'stdout.log'), 'utf8').catch(() => '')));
    return paths.filter((_, i) => output[i]?.includes('ready'));
  }, paths => paths.length === 2);
  const start = performance.now();
  await Promise.all([runtime.stop(), runtime.stop()]);
  const elapsed = performance.now() - start;
  assert.ok(elapsed >= 275 && elapsed < 5_000, `shutdown took ${elapsed} ms`);
  for (const path of dirs) {
    assert.match(await readFile(join(path, 'stdout.log'), 'utf8'), /received SIGTERM/);
    assert.equal(existsSync(join(path, 'control.sock')), false);
  }
  for (const id of ids) {
    const job = await store.getJob(id);
    assert.equal(job?.state, 'pending');
    assert.equal(job.attempts, 0);
  }
  assert.equal((await store.getJob(ids[2]!))?.lease_generation, 0);
  await assert.rejects(runtime.store.listJobs(), /pool after calling end/i);
});

test('a sandboxed adapter records denied egress, progress and typed control errors', async t => {
  const sdk = new URL('../sdk/index.js', import.meta.url).href;
  const dir = await fixture(t, ['node', '--input-type=module', '-e', `
    import { connect, readInvocation } from '${sdk}';
    const inv = await readInvocation();
    const bp = await connect(inv);
    const codes = [];
    const check = async fn => { try { await fn(); } catch (err) { codes.push(err.code); } };
    await check(() => bp.fetch('http://localhost/denied'));
    await check(() => bp.stepComplete({ ordinal: 0, output: {} }));
    await check(() => bp.effect({ destination: 'report', effect_key: inv.job_id + ':1:notify', request: {} }));
    await bp.progress({ percent: 50, message: 'halfway' });
    await bp.stepStart({ ordinal: 0, name: 'result' });
    await check(() => bp.stepStart({ ordinal: 0, name: 'renamed' }));
    await bp.stepComplete({ ordinal: 0, output: codes });
    await bp.close();
  `, 'adapters/echo/adapter.mjs']); // Include the bundled adapter path so launch also mounts dist/sdk.
  const { runtime, submit, posts } = await setup(t, 200, { adaptersDir: dir });
  const id = await submit(1);
  await runtime.start();
  const job = await state(id, 'completed');
  assert.deepEqual(job.result, ['denied', 'not_found', 'bad_request', 'bad_request']);
  assert.equal(posts.length, 0);
  assert.deepEqual(await runtime.effectStore.listEffects(id), []);
  const events = await store.listEvents(id);
  assert.deepEqual(events.find(e => e.kind === 'progress')?.detail, { message: 'halfway', percent: 50 });
  const egress = events.find(e => e.kind === 'egress')?.detail;
  assert.equal((egress as { outcome: string }).outcome, 'denied');
});

test('a timeout takes precedence over a clean exit from the SIGTERM handler', async t => {
  const dir = await fixture(t, ['node', '-e', `
    process.on('SIGTERM', () => process.exit(0));
    setInterval(() => {}, 1000);
  `], { resources: { timeout_ms: 800 } });
  const { runtime, submit } = await setup(t, 200, { adaptersDir: dir });
  const id = await submit(1);
  await runtime.start();
  assert.match((await state(id, 'failed')).terminal_reason!, /timeout/);
});

test('a lost renewal kills an idle adapter without touching the replacement claim', async t => {
  const dir = await fixture(t, ['node', '-e', "console.log('ready'); setInterval(() => {}, 1000)"]);
  const { runtime, submit, workRoot } = await setup(t, 200, { adaptersDir: dir, concurrency: 1, leaseSeconds: 0.9 });
  const id = await submit();
  await runtime.start();
  const path = await until(async () => {
    const [name] = await readdir(workRoot);
    if (!name) return null;
    const path = join(workRoot, name);
    const output = await readFile(join(path, 'stdout.log'), 'utf8').catch(() => '');
    return output.includes('ready') ? path : null;
  }, path => path !== null);
  const socket = join(path!, 'control.sock');
  assert.ok(existsSync(socket));
  await db.query("update bp_jobs set lease_until=now()-interval '1 second' where job_id=$1", [id]);
  const owner = await store.claim('replacement', 30);
  assert.equal(owner?.generation, 2);
  const start = performance.now();
  await until(async () => existsSync(socket), open => !open);
  assert.ok(performance.now() - start < 2_000);
  assert.deepEqual(await store.getJob(id), owner.job);
  assert.equal((await store.listEvents(id)).at(-1)?.kind, 'claimed');
});

test('the worker distinguishes a signal from a cgroup OOM', async t => {
  for (const [script, expected] of [
    ["process.kill(process.pid, 'SIGKILL')", /signal SIGKILL/],
    ["const a = []; for (;;) a.push(Buffer.alloc(4 << 20, 1))", /oom/],
  ] as const) {
    const dir = await fixture(t, ['node', '-e', script], {
      resources: { timeout_ms: 8_000, memory_bytes: 96 * 1024 * 1024 },
    });
    const { runtime, submit } = await setup(t, 200, { adaptersDir: dir });
    const id = await submit(1);
    await runtime.start();
    assert.match((await state(id, 'failed')).terminal_reason!, expected);
    await runtime.stop();
  }
});

test('an adapter cannot create or claim an effect key in another job namespace', async t => {
  const sdk = new URL('../sdk/index.js', import.meta.url).href;
  const dir = await fixture(t, ['node', '--input-type=module', '-e', `
    import { connect, readInvocation } from '${sdk}';
    const inv = await readInvocation();
    const bp = await connect(inv);
    const refused = [];
    const attempt = async key => {
      try { await bp.effect({ destination: 'echo', effect_key: key, request: {} }); }
      catch (err) { refused.push(err.code + ' ' + err.message); }
    };
    await attempt(String(inv.payload.victim) + ':9:hijack');
    await attempt('some-other-job:9:hijack');
    await bp.effect({ destination: 'echo', effect_key: inv.job_id + ':1:echo', request: {} });
    await bp.stepStart({ ordinal: 0, name: 'result' });
    await bp.stepComplete({ ordinal: 0, output: refused });
    await bp.close();
  `, 'adapters/echo/adapter.mjs'], { destinations: { echo: {} } }); // Include the bundled adapter path so launch also mounts dist/sdk.
  const { runtime, posts } = await setup(t, 200, { adaptersDir: dir });
  const victim = (await runtime.store.submit({ adapter: 'echo', payload: {}, max_attempts: 1 })).job.job_id;
  const attacker = (await runtime.store.submit({ adapter: 'echo', payload: { victim }, max_attempts: 1 })).job.job_id;
  await runtime.start();
  const attackerJob = await state(attacker, 'completed');
  await state(victim, 'completed');
  assert.deepEqual(attackerJob.result, [
    'bad_request effect_key must start with this job id',
    'bad_request effect_key must start with this job id',
  ]);
  // Nothing was written into the victim's key space, and both jobs kept their own effect.
  assert.equal(await runtime.effectStore.getEffect(`${victim}:9:hijack`), null);
  assert.equal((await runtime.effectStore.getEffect(`${victim}:1:echo`))?.state, 'confirmed');
  assert.equal((await runtime.effectStore.getEffect(`${attacker}:1:echo`))?.state, 'confirmed');
  assert.deepEqual(posts.map(post => post.key).sort(), [`${attacker}:1:echo`, `${victim}:1:echo`].sort());
});
