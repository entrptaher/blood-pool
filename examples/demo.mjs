// Run one real queued job using in-memory PGlite or a disposable Postgres schema.
// Default: the bundled SDK adapter and a loopback receiver. BP_OLOSTEP_BIN: offline guest.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { json } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';
import { createRuntime } from '../dist/index.js';
import { createPool } from '../dist/db/pool.js';
import { migrate } from '../dist/db/migrate.js';
import { createHttpDriver } from '../dist/effects/index.js';

const db = process.env.DATABASE_URL;
const vm = process.env.BP_OLOSTEP_BIN;
const schema = 'bp_demo_' + randomBytes(10).toString('hex');
const url = db ? new URL(db) : undefined;
url?.searchParams.set('options', '-c search_path=' + schema);
const admin = db ? createPool(db) : undefined;
const pool = url ? createPool(url.href) : await (await import('../dist/db/embedded.js')).createEmbeddedPool();
const root = await mkdtemp(join(tmpdir(), 'bp-demo-'));
const deliveries = [];
const receiver = createServer(async (req, res) => {
  deliveries.push(await json(req));
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ sequence: deliveries.length }));
});

let runtime;
let created = false;
try {
  if (admin) {
    await admin.query('create schema ' + schema);
    created = true;
    assert.equal((await pool.query('select current_schema() as name')).rows[0].name, schema);
  }
  await migrate(pool);
  const drivers = new Map();
  if (vm === undefined) {
    receiver.listen(0, '127.0.0.1');
    await once(receiver, 'listening');
    for (const id of ['echo', 'report']) {
      drivers.set(id, createHttpDriver({ id, url: 'http://127.0.0.1:' + receiver.address().port }));
    }
  }
  runtime = createRuntime({
    pool, workRoot: root, concurrency: 1, drivers, olostepBinary: vm,
    adaptersDir: resolve(vm === undefined ? 'adapters' : 'examples/offline'),
  });
  const request = {
    adapter: vm === undefined ? 'echo' : 'size',
    submission_key: 'hello-once', payload: { message: 'hello' }, max_attempts: 1,
  };
  const { job } = await runtime.store.submit(request);
  assert.equal((await runtime.store.submit(request)).job.job_id, job.job_id);
  await runtime.start();
  const deadline = Date.now() + 20000;
  for (;;) {
    const row = await runtime.store.getJob(job.job_id);
    if (row.state === 'completed') {
      if (vm === undefined) {
        assert.deepEqual(deliveries, [request.payload]);
        assert.deepEqual(row.result, { receipt: { sequence: 1 } });
      } else assert.deepEqual(row.result, { bytes: 20 });
      console.log('Verified one job from two submissions', row.result);
      break;
    }
    if (row.state !== 'pending' && row.state !== 'running') throw new Error(row.terminal_reason ?? row.state);
    if (Date.now() > deadline) throw new Error('Job stalled. Check sandbox capabilities and admission.');
    await delay(50);
  }
} finally {
  try {
    if (runtime) await runtime.stop();
    else await pool.end();
    if (created) await admin.query('drop schema ' + schema + ' cascade');
  } finally {
    receiver.close();
    await admin?.end();
    await rm(root, { recursive: true, force: true });
  }
}
