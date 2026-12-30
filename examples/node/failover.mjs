// Two local Chromium hosts. The supervisor closes the first after a checkpoint.
// In-memory PGlite survives the demo's host loss. Use independent PostgreSQL in production.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createEmbeddedPool, migrate, Queue, Worker, startBrowserHost } from 'blood-pool';

const pool = await createEmbeddedPool();
const root = await mkdtemp('/tmp/bp-failover-');
const queue = 'drafts';
const sessionSockets = ['primary.sock', 'standby.sock'].map(name => join(root, name));
const hosts = [];
let worker;

try {
  await migrate(pool);
  for (const socketPath of sessionSockets) {
    hosts.push(await startBrowserHost({
      pool, queue, socketPath, recovery: 'checkpoint', executablePath: process.env.CHROMIUM_PATH,
    }));
  }

  worker = new Worker(queue, async (job, ctx) => {
    const page = ctx.browser.contexts()[0].pages()[0];
    const form = '<input id="title"><script>window.runtimeId = Math.random()</script>';
    const saved = await ctx.step('save draft', async () => {
      if (job.attempt !== 1) throw new Error('Missing the first checkpoint');
      await page.setContent(form);
      await page.fill('#title', 'Draft ' + Date.now());
      return { title: await page.inputValue('#title'), runtimeId: await page.evaluate(() => window.runtimeId) };
    });
    if (job.attempt === 1) {
      if (!page.isClosed()) await page.waitForEvent('close', { timeout: 30000 });
      throw new Error('Primary disconnected');
    }

    // The application chooses what to restore. Never repeat an irreversible submit here.
    if (ctx.browserSession !== 'recovered') throw new Error('Expected a replacement browser');
    if (await page.evaluate(() => window.runtimeId !== undefined)) throw new Error('Expected a fresh page');
    await page.setContent(form);
    await page.fill('#title', saved.title);
    return {
      attempt: job.attempt,
      freshRuntime: await page.evaluate(() => window.runtimeId) !== saved.runtimeId,
      restoredTitle: await page.inputValue('#title'),
    };
  }, { pool, browser: { mode: 'playwright', trusted: true, allowReplay: true, sessionSockets } });
  await worker.ready();
  const job = await new Queue(queue, { pool }).add('edit', {}, { maxAttempts: 2 });

  const deadline = Date.now() + 30000;
  let checkpoint;
  while (!checkpoint) {
    const { rows } = await pool.query(
      "select output from bp_steps where job_id=$1 and ordinal=0 and state='completed'", [job.id]);
    checkpoint = rows[0]?.output;
    if (Date.now() > deadline) throw new Error('Timed out waiting for the draft');
    if (!checkpoint) await delay(100);
  }
  assert.equal(hosts[0].size, 1);
  console.log('Saved on primary', checkpoint.title);
  await hosts.shift().close();

  const result = await job.waitUntilFinished();
  assert.deepEqual(result, { attempt: 2, freshRuntime: true, restoredTitle: checkpoint.title });
  console.log('Recovered on standby', result);
} finally {
  await worker?.close({ force: true });
  await Promise.all(hosts.map(host => host.close()));
  await pool.end();
  await rm(root, { recursive: true, force: true });
}
