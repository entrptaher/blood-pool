import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verify } from './verify.mjs';

const [id, draft, a, b, c, d, e] = Array.from({ length: 7 }, () => randomUUID());
const line = (tick, prev, token) =>
  `ACTIVE id=${id} value=draft-${draft} tick=${tick} prev=${prev} token=${token}`;
const released = line(1, id, a) + '\n' + line(2, a, b) + '\n';
const standby = line(3, b, d) + `\n[INFO:CONSOLE:11] "HISTORY 3 ${a},${b},${d}", source: file:///proof.html (11)\n`
  + line(4, d, e) + '\n';
const source = 'Guest booted\r\n' + (released + line(3, b, c)).split('\n')
  .map(s => `[143:143:1230/170845.438527:INFO:CONSOLE:6] "${s}", source: file:///proof.html (6)`).join('\r\n');
const run = {
  source: 'a', standby: 'b', sourcePid: 123, signal: 'SIGKILL', sourceGone: true,
  migration: 'completed', before: 'paused', after: 'running', checkpointTick: 2,
  sourceSha256: 'a'.repeat(64), standbySha256: 'a'.repeat(64),
  at: { checkpoint: 1, replicated: 10, released: 10, killed: 12, fenced: 13, resumed: 14 },
};
const evidence = { run, source, released, standby };

test('accepts an exact committed prefix followed by a linked, live standby', () => {
  assert.deepEqual(verify(evidence), {
    releasedTicks: 2, verifiedHistoryTokens: 3, lostReleasedTicks: 0, lastSourceTick: 3, firstResumedTick: 3,
    lastResumedTick: 4, speculativeRollbackTicks: 1, matchingSpeculativeTokens: 0,
    checkpointToReleaseMs: 9, killToResumeMs: 2,
  });
});

test('rejects missing or malformed records, over-release, replay and branch substitution', () => {
  for (const change of [
    { source: '' }, { source: released }, { released: '' }, { standby: line(3, b, d) },
    { source: source.replace('tick=2', 'tick=3') }, { standby: standby.replace('tick=3', 'tick=2') },
    { standby: standby.replaceAll(draft, randomUUID()) }, { standby: standby.replaceAll(id, randomUUID()) },
    { standby: standby.split('\n').reverse().join('\n') },
    { standby: standby.replace('HISTORY', 'IGNORED') }, { standby: standby.replace(a, c) },
    { standby: standby.replace('HISTORY 3', 'HISTORY 4') },
    { standby: standby.replace(',' + d, ',' + c) },
    { standby: standby.replace(b, c) }, { standby: standby.replaceAll(d, a) },
    { released: released.replace(b, c) }, { released: released + line(3, b, c) },
    { source: source + '\nACTIVE id=bad' }, { released: released + 'unexpected output' },
    { released: 'FAKE' + released }, { standby: 'HISTORY 3 ' + [a,b,d].join(',') + '\n' + standby },
  ]) assert.throws(() => verify({ ...evidence, ...change }));
});

test('requires matching replica evidence, actual termination and ordered promotion', () => {
  for (const change of [
    { signal: 'SIGTERM' }, { sourceGone: false }, { before: 'running' }, { after: 'paused' },
    { migration: 'active' }, { standbySha256: 'b'.repeat(64) }, { source: 'b' },
    { at: { ...run.at, released: 9 } }, { at: { ...run.at, resumed: 12 } }, { at: {} },
  ]) assert.throws(() => verify({ ...evidence, run: { ...run, ...change } }));
});
