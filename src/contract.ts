/**
 * Blood Pool shared contract.
 *
 * Every module depends on these types and may not redefine them. The invariants the runtime
 * guarantees are stated next to the types they constrain; tests must exercise them, not just the
 * happy path.
 *
 * Time authority is the database. Workers never compare their own clock against a lease.
 */

/* ------------------------------------------------------------------ jobs */

export type JobState = 'pending' | 'running' | 'held' | 'completed' | 'failed' | 'cancelled';

/**
 * `held` means an external effect has an unknown outcome and the job must not be rescheduled
 * automatically. Only an operator decision (see EffectResolveRequest) moves it out of `held`.
 */
export const TERMINAL_JOB_STATES: readonly JobState[] = ['completed', 'failed', 'cancelled'];

export interface JobEnvelope {
  job_id: string;
  tenant: string;
  adapter: string;
  /** Idempotency key for one caller intent. Reuse with a different payload is a conflict. */
  submission_key: string | null;
  payload: unknown;
  payload_digest: string;
  priority: number;
  max_attempts: number;
  /** ISO timestamp; the job is not claimable before it. */
  run_after: string;
  deadline: string | null;
  code_version: string | null;
  created_at: string;
}

export interface JobRecord extends JobEnvelope {
  state: JobState;
  attempts: number;
  lease_owner: string | null;
  lease_generation: number;
  lease_until: string | null;
  result: unknown;
  terminal_reason: string | null;
  updated_at: string;
}

/** A granted attempt. Every write made on behalf of this attempt is fenced on `generation`. */
export interface Claim {
  job: JobRecord;
  generation: number;
  worker_id: string;
  lease_until: string;
  attempt: number;
  /** First step ordinal that is not `completed`; the adapter resumes there. */
  resume_step: number;
}

/**
 * Result of a fenced write. `fenced_out` means the caller lost ownership: another worker holds a
 * newer generation, the lease expired, or the job reached a terminal state. A fenced-out writer
 * must stop touching the job and must not report success.
 */
export type FencedResult<T> = { ok: true; value: T } | { ok: false; reason: 'fenced_out' };

/* ----------------------------------------------------------------- steps */

export type StepState = 'pending' | 'running' | 'completed' | 'failed' | 'skipped';

export interface StepRecord {
  job_id: string;
  ordinal: number;
  name: string;
  state: StepState;
  input_version: string | null;
  code_version: string | null;
  output: unknown;
  started_at: string | null;
  completed_at: string | null;
}

/* --------------------------------------------------------------- effects */

export type EffectState = 'intent' | 'unknown' | 'confirmed' | 'failed' | 'abandoned';

export interface EffectRecord {
  effect_key: string;
  job_id: string;
  step_ordinal: number | null;
  destination: string;
  state: EffectState;
  request: unknown;
  receipt: unknown;
  attempts: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  confirmed_at: string | null;
}

/**
 * What a destination driver reports for one send.
 *   accepted  the destination confirmed the change and returned a receipt
 *   unknown   the request may or may not have been applied (timeout, dropped connection, 5xx)
 *   refused   the destination rejected the request and did not apply it (deterministic 4xx)
 */
export type SendResult =
  | { outcome: 'accepted'; receipt: unknown }
  | { outcome: 'unknown'; reason: string }
  | { outcome: 'refused'; reason: string };

export type QueryResult = { found: true; receipt: unknown } | { found: false };

/** A destination the runtime can send effects to and, when possible, ask about them. */
export interface DestinationDriver {
  id: string;
  capabilities: { dedupe: boolean; query: boolean };
  send(effectKey: string, request: unknown, ctx: DestinationContext): Promise<SendResult>;
  query(effectKey: string, request: unknown, ctx: DestinationContext): Promise<QueryResult>;
}

export interface DestinationContext {
  job_id: string;
  attempt: number;
  /** Per-attempt deadline in milliseconds for one send or query call. */
  timeout_ms: number;
  signal: AbortSignal;
}

/**
 * Outcome of `POST /v1/effect` on the control API.
 *   confirmed  the effect is known to have landed exactly once; `receipt` is the evidence
 *   unknown    the effect may or may not have landed; the job is now `held`
 *   failed     the destination refused; the adapter decides whether to retry the step or fail
 */
export type EffectOutcome =
  | { status: 'confirmed'; receipt: unknown; attempts: number }
  | { status: 'unknown'; reason: string; evidence: unknown }
  | { status: 'failed'; reason: string };

/** Operator decision that moves an `unknown` effect out of `held`. */
export interface EffectResolveRequest {
  decision: 'confirm' | 'resend' | 'abandon';
  receipt?: unknown;
  reason: string;
  operator: string;
}

/* -------------------------------------------------------------- adapters */

export type TrustLevel = 'trusted' | 'untrusted';

export interface AdapterManifest {
  /** Guest command protocol is opt-in. The default is the SDK socket protocol. */
  runtime?: 'olostep' | 'bubblewrap';
  name: string;
  version: string;
  /** argv. The runtime passes the job on stdin and the control API over BP_CONTROL_SOCKET. */
  command: string[];
  trust: TrustLevel;
  resources: {
    timeout_ms: number;
    cpu_ms?: number;
    memory_bytes?: number;
    pids?: number;
  };
  /** Hostnames the adapter may reach. Empty means no network at all. */
  egress: string[];
  /** Destination ids this adapter may use, mapped to driver configuration. */
  destinations: Record<string, unknown>;
  stop: { signal: 'SIGTERM' | 'SIGKILL'; grace_ms: number };
}

/** What the runtime hands an adapter process on stdin (one JSON line). */
export interface AdapterInvocation {
  job_id: string;
  tenant: string;
  adapter: string;
  payload: unknown;
  attempt: number;
  generation: number;
  resume_step: number;
  /** Completed steps, so the adapter can skip work it already finished. */
  steps: Array<{ ordinal: number; name: string; output: unknown }>;
  work_dir: string;
  control_socket: string;
}

/* ----------------------------------------------------------- control API */

/**
 * The adapter-to-runtime API, served over a unix socket bound into the sandbox.
 * Every mutating call is fenced on the attempt's generation; a fenced-out adapter receives
 * `{ ok: false, error: { code: "fenced_out" } }` and must stop.
 */
export interface ControlApi {
  /** Available only to attempts on an explicitly browser-enabled Node worker. */
  browser?(request: unknown): Promise<unknown>;
  /** Declare a step and mark it running. Idempotent for the same (job, ordinal, name). */
  stepStart(req: { ordinal: number; name: string; input_version?: string }): Promise<StepRecord>;
  /** Persist a validated step result. Written in the same transaction as the state change. */
  stepComplete(req: { ordinal: number; output: unknown }): Promise<StepRecord>;
  /** Record an artifact reference produced by the job. */
  artifact(req: { uri: string; digest?: string; bytes?: number; step_ordinal?: number }): Promise<{ artifact_id: number }>;
  /**
   * Perform one external effect with the runtime's identity and reconciliation rules.
   * The adapter never sends the effect itself; it declares intent and receives the outcome.
   */
  effect(req: { effect_key: string; destination: string; request: unknown; step_ordinal?: number }): Promise<EffectOutcome>;
  progress(req: { message: string; percent?: number }): Promise<void>;
  log(req: { level: 'debug' | 'info' | 'warn' | 'error'; message: string }): Promise<void>;
}

/* -------------------------------------------------------------- admission */

export type AdmissionDecision =
  | { admit: true }
  | { admit: false; reason: 'tenant_concurrency' | 'service_concurrency' | 'worker_capacity' | 'isolation_unavailable' | 'budget_exhausted'; detail: string };

export interface Limits {
  scope: string;
  max_running: number | null;
  max_cpu_ms: number | null;
  max_memory_bytes: number | null;
}

/* --------------------------------------------------------------- history */

export interface JobEvent {
  event_id: number;
  job_id: string;
  at: string;
  kind: string;
  detail: unknown;
}
