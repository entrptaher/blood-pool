// The queue, effect engine and HTTP driver are real. The receiver deliberately
// loses the first response. This example runs in-process without a sandbox.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { json } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';
import { createJobStore, createEffectStore } from '../dist/core/store.js';
import { createPool } from '../dist/db/pool.js';
import { migrate } from '../dist/db/migrate.js';
import { createEffectEngine, createHttpDriver } from '../dist/effects/index.js';
import { effectKey } from '../dist/sdk/index.js';

const password = randomBytes(24).toString('hex');
const docker = (...args) => execFileSync('docker', args, {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  env: { ...process.env, POSTGRES_PASSWORD: password },
}).trim();

const deliveries = [];
const lookups = [];
const receiver = createServer(async (req, res) => {
  if (req.method === 'POST') {
    deliveries.push({ key: req.headers['idempotency-key'], body: await json(req) });
    console.log('Webhook received. Dropping the reply.');
    req.socket.destroy();
    return;
  }
  const key = new URL(req.url, 'http://localhost').searchParams.get('key');
  lookups.push(key);
  const found = deliveries.some(entry => entry.key === key);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(found ? { found, receipt: { delivery: 1 } } : { found }));
});

let container, pool;
function cleanup() {
  if (container) docker('rm', '-f', container);
  container = undefined;
}
process.once('SIGINT', () => { cleanup(); process.exit(130); });
process.once('SIGTERM', () => { cleanup(); process.exit(143); });

try {
  console.log('Starting temporary PostgreSQL…');
  try {
    container = docker('run', '--rm', '-d', '-e', 'POSTGRES_PASSWORD',
      '-p', '127.0.0.1::5432', 'postgres:17-alpine');
  } catch {
    throw new Error('Start Docker and make sure it can run postgres:17-alpine, then retry npm run try.');
  }
  const port = docker('port', container, '5432/tcp').match(/^127\.0\.0\.1:(\d+)$/)?.[1];
  assert(port, 'Expected a local Docker port for Postgres');
  pool = createPool('postgres://postgres:' + password + '@127.0.0.1:' + port + '/postgres');
  const deadline = Date.now() + 30000;
  for (;;) {
    try { await pool.query('select 1'); break; }
    catch (err) {
      if (Date.now() >= deadline) throw err;
      await delay(250);
    }
  }
  await migrate(pool);
  receiver.listen(0, '127.0.0.1');
  await once(receiver, 'listening');
  const url = 'http://127.0.0.1:' + receiver.address().port;
  const jobs = createJobStore(pool);
  const engine = createEffectEngine({
    jobStore: jobs, store: createEffectStore(pool),
    drivers: [createHttpDriver({ id: 'webhook', url, queryUrl: url })],
  });
  const request = { adapter: 'notify', submission_key: 'report-42', payload: { report: 42 } };
  const { job } = await jobs.submit(request);
  assert.equal((await jobs.submit(request)).job.job_id, job.job_id);
  const claim = await jobs.claim('demo', 30);
  assert.equal(claim.job.job_id, job.job_id);
  const key = effectKey(job.job_id, 0, 'webhook');
  const result = await engine.perform(claim, {
    destination: 'webhook', step_ordinal: 0, effect_key: key, request: job.payload,
  });
  assert(result.ok && result.value.status === 'confirmed');
  assert.deepEqual(result.value.receipt, { delivery: 1 });
  assert.deepEqual(lookups, [key]);
  assert.deepEqual(deliveries, [{ key, body: request.payload }]);
  assert((await jobs.complete(claim, result.value.receipt)).ok);
  assert.equal((await jobs.getJob(job.job_id)).state, 'completed');
  console.log('Receipt found. Job completed without resending.');
  console.log('2 submissions → 1 job → 1 delivery');
} finally {
  receiver.close();
  try { await pool?.end(); } finally { cleanup(); }
}
