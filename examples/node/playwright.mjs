// Real Playwright Browser on an isolated worker. No website or server database required.
import { createEmbeddedPool, migrate, Queue, Worker } from 'blood-pool';

const pool = await createEmbeddedPool();
try {
  await migrate(pool);
  const queue = new Queue('forms', { pool });
  const worker = new Worker('forms', async (job, ctx) => {
    return ctx.step('save draft', async () => {
      const page = await ctx.browser.newPage();
      await page.setContent(`
        <form><label>Title <input name="title"></label><button>Save</button></form>
        <output></output>
        <script>
          document.querySelector('form').onsubmit = event => {
            event.preventDefault();
            document.querySelector('output').value = new FormData(event.target).get('title');
          };
        </script>
      `);
      await page.getByLabel('Title').fill(job.data.title);
      await page.getByRole('button', { name: 'Save' }).click();
      const title = await page.locator('output').innerText();
      const image = await page.screenshot();
      return { title, screenshotBytes: image.length };
    });
  }, {
    pool,
    browser: {
      mode: 'playwright', trusted: true, engine: process.env.BROWSER_ENGINE ?? 'chromium',
      executablePath: process.env.BROWSER_PATH ?? process.env.CHROMIUM_PATH,
    },
  });
  try {
    await worker.ready();
    const job = await queue.add('save', { title: 'Draft 42' });
    console.log(await job.waitUntilFinished());
  } finally {
    await worker.close();
  }
} finally {
  await pool.end();
}
