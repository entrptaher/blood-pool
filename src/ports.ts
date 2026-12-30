/**
 * Internal ports. Every package codes against these interfaces, never against another package's
 * concrete module, so the packages can be built and tested independently.
 *
 * Ownership:
 *   src/core      implements JobStore, EffectStore
 *   src/effects   implements EffectEngine (consumes EffectStore + JobStore + DestinationDriver)
 *   src/sandbox   implements Sandbox
 *   src/control   implements the adapter-facing wire server (consumes ControlApi)
 *   src/sdk       implements the adapter-side client (consumes nothing but the wire protocol)
 */

import type {
  AdapterInvocation,
  AdapterManifest,
  AdmissionDecision,
  Claim,
  DestinationDriver,
  EffectOutcome,
  EffectRecord,
  EffectResolveRequest,
  FencedResult,
  JobEvent,
  JobRecord,
  Limits,
  StepRecord,
  TrustLevel,
} from './contract.js';

/* ------------------------------------------------------------ submission */

export interface SubmitRequest {
  tenant?: string;
  adapter: string;
  payload: unknown;
  submission_key?: string | null;
  priority?: number;
  max_attempts?: number;
  /** ISO timestamp; defaults to now. */
  run_after?: string;
  deadline?: string | null;
  code_version?: string | null;
}

/**
 *   created    a new job was inserted
 *   duplicate  the submission key already exists with an identical payload digest; the existing
 *              job is returned and nothing was enqueued twice
 *   conflict   the submission key already exists with a different payload digest
 */
export type SubmitResult =
  | { status: 'created'; job: JobRecord }
  | { status: 'duplicate'; job: JobRecord }
  | { status: 'conflict'; job: JobRecord };

export interface JobFilter {
  tenant?: string;
  state?: JobRecord['state'] | Array<JobRecord['state']>;
  adapter?: string;
  limit?: number;
  /** Keyset pagination on created_at (descending). */
  before?: string;
}

/* -------------------------------------------------------------- job store */

export interface ClaimOptions {
  /** Restrict the claim to these adapters. */
  adapters?: string[];
  tenant?: string;
}

export interface JobStore {
  /** Idempotent on (tenant, submission_key). */
  submit(req: SubmitRequest): Promise<SubmitResult>;

  /**
   * Take one job with a fresh generation and lease. The lease expiry is computed by the database.
   * Returns null when nothing is claimable. Never holds a lock after returning.
   *
   * A job whose `attempts` already reached `max_attempts` is not claimable.
   */
  claim(workerId: string, leaseSeconds: number, opts?: ClaimOptions): Promise<Claim | null>;

  /** Extend the lease of an attempt we still own. */
  renew(claim: Claim, leaseSeconds: number): Promise<FencedResult<Claim>>;

  stepStart(claim: Claim, req: { ordinal: number; name: string; input_version?: string }): Promise<FencedResult<StepRecord>>;
  stepComplete(claim: Claim, ordinal: number, output: unknown): Promise<FencedResult<StepRecord>>;

  complete(claim: Claim, result: unknown): Promise<FencedResult<JobRecord>>;
  /** `retry` false makes the job terminal immediately. */
  fail(claim: Claim, reason: string, opts?: { retry?: boolean; run_after?: string }): Promise<FencedResult<JobRecord>>;
  /** Park the job for an operator decision. Not terminal, not claimable. */
  hold(claim: Claim, reason: string): Promise<FencedResult<JobRecord>>;
  /**
   * Release the lease without a decision, e.g. after a fenced-out or crashed attempt.
   *
   * A released attempt must not consume the retry budget: restore `attempts` to its value before the
   * claim, end the `bp_attempts` row with `outcome = 'released'`, and leave the job `pending`. An
   * admission decline is a release, not a failure — otherwise a job that is declined a few times
   * would reach `max_attempts` without ever running.
   */
  release(claim: Claim, reason: string): Promise<FencedResult<JobRecord>>;

  recordArtifact(
    claim: Claim,
    artifact: { uri: string; digest?: string; bytes?: number; step_ordinal?: number },
  ): Promise<FencedResult<{ artifact_id: number }>>;

  /** `claim` null means a system or operator write, which is not fenced. */
  event(claim: Claim | null, jobId: string, kind: string, detail?: unknown): Promise<FencedResult<void>>;

  getJob(jobId: string): Promise<JobRecord | null>;
  listJobs(filter?: JobFilter): Promise<JobRecord[]>;
  listWorkers(queue?: string): Promise<import('./core/registry.js').WorkerInfo[]>;
  listSteps(jobId: string): Promise<StepRecord[]>;
  listEvents(jobId: string, limit?: number): Promise<JobEvent[]>;

  /** Jobs whose lease expired and whose attempt must be accounted for by the sweeper. */
  listExpiredLeases(limit: number): Promise<JobRecord[]>;
}

/* ----------------------------------------------------------- effect store */

export interface BeginEffectRequest {
  effect_key: string;
  destination: string;
  request: unknown;
  step_ordinal?: number;
}

export interface EffectStore {
  /**
   * Insert the intent row, fenced on the claim. When the key already exists the existing row is
   * returned with `created: false`. One caller can atomically consume a matching operator
   * resend permission before dispatch. Never infer permission from the attempt count.
   */
  beginEffect(claim: Claim, req: BeginEffectRequest): Promise<FencedResult<{ effect: EffectRecord; created: boolean; resendAuthorized?: true }>>;

  /** Record the outcome of one dispatch attempt. `attempts` increments on every call. */
  recordAttempt(
    claim: Claim,
    effectKey: string,
    result: { outcome: 'accepted'; receipt: unknown } | { outcome: 'unknown'; error: string } | { outcome: 'refused'; error: string },
  ): Promise<FencedResult<EffectRecord>>;

  getEffect(effectKey: string): Promise<EffectRecord | null>;
  listEffects(jobId: string): Promise<EffectRecord[]>;
  /** Effects in `unknown` state whose job is `held`, oldest first. */
  listHeldEffects(limit: number): Promise<Array<{ effect: EffectRecord; job: JobRecord }>>;

  /**
   * Operator decision. Not fenced: it is applied by a human, outside any attempt.
   *   confirm  the effect landed; store the receipt and return the job to `pending`
   *   resend   the effect did not land; return the row to `intent` and the job to `pending`
   *   abandon  stop tracking it; the row becomes `abandoned` and the job returns to `pending`.
   *            A later declaration of the same key resolves to `failed`, never a silent resend.
   */
  resolveEffect(effectKey: string, req: EffectResolveRequest): Promise<{ effect: EffectRecord; job: JobRecord }>;
}

/* ---------------------------------------------------------- effect engine */

export interface EffectRequest {
  effect_key: string;
  destination: string;
  request: unknown;
  step_ordinal?: number;
}

export interface EffectEngine {
  /**
   * Execute one external effect exactly once as far as the destination allows:
   * record intent, query before resending when the driver can, dispatch, classify the outcome.
   * An outcome that cannot be classified leaves the job `held`.
   */
  perform(claim: Claim, req: EffectRequest): Promise<FencedResult<EffectOutcome>>;
  drivers(): Map<string, DestinationDriver>;
}

/* -------------------------------------------------------------- admission */

export interface AdmissionInput {
  tenant: string;
  destinations: string[];
  trust: TrustLevel;
  /** Running counts measured at decision time. */
  running: { global: number; tenant: number; destinations: Record<string, number> };
  /** Slots the worker still has free. */
  capacity: number;
  capabilities: SandboxCapabilities;
  limits: Limits[];
}

export interface Admission {
  /** Pure: no I/O, so the decision is reproducible in a test. */
  decide(input: AdmissionInput): AdmissionDecision;
  /** Limits and running counts for the scopes that apply to a candidate job. */
  measure(tenant: string, destinations: string[]): Promise<{ limits: Limits[]; running: AdmissionInput['running'] }>;
}

/* --------------------------------------------------------------- sandbox */

export interface SandboxCapabilities {
  /** Read-only root, private /tmp, no host writes outside the work dir. */
  filesystem: boolean;
  /** Private PID namespace; the adapter cannot see or signal host processes. */
  pid: boolean;
  /** Private network namespace: no route to the host or the internet. */
  network: boolean;
  /** Egress restricted to the manifest allowlist, enforced by the runtime's proxy. */
  egress_allowlist: boolean;
  cgroup_cpu: boolean;
  cgroup_memory: boolean;
  cgroup_pids: boolean;
  detail: Record<string, string>;
}

export interface SandboxPlan {
  manifest: AdapterManifest;
  invocation: AdapterInvocation;
  /** Host directory the adapter may write to; bound at /work inside the sandbox. */
  workDir: string;
  /** Host path of the control socket; bound at the path in `invocation.control_socket`. */
  controlSocket: string;
  /** Host path of the egress proxy socket; bound read-write inside the sandbox. */
  egressSocket?: string;
}

export interface SandboxExit {
  /** Only an offline command can return a single value instead of using step RPC. */
  output?: unknown;
  code: number | null;
  signal: string | null;
  timedOut: boolean;
  /** True when the kernel OOM killer or the memory cgroup ended the process. */
  oom: boolean;
}

export interface SandboxHandle {
  /** Host pid of the sandbox supervisor, used for freezing and for diagnostics. */
  pid: number;
  wait(): Promise<SandboxExit>;
  kill(signal: 'SIGTERM' | 'SIGKILL'): void;
}

export interface Sandbox {
  probe(): Promise<SandboxCapabilities>;
  /**
   * Start an adapter process. Rejects with a reason when the manifest's trust level requires a
   * boundary this host cannot provide; the caller must decline placement rather than downgrade.
   */
  launch(plan: SandboxPlan): Promise<SandboxHandle>;
}

/* ------------------------------------------------------------- wire types */

/**
 * Adapter-to-runtime protocol: newline-delimited JSON over a unix socket, UTF-8.
 * One request object per line; one response object per line; responses may be out of order and
 * are matched by `id`. The adapter may pipeline.
 */
export interface WireRequest {
  id: number;
  method: 'stepStart' | 'stepComplete' | 'artifact' | 'effect' | 'progress' | 'log' | 'browser';
  params: unknown;
}

export type WireErrorCode = 'fenced_out' | 'bad_request' | 'not_found' | 'unavailable' | 'internal';

export type WireResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: { code: WireErrorCode; message: string } };
