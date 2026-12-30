import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApiServer } from '../../api/server.js';
import { registerWorker } from '../../core/registry.js';
import { createJobStore, createEffectStore } from '../../core/store.js';
import { createEmbeddedPool } from '../../db/embedded.js';
import { migrate } from '../../db/migrate.js';
import { createSandbox } from '../../sandbox/index.js';
import { JobStateError, Queue, QueueError } from '../queue.js';

test('direct and HTTP producers share queue identity, result and failure handling', async t => {
  const pool = await createEmbeddedPool();
  const store = createJobStore(pool);
  const api = createApiServer({ store, effects: createEffectStore(pool), sandbox: createSandbox(), port: 0 });
  t.after(async () => { await api.stop(); await pool.end(); });
  await migrate(pool);
  await api.start();
  const apiUrl = 'http://127.0.0.1:' + api.port;
  const direct = new Queue('browser', { pool });
  const http = new Queue<{ url: string }, { title: string }>('browser', { apiUrl });
  const data = { url: 'https://example.test' };
  const options = { idempotencyKey: 'test/🔍/42', maxAttempts: 2, priority: 4 };
  const first = await http.add('scrape', data, options);
  assert.equal((await direct.add('scrape', data, options)).id, first.id);
  assert.equal(first.name, 'scrape');
  assert.deepEqual(first.data, data);
  const conflict = (e: unknown) => e instanceof QueueError && e.code === 'conflict';
  await assert.rejects(http.add('another', data, options), conflict);
  await assert.rejects(direct.add('scrape', null, options), conflict);
  const other = new Queue('reports', { apiUrl });
  assert.notEqual((await other.add('scrape', data, options)).id, first.id);
  assert.equal(await other.getJob(first.id), null);
  const registration = await registerWorker(pool, 'browser-1', ['browser'], 3);
  try {
    assert.deepEqual((await direct.workers()).map(w => w.id), ['browser-1']);
    assert.equal((await http.workers())[0]?.concurrency, 3);
    assert.deepEqual(await other.workers(), []);
    await registration.drain();
    assert.equal((await http.workers())[0]?.draining, true);
  } finally {
    await registration.remove();
  }
  assert.deepEqual(await direct.workers(), []);
  const tenant = new Queue('browser', { pool, tenant: 'team' });
  assert.equal(await tenant.getJob(first.id), null);
  assert.notEqual((await tenant.add('scrape', data, options)).id, first.id);
  assert.equal(await first.getState(), 'pending');
  assert.equal(await http.getJob('absent'), null);
  const next = async () => {
    const claim = await store.claim('worker', 30, { adapters: ['browser'], tenant: 'default' });
    assert(claim);
    return claim;
  };
  const claim = await next();
  assert.equal(claim.job.job_id, first.id);
  assert.equal(claim.job.priority, 4);
  assert.equal(claim.job.max_attempts, 2);
  assert.deepEqual(claim.job.payload, { name: 'scrape', data });
  const handle = await direct.getJob(first.id);
  assert(handle);
  assert.equal(await handle.getState(), 'running');
  const waiting = first.waitUntilFinished({ pollIntervalMs: 5 });
  const result = { title: 'hello' };
  assert((await store.complete(claim, result)).ok);
  assert.deepEqual(await waiting, result);
  assert.deepEqual(await handle.waitUntilFinished(), result);
  assert.equal((await first.getRecord()).state, 'completed');

  for (const state of ['held', 'failed'] as const) {
    const job = await direct.add('test', {});
    const current = await next();
    if (state === 'held') await store.hold(current, 'unknown outcome');
    else await store.fail(current, 'refused', { retry: false });
    const fromHttp = await http.getJob(job.id);
    assert(fromHttp);
    await assert.rejects(fromHttp.waitUntilFinished(), (e: unknown) =>
      e instanceof JobStateError && e.state === state && e.id === job.id);
  }
  // A wait timeout has no authority to cancel the job.
  const pending = await direct.add('later', {});
  await assert.rejects(pending.waitUntilFinished({ timeoutMs: 20 }), { name: 'TimeoutError' });
  assert.equal(await pending.getState(), 'pending');
});

test('validates inputs and cancels a stalled HTTP read without leaking custom headers into the URL', async t => {
  assert.throws(() => new Queue('../test'), /Queue name/);
  assert.throws(() => new Queue('browser', { apiUrl: 'file:///tmp' }), TypeError);
  assert.throws(() => new Queue('browser', { headers: { 'Idempotency-Key': 'global' } }), TypeError);
  let seen = '';
  const server = createServer((req) => { seen = req.url + ' ' + req.headers.authorization; });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert(address && typeof address === 'object');
  const queue = new Queue('read', {
    apiUrl: 'http://127.0.0.1:' + address.port + '/prefix', headers: { authorization: 'example' },
  });
  await assert.rejects(queue.add('bad', undefined), /JSON/);
  await assert.rejects(queue.add('bad', {}, { maxAttempts: 0 }), RangeError);
  await assert.rejects(queue.add('test', {}, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(seen, '');
  const arrived = once(server, 'request');
  const controller = new AbortController();
  const read = queue.getJob('hello', { signal: controller.signal });
  await arrived;
  controller.abort();
  await assert.rejects(read, { name: 'AbortError' });
  assert.equal(seen, '/prefix/v1/jobs/hello example');
  await assert.rejects(queue.getJob('hello', { timeoutMs: 50 }), { name: 'TimeoutError' });
});
