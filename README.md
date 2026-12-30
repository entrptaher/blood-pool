# <img src="assets/icon.svg" width="34" height="34" alt=""> Blood Pool

**A background job queue for work you can’t afford to do twice.** Start with Node.js alone. Use PostgreSQL when you need workers on multiple machines.

Your worker sends a webhook. The receiver accepts it, then the connection drops. Blood Pool checks for a receipt if the receiver supports lookup. If it can’t confirm delivery or safely retry, it pauses the job for review.

[Try it](#try-it) · [Recovery tests](#recovery-tests) · [Speed and memory](#speed-and-memory) · [Run a worker](docs/operations.md#local-setup)

## Try it

All you need is **Node.js 22.6+**. The demo runs with PGlite in memory, without Docker or a database server.

```sh
git clone https://github.com/entrptaher/blood-pool.git
cd blood-pool
npm ci
npm run try
```

The [demo](examples/try.mjs) submits one job twice and deliberately drops the webhook reply.

```text
Webhook received. Dropping the reply.
Receipt found. Job completed without resending.
2 submissions → 1 job → 1 delivery
```

To keep jobs after you quit, [open a local directory](docs/operations.md#embedded-queue) from Node.js. For a sandboxed API and worker in one process, use [`npm run local`](docs/operations.md#local-worker). [Compare PGlite and PostgreSQL](bench/embedded/README.md).

## What you get

| When this happens | Blood Pool |
| --- | --- |
| A client retries a submission | Returns the original job for the same tenant, key and payload. |
| A worker dies halfway through a report | Lets another worker resume from saved steps and rejects late writes from the old worker. |
| A receiver can’t confirm a delivery | [Holds the job](docs/operations.md#the-held-state) when a repeat could cause a duplicate. |
| A job needs restricted access | Runs it in a [Linux sandbox](docs/security.md) with a private workspace and network rules. |

## Recovery tests

**959 of 960 jobs completed automatically. One needed review. Zero duplicate deliveries.**

![Blood Pool passed 16 of 16 tests. The next three setups passed 15. DBOS passed 13. BullMQ, pg-boss, River and the control passed 12.](assets/recovery.svg)

Only Blood Pool passed all 16 tests. Each square covers 60 jobs, and a safe pause counts as a pass. In the deciding test, a worker took over while a webhook was still in flight. Blood Pool paused that job. The other eight setups delivered it twice.

[How we tested](docs/comparison.md#what-is-measured) · [Latest Blood Pool run](bench/matched/summary.tsv) · [Earlier runs of the other setups](bench/results/summary.tsv)

## Speed and memory

**Batching took Blood Pool from 892 to 1,910 small jobs/sec.** It used 16.5% less CPU per job than BullMQ. BullMQ led on webhooks and when running one job at a time.

![Small jobs per second with eight active jobs. Blood Pool batch 1,910, BullMQ 1,638, pg-boss 1,022, Blood Pool default 892, Blood Pool prepared 881.](assets/speed.svg)

Median jobs/sec with eight jobs in flight, five runs per setup on the same Linux host.

| Workload | Blood Pool default | Blood Pool batch | BullMQ | pg-boss |
| --- | ---: | ---: | ---: | ---: |
| Small jobs | 892 | **1,910** | 1,638 | 1,022 |
| Local webhooks | 470 | 665 | **866** | 489 |
| Parse 1,000 GitHub events per job | 42.9 | 47.2 | 46.4 | 45.5 |

These short tests measured the queue alone. The speed ranges overlapped. CPU includes the database. RAM covers the Node process.

In the chart, **BP prepared** reuses PostgreSQL statements. **BP batch** also saves up to eight results together. Use batches for work that can safely repeat. The sandbox worker saves each result separately.

[All 123 trials and methodology](bench/matched/README.md) · [Sandbox performance](bench/results/strict/README.md) · [Raw data](bench/matched/trials.jsonl)

## Build your first job

Start with the [echo example](adapters/echo/adapter.mjs), then [write an adapter](docs/adapters.md) and [start the API and worker](docs/operations.md#local-setup). Keep the API private. It has no built-in authentication.

[Upgrading to schema 2](docs/operations.md#schema-migration) · [Configuration](docs/operations.md#environment) · [Architecture](docs/architecture.md) · [Security limits](docs/security.md) · [Research](docs/research/README.md)
