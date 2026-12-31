import type { PlaywrightProcessor } from '../handler.js';

type Snapshot = {
  pid: number;
  runtime: string;
  draft: string;
  open: boolean;
  messages: string[];
};

const follow: PlaywrightProcessor<{ origin: string }, Snapshot> = async (job, ctx) => {
  const page = ctx.browser.contexts()[0]!.pages()[0]!;
  const snapshot = async () => {
    const session = await ctx.browser.newBrowserCDPSession();
    try {
      const { processInfo } = await session.send('SystemInfo.getProcessInfo');
      const pid = processInfo.find(process => process.type === 'browser')?.id;
      if (!pid) throw new Error('Missing Chromium browser PID');
      const tab = await page.evaluate<Omit<Snapshot, 'pid'>>('window.snapshot()');
      return { ...tab, pid };
    } finally {
      await session.detach();
    }
  };

  await ctx.step('signed in', async () => {
    if (job.attempt !== 1) throw new Error('Refusing to recreate the page');
    await page.goto(job.data.origin + '/login');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForFunction('window.snapshot && window.snapshot().messages.length === 1');
    return snapshot();
  });
  if (job.attempt === 1) {
    await page.waitForSelector('#never-created', { timeout: 0 });
    throw new Error('Unexpected selector');
  }
  // Request an unpredictable final challenge on the original WebSocket.
  // A new tab, a new session or a dead stream cannot complete this step.
  if (!await page.evaluate("fetch('/resume', { method: 'POST' }).then(response => response.ok)")) {
    throw new Error('Lost the authenticated session');
  }
  await page.waitForFunction('window.snapshot().messages.length === 4');
  return snapshot();
};

export default follow;
