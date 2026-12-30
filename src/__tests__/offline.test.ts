import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { createRuntime } from '../index.js';
import { createPool } from '../db/pool.js';
import { testCore, value } from '../core/__tests__/helpers.js';

const core = await testCore();
const real = process.env.BP_TEST_OLOSTEP_BIN;

test(`offline queue through ${real ? 'real guest' : 'protocol fixture'} saves output, resumes and rejects failures`, async t => {
  const root = mkdtempSync(join(tmpdir(), 'bp-offline-'));
  const adaptersDir = join(root, 'adapters');
  const fixture = join(root, 'fixture');
  // Only fixed, local test programs may use this fixture. No production path uses it.
  if (!real) writeFileSync(fixture, `#!/bin/sh
IFS= read -r header
if [ "$header" = 'set -eu' ]; then cat >/dev/null; echo true; exit; fi
{ printf '%s\\n' "$header"; cat; } | /bin/sh
`, { mode: 0o700 });
  for (const [name, command] of Object.entries({
    literal: ['/bin/cat'], exits: ['/bin/sh', '-c', 'exit 9'], broken: ['/bin/echo', 'bad json'],
  })) {
    const folder = join(adaptersDir, name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify({
      name, command, version: '1', runtime: 'olostep', trust: 'trusted', resources: { timeout_ms: 10000 },
      stop: { signal: 'SIGTERM', grace_ms: 100 }, egress: [], destinations: {},
    }));
  }
  const rt = createRuntime({
    adaptersDir, concurrency: 1, pool: createPool(core.url), workRoot: join(root, 'work'),
    olostepBinary: real ?? fixture,
  });
  t.after(async () => {
    await rt.stop();
    rmSync(root, { recursive: true, force: true });
  });

  // A previous worker saved the checkpoint and then died. Running the command again would exit 9.
  const old = await core.start({ adapter: 'exits' });
  value(await core.store.stepStart(old, { ordinal: 0, name: 'offline' }));
  value(await core.store.stepComplete(old, 0, { saved: true }));
  await core.sql("update bp_jobs set lease_until=now() - interval '1 second'");
  const payload = { body: "O'Brien $(echo replaced)\nBP_PAYLOAD\n`id`" };
  const ok = await core.submit({ adapter: 'literal', payload });
  const failed = await core.submit({ adapter: 'exits', max_attempts: 2 });
  const broken = await core.submit({ adapter: 'broken', max_attempts: 1 });
  await rt.start();
  const deadline = Date.now() + 30000;
  while ((await core.job(broken.job_id)).state !== 'failed' || (await core.job(failed.job_id)).state !== 'failed') {
    assert.ok(Date.now() < deadline, 'waiting for terminal states');
    await sleep(50);
  }
  assert.deepEqual((await core.job(old.job.job_id)).result, { saved: true });
  assert.deepEqual((await core.job(ok.job_id)).result, payload);
  assert.equal((await core.store.listSteps(ok.job_id)).length, 1);
  assert.equal((await core.job(failed.job_id)).attempts, 2);
  assert.match((await core.job(failed.job_id)).terminal_reason!, /exit 9/);
  assert.match((await core.job(broken.job_id)).terminal_reason!, /UTF-8 JSON/);
});
