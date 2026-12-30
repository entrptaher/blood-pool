// Effect receiver: stands in for an external side-effecting destination.
// Two modes: `dedupe` (idempotent on effect_key) and `no-dedupe` (accepts everything).
// BP_LOSE_ACK_EVERY=n drops the acknowledgement of every n-th accepted effect after the effect
// is durably recorded, which is the "lost acknowledgement" case.
// BP_HOLD_WHEN=before|after holds the first effect request until POST /release, which is how the
// split-brain cells keep a worker alive inside its request while another worker takes the job.
// Ported from /data/workspace/bp-bench/suite/receiver.mjs. The only change is the fallback output
// directory, so a receiver started by hand can never write into the reference suite's results.
import http from 'node:http';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const port = Number(process.env.BP_RECEIVER_PORT || 8099);
const out = process.env.BP_OUT || '/tmp/bp-bench-receiver';
const mode = process.env.BP_RECEIVER_MODE || 'dedupe';
const loseEvery = Number(process.env.BP_LOSE_ACK_EVERY || 0);

// Split-brain support: the first effect request is held until POST /release.
//   BP_HOLD_WHEN=after  the effect is recorded, only the response is withheld
//   BP_HOLD_WHEN=before the request is not processed at all until it is released
const holdWhen = process.env.BP_HOLD_WHEN || '';
const holdMs = Number(process.env.BP_HOLD_MS || 240000);
const hold = { armed: holdWhen === 'before' || holdWhen === 'after', when: holdWhen, holding: false, key: null, job_id: null, released: false, held_at: null };
let releaseGate = null;
function gate() {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (releaseGate) {
        releaseGate = null;
        resolve('timeout');
      }
    }, holdMs);
    releaseGate = () => {
      clearTimeout(timer);
      releaseGate = null;
      resolve('released');
    };
  });
}

mkdirSync(out, { recursive: true });
const attemptsPath = join(out, 'receiver-attempts.jsonl');
const acceptedPath = join(out, 'accepted.jsonl');

const seen = new Map(); // effect_key -> first seq
const counts = new Map(); // effect_key -> number of accepted effects
const digests = new Map(); // effect_key -> digest of the first accepted effect
let accepted = 0;

function load() {
  seen.clear();
  counts.clear();
  digests.clear();
  accepted = 0;
  if (!existsSync(acceptedPath)) return;
  for (const line of readFileSync(acceptedPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    accepted += 1;
    counts.set(row.effect_key, (counts.get(row.effect_key) || 0) + 1);
    if (!seen.has(row.effect_key)) {
      seen.set(row.effect_key, row.seq);
      digests.set(row.effect_key, row.digest);
    }
  }
}
load();

const append = (path, row) => appendFileSync(path, JSON.stringify(row) + '\n');

function readBody(req) {
  return new Promise((resolve) => {
    let buf = '';
    req.on('data', (c) => (buf += c));
    req.on('end', () => resolve(buf));
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');

  if (req.method === 'POST' && url.pathname === '/reset') {
    writeFileSync(acceptedPath, '');
    writeFileSync(attemptsPath, '');
    load();
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{"status":"reset"}');
  }

  if (req.method === 'GET' && url.pathname === '/stats') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ mode, accepted, unique: seen.size, loseEvery, hold }));
  }

  if (req.method === 'POST' && url.pathname === '/release') {
    hold.released = true;
    if (releaseGate) releaseGate();
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{"status":"released"}');
  }

  // Reconciliation: has an effect for this key already landed? A worker that lost the
  // acknowledgement is expected to ask this before deciding to resend.
  if (req.method === 'GET' && url.pathname === '/effect') {
    const key = url.searchParams.get('key') || '';
    const found = seen.has(key);
    append(attemptsPath, { ts: Date.now(), effect_key: key, outcome: found ? 'query_found' : 'query_missing' });
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(
      JSON.stringify({
        found,
        seq: found ? seen.get(key) : null,
        count: counts.get(key) || 0,
        digest: found ? digests.get(key) : null,
      }),
    );
  }

  if (req.method === 'POST' && url.pathname === '/effect') {
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end('{"error":"bad json"}');
    }
    const { effect_key: key, job_id: jobId, canonical } = body || {};
    if (typeof key !== 'string' || typeof canonical !== 'string') {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end('{"error":"effect_key and canonical are required"}');
    }
    const digest = createHash('sha256').update(canonical, 'utf8').digest('hex');

    if (hold.armed && !hold.released && !hold.holding && hold.when === 'before') {
      hold.holding = true;
      hold.key = key;
      hold.job_id = jobId;
      hold.held_at = Date.now();
      append(attemptsPath, { ts: hold.held_at, effect_key: key, job_id: jobId, outcome: 'hold_start', when: 'before' });
      await gate();
      hold.holding = false;
      hold.released = true;
    }

    const at = Date.now();

    if (mode === 'dedupe' && seen.has(key)) {
      append(attemptsPath, { ts: at, effect_key: key, job_id: jobId, outcome: 'duplicate', seq: seen.get(key) });
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ status: 'duplicate', digest, seq: seen.get(key) }));
    }

    accepted += 1;
    const seq = accepted;
    if (!seen.has(key)) {
      seen.set(key, seq);
      digests.set(key, digest);
    }
    counts.set(key, (counts.get(key) || 0) + 1);
    append(acceptedPath, { ts: at, seq, effect_key: key, job_id: jobId, digest });
    const lost = loseEvery > 0 && seq % loseEvery === 0;
    append(attemptsPath, { ts: at, effect_key: key, job_id: jobId, outcome: lost ? 'ack_dropped' : 'accepted', seq });

    if (lost) return req.socket.destroy(); // effect recorded, acknowledgement never arrives

    if (hold.armed && !hold.released && !hold.holding && hold.when === 'after') {
      hold.holding = true;
      hold.key = key;
      hold.job_id = jobId;
      hold.held_at = Date.now();
      append(attemptsPath, { ts: hold.held_at, effect_key: key, job_id: jobId, outcome: 'hold_start', when: 'after' });
      await gate();
      hold.holding = false;
      hold.released = true;
    }

    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ status: 'accepted', digest, seq }));
  }

  res.writeHead(404, { 'content-type': 'application/json' });
  res.end('{"error":"not found"}');
});

// a held response can outlive Node's default request timeout
if (hold.armed) {
  server.requestTimeout = 0;
  server.headersTimeout = 0;
}

server.listen(port, '127.0.0.1', () => {
  console.log(`receiver mode=${mode} out=${out} loseEvery=${loseEvery} port=${port}`);
});