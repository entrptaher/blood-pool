import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { connect, createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Browser } from 'playwright-core';
import type { Claim } from '../../contract.js';
import { testCore } from '../../core/__tests__/helpers.js';
import { createPool } from '../../db/pool.js';
import { createSessionBroker, startBrowserHost } from '../sessions.js';

const executablePath = process.env.BP_TEST_CHROMIUM;
const core = executablePath ? await testCore() : undefined;

// Keep both TCP connections established and pass queries to PostgreSQL.
// Hold replies until repair, including a successful, now obsolete lease check.
// The worker, standby and test ledger have independent database connections.
async function proxy(connectionString: string) {
  const target = new URL(connectionString);
  const sockets = new Set<Socket>();
  const held: Array<{ client: Socket; chunk: Buffer }> = [];
  let cut = false;
  const server = createServer(client => {
    const upstream = connect(Number(target.port || 5432), target.hostname);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on('error', () => socket.destroy());
      socket.once('close', () => {
        sockets.delete(socket);
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream);
    upstream.on('data', (chunk: Buffer) => {
      if (cut) held.push({ client, chunk });
      else client.write(chunk);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const url = new URL(connectionString);
  url.hostname = '127.0.0.1';
  url.port = String(address.port);
  return {
    pool: createPool(url.href),
    async partition() {
      cut = true;
      await until(() => held.length > 0);
    },
    heal() {
      cut = false;
      for (const { client, chunk } of held.splice(0)) if (!client.destroyed) client.write(chunk);
    },
    close() {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}

async function until(ready: () => boolean | Promise<boolean>) {
  const deadline = performance.now() + 8000;
  while (!await ready()) {
    assert(performance.now() < deadline, 'Timed out waiting for the partition condition');
    await delay(20);
  }
}

test('a delayed PostgreSQL reply cannot keep the old CDP writer alive across replacement and rejoin', {
  skip: !executablePath, timeout: 60000,
}, async t => {
  const { pool, store, url } = core!;
  const dir = await mkdtemp('/tmp/bp-part-');
  const link = await proxy(url);
  const primary = join(dir, 'a.sock'), standby = join(dir, 'b.sock');
  const options = { queue: 'partition', executablePath, recovery: 'checkpoint' } as const;
  const hosts: Awaited<ReturnType<typeof startBrowserHost>>[] = [];
  const brokers: ReturnType<typeof createSessionBroker>[] = [];
  const browsers: Browser[] = [];
  t.after(async () => {
    link.heal();
    await Promise.allSettled(browsers.map(b => b.close()));
    await Promise.all(brokers.map(b => b.close()));
    await Promise.all(hosts.map(host => host.close()));
    await link.pool.end();
    link.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function open(claim: Claim, paths: string[], state: string) {
    const work = join(dir, String(brokers.length));
    await mkdir(work);
    const broker = createSessionBroker(paths, work, claim, { sessionProbeTimeoutMs: 500 });
    brokers.push(broker);
    const result = await broker.request({ op: 'connect' });
    assert(typeof result === 'object');
    assert.equal(result.state, state);
    return result.endpoint.replace('/work/', work + '/');
  }

  async function attach(endpoint: string) {
    const browser = await chromium.connectOverCDP(endpoint, { noDefaults: true, timeout: 10000 });
    browsers.push(browser);
    return browser.contexts()[0]!.pages()[0]!;
  }

  hosts.push(await startBrowserHost({ ...options, socketPath: primary, pool: link.pool }));
  hosts.push(await startBrowserHost({ ...options, socketPath: standby, pool }));
  const first = await core!.start({ adapter: options.queue }, { worker: 'same-owner', lease: 60 });
  const id = first.job.job_id;
  const page = await attach(await open(first, [primary], 'created'));
  await page.evaluate('window.marker = "primary"');

  // A transient delay is recoverable. Successful renewals keep this same
  // live tab usable beyond one local authorization window.
  await link.partition();
  link.heal();
  await delay(2100);
  assert.equal(await page.evaluate('window.marker'), 'primary');

  const cutAt = performance.now();
  await link.partition();
  assert(browsers[0]!.isConnected());
  // Release early, without closing the old CDP transport. This is much more
  // demanding than waiting for the 60-second job lease to expire naturally.
  assert((await store.release(first, 'release while isolated')).ok);
  const second = await core!.claim(first.worker_id, 60);
  assert.equal(second.generation, first.generation + 1);
  const endpoint = await open(second, [primary, standby], 'recovered');
  assert(!browsers[0]!.isConnected(), 'isolated controller was still connected at replacement grant');
  await assert.rejects(page.evaluate('window.marker = "stale"'));
  assert(!(await store.complete(first, 'stale')).ok);
  const replacement = await attach(endpoint);
  assert.equal(await replacement.evaluate('window.marker'), undefined);
  await replacement.evaluate('window.marker = "standby"');
  const replacementMs = Math.round(performance.now() - cutAt);

  // Release the delayed positive reply. It must neither resurrect the old
  // pipe nor let the old binding win when its preferred host comes back.
  link.heal();
  await link.pool.query('select 1');
  await until(() => hosts[0]!.size === 0);
  await assert.rejects(open(first, [primary, standby], 'resumed'), /lease rejected/);
  assert(!browsers[0]!.isConnected());
  assert.equal(await replacement.evaluate('window.marker'), 'standby');
  assert((await store.release(second, 'rejoin')).ok);
  const third = await core!.claim(first.worker_id, 60);
  const resumed = await attach(await open(third, [primary, standby], 'resumed'));
  assert.equal(await resumed.evaluate('window.marker'), 'standby');
  const bindings = (await store.listEvents(id)).filter(e => e.kind === 'live_browser')
    .map(e => e.detail as { identity: string; generation: number });
  assert.deepEqual(bindings.map(e => e.generation), [1, 2, 3]);
  assert.notEqual(bindings[0]!.identity, bindings[1]!.identity);
  assert.equal(bindings[1]!.identity, bindings[2]!.identity);
  assert((await store.complete(third, 'recovered')).ok);
  t.diagnostic(JSON.stringify({ replacementMs, leaseSeconds: 60, staleWriter: 'revoked', rejoin: 'resumed' }));
});

test('a lost grant response cannot pin the PostgreSQL job row indefinitely', {
  skip: !executablePath, timeout: 45000,
}, async t => {
  const { pool, store, url } = core!;
  const root = await mkdtemp('/tmp/bp-lock-');
  const link = await proxy(url);
  const socketPath = join(root, 'host.sock');
  const host = await startBrowserHost({
    pool: link.pool, queue: 'partition', recovery: 'checkpoint', socketPath, executablePath,
  });
  const claim = await core!.start({ adapter: 'partition' }, { lease: 60 });
  const broker = createSessionBroker([socketPath], root, claim);
  const blocker = await pool.connect();
  t.after(async () => {
    link.heal();
    await blocker.query('rollback');
    blocker.release();
    await broker.close();
    await host.close();
    await link.pool.end();
    link.close();
    await rm(root, { recursive: true, force: true });
  });

  // Let preflight and launch finish. Hold the job row only until the host's
  // FOR UPDATE is waiting, then cut the return path before granting the lock.
  await blocker.query('begin');
  const { rows } = await blocker.query<{ pid: number }>(
    'select pg_backend_pid() as pid from bp_jobs where job_id=$1 for update', [claim.job.job_id]);
  const attempt = broker.request({ op: 'connect' }).then(() => 'granted', () => 'refused');
  await until(async () => {
    const { rows: blocked } = await pool.query(
      'select 1 from pg_stat_activity where $1::int = any(pg_blocking_pids(pid))', [rows[0]!.pid]);
    return blocked.length > 0;
  });
  const dropped = link.partition();
  await blocker.query('commit');
  await dropped;
  // SKIP LOCKED gives a direct observation without risking a blocked test.
  const available = async () => (await pool.query(
    'select 1 from bp_jobs where job_id=$1 for update skip locked', [claim.job.job_id])).rows.length === 1;
  assert(!await available(), 'the disconnected transaction must actually hold the lock');
  await until(available);
  assert.equal(await attempt, 'refused');
  assert((await store.release(claim, 'after timeout')).ok);
  assert.equal((await store.listEvents(claim.job.job_id)).filter(e => e.kind === 'live_browser').length, 0);
  assert.equal(host.size, 0);
});
