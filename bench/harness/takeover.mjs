// Ported verbatim from /data/workspace/bp-bench/suite/takeover.mjs.
// Helpers for the split-brain cells.
//   node takeover.mjs held <port>             print the effect key the receiver is holding, if any
//   node takeover.mjs job <out-dir> <key>     print the job id that owns that effect key
//   node takeover.mjs claims <out-dir> <job>  print how many attempts-ledger rows mention that job
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [cmd, a, b] = process.argv.slice(2);

const rows = (path) =>
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean)
    : [];

if (cmd === 'held') {
  const res = await fetch(`http://127.0.0.1:${a}/stats`);
  const stats = await res.json();
  if (stats.hold?.holding && stats.hold.key) console.log(stats.hold.key);
} else if (cmd === 'job') {
  const row = rows(join(a, 'submissions.jsonl')).find((r) => r.effect_key === b);
  if (row) console.log(row.job_id);
} else if (cmd === 'claims') {
  const claims = rows(join(a, 'attempts.jsonl')).filter(
    (r) => r.job_id === b && /claim/i.test(String(r.phase ?? '')),
  );
  console.log(claims.length);
} else {
  console.error('usage: takeover.mjs held <port> | job <out-dir> <key> | claims <out-dir> <job>');
  process.exit(2);
}
