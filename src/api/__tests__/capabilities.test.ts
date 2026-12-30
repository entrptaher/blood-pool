import assert from 'node:assert/strict';
import test from 'node:test';
import { createSandbox } from '../../sandbox/index.js';
import { testApi } from './helpers.js';

const sandbox = createSandbox();
const t = await testApi({ sandbox });

test('GET /v1/capabilities returns the real host probe verbatim, including the procfs policy', async () => {
  const probe = await sandbox.probe();
  const res = await t.req('GET', '/v1/capabilities');
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, probe, 'the API must not filter or soften the probe report');
  assert.equal(probe.pid, probe.detail.pid_namespace === 'available');
  assert.ok(['private','empty'].includes(probe.detail.procfs!));
  assert.equal(probe.filesystem, true);
  assert.equal(probe.network, true);
  assert.equal(probe.egress_allowlist, true);
  assert.equal(probe.cgroup_memory, true);
  assert.equal(probe.cgroup_pids, true);
});