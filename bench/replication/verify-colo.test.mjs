import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { evidence, verifyColo } from './verify-colo.mjs';
import { verify } from './verify.mjs';

const dir = name => fileURLToPath(new URL('./results/' + name, import.meta.url));
const read = (name, file) => readFileSync(dir(name) + '/' + file, 'utf8');

test('the validated checkpoint contains every released value despite speculative rollback', () => {
  const result = verify({
    run: JSON.parse(read('cross', 'run.json')), source: read('cross', 'source.log'),
    standby: read('cross', 'standby.log'), released: read('cross', 'released.log'),
  });
  assert.equal(result.lostReleasedTicks, 0);
  assert(result.speculativeRollbackTicks > 0);
});

for (const name of ['colo-local','colo-remote','challenge','challenge2','repeat','repeat2']) {
  test(name + ' has three verified release points and two post-promotion reads', () => {
    assert.equal(verifyColo(evidence(dir(name))).lostReleased, 0);
  });
}

for (const name of ['challenge', 'challenge2']) test(name + ' excludes the last unacknowledged input', () => {
  const data = evidence(dir(name));
  const result = verifyColo(data);
  assert.equal(result.released, 3);
  assert.equal(result.observedOnPrimary, 4);
  assert.equal(result.recoveredValues, 3);
  const fourth = data.source.at(-1).split(' ')[2];
  assert(!data.recovered.join('').includes(fourth));
});

test('rejects a missing confirmation, a stale trace, early promotion or falsified browser history', () => {
  const mutate = fn => {
    const proof = evidence(dir('challenge'));
    fn(proof);
    assert.throws(() => verifyColo(proof));
  };
  mutate(p => p.trace.splice(p.events[2].freezeLine, 1));
  mutate(p => p.events[1].traceLines = p.events[2].freezeLine);
  mutate(p => p.events.find(e => e.event === 'fenced').sourceGone = false);
  mutate(p => p.events.find(e => e.event === 'promoted').ms = 0);
  mutate(p => p.witness.push(p.source.at(-1)));
  mutate(p => p.recovered[0] = p.recovered[0].replaceAll(p.source[0].split(' ')[2], 'deleted'));
  mutate(p => p.recovered[1] = p.recovered[1].replace(p.source[1].split(' ')[2], 'changed'));
});

test('an interrupted promotion cannot count as a pass', () => {
  const data = evidence(dir('challenge'));
  data.events = read('aborted','events.jsonl').trim().split('\n').map(x => JSON.parse(x));
  assert.throws(() => verifyColo(data));
});

test('losing the backup blocks the next release', () => {
  const rows = read('unavailable','events.jsonl').trim().split('\n').map(x => JSON.parse(x));
  assert.deepEqual(rows.map(r => r.event), ['candidate','released','candidate','backupGone','withheld']);
  const [, release, candidate, loss, blocked] = rows;
  assert(candidate.tick > release.tick && loss.ms >= candidate.ms && blocked.ms > loss.ms);
  assert.equal(loss.signal,'SIGKILL');
  assert.equal(blocked.tick, candidate.tick);
  assert.equal(blocked.lastReleased,release.tick);
  const gate = read('unavailable','released.log').trim().split('\n');
  const source = read('unavailable','source.log').trim().split('\n');
  assert(source.length >= candidate.tick);
  assert.equal(gate.length, release.tick);
  assert.deepEqual(gate, source.slice(0,release.tick));
});

for (const name of ['latency-cross','latency-tls','latency-repeat']) {
  test(name + ' recovers all twelve responses in the alternating checkpoint trial', () => {
    const proof = evidence(dir(name));
    const result = verifyColo(proof);
    assert.equal(result.released, 12);
    assert.equal(result.recoveredValues, 12);
    assert.equal(result.periodic.n, 6);
    assert.equal(result.requested.n, 6);
    const release = proof.events[2];
    release.requested = true;
    assert.throws(() => verifyColo(proof));
    release.requested = false;
    release.waitUs = 100;
    assert.throws(() => verifyColo(proof));
  });
}

test('the live TLS trial withholds an applied input after the standby is killed', () => {
  const rows = read('latency-loss','events.jsonl').trim().split('\n').map(row => JSON.parse(row));
  assert.deepEqual(rows.map(r => r.event), ['injected','applied','released','injected','applied','backupGone','withheld']);
  const [first, applied, release, next, pending, loss, blocked] = rows;
  assert.equal(first.value, applied.value);
  assert.equal(first.value, release.value);
  assert.equal(next.value, pending.value);
  assert.equal(next.value, blocked.value);
  assert.notEqual(first.value, next.value);
  assert.equal(loss.signal,'SIGKILL');
  assert(pending.ms <= loss.ms && loss.ms <= blocked.ms);
  assert.match(blocked.reason, /withhold/);
  const source = read('latency-loss','source.log').trim().split('\n');
  assert.equal(source.length, 2);
  assert.equal(source[0].split(' ')[2], first.value);
  assert.equal(source[1].split(' ')[2], next.value);
  assert.equal(read('latency-loss','released.log').trim(), source[0]);
});

test('the independent controller fences the armed primary before takeover', () => {
  const rows = read('supervised','controller.jsonl').trim().split('\n').map(row => JSON.parse(row));
  const [armed, suspected, fenced, recovered] = rows;
  assert.deepEqual(rows.map(row => row.event), ['armed','suspected','fenced','recovered']);
  assert(rows.every((row, i) => Number.isSafeInteger(row.ms) && (!i || row.ms >= rows[i - 1].ms)));
  const { pair } = armed;
  assert.notEqual(pair.primary.boot, pair.secondary.boot);
  assert.equal(suspected.observed.status, 'stopped');
  assert.deepEqual(fenced.proof.pair, pair);
  assert.equal(fenced.proof.sourcePid, pair.primary.pid);
  assert.equal(fenced.proof.sourceGone, true);
  assert.equal(fenced.proof.signal, 'SIGKILL');
  assert.equal(recovered.run, pair.run);
  const data = evidence(dir('supervised'));
  const death = data.events.find(row => row.event === 'fenced');
  assert.equal(death.sourcePid, pair.primary.pid);
  assert.equal(death.run, pair.run);
  assert.equal(verifyColo(data).released, 12);
});
