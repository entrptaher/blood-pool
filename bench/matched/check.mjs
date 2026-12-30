// Verify the complete default schedule before summarizing. No partial rounds.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const raw = readFileSync(process.argv[2] ?? new URL('trials.jsonl', import.meta.url), 'utf8');
const rows = raw.trim().split('\n').map(line => JSON.parse(line));
const sizes = { queue: 600, http: 360, archive: 60 };
const median = values => {
  values.sort((a,b) => a - b);
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
};
const result = [];
let index = 0, lastEnd = 0;
for (const [task, jobs] of Object.entries(sizes)) {
  for (const concurrency of [1, 8]) {
    const engines = ['bp-stock', 'bullmq', 'bp', 'pgboss'];
    if (concurrency === 8) engines.push('bp-batch');
    for (let round = 1; round <= engines.length; round++) {
      for (let i = 0; i < engines.length; i++) {
        const row = rows[index++];
        const kind = engines[(i + round - 1) % engines.length];
        assert.deepEqual([row.kind, row.task, row.jobs, row.round, row.concurrency],
          [kind, task, jobs, round, concurrency]);
        assert.equal(row.receipts, task === 'queue' ? 0 : jobs);
        assert.equal(row.manifest, rows[0].manifest);
        assert(row.maxActive >= 1 && row.maxActive <= concurrency);
        assert(Date.parse(row.started) >= lastEnd);
        lastEnd = Date.parse(row.started) + row.elapsedMs;
        assert(row.elapsedMs > 0 && row.samples >= 2 && row.peakRssMiB > 0);
        const db = kind === 'bullmq' ? row.redis : row.postgres;
        assert(row.app.cpuMs > 0 && db.cpuMs > 0 && row.app.cgroup !== db.cgroup);
        assert.equal(row.cpuMsPerJob, (row.app.cpuMs + db.cpuMs) / jobs);
        assert.equal(row.jobsPerSecond, jobs * 1000 / row.elapsedMs);
      }
    }
    for (const kind of engines) {
      const group = rows.filter(r => r.task === task && r.kind === kind && r.concurrency === concurrency);
      const rates = group.map(r => r.jobsPerSecond);
      const medianOf = k => median(group.map(r => r[k]));
      result.push({ task, concurrency, kind, runs: group.length, jobsPerSecond: median(rates),
        min: Math.min(...rates), max: Math.max(...rates), cpuMsPerJob: medianOf('cpuMsPerJob'),
        peakRssMiB: medianOf('peakRssMiB') });
    }
  }
}
assert.equal(rows.length, index);
// Validate the accompanying fault matrix when checking the published run.
if (!process.argv[2]) {
  for (const [file, count] of [['groups.jsonl', 18], ['everysec.jsonl', 5]]) {
    const extra = readFileSync(new URL(file, import.meta.url), 'utf8').trim().split('\n');
    assert.equal(extra.length, count);
    for (const [i, line] of extra.entries()) {
      const r = JSON.parse(line);
      const grouped = file === 'groups.jsonl';
      assert.equal(r.round, grouped ? Math.floor(i / 3) + 1 : i + 1);
      assert.equal(r.groups, grouped ? [1, 2, 4][(i + r.round - 1) % 3] : undefined);
      assert.equal(r.kind, grouped ? 'bp-batch' : 'bullmq');
      assert.equal(r.jobs, grouped ? 360 : 600);
      assert.equal(r.receipts, grouped ? 360 : 0);
      assert.equal(r.concurrency, 8);
      assert.equal(r.manifest, rows[0].manifest);
      assert(Date.parse(r.started) >= lastEnd);
      assert.equal(r.jobsPerSecond, r.jobs * 1000 / r.elapsedMs);
      assert.equal(r.cpuMsPerJob, (r.app.cpuMs + (grouped ? r.postgres : r.redis).cpuMs) / r.jobs);
    }
  }
  function table(file) {
    const [header, ...lines] = readFileSync(new URL(file, import.meta.url), 'utf8').trim().split('\n');
    const keys = header.split('\t');
    return lines.map(line => Object.fromEntries(line.split('\t').map((v, i) => [keys[i], v])));
  }
  const cells = table('summary.tsv');
  const checks = table('verification.tsv');
  assert.equal(cells.length, 16);
  assert.equal(checks.length, 16);
  assert.equal(new Set(cells.map(r => r.cell)).size, 16);
  for (const cell of cells) {
    assert.equal(cell.verdict, 'PASS');
    assert.equal(cell.dup_keys, '0');
    assert.equal(cell.accepted, '60');
    assert.equal(cell.held, cell.cell === 'bp-takeover-before-no-dedupe' ? '1' : '0');
    assert.equal(+cell.completed + +cell.held, 60);
    const check = checks.find(r => r.cell === cell.cell);
    assert.equal(check.verified_receiver_digests, cell.accepted);
    assert.equal(check.verified_completed_digests, cell.completed);
    if (cell.phase === 'takeover') {
      assert.equal(cell.status, 'ok');
      assert.equal(cell.takeover, 'yes');
      assert.equal(check.stale_worker, 'fenced_out');
    }
  }
  assert.equal(checks.filter(r => r.worker_exit === '137').length, 8);
}
console.log(JSON.stringify({
  trials: index, jobs: rows.reduce((n, r) => n + r.jobs, 0),
  receipts: rows.reduce((n, r) => n + r.receipts, 0), result,
}, null, 2));
