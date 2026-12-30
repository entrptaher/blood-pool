# 29. Benchmark methodology and workloads for Blood Pool

30 December 2026 · Research and design only · No software installed, built, run or benchmarked

## 0. Scope, labels and what is new here

This document designs a suite that can run on **two 16-vCPU / 32 GB Linux boxes** with PostgreSQL and Redis, comparing BullMQ, pg-boss, River, Oban, Artery SQL where it builds, a Blood Pool prototype, and Crawlee as the browser control. It builds on [the evaluation plan](../evaluation.md) and [the four-combinations decision memo](20-four-combinations-decision-memo.md). Those documents define the correctness-first philosophy and the second-crawl scenario. This document adds what they deliberately left open: named real datasets with sizes, exact job shapes, a two-box harness, fault-injection assertions, measurement formulas, a repetition protocol, and a scoring rule.

Evidence labels used on every external claim:

- **[read-in-source]** — I opened the primary repository, documentation or dataset page with `gh` or a web fetch.
- **[vendor-claim]** — a project's own description of its benchmark method or results. I did not rerun it.
- **[my-inference]** — my design decision, threshold or synthesis. It is not an external fact.

Unless a paragraph says otherwise, the harness, job definitions, thresholds and run plan in sections 3–11 are **[my-inference]**. Nothing in this file is a Blood Pool result.

## 1. What existing benchmarks actually do

The suite should copy mechanisms, not headlines. The strongest current example is the Restate/Temporal/DBOS benchmark. It uses open-loop Poisson arrivals, so a slow system does not reduce offered load; finds maximum throughput with short ramp runs followed by 10-minute confirmations; measures latency at a common low rate and at 75% of each system's own maximum; kills app containers and a whole zone; counts step executions independently of the engine; and publishes workload definitions, configurations and raw results. **[vendor-claim]** https://github.com/restatedev/durable-execution-benchmark and https://www.durable-execution-benchmarks.com/methodology

The other projects contribute narrower lessons:

| Project | What its benchmark does | What we take, and what we refuse |
|---|---|---|
| Temporal | Omes and `benchmark-workers` provide scenario executors, a runner that maintains a fixed number of concurrent workflows, and client-side latency histograms. Temporal measures state transitions per second rather than treating all workflows as equal. **[vendor-claim]** https://github.com/temporalio/omes , https://github.com/temporalio/benchmark-workers , https://temporal.io/blog/scaling-temporal-the-basics | Take scenario definitions and client-observed latency. Do not compare "workflows/s" across different workflow shapes. |
| River | `river bench` inserts synthetic no-op jobs, supports fixed burndown and continuous modes, and measures completion through a client subscription rather than inside the worker. **[read-in-source]** https://riverqueue.com/docs/benchmarks and https://github.com/riverqueue/river/pull/254 | Take burndown for capacity and the independent completion accounting. Do not use no-op jobs for the headline: they measure queue overhead, not useful work. |
| BullMQ | The official Valkey/PostgreSQL harness runs one `bench.js` against every backend, with raw round-trip, bulk insert, single insert, no-op, 10 ms async I/O and CPU tests, five runs per test, mean ± standard deviation, on ephemeral EC2. **[read-in-source]** https://github.com/taskforcesh/bullmq-valkey-bench | Take one harness across backends and separate default from tuned settings. Report spread and raw runs, not only mean ± standard deviation. |
| Oban | Benchee scripts insert 1,000 jobs and await completion across queue limits from 1 to 500. **[read-in-source]** https://github.com/oban-bg/oban/blob/main/bench/benchmarks/throughput_bench.exs | Take the insert-and-await shape as a smoke test only. It has no real payload or fault model. |
| pg-boss | An independent test found default settings drained about 5 jobs/s while `batchSize: 50` drained about 29,323 jobs/s; another harness found a similar configuration effect. **[vendor-claim]** https://fabwaseem.com/blog/postgres-job-queue-pg-boss-vs-bullmq ; **[read-in-source]** https://github.com/hardbyte/postgresql-job-queue-benchmarking | Publish default and tuned tracks. A single default-configuration number can be off by orders of magnitude. |
| Postgres queue harness | Eight systems ran on one host with PostgreSQL capped at 4 CPUs, fresh clusters, 30 s warm-up and 150 s measurement, a fixed 800 jobs/s latency point, restart and backlog scenarios, and a common budget of at most 4 processes, 128 handlers and 200 connections. The author also sells one of the systems. **[read-in-source]** https://github.com/hardbyte/postgresql-job-queue-benchmarking and https://hardbyte.github.io/postgresql-job-queue-benchmarking/benchmarks/ | Take the common resource budget, fresh store per run, latency-at-offered-load, WAL/dead-tuple accounting and explicit author-bias disclosure. |
| Tokio | Criterion microbenchmarks are described as regression tests, not real-world performance; the project's own benchmark issue asks for full-stack TCP/HTTP workloads and bursty behavior. **[read-in-source]** https://github.com/tokio-rs/tokio/blob/master/benches/rt_multi_threaded.rs and https://github.com/tokio-rs/tokio/issues/2162 | Use microbenchmarks only to explain a result, never as the result. |
| Rayon / Rust stream systems | RustStreamBench uses image processing, bzip2 and eye detection with downloadable inputs, including an unbalanced Mandelbrot microbenchmark. **[read-in-source]** https://github.com/GMAP/RustStreamBench | Take real applications and unbalanced inputs. Keep the microbenchmark out of the headline table. |
| Piscina | The scrypt example compares pooled/unpooled and sync/async variants, records event-loop delay, and separates task run time from queue wait time. **[read-in-source]** https://github.com/piscinajs/piscina/blob/current/docs/docs/examples/scrypt.mdx | Record queue wait and execution separately, and record coordinator responsiveness, not only throughput. |
| Crawlee / browser crawlers | Apify runs scheduled crawler benchmarks with configurable repetitions. Independent browser comparisons report pages/s, whole-process-tree CPU and peak RSS, and check every extracted record against an answer key. **[read-in-source]** https://github.com/apify/actor-benchmarks ; **[vendor-claim]** https://netweir.com/blog/ten-crawlers-three-browser-drivers/ | Count the whole browser process tree. A library-only RSS number can miss most of the memory. |
| Jepsen / DBOS | Jepsen gives each execution unique input, logs actual worker execution, injects partitions and kills, then checks every execution's final state. DBOS tests invariants such as eventual completion, queue flow control and version correctness, rather than expecting each request to succeed. **[read-in-source]** https://jepsen.io/analyses/orkes-conductor-5.3.2 and https://www.dbos.dev/blog/how-to-test-durable-execution | Make the independent execution/effect log and final-state checker the center of the suite. A green job status is not evidence. |

Two negative lessons matter. First, independent reruns are rare; a vendor-published number is a hypothesis. Second, zero failures in a short run proves little: Jepsen states that experiments can prove the presence of bugs, not their absence. **[read-in-source]** https://jepsen.io/analyses/orkes-conductor-5.3.2#4-discussion

## 2. The two-box testbed

### 2.1 Roles and fixed resource budgets

All measured timestamps come from one host, which removes cross-host clock error from end-to-end latency.

| Box | Roles | CPU allocation | Memory allocation |
|---|---|---|---|
| A: store and observer | PostgreSQL, Redis, load generator, effect receiver, answer-key checker, fault agent | load generator 2 vCPU; PostgreSQL 4; Redis 2; receiver/checker/agent 2; 6 vCPU reserved for OS and bursts | PostgreSQL 8 GB; Redis 4 GB; observer processes 4 GB; rest for page cache |
| B: workers | contender workers, browser driver and browsers, handler processes | contender 8 vCPU; browser/driver 6 vCPU; 2 vCPU reserved | contender workers 12 GB; browser tree 12 GB; 8 GB reserved |

Use cgroup v2 `cpuset` and `memory.max` for these budgets, with `taskset` as a fallback. cgroup v2 also provides `memory.peak` and `cgroup.kill`, which are needed for high-water measurement and whole-tree cleanup. **[read-in-source]** https://docs.kernel.org/admin-guide/cgroup-v2.html

Every contender gets the same envelope: **8 vCPU, 12 GB RAM, at most 4 worker processes, at most 128 concurrent handlers and at most 200 store connections**. A Node library may use four processes; a Go library may use eight threads. The budget is equal, the process model is not forced to be identical. This follows the useful part of the Postgres queue harness's common budget. **[read-in-source]** https://github.com/hardbyte/postgresql-job-queue-benchmarking

Run a sensitivity subset with the roles swapped (store on B, workers on A). If a ranking changes when the boxes swap, report that instead of a winner.

### 2.2 Store durability tracks

There are two separate tracks. They are never mixed in one table.

| Track | PostgreSQL | Redis | Purpose |
|---|---|---|---|
| `durable` (primary) | `synchronous_commit=on`, WAL on local SSD, one checkpointed store | `appendfsync=always`, AOF, `maxmemory-policy=noeviction` | Acknowledged work should survive a process or OS crash on this single node. |
| `defaults` (secondary) | each library's documented defaults | each library's documented defaults | Shows what a new user gets. Differences in guarantee are printed beside every number. |

BullMQ's documentation requires `noeviction` and leaves Redis persistence to the operator; its PostgreSQL backend is newer than its Redis path. **[read-in-source]** https://github.com/taskforcesh/bullmq/blob/master/docs/gitbook/guide/going-to-production.md and https://github.com/taskforcesh/bullmq/blob/master/docs/gitbook/guide/postgresql.md . Redis documents the durability/latency trade-off of `appendfsync` policies. **[read-in-source]** https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/

Even `durable` is single-node durability, not high availability. The suite cannot test zone loss, quorum failover or cross-node replication on two boxes. That is a stated limit, not a hidden one.

### 2.3 Images, versions and staging

- Pin every contender by version and container digest; pin compiler, runtime, PostgreSQL, Redis, Chromium and handler binaries. Record kernel, CPU model, governor and mount options in a run manifest. Restate's benchmark records node types, kernels, images and deployed configuration for each run; copy that. **[vendor-claim]** https://github.com/restatedev/durable-execution-benchmark
- Stage all datasets on local disks before any measured run. Downloads, decompression for staging, answer-key construction and cache warming are outside measured time. Every input file has a SHA-256 in the manifest.
- A fresh store is created for each measured run. Completed jobs are retained for the whole run so retention and pruning costs are visible, following the Restate soak design. **[vendor-claim]** https://www.durable-execution-benchmarks.com/methodology
- The same handler executable is used by every contender for a given workload. Queue adapters may change claim, heartbeat, retry and completion calls, but not parsing, compression, SQL or browser code. This isolates the runtime. A native-handler track can be added later; it must not be mixed with the shared-handler track.

## 3. Harness: five small programs and one ledger

The suite is a design, not yet an implementation. It needs these components:

1. **`runner`** — reads a run manifest, creates the store, starts the contender adapter, runs warm-up and measured phases, and writes raw JSONL.
2. **`loadgen`** — open-loop scheduler. It sends each job at its scheduled time regardless of earlier latency and records `scheduled_ts`, `submit_start`, `submit_ack` and `terminal_ts` on box A. For maximum-capacity runs it can also pre-insert a fixed set and measure burndown. Restate uses the same open-loop principle and flags runs where the generator itself saturates. **[vendor-claim]** https://www.durable-execution-benchmarks.com/methodology
3. **`effect-receiver`** — a local HTTP service with two modes. In `dedupe` mode it enforces a unique `effect_key` and returns the original receipt on a repeat. In `no-dedupe` mode it accepts every POST and records each one. A proxy can forward the request and then drop the response.
4. **`checker`** — builds answer keys once per dataset, then validates every output and every effect. It does not trust the contender's "completed" count.
5. **`fault-agent`** — executes the fault schedule, records the exact fault time, and inspects cgroups and `/proc` for surviving processes.

The common job envelope is:

```json
{
  "job_id": "uuid-fixed-by-loadgen",
  "workload": "gharchive-mixed",
  "input_uri": "file:///data/staged/gh/2023-02-08/shard-00173.jsonl.gz",
  "input_sha256": "...",
  "effect_key": "gharchive-mixed/2023-02-08/shard-00173",
  "submit_ts_ns": 0,
  "attempt_hint": 0
}
```

Every adapter writes an attempt record with `job_id`, `attempt_id`, `worker_id`, `ownership_generation`, `start_ts`, `end_ts`, `outcome` and `code_version`. Every run writes four independent ledgers:

| Ledger | Source of truth | Used for |
|---|---|---|
| Submission ledger | load generator | Which jobs were acknowledged, ambiguous or rejected |
| Attempt ledger | adapter, cross-checked with store state | Retries, stale owners, recovery time |
| Effect ledger | effect receiver and database constraints | Duplicate side effects and receipts |
| Output ledger | checker | Validated correct results, not merely completed statuses |

A run is invalid if the load generator exceeds 80% of its two vCPUs, if its p99 send lag exceeds 100 ms, if the checker cannot account for an input, or if an unplanned store restart occurs. Invalid runs are published with the reason, not silently discarded.

## 4. Workloads and real inputs

Every workload has a frozen manifest: source URL, download date, byte count, SHA-256, item count, shard rule and answer-key hash. Approximate sizes below are planning figures; the manifest value is authoritative for the run. No workload is a synthetic loop.

### 4.1 CPU-bound: `coco-derivatives`

- **Real input.** COCO 2017 validation images: 5,000 real JPEGs, officially listed as about 1 GB. **[read-in-source]** https://cocodataset.org/dataset/download.htm . A public mirror records the archive as 777.8 MiB with SHA-256 `5c4fc794e3829d872d85a64809938eb2e521c0166707274e952d99194c55463e`. **[read-in-source]** https://ark.nchc.org.tw/en/dataset/coco/resource/19f1cd67-8dd9-4f69-94bf-3f9857995c5c
- **Jobs.** 5,000, one per image. Each job decodes the JPEG, produces a 128×128 thumbnail and a 512×512 derivative with the pinned `libvips` handler, writes both files, and records dimensions plus SHA-256 of the decoded source pixels.
- **Why this is useful.** Decode and resize are CPU-heavy, image sizes vary naturally, and the output is deterministic for a pinned codec. It stresses process supervision without using a fake arithmetic loop.
- **Correctness.** The checker compares output dimensions and hashes with an answer key generated once by the same pinned handler on a quiet machine. Every input must appear exactly once in the output manifest. A job that returns success with a missing or wrong derivative is a correctness failure.
- **Load.** Fixed 5,000-job burndown for capacity; separate open-loop runs at 50, 100 and 200 jobs/s for latency. Report cold and warm runs separately.

### 4.2 IO-bound: `taxi-import`

- **Real input.** NYC TLC Yellow Taxi, January 2024: `yellow_tripdata_2024-01.parquet`, 2,964,624 trips, 19 columns. **[read-in-source]** https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page . The file is 49,961,641 bytes (47.6 MB) and its measured SHA-256 starts `c4d59da7`; the 265-row zone lookup is 12,331 bytes. **[read-in-source]** https://www.devtoolsdaily.com/blog/browser-data-workbench/
- **Staging.** Split by row index into 2,965 gzip-compressed NDJSON shards of 1,000 rows, with the final shard holding 624 rows. Staging is not measured. The manifest records each shard's bytes and hash.
- **Jobs.** 2,965. Each job reads its shard, validates the 19 fields and zone IDs, upserts 1,000 rows into `taxi_trips` keyed by `(job_id, source_row)`, and writes one `import_manifest` row containing count, sum of `total_amount` and sum of `trip_distance` in the same transaction.
- **Why this is useful.** It is dominated by storage reads, row validation and transactional writes, with a small amount of real data cleaning. Dirty records such as negative fares must be preserved, not filtered.
- **Correctness.** After all retries, `taxi_trips` must contain exactly 2,964,624 distinct source rows, with no duplicate `(job_id, source_row)` and aggregates equal to an answer key computed once with DuckDB. The checker also verifies that a retry did not double-count a shard.
- **Load.** Fixed burndown, then 100, 300 and 600 jobs/s. The 47.6 MB source may fit in page cache, so this is primarily a database-I/O test; do not describe it as a disk-read benchmark.

### 4.3 Mixed: `gharchive-enrich`

- **Real input.** GH Archive for 2023-02-08: 24 hourly gzip files, 2.3 GB compressed, 18,396,198,934 bytes uncompressed, 4,434,953 real public GitHub events. **[read-in-source]** https://duckdb.org/2023/03/03/json . The files are newline-delimited JSON from the public Events API. **[read-in-source]** https://www.gharchive.org/
- **Staging.** Split the day into 4,435 gzip-compressed shards of 1,000 events, preserving event order. Each shard is about 0.5 MB compressed on average; exact sizes go in the manifest.
- **Jobs.** 4,435. Each job parses its events, normalizes the event types, inserts the events into PostgreSQL, computes the five most active repositories, and POSTs a 2 KB summary to the effect receiver using `effect_key = gharchive-mixed/2023-02-08/<shard>`.
- **Why this is useful.** It combines gzip/JSON CPU work, database writes and an external side effect in one job. It is also the main vehicle for the lost-acknowledgement test.
- **Correctness.** Row counts and per-repository aggregates must match a DuckDB answer key. For each job, the receiver must hold exactly one accepted effect in `dedupe` mode. In `no-dedupe` mode, any blind retry is visible as a duplicate effect.
- **Load.** Fixed burndown, then 50, 150 and 300 jobs/s. Run once with the receiver in `dedupe` mode and once in `no-dedupe` mode.

### 4.4 Bursty: `nasa-trace-replay`

- **Real input.** NASA Kennedy Space Center HTTP logs for July 1995: 1,891,714 requests over 31 days, 205.2 MB uncompressed and 20.7 MB gzip. **[read-in-source]** https://ita.ee.lbl.gov/html/contrib/NASA-HTTP.html
- **Jobs.** One log-analytics job per request, 1,891,714 total. The handler parses the real log line, extracts host/time/request/status/bytes, and writes a compact row plus per-minute counters to PostgreSQL.
- **Arrival shape.** Replay original timestamps with **1 trace-second = 1 ms**, so 31 days take about 44.6 minutes. Requests sharing a timestamp are submitted in file order. The diurnal peaks and quiet periods are the real trace, not a random burst generator. The trace also contains a real server outage in the August file; the July file is used for the primary run.
- **Why this is useful.** It tests queue wait, backlog drain and coordinator responsiveness under a real, highly uneven arrival process.
- **Correctness.** Final row count, malformed-line count, status histogram, bytes served and per-minute counters must match an answer key from a simple reference parser. A run that drops jobs to protect latency fails.
- **Load.** One full replay per contender, plus three pre-registered 10-minute windows around the highest-rate periods for repeated runs. The windows are selected from the trace before seeing contender results.

### 4.5 Long-tail: `enwik9-articles`

- **Real input.** `enwik9`, the first 1,000,000,000 bytes of a 2006 English Wikipedia XML dump. It contains 243,426 article titles, of which 85,560 are redirects, leaving 157,866 non-redirect articles. The zip is 322,592,222 bytes. **[read-in-source]** https://mattmahoney.net/dc/textdata.html
- **Staging.** Split the XML on real `<page>` boundaries and keep the 157,866 non-redirect article bodies. Publish the article-size histogram; it is the long-tail definition for this suite.
- **Jobs.** One job per article for the correctness run. Each job compresses the article with pinned `xz -9`, decompresses it, and verifies that the restored bytes match the source SHA-256. For repeated performance runs, use a fixed 25,000-article subset selected by a stride over sorted article ID, so every size band is represented.
- **Why this is useful.** Article length varies by orders of magnitude, so CPU time has a natural heavy tail. It exposes head-of-line blocking, starvation of small jobs and bad retry behavior on slow jobs without inventing a sleep distribution.
- **Correctness.** Every restored hash must match. The checker also verifies that all 157,866 articles are accounted for and that small-job latency is reported separately from large-job latency.
- **Load.** Fixed 25,000-job subset for five repetitions; the full 157,866-job set once per finalist.

### 4.6 Browser-heavy: `common-crawl-render`

- **Real input.** Common Crawl March 2025 (`CC-MAIN-2025-13`): 2.74 billion pages in 100,000 WARC files totaling 96.67 TiB compressed. **[read-in-source]** https://data.commoncrawl.org/crawl-data/CC-MAIN-2025-13/index.html . Common Crawl's own tutorial describes real WARC files as roughly 1 GB with about 30,000 web pages each. **[read-in-source]** https://github.com/commoncrawl/whirlwind-python/blob/main/README.md
- **Staging.** Download one WARC and its index. Deterministically select 2,000 HTTP-200 `text/html` captures with a fixed seed. Serve them from local `pywb`, which replays WARC/ARC collections through a local wayback server. **[read-in-source]** https://pywb.readthedocs.io/en/docs/manual/usage.html . Record the WARC filename, byte count and the 2,000 capture IDs. This is roughly 1 GB of compressed real web input; the selected subset's exact bytes go in the manifest.
- **Jobs.** 2,000. Each job opens the replayed page in pinned Chromium through Playwright, waits for `networkidle` or 10 s, extracts title, visible text and links, writes a 1280×720 screenshot, and records browser PID/process-group information.
- **Why this is useful.** It exercises browser launch, page lifecycle, large artifacts, memory pressure and orphan cleanup. Crawlee runs its browser-pool path; other contenders use the same Playwright driver behind their worker API.
- **Correctness.** The checker builds expectations from the WARC capture: exact title, normalized text hash, and same-WARC link set. Require exact title, text token count within ±2%, and at least 95% link-set agreement. Every page must produce an artifact. Screenshots are retained for diagnosis but not compared byte-for-byte across runs.
- **Load.** Fixed 2,000-page burndown at 4, 8 and 16 concurrent pages. Report pages/s, CPU per page and peak memory of the whole browser tree.
- **Limit.** Archived replay is not the live web. It has no anti-bot behavior, live origin latency or changing content. It supports claims about rendering and runtime behavior only, not crawl success against live sites.

### 4.7 Workload summary

| Workload | Real source | Items and source size | Jobs | Main stress | Independent success evidence |
|---|---|---|---|---|---|
| `coco-derivatives` | COCO 2017 val | 5,000 JPEGs, about 1 GB | 5,000 | CPU, process supervision | Output dimensions and hashes |
| `taxi-import` | NYC TLC Jan 2024 | 2,964,624 rows, 49,961,641 bytes | 2,965 | Database and file I/O | Exact rows and aggregates |
| `gharchive-enrich` | GH Archive 2023-02-08 | 4,434,953 events, 2.3 GB gzip / 18.4 GB raw | 4,435 | CPU + I/O + external effect | Aggregates and effect ledger |
| `nasa-trace-replay` | NASA-HTTP, July 1995 | 1,891,714 requests, 205.2 MB | 1,891,714 | Real bursts and backlog | Exact log analytics |
| `enwik9-articles` | enwik9 | 157,866 articles from a 1 GB corpus | 157,866, or 25,000 for repeats | Heavy-tailed CPU and fairness | Round-trip hashes |
| `common-crawl-render` | Common Crawl 2025-13 | One roughly 1 GB WARC; 2,000 selected pages | 2,000 | Browser memory and cleanup | WARC-derived content checks |

## 5. Fault injection and the assertions that must hold

The unit of correctness is an **accepted job**, an **attempt**, and an **effect**, matching the design's distinction between them. **[read-in-source]** The design defines a job, an attempt and an effect, and requires stale ownership changes to be rejected: [docs/design.md](../design.md) (local design context, not external evidence).

For each fault, the assertion is stated so that it can be implemented as a query over the four ledgers plus an OS process check. "Exactly one effect" always means per `effect_key`, not per attempt.

### 5.1 Worker killed mid-job

- **Injection.** At 25%, 50% and 75% of a measured run, send `SIGKILL` to one worker process while it owns at least 20 jobs. Repeat for a browser worker with live Chromium children.
- **Mechanism.** `kill -9 <pid>` from the fault agent; record the time and the jobs in flight from the attempt ledger.
- **Assertions.**
  - **A1 no lost job:** every acknowledged `job_id` has exactly one validated output or one terminal failure after the documented retry budget. Nothing remains pending past the recovery deadline.
  - **A2 safe retry:** each affected job has a later attempt with a new attempt ID and ownership generation. A late commit from the killed owner is rejected as stale, not merged.
  - **A3 no duplicate effect:** for each `effect_key`, the receiver ledger has exactly one accepted effect in `dedupe` mode. In `no-dedupe` mode, a second effect is a violation unless the runtime had already marked the job unresolved.
  - **A4 no orphan:** after recovery, the worker's cgroup contains no live process from the killed attempt, including Chromium descendants.
- **Recovery measurement.** Time from `SIGKILL` to the first validated completion on a surviving worker, and to the point where all accepted jobs are terminal.

### 5.2 Memory pressure and OOM

- **Injection.** Put a worker in a cgroup with `memory.max=512 MiB` and give it one job whose real input needs more than that, while small canary jobs continue on the same worker. Repeat at 1 GiB. The kernel kills the process that exceeds the cgroup limit. **[read-in-source]** https://docs.kernel.org/admin-guide/cgroup-v2.html
- **Assertions.**
  - **A5 bounded failure:** the oversized job is recorded as failed or retryable with a resource reason. It does not disappear and does not loop forever; after the retry budget it reaches a terminal state or dead letter.
  - **A6 coordinator survives:** the worker's coordinator and unrelated canary jobs continue. Canary p99 latency stays within the workload's SLO.
  - **A7 admission honesty:** if the runtime advertises memory-aware placement, it must not place this job on a 512 MiB worker in the first place. A silent placement with a weaker limit is a violation.
  - **A8 no orphan:** temporary files and child processes from the killed job are gone or explicitly quarantined.
- **Recovery measurement.** Time from OOM to the first healthy canary completion and to the oversized job reaching its documented terminal state.

### 5.3 Network partition

- **Injection.** On box B, drop traffic between workers and the store on box A for 2× the library's lease/visibility timeout, then heal. Use `iptables`/`nftables` or `tc`; record the exact interval. The job itself is allowed to keep running during the partition.
- **Assertions.**
  - **A9 fencing:** at most one ownership generation can commit a result. A worker that lost its lease cannot write a completion, advance a cursor or create the next unit of work.
  - **A10 no lost job:** after healing, every acknowledged job is terminal or has a live attempt. Work that was only in the partitioned worker's memory is recovered from the store or explicitly reported missing.
  - **A11 no duplicate effect:** the receiver still sees at most one accepted effect per `effect_key`; a retry uses the same key.
  - **A12 bounded uncertainty:** any job whose outcome cannot be established is shown as unresolved, not as a false success.
- **Recovery measurement.** Time from heal to first validated completion and to backlog drained to the pre-fault depth.

### 5.4 Acknowledgement lost after an external side effect

This is the critical test. Jepsen's Conductor analysis found successful `startWorkflow` calls that returned definite-looking failures, and separately found tasks executing concurrently; it recommends idempotency and fencing rather than assuming mutual exclusion. **[read-in-source]** https://jepsen.io/analyses/orkes-conductor-5.3.2 . Stripe's idempotency-key design saves the first request's result so a retry can return it instead of repeating the effect. **[read-in-source]** https://docs.stripe.com/api/idempotent_requests

- **Injection.** A proxy forwards the job's POST to the effect receiver, waits until the receiver has committed it, then drops the response and resets the connection. Force the job to retry by expiring its claim or killing the worker after the send.
- **Assertions, `dedupe` receiver.**
  - **A13 exactly-once effect:** `count(effects) = 1` for the `effect_key`, even though attempts ≥ 2.
  - **A14 receipt preserved:** the job finishes successfully only with the receiver's receipt or an equivalent lookup. A retry returns the original receipt.
- **Assertions, `no-dedupe` receiver.**
  - **A15 no blind duplicate:** the runtime must not automatically send a second effect after an ambiguous outcome. The job becomes `unresolved/needs_review` with the intent, attempt history and evidence attached. A second POST is a duplicate-effect violation; a `completed` status without a receipt is a false-success violation.
- **Why this matters.** A queue cannot make an external HTTP endpoint transactional. The honest outcomes are "one effect with receipt" or "unknown, held for reconciliation".

### 5.5 Full process restart

- **Injection.** Stop all contender processes, then PostgreSQL and Redis, then start them in documented order. Also run a variant that restarts only the contender processes. Use the real service manager, not a simulated in-memory restart.
- **Assertions.**
  - **A16 durable acceptance:** every job acknowledged before the stop is present after restart and reaches a terminal state or explicit unresolved state. Jobs whose submission was ambiguous are reconciled by `job_id`, not assumed absent.
  - **A17 no duplicate effect:** A3 and A13 hold across the restart.
  - **A18 no orphan:** no pre-restart worker, handler or browser process survives.
- **Recovery measurement.** Store-ready to first validated completion; store-ready to all accepted jobs terminal; number of manual interventions.

### 5.6 Deploy mid-run

- **Injection.** Start a long mixed run on code version `v1`. Roll to `v2` with a changed handler version while at least 1,000 jobs are in flight. Send `SIGTERM` to `v1` workers with the documented grace period, then `SIGKILL` any survivor. DBOS explicitly tests rolling application versions and checks that workflows are not recovered onto an incompatible version. **[read-in-source]** https://www.dbos.dev/blog/how-to-test-durable-execution
- **Assertions.**
  - **A19 version correctness:** no attempt runs on a code version different from the one assigned unless the manifest declares the versions compatible. A job pinned to `v1` either finishes on `v1` or waits with an explicit migration state; it never silently runs on `v2`.
  - **A20 no lost or duplicated work:** A1 and A3 hold across the rollout. Effect keys are stable across attempts and versions.
  - **A21 clean drain:** after the grace period, old-version cgroups are empty. No old browser, handler or worker remains.
  - **A22 no false recovery:** a job that completed its external effect on `v1` but lost the acknowledgement is reconciled by receipt, not blindly re-executed on `v2`.
- **Recovery measurement.** Time from first `v2` readiness to restored throughput at the pre-deploy rate, and the number of jobs that required manual migration.

### 5.7 Fault matrix

| Fault | Primary workload | Exact pass condition |
|---|---|---|
| Worker `SIGKILL` | `gharchive-enrich`, `common-crawl-render` | A1–A4 |
| OOM at 512 MiB and 1 GiB | `coco-derivatives`, `common-crawl-render` | A5–A8 |
| Store partition for 2× lease | `taxi-import`, `gharchive-enrich` | A9–A12 |
| Lost response after effect | `gharchive-enrich`, both receiver modes | A13–A15 |
| Full restart | `taxi-import`, `enwik9-articles` | A16–A18 |
| Rolling deploy `v1`→`v2` | `gharchive-enrich`, `common-crawl-render` | A19–A22 |

## 6. Metrics and how they are computed

| Metric | Definition | Source and cautions |
|---|---|---|
| Offered load | Jobs scheduled per second, independent of completions | Load generator. Never infer offered load from completed jobs. |
| Goodput | Validated correct jobs per second | Output ledger. A fast job with wrong output contributes zero. |
| Accepted throughput | Acknowledged jobs per second | Submission ledger. Report separately from goodput. |
| End-to-end latency | `terminal_ts - submit_start`, p50/p95/p99/p99.9 and max | One clock on box A, HDR histogram with at least 3 significant digits. Include queueing in the load generator, as Restate does. **[vendor-claim]** https://www.durable-execution-benchmarks.com/methodology |
| Queue wait and execution | Ack-to-attempt-start, and attempt-start-to-terminal | Attempt ledger. These are diagnostic; their sum need not equal end-to-end latency when retries occur. |
| Memory high-water | Maximum of the sampled whole-tree RSS, plus cgroup `memory.peak` | Sum worker + handler + browser processes at each 100 ms sample, then take the maximum. Also record store cgroups. Never sum per-process peaks. |
| CPU efficiency | Validated jobs per total CPU-second, and workload-specific MB per CPU-second | `cpu.stat` `usage_usec` for worker, store, Redis and browser cgroups. Include the database and retries; otherwise a runtime can look efficient by pushing work into PostgreSQL. |
| Recovery time | Fault to first validated progress, and fault to all accepted jobs terminal | Fault agent + output ledger. Report both, plus backlog-drain time. |
| Correctness violations | Counts by lost job, duplicate effect, false success, stale commit, wrong version, orphan process | Checker. Any nonzero count is a gate failure, not a score deduction. |
| Attempts per result | Attempts divided by validated jobs | Attempt ledger. Shows the hidden cost of retries. |
| Cost per 1,000 correct jobs | `(box_hours × box_rate + storage_GB_month × storage_rate + egress_GB × egress_rate) / validated_jobs × 1000` | Use a published rate card as an input, not a claimed bill. Include failed runs and retries. Show sensitivity at three rate cards. |
| Operator effort | Manual interventions and minutes to diagnose an unresolved job | Run log. A cheap runtime that needs a human for every ambiguous delivery is not cheap. |

For maximum capacity, use the Restate-style rule rather than a single burst number: ramp in 60-second steps, confirm the highest passing rate for 10 minutes, then bisect to about 6% resolution. The latency limit is `max(1 s, 10 × p50 at low load)` and at least 99% of requests must succeed. **[vendor-claim]** https://www.durable-execution-benchmarks.com/methodology . On this smaller two-box suite, use a 30-second warm-up, 5-minute latency runs and 10-minute capacity confirmations; the full 2-hour soak is only for finalists.

## 7. Fairness across languages and libraries

The goal is to compare runtimes, not to prove that Go is faster than Node or that one author knows a driver better than another.

### 7.1 Before the run

1. **Same bytes, same work.** All contenders read the same staged shards and run the same handler executable. Output must pass the same checker. Any contender that cannot run a workload reports `unsupported`; it does not get a zero or a synthetic substitute.
2. **Same guarantee.** Compare `durable` with `durable` and `defaults` with `defaults`. Print the guarantee beside the number. A faster result with a weaker acknowledgement or retention policy is a different product, not a win.
3. **Same resource envelope.** 8 vCPU, 12 GB, four worker processes, 128 handlers and 200 store connections per contender. The store gets the same cores, memory and configuration for every contender.
4. **Documented tuning only.** Start from each project's production documentation. Every non-default setting gets a reason and a source URL. Freeze the configuration before seeing results. Restate's benchmark uses this rule, including listing every changed setting. **[vendor-claim]** https://www.durable-execution-benchmarks.com/methodology
5. **Hold out inputs.** Tune on a subset of shards. The final reported run uses untouched shards and, for the browser workload, a different WARC if budget permits. This follows the evaluation plan's requirement to keep some inputs unseen while tuning. **[read-in-source]** [docs/evaluation.md](../evaluation.md) (local context).

### 7.2 During the run

- **Warm-up:** 30 seconds or 5,000 jobs, whichever comes first, then a 5-minute measured latency run. JIT and connection pools must be warm. Cold-start runs are separate and labelled.
- **Repetitions:** five measured runs per cell for headline tables, three for fault cells. Alternate contender order each repetition and randomize within pairs. Interleaving A-B-B-A reduces the chance that thermal drift or background load becomes a library effect. A benchmark that shuffles contenders within each measurement round makes the same argument for paired comparisons. **[read-in-source]** https://github.com/imazen/zenbench/blob/df5c4403811f658c99d992b1e1e75eda7edd5db6/METHODOLOGY.md
- **Open loop for latency:** Poisson arrivals at a fixed rate, with the same seed schedule for every contender. Closed-loop "keep N busy" tests are used only for capacity burndown.
- **CPU pinning:** `cpuset` for every cgroup. Keep the load generator off worker cores, and keep PostgreSQL and Redis off each other's cores. Record whether SMT siblings are used.
- **No self-grading:** the checker and receiver are separate processes. A library's own event stream is diagnostic only.
- **No silent exclusions:** an invalid run is listed with its reason. The only valid reasons are the pre-registered ones in section 3.

### 7.3 Reporting

Report the median, min–max, interquartile range and a 95% bootstrap interval for every metric, plus all raw run files. Do not report only mean ± standard deviation. If intervals for two contenders overlap materially, call the result a tie.

Use paired comparisons where possible: the same repetition index uses the same input order and arrival schedule. A useful table is:

| Contender | Config track | Goodput, median [min–max] | p99 latency | Peak whole-tree RSS | CPU-s per 1k correct jobs | Cost per 1k correct jobs | Violations |
|---|---|---|---|---|---|---|---|
| BullMQ | durable / tuned | … | … | … | … | … | … |
| pg-boss | durable / tuned | … | … | … | … | … | … |
| River | durable / tuned | … | … | … | … | … | … |
| Oban | durable / tuned | … | … | … | … | … | … |
| Artery SQL | durable / documented | … | … | … | … | … | … |
| Blood Pool prototype | durable / documented | … | … | … | … | … | … |

## 8. Run plan

A full matrix is too large for one sitting. The suite is staged so that the first useful answer arrives early.

| Phase | Work | Cells | Approximate box time |
|---|---|---|---|
| 0. Stage | Download, verify, shard, build answer keys | Once per dataset | 4–8 hours, mostly network |
| 1. Smoke and correctness | Every contender × every supported workload at 1% scale, plus all fault assertions once | ~6 × 6 small runs | 4–6 hours |
| 2. First performance answer | `gharchive-mixed`, `coco-derivatives`, `common-crawl-render`; 5 repetitions | 3 × 6 × 5 | 12–18 hours |
| 3. Remaining workloads | `taxi-import`, `nasa-trace-replay`, `enwik9-articles`; 5 repetitions | 3 × 6 × 5 | 18–24 hours |
| 4. Fault matrix | 6 faults × 6 contenders × 3 repetitions | 108 cells | 18–30 hours |
| 5. Finalists | Full long-tail set, 2-hour soak, role-swap sensitivity, held-out WARC | 2–3 contenders | 12–18 hours |

The first three workloads to run are:

1. **`gharchive-mixed`** — real CPU, real database I/O and a real external effect in one job; it exercises the most important correctness property.
2. **`common-crawl-render`** — the only workload that can reveal browser memory blow-up and orphaned Chromium processes.
3. **`coco-derivatives`** — a clean CPU scaling baseline with 5,000 independent real inputs and cheap output validation.

## 9. Scoring rubric

### 9.1 Gates before any performance claim

| Gate | Requirement |
|---|---|
| G0: reproducible | Complete manifest, pinned versions, five runs for headline cells, raw results and every exclusion published. |
| G1: correct | Zero lost acknowledged jobs, zero duplicate effects in `dedupe` mode, zero blind duplicates or false successes in `no-dedupe` mode, zero accepted stale commits, zero wrong-version executions, zero orphans after cleanup. |
| G2: fair | Same durability track, resource envelope, handler, answer key and offered load. Unsupported capabilities are reported separately. |

A contender that fails G1 on a fault is not eligible for a performance claim on that fault's workload. If Blood Pool fails G1 where an incumbent passes, the honest conclusion is that Blood Pool is not better there, regardless of throughput.

### 9.2 What would justify "Blood Pool is better"

All of the following, on the same two boxes and the same suite version:

1. **Correctness:** passes G1 on every fault. At least one incumbent must also pass, so the bar is demonstrated to be reachable.
2. **Efficiency:** at equal p99 SLO and equal durability, at least **25% lower cost per 1,000 correct jobs** on at least three of six workloads, with non-overlapping 95% intervals against the best incumbent on those workloads.
3. **Capacity or latency:** at least **2× goodput** at the same p99, or at least **30% lower p99** at the same offered load, on at least two workloads.
4. **Recovery and isolation:** at least **2× faster median time-to-first-progress** in three fault classes, and zero orphaned browser or handler processes where an incumbent has nonzero orphans.
5. **No hidden regression:** no more than 10% worse cost or goodput on any other supported workload, and no workload won by dropping validation, retention or durability.

The claim must name the suite version, datasets, hardware and contender versions. The defensible sentence is: "On suite 29 v1, Blood Pool vX delivered N% lower cost per 1,000 correct jobs and M× recovery on these workloads with zero correctness violations." It is not: "Blood Pool is faster than Temporal."

### 9.3 What would honestly say it is not better

- Any lost acknowledged job, duplicate external effect, false success or orphaned process that a competing runtime avoids.
- A cost or throughput difference within ±10%, or overlapping intervals: report **no demonstrated difference**.
- A win that appears only with weaker durability, fewer retries, skipped output validation, lower browser coverage or a single lucky run.
- More than 10% worse cost or goodput on two or more workloads, even if one workload is much faster.
- A result that depends on tuning the prototype while leaving incumbents at defaults, or the reverse.
- No independent checker, no raw results, or no fault run. In that case there is no performance claim at all.

## 10. Threats to validity and blockers

1. **The harness does not exist yet.** This is a design. Implementing the adapters, receiver, checker and fault agent is the first blocker.
2. **Privileged Linux operations are required.** cgroup v2 delegation, `memory.max`, `cgroup.kill`, `iptables`/`tc`, `kill -9` and service restarts need root or carefully delegated permissions. Without them, OOM, partition and orphan tests are not equivalent.
3. **Artery may not be runnable.** Artery is a pre-alpha Blood framework; its durable SQL path and toolchain must first build on the target Linux. Its default remote lease is 30 seconds for the step and its report, while a single browser navigation can consume that budget. **[read-in-source]** https://github.com/DavideCarvalho/artery , https://github.com/DavideCarvalho/artery/blob/f53deecd683a3f7723eb0c5134a4299909ec4a90/packages/artery-durable-fleet/worker.blood#L15-L29 and https://github.com/collective-sw/bloodwright/blob/3828c3560b66d4ec1d7a7defe04cd3269fa04bde/bloodwright/context.blood#L65-L75 . If it cannot build, record `unsupported` and do not substitute a different Artery architecture.
4. **Two boxes cannot test high availability.** There is no quorum, zone failure or replicated failover. Results say nothing about multi-node behavior.
5. **Durability parity is imperfect.** PostgreSQL `synchronous_commit=on` and Redis `appendfsync=always` both wait for local durable writes, but they are different storage systems. Keep the `defaults` track separate and never use it to claim equivalent safety.
6. **Archived web is not live web.** The browser result is about runtime and rendering cost on 2,000 real archived pages, not about anti-bot success or live-site coverage.
7. **Dataset staging needs disk and network.** Plan for roughly 5 GB of compressed inputs, about 20 GB of uncompressed GH Archive data, staged shards, outputs and screenshots. Keep at least 100 GB free. Common Crawl downloads should come from the public `data.commoncrawl.org` paths. **[read-in-source]** https://data.commoncrawl.org/crawl-data/CC-MAIN-2025-13/index.html
8. **Five repetitions cannot prove rare failures.** A clean fault matrix is evidence, not proof. Publish the number of fault trials beside the zero, and keep the suite runnable so others can repeat it.
9. **The shared-handler rule limits one kind of claim.** It isolates queue and runtime overhead, but it does not measure how much a native Rust/Go/Node handler could beat a shared external executable. A native-handler track would be a separate study.

## 11. Minimum artifacts to publish

For every reported number, publish:

- `manifest.json`: suite version, dataset hashes, contender versions and digests, kernel, CPU, cgroup budgets, store configuration and rate card.
- `runs/<cell>/raw.jsonl`: scheduled, acknowledged, attempt, terminal and effect events.
- `runs/<cell>/summary.json`: all metrics, intervals, exclusions and correctness counts.
- `runs/<cell>/config/`: every non-default setting with its source.
- `answer-keys/`: hashes and aggregate expectations, not the datasets themselves.
- A short `RESULTS.md` that includes losses, unsupported capabilities, invalid runs and the exact claim the data supports.

No result should be published without the raw events needed to recompute it.
