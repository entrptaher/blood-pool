// Compiled with static imports by the worker. Only the bundle runs in the sandbox.
import type { Processor } from 'blood-pool';

const title: Processor<{ url: string }> = async (job, ctx) => {
  if (job.name !== 'title') throw new Error('Expected a title job');
  return ctx.step('read title', async () => {
    const page = await ctx.browser.newPage();
    try {
      await page.goto(job.data.url);
      return { title: await page.title() };
    } finally {
      await page.close();
    }
  });
};
export default title;
