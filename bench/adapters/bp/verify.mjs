// Read-only evidence check. Leave every cell and checker verdict untouched.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
const read = (...parts) => readFileSync(join(root, ...parts), 'utf8');
const lines = (...parts) => read(...parts).trimEnd().split('\n').filter(Boolean);
const ledger = (cell, name) => lines(cell, name + '.jsonl').map(line => JSON.parse(line));
const sha = data => createHash('sha256').update(data).digest('hex');
const manifest = JSON.parse(readFileSync(JSON.parse(read('run.json')).manifest, 'utf8'));

// Recompute expected digests directly from the 60 source shards, independently
// of the worker and receiver, including results whose job is held.
const expected = new Map();
for (const job of manifest) {
  const bytes = readFileSync(new URL(job.input_uri));
  assert.equal(sha(bytes), job.input_sha256);
  const events = bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line));
  const groups = Object.groupBy(events.filter(e => typeof e.type === 'string'), e => e.type);
  const types = Object.keys(groups).map(type => Buffer.from(type)).sort(Buffer.compare);
  const summary = [`total=${events.length}`, ...types.map(t => `${t}=${groups[t].length}`)];
  expected.set(job.job_id, { digest: sha(summary.join(';') + ';'), key: job.effect_key });
}

const cells = lines('summary.tsv').slice(1).map(line => line.split('\t')[2]);
assert.equal(new Set(cells).size, 16);
console.log('cell\tclaims\tverified_receiver_digests\tverified_completed_digests\tworker_exit\ttakeover_owners\tstale_worker');
for (const cell of cells) {
  const submissions = ledger(cell, 'submissions');
  const attempts = ledger(cell, 'attempts');
  const accepted = ledger(cell, 'accepted');
  const outputs = ledger(cell, 'outputs');
  assert.equal(submissions.length, expected.size);
  assert.equal(outputs.length, expected.size);
  for (const row of submissions) assert.equal(row.effect_key, expected.get(row.job_id).key);
  for (const row of accepted) {
    assert.equal(row.effect_key, expected.get(row.job_id).key);
    assert.equal(row.digest, expected.get(row.job_id).digest);
  }
  const completed = outputs.filter(row => row.state === 'completed');
  for (const row of completed) assert.equal(row.digest, expected.get(row.job_id).digest);
  let exit = '-', owners = '-', stale = '-';
  if (cell.includes('-takeover-')) {
    const take = JSON.parse(read(cell, 'takeover.json'));
    const claims = attempts.filter(a => a.job_id === take.held_job && a.phase === 'claim');
    owners = claims.map(a => `${a.worker}/${a.generation}`).join(',') || '-';
    stale = read(cell, 'worker-a.log').includes('fenced_out') ? 'fenced_out' : 'unobserved';
    if (take.status === 'ok') {
      assert.ok(take.worker_frozen && take.takeover_observed);
      assert.ok(new Set(claims.map(a => a.worker)).size >= 2);
      assert.ok(claims[1].generation > claims[0].generation);
    }
  } else {
    exit = read(cell, 'worker.log').match(/worker fault='[^']*' exit=(\d+)/)?.[1];
    assert.equal(exit, /-clean-|-lostack-/.test(cell) ? '0' : '137');
  }
  console.log([cell, attempts.length, accepted.length, completed.length, exit, owners, stale].join('\t'));
}
