import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect, createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Claim } from '../../contract.js';
import { createJobStore } from '../../core/store.js';
import { createEmbeddedPool } from '../../db/embedded.js';
import { migrate } from '../../db/migrate.js';
import { validatePlaywright } from '../playwright.js';
import { createSessionBroker, startBrowserHost } from '../sessions.js';

const ticket = { job: { job_id: 'job' }, worker_id: 'A', generation: 2 } as Claim;
const endpoint = '/devtools/browser/abcdef';

async function fixture(t: TestContext) {
  const dir = await mkdtemp('/tmp/bp-wire-');
  const cleanup: (() => Promise<void>)[] = [];
  t.after(async () => {
    for (const fn of cleanup.reverse()) await fn();
    await rm(dir, { recursive: true, force: true });
  });
  async function serve(fn: (socket: Socket, action: string | undefined) => void) {
    const path = join(dir, String(cleanup.length) + '.sock');
    const sockets = new Set<Socket>();
    const server = createServer(socket => {
      sockets.add(socket);
      socket.on('error', () => socket.destroy());
      socket.once('close', () => sockets.delete(socket));
      socket.once('data', chunk => fn(socket, JSON.parse(chunk.toString()).action));
    });
    server.listen(path);
    await once(server, 'listening');
    cleanup.push(async () => {
      for (const s of sockets) s.destroy();
      const done = once(server, 'close');
      server.close();
      await done;
    });
    return path;
  }
  return { dir, serve };
}

test('a silent preferred host costs one bounded probe, not one timeout per pass', { timeout: 5000 }, async t => {
  const { dir, serve } = await fixture(t);
  const calls: string[] = [];
  const slow = await serve((s, action) => {
    calls.push('silent-' + action);
    // Sending occasional partial bytes cannot extend the deadline.
    const timer = setInterval(() => s.write('x'), 15);
    s.on('close', () => clearInterval(timer));
  });
  const standby = await serve((s, action) => {
    calls.push('standby-' + action);
    if (action === 'resume') s.end('missing\n');
    else {
      s.write('starting\n');
      setTimeout(() => s.write(endpoint + ' recovered\n'), 180);
    }
  });
  const broker = createSessionBroker([slow, standby], dir, ticket, {
    sessionProbeTimeoutMs: 100, sessionTimeoutMs: 2500,
  });
  try {
    const start = performance.now();
    const result = await broker.request({ op: 'connect' });
    const elapsed = performance.now() - start;
    assert(typeof result === 'object' && result.state === 'recovered');
    assert.deepEqual(calls, ['silent-resume', 'standby-resume', 'standby-recover']);
    assert(elapsed < 2000, String(elapsed));
    t.diagnostic(`silent peer plus delayed cold start: ${Math.round(elapsed)} ms`);
  } finally { await broker.close(); }
});

test('wedged launches share one absolute deadline across hosts', { timeout: 4000 }, async t => {
  const { dir, serve } = await fixture(t);
  const paths = [];
  for (let i = 0; i < 4; i++) {
    paths.push(await serve(socket => { socket.write('starting\n'); }));
  }
  const broker = createSessionBroker(paths, dir, { ...ticket, generation: 1 }, {
    sessionTimeoutMs: 500, sessionProbeTimeoutMs: 500,
  });
  try {
    const start = performance.now();
    await assert.rejects(broker.request({ op: 'connect' }), /unavailable|deadline/);
    const elapsed = performance.now() - start;
    assert(elapsed < 1500, String(elapsed));
    t.diagnostic(`four wedged launchers: ${Math.round(elapsed)} ms`);
  } finally { await broker.close(); }
});

test('explicit lease denial and malformed replies stop recovery before the next host', async t => {
  const { dir, serve } = await fixture(t);
  let contacted = false;
  const next = await serve(s => { contacted = true; s.end('missing\n'); });
  for (const reply of ['rejected', 'starting', endpoint + ' created', endpoint + ' resumed more', 'junk', 'x'.repeat(2049)]) {
    const first = await serve(s => s.end(reply + '\n'));
    const broker = createSessionBroker([first, next], dir, ticket);
    try { await assert.rejects(broker.request({ op: 'connect' }), /rejected|Invalid/); }
    finally { await broker.close(); }
  }
  assert.equal(contacted, false);
});

test('capacity fallback accepts a coalesced startup message and endpoint', async t => {
  const { dir, serve } = await fixture(t);
  const full = await serve(s => s.end('unavailable\n'));
  const ready = await serve(s => s.write('starting\n' + endpoint + ' created\n'));
  const broker = createSessionBroker([full, ready], dir, { ...ticket, generation: 1 });
  try {
    const result = await broker.request({ op: 'connect' });
    assert(typeof result === 'object' && result.state === 'created');
  } finally { await broker.close(); }
});

test('a replaced lease is rejected during discovery, before the browser launches', async t => {
  const { dir, serve } = await fixture(t);
  const pool = await createEmbeddedPool();
  await migrate(pool);
  const jobs = createJobStore(pool);
  const path = join(dir, 'host.sock');
  const host = await startBrowserHost({ queue: 'live', pool, socketPath: path, recovery: 'checkpoint' });
  try {
    await jobs.submit({ adapter: 'live', payload: {} });
    const first = await jobs.claim('A', 30);
    assert(first && (await jobs.release(first, 'handoff')).ok);
    const old = await jobs.claim('B', 30);
    assert(old && old.generation > 1 && (await jobs.release(old, 'handoff')).ok);
    const current = await jobs.claim('B', 30);
    assert(current && current.generation > old.generation);
    const next = await serve(() => assert.fail('stale grant reached standby'));
    const stale = createSessionBroker([path, next], dir, old);
    try { await assert.rejects(stale.request({ op: 'connect' }), /lease rejected/); }
    finally { await stale.close(); }
    assert.equal(host.size, 0);
  } finally {
    await host.close();
    await pool.end();
  }
});

test('strict single-host protocol and asymmetric disconnection in both directions', { timeout: 5000 }, async t => {
  const { dir, serve } = await fixture(t);
  for (const side of ['worker', 'host']) {
    let host!: Socket;
    const path = await serve((socket, action) => {
      assert.equal(action, undefined);
      host = socket;
      socket.write(endpoint + '\n');
    });
    const broker = createSessionBroker(path, dir, ticket);
    try {
      assert.equal(await broker.request({ op: 'connect' }), 'ws+unix:///work/live.sock:' + endpoint);
      const worker = connect(join(dir, 'live.sock'));
      const other = side === 'worker' ? host : worker;
      other.resume();
      const closed = once(other, 'close');
      const data = once(host, 'data');
      worker.write('ping');
      assert.equal((await data)[0].toString(), 'ping');
      (side === 'worker' ? worker : host).end();
      await closed;
    } finally { await broker.close(); }
  }
});

test('closed broker cancels a pending attachment without starting another', { timeout: 3000 }, async t => {
  const { dir, serve } = await fixture(t);
  let notify!: () => void;
  const arrived = new Promise<void>(resolve => { notify = resolve; });
  const first = await serve(notify);
  const next = await serve(() => assert.fail('unexpected grant'));
  const broker = createSessionBroker([first, next], dir, ticket);
  const failed = assert.rejects(broker.request({ op: 'connect' }), /closed/);
  await arrived;
  await broker.close();
  await failed;
});

test('invalid deadlines are rejected at configuration time', () => {
  const base = { mode: 'playwright', trusted: true, allowReplay: true, sessionSockets: ['/a', '/b'] } as const;
  for (const ms of [0, -1, 0.5, NaN, Infinity, 2 ** 31]) {
    assert.throws(() => validatePlaywright({ ...base, sessionTimeoutMs: ms }), /sessionTimeout/);
    assert.throws(() => validatePlaywright({ ...base, sessionProbeTimeoutMs: ms }), /sessionProbeTimeout/);
  }
});

test('an expired or replaced lease revokes the open controller and prevents its reattachment', {
  skip: !process.env.BP_TEST_CHROMIUM, timeout: 30000,
}, async t => {
  const { dir } = await fixture(t);
  const pool = await createEmbeddedPool();
  await migrate(pool);
  const jobs = createJobStore(pool);
  const path = join(dir, 'host.sock');
  const host = await startBrowserHost({ queue: 'live', pool, socketPath: path, executablePath: process.env.BP_TEST_CHROMIUM });
  try {
    await jobs.submit({ adapter: 'live', payload: {} });
    const original = await jobs.claim('A', 30);
    assert(original);
    const controller = connect(path);
    controller.resume();
    controller.write(JSON.stringify({ id: original.job.job_id, generation: original.generation, owner: 'A' }) + '\n');
    assert.match((await once(controller, 'data'))[0].toString(), /^\/devtools\/browser\//);
    const closed = once(controller, 'close');
    assert((await jobs.release(original, 'test')).ok);
    const next = await jobs.claim('B', 30);
    assert(next && next.generation > original.generation);
    await closed;
    const stale = createSessionBroker(path, dir, original);
    try { await assert.rejects(stale.request({ op: 'connect' }), /lease rejected/); }
    finally { await stale.close(); }
    const fresh = createSessionBroker(path, dir, next);
    try { assert.equal(typeof await fresh.request({ op: 'connect' }), 'string'); }
    finally { await fresh.close(); }
  } finally {
    await host.close();
    await pool.end();
  }
});
