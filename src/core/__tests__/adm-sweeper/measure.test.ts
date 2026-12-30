import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAdmission } from '../../admission.js';
import { fixtures } from './fixtures.js';

const db = await fixtures();
const admission = createAdmission(db.pool);

test('measure returns the limits of all three scopes and the running counts', async () => {
  await db.sql(
    `insert into bp_limits (scope, max_running, max_cpu_ms, max_memory_bytes) values
       ('global', 20, 9000000000, 68719476736),
       ('tenant:acme', 5, null, 1073741824),
       ('service:mail', 2, 60000, null),
       ('service:pay', null, null, null),
       ('tenant:other', 1, 1, 1),
       ('service:unused', 1, 1, 1)`,
  );
  const a = await db.job({ lease: 60 });
  const b = await db.job({ lease: 60 });
  await db.job({ lease: 60 });
  const other = await db.job({ tenant: 'other', lease: 60 });
  await db.effect(a, 'mail');
  await db.effect(a, 'mail', 'confirmed');
  await db.effect(b, 'pay');
  await db.effect(b, 'unused');
  await db.effect(other, 'mail');
  for (const state of ['pending', 'held', 'completed', 'failed', 'cancelled'] as const) {
    await db.effect(await db.job({ state, lease: null }), 'mail');
  }

  const measured = await admission.measure('acme', ['mail', 'pay', 'idle', 'mail']);
  assert.deepEqual(measured, {
    limits: [
      { scope: 'global', max_running: 20, max_cpu_ms: 9_000_000_000, max_memory_bytes: 68_719_476_736 },
      { scope: 'tenant:acme', max_running: 5, max_cpu_ms: null, max_memory_bytes: 1_073_741_824 },
      { scope: 'service:mail', max_running: 2, max_cpu_ms: 60_000, max_memory_bytes: null },
      { scope: 'service:pay', max_running: null, max_cpu_ms: null, max_memory_bytes: null },
    ],
    running: { global: 4, tenant: 3, destinations: { mail: 2, pay: 1, idle: 0 } },
  });
  for (const row of measured.limits) {
    for (const value of [row.max_running, row.max_cpu_ms, row.max_memory_bytes]) {
      assert.ok(value === null || typeof value === 'number');
    }
  }
});

test('measure on an empty database returns no limits and zero counts', async () => {
  assert.deepEqual(await admission.measure('acme', []), {
    limits: [],
    running: { global: 0, tenant: 0, destinations: {} },
  });
});
