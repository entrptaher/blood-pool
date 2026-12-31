import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { testCore } from '../../core/__tests__/helpers.js';
import { JobStateError, Queue, Worker, startBrowserHost } from '../index.js';

const executablePath = process.env.BP_TEST_CHROMIUM;
const core = executablePath ? await testCore() : undefined;

// The destination and database survive the browser service. A real HTTP form
// commits to an independent ledger before the browser sees any response bytes.
for (const mode of ['receipt', 'dedupe', 'manual'] as const) {
  test('online checkout loses the primary after commit, before the response · ' + mode, {
    skip: !executablePath, timeout: 90000,
  }, async t => {
    const { pool, store, url, sql } = core!;
    await sql(`create table if not exists test_orders (
      id serial primary key, reference text not null, dedupe_key text unique
    )`);
    const orders = (key: string) => sql<{ id: number }>('select id from test_orders where reference=$1', [key]);
    const posts: string[] = [], queries: string[] = [], errors: unknown[] = [];
    // This first-party fixture keeps a cart on the server. Each browser must
    // reauthenticate independently. Never put real credentials in a job.
    const cart = randomUUID();
    const sessions = new Map<string, string>();
    const seen = new Set<string>();
    let committed!: () => void;
    const firstWrite = new Promise<void>(resolve => { committed = resolve; });
    async function site(req: IncomingMessage, res: ServerResponse) {
      const href = new URL(req.url!, 'http://localhost');
      res.setHeader('cache-control', 'no-store');
      res.setHeader('content-type', 'text/html');
      if (req.method === 'GET' && href.pathname === '/login') {
        res.end('<form action="/login" method="post"><input name="user"><button>Sign in</button></form>');
        return;
      }
      if (req.method === 'POST' && href.pathname === '/login') {
        let body = '';
        for await (const chunk of req) body += chunk;
        if (new URLSearchParams(body).get('user') !== 'fixture') {
          res.writeHead(403).end();
          return;
        }
        const cookie = 'account=' + randomUUID();
        sessions.set(cookie, cart);
        res.setHeader('set-cookie', cookie + '; HttpOnly; SameSite=Strict; Path=/');
        res.end('<output>' + cart + '</output>');
        return;
      }
      const cookie = req.headers.cookie ?? '';
      if (sessions.get(cookie) !== cart) {
        res.writeHead(401).end();
        return;
      }
      seen.add(cookie);
      if (req.method === 'GET' && href.pathname === '/checkout') {
        res.end('<form action="/orders" method="post"><input name="reference"><button>Place order</button></form>');
        return;
      }
      let key: string;
      if (req.method === 'POST' && href.pathname === '/orders') {
        let body = '';
        for await (const chunk of req) body += chunk;
        key = new URLSearchParams(body).get('reference')!;
        const first = posts.push(key) === 1;
        // In receipt and manual modes even an identical second POST would create another order.
        await sql('insert into test_orders(reference,dedupe_key) values ($1,$2) on conflict (dedupe_key) do nothing',
          [key, mode === 'dedupe' ? key : null]);
        if (first) {
          committed();
          return; // Deliberately leave the HTTP response pending through the crash.
        }
      } else if (req.method === 'GET' && href.pathname === '/receipt') {
        key = href.searchParams.get('reference')!;
        queries.push(key);
        if (mode !== 'receipt') {
          res.writeHead(404).end('<p>Receipt unavailable</p>');
          return;
        }
      } else {
        res.writeHead(404).end();
        return;
      }
      const [order] = await orders(key);
      res.end('<output>' + order!.id + '</output>');
    }

    const root = await mkdtemp('/tmp/bp-web-');
    const profileDir = join(root, 'tmp');
    const primary = join(root, 'a.sock'), secondary = join(root, 'b.sock');
    const server = createServer((req, res) => {
      site(req, res).catch(error => { errors.push(error); res.destroy(); });
    });
    let standby: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
    let worker: Worker | undefined;
    let stopPrimary = async () => {};
    t.after(async () => {
      server.close();
      server.closeAllConnections();
      await stopPrimary();
      await worker?.close({ force: true });
      await standby?.close();
      await rm(root, { recursive: true, force: true });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address === 'object');
    await mkdir(profileDir, { mode: 0o700 });
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      import { createPool, startBrowserHost } from './dist/node/index.js';
      await startBrowserHost({
        pool: createPool(), queue: 'checkout', recovery: 'checkpoint',
        socketPath: process.argv[1], executablePath: process.env.BP_TEST_CHROMIUM,
      });
      process.send('ready');
    `, primary], {
      env: { ...process.env, DATABASE_URL: url, TMPDIR: profileDir },
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    const closed = once(child, 'close');
    stopPrimary = async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await closed;
    };
    await Promise.race([
      once(child, 'message', { signal: AbortSignal.timeout(15000) }),
      closed.then(() => assert.fail('Primary exited during startup')),
    ]);
    standby = await startBrowserHost({ pool, queue: 'checkout', socketPath: secondary, executablePath, recovery: 'checkpoint' });
    worker = new Worker('checkout', async (job, ctx) => {
      const page = ctx.browser.contexts()[0]!.pages()[0]!;
      // Reestablish identity on the fresh page before consulting receipts.
      await page.goto(job.data.origin + '/login');
      await page.fill('input', 'fixture');
      await page.getByRole('button').click();
      const cartId = await page.locator('output').innerText();
      const expected = await ctx.step('cart', () => cartId);
      if (expected !== cartId) throw new Error('The original cart is unavailable');
      return ctx.browserWrite('order', {
        destinationDeduplicates: job.data.supportsDedupe,
        async lookup(reference) {
          if (ctx.browserSession !== 'recovered') throw new Error('Expected a new browser');
          const reply = await page.goto(job.data.origin + '/receipt?reference=' + encodeURIComponent(reference));
          if (reply?.status() === 404) return null;
          if (!reply?.ok()) throw new Error('Receipt lookup failed');
          return page.locator('output').innerText();
        },
        async submit(reference) {
          await page.goto(job.data.origin + '/checkout');
          await page.fill('input', reference);
          await page.getByRole('button').click();
          return page.locator('output').innerText();
        },
      });
    }, {
      pool,
      browser: { mode: 'playwright', trusted: true, allowReplay: true, sessionSockets: [primary, secondary] },
    });
    await worker.ready();
    const job = await new Queue('checkout', { pool }).add('place', {
      origin: 'http://127.0.0.1:' + address.port, supportsDedupe: mode === 'dedupe',
    }, { maxAttempts: 2 });

    const controller = new AbortController();
    const premature = job.waitUntilFinished({ timeoutMs: 35000, signal: controller.signal })
      .then(() => assert.fail('Missing crash'));
    await Promise.race([firstWrite, premature]).finally(() => controller.abort());
    const reference = job.id + ':1:order';
    const steps = await store.listSteps(job.id);
    assert.deepEqual(steps.map(s => s.state), ['completed', 'completed', 'running']);
    assert.equal(steps[0]?.output, cart);
    assert.equal(steps[1]?.output, reference);
    const initial = await orders(reference);
    assert.equal(initial.length, 1);
    assert.equal(standby.size, 0);
    assert(child.kill('SIGKILL'));
    assert.equal((await closed)[1], 'SIGKILL');

    if (mode === 'manual') {
      await assert.rejects(job.waitUntilFinished({ timeoutMs: 35000 }),
        (err: unknown) => err instanceof JobStateError && err.state === 'failed');
      assert.notEqual((await store.listSteps(job.id))[2]?.state, 'completed');
    } else {
      assert.deepEqual(await job.waitUntilFinished({ timeoutMs: 35000 }), {
        via: mode === 'receipt' ? 'lookup' : 'post', receipt: String(initial[0]!.id),
      });
    }
    assert.equal((await job.getRecord()).attempts, 2);
    const bindings = (await store.listEvents(job.id)).filter(e => e.kind === 'live_browser');
    assert.deepEqual(bindings.map(e => (e.detail as { replaced: boolean }).replaced), [false, true]);
    assert.deepEqual(errors, []);
    assert.equal(seen.size, 2, 'a fresh login was required on the standby');
    const saved = JSON.stringify(await store.listSteps(job.id));
    for (const cookie of seen) assert(!saved.includes(cookie.slice('account='.length)));
    assert.deepEqual(queries, [reference]);
    assert.deepEqual(posts, mode === 'dedupe' ? [reference, reference] : [reference]);
    assert.deepEqual(await orders(reference), initial);
    t.diagnostic(JSON.stringify({ mode, sessions: seen.size, posts: posts.length, lookups: queries.length, orders: initial.length,
      state: await job.getState() }));
  });
}
