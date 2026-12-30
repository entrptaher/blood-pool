# 27. Durable execution implementations: source-level mechanisms

30 December 2026 · Research only · Subsystem: durable execution (workflows that survive crashes, restarts and deployments)

**Scope.** This report reads the *actual persistence and claim mechanics* of ten candidates rather than their marketing. Reports 05, 08, 12, 16, 17 and 19 already map the field and the Blood-native projects; this one does not repeat them. It re-opens the Postgres code paths of River, Oban, DBOS, Hatchet and Artery (the parts report 12 summarized but did not quote) and uses reports 05/16/17/19, which performed their own source reads, for Temporal, Restate, DBOS, Hatchet, Inngest, Vercel Workflow, Artery and blood-jobs. Nothing was installed, built, run, or benchmarked.

## Evidence labels

Every non-obvious claim carries one label:

- **read-in-source** — I read the file (via `gh api` raw content) or a cited report read the file; a URL and, where available, a commit SHA or tag is given.
- **vendor-claim** — a vendor doc, pricing page, blog or changelog statement; not independent.
- **your-inference** — my deduction from code I read or from the cited reports. Never presented as fact.

Commit SHAs pinned during this pass (2026-12-30): River `b1569b8e9badc68cda8116c79bd34ac93c4827f2` (master); Oban `a996d1c85e023c90be87da289aafe89d99f0ad6e` (tag v2.24.3); DBOS `92efdb3172cfb81fc9c83e313e062642dda1b11a` (main); Hatchet `61a3e15c94c04473c49de584ad51073957536fd3` (main); Artery `f53deecd683a3f7723eb0c5134a4299909ec4a90` (report 17 pin).

---

## 1. The four Postgres mechanisms, read from source

These four recur in every correct design and are the substance of Question 1. I state what each project actually writes.

### Claim columns and the claim query

| Project | Claim is | Fencing token / attempt counter | Lease / heartbeat | read-in-source |
|---|---|---|---|---|
| River | `state='available'` → `FOR UPDATE SKIP LOCKED`, then `UPDATE SET state='running', attempt=attempt+1, attempted_at=now, attempted_by=` | `attempt` (smallint) incremented at claim | no per-job lease in OSS; a rescuer requeues by age (`attempted_at < stuck_horizon`, default 1 h) | [river_job.sql](https://github.com/riverqueue/river/blob/b1569b8e9badc68cda8116c79bd34ac93c4827f2/riverdriver/riverpgxv5/internal/dbsqlc/river_job.sql) |
| Oban | `state="available"` … `lock("FOR UPDATE SKIP LOCKED")` via a CTE “optimization fence”, then `inc attempt, set state="executing", attempted_at=now, attempted_by=[node,uuid]` | `attempt` incremented; **`attempted_at` is reused as the claim token** | no lease in OSS; Lifeline moves `executing`→`available` after 1 h and “may cause duplicate execution” | [basic.ex](https://github.com/oban-bg/oban/blob/a996d1c85e023c90be87da289aafe89d99f0ad6e/lib/oban/engines/basic.ex) |
| DBOS | dequeue = atomic `ENQUEUED`→`PENDING` with `FOR UPDATE SKIP LOCKED` (verified `with_for_update(skip_locked=True)` in report 05) | `attempt`-style via `recovery_attempts`; ownership via `executor_id`, `owner_xid` (“token of the execution that currently owns the workflow”), `creator_xid` (immutable insert token) | `lease_expiration` heartbeat; recovery re-enqueues PENDING on a fresh dequeue | [system_database.py](https://github.com/dbos-inc/dbos-transact-py/blob/92efdb3172cfb81fc9c83e313e062642dda1b11a/dbos/_schemas/system_database.py) + report 05 |
| Artery | run slices: replay, commit ≤ `step_budget` new steps, replay again; `DEFAULT_LEASE_MS = 30_000` | **generation checked on every write** (`LeaseLost` / `Busy`), renewal for queued claims | lease per claim, renewed on progress | [store.blood](https://github.com/DavideCarvalho/artery/blob/f53deecd683a3f7723eb0c5134a4299909ec4a90/packages/artery-durable-sql/store.blood) + report 17 |
| Hatchet | queue rows with `FOR UPDATE SKIP LOCKED` | engine-managed; durable event log entry keyed by kind + idempotency key | engine-managed dispatcher stream | [queue.sql](https://github.com/hatchet-dev/hatchet/blob/61a3e15c94c04473c49de584ad51073957536fd3/pkg/repository/sqlcv1/queue.sql) + report 05 |

**The decisive difference is in the completion write**, not the claim. Oban's `ack_query` fences every final write with `WHERE id = :id AND state IN (:states) AND attempted_at = :job.attempted_at` ([basic.ex:583-587](https://github.com/oban-bg/oban/blob/a996d1c85e023c90be87da289aafe89d99f0ad6e/lib/oban/engines/basic.ex)). That `attempted_at` equality is a real fencing token: a stale worker whose job was re-claimed (new `attempted_at`) cannot complete or fail it. DBOS does the equivalent with `owner_xid`/`executor_id`, and Artery with the run generation ([report 17](17-artery-and-bloodwright.md)). **River does not compare `attempt` on completion**: `JobSetStateIfRunningMany` applies the final state when `river_job.state = 'running'` ([river_job.sql](https://github.com/riverqueue/river/blob/b1569b8e9badc68cda8116c79bd34ac93c4827f2/riverdriver/riverpgxv5/internal/dbsqlc/river_job.sql)) — it does not ask “is `attempt` still the one I claimed?”. That is the source-level shape of the open bug [river#1599](https://github.com/riverqueue/river/issues/1599): a late result from attempt 1 can overwrite attempt 2, because attempt 2 has already set `state='running'` again.

### Outbox (enqueue inside the business transaction)

- **River**: `InsertTx`/`InsertManyTx` run the insert inside the caller's `pgx` transaction, so the job row commits or rolls back with the business row ([CHANGELOG](https://github.com/riverqueue/river/blob/master/CHANGELOG.md), vendor-claim framing; the driver `JobInsertFull`/`JobInsertFastMany` are single-statement inserts that work inside a caller transaction, read-in-source). This is a true transactional outbox.
- **DBOS**: workflow start and `send`/`set_event` are transactional; enqueued work is the `workflow_status` row itself (report 05, read-in-source). The `notifications` table is the outbox for events.
- **blood-jobs**: `insert_in` accepts the application's transaction; `complete_in` checks running state, worker, claim generation and expiry so a lost lease rolls back the surrounding SQL writes (report 16, read-in-source).
- **Oban**: standard `Repo` insert in the app transaction (read-in-source by convention of the engine; vendor-claim for the "atomic with business data" guarantee).
- **Artery**: queue worker can `push` within a business transaction and `start_with_key` for workflows (report 17, read-in-source).

### Idempotency key (submission-side)

- **River**: partial unique index `river_job_unique_idx ON river_job (unique_key) WHERE unique_key IS NOT NULL AND unique_states IS NOT NULL AND river_job_state_in_bitmask(unique_states, state)`; insert uses `ON CONFLICT (unique_key) … DO NOTHING` and reports `unique_skipped_as_duplicate` ([CHANGELOG](https://github.com/riverqueue/river/blob/master/CHANGELOG.md), [river_job.sql](https://github.com/riverqueue/river/blob/b1569b8e9badc68cda8116c79bd34ac93c4827f2/riverdriver/riverpgxv5/internal/dbsqlc/river_job.sql), read-in-source).
- **DBOS**: `deduplication_id` column (read-in-source, [system_database.py](https://github.com/dbos-inc/dbos-transact-py/blob/92efdb3172cfb81fc9c83e313e062642dda1b11a/dbos/_schemas/system_database.py)).
- **Oban**: `unique` job field (`fields: args|meta|queue|worker`, `period`, `states`, `timestamp`) enforced by `insert_unique … ON CONFLICT` ([basic.ex:459+](https://github.com/oban-bg/oban/blob/a996d1c85e023c90be87da289aafe89d99f0ad6e/lib/oban/engines/basic.ex), read-in-source).
- **Artery**: `SELECT id FROM durable_runs WHERE idempotency_key = :key` in `start_with_key` (read-in-source, store.blood).
- **Vercel Workflow** (not Postgres-native but the reference): a hook token is the run-level key; a stable `stepId` is the step idempotency key (report 05, read-docs).

### Step checkpoint + divergence

| Project | Checkpoint key | Re-run on resume | Divergence check |
|---|---|---|---|
| DBOS | `(workflow_uuid, function_id)` in `operation_outputs` | re-run function from top, call counter replays outputs | name check → `DBOSUnexpectedStepError` |
| River | resumable step name, checkpoint persisted in the job transaction, optional cursor | re-run job, completed `ResumableStep`s skipped; code outside steps re-runs | none (name-keyed, silent drift) |
| Artery | run id + sequence position | replay; completed steps return recorded JSON | position/kind/name mismatch → nondeterminism error |
| Hatchet | durable event log entry; task re-queued after eviction | task function re-runs, engine replays log to checkpoint | entry kind + idempotency key → `NonDeterminismError` |
| Temporal | append-only event history | replay vs history | deterministic sandbox + command comparison |
| Restate | journal per invocation | handler re-runs, journal replays | command-sequence check → `RT0016` |
| Vercel Workflow | append-only event log (dense slots) | replay vs log | replay divergence → `CORRUPTED_EVENT_LOG` |
| Inngest | memoized step result by SHA-1 step ID | function re-invoked over HTTP | none |

---

## 2. Per-candidate profiles

For each: **license / language / what is persisted and when / deterministic replay vs re-execution / lost-ack or uncertain side effect / waits (signals, sleep, timers) / versioning on deploy / multi-worker ownership and lease / self-hosting footprint / maturity**.

### Temporal
- **License/language**: MIT server, MIT/Apache SDKs; Go server, SDKs in TS/Go/Java/Python/.NET/Ruby/Rust (report 12 read-in-source license; report 05).
- **Persisted**: append-only event history plus mutable execution state in the database; activity inputs/outputs recorded in history; workflow code itself is not persisted (replayed from the worker). Writes happen as the server appends events per command.
- **Model**: deterministic replay of workflow code against history. TS sandboxes in `node:vm` with patched `Date`/`Math.random`; Go uses a coroutine scheduler plus `workflowcheck`; Python a sandbox (report 05 read-source).
- **Lost-ack/uncertain**: at-least-once; activities must be idempotent or carry keys; heartbeat + start-to-close timeouts bound in-flight activities; schedule-to-close/start-to-close distinguish lost replies.
- **Waits**: signals, `sleep` timers (up to 100 years on Cloud), local activities, queries.
- **Versioning**: `patched()/getVersion` markers (name `core_patch` verified); Worker Versioning with Build IDs, deployment pinning, `continue-as-new`.
- **Multi-worker**: sticky execution cache, task queues, shard ownership in the history service.
- **Footprint**: server binaries (frontend + history + matching + worker) plus a database (Cassandra/Postgres/MySQL) plus optional Elasticsearch; `temporal server start-dev` is one binary on SQLite (report 05).
- **Maturity**: dominant; the most operational burden per report 05's cited community blog.

### Restate
- **License/language**: BSL 1.1 server (Apache-2.0 after 4 years, no managed Restate service), MIT SDKs; Rust server, thin SDKs in TS/Java/Rust/Go/Python (report 05 read-source).
- **Persisted**: per-invocation journal plus state/timers/promises in a RocksDB partition store replicated by the Bifrost log. Journal entries written per `ctx.run`/state/call/sleep.
- **Model**: journaled replay — handler re-runs, recorded entries replayed, continues at first unrecorded entry; the SDK checks the command sequence (`RT0016`). Not fully deterministic (context calls, map iteration not enforced).
- **Lost-ack/uncertain**: if a connection drops during `ctx.run`, the old attempt keeps running and its side effects happen; the result is discarded. Idempotency keys and awakeables.
- **Waits**: sleep, `awakeable`/promise, virtual objects (keyed exclusivity), workflow signals.
- **Versioning**: immutable versioned deployments; invocation pinned; `restate invocations pause/resume <id> --deployment <new>` with a journal-compatible build.
- **Multi-worker**: partitions with a leader per partition (log replication); 24,000 invoker concurrency/node (1.8).
- **Footprint**: single binary (or N Restate nodes); no external DB; on-disk RocksDB.
- **Maturity**: v1.8.x, BSL is the adoption constraint; $20M Series A 2026-09 (report 05).

### DBOS
- **License/language**: MIT library, proprietary enterprise add-ons; Python/TS/Go/Java. The SDK **is** the engine (report 05 read-source).
- **Persisted**: `workflow_status` row (status, `executor_id`, `owner_xid`, `creator_xid`, `application_version`, `application_id`, `queue_name`, `priority`, `recovery_attempts`, `deduplication_id`, `delay_until_epoch_ms`, `suspend_key`…), `operation_outputs` keyed by `(workflow_uuid, function_id)`, `workflow_input/output`, `notifications` (read-in-source, system_database.py). A step output is recorded when the step returns; recovery re-runs from the top.
- **Model**: re-execution from the top with a call counter mapping each step to its recorded output; name check on replay. Developer duty for determinism.
- **Lost-ack/uncertain**: retries + `DBOS.patch` + transactional `send`; the dequeue-to-PENDING transition admits exactly one runner; `deduplication_id` for submission dedup.
- **Waits**: `sleep` (`delay_until_epoch_ms`), `recv`/`set_event` (`suspend_key` topic), workflow events.
- **Versioning**: `application_version` = MD5 of sorted source + DBOS version + app name; recovery/dequeue only run workflows whose version matches local; `DBOS.patch` markers; fork; auto-upgrade is Enterprise.
- **Multi-worker**: `FOR UPDATE SKIP LOCKED` dequeue, `executor_id`/`owner_xid` fencing, recovery re-enqueues PENDING.
- **Footprint**: Postgres only (SQLite default when no URL). No queue server.
- **Maturity**: production; vendor benchmark 43K no-op workflows/s, 12.1K queued/s on one server (vendor-claim, report 05).

### Hatchet
- **License/language**: MIT; Go engine, SDKs Go/Python/TS/Ruby over gRPC.
- **Persisted**: normal DAG tasks plus a durable event log (`v1_durable_event_log_entry`) for durable tasks; Postgres is source of truth (report 05 read-source).
- **Model**: two worlds — DAG scheduling (no replay) and durable tasks (wait/spawn writes a checkpoint, task evicted and re-queued, function re-runs + log replayed). No memoized `step.run`; side effects go into child tasks.
- **Lost-ack/uncertain**: at-least-once; durable child dispatch keyed by child input with sorted JSON keys.
- **Waits**: sleep, event, spawn children; eviction.
- **Versioning**: no `patched()`; drain old definitions for breaking changes; in-flight DAG code choice undocumented (report 05 open question).
- **Multi-worker**: `SKIP LOCKED` queue, optional RabbitMQ engine message queue, gRPC dispatcher stream; slots/fairness (round-robin).
- **Footprint**: Postgres + one engine binary; embedded mode starts its own Postgres.
- **Maturity**: 8.5K stars, active, MIT.

### Inngest
- **License/language**: SSPL server (Apache-2.0 date-based), SDKs; Go server, SDKs TS/Python/Go/Rust.
- **Persisted**: memoized step results keyed by SHA-1 step ID; run state + queue in Redis (Lua), history/config in Postgres/SQLite.
- **Model**: re-invoke the function over HTTP with saved step results; TS v4 “checkpointing” runs steps inline until a wait. Not deterministic (no clock/RNG patching).
- **Lost-ack/uncertain**: at-least-once; idempotency via step keys; opcodes.
- **Waits**: `sleep` and `waitForEvent` opcodes; flow control (concurrency, throttle, rate limit, debounce, priority, batching).
- **Versioning**: resume uses current code, match by step ID; renaming a step re-runs its side effect (docs).
- **Multi-worker**: Redis Lua + server executors.
- **Footprint**: `inngest start` binary + Redis (+ Postgres in production; embedded Redis in dev is not snapshotted — [inngest#5492](https://github.com/inngest/inngest/issues/5492)).
- **Maturity**: GA TS SDK v4 2026-03; SSPL is the adoption constraint.

### Vercel Workflow (Workflow SDK / “WDK”)
- **License/language**: Apache-2.0 SDK; TS/JS (optional QuickJS WASM).
- **Persisted**: append-only per-run event log with dense slots + entity tables (`workflow_events`, `workflow_steps`, `workflow_hooks`, `workflow_waits`…); Postgres world via graphile-worker.
- **Model**: event-sourced replay; compiler transform (`"use workflow"` / `"use step"`) + VM sandbox with seeded RNG and fixed clock; replay divergence → `CORRUPTED_EVENT_LOG`.
- **Lost-ack/uncertain**: at-least-once; `stepId` is the documented idempotency key; hook token reserves run-level idempotency.
- **Waits**: `sleep`, hooks (human approval), `experimental_lock`, `experimental_rateLimit`.
- **Versioning**: deployment pinning on Vercel; Postgres world pins to a build only if `WORKFLOW_POSTGRES_DEPLOYMENT_ID` is set; otherwise deploys continue runs on new code (divergence risk); `continue-as-new` restart-with-state.
- **Multi-worker**: single-orchestrator-per-run with an in-band writer fence; at most one writer.
- **Footprint**: hosted (Vercel Functions) or self-hosted Postgres world — but compute still needs a Functions-like layer; local world is file-based (report 05).
- **Maturity**: GA 2026-04-16; the “explicit directives” design.

### Artery (Blood, SQL-backed workflows)
- **License/language**: MIT (read-in-source, LICENSE, “Copyright 2026 Davide Carvalho”); Blood.
- **Persisted**: `durable_runs` with an `idempotency_key` column; run executed in slices — replay, execute ≤ `step_budget` new steps (default 1), commit, replay again; no transaction open while the workflow runs (read-in-source, store.blood). Completed steps return their recorded JSON.
- **Model**: replay with divergence detection: step key = run id + sequence position; position/kind/name change → nondeterminism error.
- **Lost-ack/uncertain**: at-least-once; `start_with_key` dedups submission; a lost report whose commit succeeded is recognized on retry (report 17).
- **Waits**: signals (approval), durable sleep/waits; queue keeper renews leases.
- **Versioning**: no patch API identified; replay is sensitive to step position/kind/name; fleet mode pins a worker protocol.
- **Multi-worker**: lease + generation takeover; renewal for queued claims; a late write cannot commit after a generation advance, but the browser may already have acted (report 17).
- **Footprint**: embedded SQL worker (Postgres/SQLite) or an HTTP fleet service; no DB-external required service.
- **Maturity**: ~0.28.x, single author; 490 trivial steps/s claimed with one Postgres worker (vendor-claim, report 17).

### blood-jobs (Blood)
- **License/language**: MIT (read-in-source, LICENSE); Blood.
- **Persisted**: jobs + claims in SQL (Postgres/SQLite); `complete_in` checks running state, worker, claim generation and expiry (report 16 read-source).
- **Model**: queue, not a workflow engine — no replay, no step checkpoints.
- **Lost-ack/uncertain**: acknowledgement errors counted after removal; an uncommitted completion leads to another attempt after expiry + rescue; no remote receipt.
- **Waits**: 60 s lease / 30 s rescue defaults; delays.
- **Versioning**: none.
- **Multi-worker**: coordinator renews ~20 s and rescues up to 100 expired jobs per poll; claim generation + expiry checks.
- **Footprint**: Postgres/SQLite in-process; **`insert_in` accepts the caller's transaction** (outbox).
- **Maturity**: v0.3.0, one author, CI green.

### River (Go)
- **License/language**: MPL-2.0 (gh api `.license`); Go engine + `riverdriver`; SDKs Go/Java/Ruby/Rust/TS (Python insert-only).
- **Persisted**: one `river_job` row per job (see §1); resumable steps add transactional checkpoints/cursors but keep a single row plus checkpoint state.
- **Model**: re-execution; **resumable steps** (`ResumableStep`/`ResumableStepCursor`, [resumable.go](https://github.com/riverqueue/river/blob/b1569b8e9badc68cda8116c79bd34ac93c4827f2/resumable.go)) skip already-completed named steps and re-run code outside steps. Not deterministic replay, no divergence check.
- **Lost-ack/uncertain**: at-least-once; the rescuers (scheduler for `scheduled`/`retryable`, rescuer for stuck `running`) are age-based; docs say rescue may run “potentially alongside an existing execution attempt” (vendor-claim). The missing `attempt` comparison (§1) is the concrete gap.
- **Waits**: `scheduled_at` delays, periodic jobs via a leader-elected loop; no OSS first-class signals/wait-for-event (workflows are Pro).
- **Versioning**: OSS has no patch markers; resumable step names are the checkpoint key, so renaming re-runs the step (your-inference from resumable.go). Full workflows/sequences are **River Pro** ($125/mo, vendor-claim).
- **Multi-worker**: `SKIP LOCKED`, `attempt` counter, no heartbeat in OSS.
- **Footprint**: Postgres only (SQLite experimental since v0.40.0); a library, no server.
- **Maturity**: 0.51.x, still 0.x, two maintainers, widely deployed (report 12).

### Oban (Elixir)
- **License/language**: Apache-2.0 (Web/Met now free); Elixir (+ `oban-py`).
- **Persisted**: `oban_jobs` row (`state`, `attempt`, `attempted_at utc_datetime_usec`, `attempted_by`, `scheduled_at`, `args`, `meta`, `unique`, `max_attempts`).
- **Model**: re-execution; discrete jobs, no replay and no OSS workflow layer (`oban_workflows` + `await_signal` + saga are **Pro**, $150/mo per app).
- **Lost-ack/uncertain**: at-least-once; the `attempted_at` fencing token (§1) rejects stale completion; Lifeline is the duplicate-execution risk documented by Oban itself.
- **Waits**: `scheduled_at` delay + cron (leader); no OSS signals.
- **Versioning**: none in OSS; the code running a job is whatever the BEAM has deployed.
- **Multi-worker**: a leader node runs stager/cron/pruner/Lifeline; workers claim via `SKIP LOCKED`.
- **Footprint**: Postgres 14+ / MySQL 8.4+ / SQLite 3.37+.
- **Maturity**: v2.24.x, one main maintainer, widely used.

---

## 3. Question 1 — smallest correct Postgres-only design, and the closest project

**Smallest genuinely-correct design.** A *library* (no server) with four tables/mechanisms is sufficient and, by the evidence above, necessary:

1. **Run/job table with claim columns**: `state`, `owner_id`, `generation` (or `attempt`), `lease_expires_at`, `scheduled_at`, `priority`. Claim = `SELECT … FOR UPDATE SKIP LOCKED` then `UPDATE SET owner=:me, generation=generation+1, lease=now()+:t, state='running'`.
2. **Fencing token compared at every write**: every heartbeat, step-result and final-state write must carry `WHERE id = :id AND generation = :seen`. This is the one thing that stops a stale worker from committing after takeover.
3. **Step-checkpoint table** keyed by `(run_id, ordinal)` plus a `(run_id, name)` sanity check, written atomically with advancing the run's position; resume = re-run the function and return recorded results; mismatch = held-for-review, not silently accepted.
4. **Transactional outbox + idempotency key**: enqueue the first unit of work in the same transaction as the business write; a partial unique index on `idempotency_key` for submission dedup. Timers are `scheduled_at` plus `LISTEN/NOTIFY` (or 1–5 s polls).

A fifth, small addition — a `code_version` string stamped on the run and checked on resume, with an optional patch-marker — avoids the replay-divergence trap when the function changes mid-run.

**Mechanism → project that already implements it (read-in-source):**

| Mechanism | Best existing implementations |
|---|---|
| Claim columns + `SKIP LOCKED` claim | DBOS, River, Oban, Artery, Hatchet |
| Fencing token **compared on write** | Oban (`attempted_at = :seen`), DBOS (`owner_xid`/`executor_id`), Artery (generation) — **River lacks this** (#1599) |
| Transactional outbox | River `InsertTx`, DBOS `send`, blood-jobs `insert_in`, Artery push |
| Submission idempotency key (partial unique index) | River `unique_key`, DBOS `deduplication_id`, Oban `unique`, Artery `idempotency_key` |
| Step checkpoint + divergence/name check | DBOS (`function_id` + `DBOSUnexpectedStepError`), Artery (position+kind+name), Temporal/Restate/Vercel Workflow (replay engines) |
| Run code-version + patch markers | DBOS (`application_version` + `DBOS.patch`), Temporal (`patched()`), Vercel (deployment pinning) |

**Closest project: DBOS.** It is the only read candidate that ships *all five* mechanisms as one Postgres library: transactional workflow start (outbox), `SKIP LOCKED` dequeue with `owner_xid`/`executor_id` fencing, `deduplication_id`, call-counter step checkpoints with a name check, timers/`recv` events, `application_version` + `DBOS.patch`. If you want a smaller Go reference and only accept OSS, **River is the nearest, but it is not "genuinely correct" as-is**: it has the outbox and idempotency key but its completion write does not compare the attempt, so it reproduces the stale-owner bug (#1599) that Oban and DBOS fence out. (Oban has the cleanest fencing token but stops at the queue layer — workflows are Pro.)

**your-inference** (stated as such): for Blood Pool, "reuse DBOS's schema/mechanisms as the reference (or vendor them as Postgres tables), and don't build a replay engine" is the defensible call — the five mechanisms are small, well-understood, and already proven in DBOS and Oban, whereas a full deterministic-replay engine (Temporal/Restate/WDK) is a large, separately-hardened component with no independent correctness evidence (§4 of report 12).

---

## 4. Question 2 — benchmarking on 16 vCPU / 32 GB

**Feasible on one box (all Postgres/embedded or single-binary):** DBOS, River, Oban, Artery, blood-jobs, Hatchet (embedded Postgres), Restate (single binary), Inngest (`inngest start` + local Redis), Temporal (self-hosted with Postgres, or dev server — though a fair run wants a real Postgres + production server topology).

**Not fairly benchmarkable on your box:** Vercel Workflow's real execution layer is Vercel Functions; the Postgres world is only the storage half, so an on-box run measures a local queue, not the product. Treat it as a hosted control or skip it. (Artery and blood-jobs assume a Blood toolchain — pin it exactly.)

**Measure correctness first, speed second.** Independent correctness evidence for these engines is essentially nonexistent (report 12, finding 7), so the differentiator is crash-injection behaviour, not throughput.

1. **Crash injection on the worker** at fixed points: after claim, mid-step, after the external effect but before the ack, after the ack but before commit, and after commit but before the client gets the reply. For each: assert exactly-once *visible* completion, no lost job, no silent duplicate, and no stale write accepted after a second worker has taken over.
2. **The uncertain-side-effect test** (the hard one): a recording receiver with *and* without idempotency support. A `kill -9` after it accepts the request but before the ack must yield either one delivered effect (receiver dedups) or an explicitly-surfaced `unknown`/`held` state — never an automatic silent success. This directly tests River's missing fence vs Oban/DBOS's fence.
3. **Split-brain / takeover**: start two workers on the same run; kill one; let a rescue/takeover fire; verify the old worker's late completion is rejected and the new worker's result is the committed one.
4. **Deploy mid-run**: change the function's step sequence and observe divergence policy — DBOS/Temporal/Vercel should detect or pin; River/Oban (rename) should be shown re-running the renamed step.
5. **Postgres-level faults**: `pg_terminate_backend` on the worker's transaction, and a Postgres restart; verify no enqueued-then-lost job (outbox) and that `NOTIFY` loss does not lose wakeups.

**Then throughput/latency under a fixed, at-least-once, `synchronous_commit=on` durability level:** jobs/s at 16 vCPU, p50/p99 end-to-end latency, worker CPU-seconds/memory RSS, dead-tuple growth over time (Postgres-as-queue cost, report 12), and replay/resume cost per step (CPU time to resume step N). Hold constant: same Postgres version, same handler (a no-op *and* one realistic external side effect), same machine, pinned compiler/deps, warm vs cold separated.

**Correctness bar before any speed claim:** a contender that (a) loses a job on kill, (b) double-executes the uncertain side effect silently, or (c) accepts a stale write after takeover is disqualified regardless of throughput.

---

## 5. Citations (pinned)

- River `b1569b8e9badc68cda8116c79bd34ac93c4827f2`: [river_job.sql](https://github.com/riverqueue/river/blob/b1569b8e9badc68cda8116c79bd34ac93c4827f2/riverdriver/riverpgxv5/internal/dbsqlc/river_job.sql), [resumable.go](https://github.com/riverqueue/river/blob/b1569b8e9badc68cda8116c79bd34ac93c4827f2/resumable.go), [CHANGELOG.md](https://github.com/riverqueue/river/blob/master/CHANGELOG.md), [river#1599](https://github.com/riverqueue/river/issues/1599).
- Oban `a996d1c85e023c90be87da289aafe89d99f0ad6e` (v2.24.3): [engines/basic.ex](https://github.com/oban-bg/oban/blob/a996d1c85e023c90be87da289aafe89d99f0ad6e/lib/oban/engines/basic.ex).
- DBOS `92efdb3172cfb81fc9c83e313e062642dda1b11a`: [system_database.py](https://github.com/dbos-inc/dbos-transact-py/blob/92efdb3172cfb81fc9c83e313e062642dda1b11a/dbos/_schemas/system_database.py).
- Hatchet `61a3e15c94c04473c49de584ad51073957536fd3`: [queue.sql](https://github.com/hatchet-dev/hatchet/blob/61a3e15c94c04473c49de584ad51073957536fd3/pkg/repository/sqlcv1/queue.sql).
- Artery `f53deecd683a3f7723eb0c5134a4299909ec4a90`: [store.blood](https://github.com/DavideCarvalho/artery/blob/f53deecd683a3f7723eb0c5134a4299909ec4a90/packages/artery-durable-sql/store.blood).

Prior reports used for candidates not re-fetched here (their own read-source citations hold): [05-durable-workflows.md](05-durable-workflows.md), [12-wider-queue-workflow-landscape.md](12-wider-queue-workflow-landscape.md), [16-bloodkit-and-blood-jobs.md](16-bloodkit-and-blood-jobs.md), [17-artery-and-bloodwright.md](17-artery-and-bloodwright.md), [19-vercel-workflow-and-sandbox.md](19-vercel-workflow-and-sandbox.md).

No software was installed, built, run, or benchmarked; this is source review plus arithmetic on published records.
