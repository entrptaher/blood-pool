// Single-host demo with Chromium and temporary PGlite. Requires the Linux sandbox.
import { createEmbeddedPool, migrate, Queue, Worker } from 'blood-pool';

const pool = await createEmbeddedPool();
try {
  await migrate(pool);
  const queue = new Queue('browser', { pool });
  const worker = new Worker('browser', async (job, ctx) => {
    return ctx.step('read title', async () => {
      const page = await ctx.browser.newPage();
      await page.setContent(job.data.html);
      return { title: await page.title() };
    });
  }, { pool, browser: { executablePath: process.env.CHROMIUM_PATH } });
  try {
    await worker.ready();
    const job = await queue.add('title', { html: '<title>Blood Pool</title>' });
    console.log(await job.waitUntilFinished());
  } finally {
    await worker.close();
  }
} finally {
  await pool.end();
}
