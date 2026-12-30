// The queue, effect engine and HTTP driver are real. The receiver deliberately
// loses the first response. This example runs in-process without a sandbox.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { json } from 'node:stream/consumers';
import { createEffectEngine, createHttpDriver } from '../dist/effects/index.js';
import { effectKey } from '../dist/sdk/index.js';
import { openLocalQueue } from '../dist/local.js';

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

const { jobs, effects, close } = await openLocalQueue();
try {
  receiver.listen(0, '127.0.0.1');
  await once(receiver, 'listening');
  const url = 'http://127.0.0.1:' + receiver.address().port;
  const engine = createEffectEngine({
    jobStore: jobs, store: effects,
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
  await close();
}
