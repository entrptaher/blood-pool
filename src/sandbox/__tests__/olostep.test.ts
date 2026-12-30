import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOlostepSandbox, validateOffline } from '../olostep.js';
import { createSandbox } from '../index.js';
import { manifest, makePlan } from './helpers.js';

const offline = { ...manifest(), runtime: 'olostep' as const, trust: 'trusted' as const,
  resources: { timeout_ms: 9000 }, command: ['/bin/cat'] };

test('offline jobs cannot claim SDK, mixed trust or configurable kernel limits', async t => {
  assert.equal(validateOffline(offline), offline);
  for (const change of [{ runtime: undefined }, { trust: 'untrusted' }, { egress: ['example.com'] },
    { destinations: { receiver: {} } }, { resources: { timeout_ms: 5000, pids: 15 } },
    { resources: { timeout_ms: 5000, memory_bytes: 134217728 } }]) {
    assert.throws(() => validateOffline({ ...offline, ...change }), /Olostep/);
  }
  assert.throws(() => createOlostepSandbox('relative'), /absolute/);
  const vm = createOlostepSandbox('/no/such/blood-sandbox');
  await assert.rejects(vm.probe(), /ENOENT/);
});

test('literal JSON input, clean environment and rejected malformed output', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'bp-vm-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // This fixture tests the CLI protocol only. It provides no isolation.
  const binary = join(dir, 'fixture');
  writeFileSync(binary, `#!/bin/sh
test "$1:$2:$3" = shell:--languages:none || exit 61
test -z "$DATABASE_URL" || exit 62
IFS= read -r first
case "$first" in
  "set -eu") cat >/dev/null; echo true ;;
  *) { printf '%s\\n' "$first"; cat; } | /bin/sh ;;
esac
`, { mode: 0o700 });
  const vm = createOlostepSandbox(binary);
  const caps = await vm.probe();
  assert.equal(caps.cgroup_memory, false);
  const payload = { text: "it's a $HOME $(echo changed)\nBP_PAYLOAD\n" };
  const plan = await makePlan(t, offline, payload);
  const exit = await (await vm.launch(plan)).wait();
  assert.equal(exit.code, 0);
  assert.deepEqual(exit.output, payload);
  const bad = await vm.launch({ ...plan, manifest: { ...offline, command: ['/bin/echo','oops'] } });
  await assert.rejects(bad.wait(), /UTF-8 JSON/);
  const timed = await vm.launch({ ...plan, manifest: { ...offline, command: ['/bin/sleep','1'], resources: {timeout_ms: 30} } });
  assert.equal((await timed.wait()).timedOut, true);
  await assert.rejects(createSandbox({ capabilities: caps }).launch(plan), /Olostep|offline VM|missing required boundary/);
});
