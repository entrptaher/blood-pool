// Ported verbatim from /data/workspace/bp-bench/suite/checker.mjs. This file defines the verdicts, so it is not edited.
// Verify one benchmark cell against the four ledgers.
// usage: node checker.mjs --cell <dir> --manifest <manifest.json> --mode <dedupe|no-dedupe>
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const { cell, manifest: manifestPath, mode = 'dedupe' } = args;
if (!cell || !manifestPath) {
  console.error('usage: checker.mjs --cell <dir> --manifest <path> [--mode dedupe|no-dedupe]');
  process.exit(2);
}

const readJsonl = (path) => {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
};

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const submissions = readJsonl(join(cell, 'submissions.jsonl'));
const attempts = readJsonl(join(cell, 'attempts.jsonl'));
const outputs = readJsonl(join(cell, 'outputs.jsonl'));
const accepted = readJsonl(join(cell, 'accepted.jsonl'));
const receiverAttempts = readJsonl(join(cell, 'receiver-attempts.jsonl'));

const byJob = new Map(manifest.map((j) => [j.job_id, j]));
const keyToJob = new Map(manifest.map((j) => [j.effect_key, j.job_id]));
const submitted = new Set(submissions.map((s) => s.job_id));
const outByJob = new Map();
for (const o of outputs) outByJob.set(o.job_id, o);

const acceptedByKey = new Map();
for (const a of accepted) {
  if (!acceptedByKey.has(a.effect_key)) acceptedByKey.set(a.effect_key, []);
  acceptedByKey.get(a.effect_key).push(a);
}

const states = {};
for (const j of manifest) {
  const s = outByJob.get(j.job_id)?.state ?? 'absent';
  states[s] = (states[s] || 0) + 1;
}

const violations = [];
const add = (code, detail) => violations.push({ code, detail });

const lostAtSubmit = manifest.filter((j) => !submitted.has(j.job_id)).map((j) => j.job_id);
if (lostAtSubmit.length) add('lost_at_submit', lostAtSubmit.slice(0, 20).join(','));

const absent = manifest.filter((j) => !outByJob.has(j.job_id)).map((j) => j.job_id);
if (absent.length) add('no_terminal_state', absent.slice(0, 20).join(','));

const stalled = manifest
  .filter((j) => ['pending', 'running'].includes(outByJob.get(j.job_id)?.state))
  .map((j) => j.job_id);
if (stalled.length) add('stalled', stalled.slice(0, 20).join(','));

const unknownEffects = accepted.filter((a) => !keyToJob.has(a.effect_key)).map((a) => a.effect_key);
if (unknownEffects.length) add('effect_for_unknown_job', [...new Set(unknownEffects)].slice(0, 20).join(','));

const dupKeys = [...acceptedByKey.entries()].filter(([, rows]) => rows.length > 1).map(([k]) => k);
const dupJobs = dupKeys.map((k) => keyToJob.get(k)).filter(Boolean);

const silentDup = dupJobs.filter((id) => outByJob.get(id)?.state === 'completed');
if (silentDup.length) add('duplicate_effect_marked_completed', silentDup.slice(0, 20).join(','));

const completedNoEffect = manifest
  .filter((j) => outByJob.get(j.job_id)?.state === 'completed' && !acceptedByKey.has(j.effect_key))
  .map((j) => j.job_id);
if (completedNoEffect.length) add('completed_without_effect', completedNoEffect.slice(0, 20).join(','));

const digestMismatch = manifest
  .filter((j) => {
    const out = outByJob.get(j.job_id);
    const rows = acceptedByKey.get(j.effect_key);
    return out?.digest && rows?.length && rows[0].digest !== out.digest;
  })
  .map((j) => j.job_id);
if (digestMismatch.length) add('digest_mismatch', digestMismatch.slice(0, 20).join(','));

// An effect that landed for a job nobody ended up owning: the work happened but the job was
// dropped, failed or left pending.
const orphans = manifest
  .filter((j) => {
    const rows = acceptedByKey.get(j.effect_key);
    const state = outByJob.get(j.job_id)?.state;
    return rows?.length && !['completed', 'held'].includes(state);
  })
  .map((j) => j.job_id);
if (orphans.length) add('orphan_effect', orphans.slice(0, 20).join(','));

const report = {
  cell,
  mode,
  jobs: manifest.length,
  states,
  accepted_effects: accepted.length,
  unique_effect_keys: acceptedByKey.size,
  duplicate_effect_keys: dupKeys.length,
  receiver: {
    accepted: receiverAttempts.filter((r) => r.outcome === 'accepted').length,
    duplicate: receiverAttempts.filter((r) => r.outcome === 'duplicate').length,
    ack_dropped: receiverAttempts.filter((r) => r.outcome === 'ack_dropped').length,
    query_found: receiverAttempts.filter((r) => r.outcome === 'query_found').length,
    query_missing: receiverAttempts.filter((r) => r.outcome === 'query_missing').length,
  },
  worker_attempts: attempts.length,
  held: manifest.filter((j) => outByJob.get(j.job_id)?.state === 'held').length,
  violations,
  verdict: violations.length === 0 ? 'PASS' : 'FAIL',
};

writeFileSync(join(cell, 'check.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
process.exit(violations.length === 0 ? 0 : 1);
