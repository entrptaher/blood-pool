/**
 * Admission control: whether a worker may start a candidate job now.
 *
 * `decide` is a pure function of its input. `measure` reads the limits and running counts that
 * `decide` consumes.
 */
import type { AdapterManifest, AdmissionDecision, Limits, TrustLevel } from '../contract.js';
import { query, type Pool } from '../db/pool.js';
import type { Admission, AdmissionInput, SandboxCapabilities } from '../ports.js';

/** What the candidate would consume; `AdapterManifest['resources']` fits as it is. */
export type CandidateResources = Partial<AdapterManifest['resources']>;

/**
 * `AdmissionInput` plus the two facts the port has no field for. Both are optional, so a plain
 * `AdmissionInput` is still accepted.
 */
export interface CandidateInput extends AdmissionInput {
  runtime?: AdapterManifest['runtime'];
  /** Resources the candidate would consume, compared with `max_cpu_ms` and `max_memory_bytes`. */
  resources?: CandidateResources;
  /** Explicit operator opt-in that waives the `pid` boundary, and only that one. */
  allowDegradedIsolation?: boolean;
}

/** Defaults for every decision of one instance. A value on the input takes precedence. */
export interface AdmissionOptions {
  resources?: CandidateResources;
  allowDegradedIsolation?: boolean;
}

export interface CandidateAdmission extends Admission {
  decide(input: CandidateInput): AdmissionDecision;
}

type Boundary = Exclude<keyof SandboxCapabilities, 'detail'>;
type DeclineReason = Extract<AdmissionDecision, { admit: false }>['reason'];

/** The same boundaries the sandbox enforces in `src/sandbox/policy.ts`. */
const TRUSTED: readonly Boundary[] = ['filesystem', 'cgroup_memory'];
const UNTRUSTED: readonly Boundary[] = ['filesystem', 'network', 'egress_allowlist', 'cgroup_memory', 'cgroup_pids'];

/** What the sandbox grants when a manifest omits `memory_bytes`. */
const DEFAULT_MEMORY_BYTES = 512 * 1024 * 1024;

const GLOBAL = 'global';
const tenantScope = (tenant: string): string => `tenant:${tenant}`;
const serviceScope = (destination: string): string => `service:${destination}`;

function missingBoundaries(trust: TrustLevel, caps: SandboxCapabilities, degraded: boolean): Boundary[] {
  // Anything that is not explicitly trusted gets the untrusted set.
  const required = trust === 'trusted' ? TRUSTED : degraded ? UNTRUSTED : [...UNTRUSTED, 'pid' as const];
  return required.filter((boundary) => caps[boundary] !== true);
}

/**
 * Without `cpu_ms` the sandbox grants one full core, so the candidate can use `timeout_ms` of CPU.
 * When no resources are given at all the demand is unknown and only an empty budget declines.
 */
function demand(resources: CandidateResources | undefined): { cpu_ms: number; memory_bytes: number } {
  if (!resources) return { cpu_ms: 0, memory_bytes: 0 };
  return {
    cpu_ms: resources.cpu_ms ?? resources.timeout_ms ?? 0,
    memory_bytes: resources.memory_bytes ?? DEFAULT_MEMORY_BYTES,
  };
}

const decline = (reason: DeclineReason, detail: string): AdmissionDecision => ({ admit: false, reason, detail });

interface Scoped {
  limit: Limits;
  running: number;
  reason: DeclineReason;
}

/**
 * Checks run in a fixed order: isolation, budget, worker capacity, global concurrency, tenant
 * concurrency, service concurrency. `running` counts the jobs other than the candidate, so a caller
 * that measured after claiming the candidate must subtract it first.
 */
export function decide(input: CandidateInput): AdmissionDecision {
  const offline = input.runtime === 'olostep';
  if (offline && (input.capabilities.detail.backend !== 'olostep' || input.trust !== 'trusted' ||
      input.destinations.length || !input.capabilities.filesystem || !input.capabilities.pid || !input.capabilities.network)) {
    return decline('isolation_unavailable', 'requires a verified offline guest and a trusted job');
  }
  const missing = offline ? [] : missingBoundaries(input.trust, input.capabilities, input.allowDegradedIsolation === true);
  if (missing.length > 0) {
    return decline('isolation_unavailable', `${input.trust} placement needs ${missing.join(', ')}`);
  }

  const scoped: Scoped[] = [];
  const add = (scope: string, running: number, reason: DeclineReason): void => {
    const limit = input.limits.find((candidate) => candidate.scope === scope);
    if (limit) scoped.push({ limit, running, reason });
  };
  // The contract has no reason of its own for the global ceiling.
  add(GLOBAL, input.running.global, 'worker_capacity');
  add(tenantScope(input.tenant), input.running.tenant, 'tenant_concurrency');
  for (const destination of [...new Set(input.destinations)].sort()) {
    const counts = input.running.destinations;
    add(serviceScope(destination), Object.hasOwn(counts, destination) ? counts[destination]! : 0, 'service_concurrency');
  }

  const needs = demand(input.resources);
  for (const { limit } of scoped) {
    const budgets = [
      ['max_cpu_ms', limit.max_cpu_ms, needs.cpu_ms],
      ['max_memory_bytes', limit.max_memory_bytes, needs.memory_bytes],
    ] as const;
    for (const [name, budget, need] of budgets) {
      if (budget !== null && (budget <= 0 || need > budget)) {
        return decline('budget_exhausted', `${limit.scope} ${name} is ${budget}, the job needs ${need}`);
      }
    }
  }

  if (!(input.capacity > 0)) {
    return decline('worker_capacity', `the worker has ${input.capacity} free slots`);
  }

  for (const { limit, running, reason } of scoped) {
    if (limit.max_running !== null && running >= limit.max_running) {
      return decline(reason, `${limit.scope} has ${running} running, max_running is ${limit.max_running}`);
    }
  }
  return { admit: true };
}

interface Measured {
  limits: Array<{
    scope: string;
    max_running: number | null;
    max_cpu_ms: string | null;
    max_memory_bytes: string | null;
  }>;
  global: number;
  tenant: number;
  destinations: Array<{ destination: string; running: number }>;
}

const nullableNumber = (value: string | number | null): number | null => (value === null ? null : Number(value));

/** One statement, so the limits and all counts come from the same snapshot. */
async function measure(
  pool: Pool,
  tenant: string,
  destinations: string[],
): Promise<{ limits: Limits[]; running: AdmissionInput['running'] }> {
  const unique = [...new Set(destinations)];
  const scopes = [GLOBAL, tenantScope(tenant), ...unique.map(serviceScope)];
  const { rows } = await query<Measured>(
    pool,
    `with running as materialized (
       select job_id, tenant from bp_jobs where state = 'running'
     )
     select
       (select coalesce(jsonb_agg(jsonb_build_object(
                 'scope', l.scope,
                 'max_running', l.max_running,
                 'max_cpu_ms', l.max_cpu_ms::text,
                 'max_memory_bytes', l.max_memory_bytes::text) order by s.position), '[]'::jsonb)
          from unnest($2::text[]) with ordinality as s(scope, position)
          join bp_limits l on l.scope = s.scope) as limits,
       (select count(*)::int from running) as global,
       (select count(*)::int from running where tenant = $1) as tenant,
       (select coalesce(jsonb_agg(jsonb_build_object('destination', d.destination, 'running', d.running)), '[]'::jsonb)
          from (select e.destination, count(distinct e.job_id)::int as running
                  from running r join bp_effects e on e.job_id = r.job_id
                 where e.destination = any($3::text[])
                 group by e.destination) d) as destinations`,
    [tenant, scopes, unique],
  );
  const measured = rows[0]!;
  const counts = new Map(measured.destinations.map((row) => [row.destination, Number(row.running)]));
  return {
    limits: measured.limits.map((row) => ({
      scope: row.scope,
      max_running: nullableNumber(row.max_running),
      max_cpu_ms: nullableNumber(row.max_cpu_ms),
      max_memory_bytes: nullableNumber(row.max_memory_bytes),
    })),
    running: {
      global: Number(measured.global),
      tenant: Number(measured.tenant),
      destinations: Object.fromEntries(unique.map((destination) => [destination, counts.get(destination) ?? 0])),
    },
  };
}

export function createAdmission(pool: Pool, opts: AdmissionOptions = {}): CandidateAdmission {
  const { resources, allowDegradedIsolation } = opts;
  return {
    decide: (input) =>
      decide({
        ...input,
        resources: input.resources ?? resources,
        allowDegradedIsolation: input.allowDegradedIsolation ?? allowDegradedIsolation,
      }),
    measure: (tenant, destinations) => measure(pool, tenant, destinations),
  };
}
