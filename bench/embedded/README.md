# Blood Pool with PGlite or PostgreSQL

**Use PGlite to get started with Node.js alone.** Choose memory for disposable jobs or a local directory to keep jobs between runs. Choose PostgreSQL for separate API and worker processes, lower memory use in these trials, or more throughput with individual acknowledgements.

[Try the local queue](../../docs/operations.md#embedded-queue) · [Raw trials](trials.jsonl) · [Verify the numbers](check.mjs)

## What changed with batching?

![Small jobs per second at concurrency eight. Individual saves and batch saves respectively were 1,780 and 1,754 for PostgreSQL, 493 and 2,515 for in-memory PGlite, 460 and 1,967 for disk-backed PGlite.](../../assets/storage.svg)

For small jobs, grouping eight results raised the disk-backed median from 460 to 1,967 jobs/sec. The PostgreSQL and disk batch ranges overlap. PostgreSQL led on individual saves across all three workloads. For parsing GitHub data, the three batch medians were within 4% of each other.

The batch path waits for the whole group before saving results. A crash before commit can replay the outstanding work. Use batches for short jobs that can safely repeat. The sandbox worker uses individual claims.

## All results

Three runs per row, eight available job slots, one application process at a time. Rates, CPU and RAM are medians. The range shows the lowest and highest jobs/sec observed.

### Small jobs

| Save | Database | Jobs/sec | Range | CPU ms/job | RAM MiB | Setup ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Single | PostgreSQL | 1,780.4 | 1,715.4–2,223.4 | 2.74 | 122 | 43 |
| Single | PGlite memory | 492.8 | 489.3–494.9 | 3.00 | 432 | 894 |
| Single | PGlite disk | 459.5 | 455.1–468.9 | 3.19 | 529 | 1,023 |
| Batch | PostgreSQL | 1,753.9 | 1,676.3–2,445.7 | 0.50 | 102 | 43 |
| Batch | PGlite memory | 2,514.8 | 2,151.8–2,515.7 | 0.74 | 369 | 937 |
| Batch | PGlite disk | 1,966.9 | 1,859.1–2,190.9 | 0.86 | 505 | 1,043 |

### Webhook jobs

| Save | Database | Jobs/sec | Range | CPU ms/job | RAM MiB | Setup ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Single | PostgreSQL | 815.8 | 596.0–834.4 | 4.80 | 143 | 46 |
| Single | PGlite memory | 316.6 | 301.6–328.8 | 5.39 | 425 | 900 |
| Single | PGlite disk | 246.1 | 233.5–277.8 | 6.10 | 533 | 1,019 |
| Batch | PostgreSQL | 895.6 | 821.2–930.0 | 1.68 | 140 | 43 |
| Batch | PGlite memory | 891.9 | 887.1–906.4 | 1.90 | 395 | 900 |
| Batch | PGlite disk | 791.0 | 664.1–814.3 | 2.07 | 503 | 1,025 |

### GitHub jobs

| Save | Database | Jobs/sec | Range | CPU ms/job | RAM MiB | Setup ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Single | PostgreSQL | 49.8 | 49.1–49.9 | 26.10 | 211 | 48 |
| Single | PGlite memory | 43.2 | 43.0–44.1 | 26.99 | 444 | 930 |
| Single | PGlite disk | 42.9 | 40.6–45.0 | 26.93 | 543 | 1,036 |
| Batch | PostgreSQL | 50.3 | 50.1–52.0 | 21.18 | 222 | 48 |
| Batch | PGlite memory | 50.8 | 50.4–51.5 | 22.29 | 438 | 908 |
| Batch | PGlite disk | 52.1 | 50.2–52.4 | 21.11 | 561 | 1,031 |

- CPU includes the app, the local HTTP receiver and the dedicated PostgreSQL service when used. RAM is simultaneous cgroup memory sampled every 25 ms during the drain, including cache and the database. It can miss short peaks. The [cross-queue comparison](../matched/README.md) used Node RSS and different numbers of jobs per trial.
- Setup covers loading the queue, opening the database and applying its schema before preload. Each PGlite trial initializes a fresh database. The PostgreSQL service was already running and each trial created a fresh schema. Setup excludes starting Node or the PostgreSQL server. Existing directories can open faster.
- These are short runs of the queue and a shared in-process handler. They exclude submission time, setup, output readback, checkpointing, the delivery ledger and sandbox launch. All 7,560 outputs and 3,240 HTTP receipts were checked. The 2,520 disk results were verified **after closing and reopening** the database.

## Test conditions

On 30 December 2026 from 15:19:38 to 15:20:58 UTC, dev-2 ran 54 trials on Linux x86-64 with 16 logical CPUs and Node 22.23.5. The [runner](run.sh) rotates backend order. Each trial starts a fresh process. Both paths disable named prepared statements. [PGlite 0.6.4](https://pglite.dev/docs/filesystems) uses one session, so concurrent jobs wait their turn for SQL. Server PostgreSQL 17.12 uses the normal connection pool and synchronous commits over loopback.

Each small-job trial hashed metadata for 240 jobs. The webhook workload added local HTTP requests for 120 jobs. Each archive trial verified 60 shards and parsed 60,000 [GitHub events](../README.md#the-workload), then delivered the digests. These jobs share the [same handler](../matched/trial.mjs).

We excluded two exploratory schedules. One used PGlite defaults, including `fsync=off`. Another enabled disk fsync and tried 16 MiB shared buffers, which increased observed memory use. The published disk configuration removes PGlite's `-F` flag and verifies `SHOW fsync` is on. We retained the default buffer setting. This does not establish power-loss durability through the WebAssembly filesystem.

Separate [recovery tests](../../src/core/__tests__/embedded.test.ts) cover stale claims, transactions and receipt replay. A [Linux process test](../../src/__tests__/local.test.ts) kills the owning process after a checkpoint, reopens the database and resumes from the next step. No multi-host failover was tested.

## Reproduce

Use a Linux user systemd session with cgroup v2, the [60-shard fixture](../README.md#the-workload) and a dedicated disposable PostgreSQL instance. Set `DATABASE_URL`, `BP_BENCH_MANIFEST` and `BP_POSTGRES_CGROUP` (absolute cgroup path or `pid:<host PID>`). The runner creates fresh PostgreSQL schemas and temporary local directories. Keep other clients off the server.

```sh
npm ci
npm run build
out=$(mktemp)
bash bench/embedded/run.sh > "$out"
node bench/embedded/check.mjs "$out"
```

To check the published results without running a server, use `node bench/embedded/check.mjs`.
