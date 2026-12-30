import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { json } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';
import { createRuntime } from '../../dist/index.js';
import { createHttpDriver } from '../../dist/effects/index.js';
import { effectKey } from '../../dist/sdk/index.js';
import { benchmarkPool, reset } from '../adapters/bp/database.mjs';

const out = resolve(process.argv[2]);
const jobs = 48;
const report = {
  started: new Date().toISOString(), node: process.version, cpus: availableParallelism(),
  jobs_per_trial: jobs, trust: 'untrusted', allowDegradedIsolation: true, trials: [],
};

// The worker binds adaptersDir read-only. Stage only the benchmark entry point and
// built SDK there. Both workloads get the same limits and one checkpoint.
function stage(adaptersDir, name) {
  const dir = join(adaptersDir, name);
  mkdirSync(join(dir, 'sdk'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}\n');
  for (const file of ['index.js', 'client.js', 'egress.js']) {
    copyFileSync(join('dist/sdk', file), join(dir, 'sdk', file));
  }
  const program = join(dir, 'attempt.mjs');
  copyFileSync('bench/throughput/attempt.mjs', program);
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
    name, version: '1', trust: report.trust, command: ['node', program],
    resources: { timeout_ms: 30000, memory_bytes: 134217728, pids: 32 },
    egress: [], destinations: name === 'http' ? { receiver: {} } : {},
    stop: { signal: 'SIGTERM', grace_ms: 2000 },
  }));
}

// A real loopback POST and JSON receipt. Count every request, including repeats.
const received = [];
const receiver = createServer(async (req, res) => {
  try {
    const body = await json(req);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/effect');
    assert.equal(req.headers['idempotency-key'], effectKey(body.job_id, 0, 'post'));
    received.push(body.job_id);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ accepted: body.job_id }));
  } catch {
    res.writeHead(400).end();
  }
});

async function waitForCompletion(pool) {
  const deadline = performance.now() + 60000;
  while (performance.now() < deadline) {
    const { rows } = await pool.query(`
      select state, terminal_reason from bp_jobs where state <> 'completed'
       order by state limit 1`);
    if (!rows.length) return;
    assert.ok(['pending', 'running'].includes(rows[0].state), JSON.stringify(rows[0]));
    await delay(50);
  }
  throw new Error('batch did not drain within 60 seconds');
}

// Use DB timestamps at both boundaries. The polling interval and worker startup
// don't enter the denominator. Derive actual overlap from the attempt intervals.
async function measurement(pool) {
  const { rows: [row] } = await pool.query(`
    with changes as (
      select started_at as t, 1 as delta from bp_attempts
      union all select ended_at, -1 from bp_attempts
    ), occupancy as (
      select sum(delta) over (order by t) as active from changes
    )
    select count(*)::int as attempts,
           count(*) filter (where outcome = 'completed')::int as completed,
           extract(epoch from max(ended_at) - min(started_at))::float8 as seconds,
           (select max(active)::int from occupancy) as peak,
           (select count(*)::int from bp_steps where state = 'completed') as steps,
           (select count(*)::int from bp_effects where state = 'confirmed'
             and attempts = 1 and receipt->>'accepted' = job_id) as confirmed,
           (select count(*)::int from bp_events where kind = 'degraded_isolation') as degraded
      from bp_attempts`);
  return row;
}

async function trial(round, adapter, concurrency, root) {
  const pool = benchmarkPool('bp_throughput');
  const url = `http://127.0.0.1:${receiver.address().port}/effect`;
  const driver = createHttpDriver({ id: 'receiver', url });
  const runtime = createRuntime({
    pool, concurrency, allowDegradedIsolation: report.allowDegradedIsolation,
    adaptersDir: join(root, 'adapters'), workRoot: join(root, 'work'),
    drivers: new Map([[driver.id, driver]]),
  });
  try {
    await reset(pool);
    report.postgres ??= (await pool.query('show server_version')).rows[0].server_version;
    const capabilities = await runtime.sandbox.probe();
    report.capabilities ??= capabilities;
    assert.deepEqual(capabilities, report.capabilities);
    const ids = [];
    received.length = 0;
    for (let i = 0; i < jobs; ++i) {
      const result = await runtime.store.submit({ adapter, payload: {}, max_attempts: 1 });
      assert.equal(result.status, 'created');
      ids.push(result.job.job_id);
    }
    await runtime.start();
    await waitForCompletion(pool);
    const row = await measurement(pool);
    assert.equal(row.attempts, jobs);
    assert.equal(row.completed, jobs);
    assert.equal(row.steps, jobs);
    assert.equal(row.peak, concurrency);
    assert.equal(row.degraded, capabilities.pid ? 0 : jobs);
    assert.equal(row.confirmed, adapter === 'http' ? jobs : 0);
    assert.deepEqual(received.sort(), adapter === 'http' ? ids.sort() : []);
    report.trials.push({
      round, adapter, concurrency, ...row, posts: received.length, jobs_per_second: jobs / row.seconds,
    });
  } finally {
    await runtime.stop();
  }
}

const root = mkdtempSync(join(out, 'run-'));
try {
  for (const adapter of ['noop', 'http']) stage(join(root, 'adapters'), adapter);
  receiver.listen(0, '127.0.0.1');
  await once(receiver, 'listening');
  const levels = [1, 4, 8];
  const modes = ['noop', 'http'];
  for (let round = 0; round < 3; ++round) {
    for (const concurrency of levels) {
      for (const adapter of modes) {
        await trial(round + 1, adapter, concurrency, root);
        console.log('verified trial', JSON.stringify(report.trials.at(-1)));
      }
      modes.reverse();
    }
    levels.push(levels.shift());
  }
  report.medians = [];
  for (const concurrency of levels) {
    const row = { concurrency };
    for (const adapter of ['noop', 'http']) {
      const rates = report.trials.filter(t => t.concurrency === concurrency && t.adapter === adapter)
        .map(t => t.jobs_per_second).sort((a, b) => a - b);
      row[adapter] = Number(rates[1].toFixed(2));
    }
    report.medians.push(row);
  }
  report.finished = new Date().toISOString();
  writeFileSync(join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n');
} finally {
  receiver.close();
  rmSync(root, { recursive: true, force: true });
}
