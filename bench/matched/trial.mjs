// One clean drain in a fresh process. All engines call the exact same handler.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { json } from 'node:stream/consumers';
import { createQueue } from './queues.mjs';
import { startMeter } from './meter.mjs';

const [kind, task, n, size, round, backend] = process.argv.slice(2);
const concurrency = Number(n), jobs = Number(size);
assert(['queue', 'http', 'archive'].includes(task));
assert(Number.isSafeInteger(jobs) && jobs > 0);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = readFileSync(process.env.BP_BENCH_MANIFEST);
const input = JSON.parse(manifest);
const outputs = readFileSync('bench/results/bp/bp-clean-dedupe/outputs.jsonl', 'utf8');
const expected = new Map(outputs.trim().split('\n').map(s => {
  const row = JSON.parse(s);
  return [row.job_id, row.digest];
}));
assert.equal(input.length, 60);
const records = Array.from({ length: jobs }, (_, i) => ({
  id: 'j' + String(i + 1).padStart(6, '0'), ...input[i % input.length],
}));
const accepted = new Set();
const server = createServer(async (req, res) => {
  try {
    const { id, digest } = await json(req);
    assert.equal(req.method, 'POST');
    assert(!accepted.has(id));
    accepted.add(id);
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id, digest }));
  } catch {
    res.writeHead(400).end();
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const endpoint = 'http://127.0.0.1:' + server.address().port;
function transform(job) {
  const bytes = readFileSync(new URL(job.input_uri));
  assert.equal(sha(bytes), job.input_sha256);
  const counts = new Map();
  const lines = bytes.toString().trimEnd().split('\n');
  for (const line of lines) {
    const { type } = JSON.parse(line);
    if (typeof type === 'string') counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const digest = sha('total=' + lines.length + ';' + [...counts.keys()].sort()
    .map(t => t + '=' + counts.get(t) + ';').join(''));
  assert.equal(digest, expected.get(job.job_id));
  return digest;
}
let active = 0, maxActive = 0;
const setupStart = performance.now();
const queue = await createQueue(kind, concurrency, async job => {
  maxActive = Math.max(maxActive, ++active);
  assert(active <= concurrency);
  assert.deepEqual(job, records[Number(job.id.slice(1)) - 1]);
  const digest = task === 'archive' ? transform(job) : sha(job.input_sha256);
  const result = { id: job.id, digest };
  if (task !== 'queue') {
    const response = await fetch(endpoint, { method: 'POST', body: JSON.stringify(result) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), result);
  }
  active--;
  return result;
}, backend);
const setupMs = performance.now() - setupStart;
try {
  const preloadStart = performance.now();
  await queue.load(records);
  const preloadMs = performance.now() - preloadStart;
  const started = new Date().toISOString();
  const stop = startMeter();
  await queue.run();
  const stats = stop();
  assert.equal(accepted.size, task === 'queue' ? 0 : jobs);
  assert.equal(active, 0);
  await queue.verify();
  const service = kind === 'bullmq' ? stats.redis : stats.postgres;
  const embedded = backend === 'disk' || backend === 'memory';
  assert(stats.app && (embedded ? !service : service), 'unexpected app or datastore cgroup');
  const cpuMsPerJob = (stats.app.cpuMs + (service?.cpuMs ?? 0)) / jobs;
  console.log(JSON.stringify({ started, node: process.version, manifest: sha(manifest),
    ...(backend && { backend, setupMs, preloadMs, verified: jobs, reopened: backend === 'disk' }),
    kind, task, concurrency, jobs, round: Number(round), maxActive, receipts: accepted.size,
    jobsPerSecond: jobs * 1000 / stats.elapsedMs, cpuMsPerJob, ...stats }));
} finally {
  server.close();
  await queue.close();
}
