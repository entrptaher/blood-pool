// Ported verbatim from /data/workspace/bp-bench/suite/mkmanifest.mjs.
// Build a manifest of the first N shards: node mkmanifest.mjs <shard-dir> <out-dir> <N> [prefix]
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [shardDir, outDir, nRaw, prefix = 'gharchive-enrich:2023-02-08-0'] = process.argv.slice(2);
const n = Number(nRaw);
if (!shardDir || !outDir || !n) {
  console.error('usage: mkmanifest.mjs <shard-dir> <out-dir> <N> [effect-key-prefix]');
  process.exit(2);
}

const shards = readdirSync(shardDir).filter((f) => f.startsWith('s')).sort().slice(0, n);
const jobs = shards.map((file, i) => {
  const path = resolve(shardDir, file);
  const bytes = readFileSync(path);
  return {
    job_id: `j${String(i + 1).padStart(6, '0')}`,
    workload: 'gharchive-enrich',
    input_uri: `file://${path}`,
    input_sha256: createHash('sha256').update(bytes).digest('hex'),
    effect_key: `${prefix}:${file}`,
    submit_ts_ns: 0,
    attempt_hint: 0,
  };
});

const out = resolve(outDir, `manifest-${jobs.length}.json`);
writeFileSync(out, JSON.stringify(jobs, null, 2) + '\n');
console.log(`${jobs.length} jobs -> ${out}`);
