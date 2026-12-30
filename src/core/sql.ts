/** Column lists, row mapping and the SQL shared by the store and the sweeper. */
import type { EffectRecord, JobEvent, JobRecord, StepRecord } from '../contract.js';

/** A record as Postgres returns it: `bigint` columns are still strings. */
type Row<T, BigintColumn extends keyof T = never> = Omit<T, BigintColumn> & Record<BigintColumn, string>;

export type JobRow = Row<JobRecord, 'lease_generation'>;
export type StepRow = Row<StepRecord>;
export type EffectRow = Row<EffectRecord>;
export type EventRow = Row<JobEvent, 'event_id'>;

/**
 * Timestamps are formatted by Postgres so they keep their microseconds. A JS Date stops at
 * milliseconds, and a truncated `created_at` used as a page cursor would skip rows.
 */
function columns(alias: string, plain: string[], timestamps: string[], prefix: string): string {
  return [
    ...plain.map((name) => `${alias}.${name} as ${prefix}${name}`),
    ...timestamps.map(
      (name) =>
        `to_char(${alias}.${name} at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${prefix}${name}`,
    ),
  ].join(', ');
}

export const jobColumns = (alias: string, prefix = ''): string =>
  columns(
    alias,
    [
      'job_id', 'tenant', 'adapter', 'submission_key', 'payload', 'payload_digest', 'state', 'priority',
      'attempts', 'max_attempts', 'lease_owner', 'lease_generation', 'code_version', 'result',
      'terminal_reason',
    ],
    ['run_after', 'deadline', 'lease_until', 'created_at', 'updated_at'],
    prefix,
  );

export const stepColumns = (alias: string): string =>
  columns(
    alias,
    ['job_id', 'ordinal', 'name', 'state', 'input_version', 'code_version', 'output'],
    ['started_at', 'completed_at'],
    '',
  );

export const effectColumns = (alias: string): string =>
  columns(
    alias,
    [
      'effect_key', 'job_id', 'step_ordinal', 'destination', 'state', 'request', 'receipt', 'attempts',
      'last_error',
    ],
    ['created_at', 'updated_at', 'confirmed_at'],
    '',
  );

export const eventColumns = (alias: string): string =>
  columns(alias, ['event_id', 'job_id', 'kind', 'detail'], ['at'], '');

export const toJob = (row: JobRow): JobRecord => ({
  ...row,
  lease_generation: safeInteger(row.lease_generation),
});

export const toEvent = (row: EventRow): JobEvent => ({ ...row, event_id: safeInteger(row.event_id) });

/** Parses a `bigint`, failing rather than rounding a value a JS number cannot hold. */
export function safeInteger(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new RangeError(`${value} is not a safe integer`);
  return parsed;
}

/**
 * State of job `j` once no retry is left. Marking it `failed` would bury an effect whose outcome is
 * still unknown, so such a job is parked for an operator instead (invariant 5).
 */
export const STATE_WITHOUT_RETRY = `case when exists (
    select 1 from bp_effects e where e.job_id = j.job_id and e.state in ('unknown', 'intent')
  ) then 'held' else 'failed' end`;
