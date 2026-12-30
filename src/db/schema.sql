-- Blood Pool schema. Postgres 14+.
--
-- Rules this schema exists to enforce:
--   * Time authority is the database. Every expiry comparison uses now().
--   * Ownership is a generation. Every write on behalf of an attempt carries
--     (job_id, lease_generation, lease_owner) and is rejected when they no longer match.
--   * No statement holds a lock across the body of a job. Claiming is one statement, so a worker
--     that stalls (alive, not dead) cannot block a takeover.
--   * An external effect is recorded as intent before it is dispatched, and an effect whose
--     outcome is unknown keeps its job in `held`.

create table if not exists bp_schema_version (
  version     int primary key,
  applied_at  timestamptz not null default now()
);

create table if not exists bp_jobs (
  job_id            text primary key,
  tenant            text not null default 'default',
  adapter           text not null,
  submission_key    text,
  payload           jsonb not null default '{}'::jsonb,
  payload_digest    text not null,
  state             text not null default 'pending'
                    check (state in ('pending','running','held','completed','failed','cancelled')),
  priority          int not null default 0,
  attempts          int not null default 0,
  max_attempts      int not null default 5,
  run_after         timestamptz not null default now(),
  deadline          timestamptz,
  lease_owner       text,
  lease_generation  bigint not null default 0,
  lease_until       timestamptz,
  code_version      text,
  result            jsonb,
  terminal_reason   text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint bp_jobs_submission_unique unique (tenant, submission_key)
);

-- Claim order: priority, then run_after, then age. Partial so it stays small.
create index if not exists bp_jobs_claim_idx
  on bp_jobs (priority desc, run_after, created_at)
  where state in ('pending', 'running');

create index if not exists bp_jobs_tenant_state_idx on bp_jobs (tenant, state);
create index if not exists bp_jobs_lease_idx on bp_jobs (lease_until) where state = 'running';

create table if not exists bp_steps (
  job_id         text not null references bp_jobs(job_id) on delete cascade,
  ordinal        int not null,
  name           text not null,
  state          text not null default 'pending'
                 check (state in ('pending','running','completed','failed','skipped')),
  input_version  text,
  code_version   text,
  output         jsonb,
  started_at     timestamptz,
  completed_at   timestamptz,
  primary key (job_id, ordinal)
);

create table if not exists bp_effects (
  effect_key    text primary key,
  job_id        text not null references bp_jobs(job_id) on delete cascade,
  step_ordinal  int,
  destination   text not null,
  state         text not null default 'intent'
                check (state in ('intent','unknown','confirmed','failed','abandoned')),
  request       jsonb not null,
  receipt       jsonb,
  attempts      int not null default 0,
  last_error    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  confirmed_at  timestamptz
);

create index if not exists bp_effects_job_idx on bp_effects (job_id, state);
create index if not exists bp_effects_unknown_idx on bp_effects (state) where state = 'unknown';

create table if not exists bp_attempts (
  job_id      text not null references bp_jobs(job_id) on delete cascade,
  generation  bigint not null,
  worker_id   text not null,
  started_at  timestamptz not null default now(),
  ended_at    timestamptz,
  outcome     text,
  detail      jsonb,
  primary key (job_id, generation)
);

create table if not exists bp_artifacts (
  artifact_id   bigserial primary key,
  job_id        text not null references bp_jobs(job_id) on delete cascade,
  step_ordinal  int,
  uri           text not null,
  digest        text,
  bytes         bigint,
  created_at    timestamptz not null default now()
);

create index if not exists bp_artifacts_job_idx on bp_artifacts (job_id);

create table if not exists bp_events (
  event_id  bigserial primary key,
  job_id    text not null references bp_jobs(job_id) on delete cascade,
  at        timestamptz not null default now(),
  kind      text not null,
  detail    jsonb
);

create index if not exists bp_events_job_idx on bp_events (job_id, at);

-- Admission limits. `scope` is 'global', 'tenant:<id>' or 'service:<destination id>'.
create table if not exists bp_limits (
  scope             text primary key,
  max_running       int,
  max_cpu_ms        bigint,
  max_memory_bytes  bigint,
  updated_at        timestamptz not null default now()
);

-- A historical attempt count cannot authorize a new dispatch. Upgrade conservatively:
-- pending intents created by older operators require reconciliation on a lookup miss.
alter table bp_effects add column if not exists resend_authorized boolean not null default false;

create table if not exists bp_workers (
  worker_id text primary key,
  host text not null,
  queues text[] not null,
  concurrency integer not null check (concurrency > 0),
  draining boolean not null default false,
  seen_at timestamptz not null default now()
);

create index if not exists bp_jobs_worker_idx on bp_jobs (lease_owner) where state = 'running';

insert into bp_schema_version (version) values (1), (2), (3) on conflict do nothing;

-- Reference claim statement. One statement, no lock held afterwards:
--
--   with candidate as (
--     select job_id from bp_jobs
--      where attempts < max_attempts
--        and ( (state = 'pending' and run_after <= now())
--           or (state = 'running' and lease_until < now()) )
--      order by priority desc, run_after, created_at
--      for update skip locked
--      limit 1
--   )
--   update bp_jobs j
--      set state = 'running',
--          lease_owner = $1,
--          lease_generation = j.lease_generation + 1,
--          lease_until = now() + make_interval(secs => $2),
--          attempts = j.attempts + 1,
--          updated_at = now()
--     from candidate c
--    where j.job_id = c.job_id
--   returning j.*;
--
-- A job whose attempts already reached max_attempts is not claimable: the sweeper (expired lease)
-- or the worker's fail(retry: false) makes it terminal. A released attempt must not consume the
-- retry budget, so `attempts` is restored on release.
--
-- Reference fenced write. Every mutation of a job, step or effect row on behalf of an attempt
-- must join this predicate:
--
--   where job_id = $job and lease_generation = $generation and lease_owner = $worker
--     and lease_until > now()
