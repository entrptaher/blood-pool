import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { Worker, Queue, JobStateError } from '../index.js';
import { testCore } from '../../core/__tests__/helpers.js';

test('native Playwright requires an explicit trusted worker and rejects restricted options', () => {
  assert.throws(() => new Worker('forms', () => 0, {
    browser: { mode: 'playwright' } as never,
  }), /trusted/);
  assert.throws(() => new Worker('forms', () => 0, {
    browser: { mode: 'playwright', trusted: true, allowHosts: ['example.org'] } as never,
  }), /Restricted/);
});

const executablePath = process.env.BP_TEST_CHROMIUM;
const enabled = !!executablePath;
const core = enabled ? await testCore() : undefined;

test('native Playwright provides contexts, keyboard, cookies, screenshots and scripts', {
  skip: !enabled, timeout: 60000,
}, async t => {
  const pool = core!.pool;
  const worker = new Worker('forms', async (job, ctx) => {
    const context = await ctx.browser.newContext({ viewport: { width: 600, height: 400 } });
    await context.tracing.start({ screenshots: true });
    const page = await context.newPage();
    await page.setContent('<input placeholder="name"><button onclick="document.title=document.querySelector(\'input\').value">Save</button>');
    await page.getByPlaceholder('name').fill(job.data.name);
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    await page.getByRole('button').click();
    const title = await page.evaluate<string>('document.title');
    await context.addCookies([{ name: 'demo', value: '42', url: 'https://example.org/' }]);
    const state = await context.storageState();
    const png = await page.screenshot();
    await page.setContent('<input type="file"><a href="data:text/plain,saved" download="ready.txt">Export</a>');
    await page.locator('input').setInputFiles({ name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('draft') });
    const upload = await page.locator('input').inputValue();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByText('Export').click()]);
    await download.saveAs('ready.txt');
    await context.tracing.stop({ path: 'trace.zip' });
    const files = await import('node:fs/promises');
    const exported = await files.readFile('ready.txt', 'utf8');
    const trace = (await files.stat('trace.zip')).size > 0;
    await context.close();
    return { upload: upload.endsWith('draft.txt'), exported, trace, title, cookie: state.cookies[0]?.value, png: png.subarray(1, 4).toString() };
  }, { pool, browser: { mode: 'playwright', trusted: true, executablePath } });
  t.after(() => worker.close({ force: true }));
  await worker.ready();
  const job = await new Queue('forms', { pool }).add('save', { name: 'test' });
  assert.deepEqual(await job.waitUntilFinished(), {
    title: 'test!', cookie: '42', png: 'PNG', upload: true, exported: 'saved', trace: true,
  });
});

test('SIGKILL after an accepted form POST does not grant a second write on takeover', {
  skip: !enabled, timeout: 60000,
}, async t => {
  const pool = core!.pool;
  const bodies: string[] = [];
  let posted!: () => void;
  const accepted = new Promise<void>(resolve => { posted = resolve; });
  const server = createServer(async (req, res) => {
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      bodies.push(body);
      posted();
      res.end('saved');
    } else {
      res.setHeader('content-type', 'text/html');
      res.end('<form method="post"><input name="value" value="ok"><button>Save</button></form>');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { Worker } from './dist/node/index.js';
    const w = new Worker('writes', async (job, ctx) => {
      const page = await ctx.browser.newPage();
      await page.goto(job.data.url);
      await page.getByRole('button').click();
      await new Promise(resolve => setTimeout(resolve, 45000));
    }, { browser: { mode: 'playwright', trusted: true, executablePath: process.env.BP_TEST_CHROMIUM }, leaseSeconds: 3 });
    await w.ready();
  `], { env: { ...process.env, DATABASE_URL: core!.url } });
  const closed = once(child, 'close');
  child.stdout.resume();
  child.stderr.resume();
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
    await closed;
    server.closeAllConnections();
    server.close();
  });
  const q = new Queue('writes', { pool });
  const job = await q.add('save', { url: 'http://127.0.0.1:' + address.port }, { maxAttempts: 4 });
  await Promise.race([accepted, closed.then(() => { throw new Error('worker exited before POST'); })]);
  child.kill('SIGKILL');
  assert.equal((await closed)[1], 'SIGKILL');
  const second = new Worker('writes', async (job, ctx) => {
    const page = await ctx.browser.newPage();
    await page.goto(job.data.url);
    await page.getByRole('button').click();
  }, { pool, browser: { mode: 'playwright', trusted: true, executablePath } });
  try {
    await second.ready();
    await assert.rejects(job.waitUntilFinished({ timeoutMs: 20000 }), (e: unknown) =>
      e instanceof JobStateError && e.state === 'failed' && !!e.reason?.includes('Check external actions'));
    assert.deepEqual(bodies, ['value=ok']);
  } finally {
    await second.close({ force: true });
  }
});

test('allowReplay resumes completed steps in a new browser on retry', {
  skip: !enabled, timeout: 60000,
}, async t => {
  const pool = core!.pool;
  const worker = new Worker('replay', async (job, ctx) => {
    const first = await ctx.step('first', async () => {
      const page = await ctx.browser.newPage();
      await page.setContent('<title>attempt ' + job.attempt + '</title>');
      return page.title();
    });
    if (job.attempt === 1) throw new Error('safe to repeat');
    return [first, job.attempt, ctx.browser.contexts().length];
  }, { pool, browser: { mode: 'playwright', trusted: true, allowReplay: true, executablePath } });
  t.after(() => worker.close({ force: true }));
  await worker.ready();
  const job = await new Queue('replay', { pool }).add('read', {}, { maxAttempts: 2 });
  assert.deepEqual(await job.waitUntilFinished({ timeoutMs: 30000 }), ['attempt 1', 2, 0]);
});
