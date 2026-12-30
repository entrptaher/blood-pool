// No arguments: a local demo using PGlite. Pass host, worker or submit for
// separate processes using a shared PostgreSQL database. Only use test data.
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createEmbeddedPool, createPool, migrate, Queue, Worker, startBrowserHost } from 'blood-pool';

const role = process.argv[2] ?? 'demo';
if (!['demo', 'host', 'worker', 'submit'].includes(role)) throw new Error('Expected demo, host, worker or submit');
const demo = role === 'demo';
const root = demo ? await mkdtemp('/tmp/bp-handoff-') : undefined;
const socketPath = root ? join(root, 'host.sock') : process.env.BP_SESSION_SOCKET;
if (role !== 'submit' && !socketPath) throw new Error('Set BP_SESSION_SOCKET to a private absolute socket path');
const pool = demo ? await createEmbeddedPool() : createPool();
const queue = 'live-demo';
const jobs = new Queue(queue, { pool });
const stopped = new Promise(resolve => {
  process.once('SIGINT', resolve);
  process.once('SIGTERM', resolve);
});
let host, worker;

try {
  if (demo) await migrate(pool);
  if (demo || role === 'host') {
    host = await startBrowserHost({ pool, queue, socketPath, executablePath: process.env.CHROMIUM_PATH });
    console.log('Browser host ready', socketPath);
  }
  if (demo || role === 'worker') {
    worker = new Worker(queue, async (job, ctx) => {
      // Use the default context's existing tab. newPage() would open another tab.
      const page = ctx.browser.contexts()[0].pages()[0];
      const nonce = await ctx.step('prepare draft', async () => {
        await page.setContent('<input id="draft"><script>window.nonce = Math.random()</script>');
        await page.fill('#draft', job.data.text);
        return page.evaluate(() => window.nonce);
      });
      if (job.attempt === 1) throw new Error('Demo: interrupt the first attempt');
      const value = await page.inputValue('#draft');
      const samePage = await page.evaluate(() => window.nonce) === nonce;
      if (!samePage || value !== job.data.text) throw new Error('Live page state lost');
      return { attempt: job.attempt, samePage, value };
    }, { pool, browser: { mode: 'playwright', trusted: true, allowReplay: true, sessionSocket: socketPath } });
    await worker.ready();
    console.log('Live worker ready');
  }
  if (demo || role === 'submit') {
    const job = await jobs.add('draft', { text: 'Still unsaved' }, { maxAttempts: 2 });
    console.log(await job.waitUntilFinished());
  } else {
    await stopped;
  }
} finally {
  await worker?.close();
  await host?.close();
  await pool.end();
  if (root) await rm(root, { recursive: true, force: true });
}
