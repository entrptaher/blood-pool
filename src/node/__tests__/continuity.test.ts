import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { testCore } from '../../core/__tests__/helpers.js';
import { Queue, Worker, startBrowserHost } from '../index.js';
import type follow from './continuity-job.js';

const executablePath = process.env.BP_TEST_CHROMIUM;
const core = executablePath ? await testCore() : undefined;
type Snapshot = Awaited<ReturnType<typeof follow>>;

async function until(check: () => boolean | Promise<boolean>, message: string) {
  const end = performance.now() + 30000;
  while (!await check()) {
    if (performance.now() > end) assert.fail(message);
    await delay(50);
  }
}

// A controlled origin independently counts logins, page loads and upgrades.
// Only the site knows the cookie. No worker gets it as job data or a checkpoint.
function fixture() {
  const ticket = randomUUID();
  const cookie = 'session=' + randomUUID();
  const sent: string[] = [], received: string[] = [];
  let logins = 0, loads = 0, upgrades = 0, resumes = 0;
  let stream: Duplex | undefined;
  let origin = '';
  function challenge() {
    assert(stream && !stream.destroyed, 'Original socket lost');
    const value = randomUUID();
    sent.push(value);
    // The fixture only pushes short, unfragmented text frames. The browser
    // proves receipt separately via an authenticated, same-origin HTTP POST.
    stream.write(Buffer.concat([Buffer.from([0x81, value.length]), Buffer.from(value)]));
  }
  const server = createServer((req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('content-type', 'text/html');
    if (req.method === 'GET' && req.url === '/login') {
      res.end('<form method="post" action="/signin/' + ticket + '"><button>Sign in</button></form>');
      return;
    }
    if (req.method === 'POST' && req.url === '/signin/' + ticket && ++logins === 1) {
      res.writeHead(303, { location: '/room', 'set-cookie': cookie + '; HttpOnly; SameSite=Strict; Path=/' }).end();
      return;
    }
    if (req.headers.cookie !== cookie) {
      res.writeHead(401).end();
      return;
    }
    if (req.method === 'GET' && req.url === '/room') {
      loads++;
      res.end(`<!doctype html><input id="draft"><script>
        const runtime = crypto.randomUUID();
        const input = document.querySelector('#draft');
        input.value = crypto.randomUUID();
        const messages = [];
        const ws = new WebSocket('ws://' + location.host + '/live');
        ws.onmessage = async ({ data }) => {
          const reply = await fetch('/seen/' + data, { method: 'POST' });
          if (reply.ok) messages.push(data);
        };
        window.snapshot = () => ({
          runtime, draft: input.value, open: ws.readyState === WebSocket.OPEN, messages
        });
      </script>`);
      return;
    }
    if (req.method === 'POST' && req.url?.startsWith('/seen/')) {
      received.push(req.url.slice('/seen/'.length));
      res.writeHead(204).end();
      return;
    }
    if (req.method === 'POST' && req.url === '/resume' && stream && !stream.destroyed) {
      resumes++;
      challenge();
      res.writeHead(204).end();
      return;
    }
    res.writeHead(404).end();
  });
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (++upgrades !== 1 || !key || req.url !== '/live' || req.headers.origin !== origin ||
        req.headers.cookie !== cookie || req.headers.upgrade !== 'websocket') {
      socket.destroy();
      return;
    }
    // RFC 6455 opening handshake. No reconnect support in the server or page.
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    stream = socket;
    socket.on('error', () => socket.destroy());
    socket.on('data', () => socket.destroy()); // A browser-initiated close ends the trial.
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    challenge();
  });
  return {
    async start() {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      assert(address && typeof address === 'object');
      origin = 'http://127.0.0.1:' + address.port;
      return origin;
    },
    challenge, sent, received,
    counts: () => ({ logins, loads, upgrades, resumes }),
    close() {
      stream?.destroy();
      server.close();
      server.closeAllConnections();
    },
  };
}

test('worker SIGKILL preserves one authenticated tab and its original WebSocket across takeover', {
  skip: !executablePath, timeout: 90000,
}, async t => {
  const { pool, store, url } = core!;
  const site = fixture();
  t.after(() => site.close());
  const origin = await site.start();
  const root = await mkdtemp('/tmp/bp-ws-');
  const socketPath = join(root, 'host.sock');
  const queue = 'continuity';
  const host = await startBrowserHost({ pool, queue, socketPath, executablePath });
  const browser = { mode: 'playwright', trusted: true, allowReplay: true, sessionSocket: socketPath } as const;
  const file = fileURLToPath(new URL('./continuity-job.js', import.meta.url));
  const worker = spawn(process.execPath, ['--input-type=module', '-e', `
    import { Worker } from './dist/node/index.js';
    const w = new Worker(process.argv[1], process.argv[2], {
      browser: JSON.parse(process.argv[3]), leaseSeconds: 4,
    });
    await w.ready();
  `, queue, file, JSON.stringify(browser)], {
    env: { ...process.env, DATABASE_URL: url }, stdio: ['ignore', 'ignore', 'inherit'],
  });
  const closed = once(worker, 'close');
  let next: Worker | undefined;
  t.after(async () => {
    if (worker.exitCode === null && !worker.signalCode) worker.kill('SIGKILL');
    await closed;
    await next?.close({ force: true });
    await host.close();
    await rm(root, { recursive: true, force: true });
  });
  const job = await new Queue<{ origin: string }, Snapshot>(queue, { pool }).add('follow', { origin }, { maxAttempts: 2 });
  await until(async () => {
    assert.equal(worker.exitCode, null, 'First worker exited early');
    const record = await job.getRecord();
    assert(record.attempts <= 1 && record.state !== 'failed', 'First attempt failed before SIGKILL');
    return (await store.listSteps(job.id))[0]?.state === 'completed';
  }, 'First worker did not finish the login');
  const before = (await store.listSteps(job.id))[0]!.output as Snapshot;
  assert(before.open && before.draft && before.runtime && before.pid > 1);
  assert.deepEqual(before.messages, site.sent);
  assert.equal(site.sent.length, 1);
  assert(worker.kill('SIGKILL'));
  assert.equal((await closed)[1], 'SIGKILL');

  // The first process is dead. The second has not started. These challenges
  // cannot be in the database or replayed from the first worker's checkpoint.
  for (const count of [2, 3]) {
    site.challenge();
    await until(() => site.received.length === count, 'Socket went silent without a worker');
    assert.deepEqual(site.received, site.sent);
  }
  next = new Worker(queue, file, { pool, browser });
  await next.ready();
  const after = await job.waitUntilFinished({ timeoutMs: 35000 });
  assert.deepEqual(site.counts(), { logins: 1, loads: 1, upgrades: 1, resumes: 1 });
  assert.equal(new Set(site.sent).size, 4);
  assert.deepEqual(site.received, site.sent);
  assert.deepEqual(after, { ...before, messages: site.sent });
  assert.equal((await job.getRecord()).attempts, 2);
  assert.equal((await store.listEvents(job.id)).filter(e => e.kind === 'live_browser').length, 1);
  t.diagnostic(JSON.stringify({ ...site.counts(), challenges: site.sent.length, duringWorkerGap: 2,
    sameBrowserPid: true, sameRuntime: true, sameDraft: true }));
});
