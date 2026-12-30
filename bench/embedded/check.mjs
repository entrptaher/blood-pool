// Reject partial schedules, mixed fixtures and unmatched resource counters.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const path = process.argv[2] ?? new URL('trials.jsonl', import.meta.url);
const rows = readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line));
const backends = ['postgres', 'memory', 'disk'];
const sizes = { queue: 240, http: 120, archive: 60 };
const kinds = ['bp-stock', 'bp-batch'];
const result = [];
const rounds = 3;
assert.equal(rows.length, Object.keys(sizes).length * rounds * kinds.length * backends.length);
assert.match(rows[0].manifest, /^[a-f0-9]{64}$/);
let index = 0, lastEnd = 0;
for (const [task, jobs] of Object.entries(sizes)) {
  for (let round = 1; round <= rounds; round++) {
    for (const kind of kinds) {
      for (let i = 0; i < backends.length; i++) {
        const row = rows[index++];
        const backend = backends[(i + round - 1) % backends.length];
        assert.deepEqual([row.kind, row.task, row.backend, row.round, row.concurrency, row.jobs],
          [kind, task, backend, round, 8, jobs], 'trial ' + index);
        assert.equal(row.node, rows[0].node);
        assert.equal(row.manifest, rows[0].manifest);
        assert.equal(row.verified, jobs);
        assert.equal(row.reopened, backend === 'disk');
        assert.equal(row.receipts, task === 'queue' ? 0 : jobs);
        assert(row.maxActive >= 1 && row.maxActive <= row.concurrency);
        assert(Date.parse(row.started) >= lastEnd);
        assert(row.setupMs > 0 && row.preloadMs > 0 && row.elapsedMs > 0);
        lastEnd = Date.parse(row.started) + row.elapsedMs;
        assert.equal(row.jobsPerSecond, jobs * 1000 / row.elapsedMs);
        assert(row.samples >= 2 && row.peakRssMiB > 0 && row.app.cpuMs > 0);
        assert(row.app.peakMemoryMiB > 0 && row.app.peakMemoryMiB <= row.peakCombinedMiB);
        assert.equal(row.redis, null);
        if (backend === 'postgres') {
          assert(row.postgres.cpuMs > 0 && row.app.cgroup !== row.postgres.cgroup);
          assert(row.postgres.peakMemoryMiB > 0 && row.postgres.peakMemoryMiB <= row.peakCombinedMiB);
          assert(row.peakCombinedMiB <= row.app.peakMemoryMiB + row.postgres.peakMemoryMiB + 0.002);
        } else {
          assert.equal(row.postgres, null);
          assert.equal(row.peakCombinedMiB, row.app.peakMemoryMiB);
        }
        assert.equal(row.cpuMsPerJob, (row.app.cpuMs + (row.postgres?.cpuMs ?? 0)) / jobs);
      }
    }
  }
  for (const kind of kinds) {
    for (const backend of backends) {
      const group = rows.filter(r => r.task === task && r.kind === kind && r.backend === backend);
      const values = key => group.map(row => row[key]).sort((a, b) => a - b);
      const median = key => values(key)[1];
      const rates = values('jobsPerSecond');
      result.push({ task, kind, backend, runs: group.length, jobsPerSecond: median('jobsPerSecond'),
        min: rates[0], max: rates.at(-1), cpuMsPerJob: median('cpuMsPerJob'),
        peakRssMiB: median('peakRssMiB'), peakCombinedMiB: median('peakCombinedMiB'),
        setupMs: median('setupMs'), preloadMs: median('preloadMs') });
    }
  }
}
console.log(JSON.stringify({
  trials: rows.length, jobs: rows.reduce((n, r) => n + r.verified, 0),
  reopenedJobs: rows.reduce((n, r) => n + (r.reopened ? r.verified : 0), 0),
  receipts: rows.reduce((n, r) => n + r.receipts, 0), result,
}, null, 2));
