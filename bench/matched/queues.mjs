// Matched clean-run comparisons. Consumers start only after the complete preload.
// Use a dedicated PostgreSQL database and Redis instance. The harness controls
// server persistence settings (in particular, whether Redis uses AOF/fsync).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function createQueue(kind, concurrency, processJob, backendType) {
  assert(['bullmq', 'pgboss', 'bp', 'bp-stock', 'bp-batch'].includes(kind), 'unsupported queue');
  assert(Number.isSafeInteger(concurrency) && concurrency > 0);
  if (backendType !== undefined) {
    assert(['postgres', 'disk', 'memory'].includes(backendType));
    assert(kind === 'bp-stock' || kind === 'bp-batch');
  }
  const require = createRequire(process.env.MATCHED_DEPS_DIR
    ? resolve(process.env.MATCHED_DEPS_DIR, 'package.json')
    : new URL(`../adapters/${kind}/package.json`, import.meta.url));
  const name = 'matched-' + randomUUID();
  const pending = new Set();
  const expected = new Map();

  async function processOne(job) {
    assert(pending.delete(job.id), `unknown or repeated job ${job.id}`);
    const result = await processJob(job);
    assert.equal(result.id, job.id);
    expected.set(job.id, result);
    return result;
  }

  const backend = kind === 'bullmq'
    ? await bullmq(require, name, concurrency, processOne)
    : kind === 'pgboss' ? await pgboss(require, name, concurrency, processOne)
    : await bloodPool(kind, name, concurrency, processOne, backendType);
  let count = 0;
  return {
    async load(jobs) {
      assert(!count && jobs.length, 'each trial requires one nonempty preload');
      count = jobs.length;
      for (const job of jobs) pending.add(job.id);
      assert.equal(pending.size, count, 'duplicate job IDs');
      await backend.load(jobs);
    },
    async run() {
      assert(count && count === pending.size, 'load a fresh queue before each run');
      await backend.run(count);
    },
    async verify() {
      const rows = await backend.read();
      assert.equal(rows.length, count, 'unexpected queue completion count');
      assert.equal(pending.size, 0, 'unprocessed jobs');
      for (const { id, output } of rows) {
        assert(expected.has(id), `unknown or repeated completion ${id}`);
        assert.deepEqual(output, expected.get(id), `output mismatch ${id}`);
        expected.delete(id);
      }
      assert.equal(expected.size, 0);
    },
    close: backend.close,
  };
}

async function bullmq(require, name, concurrency, processOne) {
  assert(process.env.REDIS_URL, 'set REDIS_URL');
  const { Queue, Worker } = require('bullmq');
  const { Redis } = require('ioredis');
  const connection = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
  const queue = new Queue(name, { connection });
  const worker = new Worker(name, job => processOne(job.data), {
    connection, concurrency, autorun: false,
  });
  let failure;
  const fail = error => { failure ??= error; };
  for (const source of [connection, queue, worker]) source.on('error', fail);
  return {
    async load(jobs) {
      await worker.waitUntilReady();
      await queue.addBulk(jobs.map(data => ({ name, data, opts: { jobId: data.id } })));
      assert.equal(await queue.getWaitingCount(), jobs.length);
      if (failure) throw failure;
    },
    async run(count) {
      // A drained event can precede in-flight acknowledgements. Wait for every
      // completed event, then read the results back through the queue API.
      await new Promise((resolve, reject) => {
        let done = 0;
        worker.on('completed', () => { if (++done === count) resolve(); });
        worker.on('failed', (_, error) => reject(error));
        worker.on('error', reject);
        worker.run().catch(reject);
      });
    },
    async read() {
      const jobs = await queue.getJobs(['completed'], 0, -1);
      if (failure) throw failure;
      return jobs.map(job => ({ id: job.id, output: job.returnvalue }));
    },
    async close() {
      try {
        await worker.close();
        await queue.close();
      } finally {
        connection.disconnect();
      }
    },
  };
}

async function pgboss(require, name, concurrency, processOne) {
  assert(process.env.DATABASE_URL, 'set DATABASE_URL');
  const { PgBoss } = await import(pathToFileURL(require.resolve('pg-boss')).href);
  const schema = 'm' + randomUUID().replaceAll('-', '');
  const boss = new PgBoss({
    schema,
    connectionString: process.env.DATABASE_URL, max: Math.max(concurrency, 10),
    schedule: false, supervise: false,
  });
  let failure;
  boss.on('error', error => { failure ??= error; });
  // Independent lanes using the public fetch API avoid idle polling delay.
  // Each lane claims one job, runs it and awaits its individual durable ack.
  async function lane() {
    while (!failure) {
      const [job] = await boss.fetch(name);
      if (!job) return;
      const output = await processOne(job.data);
      const ack = await boss.complete(name, job, output);
      assert.equal(ack.affected, 1, `lost claim for ${job.data.id}`);
    }
  }
  return {
    async load(jobs) {
      await boss.start();
      await boss.createQueue(name);
      for (const job of jobs) assert(await boss.send(name, job, { retryLimit: 0 }));
      if (failure) throw failure;
    },
    async run() {
      await Promise.all(Array.from({ length: concurrency }, () =>
        lane().catch(error => { failure ??= error; })));
      if (failure) throw failure;
    },
    async read() {
      const { rows } = await boss.getDb().executeSql(
        "SELECT data->>'id' AS id, output FROM " + schema + ".job WHERE name = $1 AND state = 'completed'",
        [name],
      );
      return rows;
    },
    close: () => boss.stop(),
  };
}

async function bloodPool(kind, name, concurrency, processOne, backendType) {
  // The storage comparison uses the same SQL on all three engines. Preserve
  // the original prepared-statement settings for matched queue comparisons.
  process.env.BP_PREPARED = backendType || kind === 'bp-stock' ? '0' : '1';
  const { createJobStore } = await import('../../dist/core/store.js');
  const { createPool } = await import('../../dist/db/pool.js');
  const { migrate } = await import('../../dist/db/migrate.js');
  let pool, reopen;
  if (backendType === 'disk' || backendType === 'memory') {
    const { createEmbeddedPool } = await import('../../dist/db/embedded.js');
    const path = backendType === 'disk' ? process.env.BP_BENCH_DISK : undefined;
    if (backendType === 'disk') assert(path, 'expected a disposable disk directory');
    pool = await createEmbeddedPool(path);
    if (path) reopen = () => createEmbeddedPool(path);
  } else {
    const schema = 'm' + randomUUID().replaceAll('-', '');
    const url = new URL(process.env.DATABASE_URL);
    url.searchParams.set('options', '-c search_path=' + schema);
    pool = createPool(url.href);
    await pool.query('create schema ' + schema);
  }
  await migrate(pool);
  const store = createJobStore(pool);
  async function lane(worker) {
    for (;;) {
      const claim = await store.claim(worker, 30, { adapters: [name] });
      if (!claim) return;
      const result = await processOne(claim.job.payload);
      assert((await store.complete(claim, result)).ok);
    }
  }
  return {
    async load(jobs) {
      for (const payload of jobs) {
        const res = await store.submit({ adapter: name, payload, submission_key: name + payload.id });
        assert.equal(res.status, 'created');
      }
    },
    async run() {
      if (kind !== 'bp-batch') {
        return Promise.all(Array.from({ length: concurrency }, (_, i) => lane('lane-' + i)));
      }
      const groups = Number(process.env.BP_GROUPS ?? 1);
      assert(Number.isSafeInteger(groups) && groups >= 1 && concurrency % groups === 0);
      await Promise.all(Array.from({ length: groups }, async (_, index) => {
        for (;;) {
          const group = await store.claimMany('batch-' + index, 30, concurrency / groups, { adapters: [name] });
          if (!group.length) return;
          const entries = await Promise.all(group.map(async claim => ({
            claim, result: await processOne(claim.job.payload),
          })));
          const outcomes = await store.completeMany(entries);
          assert.equal(outcomes.length, entries.length);
          assert(outcomes.every(o => o.ok));
        }
      }));
    },
    async read() {
      // Verify every disk output after a clean close and reopen. The timer
      // has already stopped. Other backends use the existing live connection.
      if (reopen) {
        await pool.end();
        pool = await reopen();
      }
      const { rows } = await pool.query(
        "SELECT payload->>'id' AS id, result AS output FROM bp_jobs WHERE adapter = $1 AND state = 'completed'",
        [name],
      );
      return rows;
    },
    close: () => pool.end(),
  };
}
