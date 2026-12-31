import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function load(name) {
  const read = file => readFileSync(new URL('../results/' + name + '/' + file, import.meta.url), 'utf8').trim().split('\n');
  const json = file => read(file).map(row => JSON.parse(row));
  return { site: json('site.jsonl'), control: json('events.jsonl'), trace: read('primary.trace') };
}

function verify({ site, control, trace }, cut) {
  for (const rows of [site, control]) {
    assert(rows.every(({ ms }, i) => Number.isSafeInteger(ms) && (!i || ms >= rows[i-1].ms)));
  }
  assert.deepEqual(site.map(x => x.event), ['page','connected', ...Array(4).fill(['sent','received']).flat()]);
  assert.equal(site[1].protocol, 'TLSv1.3');
  const page = site[3].page;
  assert.match(page, /^\d+(-\d+){3}$/);
  const history = [];
  for (let i = 2; i < site.length; i += 2) {
    const { nonce } = site[i];
    assert.match(nonce, /^[a-f0-9-]{36}$/);
    assert(!history.includes(nonce));
    history.push(nonce);
    const reply = site[i+1];
    assert.equal(reply.page, page);
    assert.equal(reply.draft, 'draft-' + page);
    assert.deepEqual(reply.historyList, history);
  }
  const cycles = control.filter(row => row.event === 'confirmed');
  assert.deepEqual(control.map(x => x.event), ['established', ...cycles.map(x => x.event),
    ...(cut ? ['withheld'] : []), 'fenced','promoted','verified']);
  assert(control[0].ms <= site[2].ms);
  for (const i of [2, 4]) assert(cycles.some(c => site[i].ms <= c.ms && c.ms <= site[i+1].ms));
  let last = 0;
  for (const { observed, freeze, lines } of cycles) {
    assert(last <= observed && observed < freeze && freeze < lines && lines <= trace.length);
    assert.equal(trace[freeze-1], "colo_vm_state_change Change 'run' => 'stop'");
    assert.equal(trace[freeze], "colo_vm_state_change Change 'stop' => 'run'");
    last = lines;
  }
  const [death, promotion, end] = control.slice(-3);
  assert.equal(death.signal, 'SIGKILL');
  assert(site[5].ms <= death.ms && promotion.ms <= site[7].ms && site[9].ms <= end.ms);
  if (cut) {
    const dropped = control.at(-4);
    assert(site[6].ms <= dropped.ms && dropped.payloadBytes > 100);
    assert(promotion.ms - death.ms >= 3000);
  } else assert(death.ms <= site[6].ms && site[6].ms <= promotion.ms);
  return site[7].ms - death.ms;
}

for (const name of ['wss', 'wss-cut', 'wss-remote', 'wss-remote-repeat']) {
  test(name + ' retains a single secure WebSocket, page, draft and message history through SIGKILL', t => {
    const proof = load(name);
    const ms = verify(proof, name !== 'wss');
    if (name.startsWith('wss-remote')) {
      const standby = readFileSync(new URL('../results/' + name + '/standby.jsonl', import.meta.url), 'utf8')
        .trim().split('\n').map(row => JSON.parse(row));
      assert.deepEqual(standby.map(x => x.event), ['receivedFence', 'active']);
      assert(standby[0].ms <= standby[1].ms);
      assert.equal(proof.control.at(-4).nonce, proof.site[6].nonce);
      assert(proof.control.some(c => c.frames > 1));
    }
    t.diagnostic('From confirmed exit to third response: ' + ms + ' ms');
  });
}

test('reject a reconnect, missed checkpoint, changed tab, early reply or replay', () => {
  for (const mutate of [
    p => p.site.splice(7, 0, p.site[1]),
    p => p.trace.splice(p.control[1].freeze - 1, 1),
    p => p.site[7].page = 'another',
    p => p.site[7].ms = p.control.at(-3).ms,
    p => p.site[9].historyList.pop(),
  ]) {
    const proof = load('wss-cut');
    mutate(proof);
    assert.throws(() => verify(proof, true));
  }
});
