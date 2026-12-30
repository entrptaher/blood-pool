import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { testCore } from '../../core/__tests__/helpers.js';
import { Queue, Worker, startBrowserHost } from '../index.js';
import { createSessionBroker } from '../sessions.js';

const executablePath = process.env.BP_TEST_CHROMIUM;
const core = executablePath ? await testCore() : undefined;

test('SIGKILL of a browser host restores the saved draft into a new Chromium on the standby', {
  skip: !executablePath, timeout: 90000,
}, async t => {
  const { pool, url, store } = core!;
  const root = await mkdtemp('/tmp/bp-ha-');
  const profileDir = join(root, 'tmp');
  await mkdir(profileDir, { mode: 0o700 });
  const primary = join(root, 'a.sock');
  const secondary = join(root, 'b.sock');
  // Kill only the browser service. PostgreSQL, the worker and standby stay up.
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { createPool, startBrowserHost } from './dist/node/index.js';
    const host = await startBrowserHost({
      pool: createPool(), queue: 'forms', recovery: 'checkpoint',
      socketPath: process.argv[1], executablePath: process.env.BP_TEST_CHROMIUM,
    });
    process.on('message', () => process.send(host.size));
    process.send('ready');
  `, primary], {
    env: { ...process.env, DATABASE_URL: url, TMPDIR: profileDir },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  const closed = once(child, 'close');
  let log = '';
  child.stderr!.on('data', chunk => { log = (log + chunk).slice(-1500); });
  let standby: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
  let worker: Worker | undefined;
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
    await closed;
    await worker?.close({ force: true });
    await standby?.close();
    await rm(root, { recursive: true, force: true });
  });
  const message = () => Promise.race([
    once(child, 'message', { signal: AbortSignal.timeout(15000) }).then(([value]) => value),
    closed.then(() => assert.fail('Primary exited unexpectedly: ' + log)),
  ]);
  assert.equal(await message(), 'ready');
  standby = await startBrowserHost({ pool, queue: 'forms', socketPath: secondary, executablePath, recovery: 'checkpoint' });
  worker = new Worker('forms', async (job, ctx) => {
    if (ctx.browserSession !== (job.attempt === 1 ? 'created' : 'recovered')) throw new Error('bad session state');
    const page = ctx.browser.contexts()[0]!.pages()[0]!;
    if (await page.evaluate('window.runtime !== undefined || !!document.querySelector("#draft")')) {
      throw new Error('Expected an empty page with a new JavaScript runtime');
    }
    await page.setContent('<input id="draft"><script>window.runtime = String(Math.random())</script>');
    const runtime = await page.evaluate<string>('window.runtime');
    const saved = await ctx.step('draft', async () => {
      if (job.attempt !== 1) throw new Error('The saved checkpoint ran twice');
      await page.fill('#draft', 'unsaved-' + runtime);
      return { runtime, draft: await page.inputValue('#draft') };
    });
    if (job.attempt === 1) {
      // This browser call can only finish by losing the primary connection.
      await page.waitForSelector('#never-created', { timeout: 0 });
      throw new Error('Unexpected selector');
    }
    const blank = await page.inputValue('#draft');
    await page.fill('#draft', saved.draft);
    return { runtime, blank, restored: await page.inputValue('#draft') };
  }, {
    pool,
    browser: { mode: 'playwright', trusted: true, allowReplay: true, sessionSockets: [primary, secondary] },
  });
  await worker.ready();
  const queue = new Queue<Record<string, never>, { runtime: string; blank: string; restored: string }>('forms', { pool });
  const job = await queue.add('save', {}, { maxAttempts: 2 });
  const deadline = Date.now() + 30000;
  while ((await store.listSteps(job.id))[0]?.state !== 'completed') {
    if (Date.now() >= deadline) assert.fail('No committed draft: ' + log);
    await delay(100);
  }
  const saved = (await store.listSteps(job.id))[0]!.output as { runtime: string; draft: string };
  assert.equal(saved.draft, 'unsaved-' + saved.runtime);
  const size = message();
  child.send('size');
  assert.equal(await size, 1);
  assert.equal(standby.size, 0);
  child.kill('SIGKILL');
  assert.equal((await closed)[1], 'SIGKILL');

  const result = await job.waitUntilFinished({ timeoutMs: 35000 });
  assert.equal((await job.getRecord()).attempts, 2);
  assert.notEqual(result.runtime, saved.runtime);
  assert.equal(result.blank, '');
  assert.equal(result.restored, saved.draft);
  const bindings = (await store.listEvents(job.id)).filter(row => row.kind === 'live_browser');
  assert.equal(bindings.length, 2);
  assert.equal((bindings[0]!.detail as { replaced: boolean }).replaced, false);
  assert.equal((bindings[1]!.detail as { replaced: boolean }).replaced, true);
});

test('failover requires distinct socket paths and a replay-safe worker', () => {
  const config = { mode: 'playwright', trusted: true, allowReplay: true } as const;
  for (const paths of [[], ['/a'], ['/a','/a'], ['/a','relative']]) {
    assert.throws(() => new Worker('restore', () => 0, {
      browser: { ...config, sessionSockets: paths },
    }), /sessionSockets/);
  }
  assert.throws(() => new Worker('restore', () => 0, {
    browser: { ...config, sessionSocket: '/x', sessionSockets: ['/a', '/b'] },
  }), /sessionSockets/);
  assert.throws(() => new Worker('restore', () => 0, {
    browser: { ...config, sessionSockets: ['/a', '/b'], allowReplay: false },
  }), /allowReplay/);
});

test('competing hosts cannot both bind a generation and the survivor wins even if ordered last', {
  skip: !executablePath, timeout: 60000,
}, async t => {
  const { pool, store } = core!;
  const root = await mkdtemp('/tmp/bp-race-');
  const paths = ['a','b'].map(n => join(root, n + '.sock'));
  const options = { pool, queue: 'race', recovery: 'checkpoint', executablePath } as const;
  const hosts = await Promise.all(paths.map(socketPath => startBrowserHost({ ...options, socketPath })));
  t.after(async () => {
    await Promise.all(hosts.map(h => h.close()));
    await rm(root, { recursive: true, force: true });
  });
  const claim = await core!.start({ adapter: 'race' });
  const clients = await Promise.all(paths.map(async (path, i) => {
    const dir = join(root, String(i));
    await mkdir(dir);
    return createSessionBroker([path], dir, claim);
  }));
  const results = await Promise.allSettled(clients.map(client => client.request({ op: 'connect' })));
  await Promise.all(clients.map(client => client.close()));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const winner = results.findIndex(r => r.status === 'fulfilled');
  assert((await store.release(claim, 'test')).ok);
  const next = await core!.claim('next');
  const broker = createSessionBroker([paths[1 - winner]!, paths[winner]!], root, next);
  try {
    const result = await broker.request({ op: 'connect' });
    assert(typeof result === 'object' && result.state === 'resumed');
    const events = (await store.listEvents(claim.job.job_id)).filter(row => row.kind === 'live_browser');
    assert.equal(events.length, 2);
    assert.equal((events[0]?.detail as { identity: string }).identity, (events[1]?.detail as { identity: string }).identity);
  } finally { await broker.close(); }
});
