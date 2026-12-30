import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { openLocalQueue } from '../local.js';

test('local queue reopens with no server and refuses to overwrite unrelated files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'bp-local-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'queue');
  const first = await openLocalQueue(dir);
  const req = { adapter: 'example', submission_key: 'a', payload: { value: 1 } };
  try {
    assert.equal((await first.jobs.submit(req)).status, 'created');
  } finally {
    await first.close();
  }
  await assert.rejects(openLocalQueue(root), /empty directory/);
  const next = await openLocalQueue(dir);
  try {
    assert.equal((await next.jobs.submit(req)).status, 'duplicate');
    const claim = await next.jobs.claim('me', 30);
    assert(claim);
    assert((await next.jobs.complete(claim, { done: true })).ok);
  } finally {
    await next.close();
  }
});

test('bp local serves a loopback API and completes a sandboxed size job on disk', {
  skip: process.platform !== 'linux', timeout: 60_000,
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'bp-local-'));
  const dir = join(root, 'queue');
  const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
  const child = spawn(process.execPath, [cli, 'local', '--dir', dir], {
    env: {
      ...process.env, BP_API_PORT: '0', BP_WORK_ROOT: join(root, 'work'),
      BP_OLOSTEP_BIN: undefined, BP_ADAPTERS_DIR: undefined, DATABASE_URL: undefined,
    },
  });
  let log = '';
  const closed = once(child, 'close');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed;
    await rm(root, { recursive: true, force: true });
  });
  child.stdout.on('data', data => { log += data; });
  child.stderr.on('data', data => { log += data; });
  const deadline = Date.now() + 45_000;
  async function wait() {
    if (Date.now() > deadline || child.exitCode !== null || child.signalCode) assert.fail(log);
    await delay(100);
  }
  while (!log.includes('bp local listening')) await wait();
  const url = log.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert(url, log);
  const response = await fetch(url + '/v1/jobs', {
    method: 'POST', body: JSON.stringify({ adapter: 'size', payload: { message: 'hello' } }),
  });
  assert.equal(response.status, 201);
  const { job_id } = await response.json() as { job_id: string };
  for (;;) {
    const job = await (await fetch(url + '/v1/jobs/' + job_id)).json() as {
      state: string; result: unknown;
    };
    if (job.state === 'completed') {
      assert.deepEqual(job.result, { bytes: 20 });
      break;
    }
    assert(['pending', 'running'].includes(job.state), JSON.stringify(job) + log);
    await wait();
  }
  child.kill('SIGTERM');
  assert.equal((await closed)[0], 0, log);
  const db = await openLocalQueue(dir);
  try {
    assert.equal((await db.jobs.getJob(job_id))?.state, 'completed');
  } finally {
    await db.close();
  }
});

test('the last saved step survives a killed PGlite process on Linux', {
  skip: process.platform !== 'linux',
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'bp-kill-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { openLocalQueue } from './dist/local.js';
    const q = await openLocalQueue(process.argv[1]);
    await q.jobs.submit({ adapter: 'recover', payload: {} });
    const claim = await q.jobs.claim('before', 2);
    assert((await q.jobs.stepStart(claim, { ordinal: 0, name: 'saved' })).ok);
    assert((await q.jobs.stepComplete(claim, 0, { saved: true })).ok);
    process.kill(process.pid, 'SIGKILL');
  `, dir], { timeout: 30000 });
  assert.equal(child.signal, 'SIGKILL', child.stderr.toString().slice(-500));
  const queue = await openLocalQueue(dir);
  try {
    const [job] = await queue.jobs.listJobs();
    assert(job && job.state === 'running');
    assert.equal(job.lease_generation, 1);
    assert.deepEqual((await queue.jobs.listSteps(job.job_id))[0]?.output, { saved: true });
    const deadline = Date.now() + 5000;
    let next;
    while (!(next = await queue.jobs.claim('after', 30)) && Date.now() < deadline) await delay(100);
    assert(next && next.generation === 2 && next.resume_step === 1);
    assert((await queue.jobs.complete(next, { ok: true })).ok);
  } finally {
    await queue.close();
  }
});
