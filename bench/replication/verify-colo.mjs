// Check each published value against a full primary checkpoint interval,
// confirmed termination, promotion, and two post-promotion reads of the heap.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function evidence(dir) {
  const read = file => readFileSync(join(dir, file), 'utf8').trim().split(/\r?\n/);
  return {
    events: read('events.jsonl').map(row => JSON.parse(row)), trace: read('primary.trace'),
    source: read('source.log'), witness: read('released.log'), recovered: read('standby.log'),
  };
}

export function verifyColo({events, trace, source, witness, recovered}) {
  const injected = events[0].event === 'injected';
  const comparison = injected && events.some(e => Object.hasOwn(e, 'requested'));
  const rounds = comparison ? 12 : 3;
  const times = [], periodic = [], requested = [];
  let cursor = 0, committed = 0, offset = 0, now = 0;
  function next(event) {
    const row = events[cursor++];
    assert.equal(row?.event, event);
    assert(Number.isSafeInteger(row.ms) && row.ms >= now);
    now = row.ms;
    return row;
  }
  for (let round = 1; round <= rounds; round++) {
    const command = injected && next('injected');
    const candidate = next(injected ? 'applied' : 'candidate');
    const release = next('released');
    if (injected) {
      assert.equal(candidate.value, command.value);
      assert.equal(release.value, command.value);
      assert.equal(source[round - 1].split(' ')[2], command.value);
      committed = round;
    } else {
      assert.equal(release.tick, candidate.tick);
      assert(Number.isSafeInteger(release.tick) && release.tick > committed);
      committed = release.tick;
    }
    for (const i of [candidate.traceLines, release.freezeLine, release.traceLines]) assert(Number.isSafeInteger(i));
    assert(offset <= candidate.traceLines && candidate.traceLines < release.freezeLine);
    assert(release.freezeLine < release.traceLines && release.traceLines <= trace.length);
    assert.equal(trace[release.freezeLine - 1], "colo_vm_state_change Change 'run' => 'stop'");
    assert.equal(trace[release.freezeLine], "colo_vm_state_change Change 'stop' => 'run'");
    offset = release.traceLines;
    const elapsed = release.ms - candidate.ms;
    if (comparison) {
      assert.equal(release.requested, [false, true, true, false][(round - 1) % 4]);
      assert(Number.isSafeInteger(release.waitUs) && release.waitUs > 0);
      assert(Math.abs(release.waitUs / 1000 - elapsed) < 100, 'inconsistent release timing');
      (release.requested ? requested : periodic).push(release.waitUs / 1000);
    }
    times.push(elapsed);
  }
  if (injected) {
    const pending = next('injected');
    assert.equal(next('applied').value, pending.value);
    assert.equal(source[rounds].split(' ')[2], pending.value);
    assert.equal(source.length,rounds + 1);
  }
  const fence = next('fenced');
  assert(fence.sourceGone === true && fence.signal === 'SIGKILL' && fence.sourcePid > 1);
  if (events[cursor]?.event === 'yank') next('yank');
  const promotion = next('promoted');
  assert(promotion.status.running === true && promotion.colo.mode === 'none' && promotion.colo['last-mode'] === 'secondary');
  next('observed');
  assert.equal(cursor, events.length);
  assert(source.length > committed);
  assert.equal(witness.length, committed);
  assert.deepEqual(witness, source.slice(0, committed));
  const values = [];
  let page, draft;
  for (const [i,line] of source.entries()) {
    const row = injected ? /^APPLIED ([a-f0-9-]{36}) ([0-9a-f]{32})$/.exec(line)
      : /^ACTIVE id=([a-f0-9-]{36}) value=(draft-[a-f0-9-]{36}) tick=(\d+) prev=([a-f0-9-]{36}) token=([a-f0-9-]{36})$/.exec(line);
    assert(row);
    page ??= row[1];
    assert.equal(row[1],page);
    if (!injected) {
      draft ??= row[2];
      assert.equal(row[2], draft);
      assert.equal(Number(row[3]), i + 1);
      assert.equal(row[4], values.at(-1) ?? page);
    }
    values.push(row.at(-1));
  }
  assert.equal(new Set(values).size, values.length);
  assert.equal(recovered.length, 2);
  let previous;
  for (const proof of recovered) {
    const [kind,id,field,heap,...extra] = proof.split(' ');
    assert.equal(extra.length,0);
    const history = (injected ? heap : field).split(',');
    if (injected) {
      assert.equal(kind,'PROOF');
      assert.equal(id,page);
      assert.equal(field,heap,'unsaved form and JS array disagree');
      assert(history.length <= source.length);
      assert.deepEqual(history, values.slice(0, history.length));
    } else {
      assert.equal(kind,'HISTORY');
      assert.equal(history.length,Number(id));
      if (previous) assert.equal(history.length,previous.length+1);
    }
    assert.deepEqual(history.slice(0,committed),values.slice(0,committed));
    if (previous) assert.deepEqual(history.slice(0,previous.length),previous);
    previous = history;
  }
  function stats(samples) {
    const sorted = samples.toSorted((a,b) => a-b);
    return { n: sorted.length, medianMs: (sorted[2] + sorted[3]) / 2, maxMs: sorted.at(-1) };
  }
  return { ...(comparison ? { periodic: stats(periodic), requested: stats(requested) } : {}),
    released:committed, lostReleased:0, observedOnPrimary:source.length,
    unacknowledged:source.length-committed, recoveredValues:previous.length,
    releaseWaitMs:times, fenceToPromotionMs:promotion.ms-fence.ms};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  for (const dir of process.argv.slice(2)) console.log(dir, verifyColo(evidence(dir)));
}
