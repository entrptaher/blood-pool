// One offline Chromium checkpoint per directory. Check a controller's evidence,
// not the contents of a deleted RAM image or effects outside this serial gate.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const heartbeat = new RegExp(
  `(?:^|")ACTIVE id=(${uuid}) value=(draft-${uuid}) tick=([1-9][0-9]*) prev=(${uuid}) token=(${uuid})(?="|$)`,
);

function parse(log, name) {
  const rows = [];
  for (const line of log.split(/\r?\n/)) {
    if (!line.trim() || (name !== 'released' && !line.includes('ACTIVE'))) continue;
    const match = line.match(heartbeat);
    assert(match && line.split('ACTIVE').length === 2, `malformed ${name} heartbeat`);
    const [, id, value, tick, prev, token] = match;
    rows.push({ id, value, tick: Number(tick), prev, token });
  }
  assert(rows.length, `empty ${name} stream`);
  return rows;
}

function checkChain(rows, name) {
  const { id, value } = rows[0];
  let previous = id;
  const seen = new Set([id, value.slice('draft-'.length)]);
  for (const [i, row] of rows.entries()) {
    assert.equal(row.tick, i + 1, `${name} tick gap or replay`);
    assert(row.id === id && row.value === value, `${name} changed page or draft`);
    assert.equal(row.prev, previous, `${name} lost prior token at tick ${row.tick}`);
    assert(!seen.has(row.token), `${name} reused a token at tick ${row.tick}`);
    seen.add(row.token);
    previous = row.token;
  }
}

export function verify({ run, source, released, standby }) {
  for (const host of [run.source, run.standby]) assert.match(host, /^\S+$/);
  assert.notEqual(run.source, run.standby, 'same host');
  assert(Number.isSafeInteger(run.sourcePid) && run.sourcePid > 1, 'invalid source PID');
  assert.equal(run.signal, 'SIGKILL');
  assert.equal(run.sourceGone, true, 'source not confirmed gone');
  assert.equal(run.migration, 'completed');
  assert.equal(run.before, 'paused');
  assert.equal(run.after, 'running');
  assert.match(run.sourceSha256, /^[0-9a-f]{64}$/);
  assert.equal(run.standbySha256, run.sourceSha256, 'replica hash mismatch');
  let prior = 1;
  for (const event of ['checkpoint', 'replicated', 'released', 'killed', 'fenced', 'resumed']) {
    const ms = run.at?.[event];
    assert(Number.isSafeInteger(ms) && ms >= prior, `missing or out-of-order ${event}`);
    prior = ms;
  }

  const original = parse(source, 'source');
  const visible = parse(released, 'released');
  const recovered = parse(standby, 'standby');
  checkChain(original, 'source');
  const n = run.checkpointTick;
  assert.equal(visible.length, n, 'gate did not release exactly the checkpoint prefix');
  assert(original.length > n, 'source did not advance past checkpoint');
  assert.deepEqual(visible, original.slice(0, n), 'released stream differs from source prefix');
  assert(recovered.length >= 2, 'need two resumed ticks to demonstrate progress');
  checkChain([...visible, ...recovered], 'recovered');

  // Checking the last pointer alone would miss loss of older JS heap entries.
  // The first history emitted after promotion has to contain the whole prefix.
  const first = standby.split(/\r?\n/).find(line => line.includes('HISTORY'));
  assert(first, 'missing standby history');
  const preceding = standby.slice(0, standby.indexOf(first));
  assert.equal(preceding.split('ACTIVE').length - 1, 1, 'history must follow the first resumed heartbeat');
  const history = /(?:^|")HISTORY ([1-9][0-9]*) ([a-f0-9,-]+)(?="|$)/.exec(first);
  assert(history && Number(history[1]) === n + 1, 'invalid first standby history');
  assert.deepEqual(history[2].split(','), [...visible, recovered[0]].map(row => row.token),
    'standby JS history differs from committed tokens');

  return {
    releasedTicks: n, verifiedHistoryTokens: n + 1, lostReleasedTicks: 0, lastSourceTick: original.at(-1).tick,
    firstResumedTick: recovered[0].tick, lastResumedTick: recovered.at(-1).tick,
    speculativeRollbackTicks: original.length - n,
    matchingSpeculativeTokens: recovered.filter(row => row.token === original[row.tick - 1]?.token).length,
    checkpointToReleaseMs: run.at.released - run.at.checkpoint,
    killToResumeMs: run.at.resumed - run.at.killed,
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const dir = process.argv[2];
  assert(dir, 'Usage: node bench/replication/verify.mjs DIR');
  const read = file => readFileSync(join(dir, file), 'utf8');
  const result = verify({
    run: JSON.parse(read('run.json')), source: read('source.log'),
    released: read('released.log'), standby: read('standby.log'),
  });
  console.log(JSON.stringify(result, null, 2));
}
