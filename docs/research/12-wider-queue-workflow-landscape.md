# 12. Wider queue, workflow, pool and correctness landscape

Status: research only. No design, no code. Date of evidence: 2026-12-28.
Scope: widen reports 04 (BullMQ, varmq, Crawlee) and 05 (durable workflows). Do not repeat them. Find what they missed. Correct what is stale. Add 2026 developments.

## 0. Method and trust

Tags used on every claim:
`[read-source]` code, license file, release note or Jepsen report read in full. `[read-docs]` vendor or standards documentation read. `[issue]` GitHub issue or Jira ticket. `[blog]` blog post (vendor posts say VENDOR). `[paper]` paper or formal analysis. `[unverified]` search snippet only, or a claim from one sub-agent that I did not re-read.

How the evidence was gathered:
- Five research sub-agents each read primary sources in a separate scratch directory (`repos7/a1`, `a2`, `b`, `c`, `d`). All downloads are untrusted and were never run.
- I spot-checked these items myself against the primary source: repo stars, versions and release dates (`gh api`, 2026-12-28); licenses of Inngest, Restate, Golem, Dragonfly, Temporal, Hatchet, DBOS, Crawlee; BullMQ v6.0.0 and v5.64.0 release notes; status of 12 BullMQ issues cited by report 04; the NATS issues #7549, #7556, #7564, #7567, #9117 (all open); Faktory #537, River #1599, asynq #1210 (all open); the Jepsen Orkes report header; the Lambda durable limit of 30,000 operations; the Vercel Workflow pricing page and Vercel Queues pages; the `graphile-worker` dependency of the WDK Postgres world; the Redpanda archive notice; Lightpanda README.
- Anything else comes from a sub-agent and is tagged as that agent reported. Treat those as single-read.
- Star counts and dates come from the GitHub API on the date above. Some counts look high (for example Lightpanda 43,977, Scrapling 110,823). I report them as returned.
- Independent benchmarks are rare. Every benchmark below is marked VENDOR or INDEPENDENT. "INDEPENDENT, author-biased" means a third party ran it, but the author also sells a competing product.

## 1. Headline findings

1. **The queue market split in 2026 into "Redis list/Lua", "Postgres rows" and "log with share groups".** BullMQ v6 added a PostgreSQL backend (2026-07-30). Kafka 4.2 made share groups (queue semantics) production-ready. River, Oban, pg-boss, Graphile Worker and Procrastinate all store jobs as Postgres rows. [read-source] https://github.com/taskforcesh/bullmq/releases/tag/v6.0.0 ; [read-docs] https://kafka.apache.org/42/getting-started/upgrade/
2. **Licensing moved toward "source-available with a cap" in 2026.** Dragonfly 2.1 (2026-11-04) caps production use at 100 vCPUs. Redpanda 26.3 caps the free tier at 50 cores and archived its GitHub repo. Inngest is SSPL with an Apache-2.0 future license. Restate and Golem are BSL 1.1. A Blood pool that wants to be adopted under a permissive license is in a minority. [read-source] https://raw.githubusercontent.com/dragonflydb/dragonfly/main/LICENSE.md ; https://github.com/redpanda-data/redpanda ; https://github.com/inngest/inngest/blob/main/LICENSE.md
3. **Duplicate execution is the main bug class everywhere, and a time-based lease alone never prevents it.** Evidence: Jepsen on Orkes Conductor (2026-10-20), River #1599, Oban #1519, Sidekiq #6379, Celery/kombu #337, Procrastinate #1633, asynq #1210, Faktory #447. The documented fix is the same each time: a fencing token or attempt counter checked at the write. [read-source] https://jepsen.io/analyses/orkes-conductor-5.3.2 ; sections 3 and 6 below.
4. **Pure "Postgres is the queue" has a known MVCC cost that `SKIP LOCKED` does not remove.** PlanetScale re-tested Brandur's 2015 case on Postgres 18 (2026-04-10): no death spiral in 15 minutes, but dead tuples still grow, and `SKIP LOCKED` plus batching gave almost the same curve. [blog] https://planetscale.com/blog/keeping-a-postgres-queue-healthy
5. **Durable execution now has first-party cloud products from the three big clouds and Vercel.** AWS Lambda durable functions (launched 2025-12-02, SDKs for 7 languages including Rust and Go), Azure Durable Task Scheduler (Consumption GA 2026-03-31 [unverified]), Cloudflare Workflows, Vercel Workflow (GA 2026-04-16). All use replay or checkpoint-and-re-run. [read-docs] https://docs.aws.amazon.com/lambda/latest/dg/durable-functions.html
6. **"Durable execution in Rust or Go with no VM" is no longer rare.** Temporal Go/Rust SDKs, Restate Rust/Go SDKs, DBOS Go/Rust, AWS durable SDK Go/Rust (Apache-2.0, v1.2.0, 2026-12-17), Duroxide (Rust, MIT), Resonate (Rust server), Cadence (Go). Details in section 5.4.
7. **There is almost no independent correctness evidence for workflow engines.** The only Jepsen report on a workflow engine is Orkes Conductor, and Orkes paid for it. No Jepsen report exists for Temporal, Restate, DBOS, Inngest, Hatchet or Absurd. The only cross-engine benchmark is by Restate (VENDOR). [read-source] https://jepsen.io/analyses ; https://restate.dev/blog/durable-execution-benchmark
8. **OTP is still the supervision reference, and the typed ports lose parts of it.** Gleam's typed supervisor wraps Erlang's and says some OTP features "are not possible to represent in a type safe way". Rust actor crates make supervision a library feature that `panic = "abort"` disables. [read-docs] https://raw.githubusercontent.com/gleam-lang/otp/main/README.md
9. **Deterministic simulation testing (DST) is real and funded, but it has stated limits.** Antithesis raised a $105M Series A (2025-12-03, Jane Street). TigerBeetle runs VOPR and still got 7 crashes and 2 safety bugs from a Jepsen review. Dropbox and Turso both document bugs their simulators missed. [read-source] https://jepsen.io/analyses/tigerbeetle-0.16.11

## 2. Comparison table: queues and job systems not in report 04

Legend: "claim" = the project's own wording. "Dup risk" = documented path to run a job twice. All benchmark numbers are VENDOR unless marked.

| System | State store | Claim an at-least-once job via | Lease and heartbeat | Documented delivery wording | License and price | Maturity (2026-12-28) | Top sharp edge |
|---|---|---|---|---|---|---|---|
| Faktory 1.10 | Redis child process, one server per Redis, no HA | `FETCH` with `reserve_for` (1800 s default) | no per-job lease; timer only | docs never say "at least once"; behaviour is requeue on timeout | AGPL server; Enterprise priced by connections (100 base) | 6,156 stars; v1.10.0 2026-08-10; 1 maintainer | #537: `docker kill` loses every PUSH since last RDB save (open) |
| Sidekiq 8.1 | Redis 7.2+ (changelog) | OSS: `BRPOP` (crash loses job). Pro: `super_fetch` (`LMOVE`) | process heartbeat 60 s; orphan rescue "5 minutes or 3 hours" | "at least once, not exactly once" | OSS LGPL-3; Pro $99/mo; Enterprise from $269/mo per 100 threads | 13,575 stars; v8.1.8; 1 main maintainer | #7129: job lost at hard shutdown with `-t 1`; fixed by refusing small values |
| Oban 2.24 (+ Pro 1.8) | Postgres 14+, MySQL 8.4+, SQLite | `FOR UPDATE SKIP LOCKED` | OSS none; Lifeline is time-based (1 h) and "may cause duplicate execution" | no formal term | Apache-2.0; Web and Met now free; Pro $150/mo per app | 4,008 stars; v2.24.3; 1 main maintainer | #1519: concurrent staging moved an executing job back to available |
| River 0.51 | Postgres, SQLite (experimental) | `FOR UPDATE SKIP LOCKED` | rescuer is age-based (1 h); Pro faster | docs never say "at-least-once" | MPL-2.0; Pro $125/mo | 6,055 stars; still 0.x; 2 main maintainers | #1599: late result of attempt 1 can overwrite attempt 2 (open) |
| asynq 0.26 | Redis Lua | Lua move to active | lease plus heartbeat; recoverer | "at least one execution" | MIT, free | 13,911 stars; v0.26.0 2026-02-03; thin maintenance | #1210: `Enqueue` returns a duplicate error for a task that was enqueued (open) |
| Graphile Worker 0.18 | Postgres | locks `locked_at`/`locked_by` | none in OSS; jobs stay locked at least 4 h after SIGKILL | not stated | MIT; Worker Pro $100/mo adds heartbeat recovery | 2,472 stars; 0.x | #636: batched complete/fail never retries (open) |
| pg-boss 12.43 | Postgres 13+ | `SKIP LOCKED` | expiry 15 min default; heartbeat off by default, added 12.12.0 (2026-02-17) | "delivered at least once" | MIT; Pro $1,000/yr | 4,247 stars; 1 main maintainer | #1060: heartbeat `touch()` deadlocks batch settle |
| Procrastinate 3.12 | Postgres | `FOR UPDATE` + LISTEN/NOTIFY | heartbeat 10 s; stalled jobs NOT retried unless you add a periodic task | no guarantee named | MIT | 1,494 stars | #1633: zombie worker finishes a job another worker owns (open) |
| Celery 5.7 | broker: Redis, RabbitMQ, SQS | early ack by default | Redis visibility timeout 1 h | none; redelivery loop documented | BSD-style; free | 29,452 stars; 822 open issues | long ETA/retry tasks "executed again, and again in a loop" |
| Dramatiq 2.2 | Redis, RabbitMQ | always ack late | broker-specific | "only acked when done" | LGPL-3 | 5,348 stars | #925: messages lost after Redis restart (5 of 71 runs) |
| RQ 3.1 | Redis | list pop | worker heartbeat | not stated | BSD | 10,718 stars; v3.0 2026-10-28 | #2619: job lost if worker killed before start (open) |
| Hatchet 0.123 | Postgres (+ optional RabbitMQ) | `SKIP LOCKED` | engine-managed | none found | MIT; Cloud 1M runs free then $30 per M | 8,522 stars | #5527: messages read by a crashed engine stay ASSIGNED (open) |
| Trigger.dev 4.9 | Postgres + Redis run engine | run engine | heartbeats detect stalled runs | not stated | Apache-2.0; Hobby $10, Pro $50 | 17,029 stars | #5106: dead-lettered queue message leaves run QUEUED (open) |
| Cloudflare Queues | managed | pull or push | visibility timeout up to 12 h (pull) | "at-least-once ... rarely more than once" | $0.40 per M ops (about 3 per message) | GA; Free plan since 2026-02-04 | 128 KB message limit; 5,000 msg/s per queue |
| Vercel Queues (beta) | managed | push or poll | visibility timeout 60 s default, 60 min max | at-least-once | about $0.60 to $0.96 per M ops; idempotency key bills 2x | Beta | beta status |
| Kafka 4.2+ share groups | replicated log | per-record ack (ACCEPT/RELEASE/REJECT/RENEW) | record lock 30 s default | delivery count limit 5 default | Apache-2.0 | production-ready in 4.2; DLQ in 4.4 | 4.2.1 fixed a "critical deadlock in the share path" (KAFKA-20505) |
| NATS JetStream 2.15 | file store + Raft | WorkQueue retention | AckWait 30 s; MaxDeliver unlimited | at-least-once; "Linearizable" claim disputed | Apache-2.0 | 21,457 stars | Jepsen: 4 open findings, lost acked writes; #9117 open |
| Pulsar 5.0 | BookKeeper | Shared subscription | ackTimeout off by default | "effectively-once" is persistence only | Apache-2.0 | v5.0.2 | redelivery counter in memory only |
| RabbitMQ 4.4 | Raft (quorum queues), Khepri | quorum queue | consumer timeout 30 min; delivery limit 20 | confirmed msg safe while majority alive | MPL-2.0 | 14K stars | no Jepsen on 4.x; last is 2014 |
| SQS | managed | receive | visibility 30 s default, 12 h max | standard at-least-once; FIFO 5-min dedup | per request | mature | duplicates after visibility expiry |

Sources for the table: sections 3.1 to 3.6.

## 3. A. Queues and job systems

### 3.1 Redis-backed servers: Faktory, Sidekiq, asynq

**Faktory** (https://github.com/contribsys/faktory). A standalone server that starts Redis as a child process. Workers use a line protocol on port 7419. `FETCH` reserves a job for 1800 s (minimum 60 s). The worker must `ACK` or `FAIL`, or the job runs again. There is no per-job lease. [read-docs] https://github.com/contribsys/faktory/wiki/Worker-Lifecycle
- Scale limit: one Faktory per Redis. No Redis Cluster. No HA mode. OSS allows 2000 connections. [read-docs] https://github.com/contribsys/faktory/wiki/Deployment
- Failure modes: #537 (opened 2026-12-25, open): a `docker kill` loses every acknowledged push since the last RDB save. Faktory is PID 1, so Redis gets SIGKILL and never saves. #447: two servers behind a load balancer both fire cron and re-enqueue a job acked on the other server after 30 minutes. [issue] https://github.com/contribsys/faktory/issues/537 , /447
- License: AGPL for the server only. Enterprise is priced by concurrent connections, phones home daily. [read-docs] https://github.com/contribsys/faktory/wiki/Licensing
- Benchmarks: none found.
- Verdict: a polyglot job server for Sidekiq-style work. It does not beat BullMQ on anything with independent evidence.

**Sidekiq 8** (https://github.com/sidekiq/sidekiq). OSS fetch uses `BRPOP`, which removes the job from Redis. A process crash loses the job. Reliability (`super_fetch`) is Pro. Orphan recovery is not prompt: "super_fetch might recover jobs in 5 minutes or 3 hours, there's no guarantee". A job recovered 3 times in 72 h goes to the Dead set. [read-docs] https://github.com/sidekiq/sidekiq/wiki/Pro-Reliability-Server
- Guarantee: "at least once, not exactly once. Even a job which has completed can be re-run." [read-docs] https://github.com/sidekiq/sidekiq/wiki/Best-Practices
- Redis rules: `noeviction`, persistent store, Redis Cluster "NOT appropriate". Sidekiq 8 needs Redis or Valkey 7.2+, Dragonfly 1.27+ (changelog). The launch post says Redis 7.0; the changelog is newer. [read-source] https://github.com/sidekiq/sidekiq/blob/main/Changes.md ; [blog] https://mikeperham.com/2025/03/05/introducing-sidekiq-8.0
- Scale: largest customer 250,000 jobs/s across about 100 Redis shards (VENDOR). [read-docs] https://github.com/sidekiq/sidekiq/wiki/Commercial-FAQ
- Price: Pro $99/mo or $995/yr. Enterprise from $269/mo per 100 threads; unlimited $79,500/yr. [read-docs] https://sidekiq.org/ , the FAQ above.
- 2026 sharp edges: #6379 same job ID run in several processes (7.3.0, maintainer "No clue"); fixed in 8.1.3 for two capsules sharing a queue at shutdown. #7129: 8 of 10 runs lost a job at `-t 1`; 8.1.8 now refuses small `-t`. [issue] https://github.com/sidekiq/sidekiq/issues/6379 , /7129
- Benchmarks: `bin/sidekiqload` exists but prints no published number. The "20x faster" site claim has no method. [read-docs]
- Verdict: BullMQ's closest peer and the model for a paid-tier reliability split. OSS Sidekiq loses jobs on a crash; BullMQ OSS does not.

**asynq** (https://github.com/hibiken/asynq). Redis Lua scripts. Lease plus heartbeat, and a recoverer that requeues tasks whose lease expired. README: "Guaranteed at least one execution of a task". Some Lua may not work on Redis Cluster. [read-source] https://github.com/hibiken/asynq/blob/master/heartbeat.go , recoverer.go ; [read-docs] README.
- Maturity: 13,911 stars, v0.26.0 (2026-02-03), still 0.x, 312 open issues. The original author's last commit is 2023-07-08. It is thinly maintained, not abandoned. [issue] https://github.com/hibiken/asynq/issues/836
- Sharp edges (open): #1201 grouped tasks stuck after the server dies while aggregating; #1210 `Enqueue` returns `ErrTaskIDConflict` for a task it did enqueue because the Redis client retry reruns the Lua script; #420 task stuck active forever. [issue]
- Verdict: the Go incumbent for Redis queues. It shares BullMQ's Redis ceiling and has weaker maintenance.

### 3.2 Postgres-backed queues: Oban, River, pg-boss, Graphile Worker, Procrastinate

Common design: a jobs table, `SELECT ... FOR UPDATE SKIP LOCKED`, `LISTEN/NOTIFY` wake-ups. [read-source] https://github.com/oban-bg/oban/blob/main/lib/oban/engines/basic.ex , https://github.com/riverqueue/river/blob/master/riverdriver/riverpgxv5/internal/dbsqlc/river_job.sql
Postgres's own docs say `SKIP LOCKED` "provides an inconsistent view of the data, so this is not suitable for general purpose work". [read-docs] https://www.postgresql.org/docs/current/sql-select.html

**Oban** (Elixir). Apache-2.0. Postgres 14+, MySQL 8.4+, SQLite 3.37+. A leader node runs stager, cron, pruner and Lifeline. OSS Lifeline moves jobs stuck in `executing` back to `available` after 1 hour by default, and its own doc says it "may transition jobs that are genuinely executing and cause duplicate execution". [read-source] https://github.com/oban-bg/oban/blob/main/lib/oban/lifeline.ex
- Oban Pro 1.7 (2026-04-30): `oban_workflows` table, `await_signal`, rate-limit algorithms. Pro 1.8 (2026-09-17): saga-style compensations, cursor backfills. Latest v1.8.8 (2026-12-21). "2-10x faster staging" is VENDOR. Pro $150/mo per application. [read-docs] https://oban.pro/releases/pro/v1.7 , /v1.8 , https://oban.pro/pricing
- Oban Web and Met are now free (Apache-2.0). Some comparisons still say they are Pro. [blog] https://getoban.pro/articles/oss-web-and-new-oban
- 2026 issues, all closed: #1519 concurrent staging can start a second execution; #1488 stale leadership for 19 days inserted every cron job twice behind a pooler; #1544 `available` jobs at `attempt >= max_attempts` blocked a queue for 18 days; #956 `oban_notify` trigger makes `pg_notify` O(N^2) at thousands of jobs/s. [issue] https://github.com/oban-bg/oban/issues/1519 , /1488 , /1544 , /956
- oban-py 0.8.1 (2026-12-12), Postgres only, asyncio. [read-source]
- VENDOR benchmark (BullMQ-authored, 2026-02-06, M2 Pro laptop): Oban wins bulk insert (89.6K vs 63.4K jobs/s); BullMQ Elixir wins processing overhead. [blog] https://bullmq.io/articles/benchmarks/bullmq-elixir-vs-oban/

**River** (Go). MPL-2.0. v0.51.3 (2026-12-18), still 0.x. River is no longer Go-only: docs cover Go, Java, Ruby, Rust and TypeScript, with Python insert-only. SQLite driver arrived in v0.40.0 and is "experimental". Resumable steps shipped in v0.37.0 (2026-05-11). [read-source] https://github.com/riverqueue/river/blob/master/CHANGELOG.md ; [read-docs] https://riverqueue.com/docs
- Rescuer is age-based (1 h) and can reschedule a job "potentially alongside an existing execution attempt". [read-docs] https://riverqueue.com/docs/maintenance-services
- Docs say a transaction "is not a full idempotency guarantee" and the default job timeout is 1 minute. [read-docs] https://riverqueue.com/docs/reliable-workers
- Sharp edges: #1599 (open) late result from attempt 1 can overwrite attempt 2 and start a third. #1602 (closed) `river_leader` is UNLOGGED, so after a Postgres crash two leaders each insert periodic jobs; maintainers say periodic jobs "are prone to being duplicated", use unique jobs or Pro. #1579 lost pause and cancel messages on notifier reconnect, fixed in v0.51.1 by once-a-minute polling. #1258 about 5,000 jobs stuck at running because jobs ignored `ctx.Done()`. [issue] https://github.com/riverqueue/river/issues/1599 , /1602 , /1579 , /1258
- Price: River Pro $125/mo (workflows, sequences, global concurrency, DLQ, encrypted jobs). [read-docs] https://riverqueue.com/pro
- Benchmark: author figure "about 10k trivial jobs a second" (2023, laptop). [unverified: snippet]

**pg-boss 12** (Node). MIT, 12.43.0 (2026-12-17). "Jobs are delivered at least once." Default expiry 15 min. Heartbeat is off by default, 10 s minimum, added in 12.12.0 (2026-02-17). Official dashboard and proxy packages exist. Pro $1,000/yr. [read-docs] https://github.com/timgit/pg-boss/blob/master/docs/introduction.md , https://pgboss.io/pro ; [read-source] https://github.com/timgit/pg-boss/releases
- INDEPENDENT blog (2026-10-28, 8 vCPU, Postgres 18.6, pg-boss 12.38.0): defaults drain 5 jobs/s; `batchSize: 50` drains 29,323 jobs/s; idle pickup p50 9,665 ms by default; hand-written `SKIP LOCKED` drains 148,341 jobs/s at 50 per fetch. [blog] https://fabwaseem.com/blog/postgres-job-queue-pg-boss-vs-bullmq

**Graphile Worker 0.18** (Node). MIT. After SIGKILL or power loss, jobs stay locked at least 4 hours; each worker sweeps every 8 to 10 minutes. Paid Worker Pro adds heartbeat recovery and says "we cannot know it's definitely safe to release jobs". [read-docs] https://github.com/graphile/worker/blob/main/website/docs/error-handling.md , /pro/recovery.md
- VENDOR benchmark: about 183,000 jobs/s executed with `localQueue` batching. No independent figure. [read-docs] /performance.md
- WDK's Postgres world uses graphile-worker 0.16.6. [read-source] https://raw.githubusercontent.com/vercel/workflow/main/packages/world-postgres/package.json

**Procrastinate 3.12** (Python). MIT. Heartbeat every 10 s, but stalled `doing` jobs "will remain in the queue forever" unless you add a periodic `retry_stalled_jobs` task. Docs name no delivery guarantee. [read-docs] https://github.com/procrastinate-org/procrastinate/blob/main/docs/howto/production/retry_stalled_jobs.md

**Postgres-as-queue, independent evidence.**
- Brandur 2015: one long transaction raised lock time about 15x and queued 60k jobs in an hour. [blog] https://brandur.org/postgres-queues
- PlanetScale 2026-04-10 (Postgres 18): no death spiral in 15 minutes; dead tuples still grow; at 800 jobs/s with overlapping analytics the backlog reached 155,000. [blog] https://planetscale.com/blog/keeping-a-postgres-queue-healthy
- Microsoft (2026-04-23): dead tuples, index bloat, WAL load. [blog] https://techcommunity.microsoft.com/blog/adforpostgresql/potential-consequences-of-using-postgres-as-a-job-queue/4514332
- Composio (production): a home-made timer table at 45M polls/day reached 872M dead tuples over 99,000 live rows; they moved to Temporal. [blog] https://composio.dev/blog/replacing-our-postgres-queue-at-45-million-polls-a-day
- Recall.ai: `NOTIFY` takes a database-wide lock at commit; three outages in March 2025; a Postgres core change later removed the bottleneck (release not named). [blog] https://recall.ai/blog/postgres-listen-notify-does-not-scale
- INDEPENDENT, author-biased (hardbyte, owner of competitor `awa`): 8 queues, Postgres 18.6, 4 CPUs, Nov 2026. Best tuned jobs/s: River 10,905; Oban 5,673; pg-boss 3,495; Procrastinate 1,472. Peak dead tuples: River 1.51M, Oban 1.05M, pg-boss 639K, Procrastinate 172K. [read-source] https://github.com/hardbyte/postgresql-job-queue-benchmarking
- No independent 1M jobs/s single-node Postgres queue exists. The only 1M claim is DBOS on 50 sharded servers (VENDOR). [unverified: snippet] https://www.dbos.dev/blog/one-million-workflows

### 3.3 Python queues

- **Celery 5.7** (2026-11-05). Early ack by default. Even with `task_acks_late`, a worker that exits abruptly acks unless `task_reject_on_worker_lost` is on. Redis visibility timeout is 1 hour: a task longer than that "will be executed again, and again in a loop". Issues: celery #5935 (open, 40 comments), #3430 (open since 2016), kombu #337 (open since 2014: unacked score uses enqueue time, not ETA). [read-docs] https://docs.celeryq.dev/en/main/getting-started/backends-and-brokers/redis.html ; [issue] https://github.com/celery/kombu/issues/337
- **Dramatiq 2.2.1**: always acks late. 2.0.0 (2025-11-18) needs a staged Redis migration. #925 (open): messages fetched just before a Redis restart stay in a live worker's ack set and are never redelivered. [issue] https://github.com/Bogdanp/dramatiq/issues/925
- **RQ 3.1** (2026-12-10): concurrency rate limits, Redis Cluster via `RQ_KEY_PREFIX`. #2619 (open): job lost if the worker is killed before it starts. [read-source] https://raw.githubusercontent.com/rq/rq/master/CHANGES.md ; [issue] https://github.com/rq/rq/issues/2619
- arq is maintenance-only (#510, 2025-10-18). taskiq 0.13.0 is pre-1.0. huey 3.5.6. [issue] https://github.com/python-arq/arq/issues/510

### 3.4 Hatchet and Trigger.dev as queues

- **Hatchet** (MIT, v0.123.4). Postgres-first task queue with concurrency, rate limits, priority, fairness. Cloud: 1M runs free, then $30 per M runs and $5 per M events. VENDOR: 10K tasks/s on one instance; 170M tasks/day on cloud. A competitor measured 823 submits/s at 2 CPU [unverified]. Issues: #5527 (open) Postgres MQ messages read by a crashed engine stay ASSIGNED; #5895 RabbitMQ path can answer a webhook 200 and lose the event. [read-docs] https://hatchet.run/pricing ; [issue] https://github.com/hatchet-dev/hatchet/issues/5527 , /5895
- **Trigger.dev v4** (Apache-2.0, 4.9.10). Free $0 (20 concurrent runs), Hobby $10, Pro $50; $0.000025 per run plus per-second compute. Waits over 5 s are not billed. Queue size limit 10K (Free) to 1M (Pro). Warm starts, auto-scaling and checkpoints are Cloud-only; self-hosters do not get them. [read-docs] https://trigger.dev/pricing , https://trigger.dev/docs/self-hosting/overview

### 3.5 Streaming systems used as queues

- **Kafka share groups (KIP-932).** Production-ready in 4.2; early access 4.0, preview 4.1. Per-record ack with delivery counts. Defaults: delivery count limit 5, record lock 30 s, 2000 record locks per partition. 4.4 added a share-group DLQ (KIP-1191), metadata-only by default and best-effort. 4.2.1 fixed a critical deadlock. [read-docs] https://kafka.apache.org/42/getting-started/upgrade/ , https://kafka.apache.org/44/configuration/group-configs/ ; [blog] https://thedataguygeorge.substack.com/p/kafka-44-ships-a-dead-letter-queue
- **Redpanda.** Latest release v26.2.2 (2026-08-22); docs show 26.3 in Nov 2026. License: Community Edition License (dated 2026-11-05), free up to 50 cores in aggregate across all clusters of the legal entity; over the cap, upgrades are refused. The GitHub repo is archived and read-only. [read-source] https://github.com/redpanda-data/redpanda ; [read-docs] https://www.redpanda.com/legal/redpanda-community-edition-license , https://docs.redpanda.com/streaming/current/get-started/licensing/core-limit/
- **NATS JetStream 2.15.4.** WorkQueue retention removes a message on first ack. AckWait 30 s, MaxDeliver default unlimited, no DLQ (advisory only). Jepsen NATS 2.12.1 (2025-12-08, Kyle Kingsbury) found: #7549 bit flips in `.blk` files lost 679,153 of 1,367,069 acknowledged writes; #7556 snapshot corruption deletes a stream; #7564 default fsync every 2 minutes with immediate ack lost 131,418 of 930,005 messages in a power-loss test; #7567 one OS crash plus pauses gave persistent split-brain. All four are still open on 2026-12-28. New: #9117 (open, 2026-12-27) unacked messages deleted from an R3 WorkQueue stream after a rolling restart on 2.15.4 (6 of 26 runs lost 36 to 183 messages). [read-source] https://jepsen.io/analyses/nats-2.12.1 ; [issue] https://github.com/nats-io/nats-server/issues/9117
- **Pulsar 5.0** (LTS, 2026-10-05). Shared subscription: no ordering, `ackTimeout` off by default, nack redelivery counter in memory only. Two open data-loss issues filed 2026-12-27 (#29695, #29691). [read-docs] https://pulsar.apache.org/docs/5.0.x/concepts-messaging/ ; [issue] https://github.com/apache/pulsar/issues/29695
- **RabbitMQ 4.4.2.** Khepri is the only metadata store since 4.3. Quorum queues: delivery limit 20, consumer timeout 30 min. The only Jepsen analysis on RabbitMQ is from 2014 (about 35% of acknowledged writes lost under partitions). [read-docs] https://www.rabbitmq.com/blog/2026/04/23/rabbitmq-4.3-release ; [read-source] https://aphyr.com/posts/315-jepsen-rabbitmq

### 3.6 Managed queues

- **Amazon SQS.** Standard: at-least-once. FIFO: 5-minute deduplication interval. Visibility timeout 30 s default, 12 h maximum from first receive. 1 MiB message. FIFO high throughput up to 70,000 TPS in three regions. [read-docs] https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/FIFO-queues-exactly-once-processing.html , /quotas-messages.html
- **Cloudflare Queues.** At-least-once. 128 KB message, 100 retries, batch 100, 5,000 msg/s per queue, 25 GB backlog, retention up to 14 days. $0.40 per M operations. [read-docs] https://developers.cloudflare.com/queues/platform/limits/ , /pricing/
- **Vercel Queues** (beta, docs updated 2026-11-27). At-least-once, topics with consumer groups, push or poll, visibility timeout 60 s default (60 min max), retention 24 h default (7 d max). Idempotency-key sends and push with max concurrency bill at 2x. Vercel Workflow runs on Queues. [read-docs] https://vercel.com/docs/queues , https://vercel.com/docs/queues/pricing
- **Google Cloud Tasks**: at least once, 500 tasks/s per queue. **Pub/Sub** exactly-once: pull only, regional only. **Azure Service Bus**: peek-lock default 1 min (max 5), duplicate detection window default 10 min. [read-docs] https://docs.cloud.google.com/tasks/docs/quotas , https://docs.cloud.google.com/pubsub/docs/exactly-once-delivery , https://learn.microsoft.com/en-us/azure/service-bus-messaging/message-transfers-locks-settlement

### 3.7 BullMQ in 2026 and its Redis-compatible backends

- v6.0.0 shipped 2026-07-30: pluggable `IQueueBackend`, Redis and PostgreSQL. Breaking: legacy repeatable jobs removed (use Job Schedulers); the old `debounce` option and `debounced` event removed (deduplication debounce mode remains); `paused` removed from `JobType` and `getJobCounts()` (jobs in a paused queue count as waiting); ioredis is now an optional peer dependency; `Worker#resume()` is async. [read-source] https://github.com/taskforcesh/bullmq/releases/tag/v6.0.0
- About 75 releases from 6.0.0 to 6.9.3 (2026-12-26). v6.4.0 (2026-10-21) added "reliable realtime messaging" (Relay). Cooperative job cancellation shipped earlier, in 5.64.0 (2025-11-20), not in v6. Rust client (2026-07-12), .NET client (2026-08-05), SOC 2 Type II (2026-01-29). [read-source] https://github.com/taskforcesh/bullmq/releases/tag/v5.64.0 , /v6.4.0 ; [blog] https://bullmq.io/news/
- PG backend, VENDOR (2026-09-27, single machine): PG about 1.9K vs Redis 4.7K jobs/s at concurrency 1; PG peaks about 9.4K at concurrency 16; Redis about 23K at concurrency 50. That is about 2.5x slower at low concurrency, wider than the "1.5-2x" in report 04. [blog] https://bullmq.io/news/260927/bullmq-v6-postgresql/
- Pricing: Taskforce.sh dashboard Starter $19.95/mo, Growing $49.95, Enterprise $99.95 (official). The BullMQ Pro license price is not on official pages. [read-docs] https://taskforce.sh/pricing
- New open issues: #5399 `Queue.close()` and `Worker.close()` never resolve when Redis stops answering but the socket stays open; #5309 node-redis adapter `addBulk` fails with NOSCRIPT after a restart. [issue] https://github.com/taskforcesh/bullmq/issues/5399 , /5309
- **Dragonfly as backend.** BullMQ uses undeclared keys in Lua. Dragonfly docs: use `--cluster_mode=emulated --lock_on_hashtags`, else `--default_lua_flags=allow-undeclared-keys`, which "will slow things down considerably". Dragonfly 2.1 (2026-11-04) moved from BSL to the Dragonfly Source-Available License: 100 vCPU production cap in aggregate, and "Usage Monitoring Tools". [read-docs] https://www.dragonflydb.io/docs/integrations/bullmq ; [read-source] https://raw.githubusercontent.com/dragonflydb/dragonfly/main/LICENSE.md
- Dragonfly benchmark (VENDOR, 2023): 7,697 add-jobs/s baseline, 253,075 after tuning (the "30x" is against its own baseline); Redis 7.2 single node 76,773. [blog] https://www.dragonflydb.io/blog/running-bullmq-with-dragonfly-part-2-optimization
- INDEPENDENT but not BullMQ: taskora (a Lua-script library) measured Dragonfly about 1,229 single enqueue ops/s against about 5,300 on Redis 7 and Valkey 8. [unverified: snippet] https://kravetsone.github.io/taskora/operations/performance
- **Valkey 9.2.2** (BSD-3, 2026-12-09). BullMQ team benchmark (VENDOR, March 2026): Valkey 8.1 best; 9.0 about 11% lower; Lua runs on the main thread, so io-threads gave no gain. [blog] https://bullmq.io/articles/benchmarks/valkey-performance-across-versions/
- **Redis 8** license is a choice of RSALv2, SSPLv1 or AGPLv3; Redis 7.2 and earlier are BSD-3. [read-source] https://github.com/redis/redis/blob/unstable/LICENSE.txt

## 4. B. Durable workflow engines (2026 additions)

### 4.1 Vercel Workflow (WDK)

- GA 2026-04-16. Beta began October 2025. SDK 5 is GA (the blog dates conflict: "November 2026" and December). Python SDK still beta. Repo Apache-2.0, `workflow@5.13.2` (2026-12-21). [blog] https://vercel.com/blog/a-new-programming-model-for-durable-execution
- Price: $0.02 per 1K events, $0.50 per GB written, $0.50 per GB-month retained. Hobby includes 50,000 events and 1 GB. A first-try step records 3 events. Retention is billed for the full period when the run ends, with no refund. Functions and Queues bill separately. [read-docs] https://vercel.com/docs/workflows/pricing
- Limits: 25,000 events per run on Node.js; no limit on QuickJS with snapshots (`workflow` 5.2.3+). Slower replay past 2,000 events. 200 event creations per second per run. Payload 50 MB. 2 GB per run. Max replay duration 240 s. Rate limits per minute: Hobby 50,000, Pro 500,000, Enterprise 2,500,000. [read-docs] same page
- Worlds: Local, Vercel, Postgres, community (MongoDB, Redis, Turso, Cloudflare). The Postgres world uses Graphile Worker, redelivers after 300 s without lock renewal, needs a long-running server, and does not run on Vercel. [read-docs] https://workflow-sdk.dev/docs/deploying/world/postgres-world
- Issues: #3081 crash between `step_created` row and event wedged a run (closed 2026-07); #679 `sleep()` not durable across worker crashes in the Postgres world (closed); #3138 boot recovery for multi-instance self-host (open). [issue] https://github.com/vercel/workflow/issues/3081

### 4.2 AWS Lambda durable functions and Step Functions

- Lambda durable functions: regular Lambda with checkpoint and replay; waits suspend with no compute charge; max 1 year. SDKs: JavaScript, TypeScript, Python, Java, Go, Rust, C#. Rust and Go SDKs are Apache-2.0, v1.2.0 on 2026-12-17. [read-docs] https://docs.aws.amazon.com/lambda/latest/dg/durable-functions.html ; [read-source] `gh api` aws/aws-durable-execution-sdk-rust
- Limits now: 30,000 durable operations per execution (cannot be increased) [read-source, verified]; 1 MB per operation payload; 100 MB cumulative data; 5,000,000 running executions per Region. Old limits were 3,000 operations and 256 KB. [read-docs] https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html ; [blog] https://dev.classmethod.jp/articles/aws-lambda-durable-functions-limit-increase/
- Price (US East): $8.00 per M operations, $0.25 per GB written, $0.15 per GB-month retained, plus normal Lambda request and duration charges including replay invocations. [read-docs] https://aws.amazon.com/lambda/pricing/
- Sharp edges: renaming steps breaks in-flight runs. Async durable runs are not auto-retried by Lambda; use a DLQ. [read-docs] https://docs.aws.amazon.com/lambda/latest/dg/durable-best-practices.html
- Step Functions Standard: $0.000025 per transition, 25,000 history events (hard), 256 KiB payload, 1 year. Express: $1.00 per M requests plus duration, 5 minutes. [read-docs] https://aws.amazon.com/step-functions/pricing/ , https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html

### 4.3 Azure Durable Functions, Durable Task Scheduler, Dapr Workflow

- Azure: replay model; orchestrators must be deterministic; the framework detects some violations (`NonDeterministicOrchestrationException`) and says detection is incomplete. No patch API; use side-by-side deploys or versioned task hubs. Backends: Durable Task Scheduler (recommended), Azure Storage, MSSQL, Netherite. Netherite support ends 2028-03-31. In-process model support ended 2026-11-10. [read-docs] https://learn.microsoft.com/en-us/azure/durable-task/common/durable-task-code-constraints , /durable-task-storage-providers
- DTS limits: Dedicated 2,000 actions/s and 50 GB per capacity unit; Consumption 500 actions/s. The official Azure price page showed placeholders; a rival vendor says about $500 per CU-month (third-party). [read-docs] https://learn.microsoft.com/en-us/azure/durable-task/scheduler/durable-task-scheduler-billing ; [blog] https://www.diagrid.io/blog/durable-execution-pricing-models-2026
- Papers: "Durable Functions: Semantics for Stateful Serverless" (OOPSLA 2021) proves record-replay equivalent to a fault-free model; Netherite (VLDB 2022) claims large throughput gains over the old engine (Microsoft-authored). [paper] https://www.microsoft.com/en-us/research/publication/durable-functions-semantics-for-stateful-serverless/ , https://arxiv.org/abs/2103.00033
- Dapr Workflow (Dapr 1.19.3, Apache-2.0, 26,278 stars): engine runs in the sidecar on the actor runtime using `durabletask-go`; one workflow actor per instance; timers are actor reminders; any actor-capable state store. Dispatch body default 4 MiB; the workflow stalls if history plus events exceed 95% of it. "Not well suited to latency-sensitive workloads." Dapr 1.19 claims up to 40% more throughput (VENDOR). [read-docs] https://docs.dapr.io/developing-applications/building-blocks/workflow/workflow-architecture/ ; [issue] https://github.com/dapr/dapr/issues/7751

### 4.4 Temporal 2026

- Replay 2026 (2026-05-06): Serverless Workers (Lambda first), Standalone Activities, Workflow Streams (preview), External Payload Storage (preview), Worker Versioning GA, Task Queue Priority and Fairness GA, Nexus GA for Python and preview for TypeScript and .NET, multi-region replication GA, Rust SDK Public Preview. [blog] https://temporal.io/blog/replay-2026-product-announcements
- Price: actions $50 per M for the first 5M, falling to $25 per M, then contact sales. Active storage $0.042 per GB-hour. Business plan $500/month or 10% of usage. Actions during replay are not billed. Nexus: one Action to start or cancel an operation; downstream work bills as normal Actions. [read-docs] https://temporal.io/pricing , https://docs.temporal.io/cloud/nexus/pricing
- Cost surprises: modeled third-party estimates say retries, heartbeats and polling drive action counts and active storage can dominate a long-wait bill (79% in one model). [blog, modeled] https://dev.to/_d9e0e8cf1d78750485f339/temporal-cloud-vs-self-hosted-temporal-on-eks-the-69-million-action-break-even-and-the-59-gb-36g4
- Incident 2026-06-03 to 06-16: Cloud workflows and activities stuck after a History pagination bug skipped tasks. [blog, mirror of status page] https://outagedeck.com/incidents/temporal-some-customers-may-be-experiencing-stuck-workflows-or-activities-2026-06-03
- Rust SDK: `temporalio/sdk-rust` v1.4.0 (2026-12-07), MIT. The version is 1.x but the README puts Workflow APIs under an `experimental` feature, "may change or be removed". Workflows are native async Rust replayed in-process; no `tokio::select!` or `tokio::spawn`, use SDK wrappers. [read-source] https://github.com/temporalio/sdk-rust/blob/master/crates/sdk/README.md

### 4.5 Others

- **Inngest** v1.60.0. License is SSPL v1 plus an "Apache 2.0 Future License": each version becomes Apache-2.0 on the third anniversary. GitHub shows NOASSERTION only because the file is custom. Self-host defaults to single-node SQLite. Incident 2026-04-15: about 19 hours of scheduling delay after one customer's event spike hit one shared state-store shard. [read-source] https://github.com/inngest/inngest/blob/main/LICENSE.md ; [read-docs] https://www.inngest.com/docs/self-hosting ; [blog] https://www.inngest.com/blog/2026-04-17-incident-report-for-april-15-2026
- **Restate** v1.8.2. BSL 1.1, Change License Apache-2.0 after 4 years; grant forbids only a "Public Restate Platform Service". Cloud: Free 100k actions; paid from $75/mo. No embedded or Postgres-backed mode found. VENDOR benchmark (restate.dev): 10-step workflow peaks at 11,751 workflows/s on Restate vs 1,419 on DBOS (3 nodes) and 207 on Temporal (3 nodes); zone-loss recovery 13 s vs 97 s vs about 21 min. Reproducible repo exists. [read-source] https://github.com/restatedev/restate/blob/main/LICENSE ; [blog] https://restate.dev/blog/durable-execution-benchmark ; https://github.com/restatedev/durable-execution-benchmark
- **DBOS** Python 3.9.0 (2026-12-18). 3.0.0 (2026-09-16) split inputs and outputs into their own tables. Go v1.11.0 and a Rust port `dbos-transact-rust` v0.7.0 (MIT). Pro $99/mo (1M checkpoints, then $50 per M); Teams $499/mo. Duplicate-execution issues: #770, #812, #818, #913. [read-docs] https://www.dbos.dev/pricing ; [issue] https://github.com/dbos-inc/dbos-transact-py/issues/837
- **Cloudflare Workflows.** GA 2025-04-07 (not 2026). 2026: steps per instance 1,024 to 25,000 (Mar 3); concurrent instances 50,000 (Apr 15); saga rollback (Jun 5); per-step billing announced 2026-07-07, effective no earlier than 2026-08-10 (not confirmed started). $0.80 per 100K steps after 500K. [read-docs] https://developers.cloudflare.com/changelog/product/workflows/ , https://developers.cloudflare.com/workflows/reference/pricing/
- **Golem** v1.6.6 (2026-12-23). BSL 1.1 (Change License Apache-2.0 after 4 years). WASM VMs with an oplog; periodic snapshots can bound replay. SDKs for TypeScript, Rust, Scala, MoonBit, Go. #3773: an agent update can permanently trap long-lived agents (open). [read-source] https://github.com/golemcloud/golem/blob/main/LICENSE
- **Duroxide** (Microsoft, MIT, Rust): plain `async` Rust on Tokio, SQLite provider built in, `Provider` trait. README says Preview and v0.3.0; the GitHub release says v0.2.0. **pg_durable** is a Postgres extension (PostgreSQL License, v0.2.9, 2026-10-07) that hosts Duroxide in a background worker; workflows are SQL-shaped graphs; the README says it is not for arbitrary app logic. [read-source] https://github.com/microsoft/duroxide , https://github.com/microsoft/pg_durable
- **Orkes Conductor** (Conductor OSS, Java, Apache-2.0). Jepsen analysis 2026-10-20 (funded by Orkes): concurrent task execution in healthy clusters (about once per six hours at 1,100 workflows/s with a 1-minute lease); abandoned workflows after a crash between the Postgres write and the Redis enqueue (fixed in 5.5.0); a failed queue append deleted the Postgres record after clients saw it; a retry with two Postgres writes marked a workflow COMPLETED though no task ran (fixed in 5.5.6). 1,752 of 25,920 "failed" `startWorkflow` calls had succeeded. [read-source] https://jepsen.io/analyses/orkes-conductor-5.3.2
- **Hatchet** MIT. Cloud pay-as-you-go. See 3.4.

### 4.6 Pricing and licensing table (workflows)

Official = a vendor page I or an agent fetched. Third-party = not the vendor.

| Product | Unit and price | Source | Core license |
|---|---|---|---|
| Temporal Cloud | $50 to $25 per M actions; $0.042 per GB-h active | official | MIT |
| Restate Cloud | Free 100k actions; paid from $75/mo | official | BSL 1.1 to Apache-2.0 after 4 years |
| Inngest | Free 50k; Pro from $99 (1M executions, $50 per M extra) | official | SSPL + Apache-2.0 after 3 years |
| Trigger.dev | $0.000025 per run + compute; Hobby $10, Pro $50 | official | Apache-2.0 |
| DBOS | Pro $99 (1M checkpoints, $50 per M) | official | MIT |
| Cloudflare Workflows | $0.80 per 100K steps after 500K; $0.30 per M requests | official | closed service |
| Vercel Workflow | $0.02 per 1K events; $0.50 per GB written | official | Apache-2.0 SDK |
| Lambda durable | $8 per M operations; $0.25 per GB written | official | closed service, Apache-2.0 SDKs |
| Step Functions | $0.000025 per transition | official | closed |
| Azure DTS | about $500 per CU-month | third-party | closed; durabletask-go Apache-2.0 |
| Hatchet Cloud | 1M runs free; $30 per M runs | official | MIT |

### 4.7 Durable execution in Rust or Go with no VM: prior art

One line each: mechanism, license, status. [read-source] unless noted; from the workflow sub-agent.
- Temporal Go SDK: replay; MIT; mature. Temporal Rust SDK: replay via Core; MIT; v1.4.0; workflow APIs experimental.
- Cadence (Uber): Go server, replay; Apache-2.0; v1.4.6 (2026-12-18).
- Restate Rust SDK (MIT) and Go SDK (MIT): journal replay; server is BSL.
- DBOS Go (v1.11.0) and Rust (v0.7.0): Postgres step checkpoints; MIT.
- AWS durable SDKs Go and Rust: checkpoint replay on Lambda; Apache-2.0; v1.2.0.
- Duroxide (Rust, MIT, preview). pg_durable (Rust, in Postgres).
- Resonate: Rust server, durable promises; Apache-2.0; v0.9.8; Lean 4 spec (95 properties, 32 proved). [read-docs] https://docs.resonatehq.io/evaluate/how-resonate-is-tested
- Dapr `durabletask-go` (Apache-2.0) and Microsoft `durabletask-go`: replay via sidecar.
- Hatchet (Go server, MIT): DAG scheduling plus durable tasks.
- Sayiir (Rust, MIT, 1.0.0 on 2026-06-07) and Dex (superdurable): claim "no replay", continuation-driven. [unverified: agent list only]
- Obelisk (Rust, AGPL-3.0): runs WASM components, so it uses a VM.
- tensorzero/durable (Rust on Postgres, derived from Absurd, experimental). Absurd (Apache-2.0, `earendil-works/absurd`, 2,630 stars).
- River workflows and apalis workflows are not open: River workflows are Pro; `apalis-workflow` is still `0.1.0-rc.x`. [unverified]
- Orkes/Conductor OSS (Java), Camunda 8.6+ (production use needs a paid license), Windmill (AGPL plus proprietary code), Kestra, Prefect, Dagster (orchestrators, not replay engines). LangGraph uses state snapshots, not code replay. [read-docs] https://docs.langchain.com/oss/python/langgraph/durable-execution
- Not found: any open-source durable-execution library for Zig or C++. [unverified]

## 5. C. Worker pools and supervision in compiled languages

### 5.1 Go

- **ants** v2.12.0 (MIT, 14.5K stars). Fixed-capacity pool with recycled workers, `Tune()` resize. A panic in a worker is recovered; the worker goroutine exits; with no `PanicHandler` ants logs the stack. The option doc says panics "will be thrown out again", but the code only logs (#364). Open: #405 `Reboot()` races with `Release()` (deadlock, leak). [read-source] https://raw.githubusercontent.com/panjf2000/ants/master/worker.go ; [issue] https://github.com/panjf2000/ants/issues/405
- **pond v2** v2.7.3 (MIT, 2.2K stars). Scale-to-zero workers; default queue is unbounded; panics are returned from `Wait`. Open: #159 subpool drops a task and leaks a worker slot, so `StopAndWait` hangs forever. [read-docs] https://raw.githubusercontent.com/alitto/pond/main/README.md ; [issue] https://github.com/alitto/pond/issues/159
- **tunny** dormant (last push 2023-03-09). **gammazero/workerpool** v1.3.0, unbounded queue.
- **errgroup** does not recover panics. The Go team added panic propagation through `Wait`, then reverted it ("caused more problems than it solved"). [read-source] https://go.googlesource.com/sync/+/7fad2c9213e0821bd78435a9c106806f2fc383f1
- Go 1.25 `testing/synctest` GA (fake-clock bubble) and `WaitGroup.Go`. Go 1.26 goroutine-leak profile experiment; Go 1.27 (2026-08-19) GA. Detection uses GC reachability, so leaks reachable from globals are missed. [read-docs] https://go.dev/doc/go1.25 , /go1.27 , https://go.dev/blog/goroutine-leak-profiles
- Uber found 857 leaks in tests (GOLEAK) and 24 in production (LEAKPROF). [paper] https://arxiv.org/abs/2312.12002
- Benchmarks: vendor README claims only (2-6x speed, 10-20x less memory than unpooled goroutines, old hardware). An independent PR reports 1M tasks in 1.43 s for ants and 3.51 s for pond v1.8.3, one machine. [unverified] https://github.com/devchat-ai/gopool/pull/13

### 5.2 Rust

- **tokio** 1.55.1. A panic in a spawned task becomes a `JoinError`; runtime continues. `spawn_blocking` cannot be aborted once started; default max 512 blocking threads. Dropping a `JoinHandle` detaches; dropping a `JoinSet` aborts all tasks. Abort works only at an `.await`. `TaskTracker` counts tasks and does not cancel. [read-source] https://raw.githubusercontent.com/tokio-rs/tokio/master/tokio/src/task/join_set.rs , blocking.rs
- Cancellation safety is not checked by the compiler. `async_drop_in_place` is still nightly. Oxide RFD 400 and "Cancelling async Rust" document message loss from dropped futures. [read-docs] https://doc.rust-lang.org/core/future/fn.async_drop_in_place.html ; [blog] https://rfd.shared.oxide.computer/rfd/0400 , https://sunshowers.io/posts/cancelling-async-rust/
- **rayon** is data parallelism, not a queue.
- **apalis** 1.0 stable (2026-10-16), v1.5.0 (MIT, 1,550 stars). Backends Redis, Postgres, SQLite, MySQL; workflow crate still RC; a commercial "ApalisPro" is listed. [read-docs] https://apalis.dev/blog/introducing-v1-2026-10-16
- Postgres queues in Rust with open correctness bugs: fang #171 (two workers could claim one task), #166 (async worker stops silently); underway #137 (stalled tasks become zombies). [issue] https://github.com/ayrat555/fang/pull/171 , https://github.com/maxcountryman/underway/issues/137
- Actors: **ractor** 0.16.6 delivers supervision events to the parent; restart policy is a separate crate; `panic = "abort"` bypasses supervision. **kameo** 0.22.2 has `RestartPolicy`, OneForOne/OneForAll/RestForOne and `restart_limit`; #335 mailbox messages were lost when an actor stopped or panicked. **Bastion** is dormant (last release 2020). [read-docs] https://raw.githubusercontent.com/slawlor/ractor/main/README.md ; [read-source] https://raw.githubusercontent.com/tqwewe/kameo/main/src/supervision.rs ; [issue] https://github.com/tqwewe/kameo/issues/335
- rusty-sidekiq 0.15.2 and faktory-rs 0.13.1 are thin clients. graphile_worker_rs 0.15.0 has 89 stars.

### 5.3 Zig, JVM, .NET, Kotlin

- **Zig.** 0.16.0 (2026-04-13) made I/O an interface (`std.Io`), removed `std.Thread.Pool`, and added `Io.Group` with `await` and `cancel`. 0.17.0 followed 2026-10-01. `Io.Evented` is experimental. With `-fsingle-threaded`, task concurrency and cancellation are unsupported. The `zap` HTTP framework is archived. Pool libraries (poolio alpha, zio v0.20.1) are young. [read-docs] https://ziglang.org/download/0.16.0/release-notes.html ; [read-source] https://ziglang.org/download/index.json
- **Java.** Virtual threads since JDK 21; `synchronized` pinning removed in JDK 24 (JEP 491); native frames still pin. `StructuredTaskScope` is still preview (JEP 533 in JDK 27, GA 2026-09-15, seventh preview). JobRunr 9.1.1 (LGPL-3 core, Pro commercial), db-scheduler 17.3.0 (Apache-2.0, heartbeats), Quartz 2.5.2 (recoverable jobs run twice). [read-docs] https://openjdk.org/jeps/491 , https://openjdk.org/jeps/533
- **.NET Channels** have bounded modes Wait, DropOldest, DropNewest, DropWrite. **Kotlin** `SupervisorJob` does not cancel siblings, but has gaps (#4385, #3725). [read-docs] https://learn.microsoft.com/dotnet/api/system.threading.channels.boundedchannelfullmode ; https://github.com/Kotlin/kotlinx.coroutines/issues/4385

### 5.4 Elixir, BEAM and OTP

Versions: OTP 29.2.1 (2026-12-21), Elixir 1.20.5, gleam_otp 1.3.0, Oban 2.24.3. OTP 28 and 29 add priority messages and security defaults; neither changes the supervisor model. [read-docs] https://www.erlang.org/blog/highlights-otp-28/ , /highlights-otp-29/

Mechanisms (all [read-docs] unless noted):
1. **Links.** Two-way, propagate exit signals, can be trapped. https://www.erlang.org/doc/system/ref_man_processes.md
2. **Monitors.** One-way `'DOWN'` message; a dead target returns `noproc` at once. Same page.
3. **Supervisors.** Strategies `one_for_one`, `one_for_all`, `rest_for_one`. Child `restart`: permanent, transient, temporary. https://www.erlang.org/doc/apps/stdlib/supervisor.md
4. **Restart intensity.** Erlang default 1 restart in 5 s; Elixir 3 in 5 s. When exceeded, the supervisor kills its children and exits, and the parent decides. https://www.erlang.org/doc/system/sup_princ.md
5. **Per-process heap and GC**, plus `max_heap_size`. A crash or leak stays local. https://www.erlang.org/doc/apps/erts/garbagecollection.md
6. **Preemptive scheduling by reductions.** Only NIFs escape it.
7. **Demand-driven stages.** Mailboxes are unbounded; GenStage uses consumer demand for back-pressure. https://hexdocs.pm/gen_stage/GenStage.html
8. **Hot code loading**: two module versions at a time. https://www.erlang.org/doc/system/code_loading.md

Weaknesses (evidence): a crashing NIF crashes the whole VM; the atom table is capped at 1,048,576 and not collected (RabbitMQ hit it); refc binaries leak through middleman processes; a bad `receive` pattern grows the mailbox. Practitioner criticism: restart loses state, supervisors cannot survive `kill -9`, poison messages need retry limits. [read-docs] https://www.erlang.org/doc/apps/erts/erl_nif.md , https://www.erlang.org/doc/system/system_limits.html ; [blog] https://news.ycombinator.com/item?id=28375166

What others lack (evidence, no design):
- Go pools have no supervisor; a panic kills the process (errgroup) or silently ends the worker (ants).
- Tokio has no restart; `spawn_blocking` cannot be aborted.
- Rust actor crates make supervision optional and disabled by `panic = "abort"`.
- Pekko typed actors default to stop, not restart. [read-docs] https://pekko.apache.org/docs/pekko/current/typed/fault-tolerance.html
- Gleam's typed supervisor wraps Erlang's; some OTP features are omitted. [read-docs] https://raw.githubusercontent.com/gleam-lang/otp/main/README.md
- Orleans virtual actors survive silo failure through storage state; non-reentrant by default, cycles deadlock. Pony gives compile-time data-race freedom; no supervision source found. [read-docs] https://learn.microsoft.com/en-us/dotnet/orleans/overview
- Armstrong's thesis (2003) is the origin of the model. I could not read the PDF; only the announcement and a summary. [blog] https://erlang.org/pipermail/erlang-questions/2003-November/010649.html

Wasm as an isolation unit: WASI 0.3.0 ratified 2026-06-11 with native `stream`, `future`, `async func`; Wasmtime 52.0.1 (2026-12-22). Fuel is deterministic; epoch interruption is faster; `ResourceLimiter` caps guest memory, not all memory. [read-docs] https://wasi.dev/releases/wasi-p3 ; [read-source] https://raw.githubusercontent.com/bytecodealliance/wasmtime/main/crates/wasmtime/src/config.rs

## 6. D. Correctness, isolation and testing

### 6.1 What actually prevents queue bugs (evidence)

| Technique | What it prevents | Evidence |
|---|---|---|
| Idempotency key | duplicate side effects from retries | Stripe saves status and body of the first request, keys last 24 h or more [read-docs] https://docs.stripe.com/api/idempotent_requests ; Brandur: atomic phases, recovery points, reaper [read-source] https://brandur.org/idempotency-keys ; Jepsen Orkes: a non-idempotent `startWorkflow` retry created duplicates (1,752 of 25,920 "failures" had succeeded) |
| Transactional outbox / staged job drain | job without commit, or commit without job | Brandur [read-source] https://brandur.org/job-drain ; Orkes lost workflows from a Postgres write followed by a Redis enqueue |
| Lease plus heartbeat | stuck work from dead workers | all systems in section 3; but leases alone cannot give mutual exclusion (Jepsen Orkes: "mutual exclusion is impossible in asynchronous networks") |
| Fencing token / attempt counter checked at the write | late writes from a stale owner | Kleppmann [read-source] https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html ; antirez reply https://antirez.com/news/101 ; pg-boss discards stale results via `retryCount`; Absurd uses claim tokens; River #1599 and Procrastinate #1633 show the bug when absent |
| Dedup window | duplicate producer sends | SQS FIFO 5 minutes; NATS `Nats-Msg-Id` 2 minutes; Service Bus 10 minutes; Inngest event IDs 24 h [unverified] |
| Retry budget + jitter | retry storms | Amazon Builders' Library: five layers with three retries each give 243x load [read-docs] https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter ; OSDI 2022 metastable failures: retry policy sustains more than 50% of 21 incidents [blog] https://www.usenix.org/publications/loginonline/metastable-failures-wild |
| Delivery-count limit + DLQ | poison jobs | SQS DLQ; Kafka share groups limit 5; RabbitMQ limit 20; NATS MaxDeliver unlimited by default; Faktory/Sidekiq 72 h poison rule; Celery/varmq have none |

Exactly-once: Kafka EOS stays inside Kafka (SIGMOD 2021 paper, snippet-level). Jepsen Bufstream (2024-11-12) found open Kafka-transaction problems: write loss, aborted read, torn transactions. [paper] https://dblp.dagstuhl.de/rec/conf/sigmod/WangCDGCSRBCMMR21.html ; [read-source] https://jepsen.io/analyses/bufstream-0.1.0

### 6.2 Postmortems and papers (strongest first)

1. Jepsen Orkes Conductor 5.3.2 (2026-10-20): duplicates, lost and abandoned workflows. [read-source] https://jepsen.io/analyses/orkes-conductor-5.3.2
2. Jepsen NATS 2.12.1 (2025-12-08): lazy fsync and file corruption lose acknowledged writes; all 4 findings open today. [read-source] https://jepsen.io/analyses/nats-2.12.1
3. Brandur, "Postgres Job Queues & Failure By MVCC" (2015) and PlanetScale re-test (2026-04-10). [blog]
4. Slack, "Scaling Slack's Job Queue" (2017-12-06): Redis hit maxmemory; dequeue needed free memory; recovery needed manual intervention; fix was Kafka in front of Redis. [read-source] https://slack.engineering/scaling-slacks-job-queue/
5. Celery Redis docs and kombu #337 (open since 2014): visibility-timeout redelivery loop. [read-docs]
6. Jepsen TigerBeetle 0.16.11 (2025-06-06): despite DST, 7 crashes and 2 safety bugs. [read-source] https://jepsen.io/analyses/tigerbeetle-0.16.11
7. Older Jepsen: Redis with Sentinel 2013 lost 1,126 of 2,000 acknowledged writes; Redis-Raft 2020, 21 issues; RabbitMQ 2014, about 35% loss; Redpanda 21.10.1 (2022), 3 liveness and 7 safety issues; Kafka 2013. [read-source] https://aphyr.com/posts/283-jepsen-redis , https://jepsen.io/analyses/redis-raft-1b3fbf6 , https://jepsen.io/analyses/redpanda-21.10.1
8. GitHub availability report August 2023: webhook delivery delayed up to 4.5 h on 2023-08-15; job dispatch delayed up to 1 h on 2023-08-29. The cause line for 08-15 is unclear between sources. [read-source] https://github.blog/2023-09-13-github-availability-report-august-2023/
9. Papers: Durable Functions semantics (OOPSLA 2021), Netherite (VLDB 2022), Beldi (OSDI 2020), FoundationDB (SIGMOD 2021), ShardStore (SOSP 2021, 16 issues prevented, uses Shuttle). All abstract-level only. [paper]
10. Not found: Shopify, Heroku or Stripe job-queue postmortems; a Jepsen report on Temporal, DBOS, Restate, Inngest or RabbitMQ 4.x; named SKIP LOCKED bloat postmortem from a company other than Composio's home-made table. Treat any claim of these as unsupported.

### 6.3 Testing approaches

- **Deterministic simulation.** FoundationDB runs a cluster in one single-threaded process; "tens of thousands of simulations every night". [read-docs] https://apple.github.io/foundationdb/testing.html . TigerBeetle VOPR stubs clock, network and disk; a seed plus Git commit reproduces a failure. [read-source] https://github.com/tigerbeetle/tigerbeetle/blob/main/docs/internals/vopr.md . Fowler article (2026-11-17): six rules (no wall clock, no unseeded random, no raw threads, no direct I/O, no unordered iteration, no cross-thread callbacks); "cannot be added as an afterthought". [blog] https://martinfowler.com/articles/deterministic-simulation-testing.html
- **Antithesis.** $105M Series A (Jane Street, 2025-12-03) [unverified: press release]. Teams plan $2,999 per month for 2,400 compute hours. A deterministic hypervisor forked from bhyve; time is virtual from retired instructions; targets Intel VMX. It found NATS bug #5700. [read-docs] https://antithesis.com/quickstart/ ; [read-source] https://antithesis.com/blog/deterministic_hypervisor/
- **Rust.** Turmoil v0.7.2 (MIT; simulated hosts, network, filesystem). madsim last push 2026-02-16; its README admits all I/O must be mocked. S2's `mad-turmoil` overrides libc `getrandom` and `clock_gettime`; 17 bugs found; early runs diverged from timestamps and HashMap hashing. AWS Shuttle (randomized scheduler, not sound) v0.9.12; loom (exhaustive). [read-source] https://github.com/tokio-rs/turmoil , https://s2.dev/blog/dst
- **Go.** `testing/synctest` fakes time but real network reads are not "durably blocked", so you must fake the network. [unverified: snippet] https://go.dev/blog/synctest
- **Stated limits of simulation.** Dropbox: "cannot actually reboot the machine mid-test", so fsync placement is untested; mocks may drift from the real server. Turso: DST missed an fsync bug; formal verification found it in minutes. Jepsen: "We can prove the presence of bugs, but not their absence"; `kill -9` tests miss OS crashes. DBOS: mocking Postgres "will almost certainly miss some behaviors", so it runs chaos tests on real Postgres. [read-source] https://dropbox.tech/infrastructure/-testing-our-new-sync-engine , https://turso.tech/blog/the-final-boss-of-reliability ; [blog] https://www.dbos.dev/blog/how-to-test-durable-execution
- **Engine-level tests.** Temporal: time-skipping server plus replay tests. Resonate: Lean 4 spec, differential tests, DST for the TypeScript SDK. No TLA+ file found in the main trees of Temporal or Restate. [read-docs] https://docs.temporal.io/develop/typescript/testing-suite ; https://docs.resonatehq.io/evaluate/how-resonate-is-tested

### 6.4 Isolation and orphans

- Chromium: "nearly impossible to build a rendering engine that never crashes"; separate processes wall off crashes. Postgres is process-per-connection, but `restart_after_crash` reinitializes all sessions after one backend crash, a limit of process isolation. Erlang per-process heaps scale to millions of processes. [read-source] https://www.chromium.org/developers/design-documents/multi-process-architecture/ ; [read-docs] https://www.postgresql.org/docs/current/runtime-config-error-handling.html , https://www.erlang.org/doc/system/eff_guide_processes.html
- `PR_SET_PDEATHSIG` fires when the parent thread, not the process, exits; it is cleared by fork and by exec of set-user-ID binaries. cgroup v2 `cgroup.kill` kills a whole cgroup tree and handles concurrent forks. systemd `KillMode=control-group` kills the whole cgroup on stop. [read-docs] https://man7.org/linux/man-pages/man2/PR_SET_PDEATHSIG.2const.html , https://docs.kernel.org/admin-guide/cgroup-v2.html , https://www.freedesktop.org/software/systemd/man/latest/systemd.kill.html
- Zombie Chrome reports: Puppeteer #12186, #13600, #13998; vitest #5165. No maintainer fix for a SIGKILLed parent was found. [issue] https://github.com/puppeteer/puppeteer/issues/13600

## 7. Browser and crawler addendum (new, not requested in A to D)

- **Lightpanda** (`lightpanda-io/browser`): "a new browser, written in Zig", not a Chromium fork. AGPL-3.0, release 1.0.11 (2026-12-25). README claims 16x less memory (123 MB vs 2 GB peak, 100 pages) and 9x faster (5 s vs 46 s) than headless Chrome (VENDOR). CDP and WebDriver BiDi servers, `--obey-robots`, MCP. Built with Zig 0.17.0. This is the closest outside prior art to Blood Browser. [read-source] https://github.com/lightpanda-io/browser
- Others (GitHub API): Browserless v2.68.0 (license NOASSERTION, self-hosted browsers in Docker); Scrapy 2.20.0; Katana 1.9.0; Playwright 1.66.1; Puppeteer 26.3.0; go-rod last release 2024-07-12; colly v2.2.0 (2025-03-27). [read-source] `gh api`
- Crawlee v4.0.0 shipped 2026-12-03, v4.0.2 on 2026-12-18 (confirmed). [read-source] https://github.com/apify/crawlee/releases

## 8. E. Verdict lines

"Independent" means a source other than the seller supports it. "Vendor" means only the seller does.

| Claim | Where it appears | Verdict |
|---|---|---|
| BullMQ "over 250,000 jobs/s" | bullmq.io | Vendor, on DragonflyDB, many queues. Dragonfly needs a flag that slows Lua. No independent figure. |
| BullMQ beats Oban on processing; Oban beats BullMQ on bulk insert | BullMQ blog | Vendor (BullMQ-authored). |
| River beats Oban, pg-boss, Procrastinate on Postgres throughput | hardbyte harness | Independent but author-biased. River 10,905 vs Oban 5,673 jobs/s tuned. |
| pg-boss is slow by default | fabwaseem blog | Independent: 5 jobs/s at defaults, 29,323 jobs/s with `batchSize: 50`. |
| Dragonfly beats Redis on BullMQ ("30x") | Dragonfly blog | Vendor, against its own baseline. The 2023 numbers show Redis 7.2 at 76,773 vs tuned Dragonfly 253,075. |
| Graphile Worker 183,000 jobs/s | docs | Vendor, optimal conditions with batching. |
| Hatchet 10K tasks/s | HN launch | Vendor. |
| Restate about 57x Temporal and 8x DBOS at peak (11,751 vs 207 vs 1,419 workflows/s) | restate.dev | Vendor. Reproducible repo exists; no independent rerun found. |
| DBOS 1M workflows/s | dbos.dev | Vendor, 50 sharded Postgres servers. |
| Lightpanda 16x less memory, 9x faster | README | Vendor. |
| Postgres `SKIP LOCKED` fixes queue bloat | folk belief | False. PlanetScale (2026) and Brandur show MVCC cost remains. |
| "Exactly-once" in SQS FIFO, Pub/Sub, Kafka EOS | vendor docs | True only inside a limited scope (5-minute window, pull and regional only, inside Kafka). Consumers still need idempotency. |
| Sidekiq OSS is reliable | folk belief | False for crashes: `BRPOP` loses the job. Reliability is Pro. |
| NATS JetStream "Linearizable, always available" | NATS docs | Disputed by Jepsen (CAP). Acked-write loss reproduced; 4 findings still open. |
| Durable engines are safe because they replay | all vendors | No independent evidence for Temporal, Restate, DBOS, Inngest, Hatchet. Orkes (not replay-based) had duplicate and lost workflows under Jepsen. Issues show the same classes in replay engines: WDK #3081, DBOS #770, Temporal Cloud June 2026 incident. |
| Rust and Go can do durable execution without a VM | Section 4.7 | Supported: independent SDKs exist (Temporal, Restate, DBOS, AWS, Duroxide). Weak point: Temporal Rust workflow API is experimental. |
| DST finds the hard bugs | Antithesis, TigerBeetle | Partly supported. FoundationDB and TigerBeetle practice is documented. Jepsen still found 7 crashes and 2 safety bugs in TigerBeetle. Dropbox and Turso document misses. |
| OTP supervision is the gold standard | folk belief | Supported by design docs (links, monitors, intensity, per-process heap), not by a head-to-head study. Gleam and Rust ports lose pieces. |

## 9. CORRECTIONS to reports 04 and 05

### Corrections to report 04

1. **BullMQ v6 date and contents.** Add: v6.0.0 was released 2026-07-30; about 75 releases through 6.9.3 (2026-12-26). v6 removed the old `debounce` option and the `debounced` event, removed `paused` from `JobType` and `getJobCounts()`, and made ioredis an optional peer dependency. Report 04 lists a `paused` LIST key and a "Debounce" mode without noting this. The debounce mode of deduplication still exists. Whether the Redis `paused` key is gone at HEAD is [unverified].
2. **Cooperative cancel timing.** Report 04 describes `cancelJob` without a date. It shipped in 5.64.0 (2025-11-20); sandboxed-processor support in 5.70.0 (2026-02-21) [read-source/unverified for 5.70.0]. It is not a v6 feature.
3. **PG backend speed.** Report 04 says PG is "1.5-2x fewer jobs/s". The newer vendor post (2026-09-27) shows about 2.5x at concurrency 1 (1.9K vs 4.7K) and a PG peak of about 9.4K vs Redis about 23K.
4. **Issue #5347 is titled "[Question]".** Report 04 lists it first as a defect. The maintainers advice (`lockDuration` > 2x block, or sandbox) is correct, but it is a question, with 2 comments. The 12 other cited issues re-checked: all states match (open: #1555, #3834, #4608, #3851, #3110, #1670, #5101, #3056, #2178; closed: #3535, #4283).
5. **Pro price.** Report 04 gave "$19.95/mo Taskforce.sh starter" as a possible Pro price. That is the Taskforce.sh dashboard Starter tier (official: $19.95, $49.95, $99.95). The BullMQ Pro license price is not on official pages; a third party says $139/mo [unverified].
6. **Dragonfly license and flags.** Report 04 says Redis or "Valkey/Dragonfly" without caveats. Add: Dragonfly needs `allow-undeclared-keys` or hash-tag flags, which slow Lua; since v2.1 (2026-11-04) its license is DSAL with a 100 vCPU production cap and usage monitoring. Redis 8 is RSALv2/SSPLv1/AGPLv3; Valkey is BSD-3.
7. **Headline 6 ("no independent benchmark for any of the three") needs a nuance.** It holds for BullMQ, varmq and Crawlee. There is an independent Postgres-queue harness (author-biased) and an independent pg-boss vs BullMQ blog, but they do not test BullMQ's Redis path.
8. **Missing incumbents.** The comparison set omitted Sidekiq, Faktory, Oban, River, asynq, pg-boss, Graphile Worker, Procrastinate, Celery, Hatchet, Trigger.dev, Cloudflare Queues, Vercel Queues, Kafka share groups. Section 2 fills this. In particular, "BullMQ has no per-key fairness in OSS" is also true for Sidekiq (Enterprise) and Oban (Pro).
9. **BullMQ SOC 2 and new SDKs.** Add Rust client (2026-07-12), .NET client (2026-08-05), SOC 2 Type II (2026-01-29). Report 04 listed SOC 2 only as a site mark.
10. **Crawlee v4.** Confirmed: v4.0.0 on 2026-12-03, v4.0.2 on 2026-12-18. No correction needed.
11. **Stale statement risk.** Report 04 says BullMQ 9.7K stars and 542 open issues. Both match the API on 2026-12-28.

### Corrections to report 05

1. **Inngest license.** Report 05 table says "Source-available server (not verified here)". Verified: SSPL v1 plus an Apache-2.0 Future License; each version converts on the third anniversary. It is not BSL (a third-party claim that it is BSL is wrong). [read-source] https://github.com/inngest/inngest/blob/main/LICENSE.md
2. **Temporal server license.** Report 05 says "MIT server (not verified here)". Verified MIT. [read-source] https://github.com/temporalio/temporal/blob/main/LICENSE
3. **Restate benchmark.** Report 05 says "No official benchmark found". A vendor benchmark exists with a reproducible repo (11,751 workflows/s vs 207 for Temporal on 3 nodes). It is VENDOR and has no independent rerun. [blog] https://restate.dev/blog/durable-execution-benchmark
4. **Restate embedded mode.** Report 05 mentions a `restate-lite` crate with unverified limits. No embedded or Postgres-backed mode was found in docs; treat "embedded Restate" as unproven. [unverified]
5. **Temporal Rust.** Report 05 section 9 says the Temporal Rust core uses replay. Add that the SDK is `temporalio/sdk-rust` (the old `sdk-core` redirects), v1.4.0, but Workflow APIs are behind an `experimental` feature and the Replay 2026 blog calls it Public Preview. A 1.x tag is not a stability signal.
6. **Vercel Workflow.** Report 05 has no GA date or price. Add: GA 2026-04-16; SDK 5 GA; $0.02 per 1K events; 3 events per successful step; limits 25,000 events (Node only), 240 s replay, 50 MB payload; Vercel Queues is a separate beta product that Workflow runs on. The Postgres world uses graphile-worker 0.16.6 (verified) and does not run on Vercel.
7. **Cloudflare Workflows.** Report 05 gives the 2026 limits correctly. Add: GA was 2025-04-07; per-step billing was announced 2026-07-07 for no earlier than 2026-08-10; I could not confirm it started.
8. **Cloud-vendor durable products missing.** Report 05 omits AWS Lambda durable functions (checkpoint and replay, 30,000 operations, $8 per M operations, 7 SDK languages including Rust and Go), AWS Step Functions, Azure Durable Functions and Durable Task Scheduler, and Dapr Workflow. Section 4 adds them.
9. **Trigger.dev checkpoints.** Report 05 says v4 uses CRIU and "needs CRIU-capable infrastructure". Add: checkpoints, warm starts and auto-scaling are Cloud-only; the self-hosting docs list them as not included. [read-docs] https://trigger.dev/docs/self-hosting/overview
10. **"No engine has independent correctness evidence."** Report 05 section 11 lists bug classes from issues only. Add the Jepsen Orkes Conductor analysis (2026-10-20, funded by Orkes): concurrent execution of the same task, and a crash window between a Postgres write and a Redis enqueue. It confirms the two bug classes report 05 names. No Jepsen exists for the other engines.
11. **"Every engine re-runs the function."** Report 05 section 11 says all engines read replay, with Hatchet DAG tasks as the exception. Also note (unverified, single list) Sayiir and Dex claim no-replay continuation designs, and Orkes/Conductor, Camunda and River/Oban workflows are scheduler-style engines that do not re-run user code. The "all engines replay" claim holds only for the code-first engines read.
12. **pg_durable and Duroxide.** Report 05 describes "workflows in Postgres run by Duroxide". Refine: `pg_durable` is a Microsoft Postgres extension (PostgreSQL License, v0.2.9) that hosts Duroxide in a background worker; workflows are SQL-shaped graphs and the README says it is not for arbitrary app logic. Duroxide itself is plain async Rust (MIT, README 0.3.0, GitHub release 0.2.0).
13. **DBOS.** Add DBOS 3.0.0 (2026-09-16), Go v1.11.0, Rust port v0.7.0, and the issue classes #770, #812, #818, #913 (duplicate execution).
14. **Golem.** Report 05 says BSL 1.1: confirmed, with a 4-year change to Apache-2.0.
15. **Absurd.** Report 05 URL `earendil-works/absurd` is correct; the old org URL returns 404. Release 0.5.1 on 2026-10-20. No change needed.
16. **Hatchet.** Report 05 says MIT [read-docs]. Verified MIT in the repo license file. Cloud pricing is now pay-as-you-go.
17. **Compiled-language prior art.** Report 05 says "No open-source durable-execution library for Zig or C++ was found". Still true; nobody found one either. Add the Go and Rust list in section 4.7.

## 10. Gaps and unverified items

- Not verified by me: Lambda pricing numbers, Step Functions pricing, Azure DTS price, Sidekiq and River Pro prices, Oban Pro price, Hatchet pricing (agent-read official pages).
- Not read: Armstrong thesis PDF; Beldi, Netherite and FoundationDB papers (abstract only); Kleppmann DDIA; Brandur's 2023 River post; Graphile `SKIP LOCKED` in source.
- Search snippet only: Go `testing/synctest` limits, taskora Dragonfly numbers, DBOS 1M workflows/s, Sayiir and Dex mechanism, Azure DTS Consumption GA date.
- Not found: independent benchmarks for Dragonfly with BullMQ, Hatchet, Restate, Temporal, Faktory; any Jepsen on Temporal, DBOS, Restate, Inngest, Hatchet, RabbitMQ 4.x; Shopify/Heroku/Stripe queue postmortems.
- Vercel search snippets gave different rate limits (100K/1M/5M per minute); the official page says 50K/500K/2.5M. I used the page.
