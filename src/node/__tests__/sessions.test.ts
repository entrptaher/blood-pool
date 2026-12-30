import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { testCore } from '../../core/__tests__/helpers.js';
import { Queue, Worker, startBrowserHost } from '../index.js';
import { createSessionBroker } from '../sessions.js';

const executablePath = process.env.BP_TEST_CHROMIUM;
const core = await testCore();
async function fixture(t: TestContext, idleTimeoutMs = 30000) {
  const root = await mkdtemp('/tmp/bp-handoff-');
  const socketPath = join(root, 'host.sock');
  const host = await startBrowserHost({ pool: core.pool, queue: 'live', socketPath, executablePath, idleTimeoutMs });
  t.after(async () => {
    await host.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, socketPath, host };
}

async function until(check: () => Promise<boolean>) {
  const deadline = Date.now() + 30000;
  while (!await check()) {
    if (Date.now() > deadline) assert.fail('condition timed out');
    await delay(100);
  }
}

test('live connections require a matching queue, owner, generation and explicit replay policy', async t => {
  const { root, socketPath, host } = await fixture(t);
  const opts = { mode: 'playwright' as const, trusted: true as const, sessionSocket: socketPath };
  assert.throws(() => new Worker('live', () => 1, { browser: opts }), /allowReplay/);
  assert.throws(() => new Worker('live', () => 1, {
    browser: { ...opts, engine: 'firefox', allowReplay: true },
  }), /Chromium/);
  const foreign = await core.start({ adapter: 'other' });
  const claim = await core.start({ adapter: 'live', payload: { name: 'draft', data: {} } });
  for (const ticket of [foreign, { ...claim, worker_id: 'bogus' }, { ...claim, generation: 5 }]) {
    const broker = createSessionBroker(socketPath, root, ticket);
    try { await assert.rejects(broker.request({ op: 'connect' }), /lease rejected/); }
    finally { await broker.close(); }
  }
  assert.equal(host.size, 0);
});

test('live Chromium survives SIGKILL and preserves unsaved DOM, JS heap and the running timer', {
  skip: !executablePath, timeout: 90000,
}, async t => {
  const { root, socketPath, host } = await fixture(t);
  const file = join(root, 'draft.ts');
  await writeFile(file, `
    export default async function draft(job, ctx) {
      const page = ctx.browser.contexts()[0].pages()[0];
      const before = await ctx.step('draft', async () => {
        if (job.attempt !== 1) throw new Error('must not rebuild the page');
        await page.setContent('<input id="draft"><script>window.key=Math.random();window.tick=0;setInterval(()=>window.tick++,50)</script>');
        await page.fill('#draft', 'unsaved-' + job.id);
        return page.evaluate(() => ({ key: window.key, tick: window.tick }));
      });
      if (job.attempt === 1) await new Promise(resolve => setTimeout(resolve, 45000));
      const after = await page.evaluate(() => ({
        key: window.key, tick: window.tick, draft: document.querySelector('#draft').value,
      }));
      return { before, after };
    }
  `);
  const browser = { mode: 'playwright', sessionSocket: socketPath, trusted: true, allowReplay: true } as const;
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { Worker } from './dist/node/index.js';
    const w = new Worker('live', process.argv[1], {
      browser: JSON.parse(process.argv[2]), leaseSeconds: 3,
    });
    await w.ready();
  `, file, JSON.stringify(browser)], { env: { ...process.env, DATABASE_URL: core.url } });
  const closed = once(child, 'close');
  child.stdout.resume();
  child.stderr.resume();
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
    await closed;
  });
  const q = new Queue('live', { pool: core.pool });
  const job = await q.add('draft', {});
  await until(async () => (await core.store.listSteps(job.id))[0]?.state === 'completed');
  child.kill('SIGKILL');
  assert.equal((await closed)[1], 'SIGKILL');
  const replacement = new Worker('live', file, { pool: core.pool, browser });
  try {
    await replacement.ready();
    const { before, after } = await job.waitUntilFinished() as {
      before: { key: number; tick: number }; after: { key: number; tick: number; draft: string };
    };
    assert.equal(after.key, before.key);
    assert(after.tick > before.tick);
    assert.equal(after.draft, 'unsaved-' + job.id);
    assert.equal((await job.getRecord()).attempts, 2);
    await until(async () => host.size === 0);
  } finally { await replacement.close({ force: true }); }
});

test('idle expiry refuses a blank replacement and duplicate controllers are refused', {
  skip: !executablePath, timeout: 30000,
}, async t => {
  const { root, socketPath, host } = await fixture(t, 250);
  const claim = await core.start({ adapter: 'live', payload: { name: 'draft', data: {} } });
  const first = createSessionBroker(socketPath, root, claim);
  try {
    const endpoint = await first.request({ op: 'connect' });
    assert(typeof endpoint === 'string');
    assert.match(endpoint, /^ws\+unix:/);
    const duplicate = createSessionBroker(socketPath, root, claim);
    await assert.rejects(duplicate.request({ op: 'connect' }), /lease rejected/);
    await duplicate.close();
    assert.equal(host.size, 1);
  } finally { await first.close(); }
  await until(async () => host.size === 0);
  assert((await core.store.release(claim, 'test')).ok);
  const next = createSessionBroker(socketPath, root, await core.claim('worker-b'));
  try { await assert.rejects(next.request({ op: 'connect' }), /lease rejected/); }
  finally { await next.close(); }
});

test('a worker without live mode never substitutes a new browser after losing the host', async t => {
  const claim = await core.start({ adapter: 'live', payload: { name: 'draft', data: {} } });
  assert((await core.store.event(claim, claim.job.job_id, 'live_browser', { identity: 'original' })).ok);
  assert((await core.store.release(claim, 'handoff')).ok);
  const worker = new Worker('live', () => 'should never run', { pool: core.pool });
  t.after(() => worker.close({ force: true }));
  await worker.ready();
  const job = await new Queue('live', { pool: core.pool }).getJob(claim.job.job_id);
  assert(job);
  await assert.rejects(job.waitUntilFinished({ timeoutMs: 10000 }), /original live browser host/);
});
