/**
 * Accounts for attempts whose lease expired and that no worker has taken over.
 *
 * A sweep is one statement in its own implicit transaction, so a sweeper frozen at any point holds
 * no lock and every change to a job, its attempt and its events commits together.
 */
import { query, type Pool } from '../db/pool.js';

export interface SweepOptions {
  /** Most jobs one sweep processes, oldest expiry first. Defaults to 100. */
  limit?: number;
}

/**
 * `scanned` counts every job processed. It exceeds `released + failed` only when an exhausted job
 * with an unresolved effect was parked in `held`.
 */
export interface SweepResult {
  scanned: number;
  released: number;
  failed: number;
}

const DEFAULT_LIMIT = 100;

/**
 * `attempts` is left alone: the claim already counted the attempt and an expired lease consumes it.
 * The outcome and event kind match what `claim` records when it takes over an expired lease.
 * An exhausted job with an unresolved effect goes to `held`, as `fail` in the store does, because
 * only a held job can still receive an operator decision.
 */
const SWEEP = `
with expired as materialized (
  select j.job_id, j.lease_owner, j.lease_generation, j.lease_until,
         case
           when j.attempts < j.max_attempts then 'pending'
           when exists (select 1 from bp_effects e where e.job_id = j.job_id and e.state in ('unknown', 'intent')) then 'held'
           else 'failed'
         end as next,
         'lease expired after attempt ' || j.attempts || ' of ' || j.max_attempts as reason
    from bp_jobs j
   where j.state = 'running' and j.lease_until < now()
   order by j.lease_until, j.job_id
     for update of j skip locked
   limit $1
), swept as (
  update bp_jobs j
     set state = x.next,
         lease_owner = null,
         lease_until = null,
         run_after = case when x.next = 'pending' then now() else j.run_after end,
         terminal_reason = case when x.next = 'pending' then null else x.reason end,
         updated_at = now()
    from expired x
   where j.job_id = x.job_id
     and j.lease_generation = x.lease_generation
     and j.state = 'running' and j.lease_until < now()
  returning j.job_id, j.state, j.attempts, j.max_attempts,
            x.lease_owner, x.lease_generation, x.lease_until, x.reason
), uncertain as (
  update bp_effects e set state = 'unknown', resend_authorized = false,
         last_error = 'lease expired before dispatch outcome was recorded', updated_at = now()
    from swept s where s.state = 'held' and e.job_id = s.job_id and e.state = 'intent'
), ended as (
  update bp_attempts a
     set ended_at = now(),
         outcome = 'lease_expired',
         detail = (case when jsonb_typeof(a.detail) = 'object' then a.detail else '{}'::jsonb end)
                  || jsonb_build_object('reason', s.reason, 'swept', true)
    from swept s
   where a.job_id = s.job_id and a.generation = s.lease_generation and a.ended_at is null
), logged as (
  insert into bp_events (job_id, at, kind, detail)
  select job_id, now(), 'lease_expired', jsonb_build_object(
           'state', state, 'generation', lease_generation, 'worker_id', lease_owner,
           'attempt', attempts, 'max_attempts', max_attempts,
           'lease_until', to_char(lease_until at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
           'reason', reason, 'swept', true)
    from swept
)
select count(*)::int as scanned,
       (count(*) filter (where state = 'pending'))::int as released,
       (count(*) filter (where state = 'failed'))::int as failed
  from swept`;

export async function sweep(pool: Pool, opts: SweepOptions = {}): Promise<SweepResult> {
  const limit = opts.limit ?? DEFAULT_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw Object.assign(new RangeError(`limit must be an integer >= 0, got ${limit}`), { code: 'bad_request' });
  }
  const { rows } = await query<SweepResult>(pool, SWEEP, [limit]);
  const { scanned, released, failed } = rows[0]!;
  return { scanned, released, failed };
}
