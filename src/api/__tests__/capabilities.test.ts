import assert from 'node:assert/strict';
import test from 'node:test';
import { createSandbox } from '../../sandbox/index.js';
import { testApi } from './helpers.js';

const sandbox = createSandbox();
const t = await testApi({ sandbox });

test('GET /v1/capabilities returns the real host probe verbatim, pid false on the reference host', async () => {
  const probe = await sandbox.probe();
  const res = await t.req('GET', '/v1/capabilities');
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, probe, 'the API must not filter or soften the probe report');
  assert.equal(probe.pid, false, 'the reference host cannot mount a fresh procfs');
  assert.match(probe.detail.pid ?? '', /fresh procfs/);
  assert.equal(probe.filesystem, true);
  assert.equal(probe.network, true);
  assert.equal(probe.egress_allowlist, true);
  assert.equal(probe.cgroup_memory, true);
  assert.equal(probe.cgroup_pids, true);
});