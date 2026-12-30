import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AdmissionDecision, Limits, TrustLevel } from '../../../contract.js';
import type { Pool } from '../../../db/pool.js';
import type { Admission, SandboxCapabilities } from '../../../ports.js';
import { createAdmission, decide, type CandidateInput } from '../../admission.js';

type Boundary = Exclude<keyof SandboxCapabilities, 'detail'>;
type Reason = Extract<AdmissionDecision, { admit: false }>['reason'];

const ALL: Boundary[] = ['filesystem', 'pid', 'network', 'egress_allowlist', 'cgroup_cpu', 'cgroup_memory', 'cgroup_pids'];
const REQUIRED: Record<TrustLevel, Boundary[]> = {
  trusted: ['filesystem', 'cgroup_memory'],
  untrusted: ['filesystem', 'cgroup_memory', 'network', 'egress_allowlist', 'cgroup_pids', 'pid'],
};

const capabilities = (present: Boundary[] = ALL): SandboxCapabilities => ({
  ...(Object.fromEntries(ALL.map((b) => [b, present.includes(b)])) as Record<Boundary, boolean>),
  detail: {},
});

const limit = (scope: string, values: Partial<Limits>): Limits => ({
  scope,
  max_running: null,
  max_cpu_ms: null,
  max_memory_bytes: null,
  ...values,
});

const input = (over: Partial<CandidateInput> = {}): CandidateInput => ({
  tenant: 'acme',
  destinations: ['mail', 'pay'],
  trust: 'untrusted',
  running: { global: 5, tenant: 2, destinations: { mail: 1, pay: 3 } },
  capacity: 1,
  capabilities: capabilities(),
  limits: [
    limit('global', { max_running: 6, max_cpu_ms: 1000, max_memory_bytes: 2000 }),
    limit('tenant:acme', { max_running: 3, max_cpu_ms: 1000, max_memory_bytes: 2000 }),
    limit('service:pay', { max_running: 4 }),
  ],
  resources: { cpu_ms: 1000, memory_bytes: 2000 },
  ...over,
});

const noIo = new Proxy({}, {
  get() {
    throw new Error('decide touched the database');
  },
}) as Pool;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function assertDeclined(decision: AdmissionDecision, reason: Reason, detail?: string): void {
  assert.equal(decision.admit, false, `expected ${reason}`);
  if (decision.admit) return;
  assert.equal(decision.reason, reason);
  assert.ok(decision.detail.length > 0);
  if (detail) assert.ok(decision.detail.includes(detail), decision.detail);
}

test('decide returns each decline reason, admits otherwise, and is deterministic', (t) => {
  t.mock.method(Date, 'now', () => {
    throw new Error('decide read the clock');
  });
  t.mock.method(Math, 'random', () => {
    throw new Error('decide used randomness');
  });
  const admission: Admission = createAdmission(noIo);

  const cases: Array<[Reason | null, CandidateInput]> = [
    [null, input()],
    [null, input({ limits: [] })],
    [null, input({ limits: [limit('tenant:other', { max_running: 0 }), limit('service:other', { max_running: 0 })] })],
    ['tenant_concurrency', input({ limits: [limit('tenant:acme', { max_running: 2 })] })],
    ['service_concurrency', input({ limits: [limit('service:pay', { max_running: 3 })] })],
    ['worker_capacity', input({ capacity: 0 })],
    ['isolation_unavailable', input({ capabilities: capabilities(['filesystem']) })],
    ['budget_exhausted', input({ limits: [limit('tenant:acme', { max_cpu_ms: 999 })] })],
    ['budget_exhausted', input({ limits: [limit('service:mail', { max_memory_bytes: 1999 })] })],
    ['budget_exhausted', input({ resources: undefined, limits: [limit('global', { max_cpu_ms: 0 })] })],
  ];
  for (const [reason, candidate] of cases) {
    const frozen = deepFreeze(candidate);
    const first = admission.decide(frozen);
    if (reason) assertDeclined(first, reason);
    else assert.deepEqual(first, { admit: true });
    for (let i = 0; i < 3; i += 1) {
      assert.deepEqual(admission.decide(frozen), first);
      assert.deepEqual(decide(structuredClone(frozen)), first);
    }
  }

  const several = input({
    limits: [limit('service:mail', { max_running: 1 }), limit('service:pay', { max_running: 1 })],
  });
  const reversed = { ...several, limits: [...several.limits].reverse(), destinations: [...several.destinations].reverse() };
  assert.deepEqual(decide(reversed), decide(several));
});

test('decide declines with isolation_unavailable exactly when a required capability is missing', () => {
  for (const trust of ['trusted', 'untrusted'] as const) {
    const required = REQUIRED[trust];
    assert.deepEqual(decide(input({ trust, capabilities: capabilities(required) })), { admit: true });
    for (const boundary of required) {
      const without = ALL.filter((b) => b !== boundary);
      assertDeclined(decide(input({ trust, capabilities: capabilities(without) })), 'isolation_unavailable', boundary);
      assert.deepEqual(decide(input({ trust, capabilities: capabilities([...without, boundary]) })), { admit: true });
    }
  }
});

test('allowDegradedIsolation waives only pid and only when asked for', () => {
  const noPid = input({ capabilities: capabilities(ALL.filter((b) => b !== 'pid')) });
  assertDeclined(createAdmission(noIo).decide(noPid), 'isolation_unavailable', 'pid');
  const degraded = createAdmission(noIo, { allowDegradedIsolation: true });
  assert.deepEqual(degraded.decide(noPid), { admit: true });
  assert.deepEqual(decide({ ...noPid, allowDegradedIsolation: true }), { admit: true });
  assertDeclined(degraded.decide({ ...noPid, allowDegradedIsolation: false }), 'isolation_unavailable', 'pid');
  assertDeclined(
    degraded.decide(input({ capabilities: capabilities(ALL.filter((b) => b !== 'network')) })),
    'isolation_unavailable',
    'network',
  );
});

test('budget uses sandbox defaults for omitted resources and instance defaults when none are given', () => {
  const memory = [limit('global', { max_memory_bytes: 512 * 1024 * 1024 - 1 })];
  assertDeclined(decide(input({ limits: memory, resources: { timeout_ms: 10 } })), 'budget_exhausted', 'max_memory_bytes');
  const cpu = [limit('global', { max_cpu_ms: 100 })];
  assertDeclined(decide(input({ limits: cpu, resources: { timeout_ms: 101 } })), 'budget_exhausted', 'max_cpu_ms');
  assert.deepEqual(decide(input({ limits: cpu, resources: undefined })), { admit: true });
  const configured = createAdmission(noIo, { resources: { cpu_ms: 101 } });
  assertDeclined(configured.decide(input({ limits: cpu, resources: undefined })), 'budget_exhausted', 'max_cpu_ms');
});

test('a full global max_running declines and names the global scope', () => {
  assertDeclined(decide(input({ limits: [limit('global', { max_running: 5 })] })), 'worker_capacity', 'global');
});
