import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { assertIsolation, createSandbox, IsolationUnavailableError, ManifestError, validateManifest, type Boundary } from '../index.js';
import { ALL_CAPS, hostReport, makePlan, manifest } from './helpers.js';

const refusedFor = (b: Boundary) => (err: unknown) => {
  assert.ok(err instanceof IsolationUnavailableError, String(err));
  assert.deepEqual(err.missing, [b]);
  assert.ok(err.message.includes(b));
  return true;
};

test('untrusted launch is refused when any required boundary is missing', async (t) => {
  const plan = await makePlan(t, manifest());
  for (const b of ['filesystem', 'network', 'egress_allowlist', 'cgroup_memory', 'cgroup_pids', 'pid'] as Boundary[]) {
    const sb = createSandbox({ capabilities: { ...ALL_CAPS, [b]: false } });
    await assert.rejects(sb.launch(plan), refusedFor(b));
  }
  assert.deepEqual(readdirSync(plan.workDir), []);
});

test('degraded isolation waives only pid', async (t) => {
  const plan = await makePlan(t, manifest());
  assert.doesNotThrow(() => assertIsolation(manifest(), { ...ALL_CAPS, pid: false }, true));
  const sb = createSandbox({ capabilities: { ...ALL_CAPS, pid: false, network: false }, allowDegradedIsolation: true });
  await assert.rejects(sb.launch(plan), refusedFor('network'));
});

test('trusted launch requires filesystem and cgroup_memory only', async (t) => {
  const m = manifest({ trust: 'trusted' });
  const plan = await makePlan(t, m);
  for (const b of ['filesystem', 'cgroup_memory'] as Boundary[]) {
    await assert.rejects(createSandbox({ capabilities: { ...ALL_CAPS, [b]: false } }).launch(plan), refusedFor(b));
  }
  assert.doesNotThrow(() => assertIsolation(m, { ...ALL_CAPS, pid: false, network: false, egress_allowlist: false, cgroup_pids: false, cgroup_cpu: false }));
});

test('untrusted launch on this host follows the measured probe', async (t) => {
  const { capabilities } = await hostReport();
  const plan = await makePlan(t, manifest());
  const sb = createSandbox({ capabilities });
  const missing = (['filesystem', 'network', 'egress_allowlist', 'cgroup_memory', 'cgroup_pids', 'pid'] as Boundary[]).filter((b) => !capabilities[b]);
  if (missing.length) {
    await assert.rejects(sb.launch(plan), (e: unknown) => e instanceof IsolationUnavailableError && e.missing.join() === missing.join());
  } else {
    assert.equal((await (await sb.launch(plan)).wait()).code, 0);
  }
});

test('manifest validation rejects bad commands and resources', () => {
  assert.ok(validateManifest(manifest()));
  const bad: unknown[] = [
    null,
    manifest({ command: [] }),
    manifest({ command: ['node'] }),
    manifest({ trust: 'root' as any }),
    manifest({ resources: { timeout_ms: 0 } }),
    manifest({ resources: { timeout_ms: Infinity } }),
    manifest({ resources: { timeout_ms: 1000, memory_bytes: -1 } }),
    manifest({ resources: { timeout_ms: 1000, pids: 1.5 } }),
    manifest({ resources: { timeout_ms: 1000, cpu_ms: 0 } }),
    manifest({ egress: ['*'] }),
    manifest({ egress: ['https://example.com'] }),
    manifest({ stop: { signal: 'SIGHUP' as any, grace_ms: 0 } }),
    manifest({ stop: { signal: 'SIGTERM', grace_ms: -5 } }),
  ];
  for (const m of bad) assert.throws(() => validateManifest(m), ManifestError, JSON.stringify(m));
});
