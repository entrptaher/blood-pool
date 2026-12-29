# 04. Incumbents: BullMQ, varmq, Crawlee

Status: research only. No design, no code, no commit. Date of evidence: 2026-12-28.
Purpose: record what a Blood-language "blood pool" (queue + worker pool + browser crawler engine) must match or beat.

Evidence tags used in every claim: `[read-source]` code read in a shallow clone, `[read-docs]` official docs, `[issue]` GitHub issue or discussion, `[blog]` blog post, `[unverified]` not checked against a primary source.

Snapshots studied (shallow clones, read 2026-12-28):

| Project | Repo | Version / commit |
|---|---|---|
| BullMQ | https://github.com/taskforcesh/bullmq | 6.9.3, `dd887aa` |
| varmq | https://github.com/goptics/varmq (plus redisq, sqliteq, benchmarks, vartop) | v1.11.0, `e7af64a` |
| Crawlee | https://github.com/apify/crawlee | 4.0.2 (v4 GA 2026-12-03), `1e2b823` |

Document layout: Part 0 is the cross-project summary and the feature matrix. Part 1 is BullMQ, Part 2 is varmq and Part 3 is Crawlee. Each Part holds sections A to G, the pain-point catalogue and the per-project matrix rows. Inside a Part, the headings use the original numbering.

## Part 0. Cross-project summary

### 0.1 Headline findings (each is backed in Parts 1 to 3)

1. No incumbent covers the whole scope. BullMQ is a durable job queue with no browser knowledge. Crawlee is a crawler with a browser pool and autoscaler but a weak queue (no delay, no priority, no flows, implicit delivery). varmq is an in-process typed worker pool with optional Redis/SQLite durability, no retries and no browser support. [derived from Parts 1-3]
2. BullMQ and Crawlee both give at-least-once delivery, and both detect a dead worker only by lock expiry. In BullMQ the lock timer runs on the same event loop as the job, so a blocked loop causes duplicate runs (issue #5347). In Crawlee the lock is a 3 minute timestamp with no heartbeat (issue #2849). [read-source, issue]
3. varmq in-memory queues give at-most-once. Its redisq/sqliteq adapters give at-least-once with a visibility timeout, but they have no retry limit and no dead-letter queue, so a poison job loops. [read-source]
4. Isolation is weak everywhere. BullMQ offers process or thread isolation with no memory, CPU, network or per-job timeout limits. Crawlee and varmq offer none (Crawlee: browser contexts only). [read-source]
5. The recurring pain classes are: Node event-loop starvation (lock renewal, Redis connection death), Redis constraints (noeviction, single-slot queues, long Lua scripts), Chrome lifecycle (zombie processes, "Target closed", page.close() that never settles), and autoscaler heuristics based on coarse system signals. [issue]
6. All published benchmarks are vendor-run or author-run. No independent reproducible benchmark was found for any of the three. Details and flags are in section C of each Part. [read-docs, blog]
7. Hard-to-copy assets: BullMQ has a 6-language client set that shares one script set, Bull Board and Taskforce.sh dashboards, plus Pro features (groups, batches). Crawlee has fingerprint-suite, session/proxy binding, the Apify platform and a Python port. varmq has a typed Go API and small footprint but one effective maintainer (about 387 of about 400 contributions). [read-docs, read-source]
8. Missing in all three: sandboxed execution with resource limits, event-sourced durable workflow replay, browser-aware job scheduling that kills a stuck browser safely, and an independent benchmark suite. [derived from the matrices]

### 0.2 Feature matrix

Legend: yes / partial / no. Link shorthand is expanded at the end of the table. BullMQ and varmq rows come from the section 'Feature matrix rows' in Parts 1 and 2. Crawlee rows come from the matrix in Part 3.

| Feature | BullMQ | varmq | Crawlee |
|---|---|---|---|
| persistence | partial: Redis RAM plus user-set AOF/RDB; PG backend durable ([going-to-production](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/guide/going-to-production.md), [postgresql](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/guide/postgresql.md)) | yes with redisq/sqliteq; in-memory default is volatile ([README](https://github.com/goptics/varmq/blob/main/README.md)) | yes: file backend, Rust temp+rename write, no fsync ([file-system-storage.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/fs-storage/src/file-system-storage.ts)) |
| at-least-once delivery | yes ([README](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/README.md)) | partial: only with redisq/sqliteq; in-memory is at-most-once ([README](https://github.com/goptics/varmq/blob/main/README.md)) | partial: implicit, not documented ([basic-crawler.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/basic-crawler/src/internals/basic-crawler.ts)) |
| ack / lock + renewal | yes: token lock, TTL, timer renewal ([lock-manager.ts](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/src/classes/lock-manager.ts)) | partial: ack and Reject yes; per-process heartbeat plus 5 min visibility timeout; no per-job renewal ([redisq queue.go](https://github.com/goptics/redisq/blob/main/queue.go)) | partial: 3 min lock, no background heartbeat ([issue #2849](https://github.com/apify/crawlee/issues/2849)) |
| stalled recovery | yes: two-phase checker, default 30 s ([moveStalledJobsToWait-9.lua](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/src/commands/moveStalledJobsToWait-9.lua)) | partial: heartbeat and visibility timeout requeue; no retry limit or DLQ ([redisq design](https://github.com/goptics/redisq/blob/main/docs/design.md)) | partial: lock expiry and reclaim on open; no active checker ([file-system-storage.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/fs-storage/src/file-system-storage.ts)) |
| retries + backoff | yes: fixed, exponential, custom; default attempts=1 ([retrying-failing-jobs.md](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/guide/retrying-failing-jobs.md)) | no: "does not run a failed job again" ([patterns.mdx](https://github.com/goptics/varmq/blob/main/docs/src/content/docs/guides/patterns.mdx)) | partial: 3 retries; backoff only per domain on 429 ([throttling-request-manager.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/basic-crawler/src/internals/throttling-request-manager.ts)) |
| delayed jobs | yes ([promoteDelayedJobs.lua](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/src/commands/includes/promoteDelayedJobs.lua)) | no ([patterns.mdx](https://github.com/goptics/varmq/blob/main/docs/src/content/docs/guides/patterns.mdx)) | no: domain pacing only ([request-manager.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/core/src/storages/request-manager.ts)) |
| priority | yes ([architecture.md](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/guide/architecture.md)) | yes ([README](https://github.com/goptics/varmq/blob/main/README.md)) | partial: boolean `forefront` only ([request-queue.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/core/src/storages/request-queue.ts)) |
| rate limiting | yes: queue-wide; per group in Pro ([rate-limiting.md](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/guide/rate-limiting.md)) | no ([comparison.mdx](https://github.com/goptics/varmq/blob/main/docs/src/content/docs/reference/comparison.mdx)) | partial: `maxRequestsPerMinute`, same-domain delay, per-domain throttle ([concurrency-system.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/basic-crawler/src/internals/autoscaling/concurrency-system.ts)) |
| concurrency control | yes: per worker and global ([global-concurrency.md](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/guide/queues/global-concurrency.md)) | yes: static plus `TunePool` ([worker_pool.go](https://github.com/goptics/varmq/blob/main/worker_pool.go)) | yes: min/max plus autoscale ([concurrency-system.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/basic-crawler/src/internals/autoscaling/concurrency-system.ts)) |
| per-key groups / fairness | partial: Pro only, closed source ([groups](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/bullmq-pro/groups/README.md)) | partial: multi-queue strategies; no per-key groups ([README](https://github.com/goptics/varmq/blob/main/README.md)) | partial: per-domain sub-queues in throttle manager only |
| parent-child flows / DAG | partial: trees, not a general DAG ([flows](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/guide/flows/README.md)) | partial: static task DAG "workflows", v1.11 ([CHANGELOG](https://github.com/goptics/varmq/blob/main/CHANGELOG.md)) | no |
| repeatable / cron | yes: Job Schedulers ([job-schedulers](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/guide/job-schedulers/README.md)) | no ([comparison.mdx](https://github.com/goptics/varmq/blob/main/docs/src/content/docs/reference/comparison.mdx)) | no in library; Apify platform schedules [unverified] |
| dedup / idempotency | yes: job id and deduplication id modes ([deduplication.md](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/guide/jobs/deduplication.md)) | partial: `EnqueueOnce`, 5 min window in redisq ([redisq design](https://github.com/goptics/redisq/blob/main/docs/design.md)) | yes: `uniqueKey`, bounded caches ([request.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/core/src/request.ts)) |
| sandboxed execution | partial: process or thread isolation, no limits ([sandbox.ts](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/src/classes/sandbox.ts), [issue #1555](https://github.com/taskforcesh/bullmq/issues/1555)) | no ([patterns.mdx](https://github.com/goptics/varmq/blob/main/docs/src/content/docs/guides/patterns.mdx)) | no: browser contexts only ([launch-context.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/browser-pool/src/launch-context.ts)) |
| browser pool management | no | no | yes: retire after N pages, inactivity close; Playwright kill is a TODO ([browser-pool.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/browser-pool/src/browser-pool.ts), [playwright-controller.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/browser-pool/src/playwright/playwright-controller.ts)) |
| autoscaling on system load | no: static concurrency ([worker.ts](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/src/classes/worker.ts)) | no: manual `TunePool` ([worker_pool.go](https://github.com/goptics/varmq/blob/main/worker_pool.go)) | yes: CPU, memory, event loop lag, storage 429 ([autoscaling](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/basic-crawler/src/internals/autoscaling)) |
| proxy / session mgmt | no | no | yes: SessionPool, ProxyConfiguration ([session-pool](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/basic-crawler/src/internals/session-pool)) |
| anti-bot / fingerprint | no | no | partial: fingerprint-suite, impit TLS, Camoufox guide; no efficacy proof ([fingerprint-suite #64](https://github.com/apify/fingerprint-suite/issues/64)) |
| dataset / storage | no: job return value and data only ([returning-job-data.md](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/guide/returning-job-data.md)) | no: queue storage only ([CHANGELOG](https://github.com/goptics/varmq/blob/main/CHANGELOG.md)) | yes: Dataset, KeyValueStore, export ([dataset.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/core/src/storages/dataset.ts)) |
| dashboard / UI | partial: external Bull Board (OSS), Taskforce.sh (commercial) ([bull-board](https://github.com/felixmosh/bull-board)) | partial: vartop, 0 stars, plus REST API ([vartop](https://github.com/goptics/vartop)) | no local UI; Apify console on platform ([otel README](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/otel/README.md)) |
| multi-language clients | yes: TS, Python, Elixir, .NET, Rust, Go, PHP (producer only) ([README](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/README.md)) | partial: shared Redis spec; other clients [unverified] ([spec](https://github.com/goptics/varmq/blob/main/spec/redis-storage.md)) | partial: JS/TS and Python; Rust storage core shared ([crawlee-python](https://github.com/apify/crawlee-python), [crawlee-storage](https://github.com/apify/crawlee-storage)) |
| distributed workers | yes | yes: redisq; sqliteq multi-process since 0.4.0 ([README](https://github.com/goptics/varmq/blob/main/README.md)) | partial: shared locking queue; fs shared mode or Apify cloud ([parallel-scraping.mdx](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/docs/guides/parallel-scraping/parallel-scraping.mdx)) |
| durable workflow (event-sourced replay) | no ([flows](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/guide/flows/README.md)) | no: state machine, no replay ([spec](https://github.com/goptics/varmq/blob/main/spec/redis-storage.md)) | no |
| crash recovery of in-flight work | yes: via lock expiry and stalled checker; duplicate-run risk ([issue #5347](https://github.com/taskforcesh/bullmq/issues/5347)) | partial: requeue after timeout; reruns from start; no checkpoint ([redisq design](https://github.com/goptics/redisq/blob/main/docs/design.md)) | partial: reclaim on reopen, `RequestList` cursor, `useState`; side effects not replayed safely except v4 transactions ([transaction.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/core/src/storages/transaction.ts)) |
| backpressure | partial: rate limit, global concurrency, pause; no OSS queue size bound ([issue #3834](https://github.com/taskforcesh/bullmq/issues/3834)) | partial: `WithQueueCapacity`; not enforced for redisq/sqliteq ([troubleshooting.mdx](https://github.com/goptics/varmq/blob/main/docs/src/content/docs/operations/troubleshooting.mdx)) | partial: autoscaler stops dispatch on overload; no per-queue bound ([concurrency-system.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/basic-crawler/src/internals/autoscaling/concurrency-system.ts)) |
| observability / metrics | yes: events, per-minute metrics, Prometheus, OpenTelemetry ([metrics](https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/docs/gitbook/guide/metrics)) | partial: 3 counters, REST, Prometheus example ([metrics.mdx](https://github.com/goptics/varmq/blob/main/docs/src/content/docs/guides/metrics.mdx)) | partial: Statistics, ErrorTracker, OTel tracing; no Prometheus metrics found ([statistics.ts](https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/packages/basic-crawler/src/internals/crawlers/statistics.ts)) |

Link note: every repository path in this matrix was checked against the local clones at the commits named above. Links to GitHub issues were taken from the per-project sections.

---------------------------------------------------------------------------------------------------



# Part 1

## BullMQ (taskforcesh/bullmq) - incumbent study

Snapshot read: shallow clone, commit `dd887aa` (git log date 2026-12-26), package version 6.9.3.
Source base URL used below: `S = https://github.com/taskforcesh/bullmq/blob/dd887aaba3b4079aa6f6d8c7b664e499dd934ae1/`
Docs base: `D = S + docs/gitbook/` (these are the sources of https://docs.bullmq.io).
Tags: [read-source] [read-docs] [issue] [blog] [unverified].
Repo stats read on 2026-12-28 via GitHub API: 9,709 stars, 542 open issues [issue-tracker, https://github.com/taskforcesh/bullmq].

IMPORTANT scope note: this HEAD is much wider than the "Redis-only Node queue" many people remember. It has a PostgreSQL backend, a "Relay" pub/sub layer, and SDKs for Python, Elixir, Rust, .NET, Go and PHP in the same repo [read-docs, D README.md]. The comparison below uses HEAD, and flags where older behaviour (v4/v5) appears in the issues.

---------------------------------------------------------------------
### A. Core design

#### A1. Data model and where state lives
- Default backend: Redis (>= 6.2) or Valkey/Dragonfly. Every queue operation is a Lua script, so each state transition is atomic inside one Redis command [read-docs, D guide/architecture.md "Backends"].
- Optional backend: PostgreSQL 13+. Same API, SQL functions inside transactions, `LISTEN/NOTIFY` replaces `BZPOPMIN` [read-docs, D guide/postgresql.md "How it works"; read-source, S src/postgres/]. The docs say Redis "remains the default and the most battle-tested option" [read-docs, D guide/postgresql.md top hint].
- Job states (Redis keys): `wait` (LIST), `prioritized` (ZSET), `delayed` (ZSET), `active` (LIST), `completed`/`failed` (ZSETs), `waiting-children` (flows), `paused` (LIST), `stalled` (SET), per-job HASH (`<prefix>:<queue>:<id>`) plus `:lock` string key, an events STREAM, a `meta` hash, a `marker` ZSET key, a rate-limiter counter key [read-source, S src/commands/moveToActive-11.lua header; S src/commands/moveStalledJobsToWait-9.lua header].
- Job lifecycle diagram: wait / prioritized / delayed -> active -> completed | failed (failed may re-enter wait or delayed on retry); flow parents start in waiting-children [read-docs, D guide/architecture.md].
- Priority range is 1 to 2^21-1; priority 0 means "no priority" and is processed before all prioritized jobs [read-docs, D guide/architecture.md hint].
- Job data is stored in clear text; docs tell users to encrypt sensitive fields themselves [read-docs, D guide/going-to-production.md "Protecting data"].

#### A2. How a job moves (the Lua scripts)
- `moveToActive` (S src/commands/moveToActive-11.lua) [read-source]: first `promoteDelayedJobs` (up to 1000 due jobs from `delayed` ZSET into `wait`/`prioritized`, see S src/commands/includes/promoteDelayedJobs.lua); then checks pause/global-concurrency (`getQueueMetadata`) and rate limit TTL; then `RPOPLPUSH wait active` (or pop from `prioritized`); then `prepareJobForProcessing` which does `SET <job>:lock <token> PX lockDuration`, `XADD events active`, `HMSET processedOn`, `HINCRBY ats` (attempts started).
- There is no scheduler process. Delayed promotion runs inside whichever worker calls `moveToActive`; workers block on the marker key with `BZPOPMIN` and wake when a job or the next delayed timestamp is due [read-source, S src/classes/redis-queue-backend.ts `BZPOPMIN`; read-docs, D guide/architecture.md "Workers block on a marker key ... without polling"]. The old `QueueScheduler` class was removed in v2 [read-docs, D guide/queuescheduler.md; D guide/jobs/stalled.md hint].
- Delayed ordering: score = (timestamp * 4096) + low 12 bits sequence, so max 4096 distinct jobs per ms keep FIFO; the source itself warns "Jobs that are so far apart that they wrap around will cause FIFO to fail" [read-source, S src/commands/includes/getDelayedScore.lua].
- `moveToFinished` (S src/commands/moveToFinished-14.lua) [read-source]: requires the lock token to match; returns error codes -2 "Missing lock", -3 "not in active set", -6 "lock not owned by this client". It releases the lock, updates parent dependencies, applies `removeOnComplete/Fail`, and can fetch the next job in the same script round trip.
- Lock renewal: a `LockManager` in the worker process wakes every `lockRenewTime` (default `lockDuration/2`, `lockDuration` default 30,000 ms) and calls `extendLocks` for tracked jobs [read-source, S src/classes/lock-manager.ts; S src/classes/worker.ts lines ~303-345 defaults]. `extendLock-2.lua` does `GET lock == token` then `SET lock token PX duration` and `SREM stalled jobId` [read-source, S src/commands/extendLock-2.lua].
- Stalled-job checker (S src/commands/moveStalledJobsToWait-9.lua) [read-source]: it is TWO-PHASE. Each run: (1) for ids in the `stalled` SET whose `:lock` key no longer exists, `LREM active`, `HINCRBY stc`; if `stc > maxStalledCount` (default 1) mark it deferred-failed ("job stalled more than allowable limit"), else push back to `wait`; emit `stalled` event; (2) copy the whole `active` list into the `stalled` SET for the next run. Any worker may run it; a `stalled-check` key with PX `stalledInterval` (default 30,000 ms) ensures one run per interval. Repeatable (scheduler) jobs are never failed by this check.
  - Consequence measured by a user in issue #5347: worst-case crash recovery is about `max(lockDuration + stalledInterval, 2 * stalledInterval)` [issue, https://github.com/taskforcesh/bullmq/issues/5347].
- Rate limiter: a counter key `INCR` per job started, `PEXPIRE` on first increment; `getRateLimitTTL` returns remaining ms when `counter >= max`; the worker then sleeps that long. Limiter is global across workers because the counter is in Redis [read-source, S src/commands/includes/prepareJobForProcessing.lua, S src/commands/includes/getRateLimitTTL.lua; read-docs, D guide/rate-limiting.md "The rate limiter is global"]. Rate-limited jobs stay in `wait` [read-docs, same page].
- Global concurrency: queue-level `setGlobalConcurrency(n)` stored in meta, checked by `isQueueMaxed` in the same script [read-docs, D guide/queues/global-concurrency.md; read-source, S src/commands/includes/isQueueMaxed.lua].
- Deduplication: Simple (until job finishes), Throttle (TTL), Debounce (`replace` for delayed), plus `reschedule` and `keepLastIfActive` modes that store the "next" payload while one is active [read-docs, D guide/jobs/deduplication.md; read-source, S src/commands/includes/deduplicateJob.lua].
- Flows (parent/child): `FlowProducer` adds a tree in one MULTI; parent sits in `waiting-children` until all children complete; options `failParentOnFailure`, `continueParentOnFailure`, `ignoreDependencyOnFailure`, `removeDependencyOnFailure` (opts `fpof/cpof/idof/rdof` in moveToFinished) [read-docs, D guide/flows/README.md; read-source, S src/commands/moveToFinished-14.lua header]. It is a tree, not a general DAG [read-docs, D guide/flows/README.md "trees of arbitrary depth"].
- Job Schedulers (replace repeatable jobs, v5.16+): `upsertJobScheduler(id, {every | pattern(cron)})`; a scheduler is a factory that creates the next delayed job when the previous one starts [read-docs, D guide/job-schedulers/README.md; read-source, S src/commands/addJobScheduler-11.lua, updateJobScheduler-12.lua].
- Groups (per-key fairness, round-robin, per-group concurrency, per-group rate limit, max group size, pause group, group priorities): BullMQ PRO ONLY (closed source `@taskforcesh/bullmq-pro`) [read-docs, D bullmq-pro/groups/README.md, concurrency.md, rate-limiting.md]. Not in the OSS repo.
- Other Pro-only items: Batches, Observables (cancelable jobs with TTL), ConcurrencyPool, Pro NestJS, Pro telemetry [read-docs, D SUMMARY.md "BullMQ Pro" section; D bullmq-pro/observables/README.md]. Pro is a per-organisation commercial licence [read-docs, D bullmq-pro/introduction.md]. Price: [unverified] (a third-party listing shows a $19.95/mo Taskforce.sh starter tier; not checked on the vendor site).
- Cancellation: processors receive an `AbortSignal` as 3rd parameter; `worker.cancelJob(id, reason)` aborts it [read-source, S src/classes/worker.ts L576, lock-manager.ts `cancelJob`; read-docs, D guide/workers/cancelling-jobs.md]. There is no built-in per-job timeout in OSS; docs give a user-code pattern [read-docs, D patterns/timeout-jobs.md "BullMQ does not provide a specific mechanism to timeout jobs"].

#### A3. Sandboxed processors
- Pass a file path instead of a function. The worker keeps a `ChildPool` of `child_process.fork` processes (default) or `worker_threads` (`useWorkerThreads: true`) [read-source, S src/classes/child-pool.ts; S src/classes/child.ts; read-docs, D guide/workers/sandboxed-processors.md].
- Purpose per docs: keep CPU-heavy code off the process that renews locks, so jobs do not stall [read-docs, D guide/workers/sandboxed-processors.md].
- Pool size equals the concurrency; children are reused between jobs (`release()` puts them in the free list) [read-source, S src/classes/child-pool.ts; maintainer statement in issue #3110, https://github.com/taskforcesh/bullmq/issues/3110].
- Parent <-> child protocol: IPC messages (Start, Cancel, Progress, Log, MoveToDelayed, MoveToWait, GetChildrenValues, ...) relayed to the parent's `Job` object [read-source, S src/classes/sandbox.ts].
- What it does NOT do: no memory limit (`resourceLimits`/`--max-old-space-size` not exposed; issue #1555 open since 2022 [issue, https://github.com/taskforcesh/bullmq/issues/1555]), no CPU limit, no filesystem/network isolation (it is plain Node child process with the same OS user), no built-in per-job wall-clock kill (docs pattern relies on the child's own event loop: "If the processor has hanged because there is an infinite loop ... the TTL timeouts will never be called" [read-docs, D patterns/timeout-for-sandboxed-processors.md]). A child that exits unexpectedly rejects the job with `Unexpected exit code: X signal: Y` [read-source, S src/classes/sandbox.ts exitHandler]. Kill timeout on shutdown is 30 s then SIGKILL [read-source, S src/classes/child-pool.ts `CHILD_KILL_TIMEOUT`].
- Pool hygiene bug found at HEAD era: a child that failed `import()` of the processor was returned to the free pool and failed every later job ([issue, #4283 https://github.com/taskforcesh/bullmq/issues/4283], fixed in 5.80.5 per bot comment; the fix is visible in S src/classes/child-pool.ts comments "zombie").

#### A4. Languages, dashboards, ecosystem objects (detail in F)
See F.

---------------------------------------------------------------------
### B. Delivery guarantees and failure semantics

- Stated guarantee: AT-LEAST-ONCE. "if a worker crashes or loses the lock of a job while processing it, the job can be processed again, so design your processors to be idempotent" [read-docs, D README.md "Goals"; D bull/important-notes.md]. No exactly-once. No ack protocol in the broker sense: the "ack" is `moveToFinished` with a valid lock token.
- Mechanism: ownership = lock key with token + TTL (`lockDuration`), renewed by a timer in the worker process, checked at finish. If the lock expired, the stalled checker eventually moves the job back to `wait`; the old worker's `moveToFinished` then returns -2/-6, the result is DISCARDED and the error `Missing lock for job N. moveToFinished` is raised [read-source, S src/classes/finished-errors.ts L30; S src/commands/moveToFinished-14.lua]. The first worker's side effects have already happened.
- Known weak points (all with evidence):
  1. Lock renewal shares the event loop with the job. If sync CPU work blocks the loop longer than the lock's remaining TTL, renewal cannot fire, the lock expires, the job is processed twice. A user test on 6.9.1: `lockDuration` 6 s with a 5 s block gave "processed twice, 5 of 5" because `lockRenewTime = lockDuration/2` means only about half the TTL is left when the block starts [issue, https://github.com/taskforcesh/bullmq/issues/5347]. Docs confirm the mechanism [read-docs, D guide/workers/stalled-jobs.md].
  2. `lockRenewalFailed` only EMITS an event. It does not abort the running processor; the processor keeps running as a "zombie owner" and finishes with a lost lock [read-source, S src/classes/lock-manager.ts `extendLocks` emits `lockRenewalFailed` and `error`; abort is manual via `cancelJob`]. (The source has an old TODO "Send signal to process function that the job has been lost", quoted in issue #2974 trace [issue, https://github.com/taskforcesh/bullmq/issues/2974].)
  3. A Promise that never resolves holds the job forever while the lock is still renewed: no stall, no failure, no timeout. Maintainer: "There is no way in NodeJS to detect a condition like this" [issue, https://github.com/taskforcesh/bullmq/issues/3535].
  4. `maxStalledCount` default is 1. After one stall the job is retried; after the second it fails with "job stalled more than allowable limit" even if the work is fine [read-source, moveStalledJobsToWait-9.lua; read-docs, D guide/jobs/stalled.md].
  5. Atomicity is per script/operation, not across Redis and your side effects. Flows are a Redis MULTI, and `FlowProducer.add()` could "fail silently" when MULTI results were not checked (READONLY failover) [issue, https://github.com/taskforcesh/bullmq/issues/3851, OPEN at read time; a fix PR #3910 is mentioned in comments].
  6. Persistence is the user's job: "Redis persistence needs to be configured manually ... preferably AOF" and `maxmemory-policy` MUST be `noeviction` ("the only setting that guarantees correct behavior") [read-docs, D guide/going-to-production.md]. With `noeviction`, when Redis is full `queue.add()` is rejected (producer loses data unless the app retries) and Lua scripts can fail with OOM, stopping workers: issue #3834 (Dragonfly; a 100M jobs/day operator on ElastiCache reports the same pattern and built an outbox) [issue, https://github.com/taskforcesh/bullmq/issues/3834].
  7. Producer side is not transactional with your DB. No built-in outbox; community library `bullmq-outbox` is mentioned in #3834 [issue].
  8. Failover/replica lag: Redis replication is async, so a failover can lose recent writes. [unverified] as a BullMQ-specific statement; it is a property of Redis, and BullMQ docs only say to enable AOF.
- Redis Cluster: all keys of a queue must be in one hash slot. Users MUST set `prefix: '{myprefix}'` or wrap the queue name in braces. Consequence: one queue = one slot = one shard; no horizontal scale of a single queue [read-docs, D patterns/redis-cluster.md].
- Event stream: each queue has a Redis STREAM trimmed with approx MAXLEN, default 10,000 events [read-source, S src/classes/queue.ts L248 `maxLenEvents ?? 10000`]. `QueueEvents` consumers that fall behind lose events (events are not a durable log).
- Retries: `attempts` + `backoff` (fixed, exponential, custom function); `UnrecoverableError` stops retries; default retry delay is zero ("without backoff it is retried as soon as it fails") [read-docs, D guide/retrying-failing-jobs.md].
- Connection failure semantics: workers use `maxRetriesPerRequest: null` (wait forever); producers should fail fast; `enableOfflineQueue` differs between Queue and Worker [read-docs, D guide/going-to-production.md "Automatic reconnections"]. The blocking `BZPOPMIN` connection has a watchdog; HEAD-era bug: after an outage longer than `drainDelay+1s` the worker never resumed until restart (#4585, closed, fixed in 6.3.3) [issue, https://github.com/taskforcesh/bullmq/issues/4585].

---------------------------------------------------------------------
### C. Performance characteristics and published benchmarks

Everything here is vendor-measured unless marked.

- Headline on bullmq.io: "Queue over 250,000 jobs per second"; the page footnote says "Benchmarks performed with DragonflyDB", not Redis [blog/vendor, https://bullmq.io/ (fetched and grepped)]. Vendor claim.
- Dragonfly compatibility post (vendor, 2023): single queue, Redis 6 baseline add about 64-77K jobs/s depending on Dragonfly threads, process about 27-31K jobs/s for 1 queue; 16 queues: process 25-59K jobs/s; Dragonfly scales across more queues because each queue is one slot [blog/vendor, https://bullmq.io/news/101023/dragonfly-compatibility]. The numbers are the chart labels in the page.
- Bun vs Node benchmark (vendor): individual add about 54K -> 37K jobs/s on Node at larger scale vs Bun about 67K [blog/vendor, https://bullmq.io/articles/benchmarks/bunjs-vs-nodejs/]. Other vendor articles exist: valkey versions, Python vs RQ, Elixir vs Oban [blog/vendor, https://bullmq.io/articles/benchmarks/valkey-performance-across-versions/, https://bullmq.io/articles/benchmarks/bullmq-python-vs-rq/, https://bullmq.io/articles/benchmarks/bullmq-elixir-vs-oban/] (the last two were seen in search results only: [unverified] numbers).
- Elixir SDK benchmark: 10 workers reach 16.5K+ jobs/s [blog/vendor, https://hexdocs.pm/bullmq/benchmarks.html].
- PostgreSQL backend, vendor docs, M-series laptop, not a formal benchmark: add one-by-one about 7K/s (Redis 7.5K); add concurrent 15K vs 38K; addBulk 45K vs 52K; processing 1 worker 2.3K vs 6K; processing concurrency 8-32: 11K vs 18K [read-docs, D guide/postgresql.md "Indicative numbers"]. Docs say PG is "often around 1.5-2x fewer jobs/s".
- Third-party measurement via search: about 2.6K trivial jobs/s at concurrency 20 on local Redis 7.0.15 [blog, https://markaicode.com/benchmarks/bullmq-production-benchmark-latency/ - seen in search snippet only; [unverified]].
- Bulk add behaviour: user flame graph in #1670 reports `addBulk` of 1K jobs producing one EVALSHA per job (latency up to seconds) on ElastiCache m6g.xlarge; OPEN since 2023 [issue, https://github.com/taskforcesh/bullmq/issues/1670].
- Structural throughput ceiling (inference from source and docs): each queue is a single Redis hash slot processed by Redis' single execution thread, and every transition is a Lua script, so per-queue throughput is bounded by one core of Redis [read-docs, D patterns/redis-cluster.md; read-source, scripts]. Dragonfly benchmark in the vendor post shows the scaling comes from using many queues [blog/vendor].
- Event-loop budget: worker concurrency of "100-300" is suggested for IO-bound jobs; CPU-bound jobs should not exceed core count [read-docs, D guide/parallelism-and-concurrency.md].
- Metrics: built-in per-minute completed/failed counters (about 120 KB/queue for 2 weeks) and Prometheus exporter, OpenTelemetry traces/metrics [read-docs, D guide/metrics/README.md, D guide/telemetry/].

---------------------------------------------------------------------
### D. Memory and resource behaviour: pain-point catalogue

Root-cause classes: RT = Node/JS runtime; ARCH = BullMQ architecture; REDIS = Redis/hosting; API = API design/docs; CLIENT = Redis client library.

| # | Issue | Symptom | Root cause class | Status/outcome |
|---|-------|---------|------------------|----------------|
| 1 | [#5347](https://github.com/taskforcesh/bullmq/issues/5347) | Sync CPU work blocks loop; job processed twice with `lockDuration` 6 s and 5 s block (5/5 runs) | RT + ARCH (renewal timer shares the loop with job; `lockRenewTime=lockDuration/2`) | OPEN; advice: lockDuration > 2x block, or sandbox |
| 2 | [#3535](https://github.com/taskforcesh/bullmq/issues/3535) | Jobs stay "active" forever; no stall because lock is renewed | RT/API (never-resolving Promise; no built-in per-job timeout) | closed; maintainer: no way to detect in Node |
| 3 | [#3056](https://github.com/taskforcesh/bullmq/issues/3056) | "could not renew lock for job" repeats; queue stuck until restart after Bull->BullMQ migration | ARCH (lock renewal failure with no recovery of the running processor); cause never identified | OPEN, 27 comments |
| 4 | [#2974](https://github.com/taskforcesh/bullmq/issues/2974) | "Missing lock for job N. moveToFinished" on 3-5% of jobs after queue history increased | REDIS load + RT (slow Redis or loop starvation delaying renewals) | closed without root cause |
| 5 | [#3185](https://github.com/taskforcesh/bullmq/issues/3185) | Worker silently stops consuming (`bzpopmin` client idle); fixed by moving to a managed Redis | REDIS/CLIENT (blocking connection dies silently; no sanity check) | closed; reporter asks for self-diagnosis |
| 6 | [#2466](https://github.com/taskforcesh/bullmq/issues/2466) | Delayed jobs stop firing for 24 h until restart; comment traces it to Azure Redis | REDIS hosting (blocking-command/idle-connection behaviour) | closed, never reproduced |
| 7 | [#4585](https://github.com/taskforcesh/bullmq/issues/4585) | After Redis outage longer than `drainDelay`+1 s, blocking client stays "reconnecting" forever; `isRunning()` true; active=0 | CLIENT (ioredis `disconnect(false)` while reconnecting) + ARCH (watchdog) | closed, fixed 6.3.3 |
| 8 | [#5101](https://github.com/taskforcesh/bullmq/issues/5101) | Watchdog resets blocking connection after an event-loop stall though reply already arrived | RT + ARCH | OPEN |
| 9 | [#3834](https://github.com/taskforcesh/bullmq/issues/3834) | Redis/Dragonfly hits maxmemory under `noeviction`; Lua OOM inside `moveStalledJobsToWait` (unbounded SMEMBERS/LRANGE); workers stop consuming; producers' `add()` rejected | REDIS + ARCH (unbounded Lua over big `active` list/stalled set; backlog and memory limit are the same number) | OPEN; community PR proposed |
| 10 | [#4608](https://github.com/taskforcesh/bullmq/issues/4608) | `getDelayed()` (default range 0..-1) runs a Lua script that hydrates the whole set; blocked Valkey >5 s, `BUSY` for all clients for ~6 min | ARCH/API (long Lua = whole-instance stall; unbounded default range) | OPEN (reported 2026-08) |
| 11 | [#3040](https://github.com/taskforcesh/bullmq/issues/3040) | Heap growth after ~100k empty jobs (retained compiled code) | RT (V8/ioredis); maintainer: "some leaks you must live with" | closed; maintainer asked reporter to upgrade after a later fix; leak not proven |
| 12 | [#1555](https://github.com/taskforcesh/bullmq/issues/1555) | No way to cap memory of a sandboxed processor | API (fork options not exposed) | OPEN since 2022 |
| 13 | [#3110](https://github.com/taskforcesh/bullmq/issues/3110) | Sandbox child processes created at a spike never exit; RAM stays high (one process per concurrency slot, per queue) | ARCH (pool lives as long as the worker) | OPEN; feature request |
| 14 | [#4283](https://github.com/taskforcesh/bullmq/issues/4283) | One transient ENOMEM at child import turned the child into a zombie; 41,776 failed jobs in 38 min with empty error | ARCH (pool returned broken child; error key mismatch `err` vs `value`) | closed, fixed 5.80.5 |
| 15 | [#2178](https://github.com/taskforcesh/bullmq/issues/2178) | Orphan processes (`msgpackr-extract` native binaries) remain after killing the Node process | RT/CLIENT (child processes outliving the parent) | OPEN; maintainer doubts cause |
| 16 | [#2267](https://github.com/taskforcesh/bullmq/issues/2267) | "Memory grows" - was Redis RAM; needs `removeOnComplete/Fail` | REDIS/API (jobs kept forever by default) | closed (documented) |
| 17 | [#1670](https://github.com/taskforcesh/bullmq/issues/1670) | `addBulk` of 1K jobs produces seconds of latency | ARCH (per-job EVALSHA inside MULTI) | OPEN since 2023 |
| 18 | [#3851](https://github.com/taskforcesh/bullmq/issues/3851) | `FlowProducer.add()` silently succeeds when MULTI fails (READONLY); "zombie" parent jobs | API/CLIENT (unchecked `multi.exec()` results) | OPEN at read time |
| 19 | [#652](https://github.com/taskforcesh/bullmq/issues/652) | 2 jobs stuck "active" 18 h while 1000s wait; reporter's jobs launch Chrome occasionally failing | ARCH + RT (hang inside job; old version 1.86) | closed/locked, 82 comments |
| 20 | [#3427](https://github.com/taskforcesh/bullmq/issues/3427), [#3151](https://github.com/taskforcesh/bullmq/issues/3151) | Dedup "simple"/throttle mode loses a trigger that arrives while the job is active | API design | closed; `keepLastIfActive` mode added (changelog refs #3902) |

Counts from GitHub search API on 2026-12-28 (all states, issues only): query "stalled" = 160 issues, "memory leak" = 23, "Missing lock" = 65, "maxmemory" = 22; 69 open issues carry the `bug` label [issue-tracker, https://api.github.com/search/issues?q=repo:taskforcesh/bullmq+type:issue+stalled].

#### D-summary: where the pain concentrates
1. Single-threaded Node event loop is the dominant cause of "stalled"/duplicate runs (#5347, #3056, #2974, docs/guide/workers/stalled-jobs.md).
2. Silent worker death on the blocking connection (#3185, #2466, #4585, #5101): no liveness signal reaches the app; the only recovery is a restart.
3. Redis memory and Lua cost: `noeviction` + backlog = hard stop (#3834); long Lua scripts block the whole instance (#4608); unbounded scripts over big lists.
4. Sandbox is a process pool with no limits and no kill-on-timeout (#1555, #3110, #4283).
5. Defaults keep finished jobs forever (#2267), so Redis RAM grows unless the user configures removal.
6. Issue triage pattern: maintainers repeatedly close issues as "not reproducible" and ask for a new issue (#652, #2466, #3185). Many production hangs have no root-cause record.

---------------------------------------------------------------------
### E. Sandbox story

- Offered: separate OS process per concurrency slot (fork) or worker thread; IPC for progress/log/flow calls; auto-restart of the child on exit (job fails with "Unexpected exit code") [read-source, S src/classes/sandbox.ts, child-pool.ts].
- Protects: bookkeeping loop from CPU-bound user code (so lock renewal keeps running) [read-docs, D guide/workers/sandboxed-processors.md]; crash isolation of one slot from the main worker process.
- Does not protect: memory (#1555), CPU shares, wall-clock (docs pattern needs a live event loop in the child), filesystem, network, syscalls, secrets in env (child inherits env unless `workerForkOptions.env` set) [read-source, S src/classes/child.ts uses `fork(..., workerForkOptions)`; the env point is [unverified] beyond that option name]. It is "isolation of failure", not a security sandbox for untrusted code.
- Reuse of children between jobs means state/global leaks between jobs of the same file [read-source, child-pool `release()`; read-docs, D patterns/timeout-for-sandboxed-processors.md "this process will be reused"].
- Worker threads variant: docs say threads are "still not as lightweight as we could expect" because each carries a full V8 [read-docs, D guide/workers/sandboxed-processors.md].
- Pro: "Sandboxes for groups" doc exists [read-docs, D bullmq-pro/groups/sandboxes-for-groups.md]; Pro Observables allow TTL and cancel [read-docs, D bullmq-pro/observables/README.md].

---------------------------------------------------------------------
### F. Ecosystem strengths hard to copy

- Same Lua/SQL scripts shared by TypeScript, Python, Elixir, .NET, Rust, Go, PHP (producer-only), so cross-language producers/workers work on one queue; Rust and PHP are Redis-only, others Redis+PG [read-docs, D README.md language table; read-docs, D guide/architecture.md last paragraph]. Go has a `FEATURE_PARITY.md` [read-source, S golang/FEATURE_PARITY.md].
- Backends: ioredis, node-redis, Bun's Redis, Valkey GLIDE, PostgreSQL; custom backend interface `IQueueBackend` [read-docs, D README.md "Supported datastores"; S src/classes/*-client.ts].
- Managed-Redis compatibility docs (Dragonfly, ElastiCache, MemoryDB) [read-docs, D guide/redis-tm-compatibility, redis-tm-hosting].
- Dashboards: Bull Board (felixmosh/bull-board, 3.5K stars, 11 open issues, pushed 2026-12-23; separate free OSS project) [read-source via GitHub API https://github.com/felixmosh/bull-board]; Arena (940 stars) [GitHub API https://github.com/bee-queue/arena]; Taskforce.sh (commercial SaaS/on-prem dashboard by the maintainers, with alerts) [read-docs, D guide/going-to-production.md "Monitoring and alerts" points to dashboards; pricing [unverified]]. BullMQ Proxy exposes queues over HTTP (91 stars) [read-docs, D README.md; GitHub API].
- Observability: OpenTelemetry traces and metrics built in, Prometheus exporter [read-docs, D guide/telemetry/, guide/metrics/prometheus.md].
- NestJS module (OSS and Pro) [read-docs, D guide/nestjs/].
- Large community: 9.7K stars, `Bull` predecessor, Slack, SOC 2 Type II mark on vendor site [blog/vendor, https://bullmq.io/ text "SOC 2 Type II certified"].
- Relay (pub/sub with retained messages and wildcard topics on Redis/PG) for control-plane messages such as cancel-job-on-other-worker [read-docs, D guide/relay/*; examples/cancelling-jobs-on-other-workers.md].
- Pro features: groups with round-robin fairness, group rate limit/concurrency, batches, observables, concurrency pool [read-docs, D bullmq-pro/].
- Vendor-run benchmark series against other queues (RQ, Oban) [blog/vendor].

---------------------------------------------------------------------
### G. Weak or missing in BullMQ (evidence-based)

1. Not a durable workflow engine: flows are parent/child trees; no event-sourced replay, no deterministic re-execution, no workflow-level timers beyond delayed jobs. `moveToWaitingChildren` + "process step jobs" pattern is manual state machine [read-docs, D patterns/process-step-jobs.md; D guide/flows/README.md]. No general DAG (tree only).
2. No built-in job timeout (OSS) [read-docs, D patterns/timeout-jobs.md].
3. No resource limits or security sandbox (see E).
4. No browser/crawler primitives at all: no browser pool, no session/proxy rotation, no fingerprinting, no request dedupe by URL, no dataset/key-value store [read-source: absence in S src/; see feature matrix]. Users run Puppeteer inside processors, and #652 shows Chrome hangs becoming stuck-active jobs.
5. No autoscaling by system load: `concurrency` is a static number (settable at runtime) [read-source, S src/classes/worker.ts `set concurrency`]; no CPU/memory/event-loop feedback loop in OSS.
6. Per-key fairness (groups) is paid only (Pro) [read-docs, D bullmq-pro/groups/README.md].
7. Single-queue scaling bound to one Redis slot / one Redis thread; Cluster needs hash tags [read-docs, D patterns/redis-cluster.md].
8. Data-loss window on producers when Redis is full or down (add rejected) and no built-in outbox [issue, #3834].
9. Silent worker stall detection: no health API proving the blocking loop is alive; many reports end with restart (#3185, #2466, #3056).
10. Events stream is capped and lossy (10K default), so `QueueEvents` is not a reliable audit log [read-source, S src/classes/queue.ts L248].
11. Long unbounded Lua operations (`getJobs`, stalled check on huge `active`) can freeze the whole Redis (#4608, #3834).
12. Postgres backend is new: throughput lower (1.5-2x) and "Redis remains the most battle-tested" per docs [read-docs, D guide/postgresql.md].
13. Rate limit and global concurrency are queue-wide only in OSS; per-tenant requires Pro groups or one queue per tenant (cost in Redis keys).
14. Job data stored plaintext; no built-in encryption [read-docs, D guide/going-to-production.md].
15. Retry defaults: no delay unless `backoff` is set; `attempts` default is 1 (failed jobs not retried) [read-docs, D guide/retrying-failing-jobs.md].

---------------------------------------------------------------------
### Feature matrix rows for BullMQ (feature | yes/partial/no | source)

| Feature | BullMQ | Source |
|---|---|---|
| persistence | partial (Redis RAM + user-configured AOF/RDB; PG backend durable by default) | D guide/going-to-production.md; D guide/postgresql.md [read-docs] |
| at-least-once delivery | yes | D README.md goals [read-docs] |
| ack / lock + renewal | yes (token lock, TTL, timer renewal in worker process) | S src/classes/lock-manager.ts; S src/commands/extendLock-2.lua [read-source] |
| stalled recovery | yes (two-phase checker, default 30 s, maxStalledCount 1) | S src/commands/moveStalledJobsToWait-9.lua [read-source] |
| retries + backoff | yes (fixed, exponential, custom; default no delay, attempts=1) | D guide/retrying-failing-jobs.md [read-docs] |
| delayed jobs | yes | S src/commands/includes/promoteDelayedJobs.lua [read-source] |
| priority | yes (1..2^21-1) | D guide/architecture.md [read-docs] |
| rate limiting | yes (queue-wide, global across workers); per-group only in Pro | D guide/rate-limiting.md; D bullmq-pro/groups/rate-limiting.md [read-docs] |
| concurrency control | yes (per worker, global per queue; per-group in Pro) | D guide/queues/global-concurrency.md [read-docs] |
| per-key groups / fairness | partial (Pro only, closed source) | D bullmq-pro/groups/README.md [read-docs] |
| parent-child flows / DAG | partial (trees, not general DAG) | D guide/flows/README.md [read-docs] |
| repeatable / cron | yes (Job Schedulers) | D guide/job-schedulers/README.md [read-docs] |
| dedup / idempotency | yes (job-id uniqueness, deduplication id with simple/throttle/debounce/keepLastIfActive) | D guide/jobs/deduplication.md; S src/commands/includes/deduplicateJob.lua [read-docs, read-source] |
| sandboxed execution | partial (process/thread isolation only; no limits) | S src/classes/sandbox.ts, child-pool.ts [read-source]; #1555 [issue] |
| browser pool management | no | absence in S src/ [read-source] |
| autoscaling on system load | no (static concurrency) | S src/classes/worker.ts [read-source] |
| proxy / session mgmt | no | absence [read-source] |
| anti-bot / fingerprint | no | absence [read-source] |
| dataset / storage | no (job return value and job data only; kept until removed) | D guide/returning-job-data.md [read-docs] |
| dashboard / UI | partial (external: Bull Board OSS, Taskforce.sh commercial; no first-party OSS UI) | https://github.com/felixmosh/bull-board [read-source via GitHub] |
| multi-language clients | yes (TS, Python, Elixir, .NET, Rust, Go, PHP producer-only) | D README.md [read-docs] |
| distributed workers | yes | D README.md goals [read-docs] |
| durable workflow (event-sourced replay) | no | D guide/flows/README.md; absence of replay in S src/ [read-docs, read-source] |
| crash recovery of in-flight work | yes (via lock expiry + stalled checker; up to ~lockDuration+stalledInterval delay; duplicate-run risk) | S moveStalledJobsToWait-9.lua; #5347 [read-source, issue] |
| backpressure | partial (rate limit, global concurrency, pause; no producer-side bound; no max queue size OSS; Pro has max group size) | #3834 [issue]; D bullmq-pro/groups/max-group-size.md [read-docs] |
| observability / metrics | yes (events, per-minute metrics, Prometheus, OpenTelemetry) | D guide/metrics/, guide/telemetry/ [read-docs] |


# Part 2

## varmq (goptics/varmq): incumbent study

Evidence tags: [read-source] code read in a shallow clone at commit `e7af64a` (2026-12-09); [read-docs] project docs or specs; [issue] GitHub issue; [blog] third-party post; [unverified] not checked against a primary source.
Base URL for repo files: https://github.com/goptics/varmq/blob/main/ (paths below are relative to it).
Clones used: `<research-cache>/research04/src/{varmq,redisq,sqliteq,benchmarks,vartop}`.

### 0. Identity check

- Repo is https://github.com/goptics/varmq. Description: "A Simplest in-memory and Distributed Storage-Agnostic Message Queue for Your Concurrent Go Program". README tagline now: "A typed worker pool and job queue for Go." [read-docs] `README.md`
- Created 2025-02-23. Latest release v1.11.0 (2026-12-02). Last push 2026-12-25. 209 stars, 21 forks, MIT. [read-docs] (`gh repo view goptics/varmq`)
- Contributors: fahimfaisaal 387 contributions, itsfuad 10, sanziddinpavel 2, one more with 1. In the last 100 commits: about 89 by the main author, 10 by one other. One effective maintainer. [read-source] (`gh api repos/goptics/varmq/contributors`)
- Adapters are separate repos: https://github.com/goptics/redisq (7 stars), https://github.com/goptics/sqliteq (40 stars), https://github.com/goptics/vartop (dashboard, 0 stars), https://github.com/goptics/benchmarks (0 stars). PostgreSQL adapter is listed "upcoming". [read-docs] `README.md`
- Requires Go 1.27. Releases make breaking API changes often (v1.11.0 lists a dozen). [read-docs] `CHANGELOG.md`
- Size: about 30.8k lines of Go in the root package including tests. [read-source]
- Note: the older "Simplest message queue and worker pool" framing is out of date. The project has grown to include workflows, topics, REST API and a dashboard.

### A. Core design

**Data model and where state lives**
- In-memory queue/priority queue state lives in the process heap. Jobs are Go values with `Job[T]` handles. [read-source] `queue.go`, `priority.go`, `job.go`
- Durable state lives in an adapter: redisq (Redis lists, sorted sets, hashes, Lua scripts) or sqliteq (SQLite tables with `status` column). Jobs are stored as JSON envelopes `{"id","status","data","enqueued_at"}`. [read-docs] https://github.com/goptics/varmq/blob/main/spec/redis-storage.md, `docs/src/content/docs/persistence/overview.mdx`
- The core library is a worker pool with pluggable queues. The docs say it directly: "VarMQ is a worker pool first, with storage as an option." [read-docs] `docs/src/content/docs/reference/comparison.mdx`

**Queue types and worker kinds**
- Standard FIFO, priority (lower number first), producer-only handles (`NewQueue`, `NewResultQueue`), topics (fan-out), several queues bound to one worker with a strategy (`Priority`, `RoundRobin`, `MaxLen`, `MinLen`). [read-docs] `README.md`
- Worker kinds: `NewWorker`, `NewErrWorker`, `NewResultWorker`, with Go generics for job data and result. [read-source] `main.go:1-110`
- v1.11 merged the old persistent/distributed binders into one `WithQueue` / `WithPriorityQueue` that detects capabilities (`IAcknowledgeable`, `ISubscribable`). [read-docs] `CHANGELOG.md`

**Worker pool and dispatch**
- One event loop per worker sleeps on a one-slot signal channel. `Add()` or a finished job wakes it. It hands jobs to goroutines while a slot is free. Concurrency is a limit, not a fixed pool size: goroutines start on demand and exit when the queue drains. [read-docs] `README.md` "How It Works"; [read-source] `worker_eventloop.go`, `worker_pool.go`
- Batched dispatch: a goroutine can take a batch of in-memory jobs (up to 32 per goroutine) and run them in sequence. Priority queues, multi-queue workers and topics do not batch the same way. The batch size is sized so hand-offs are about 32 microseconds apart. [read-docs] `docs/src/content/docs/concepts/how-it-works.mdx` (lines 38-77)
- Consequence of batching: jobs waiting in a batch are still `Queued`; "A bounded queue can have up to 32 more jobs per goroutine pending, held in batches." A slow job inside a batch delays the jobs queued behind it on the same goroutine. [read-docs] same file, lines 44-46. Ordering at concurrency above 1 is not FIFO. [read-docs] `docs/src/content/docs/operations/troubleshooting.mdx:52`
- Shared storage that is the worker's only source pops one job per free slot (up to 64 per call) and starts them at once. [read-docs] `README.md`

**TunePool and idle expiry**
- `TunePool(n)` changes concurrency at runtime. Growing wakes the loop. Shrinking pops idle workers from the pool back. Returns `ErrSameConcurrency` for no change. [read-source] `worker_pool.go:10-45`
- `WithIdleWorkerExpiryDuration` plus `WithMinIdleWorkerRatio` runs a ticker that prunes idle goroutines older than the interval, keeping a minimum idle ratio. [read-source] `worker_pool.go:55-85`, `config.go:213-270`
- This is manual tuning only. There is no autoscaling on CPU, memory or load. [read-source] (grep: nothing in the repo reads system load)

**Lifecycle**
- Worker statuses idle/running/pausing/paused/stopping/stopped, CAS-driven. `Stop`, `Pause`, `Resume`, `Restart`, `WaitUntilIdle`, `WaitAndStop`, `StopAndWait`, `WaitContext(ctx)`. [read-source] `worker_lifecycle.go:53-100`
- `Stop` cancels the worker context. It does not interrupt a running job. Cancel is cooperative: a job stops only if its handler watches `j.Context()`. "A job that never returns keeps `StopAndWait` waiting." [read-docs] `README.md` "Delivery Guarantees"; `docs/src/content/docs/operations/production.mdx:9`
- Queue-level pause for shared storage is stored in the storage and applies to every process. [read-docs] `CHANGELOG.md` v1.11.0

**Panics and errors**
- Handler panics are recovered with `utils.WithSafe`, which turns the recovered value into `fmt.Errorf("panic recovered inside %s: %v", name, r)`. The stack trace is not kept. A panic in a goroutine the handler itself spawned is not caught (Go limitation). [read-source] `utils/main.go:14-24`, `main.go:24-35`
- `Errs()` is a buffered channel with a non-blocking send. When nobody reads, errors are dropped (the error handler still gets them). [read-source] `worker.go:440-446`; [read-docs] `docs/src/content/docs/operations/production.mdx:10`
- Metrics: three counters per worker (completed, successful, failed) plus queue `totals.submitted`. Prometheus collector example and REST API. [read-docs] `docs/src/content/docs/guides/metrics.mdx`, `examples/prometheus`

**Persistence/distribution adapters**
- redisq: Lists/ZSETs, ack IDs shaped `<owner>:<reservation>:<index>`, `:nacked` hash for in-flight items, `:timeouts` ZSET (visibility deadline), `:heartbeats` ZSET per owner, pub/sub wake of idle consumers, dedup keys with `PX` expiry, job records, stats counters, pause key, workflow hashes. All multi-key operations are Lua scripts; keys use hash tags `{queue}` for Redis Cluster. [read-docs] https://github.com/goptics/varmq/blob/main/spec/redis-storage.md sections 1-6
- sqliteq: SQLite table per queue, `status` pending/processing, owner plus heartbeat recovery since v0.4.0. [read-docs] https://github.com/goptics/sqliteq/blob/main/CHANGELOG.md (0.4.0)
- Redis Cluster support is an open issue (#184 in varmq, #36 in redisq), though keys already use hash tags. [issue] https://github.com/goptics/varmq/issues/184, https://github.com/goptics/redisq/issues/36
- "duckq" mentioned in older docs is not present in the current repo set (not found). [unverified]

**Workflows (new in v1.11.0)**
- A DAG of jobs over queues with typed results, `Always()` dependency policy, saga `Undo`, `FailFast`. State is kept in a Redis hash (`wf:<id>`) or SQLite. "Storage queues a task in the same atomic step that ends its last dependency; no scheduler." [read-docs] `CHANGELOG.md`; spec sections 6.9-6.12
- This is a task DAG, not durable execution: there is no event history and no replay of user code. The workflow plan is fixed at `Submit`. [read-source] `workflow.go`, `wfmachine.go`; [read-docs] spec 6.9. (Compare with Temporal below.)

### B. Delivery guarantees and failure semantics

Authoritative table, from the project: [read-docs] `README.md` "Delivery Guarantees"

| Where | Guarantee |
|---|---|
| In-memory queue | At most once. Lost if the process exits. |
| redisq, sqliteq | At least once. |
| `Add` with `WithJobId` on shared storage | Stored once per ID (dedupe window), but the job can still run twice. |
| Topic | At most once per subscription. |
| Custom adapter | Whatever the adapter does; "can lose jobs". |

**Mechanism with redisq**
1. Pop: one Lua script moves the item to `:nacked` under a new ack ID, writes the visibility deadline to `:timeouts` and the start time to `:started`. [read-docs] spec 6.2
2. Job runs. Then VarMQ calls `Acknowledge` or `Reject`. [read-source] `job.go:588-640`
3. If the consumer dies: the heartbeat ZSET lets other owners requeue its items after the heartbeat timeout (default 30 s, min 5 s). A clean `Close` requeues at once. A process whose Redis pub/sub drops is treated as dead after about 3 s. [read-source] https://github.com/goptics/redisq/blob/main/queue.go lines 182-205
4. Visibility timeout (default 5 minutes) requeues any item not acknowledged in time, with or without a heartbeat. [read-source] `redisq/queue.go:133-135, 186-199`; [read-docs] `redisq/README.md:145-146`

**Known weak points of the mechanism**
- There are no automatic retries. A failed or panicking job is `Reject`ed, which ends it. "Nothing in VarMQ retries a job, so every failure is final." The same goes for delays, cron and rate limiting: "It has no built-in retry, delay, schedule or rate limit." The docs show hand-built patterns with `time.AfterFunc`, and warn that such timers are lost when the process exits, even with Redis. [read-docs] `docs/src/content/docs/persistence/overview.mdx:36,84`; `docs/src/content/docs/guides/patterns.mdx:8,22`; `docs/src/content/docs/reference/comparison.mdx`
- Long jobs: there is no per-job lock renewal. A job that runs longer than the visibility timeout (default 5 min) is given out again even though it is still running, "heartbeat or not". The user must raise the visibility timeout above the slowest job. [read-source] `redisq/queue.go:191-192`; [read-docs] `redisq/README.md:145`
- Heartbeat is per queue object (process), not per job. A stalled process that recovers can finish a job that has been re-run elsewhere; its late `Acknowledge` "still reports success". [read-source] `redisq/queue.go:194-198`
- Poison jobs: a job that crashes every consumer is requeued about 3-4 s after each crash with "no retry limit or dead-letter queue". [read-docs] https://github.com/goptics/redisq/blob/main/docs/design.md "Delivery guarantees"
- Lost-reply semantics: `Enqueue` may store a job twice if go-redis re-sends after a lost reply; only `EnqueueOnce` with a unique ID protects. Dedup window is 5 min, after which the same ID can be pushed again. [read-docs] `redisq/docs/design.md`; `varmq/docs/.../persistence/redis.mdx:295`
- Outcome loss: a job whose outcome message is lost (reconnect) with no retained record is never reported to its watchers. With default retention (no completed records since spec 1.10.0) a watcher that starts after completion "waits for good". [read-docs] `redisq/docs/design.md`; `CHANGELOG.md` v1.11.0 "Remote job outcome"
- Stop/Pause do not park jobs a durable worker already took: "Taken jobs run." If they cannot finish before the visibility timeout, another consumer may get them. [read-docs] `persistence/overview.mdx` "Acknowledgement"
- `Close` on a redisq queue requeues everything it took, including jobs still running, if the user closes in the wrong order. [read-docs] `persistence/overview.mdx` "Shutting down"
- sqliteq: before 0.4.0, opening a queue on a file in a second process requeued rows another live process was running (duplicate execution). Fixed by owner plus heartbeat in 0.4.0 (2026-12-02). The varmq docs still say "use one process for each database file" (stale text, not updated). Mixed versions on one file are unsafe. A frozen process that claimed an item again can end the second run with the first run's ack ("Known limit"). [issue] https://github.com/goptics/sqliteq/issues/27; [read-docs] `sqliteq/CHANGELOG.md` 0.4.0; `varmq/docs/.../persistence/sqlite.mdx`
- Failure of `Reject`/`Acknowledge` (return false) is only reported on `Errs()` and the handler; the job's function has already run. [read-docs] `persistence/overview.mdx`
- In-memory unbounded growth: queues have no capacity by default; `Add` never blocks, so memory grows if producers outpace workers. Full queue, closed queue and duplicate ID all return the same `false`. [read-docs] `troubleshooting.mdx:10,34-36`; `production.mdx`

**What happens when a worker dies?**
- In-memory: all pending and running jobs are lost. [read-docs]
- redisq: items return after the heartbeat timeout (about 3-30 s) or the visibility timeout (5 min), run again from the start. [read-docs]
- sqliteq 0.4.0: items return one heartbeat timeout (30 s default) after the last heartbeat; a clean close returns them at once. [read-docs] `sqliteq/CHANGELOG.md`

### C. Performance and benchmarks

All numbers are measured by the varmq author, in a repo under the same organisation (https://github.com/goptics/benchmarks, 0 stars). This is a vendor claim. No independent measurement was found. [read-docs]

- Worker pool suite: i7-13700 (24 threads), Go 1.27, 2026-12-02, varmq main `fad1452a`. 50K workers, 15M tasks (sleep 10 ms, short CPU loop, mix), 1 to 1M producers. varmq 4.68 M tasks/s vs ants 2.08, errgroup 2.20, gopool 1.79, conc 1.47, workerpool 1.33, pond v2 0.59. Memory per 1M tasks: varmq 116 MB, ants 15 MB, hand-rolled channel pool 14 MB, pond 317 MB. [read-docs] `README.md` "Performance"
- Method caveats stated by the author: `-benchtime=2x`, "each row covers two iterations, with no warm-up iteration", "absolute numbers change from run to run, so compare ratios", logged only on one machine; memory includes unbounded queue because `Add` never blocks. [read-docs] `docs/src/content/docs/reference/benchmarks.mdx`
- Redis suite (varmq+redisq vs Asynq v0.26.0, rmq, taskq, gocraft/work), Redis 7.2 pinned to one core, client in the same process (instances are "not separate OS processes"). Results (jobs/s, Noop job): 100 producers: varmq up to about 140K (W1000/C1), Asynq about 16K. One producer: rmq leads (about 26-30K) and varmq about 16-19K, last on enqueue-only at 19.6K/s. Enqueue-only at 100 producers: varmq 666K vs rmq 197K. [read-docs] https://github.com/goptics/benchmarks/blob/main/redis/README.md
- Latency (enqueue to handler, one job at a time): taskq p50 0.065 ms, varmq 0.072 ms, gocraft 0.18, rmq 1.46, Asynq 993 ms. The author notes Asynq "sleeps 0.5 to 1.5 s after an empty poll", and says "Do not rank these three subjects from one run": taskq measured 0.062/0.118/0.065 ms across runs. [read-docs] same file
- Fairness caveat: varmq pushes batch ("Pushes and finishes that overlap on one queue object share a script call (up to 256)"), and varmq jobs have no ID (no outcome watch) and no completed records, so varmq is measured without its heavier features. [read-docs] same file
- SQLite suite vs River, goqite, backlite: varmq/sqliteq fastest in every scenario, 6.4K jobs/s mixed, 16.2K drain at 1000-page WAL checkpoint (15.2K/29.2K at 10000) vs goqite 2K/3K. [read-docs] `README.md`; https://github.com/goptics/benchmarks/blob/main/sqlite/README.md
- Micro: in-memory `Add` about 1,020 ns/op, 1 alloc; `AddAll` about 144 ns per job. [read-docs] `reference/benchmarks.mdx`
- Throughput of a Go in-process pool in this range tells us about channel/queue overhead, not about work done: the tasks are 10 ms sleeps or short loops. [unverified reading, from the task shape stated in the README]
- No benchmark measures what happens under failure (worker death, long jobs, large payloads, Redis failover), so the numbers say nothing about delivery cost under fault.

### D. Memory and resource behaviour

**Issue count (honest):** goptics/varmq has 17 issues in total (9 open, mostly feature or inventory tasks; 8 closed bug reports), nearly all filed Aug-Nov 2026. The bug issues are filed by the main author or one contributor from code review/repros, not by production users. There are no field reports of goroutine leaks, OOM or lost jobs from users. With 209 stars there is little production evidence either way. [issue] `gh issue list -R goptics/varmq --state all`

Concrete issues found (all from the varmq family):

| # | Link | Symptom | Root-cause class |
|---|---|---|---|
| 1 | https://github.com/goptics/varmq/issues/130 | `Purge()` removes a job added during the purge without closing it; `Wait()` blocks forever | API design / race (handle vs storage state) |
| 2 | https://github.com/goptics/varmq/issues/131 | Concurrency above MaxUint32 wraps to 0 and freezes worker (reachable through REST API) | Language runtime (integer overflow) |
| 3 | https://github.com/goptics/varmq/issues/132 | Stopped worker's retention timer evicts a live worker of the same name from the registry/REST | API design / race |
| 4 | https://github.com/goptics/varmq/issues/133 | Data race: `Restart` writes config ctx while `Add` copies config | Language runtime (data race) |
| 5 | https://github.com/goptics/varmq/issues/134 | Data race in `Response.Send` for `AddAll` on result/error workers | Language runtime (data race) |
| 6 | https://github.com/goptics/varmq/issues/135 | A job can start after `Pause()` returned with status Paused | Architecture (batch counted after status change) |
| 7 | https://github.com/goptics/varmq/issues/142 | Minimum idle-worker count wraps at very high concurrency | Language runtime (integer overflow) |
| 8 | https://github.com/goptics/varmq/issues/155 | `AddAll` with no items never closes `Results()`/`Errs()` | API design |
| 9 | https://github.com/goptics/sqliteq/issues/27 | Second process on one DB file requeues jobs another process runs, so duplicate execution | Architecture (no owner on claimed rows) |
| 10 | https://github.com/goptics/sqliteq/issues/9 | `RequeueNoAckRows` can panic on nil tx and swallows errors; rows stuck `processing` | Language/API (unchecked errors) |
| 11 | https://github.com/goptics/sqliteq/issues/6 | Non-atomic dequeue (SELECT then UPDATE) gives false empty results under concurrency | Architecture (SQLite semantics) |
| 12 | https://github.com/goptics/sqliteq/issues/7 | No `busy_timeout`/pool config: silent `SQLITE_BUSY` | Architecture (SQLite config) |
| 13 | https://github.com/goptics/sqliteq/issues/10 (open) | `Enqueue`/`Len`/`Values`/`Purge`/`Close` swallow errors; failure looks like an empty queue | API design |
| 14 | https://github.com/goptics/sqliteq/issues/8 | `newQueue` closes the shared `*sql.DB` on init failure, breaking other queues | API design / resource ownership |
| 15 | https://github.com/goptics/varmq/issues/184, https://github.com/goptics/redisq/issues/36 (open) | No Redis Cluster support | Architecture (missing feature) |
| 16 | CHANGELOG fixes #202, #207 (no issue pages): `Start` overwrote `Stopping` and lost a cancel; `Stop` on a busy worker returned `ErrRunningWorker` | State-machine races | Architecture |

- Classification: of the 15 bug issues across varmq and sqliteq (8 + 7), about 6 are concurrency or integer-overflow bugs in Go code (language runtime and shared-state design), about 5 are SQLite adapter correctness (architecture of the SQL claim model), and about 4 are API design (handles that never resolve, swallowed errors). None involve Redis, Chrome or browsers. [issue] (links above)
- No user-reported goroutine leaks, "zombie" processes, event-loop block or OOM in any varmq repo. [issue] (searched all state, all five repos). The absence reflects low adoption, not proven safety.

**Weak points read from source/docs (not issues)**
- Unbounded in-memory queues by default, and `Add` never blocks; memory is the only backpressure unless `WithQueueCapacity` is set. varmq uses 116 MB per 1M tasks vs 15 MB for ants in the author's own benchmark. [read-docs] `README.md`; `troubleshooting.mdx:34`
- Batch holds up to 32 jobs per goroutine hidden from capacity. [read-docs] `how-it-works.mdx:46`
- A job that ignores `j.Context()` cannot be stopped, so `StopAndWait` can hang at shutdown. [read-docs] `production.mdx:9`
- Panic stack trace is lost (`utils/main.go:14-21`) and errors do not carry the job ID ("An error from the worker does not say which job it came from."). [read-source], [read-docs] `production.mdx:11`
- REST API has no authentication and can read job payloads, stop workers, cancel jobs. "Whoever answers at the hub URL gets everything that `Handler` allows." [read-docs] `README.md` warnings
- Payload must be JSON-encodable on shared storage; results limited to 64 KiB. [read-docs] `CHANGELOG.md`, `persistence/overview.mdx`
- Workflow durable tasks with no registered store in a consumer process are left unacked ("not run"). [read-docs] `CHANGELOG.md`

### E. Sandbox story

- None. Job functions are Go closures in the same process and address space as the host program. No process isolation, no seccomp, no memory or CPU limit per job, no wall-clock kill (a Go goroutine cannot be killed). The docs have no sandbox/isolation page (grep: no match). Timeouts are "make a context with a deadline in the function"; "VarMQ cannot stop a function that does not return." [read-source] (grep of docs and root package); [read-docs] `guides/patterns.mdx:78-84`
- Panic recovery is the only containment, and covers only the handler goroutine. A fatal error (`fatal error: concurrent map writes`, out-of-memory, `os.Exit`, stack overflow) kills the whole process and every worker in it. [unverified for varmq specifically; this is a Go runtime property]

### F. Ecosystem strengths that are hard to copy

- A single typed Go API (`Job[T]`, `ResultWorker[T,R]`), small and easy to embed; same worker abstraction in memory and over Redis/SQLite. [read-docs]
- Producer-only processes, cross-process `Wait`/`Result`/`Cancel` by job ID, durable queue pause. [read-docs] `CHANGELOG.md`
- vartop dashboard plus REST API plus Prometheus: fleet view with history in SQLite, pause/resume/resize actions, outbound hub connection. Immature (0 stars) but present. [read-docs] https://github.com/goptics/vartop
- Language-neutral Redis spec (`spec/redis-storage.md`, `spec/openapi.yaml`) "shared by varmq-ts, varmq-rs, redisq" so TypeScript and Rust clients can share a queue. I did not verify that varmq-ts and varmq-rs exist as published packages. [read-docs] `CHANGELOG.md`; [unverified] for the clients
- Listed in Awesome Go. [read-docs] README badge
- Honest docs: a comparison page that lists what it lacks. [read-docs] `reference/comparison.mdx`
- Moat is thin: 209 stars, one maintainer, young (Feb 2025), frequent breaking changes.

### G. Weak or missing

(Evidence in sections A-E.)
- No retry, backoff, delay, cron, rate limit: "Build it yourself". [read-docs] `comparison.mdx`
- No DLQ and no retry limit; poison jobs loop in redisq. [read-docs] `redisq/docs/design.md`
- No per-job lease renewal; long jobs rerun at visibility timeout. [read-source]
- No sandbox, no per-job memory/CPU limits, no hard kill. [read-docs]
- No autoscaling on system load (manual `TunePool`). [read-source]
- Workflows are static DAGs, not durable code execution with replay. [read-source]
- Redis Cluster not supported yet (open). PostgreSQL "upcoming". [issue], [read-docs]
- In-memory mode: at-most-once; unbounded by default. [read-docs]
- No built-in browser, proxy, session, fingerprint, dataset concepts at all. [read-source] (grep)
- Benchmarks are self-measured, no independent replication found. [read-docs]
- Bug density is still high for a v1.11 (about 15 correctness issues in two months, race conditions in core types) and many were found by one reviewer. [issue]
- Docs lag the code in at least one place (sqlite.mdx on one process per file). [read-docs]

### H. Adjacent Go ecosystem (context for "why not just use it")

- asynq (https://github.com/hibiken/asynq, 13.9k stars, MIT, Redis): retries, unique tasks, cron scheduler, Asynqmon web UI. [read-docs] README. Open issue count 223 including stuck-active reports: https://github.com/hibiken/asynq/issues/1051, https://github.com/hibiken/asynq/issues/1144 ("Orphaned Tasks Stuck in ACTIVE State Without Lease Data"), https://github.com/hibiken/asynq/issues/420, https://github.com/hibiken/asynq/issues/1201 (grouped tasks stuck after server dies). [issue] Last push 2026-11-11. Shows that even a mature Redis queue has lease/stuck states. The author's own benchmark shows asynq with a 0.5-1.5 s poll latency. [read-docs]
- river (https://github.com/riverqueue/river, 6.1k stars, MPL-2.0): "fast, transactional job queue backed by Postgres or SQLite", with automatic retries, scheduling, unique jobs, web UI, cross-language clients (Go, Java, JS/TS, Ruby, Rust). Enqueue in the same DB transaction as application data. [read-docs] README. About 34 open issues. [issue] (GitHub search count)
- Temporal Go SDK (https://github.com/temporalio/sdk-go, 1.0k stars, MIT; server https://github.com/temporalio/temporal): "distributed, scalable, durable, and highly available orchestration engine"; durable execution relies on deterministic replay and the SDK ships a "Workflow determinism checker". [read-docs] README. It needs a Temporal server cluster.
- ants (https://github.com/panjf2000/ants, 14.5k stars) and pond (https://github.com/alitto/pond, 2.2k stars): in-process goroutine pools with no persistence. varmq positions itself against them and claims more throughput; ants uses about 8x less memory in the author's own benchmark. [read-docs] READMEs; `README.md`
- Why not just use varmq as a base: it is a good in-process typed pool with optional durability, but it has no retries/delays/cron/rate limits, no job lease, no sandbox, no load-based scaling. [derived from A-G]

### Feature matrix rows (varmq)

| Feature | varmq | Source |
|---|---|---|
| persistence | yes (redisq, sqliteq; in-memory default is volatile) | https://github.com/goptics/varmq/blob/main/README.md#delivery-guarantees |
| at-least-once delivery | partial (only with redisq/sqliteq; in-memory is at-most-once) | README.md "Delivery Guarantees" |
| ack/lock+renewal | partial (ack and Reject yes; lock is per-process heartbeat plus 5 min visibility timeout; no per-job renewal) | https://github.com/goptics/redisq/blob/main/queue.go (lines 182-205) |
| stalled recovery | partial (heartbeat and visibility timeout requeue; no retry limit/DLQ) | https://github.com/goptics/redisq/blob/main/docs/design.md |
| retries+backoff | no (docs: "does not run a failed job again") | https://github.com/goptics/varmq/blob/main/docs/src/content/docs/guides/patterns.mdx |
| delayed jobs | no (in-process timer pattern only) | same |
| priority | yes | README.md "Priority Queue" |
| rate limiting | no | patterns.mdx; comparison.mdx |
| concurrency control | yes (static plus `TunePool`) | worker_pool.go:10-45 |
| per-key groups/fairness | partial (multi-queue strategy `RoundRobin`/`MaxLen`/`MinLen`; no per-key groups) | README.md "Multi Queue Binds" |
| parent-child flows/DAG | partial (workflows with deps, results, undo; v1.11, static plan) | README.md "Workflows"; CHANGELOG.md |
| repeatable/cron | no | comparison.mdx |
| dedup/idempotency | partial (job ID dedupe via `EnqueueOnce`, 5 min window in redisq; not run-once) | redisq/docs/design.md |
| sandboxed execution | no | patterns.mdx:84 |
| browser pool management | no | (none in repo) |
| autoscaling on system load | no (manual `TunePool`) | worker_pool.go |
| proxy/session mgmt | no | (none in repo) |
| anti-bot/fingerprint | no | (none in repo) |
| dataset/storage | no (queue storage only; job results up to 64 KiB) | CHANGELOG.md v1.11.0 |
| dashboard/UI | partial (separate vartop project, 0 stars; REST API; Prometheus) | https://github.com/goptics/vartop |
| multi-language clients | partial (shared Redis spec; TS/Rust clients not verified) | spec/redis-storage.md; [unverified] clients |
| distributed workers | yes (redisq; sqliteq multi-process since 0.4.0) | README.md "Shared Storage" |
| durable workflow (event-sourced replay) | no (task DAG state machine, no replay) | spec/redis-storage.md 6.9 |
| crash recovery of in-flight work | partial (requeue after heartbeat/visibility timeout; reruns from start; no checkpoint) | redisq/docs/design.md |
| backpressure | partial (`WithQueueCapacity` returns false; unbounded by default; not enforced for redisq/sqliteq) | docs `persistence/overview.mdx`; `troubleshooting.mdx:34` |
| observability/metrics | partial (3 counters, REST, Prometheus example; no tracing, errors lack job ID) | docs `guides/metrics.mdx`; `production.mdx:11` |


# Part 3

## Crawlee (apify/crawlee, JS/TS) - incumbent study

Evidence tags: [read-source] [read-docs] [issue] [blog] [unverified].
Source tree studied: shallow clone of `apify/crawlee` at commit `1e2b8231f42a4c123ce0d98383650b6033ce6ba7` (lerna version **4.0.2**, CHANGELOG date 2026-12-18; v3.18.4 released the same day on the 3.x line). Also cloned `apify/crawlee-storage` (Rust storage core). Path prefix for all `packages/...` and `docs/...` references: `https://github.com/apify/crawlee/blob/1e2b8231f42a4c123ce0d98383650b6033ce6ba7/`.
Repo health at fetch time: 26,864 stars, 130 open issues [read-source via `gh api repos/apify/crawlee`]. crawlee-python: 9,744 stars, latest release v1.11.9 (2026-12-22) [read-source via `gh api repos/apify/crawlee-python`].

IMPORTANT version caveat: v4.0.0 went GA on 2026-12-03 ([CHANGELOG.md](https://github.com/apify/crawlee/blob/master/CHANGELOG.md)) and rewrote autoscaling, request-queue locking, and storage backends. Most historical pain points below are from v1/v2/v3. Each is marked with whether v4 changed the mechanism.

---------------------------------------------------------------------------------------------------

### A. Core design

#### A1. Process model and state location
- Crawlee is one Node.js process per crawler instance. `grep -rn "worker_threads\|new Worker("` across `packages/*/src` returns nothing [read-source]. User handler code runs in the same process and same event loop as the crawler core, the autoscaler, and the storage frontend.
- Horizontal scale is "run more processes that share one locking request queue". The official guide `docs/guides/parallel-scraping/parallel-scraping.mdx` says concurrency inside one process hits "the runtime environment's inability to process more requests simultaneously" and tells users to parallelise by processes [read-docs].
- State lives in a pluggable `StorageBackend` (4 classes in v4, was 7): Dataset, KeyValueStore, RequestQueue backends [read-docs: `docs/upgrading/upgrading-v4/storage-backends.md`]. Default backend: `FileSystemStorageBackend` if `persistStorage` is true (default), else `MemoryStorageBackend` [read-source: `packages/core/src/service-locator.ts` lines 48, 229-243; `packages/core/src/configuration.ts` line 78]. Apify platform provides a cloud backend through the Apify SDK (not in this repo) [read-docs].
- v4 moved the file-system storage core to a Rust N-API extension, `@crawlee/fs-storage-native` (repo `apify/crawlee-storage`, v0.2.2 on 2026-09-17, shared by the Node and Python bindings) [read-source: `packages/fs-storage/package.json` line 45; `crawlee-storage/AGENTS.md`; `crawlee-storage/CHANGELOG.md`]. This is Apify's own answer to a slow/fragile JSON-file queue.

#### A2. RequestQueue and dedupe
- A `RequestQueue` holds `Request` objects with a unique `uniqueKey`. Default key = normalised URL (method+payload only if `useExtendedUniqueKey`) [read-source: `packages/core/src/request.ts` lines 210-222, 329-349]. Two requests with the same key are the same request; the second add is ignored. Doc comment: "it can only contain Request instances with distinct uniqueKey properties" [read-source: `packages/core/src/storages/request-queue.ts` lines 89-96].
- Storage id = first 15 chars of base64(sha256(uniqueKey)) with `+/=` stripped [read-source: `packages/core/src/storages/utils.ts` lines 124-128]. A 15-char base62-ish id is about 89 bits, so collision is not a practical risk; noted only because it is an id-by-hash design.
- Frontend caches: `LruCache` of up to 2,000,000 entries (`MAX_CACHED_REQUESTS`) plus a two-generation `RequestDeduplicationCache` (default 1,000,000 keys) that can only miss (harmless resubmit), never false-hit [read-source: `request-queue.ts` line 55; `packages/core/src/storages/request-dedup-cache.ts`].
- v3 had `RequestQueueV1` (frontend-side head cache, no locking) and `RequestQueueV2` (server-side locking, default since 3.10). v4 merged them into one `RequestQueue` and made the backend the single source of truth; the frontend no longer keeps a queue head or in-progress set, and the "stuck queue self-recovery" (`internalTimeoutMillis`) was removed [read-docs: `docs/upgrading/upgrading-v4/storage-backends.md`].
- Lifecycle in v4: `fetchNextRequest()` hands out a pending request and marks it in progress; `markRequestAsHandled()` finishes it; `reclaimRequest()` returns it to the queue; `isEmpty()` (nothing fetchable now) is separate from `isFinished()` (nothing pending and nothing in progress, even locked by other clients) [read-docs: same page; read-source: `request-queue.ts` lines 727-870].
- Ordering: only FIFO plus a boolean `forefront` (LIFO head insert). No numeric priority, no delay-until timestamp on a request [read-source: `request-queue.ts` operation options; grep for `priority`/`runAt`/`notBefore` in `request.ts` finds none].
- `RequestList`: static, in-memory list of sources, can persist a cursor via `persistStateKey` into the KeyValueStore so a restarted process resumes where it stopped; no dynamic add [read-source: `packages/core/src/storages/request-list.ts` lines 46, 219-222, 310-316].
- v4 adds `IRequestManager` composition (`RequestManagerTandem`) and a `ThrottlingRequestManager` that keeps one sub-queue per domain with exponential backoff (`baseDelaySecs`, `maxDelaySecs`, `maxDomainStallSecs`), `Retry-After` support, robots.txt `Crawl-delay`, and persisted state [read-source: `packages/basic-crawler/src/internals/throttling-request-manager.ts` lines 1-60]. This is the only "per-key group" feature, and it is domain-specific.

#### A3. Locking and in-progress tracking
- Memory backend: in-progress ids live in a `Set`; comment says there is "no need for an expiring, cross-process-visible lock" [read-source: `packages/core/src/memory-storage/resource-clients/request-queue.ts` lines 58-66].
- File-system backend (Rust): the lock is a future-dated `orderNo` stored in the request's own JSON file ("The file is the source of truth for the lock"); `DEFAULT_LOCK_MILLIS = 3 * 60 * 1000`; per-request lock extension added in 0.2.2 (`extendRequestProcessingTime`) [read-source: `crawlee-storage/crawlee-storage/src/request_queue.rs` lines 24, 533-600; `CHANGELOG.md`].
- `requestQueueAccess: 'single'` (default) assumes this process is the only consumer and immediately reclaims requests a previous run left in progress (crash recovery). `'shared'` treats them as a live peer's lock until the lock expires on the wall clock [read-source: `packages/fs-storage/src/file-system-storage.ts` lines 62-80].
- The crawler tells the queue how long it will hold a request (derived from `requestHandlerTimeoutMillis`) via `setExpectedRequestProcessingTime` (raise-only), and `context.extendTimeout` maps to per-request lock extension. Docs: "If ... your processing may exceed the 3-minute default lock, call setExpectedRequestProcessingTime" [read-docs: `docs/upgrading/upgrading-v4/storage-backends.md`; read-source: `request-queue.ts` lines 880-910].
- Writes use `atomic_write`: write temp file in same directory, then `rename` [read-source: `crawlee-storage/crawlee-storage/src/utils.rs` lines 78-110]. There is no `fsync`/`sync_all` call in that function, so power-loss durability is not guaranteed (rename atomicity protects against torn files from process kill, not against OS crash) [read-source, inference].
- Apify cloud: locking is done server side by the platform API (`listAndLockHead`, `prolongRequestLock`, `deleteRequestLock` in v3; internal to the client in v4) [read-docs: storage-backends.md]. Per-resource API rate limit: 60 requests/second per resource by default, global 250,000/min [read-docs: https://docs.apify.com/api/v2 "Rate limiting"]. Platform-specific consistency logic was pushed out to the Apify SDK in v4 ([#3328](https://github.com/apify/crawlee/issues/3328)) [issue].

#### A4. AutoscaledPool -> ConcurrencySystem (v4)
v3 `AutoscaledPool` + `Snapshotter` + `SystemStatus` were collapsed in v4 into `ConcurrencySystem`; `AutoscaledPool` is now an internal "bare task loop" [read-docs: `docs/upgrading/upgrading-v4/autoscaling.md`]. Defaults read from source (all in `packages/basic-crawler/src/internals/autoscaling/`):

| Parameter | Default | Source |
|---|---|---|
| `maxConcurrency` | 200 | `concurrency-system.ts` line 19 [read-source] |
| `minConcurrency` | 1 | line 20 |
| `desiredConcurrencyRatio` | 0.9 (only scale up if current >= 90% of desired) | line 22; `#autoscale` lines 540-556 |
| `scaleUpStepRatio` / `scaleDownStepRatio` | 0.05 each (ceil of 5% of desired) | lines 23-24, 577-598 |
| Memory signal: `maxUsedRatio` / `overloadedRatio` | 0.9 / 0.2 | `memory-load-signal.ts` lines 27-35, 61-62 |
| Event-loop signal: `maxBlockedMillis` / `overloadedRatio` | 50 ms / 0.6 | `event-loop-load-signal.ts` lines 29-37, 57-59 |
| CPU signal `overloadedRatio` | 0.4 | `cpu-load-signal.ts` line 44 |
| Storage-backend (rate-limit 429) signal: interval / `maxErrors` / `overloadedRatio` | 1 s / 3 / 0.3 | `storage-backend-load-signal.ts` lines 28-42 |
| Current-status window / historical window | 5 s / 30 s | `system-status.ts` lines 8-16 |

Mechanics:
- Dispatch gate (`hasCapacityForTask`): refuse if current >= desired; refuse if the 5 s window is not idle AND current >= minConcurrency [read-source: `concurrency-system.ts` lines 470-490].
- Scale tick: if the 30 s historical window is idle, below max, and current >= 0.9*desired, desired += 5%; if not idle and above min, desired -= 5% [read-source: lines 540-556]. Growth is therefore at most 5% per tick, and the default tick (`autoscaleIntervalSecs`) is 10 s [read-source: `concurrency-system.ts` lines 29-31]. Ramping from 1 to 200 workers takes many minutes; `initialConcurrency` exists to skip this.
- `maxTasksPerMinute` is a separate 60-bucket counter [read-source: lines 403-410, 491-496].
- Custom signals (`LoadSignal` interface), e.g. proxy health, can be injected; any signal overloaded means the whole system is overloaded [read-source: `snapshotter.ts` lines 41-56].
- One `ConcurrencySystem` can be shared by several crawlers to cap combined concurrency [read-docs: autoscaling.md]. Open request [#3833](https://github.com/apify/crawlee/issues/3833) (2026-07) asks for per-consumer rate limits on a shared system; a maintainer comment says the shared budget works but per-consumer `maxTasksPerMinute` is missing [issue].
- Memory input: a `SYSTEM_INFO` event every 1000 ms (`systemInfoIntervalMillis`) carries `memCurrentBytes = mainProcessBytes + childProcessesBytes` and a CPU ratio [read-source: `packages/core/src/events/local-event-manager.ts` lines 105-132; `configuration.ts` line 67]. Child-process memory (Chrome) is found by spawning `ps -A -o ppid,pid,stat,rss,comm` (PowerShell on Windows) and walking the tree [read-source: `packages/core/src/system-info/ps-tree.ts` lines 1-60]. Memory limit comes from `CRAWLEE_MEMORY_MBYTES` or `availableMemoryRatio` of total memory, cgroup aware since 4.0.0 [read-source: `memory-load-signal.ts` lines 70-90; CHANGELOG 4.0.0 "read memory and cpu limits from the whole cgroup hierarchy"].
- Weak points visible in source: (1) the system only throttles; there is no kill/evict action when memory is critical, just a warning (`Memory is critically overloaded...`) rate limited to once per 10 s [read-source: `memory-load-signal.ts` lines 7-8, 104-130]; (2) a `ps` subprocess every second is the memory probe for browser crawlers.

#### A5. BasicCrawler: retries, timeouts, state
- `maxRequestRetries` default **3**; `requestHandlerTimeoutSecs` default **60**; internal request timeout = `max(2 * handlerTimeout, 300 s)` (`CRAWLEE_INTERNAL_TIMEOUT` overrides); `retryOnBlocked` default false; `blockedStatusCodes` default `[401, 403, 429]`; `sameDomainDelaySecs` default 0 [read-source: `packages/basic-crawler/src/internals/basic-crawler.ts` lines 952, 969, 1175-1195, 953; `session-pool/consts.ts`]. v4 times navigation and handler separately, and lets a router route override its own timeout [read-docs: `upgrading-v4.md` "What v4 does better"].
- Retry mechanism (`requestFunctionErrorHandler`, lines 2954-3048): on error, `retryCount++` then `reclaimRequest` back into the queue. There is **no backoff delay** in the generic path; the request just returns to the queue (tail unless the error handler requests forefront). `RequestThrottledError` (HTTP 429 from a paced domain) is the exception: it is reclaimed without costing a retry or session score [read-source]. After retries are exhausted the request is marked handled and `failedRequestHandler` runs.
- Timeouts are **cooperative**. `request-timeout.ts` doc: "Work stuck somewhere that never calls `tryCancel()` keeps running after that" [read-source: `packages/basic-crawler/src/internals/request-timeout.ts` lines 7-12]. The crawler moves on and flags the context as expired; the orphaned user promise is not killed. On a migration drain that does not finish in time the crawler logs "Those requests' results may be duplicated" [read-source: `basic-crawler.ts` ~lines 2680-2700].
- v4 storage transactions: writes to Dataset/KeyValueStore inside a request handler are deferred and committed only on success, committed before `markRequestAsHandled`; RequestQueue additions default to `writeThrough` (idempotent by `uniqueKey`). Commit timeout 300 s [read-source: `packages/core/src/storages/transaction.ts` lines 1-45; `basic-crawler.ts` lines 2543-2580, 2727-2760]. This is a real step toward effectively-once output, but the in-memory/filesystem commit is not a distributed transaction.
- Persistence: periodic `PERSIST_STATE` event every 60 s (`CRAWLEE_PERSIST_STATE_INTERVAL_MILLIS`); `MIGRATING`/`ABORTING` events from the Apify platform pause the crawler and persist statistics [read-source: `events/event-manager.ts` lines 10-17, 106, 146; `configuration.ts` line 60; `basic-crawler.ts` lines 1833-1846, 2680-2705]. `crawler.useState()` / `useState()` stores arbitrary JSON in the KeyValueStore under `CRAWLEE_STATE_<id>`; `RecoverableState` handles persist/restore with a 60 s timeout [read-source: `basic-crawler.ts` lines 597-625, 2101; `packages/core/src/recoverable-state.ts` lines 12-16].
- Statistics: per-crawler `Statistics` (succeeded/failed, retry histogram, avg durations) persisted via KV store; `ErrorTracker` groups errors by name/code/message/stack location and can save HTML+screenshot snapshots [read-source: `crawlers/statistics.ts`, `crawlers/error-tracker.ts`, `error-snapshotter.ts`]. OpenTelemetry package `@crawlee/otel` traces the request pipeline and forwards logs [read-docs: `packages/otel/README.md`].
- No in-library cron, parent/child flows, or workflow engine. Request routing is via `userData.label` + `Router`; crawl depth via `maxCrawlDepth`. Page-to-page "flow" is user code that enqueues links.

#### A6. Browser layer
- `BrowserPool` defaults: `maxOpenPagesPerBrowser` 20, `retireBrowserAfterPageCount` 100, `operationTimeoutSecs` 15, `closeInactiveBrowserAfterSecs` 300, `retireInactiveBrowserAfterSecs` 10, `useFingerprints` true [read-source: `packages/browser-pool/src/browser-pool.ts` lines 34-46, 93-146]. `useIncognitoPages` is false by default, so by default all pages in a browser share one context (cookies, cache) [read-source: `browser-pool.ts` lines 739-760; `launch-context.ts` line 108].
- Retiring = remove from rotation; open pages finish; browser closed when drained [read-source; issue #1829 maintainer comment].
- Killing: Puppeteer controller waits for `browser.close()` and arms a `SIGKILL` timer on the browser process; Playwright controller just calls `browser.close()` and carries the source comment `// TODO: We need to be absolutely sure the browser dies.` / "Playwright does not have the browser child process attached to normal browser server" [read-source: `packages/browser-pool/src/puppeteer/puppeteer-controller.ts` lines 124-141; `playwright/playwright-controller.ts` lines 96-99]. So for Playwright the pool has no guaranteed process-level kill.
- Fingerprints: `fingerprint-generator` ^3 + `fingerprint-injector` ^3 (Apify `fingerprint-suite`) are default-on for Playwright/Puppeteer crawlers [read-source: `packages/browser-pool/package.json` lines 37-38; docs `docs/guides/avoid-blocking.mdx`]. In v4 a Session carries a `{browser, platform, device}` hint that seeds both the HTTP client impersonation (impit) and the browser fingerprint [read-docs: `avoid-blocking.mdx` lines 66-72].
- v4 adds `remoteBrowser` option to attach to a remote browser service while the crawler keeps session/request lifecycle [read-docs: upgrading-v4.md; `docs/guides/remote-browser.mdx`].

#### A7. SessionPool and proxies
- Session = proxy URL + cookie jar + error score + fingerprint hint. Defaults: `maxPoolSize` 1000, session `maxAgeSecs` 3000, `maxUsageCount` 50, `maxErrorScore` 3, `errorScoreDecrement` 0.5, selection `random` (or `round-robin` in v4 via `sessionReuseStrategy`) [read-source: `session-pool/session-pool.ts` lines 14, 132-160; `session-pool/session.ts` lines 16-50].
- Blocking is detected by status code (401/403/429) or `SessionError`, which retires the session and retries with a fresh one [read-source: `basic-crawler.ts` lines 2586-2594, 3003-3029]. Session pool state is persisted to KV store; v4 stops storing proxy passwords there [read-source: CHANGELOG 4.0.0].
- `ProxyConfiguration`: static `proxyUrls` rotation or `newUrlFunction`; v4 removed proxy tiers (`tieredProxyUrls`) in favour of rotating the whole session [read-docs: upgrading-v4.md; `sessions-and-proxies.md`]. Apify Proxy comes via the SDK, not this repo.

#### A8. Storage frontends
- `Dataset`: append-only; `pushData`, `getData`, `exportToJSON/CSV` to a KV store [read-source: `packages/core/src/storages/dataset.ts` lines 189, 402-480]. `KeyValueStore`: bytes-with-content-type; serialization in the frontend, backend is "a plain byte transport" [read-docs: storage-backends.md]. Local layout is one JSON file per request, per dataset item, per KV record, matching the Apify cloud layout [read-source: `crawlee-storage/AGENTS.md`].
- `purgeOnStart` default true: default storages are wiped on each start unless disabled [read-source: `configuration.ts` line 53]. v4: multiple crawlers in one process no longer share the default queue; repeated `run()` no longer empties it [read-docs: upgrading-v4.md].

---------------------------------------------------------------------------------------------------

### B. Delivery guarantees and failure semantics

Honest statement: Crawlee provides **at-least-once request processing with best-effort deduplication, and effectively-once output only for Dataset/KV writes inside a successful v4 handler transaction**. It documents neither guarantee as a contract. [read-source inference; no doc page states a delivery guarantee - grep of `docs/` for "at-least-once"/"exactly-once" not found [unverified: not exhaustively searched]].

| Failure | Mechanism | Weak point |
|---|---|---|
| Handler throws | `retryCount++`, `reclaimRequest`, up to `maxRequestRetries` (3), then `failedRequestHandler` [read-source: basic-crawler.ts 2954-3048] | No backoff; retried requests re-queued immediately (rate-limited domains aside). `errorHandler` itself failing "places the crawler and its storages into an unknown state and crawling will be terminated" [read-source: lines 2830-2850]. |
| Handler hangs | `requestHandlerTimeoutSecs` (60 s) via `@apify/timeout`; request reclaimed as failed [read-source] | Cooperative only; the hung promise keeps running (request-timeout.ts doc). In JS you cannot kill it; no isolation. |
| Process crash (single, fs backend) | In-progress requests reclaimed on next open (`requestQueueAccess: 'single'`) [read-source: file-system-storage.ts 62-80] | A request whose handler already pushed to Dataset (v3, or v4 `withDirectStorageAccess`) is re-run, so output duplicates. v4 transactions mitigate this for handler writes. No fsync (A3). |
| Process crash (shared fs queue / multi-process) | Lock expires after 3 min default, then re-fetched [read-source: request_queue.rs line 24] | Duplicate processing if handler outlives lock without `extendTimeout`; stalled work invisible for up to 3 min. |
| Event-loop stall | Locks are time based; no heartbeat thread | Issue [#2849](https://github.com/apify/crawlee/issues/2849) (open): locked requests "won't be locked anymore" when handlers are slower than the lock; "worse if the user runs a CPU-bound thing that stalls the event loop" [issue]. |
| Platform migration (Apify) | `MIGRATING` event, `pause(SAFE_MIGRATION_WAIT_SECS)`, persist state [read-source] | If drain times out: "results may be duplicated" (explicit in code). |
| Dedupe | `uniqueKey` per queue; caches bounded | Dedupe is by key equality only (URL fragment differs = new request, [#1805](https://github.com/apify/crawlee/issues/1805) open); a bounded cache can only cause harmless resubmits [read-source]. |
| Disk file corruption on unclean kill | atomic temp+rename (Rust core) | Pre-Rust v3 file backend produced empty/invalid JSON and held lock files on ECS Spot kills ([#2085](https://github.com/apify/crawlee/issues/2085)); maintainer: JSON file storage "meant to be used only locally ... not suited for long-running production crawlers" [issue]. |
| Lost request without handler | v3/v4 bug class where `newPage()` timeout inside `BrowserPool` makes the request "handled" without handler firing ([#3427](https://github.com/apify/crawlee/issues/3427), [#3670](https://github.com/apify/crawlee/issues/3670)) | Root cause an `AsyncLocalStorage` context leak through `p-limit` queueing (below). Fixed 2026-05 per issue state [issue]. |

---------------------------------------------------------------------------------------------------

### C. Performance and published benchmarks

- No first-party benchmark suite in the repo: `test/` has unit/integration/e2e directories only; no `benchmark` directory or script found (`find`/`grep` over repo) [read-source]. The only perf harness near the core is in the Rust storage repo: `crawlee-storage/benches/request_queue_fetch.rs` and `request_queue_open.rs`, with stated goal "Each call should cost the same regardless of how many requests are pending", default queue sizes 1,000 and 100,000 [read-source]. Result numbers not published in the repo [read-source].
- Vendor claims: Crawlee docs and Apify blog state HTTP crawling (Cheerio) is roughly 10x faster than browser crawling; the Apify blog post "Switching from Playwright to Cheerio made my scraper 10x faster" is a single-machine timing, which even a Crawlee-linked blog calls timings, not benchmarks [blog: https://blog.apify.com/switching-from-playwright-to-cheerio/ ; vendor claim]. The official Scrapy comparison post is feature based (autoscaling, queue management) with no throughput table [blog: https://crawlee.dev/blog/scrapy-vs-crawlee ; I fetched the page and found no benchmark numbers; vendor].
- Third-party: a "turbo-surf" harness lists Crawlee CheerioCrawler and Scrapy as engines ([README](https://raw.githubusercontent.com/miaskiewicz/turbo-surf/HEAD/harness/crawlers/README.md)); I could not retrieve its result table [unverified]. Thunderbit review blogs are single-run timings and commercial competitors [blog; unverified quality].
- Structural cost observations from source [read-source]: JSON (de)serialise of each request in storage; 1 Hz `ps -A` subprocess for memory; Cheerio parsing and the user handler share the main event loop (event-loop signal threshold 50 ms); `HttpCrawler`-family default desired concurrency 10 vs 1 for others (v4 preset).
- Honest gap: I found **no independent, reproducible requests/second or memory-per-page benchmark** for Crawlee versus other frameworks. Anyone wanting a number must measure.

---------------------------------------------------------------------------------------------------

### D. Memory and resource behaviour: pain-point catalogue

Root-cause classes: RUNTIME (Node/V8/ALS), ARCH (Crawlee design), CHROME (browser/driver), API (API design / defaults), PLATFORM (Apify hosting).

| # | Issue | Symptom | Root cause class | Status |
|---|---|---|---|---|
| 1 | [#3427](https://github.com/apify/crawlee/issues/3427) -> [#3670](https://github.com/apify/crawlee/issues/3670) | Under high concurrency PlaywrightCrawler (Camoufox) reports 100% complete, requests "handled" but `requestHandler` never ran; app hangs. #3670 repro: `operationTimeoutSecs: 0.001`, 5 URLs -> only 3 outcomes, final log says "5 requests: 2 succeeded, 3 failed" | RUNTIME + ARCH: comment in #3427 identifies `AsyncLocalStorage` context leaking through `p-limit`'s `next()` chain in `BrowserPool.newPage()`; the cancel signal of one task hits the next | Closed 2026-05 [issue] |
| 2 | [#2849](https://github.com/apify/crawlee/issues/2849) | RequestQueue locks lost: 25 requests locked for 60 s, each 10 s; later ones lose lock; worse with CPU-bound handlers. Follow-up comment: with RQ v2 on Apify some requests "successfully" handled multiple times; `requestLocking:false` avoids it | ARCH (time-based lock, no heartbeat) + RUNTIME (single event loop) | Open [issue] |
| 3 | [#997](https://github.com/apify/crawlee/issues/997), [#1284](https://github.com/apify/crawlee/issues/1284) | AutoscaledPool stuck at `currentConcurrency: 0` with `desiredConcurrency: 100` and idle system status; actor "died there" for hours. Reporter: pool code "really hard to prove there isn't a race condition" | ARCH (frontend-side queue head cache drift) + PLATFORM (huge default API timeout) | Closed; maintainers: v2.2.2 lowered RQ API timeout to 30 s; "redesign request queue to get rid of the local caching ... in v3" [issue] |
| 4 | [#1829](https://github.com/apify/crawlee/issues/1829) -> PRs [#4108](https://github.com/apify/crawlee/pull/4108), [#4116](https://github.com/apify/crawlee/pull/4116) | `page.close()` hangs forever (hours) after navigation timeout (TikTok); PR text: browser "acknowledges a close and then never destroys the target", so `activePages` never decremented, browser stuck at `maxOpenPagesPerBrowser`, never retired. Later measurements show it needs a page that navigates itself while close is in flight | CHROME (+ ARCH: bookkeeping tied to a promise that may never settle) | Closed 2026-09-24; v4 needs same shape [issue] |
| 5 | [#2560](https://github.com/apify/crawlee/issues/2560) | 32 worker threads x k8s containers, new PlaywrightCrawler per domain with `drop()`; fine for ~60 min then rising "Target page, context or browser has been closed" until more failures than successes | CHROME + ARCH (lifecycle of many short crawlers, browsers) | Closed 2024-07; no fix described in thread [issue] |
| 6 | [#3809](https://github.com/apify/crawlee/issues/3809) | CheerioCrawler: strings extracted from `$` pin the entire page HTML (V8 sliced strings); memory grows when stored outside a Dataset | RUNTIME (V8 string slicing; upstream chromium issue 41480525) | Closed `wontfix` 2026-07 by maintainer: "Cheerio / V8 issue" [issue] |
| 7 | [#4518](https://github.com/apify/crawlee/issues/4518) | v4 RC: each `RequestQueue` preallocated ~16 MB; 100 paced domains peaked ~1.5 GB; later comment: anonymous `MIGRATING` listener never removed on `drop()`, so a dropped queue stays reachable ("Possible AsyncEventEmitter memory leak detected" at 151st) | ARCH (global event manager outlives queues) | Closed; prealloc fixed in [#4519](https://github.com/apify/crawlee/pull/4519), listener leak in 4.0.1 per CHANGELOG [issue/read-source] |
| 8 | [#2085](https://github.com/apify/crawlee/issues/2085) | `Invalid Json from request-queue files`: empty request JSON + lock file left after unexpected shutdown (ECS Fargate Spot), crawl cannot resume after ~170k results | ARCH (non-atomic JSON file writes in v3 file backend) | Closed/moved to discussions; maintainer advice: disable persistence in production [issue] |
| 9 | [#2423](https://github.com/apify/crawlee/issues/2423) | Actor with 4 GB RAM: AutoscaledPool "refuses to scale up, as it only sees ~1 GB"; default `availableMemoryRatio` too low; users billed for provisioned not used memory. A later comment says `memoryMbytes`/`availableMemoryRatio` still problematic | API (default) + PLATFORM | Closed 2024-05 [issue] |
| 10 | [#751](https://github.com/apify/crawlee/issues/751) | `browser.newPage() timed out` under PuppeteerCrawler; machine had 11 GB free | CHROME | Closed 2020 "most likely fixed in 0.21.9", no repro [issue] |
| 11 | [#784](https://github.com/apify/crawlee/issues/784) | Chromium processes not closed on Windows; `EPERM` unlinking Chrome temp profile on exit | CHROME / Puppeteer | Closed stale 2022; Puppeteer made a peer dependency [issue] |
| 12 | [#1223](https://github.com/apify/crawlee/issues/1223), [#1190](https://github.com/apify/crawlee/issues/1190) | Actor does not release memory; whole actor run randomly crashes with "Target closed" | PLATFORM/CHROME: maintainer: "addressed only on platform... we disallowed the creation of core dumps inside docker" | Closed [issue] |
| 13 | [#438](https://github.com/apify/crawlee/issues/438), [#1216](https://github.com/apify/crawlee/issues/1216) | Handler called multiple times for a single request in a big crawl (v0.x/v2); "already handled requests can creep back into processing" | ARCH (old RQ local cache) | #438 fixed by RQ rewrite in 0.22; #1216 fixed 2021 [issue] |
| 14 | [#2078](https://github.com/apify/crawlee/issues/2078), [#1805](https://github.com/apify/crawlee/issues/1805) | "Queue head returned a request that is already in progress" and "Lock file is already being held" with `sameDomainDelaySecs`; duplicate processing with URL fragments | API/ARCH (delay implemented by reclaiming, interacts with in-progress tracking); dedupe is key equality only | Both open [issue] |
| 15 | [#2536](https://github.com/apify/crawlee/issues/2536), [#1836](https://github.com/apify/crawlee/issues/1836) | `MaxListenersExceededWarning` with `maxPoolSize > 20` and `maxAgeSecs`; SessionPool creates more sessions than needed and ignores `maxUsageCount` under concurrency | ARCH/API (session lifecycle under concurrency) | #1836 closed 2026-05: fixed in v4 via `sessionReuseStrategy` per maintainer [issue] |
| 16 | [#2653](https://github.com/apify/crawlee/issues/2653) | `Failed to prolong lock for cached request` with RQ locking on file-system backend; maintainer: "please use RQ v1, we'll be disabling the locking support by default in v4" | ARCH | Closed stale; locking redesigned in v4 [issue] |
| 17 | [#4355](https://github.com/apify/crawlee/issues/4355), [#4341](https://github.com/apify/crawlee/issues/4341) | `ThrottlingRequestManager` releases all concurrency slots at once when a 429 back-off ends: 10 ok + 10 fresh 429 per cycle at 10 req/s limit | ARCH (rate limiting added late; burst release) | Closed; #4341: backs a domain off to `maxDelaySecs` when concurrency exceeds the rate limit. Shows rate limiting is new in v4 [issue] |
| 18 | [#3833](https://github.com/apify/crawlee/issues/3833) | Several crawlers in one process each autoscale on own snapshot, oversubscribing the host | ARCH | Partly solved by shared `ConcurrencySystem`; per-consumer rate limit missing (open) [issue] |
| 19 | [Discussion #2308](https://github.com/apify/crawlee/discussions/2308) | Playwright app slows then freezes after 1,000-1,500 sites; request for automatic memory management. Maintainer: "if you have issues with memory, it's probably a memory leak in your code" | CHROME/API (no lifecycle reaper beyond retire-after-N-pages) | Maintainer stance: no change [issue] |
| 20 | [fingerprint-suite #64](https://github.com/apify/fingerprint-suite/issues/64) | CreepJS detects real info through workers; "rating F-" | CHROME (fingerprint injection cannot reach workers) | Open since 2022; maintainer says worker support waits on automation libraries [issue] |

Additional observations from source and issues [read-source / issue]:
- Dead/leaked browsers are handled by `closeInactiveBrowserAfterSecs` (300 s) and retire-after-100-pages; CHANGELOG 4.0.2 still lists "browser-pool: clean up browsers retired or timed out while launching" (#4606), i.e. launch-timeout browser leaks were still being fixed in Dec 2026.
- GitHub search found **no issue titled "zombie" or "orphan" for Chrome**; community reports of orphan Chrome live in Apify Discord mirrors (e.g. Python users on crawlee 0.6 reporting "a lot of zombie processes") [blog/forum; unverified, Discord mirror].
- Event loop blocking: no dedicated issue found, but design admits it: event-loop snapshot threshold 50 ms, and #2849 says CPU-bound work breaks locks [read-source; issue].

Classification summary: about half the serious bugs trace to **architecture** (locks tied to wall clock; frontend caches that drift from storage; bookkeeping tied to promises that may never settle; global event manager), about a quarter to **Chrome/driver** behaviour Crawlee cannot control, and a few to **Node runtime** (AsyncLocalStorage context leakage, V8 sliced strings, single event loop, cooperative timeouts).

---------------------------------------------------------------------------------------------------

### E. Sandbox story

- None beyond browser contexts. No `worker_threads` or child-process job isolation anywhere in `packages/*/src` [read-source]. User `requestHandler` runs in the crawler process and can read the whole process memory, filesystem, environment, and proxy credentials.
- Browser isolation: pages share one context by default; `useIncognitoPages: true` gives one context per page at a performance cost; `browserPerProxy` is available. Maintainer: these "cause decreased performance (and therefore are false by default)" [read-source: `launch-context.ts` line 108; issue #2536 comment].
- Timeouts are cooperative (B above); a runaway synchronous loop blocks the event loop for every other request. There is no CPU/memory quota per request, no syscall/network policy, no kill of a single handler.
- v4 `remoteBrowser` moves the browser out of process, which isolates Chrome crashes but not handler code [read-docs: `docs/guides/remote-browser.mdx`].
- Apify platform provides Docker-level isolation per Actor run, not per request [read-docs, unverified detail].

---------------------------------------------------------------------------------------------------

### F. Ecosystem strengths that are hard to copy

- **Apify platform**: managed storage (RQ with server-side locks, dataset, KV), Apify Proxy (residential/datacenter pools), schedules, webhooks, migration events, run console, Actor store [read-docs: https://docs.apify.com/platform/limits; platform limits page lists memory up to 32 GB (Starter) / 262 GB (Business tier shown)]. Crawlee's `MIGRATING` pause/persist logic exists for this platform.
- **Anti-blocking stack**: `fingerprint-suite` (generator/injector/header-generator; open source, `apify/fingerprint-suite`), session-bound proxy+cookies+fingerprint, `impit` HTTP client with browser TLS impersonation (default HTTP client option in v4), Camoufox integration guide and `handleCloudflareChallengeHook` [read-docs: `docs/guides/avoid-blocking.mdx` lines 24, 66-72, 103-108; `packages/impit-client`; `packages/playwright-crawler/src/internals/utils/playwright-utils.ts`]. Effectiveness evidence: **no controlled study found**. The docs say Camoufox "might not get you through the challenge automatically" [read-docs]. fingerprint-suite issue #64 shows detection by CreepJS [issue].
- **Crawler variety under one API**: Cheerio, JSDOM, HTTP, Playwright, Puppeteer, Adaptive (switches HTTP vs browser based on a predictor), Stagehand (AI browser automation, `@crawlee/stagehand` requires Node >= 22.15) [read-source: `packages/*`].
- **Operational primitives**: routers with per-route timeouts, `enqueueLinks` with glob/regex/robots/sitemap loaders, error snapshots, robots.txt respect with Crawl-delay pacing, OTel package, Docker images, CLI templates [read-source/docs].
- **Languages**: JS/TS (26.9k stars) and **Crawlee for Python** (9.7k stars, v1.x, adds BeautifulSoup/Parsel/Playwright, Pydantic AI, Stagehand) share the Rust storage core (`crawlee-storage-python` bindings) [read-source: `apify/crawlee-storage`; gh api]. Web search found **no official Go or Rust port** of Crawlee; a Go package index entry for `github.com/apify/crawlee` exists but appears to be a mirror [unverified: https://packages.ecosyste.ms/registries/proxy.golang.org/packages/github.com%2Fapify%2Fcrawlee].
- **Community and docs**: large docs site, Discord, templates, `@crawlee/upgrade` migration-prompt generator [read-docs: upgrading-v4.md].

---------------------------------------------------------------------------------------------------

### G. Genuinely weak or missing areas (evidence based)

1. **No process isolation or hard kill for handlers** (E). Cooperative timeouts only. [read-source]
2. **Time-based locks without a heartbeat**: lost locks on event-loop stalls ([#2849](https://github.com/apify/crawlee/issues/2849) open). Default 3-minute lock. [issue/read-source]
3. **No generic job features**: no delayed jobs, no numeric priority, no cron/repeatable jobs, no parent-child flows, no durable workflow/replay. Only forefront, per-domain pacing, `maxRequestsPerMinute`. [read-source]
4. **Retries without backoff** in the generic path (immediate reclaim). Only the v4 `ThrottlingRequestManager` backs off, and only per domain on 429. [read-source]
5. **Single-process, single-event-loop engine**; horizontal scale means running more processes on a shared locking queue, which on the local file backend relies on `requestQueueAccess: 'shared'` and wall-clock lock expiry. [read-docs/read-source]
6. **Browser lifecycle is best effort**: Playwright path has no guaranteed process kill (source TODO); `page.close()` can hang (#1829); launch-timeout leaks fixed only in 4.0.2; maintainers decline an automatic memory manager (Discussion #2308). [read-source/issue]
7. **Autoscaler only throttles**; it cannot evict or restart a bloated browser, and its memory probe spawns `ps` each second. Defaults have caused under-utilisation in containers (#2423). [read-source/issue]
8. **Durability of local storage**: no fsync in the Rust `atomic_write`; one file per request; maintainers called JSON file storage unsuited to long-running production. [read-source/issue]
9. **Dedupe is naive**: key equality; URL fragments or tracking params create duplicates unless the user normalises (#1805). [issue]
10. **Anti-bot efficacy is unproven in public**: no benchmark against detectors; fingerprint worker leakage open since 2022. [issue]
11. **Rate limiting is young**: `ThrottlingRequestManager` is v4 and had burst-release behaviour fixed after RC (#4355 family); a shared budget lacks per-consumer rates (#3833). [issue]
12. **Platform coupling**: `MIGRATING`/`ABORTING` semantics, RQ consistency repair, proxy products, and scale limits (60 req/s per API resource) are tied to Apify; other hosts must rebuild them. [read-docs]
13. **v4 churn**: GA on 2026-12-03 with many breaking changes (AutoscaledPool no longer public, got-scraping optional, storage backend contract rewritten); 4.0.1/4.0.2 within 15 days shipped fixes to the new queue/listener/browser-pool code, so v4 is not yet field-proven. [read-source CHANGELOG]

---------------------------------------------------------------------------------------------------

### Feature matrix (Crawlee column only)

Legend: yes / partial / no. Links are repo paths under the commit prefix above, unless a URL is given.

| Feature | Crawlee | Evidence |
|---|---|---|
| persistence | yes (fs backend, Rust atomic temp+rename, no fsync; memory backend optional; Apify cloud) | `packages/fs-storage/src/file-system-storage.ts`; `crawlee-storage/src/utils.rs` [read-source] |
| at-least-once delivery | partial (implicit via reclaim and lock expiry; not documented as a guarantee; duplicates possible on migration/timeouts) | `basic-crawler.ts` 2954-3048; 2680-2700 [read-source] |
| ack/lock + renewal | partial (3 min lock, `setExpectedRequestProcessingTime`, per-request `extendRequestProcessingTime`; no background heartbeat) | `request-queue.ts` 880-910; `request_queue.rs` line 24 [read-source]; issue #2849 |
| stalled recovery | partial (lock expiry; single-owner crash reclaim on open; no active stalled-job checker) | `file-system-storage.ts` 62-80 [read-source] |
| retries + backoff | partial (retries yes, default 3; backoff only per-domain on 429 via ThrottlingRequestManager) | `basic-crawler.ts` 952, 3007-3022; `throttling-request-manager.ts` [read-source] |
| delayed jobs | no (domain pacing readiness only) | `request-manager.ts` PacingSignal [read-source] |
| priority | partial (boolean `forefront` only) | `request-queue.ts` addRequests options [read-source] |
| rate limiting | partial (`maxRequestsPerMinute`, `sameDomainDelaySecs`, per-domain throttle manager, robots Crawl-delay) | `concurrency-system.ts` 403-410; `basic-crawler.ts` 953 [read-source] |
| concurrency control | yes (min/max, autoscale, shared system across crawlers) | `concurrency-system.ts`; `docs/upgrading/upgrading-v4/autoscaling.md` [read-source/docs] |
| per-key groups/fairness | partial (per-domain sub-queues in ThrottlingRequestManager only) | `throttling-request-manager.ts` [read-source] |
| parent-child flows/DAG | no | no such module [read-source] |
| repeatable/cron | no in library (Apify platform schedules) | [read-source; platform docs unverified] |
| dedup/idempotency | yes (`uniqueKey`; bounded caches; key equality only) | `request.ts` 210-222; `request-dedup-cache.ts` [read-source] |
| sandboxed execution | no (browser contexts only, optional incognito pages) | no worker/child process use [read-source]; `launch-context.ts` 108 |
| browser pool management | yes (retire after N pages, inactivity close, SIGKILL fallback for Puppeteer; Playwright kill TODO) | `browser-pool.ts` 34-46; `puppeteer-controller.ts` 124-141; `playwright-controller.ts` 96-99 [read-source] |
| autoscaling on system load | yes (CPU, memory incl. child processes, event loop lag, storage 429) | `autoscaling/*.ts` [read-source] |
| proxy/session mgmt | yes (SessionPool, ProxyConfiguration, error score, retire on 401/403/429) | `session-pool/*.ts`; `basic-crawler.ts` 2586-2594 [read-source] |
| anti-bot/fingerprint | partial (fingerprint-suite default-on, impit TLS impersonation, Camoufox guide; no efficacy proof; worker leak open) | `docs/guides/avoid-blocking.mdx`; fingerprint-suite #64 [read-docs/issue] |
| dataset/storage | yes (Dataset, KeyValueStore, RequestQueue, export CSV/JSON, v4 transactions) | `dataset.ts`; `transaction.ts` [read-source] |
| dashboard/UI | no local UI (Apify console on platform; OTel traces) | `packages/otel/README.md` [read-docs] |
| multi-language clients | partial (JS/TS and Python; shared Rust storage core; no Go/Rust port found) | https://github.com/apify/crawlee-python ; https://github.com/apify/crawlee-storage [read-source/unverified for Go] |
| distributed workers | partial (many processes on a shared locking queue; fs `shared` mode or Apify cloud) | `parallel-scraping.mdx`; `file-system-storage.ts` 62-80 [read-docs/read-source] |
| durable workflow (event-sourced replay) | no | none [read-source] |
| crash recovery of in-flight work | partial (reclaim on reopen, `RequestList` cursor, `useState`, SessionPool/Statistics persisted every 60 s; handler side effects not replayed safely except v4 transactions) | `event-manager.ts`; `recoverable-state.ts`; `transaction.ts` [read-source] |
| backpressure | partial (autoscaler stops dispatch when system overloaded; no per-queue bound/priority shedding) | `concurrency-system.ts` 470-490 [read-source] |
| observability/metrics | partial (Statistics, ErrorTracker with snapshots, periodic status messages, OTel tracing; no Prometheus-style metrics found) | `statistics.ts`; `error-tracker.ts`; `packages/otel` [read-source] |

---------------------------------------------------------------------------------------------------

### Sources (primary)
- https://github.com/apify/crawlee (commit 1e2b823, v4.0.2) - paths cited inline
- https://github.com/apify/crawlee-storage (Rust storage core, v0.2.2)
- https://github.com/apify/crawlee-python
- https://github.com/apify/fingerprint-suite
- https://docs.apify.com/api/v2 (rate limits) and https://docs.apify.com/platform/limits
- Issues linked in section D (fetched with `gh issue view`)
- https://crawlee.dev/blog/scrapy-vs-crawlee ; https://blog.apify.com/switching-from-playwright-to-cheerio/ (vendor)

Research limits: GitHub search API rate limit stopped some queries; I did not run Crawlee, did not benchmark, and did not read the Apify SDK or Apify cloud server code. `SAFE_MIGRATION_WAIT_SECS` is 20 s [read-source: `basic-crawler.ts` line 162].
