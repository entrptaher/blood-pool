import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { testCore } from '../../core/__tests__/helpers.js';
import { Queue, Worker } from '../index.js';

const core = await testCore();

async function until(fn: () => Promise<boolean>) {
  const end = Date.now() + 30_000;
  while (!await fn()) {
    if (Date.now() > end) assert.fail('condition timed out');
    await sleep(75);
  }
}

test('sandboxed SDK attempts checkpoint, retry, drain and leave caller-owned pool open', async t => {
  const queue = new Queue('tasks', { pool: core.pool });
  const worker = new Worker('tasks', async (job, ctx) => {
    const first = await ctx.step('read', () => {
      if (job.attempt > 1 || process.env.DATABASE_URL) throw new Error('repeat or environment leak');
      return job.data.text.toUpperCase();
    });
    if (job.attempt === 1) throw new Error('retry this job');
    await new Promise(resolve => setTimeout(resolve, 650));
    return [first, job.attempt];
  }, { pool: core.pool, concurrency: 1, memory: '128MB', durable: true, sandbox: true });
  t.after(() => worker.close({ force: true }));
  await worker.ready();
  const job = await queue.add('upper', { text: 'abc' });
  await until(async () => (await job.getRecord()).attempts === 2);
  const drained = worker.close();
  await until(async () => (await queue.workers()).some(w => w.draining && w.active === 1));
  const queued = await queue.add('later', {});
  await drained;
  assert.deepEqual(await job.waitUntilFinished(), ['ABC', 2]);
  assert.equal(await queued.getState(), 'pending');
  assert.deepEqual(await queue.workers(), []);
});

test('two workers hand off a Chromium checkpoint after SIGKILL without reading the first page twice', {
  skip: !process.env.BP_TEST_CHROMIUM, timeout: 90000,
}, async t => {
  const root = await mkdtemp('/tmp/bp-browser-handoff-');
  const processor = join(root, 'browser.ts');
  await writeFile(processor, `
    export default async function run(job, ctx) {
      const saved = await ctx.step('render', async () => {
        if (job.attempt !== 1) throw new Error('the browser step was repeated');
        const page = await ctx.browser.newPage();
        await page.setContent('<title>Saved</title>');
        return await page.title();
      });
      if (job.attempt === 1) await new Promise(resolve => setTimeout(resolve, 60000));
      const fresh = await ctx.browser.newPage();
      await fresh.setContent('<h1>Recovered</h1>');
      return [saved, await fresh.textContent('h1'), job.attempt];
    }
  `);
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { Worker } from './dist/node/index.js';
    const w = new Worker('browser', process.argv[1], {
      browser: { executablePath: process.env.BP_TEST_CHROMIUM }, leaseSeconds: 3,
    });
    await w.ready();
  `, processor], { env: { ...process.env, DATABASE_URL: core.url } });
  const closed = once(child, 'close');
  let log = '';
  child.stdout.on('data', data => { log += data; });
  child.stderr.on('data', data => { log += data; });
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
    await closed;
    await rm(root, { recursive: true, force: true });
  });
  const q = new Queue('browser', { pool: core.pool });
  const job = await q.add('title', {});
  await until(async () => {
    assert.equal(child.exitCode, null, log);
    return (await core.store.listSteps(job.id))[0]?.state === 'completed';
  });
  child.kill('SIGKILL');
  assert.equal((await closed)[1], 'SIGKILL');
  const replacement = new Worker('browser', processor, {
    pool: core.pool, browser: { executablePath: process.env.BP_TEST_CHROMIUM },
  });
  try {
    await replacement.ready();
    assert.deepEqual(await job.waitUntilFinished(), ['Saved', 'Recovered', 2]);
    const rows = await core.sql('select distinct worker_id from bp_attempts where job_id=$1',[job.id]);
    assert.equal(rows.length, 2);
  } finally {
    await replacement.close({ force: true });
  }
});

test('a confirmed delivery survives a sandbox retry and browsers require opt-in', async t => {
  const queue = new Queue('invoices', { pool: core.pool });
  const calls: string[] = [];
  const worker = new Worker('invoices', async (job, ctx) => {
    try {
      await ctx.browser.newPage();
      throw new Error('Unexpected browser access');
    } catch (error) {
      if (!(error instanceof Error && error.message === 'browser access disabled')) throw error;
    }
    const receipt = await ctx.effect('mail', job.data);
    if (job.attempt === 1) throw new Error('lost final result');
    return receipt;
  }, {
    pool: core.pool,
    drivers: new Map([['mail', {
      id: 'mail', capabilities: { query: true, dedupe: false },
      async send(key) { calls.push('send ' + key); return { outcome: 'unknown', reason: 'lost reply' }; },
      async query(key) { calls.push('query ' + key); return { found: true, receipt: { sent: true } }; },
    }]]),
  });
  t.after(() => worker.close({ force: true }));
  await worker.ready();
  const job = await queue.add('send', { invoice: '15' }, { maxAttempts: 2 });
  assert.deepEqual(await job.waitUntilFinished(), { sent: true });
  assert.deepEqual(calls, [`send ${job.id}:0:mail`, `query ${job.id}:0:mail`]);
  assert.equal((await job.getRecord()).attempts, 2);
});

test('workers reject unsafe settings and a missing processor before claiming', async () => {
  assert.throws(() => new Worker('x', () => 1, { sandbox: false as never }), /sandboxed/);
  assert.throws(() => new Worker('../x', () => 1), /Queue name/);
  const w = new Worker('absent', './absent-processor.ts', { pool: core.pool });
  await assert.rejects(w.ready(), /resolve|not found/);
  await w.close();
  assert.deepEqual(await core.store.listWorkers('absent'), []);
});
