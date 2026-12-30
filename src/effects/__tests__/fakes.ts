import assert from 'node:assert/strict';
import type {
  Claim, DestinationContext, DestinationDriver, EffectRecord, EffectResolveRequest,
  FencedResult, JobRecord, QueryResult, SendResult,
} from '../../contract.js';
import type { BeginEffectRequest, EffectStore, JobStore } from '../../ports.js';

export const fenced = { ok: false, reason: 'fenced_out' } as const;

// Single-job database with a manually advanced clock. Reads return snapshots,
// so a takeover cannot change the previous worker's view of its claim.
export class Stores implements Pick<JobStore, 'claim' | 'hold'>,
  Pick<EffectStore, 'beginEffect' | 'recordAttempt' | 'resolveEffect'> {
  private now = 0;
  private get timestamp() { return new Date(this.now).toISOString(); }
  job: JobRecord = {
    job_id: 'job', tenant: 'default', adapter: 'test', payload: {}, payload_digest: 'digest',
    submission_key: null, priority: 0, max_attempts: 5, run_after: this.timestamp,
    deadline: null, code_version: null, created_at: this.timestamp, updated_at: this.timestamp,
    state: 'pending', attempts: 0, lease_owner: null, lease_generation: 0, lease_until: null,
    result: null, terminal_reason: null,
  };
  readonly effects = new Map<string, EffectRecord>();
  readonly calls: string[] = [];
  private grants = new Set<string>();

  expire() {
    assert.ok(this.job.lease_until);
    this.now = Date.parse(this.job.lease_until) + 1;
  }

  async claim(worker_id: string, seconds: number): Promise<Claim | null> {
    const job = this.job;
    if (job.state !== 'pending' &&
        !(job.state === 'running' && job.lease_until && job.lease_until < this.timestamp)) return null;
    job.state = 'running';
    job.lease_owner = worker_id;
    job.lease_generation++;
    job.attempts++;
    job.lease_until = new Date(this.now + seconds * 1000).toISOString();
    job.updated_at = this.timestamp;
    return {
      job: structuredClone(job), generation: job.lease_generation, worker_id, lease_until: job.lease_until,
      attempt: job.attempts, resume_step: 0,
    };
  }

  async take(worker = 'A') {
    const claim = await this.claim(worker, 10);
    assert.ok(claim);
    return claim;
  }

  private owns(claim: Claim) {
    const job = this.job;
    return job.state === 'running' && job.job_id === claim.job.job_id &&
      job.lease_owner === claim.worker_id && job.lease_generation === claim.generation &&
      job.lease_until !== null && job.lease_until > this.timestamp;
  }

  async beginEffect(claim: Claim, req: BeginEffectRequest): ReturnType<EffectStore['beginEffect']> {
    this.calls.push('begin');
    if (!this.owns(claim)) return fenced;
    const previous = this.effects.get(req.effect_key);
    if (previous) return { ok: true, value: { effect: structuredClone(previous), created: false,
      ...(this.grants.delete(req.effect_key) ? { resendAuthorized: true as const } : {}) } };
    const effect: EffectRecord = {
      ...structuredClone(req), job_id: this.job.job_id, step_ordinal: req.step_ordinal ?? null,
      state: 'intent', attempts: 0, receipt: null, last_error: null,
      created_at: this.timestamp, updated_at: this.timestamp, confirmed_at: null,
    };
    this.effects.set(req.effect_key, effect);
    return { ok: true, value: { effect: structuredClone(effect), created: true } };
  }

  async recordAttempt(
    claim: Claim, key: string, result: Parameters<EffectStore['recordAttempt']>[2],
  ): Promise<FencedResult<EffectRecord>> {
    this.calls.push(`record:${result.outcome}`);
    const row = this.effects.get(key);
    if (!this.owns(claim) || row?.job_id !== claim.job.job_id) return fenced;
    row.attempts++;
    row.updated_at = this.timestamp;
    if (result.outcome === 'accepted') {
      row.state = 'confirmed';
      row.receipt = structuredClone(result.receipt);
      row.confirmed_at = this.timestamp;
      row.last_error = null;
    } else {
      row.state = result.outcome === 'unknown' ? 'unknown' : 'failed';
      row.last_error = result.error;
    }
    return { ok: true, value: structuredClone(row) };
  }

  async hold(claim: Claim, reason: string): Promise<FencedResult<JobRecord>> {
    this.calls.push('hold');
    if (!this.owns(claim)) return fenced;
    this.job.state = 'held';
    this.job.terminal_reason = reason;
    this.job.lease_owner = this.job.lease_until = null;
    this.job.updated_at = this.timestamp;
    return { ok: true, value: structuredClone(this.job) };
  }

  async resolveEffect(key: string, req: EffectResolveRequest) {
    const row = this.effects.get(key);
    assert.ok(row && row.state === 'unknown' && this.job.state === 'held');
    if (req.decision === 'confirm') {
      row.state = 'confirmed';
      row.receipt = req.receipt;
      row.confirmed_at = this.timestamp;
    } else {
      row.state = req.decision === 'abandon' ? 'abandoned' : 'intent';
    }
    if (req.decision === 'resend') this.grants.add(key);
    row.updated_at = this.timestamp;
    this.job.state = 'pending';
    this.job.terminal_reason = null;
    this.job.updated_at = this.timestamp;
    return structuredClone({ effect: row, job: this.job });
  }
}

function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { open, wait };
}

export class Receiver implements DestinationDriver {
  id = 'receiver';
  calls: string[] = [];
  applied: Array<{ key: string; request: unknown; receipt: { sequence: number } }> = [];
  dropAck = false;
  private pause?: () => Promise<void>;

  constructor(public capabilities = { dedupe: false, query: true }) {}

  // Block just the next request, before any application or deduplication.
  freezeNext() {
    const entered = gate();
    const release = gate();
    this.pause = () => { entered.open(); return release.wait; };
    return { entered: entered.wait, release: release.open };
  }

  async send(key: string, request: unknown, ctx: DestinationContext): Promise<SendResult> {
    this.calls.push(`send:${ctx.attempt}`);
    const pause = this.pause;
    this.pause = undefined;
    if (pause) await pause();
    let record = this.capabilities.dedupe && this.applied.find(item => item.key === key);
    if (!record) {
      record = { key, request, receipt: { sequence: this.applied.length + 1 } };
      this.applied.push(record);
    }
    if (this.dropAck) return { outcome: 'unknown', reason: 'lost acknowledgement' };
    return { outcome: 'accepted', receipt: record.receipt };
  }

  async query(key: string, _request: unknown, ctx: DestinationContext): Promise<QueryResult> {
    this.calls.push(`query:${ctx.attempt}`);
    const record = this.applied.find(item => item.key === key);
    return record ? { found: true, receipt: record.receipt } : { found: false };
  }
}
