/**
 * JobStore and EffectStore on Postgres.
 *
 * Every write made for an attempt is one statement in its own implicit transaction, never a
 * begin/commit pair driven from this process. A worker frozen at any point therefore leaves no open
 * transaction behind, and no lock that could block a takeover (invariant 3).
 */
import { listWorkers } from './registry.js';
import { randomUUID } from 'node:crypto';
import type { Claim, EffectState, FencedResult, JobRecord, JobState } from '../contract.js';
import { query, withTransaction, type Pool } from '../db/pool.js';
import type { ClaimOptions, EffectStore, JobStore } from '../ports.js';
import { StoreError } from './errors.js';
import { canonicalJson, evidenceJson, evidenceText, jsonText, sha256 } from './json.js';
import {
  effectColumns,
  eventColumns,
  jobColumns,
  safeInteger,
  STATE_WITHOUT_RETRY,
  stepColumns,
  toEvent,
  toJob,
  type EffectRow,
  type EventRow,
  type JobRow,
  type StepRow,
} from './sql.js';

const FENCED_OUT = { ok: false, reason: 'fenced_out' } as const;

/**
 * The reference fenced predicate from schema.sql; `$1..$3` are always the values of `fence(claim)`.
 * The state is checked as well, so a job an operator cancels rejects its attempt immediately.
 */
const OWNED = `job_id = $1 and lease_generation = $2 and lease_owner = $3
           and state = 'running' and lease_until > now()`;

const fence = (claim: Claim): unknown[] => [claim.job.job_id, claim.generation, claim.worker_id];

/**
 * Ownership check for writes to other tables. The row lock lasts for the one statement and keeps a
 * takeover from committing between the check and the write; without it a stale write could land
 * after the new owner has started.
 */
const OWNER = `owner as materialized (select job_id from bp_jobs where ${OWNED} for share)`;

const JOB = jobColumns('j');
const STEP = stepColumns('s');
const EFFECT = effectColumns('e');

/** Explicit bulk operations for callers that already have capacity for the whole group. */
export interface BatchJobStore extends JobStore {
  claimMany(worker: string, leaseSeconds: number, count: number, opts?: ClaimOptions): Promise<Claim[]>;
  completeMany(entries: readonly { claim: Claim; result: unknown }[]): Promise<FencedResult<JobRecord>[]>;
}

export function createJobStore(pool: Pool): BatchJobStore {
  /** Ends the attempt: moves the job, closes the attempt row and logs both, or is fenced out. */
  async function endAttempt(
    claim: Claim,
    end: {
      outcome: 'completed' | 'failed' | 'held' | 'released';
      /** SQL for the job's next state; `j` is the job. */
      state: string;
      /** Further assignments; `owner.next` is the next state and `$6` onwards are `values`. */
      set: string;
      values?: unknown[];
      reason?: string;
    },
  ): Promise<FencedResult<JobRecord>> {
    const { rows } = await query<JobRow>(
      pool,
      `with owner as materialized (
         select job_id, ${end.state} as next from bp_jobs j where ${OWNED} for update
       ), ended as (
         update bp_jobs j
            set state = owner.next, lease_owner = null, lease_until = null, updated_at = now(),
                ${end.set}
           from owner
          where j.job_id = owner.job_id
         returning j.*
       ), uncertain as (
         update bp_effects e set state = 'unknown', resend_authorized = false,
                last_error = 'attempt ended before dispatch outcome was recorded', updated_at = now()
           from ended j where j.state = 'held' and $4::text = 'failed'
             and e.job_id = j.job_id and e.state = 'intent'
       ), attempt as (
         update bp_attempts a
            set ended_at = now(), outcome = $4, detail = coalesce(a.detail, '{}') || $5::jsonb
           from ended
          where a.job_id = ended.job_id and a.generation = ended.lease_generation
       ), logged as (
         insert into bp_events (job_id, kind, detail)
         select job_id, $4::text, $5::jsonb || jsonb_build_object(
                  'state', state, 'generation', lease_generation, 'worker_id', $3::text)
           from ended
       )
       select ${JOB} from ended j`,
      [
        ...fence(claim),
        end.outcome,
        evidenceJson(end.reason === undefined ? {} : { reason: end.reason }),
        ...(end.values ?? []),
      ],
      end.outcome === 'completed' ? 'bp-complete-v1' : undefined,
    );
    return rows[0] ? { ok: true, value: toJob(rows[0]) } : FENCED_OUT;
  }

  async function claimMany(workerId: string, leaseSeconds: number, count: number, opts: ClaimOptions = {}) {
    if (!Number.isSafeInteger(count) || count < 1) throw new RangeError('invalid batch size');
    const { rows } = await query<JobRow & { resume_step: number }>(
      pool,
      `with candidate as materialized (
         select job_id, state, lease_owner, lease_generation
           from bp_jobs
          where attempts < max_attempts
            and ( (state = 'pending' and run_after <= now())
               or (state = 'running' and lease_until < now()) )
            and ($3::text[] is null or adapter = any($3))
            and ($4::text is null or tenant = $4)
          order by priority desc, run_after, created_at
            for update skip locked
          limit ${count === 1 ? 1 : '$5'}
       ), claimed as (
         update bp_jobs j
            set state = 'running',
                lease_owner = $1,
                lease_generation = j.lease_generation + 1,
                lease_until = now() + make_interval(secs => $2),
                attempts = j.attempts + 1,
                updated_at = now()
           from candidate c
          where j.job_id = c.job_id
         returning j.*
       ), superseded as (
         update bp_attempts a
            set ended_at = now(), outcome = 'lease_expired'
           from candidate c
          where c.state = 'running'
            and a.job_id = c.job_id and a.generation = c.lease_generation
            and a.ended_at is null
       ), attempt as (
         insert into bp_attempts (job_id, generation, worker_id, detail)
         select job_id, lease_generation, lease_owner,
                jsonb_build_object('code_version', code_version)
           from claimed
       ), logged as (
         insert into bp_events (job_id, kind, detail)
         select job_id, 'lease_expired', jsonb_build_object(
                  'state', state, 'generation', lease_generation, 'worker_id', lease_owner)
           from candidate where state = 'running'
         union all
         select job_id, 'claimed', jsonb_build_object(
                  'state', state, 'generation', lease_generation, 'worker_id', lease_owner,
                  'attempt', attempts, 'code_version', code_version)
           from claimed
       )
       select ${JOB},
              (select coalesce(
                        min(s.ordinal) filter (
                          where s.state <> 'completed' or s.code_version is distinct from j.code_version),
                        max(s.ordinal) + 1,
                        0)
                 from bp_steps s
                where s.job_id = j.job_id) as resume_step
         from claimed j`,
      [workerId, leaseLength(leaseSeconds), opts.adapters ?? null, opts.tenant ?? null, ...(count === 1 ? [] : [count])],
      count === 1 ? 'bp-claim-v1' : 'bp-claim-many-v1',
    );
    return rows.map(({ resume_step, ...row }) => {
      const job = toJob(row);
      return {
        job, generation: job.lease_generation, worker_id: workerId,
        lease_until: job.lease_until!, attempt: job.attempts, resume_step,
      };
    });
  }

  return {
    async submit(req) {
      const tenant = req.tenant ?? 'default';
      const submissionKey = req.submission_key ?? null;
      const payload = canonicalJson(req.payload === undefined ? {} : req.payload);
      const digest = sha256(payload);
      const values = [
        randomUUID(),
        tenant,
        req.adapter,
        submissionKey,
        payload,
        digest,
        integer(req.priority ?? 0, 'priority', -(2 ** 31)),
        // Zero attempts would be accepted here and then never be claimable.
        integer(req.max_attempts ?? 5, 'max_attempts', 1),
        instant(req.run_after, 'run_after'),
        instant(req.deadline, 'deadline'),
        req.code_version ?? null,
      ];
      // A second round is needed only when the job holding the key is deleted between the statements.
      for (let round = 0; round < 3; round += 1) {
        const created = await query<JobRow>(
          pool,
          `with created as (
             insert into bp_jobs (job_id, tenant, adapter, submission_key, payload, payload_digest,
                                  priority, max_attempts, run_after, deadline, code_version)
             values ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9::timestamptz, now()), $10, $11)
             on conflict (tenant, submission_key) do nothing
             returning *
           ), logged as (
             insert into bp_events (job_id, kind) select job_id, 'submitted' from created
           )
           select ${JOB} from created j`,
          values,
        );
        if (created.rows[0]) return { status: 'created', job: toJob(created.rows[0]) };

        const existing = await query<JobRow>(
          pool,
          `select ${JOB} from bp_jobs j where tenant = $1 and submission_key = $2`,
          [tenant, submissionKey],
        );
        if (existing.rows[0]) {
          const job = toJob(existing.rows[0]);
          return { status: job.payload_digest === digest ? 'duplicate' : 'conflict', job };
        }
      }
      throw new Error(`submission key ${submissionKey} keeps being created and deleted`);
    },

    async claim(workerId, leaseSeconds, opts) {
      return (await claimMany(workerId, leaseSeconds, 1, opts))[0] ?? null;
    },

    claimMany,

    async completeMany(entries) {
      if (!entries.length) return [];
      const inputs = entries.map(({ claim, result }) => ({
        id: claim.job.job_id, generation: claim.generation, worker: claim.worker_id,
        output: jsonText(result),
      }));
      if (new Set(inputs.map(i => i.id)).size !== inputs.length) {
        throw new Error('duplicate job in completion batch');
      }
      // Each row passes the same ownership test as complete(). A stale member
      // is omitted by UPDATE and mapped back to fenced_out in input order.
      const { rows } = await query<JobRow>(pool,
        `with ended as (
           update bp_jobs j
              set state = 'completed', lease_owner = null, lease_until = null,
                  updated_at = now(), result = i.output::jsonb
             from jsonb_to_recordset($1::jsonb) as i(id text, generation bigint, worker text, output text)
            where j.job_id = i.id and j.lease_generation = i.generation and j.lease_owner = i.worker
              and j.state = 'running' and j.lease_until > now()
           returning j.*, i.worker
         ), closed as (
           update bp_attempts a set ended_at = now(), outcome = 'completed', detail = coalesce(a.detail, '{}')
             from ended e where a.job_id = e.job_id and a.generation = e.lease_generation
         ), logged as (
           insert into bp_events (job_id, kind, detail)
           select job_id, 'completed', jsonb_build_object(
             'state', state, 'generation', lease_generation, 'worker_id', worker)
             from ended
         )
         select ${JOB} from ended j`,
        [JSON.stringify(inputs)], 'bp-complete-many-v1',
      );
      const completed = new Map(rows.map(row => [row.job_id, toJob(row)]));
      return inputs.map(({ id }) => {
        const value = completed.get(id);
        return value ? { ok: true as const, value } : FENCED_OUT;
      });
    },

    async renew(claim, leaseSeconds) {
      const { rows } = await query<JobRow>(
        pool,
        `update bp_jobs j
            set lease_until = now() + make_interval(secs => $4), updated_at = now()
          where ${OWNED}
         returning ${JOB}`,
        [...fence(claim), leaseLength(leaseSeconds)],
      );
      if (!rows[0]) return FENCED_OUT;
      const job = toJob(rows[0]);
      // The running adapter is still the version this attempt was granted, whatever the job says now.
      job.code_version = claim.job.code_version;
      return { ok: true, value: { ...claim, job, lease_until: job.lease_until! } };
    },

    async stepStart(claim, req) {
      const ordinal = integer(req.ordinal, 'ordinal', 0);
      // A step restarts when its code or input changed: the recorded output answers another question.
      const { rows } = await query<StepRow | Nulls<StepRow>>(
        pool,
        `with ${OWNER}, started as (
           insert into bp_steps as s (job_id, ordinal, name, state, input_version, code_version, started_at)
           select job_id, $4::int, $5::text, 'running', $6::text, $7::text, now() from owner
           on conflict (job_id, ordinal) do update
              set name = excluded.name, state = 'running', input_version = excluded.input_version,
                  code_version = excluded.code_version, output = null,
                  started_at = excluded.started_at, completed_at = null
            where s.code_version is distinct from excluded.code_version
               or (s.name = excluded.name
                   and (s.state not in ('running', 'completed')
                        or s.input_version is distinct from coalesce(excluded.input_version, s.input_version)))
           returning *
         )
         select ${STEP} from owner left join started s on true`,
        [...fence(claim), ordinal, req.name, req.input_version ?? null, claim.job.code_version],
      );
      const row = rows[0];
      if (!row) return FENCED_OUT;
      if (row.job_id !== null) return { ok: true, value: row };

      // Nothing to restart: this step was already declared.
      const declared = await query<StepRow>(
        pool,
        `select ${STEP} from bp_steps s where job_id = $1 and ordinal = $2`,
        [claim.job.job_id, ordinal],
      );
      const step = declared.rows[0];
      if (!step) return FENCED_OUT;
      if (step.name !== req.name) {
        throw new StoreError(
          'bad_request',
          `step ${ordinal} is recorded as "${step.name}", not "${req.name}"; renumbering steps needs a new code_version`,
        );
      }
      return { ok: true, value: step };
    },

    async stepComplete(claim, ordinal, output) {
      const { rows } = await query<StepRow | Nulls<StepRow>>(
        pool,
        `with ${OWNER}, completed as (
           update bp_steps s
              set state = 'completed', output = $5::jsonb, code_version = $6, completed_at = now()
             from owner
            where s.job_id = owner.job_id and s.ordinal = $4
           returning s.*
         )
         select ${STEP} from owner left join completed s on true`,
        [...fence(claim), integer(ordinal, 'ordinal', 0), jsonText(output), claim.job.code_version],
      );
      const row = rows[0];
      if (!row) return FENCED_OUT;
      if (row.job_id === null) throw new StoreError('not_found', `step ${ordinal} was never started`);
      return { ok: true, value: row };
    },

    async complete(claim, result) {
      return endAttempt(claim, {
        outcome: 'completed',
        state: `'completed'`,
        set: 'result = $6::jsonb',
        values: [jsonText(result)],
      });
    },

    async fail(claim, reason, opts = {}) {
      return endAttempt(claim, {
        outcome: 'failed',
        state: `case when $6::boolean and j.attempts < j.max_attempts then 'pending' else ${STATE_WITHOUT_RETRY} end`,
        // A retry queues behind jobs that were already waiting unless the caller sets its time.
        set: `run_after = case when owner.next = 'pending' then coalesce($7::timestamptz, now()) else j.run_after end,
              terminal_reason = case when owner.next <> 'pending' then $8::text end`,
        values: [opts.retry !== false, instant(opts.run_after, 'run_after'), evidenceText(reason)],
        reason,
      });
    },

    async hold(claim, reason) {
      return endAttempt(claim, {
        outcome: 'held',
        state: `'held'`,
        set: 'terminal_reason = $6',
        values: [evidenceText(reason)],
        reason,
      });
    },

    async release(claim, reason) {
      return endAttempt(claim, {
        outcome: 'released',
        state: `'pending'`,
        // Queueing behind waiting jobs keeps one that admission declines from blocking the rest.
        set: 'attempts = j.attempts - 1, run_after = now()',
        reason,
      });
    },

    async recordArtifact(claim, artifact) {
      const { rows } = await query<{ artifact_id: string }>(
        pool,
        `with ${OWNER}
         insert into bp_artifacts (job_id, step_ordinal, uri, digest, bytes)
         select job_id, $4::int, $5::text, $6::text, $7::bigint from owner
         returning artifact_id`,
        [
          ...fence(claim),
          artifact.step_ordinal ?? null,
          artifact.uri,
          artifact.digest ?? null,
          artifact.bytes ?? null,
        ],
      );
      if (!rows[0]) return FENCED_OUT;
      return { ok: true, value: { artifact_id: safeInteger(rows[0].artifact_id) } };
    },

    async event(claim, jobId, kind, detail) {
      if (claim && claim.job.job_id !== jobId) {
        throw new StoreError('bad_request', `the claim is for job ${claim.job.job_id}, not ${jobId}`);
      }
      const value = detail === undefined ? null : evidenceJson(detail);
      if (claim) {
        const { rowCount } = await query(
          pool,
          `with ${OWNER}
           insert into bp_events (job_id, kind, detail) select job_id, $4::text, $5::jsonb from owner`,
          [...fence(claim), kind, value],
        );
        return rowCount ? { ok: true, value: undefined } : FENCED_OUT;
      }
      const { rowCount } = await query(
        pool,
        `insert into bp_events (job_id, kind, detail)
         select job_id, $2::text, $3::jsonb from bp_jobs where job_id = $1`,
        [jobId, kind, value],
      );
      if (!rowCount) throw new StoreError('not_found', `no job ${jobId}`);
      return { ok: true, value: undefined };
    },

    async getJob(jobId) {
      const { rows } = await query<JobRow>(pool, `select ${JOB} from bp_jobs j where job_id = $1`, [jobId]);
      return rows[0] ? toJob(rows[0]) : null;
    },

    /** Newest first; 100 jobs unless `limit` says otherwise. */
    listWorkers: queue => listWorkers(pool, queue),

    async listJobs(filter = {}) {
      const { rows } = await query<JobRow>(
        pool,
        `select ${JOB}
           from bp_jobs j
          where ($1::text is null or j.tenant = $1)
            and ($2::text[] is null or j.state = any($2))
            and ($3::text is null or j.adapter = $3)
            and ($4::timestamptz is null or j.created_at < $4)
          order by j.created_at desc, j.job_id desc
          limit $5`,
        [
          filter.tenant ?? null,
          filter.state === undefined ? null : [filter.state].flat(),
          filter.adapter ?? null,
          instant(filter.before, 'before'),
          integer(filter.limit ?? 100, 'limit', 0),
        ],
      );
      return rows.map(toJob);
    },

    async listSteps(jobId) {
      const { rows } = await query<StepRow>(
        pool,
        `select ${STEP} from bp_steps s where job_id = $1 order by s.ordinal`,
        [jobId],
      );
      return rows;
    },

    /** The most recent events, oldest first; 1000 unless `limit` says otherwise. */
    async listEvents(jobId, limit = 1000) {
      const { rows } = await query<EventRow>(
        pool,
        `select ${eventColumns('v')}
           from (select * from bp_events where job_id = $1 order by at desc, event_id desc limit $2) v
          order by v.event_id`,
        [jobId, integer(limit, 'limit', 0)],
      );
      return rows.map(toEvent);
    },

    async listExpiredLeases(limit) {
      const { rows } = await query<JobRow>(
        pool,
        `select ${JOB}
           from bp_jobs j
          where j.state = 'running' and j.lease_until < now()
          order by j.lease_until
          limit $1`,
        [integer(limit, 'limit', 0)],
      );
      return rows.map(toJob);
    },
  };
}

export function createEffectStore(pool: Pool): EffectStore {
  async function getEffect(effectKey: string) {
    const { rows } = await query<EffectRow>(
      pool,
      `select ${EFFECT} from bp_effects e where effect_key = $1`,
      [effectKey],
    );
    return rows[0] ?? null;
  }

  return {
    getEffect,

    async beginEffect(claim, req) {
      const { rows } = await query<EffectRow | Nulls<EffectRow>>(
        pool,
        `with ${OWNER}, created as (
           insert into bp_effects (effect_key, job_id, step_ordinal, destination, request)
           select $4::text, job_id, $5::int, $6::text, $7::jsonb from owner
           on conflict (effect_key) do nothing
           returning *
         ), logged as (
           insert into bp_events (job_id, kind, detail)
           select job_id, 'effect_intent', jsonb_build_object(
                    'effect_key', effect_key, 'destination', destination, 'generation', $2::bigint)
             from created
         )
         select ${EFFECT} from owner left join created e on true`,
        [...fence(claim), req.effect_key, req.step_ordinal ?? null, req.destination, jsonText(req.request)],
      );
      const row = rows[0];
      if (!row) return FENCED_OUT;
      if (row.effect_key !== null) return { ok: true, value: { effect: row, created: true } };

      // Read in a new statement: the first one cannot see a row a concurrent call just committed.
      const effect = await getEffect(req.effect_key);
      if (!effect) throw new Error(`effect ${req.effect_key} was deleted while it was being declared`);
      // Spend the grant durably before looking up or sending. A crash here may
      // require another decision, but can never give a replacement the same grant.
      if (effect.state === 'intent' && effect.job_id === claim.job.job_id && effect.destination === req.destination) {
        const consumed = await query(pool, `with ${OWNER}
          update bp_effects e set resend_authorized = false
          from owner where e.job_id = owner.job_id and e.effect_key = $4
            and e.state = 'intent' and e.resend_authorized returning e.effect_key`,
          [...fence(claim), req.effect_key]);
        if (consumed.rows.length) return { ok: true, value: { effect, created: false, resendAuthorized: true } };
      }
      return { ok: true, value: { effect, created: false } };
    },

    async recordAttempt(claim, effectKey, result) {
      const accepted = result.outcome === 'accepted';
      const state: EffectState = accepted ? 'confirmed' : result.outcome === 'unknown' ? 'unknown' : 'failed';
      // `confirmed` and `abandoned` are final: no late outcome may make the effect sendable again.
      // A fenced-out outcome changes nothing, but what the destination said is kept as an event,
      // because it may be the only evidence an operator gets.
      const { rows } = await query<EffectRow | Nulls<EffectRow>>(
        pool,
        `with ${OWNER}, recorded as (
           update bp_effects e
              set attempts = e.attempts + 1,
                  state = case when e.state in ('confirmed', 'abandoned') then e.state else $5::text end,
                  receipt = coalesce(e.receipt, $6::jsonb),
                  last_error = $7::text,
                  confirmed_at = coalesce(e.confirmed_at, case when $5::text = 'confirmed' then now() end),
                  updated_at = now()
             from owner
            where e.effect_key = $4 and e.job_id = owner.job_id
           returning e.*
         ), logged as (
           insert into bp_events (job_id, kind, detail)
           select job_id, 'effect_' || $5::text, $8::jsonb || jsonb_build_object('attempts', attempts)
             from recorded
           union all
           select job_id, 'effect_outcome_fenced_out', $8::jsonb || $9::jsonb
             from bp_effects
            where effect_key = $4 and job_id = $1 and not exists (select 1 from owner)
         )
         select ${EFFECT} from owner left join recorded e on true`,
        [
          ...fence(claim),
          effectKey,
          state,
          accepted ? evidenceJson(result.receipt) : null,
          accepted ? null : evidenceText(result.error),
          evidenceJson({
            effect_key: effectKey,
            generation: claim.generation,
            worker_id: claim.worker_id,
            error: accepted ? undefined : result.error,
          }),
          evidenceJson({ outcome: result.outcome, receipt: accepted ? result.receipt : undefined }),
        ],
      );
      const row = rows[0];
      if (!row) return FENCED_OUT;
      if (row.effect_key === null) {
        throw new StoreError('not_found', `job ${claim.job.job_id} has no effect ${effectKey}`);
      }
      return { ok: true, value: row };
    },

    async listEffects(jobId) {
      const { rows } = await query<EffectRow>(
        pool,
        `select ${EFFECT} from bp_effects e where job_id = $1 order by e.created_at, e.effect_key`,
        [jobId],
      );
      return rows;
    },

    async listHeldEffects(limit) {
      const { rows } = await query<EffectRow & Record<string, unknown>>(
        pool,
        `select ${EFFECT}, ${jobColumns('j', 'job$')}
           from bp_effects e
           join bp_jobs j on j.job_id = e.job_id
          where e.state = 'unknown' and j.state = 'held'
          order by e.created_at, e.effect_key
          limit $1`,
        [integer(limit, 'limit', 0)],
      );
      return rows.map((row) => {
        const effect: Record<string, unknown> = {};
        const job: Record<string, unknown> = {};
        for (const [column, value] of Object.entries(row)) {
          if (column.startsWith('job$')) job[column.slice(4)] = value;
          else effect[column] = value;
        }
        return { effect: effect as unknown as EffectRow, job: toJob(job as unknown as JobRow) };
      });
    },

    async resolveEffect(effectKey, req) {
      const resolved = RESOLVED_STATE.get(req.decision);
      if (!resolved) throw new StoreError('bad_request', `unknown decision ${JSON.stringify(req.decision)}`);
      return withTransaction(pool, async (tx) => {
        // Job before effect, the order every fenced write locks in, so the two cannot deadlock.
        const { rows: [job] } = await tx.query<{ job_id: string; state: JobState }>(
          `select job_id, state from bp_jobs
            where job_id = (select job_id from bp_effects where effect_key = $1)
              for update`,
          [effectKey],
        );
        if (!job) throw new StoreError('not_found', `no effect ${effectKey}`);
        const { rows: [before] } = await tx.query<{ state: EffectState }>(
          'select state from bp_effects where effect_key = $1 for update',
          [effectKey],
        );
        if (job.state !== 'held') {
          throw new StoreError('conflict', `job ${job.job_id} is ${job.state}, not held`);
        }
        if (!before || !['unknown', 'intent', resolved].includes(before.state)) {
          throw new StoreError('conflict', `effect ${effectKey} is already ${before?.state}`);
        }

        const { rows: [effect] } = await tx.query<EffectRow>(
          `update bp_effects e
              set state = $2::text, resend_authorized = ($2::text = 'intent'),
                  receipt = coalesce($3::jsonb, e.receipt),
                  confirmed_at = coalesce(e.confirmed_at, case when $2::text = 'confirmed' then now() end),
                  updated_at = now()
            where effect_key = $1
           returning ${EFFECT}`,
          [
            effectKey,
            resolved,
            req.decision === 'confirm' && req.receipt !== undefined ? evidenceJson(req.receipt) : null,
          ],
        );
        // Without a free attempt the job would be pending but never claimable, so the decision always
        // leaves room for one.
        const { rows: [released] } = await tx.query<JobRow>(
          `update bp_jobs j
              set state = 'pending', attempts = least(j.attempts, j.max_attempts - 1),
                  terminal_reason = null, updated_at = now()
            where job_id = $1
           returning ${JOB}`,
          [job.job_id],
        );
        await tx.query(
          `insert into bp_events (job_id, kind, detail)
           values ($1, 'effect_resolved', $2::jsonb)`,
          [
            job.job_id,
            evidenceJson({
              effect_key: effectKey,
              decision: req.decision,
              operator: req.operator,
              reason: req.reason,
              receipt: req.receipt,
              previous_state: before.state,
              generation: safeInteger(released!.lease_generation),
            }),
          ],
        );
        return { effect: effect!, job: toJob(released!) };
      });
    },
  };
}

const RESOLVED_STATE = new Map<string, EffectState>([
  ['confirm', 'confirmed'],
  ['resend', 'intent'],
  ['abandon', 'abandoned'],
]);

/** The row of a `left join` that matched nothing. */
type Nulls<T> = { [K in keyof T]: null };

function integer(value: number, field: string, min: number): number {
  if (!Number.isInteger(value) || value < min) {
    throw new StoreError('bad_request', `${field} must be an integer >= ${min}, got ${value}`);
  }
  return value;
}

function leaseLength(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new StoreError('bad_request', `a lease must last a positive number of seconds, got ${seconds}`);
  }
  return seconds;
}

/** Without an offset the instant would depend on the database session's time zone. */
function instant(value: string | null | undefined, field: string): string | null {
  if (value === null || value === undefined) return null;
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
  if (!iso.test(value) || Number.isNaN(Date.parse(value))) {
    throw new StoreError('bad_request', `${field} must be an ISO timestamp with a time zone, got ${JSON.stringify(value)}`);
  }
  return value;
}
