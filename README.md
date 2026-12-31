<h1 align="center">
  <img src="assets/hero.svg" width="100%" alt="Blood Pool — Durable background jobs for Node.js with PGlite and PostgreSQL">
</h1>

<p align="center">
  <strong>Resume interrupted jobs and check for delivery before retrying a webhook.</strong><br>
  Start with Node.js alone. Connect PostgreSQL when you need multiple workers.
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> &nbsp;·&nbsp;
  <a href="#nodejs-sdk">Node.js SDK</a> &nbsp;·&nbsp;
  <a href="#playwright">Playwright</a> &nbsp;·&nbsp;
  <a href="#how-recovery-works">Recovery</a> &nbsp;·&nbsp;
  <a href="#choose-your-setup">Setup</a> &nbsp;·&nbsp;
  <a href="#benchmarks">Benchmarks</a> &nbsp;·&nbsp;
  <a href="#documentation">Docs</a>
</p>

## Quickstart

With **Node.js 22.6+**, run the [demo](examples/try.mjs) from a fresh checkout. It uses PGlite in memory and a local webhook receiver. No Docker or database server required.

```sh
git clone https://github.com/entrptaher/blood-pool.git
cd blood-pool
npm ci
npm run try
```

You should see `2 submissions → 1 job → 1 delivery`.

## Node.js SDK

Your app submits JSON. Deploy the worker on each Linux server that should process the queue. Workers share PostgreSQL and keep their own browser processes.

**Producer** · [Your Node.js app](examples/node/producer.mjs)

```js
import { Queue } from 'blood-pool/producer';

const queue = new Queue('browser');
const job = await queue.add('title', { url: 'https://example.com/' });
console.log(await job.waitUntilFinished());
```

**Worker** · [Run on each worker host](examples/node/worker.mjs)

```js
import { Worker } from 'blood-pool';

const worker = new Worker('browser', async (job, ctx) => {
  return ctx.step('read title', async () => {
    const page = await ctx.browser.newPage();
    await page.goto(job.data.url);
    return { title: await page.title() };
  });
}, { concurrency: 2, browser: { allowHosts: ['example.com'] } });

await worker.ready();
```

[Install and deploy](docs/node.md) · [Bundle a TypeScript handler](examples/node/title.ts) · [Use PGlite locally](examples/node/local.mjs)

## Playwright

The worker above uses a restricted browser for read-only access. For trusted automation, [run a real Playwright form](examples/node/playwright.mjs) on a Linux sandbox host with Chromium.

```sh
npm run demo:playwright
```

Set `browser: { mode: 'playwright', trusted: true }` on a dedicated worker. Its `ctx.browser` is a Playwright `Browser`. You can fill forms, click buttons, evaluate JavaScript, manage cookies and take screenshots.

**Writes can outlive a worker.** By default, Blood Pool stops automatic replay after granting native browser access. [Review the network permissions and retry policy](docs/node.md#native-playwright) before enabling this mode.

### Keep a Chromium tab alive across worker failures

Run `npm run demo:handoff` on a Linux sandbox host with Chromium. [The demo](examples/node/live.mjs) types an unsaved draft, interrupts the processor and reattaches on the next attempt. The tab and its JavaScript stay alive on an independent browser host.

In the [worker crash test](src/node/__tests__/continuity.test.ts), the site saw one login, one page load and one WebSocket connection. The tab answered two new messages while no worker was running.

**If the browser host itself dies**, opt into [checkpoint failover](docs/node.md#browser-host-failover). Run `npm run demo:failover` to see a fresh Chromium instance recover a saved form draft. Only the data your handler saved survives.

[Deploy the browser host](docs/node.md#live-chromium-handoff) · [Two-server tests](bench/handoff/README.md) · [Experimental VM replication](bench/replication/README.md)

**Silent browser host?** In a [local cold-start benchmark](bench/handoff/README.md#silent-host-latency), the SDK cut median attachment time from 35.77 s to 1.78 s. [Tune the deadlines](docs/node.md#browser-host-failover) for your network.

### What if the site saved the order before the crash?

![The first browser submits an order. The reply is lost. A standby signs in and finds the receipt using the saved reference.](assets/checkout.svg)

Use [`ctx.browserWrite()`](docs/node.md#recover-a-browser-write) for a site that accepts a stable reference. On retry, the worker checks the receipt before deciding whether it can safely submit again.

| What the standby sees | Action | Orders in the test |
| --- | --- | ---: |
| Receipt found | Return the saved order | 1 |
| Missing receipt, site guarantees deduplication | Resubmit with the same key | 1 |
| Missing receipt, no such guarantee | Stop for review | 1 |

[Chromium checkout tests](src/node/__tests__/online-failover.test.ts) · [VM failover experiment](bench/replication/README.md#automatic-process-fencing) · [Cross-server TLS measurements](bench/replication/README.md#cross-server-transport)

**Deploying multiple hosts?** [Drain older hosts before upgrading](docs/node.md#deploying-across-failure-domains). The SDK limits how long an isolated browser can keep accepting commands without PostgreSQL confirmation.

The [separate VM experiment](bench/replication/online/) kept a secure WebSocket and an unsaved draft through a browser VM crash on a controlled site. The SDK restores application data in a fresh browser when its browser host dies. Check the saved evidence with `npm run verify:replication`.

## How recovery works

The demo submits the same report twice with one key. Blood Pool creates one job. The receiver accepts the webhook, then deliberately drops the connection before replying.

![Blood Pool sends one webhook. The reply is lost. Blood Pool looks up the receipt and confirms delivery without sending a second webhook.](assets/delivery.svg)

**What if the receipt is missing?** The request could still be in flight. If Blood Pool can’t confirm delivery or safely retry, it [holds the job for review](docs/operations.md#the-held-state).

If a worker dies, its replacement can resume from saved steps. Blood Pool rejects late writes from the previous worker.

## Choose your setup

| I want to… | Start here | Storage |
| --- | --- | --- |
| Try the recovery demo | `npm run try` | In memory |
| Keep jobs between runs | [`openLocalQueue('./.blood-pool')`](docs/operations.md#embedded-queue) | PGlite on disk |
| Run a sandboxed worker and API together | [`npm run local`](docs/operations.md#local-worker) | PGlite on disk |
| Run workers on separate machines | [Start the API and workers](docs/operations.md#run-persistent-jobs) | PostgreSQL 14+ |

The embedded queue runs in your Node process. The sandboxed worker needs a [Linux sandbox](docs/operations.md#linux-sandbox) or a configured [offline VM](docs/operations.md#offline-vm). Keep the operator API private. It has no built-in authentication.

## Benchmarks

### Recovery tests

**959 of 960 jobs completed automatically. One needed review. Zero duplicate deliveries.**

![Blood Pool passed 16 of 16 tests. Three setups passed 15, DBOS passed 13, and four setups passed 12.](assets/recovery.svg)

Each square covers 60 jobs. A safe pause counts as a pass. When a new worker took over with a request still in flight and the receiver allowed repeats, Blood Pool paused that job. Each of the other eight setups delivered it twice.

[How we tested](docs/comparison.md#what-is-measured) · [Blood Pool results](bench/matched/summary.tsv) · [Earlier comparison runs](bench/results/summary.tsv)

### Speed and memory

**Batching took Blood Pool from 892 to 1,910 small jobs/sec.** It used 16.5% less CPU per job than BullMQ. BullMQ led on webhooks and when running one job at a time.

![Small jobs per second with eight active jobs. Blood Pool batch 1,910, BullMQ 1,638, pg-boss 1,022, Blood Pool default 892, Blood Pool prepared 881.](assets/speed.svg)

Median jobs/sec with eight jobs in flight, five runs per setup on the same Linux host.

| Workload | Blood Pool default | Blood Pool batch | BullMQ | pg-boss |
| --- | ---: | ---: | ---: | ---: |
| Small jobs | 892 | **1,910** | 1,638 | 1,022 |
| Local webhooks | 470 | 665 | **866** | 489 |
| Parse 1,000 GitHub events per job | 42.9 | 47.2 | 46.4 | 45.5 |

<details>
<summary>What the numbers cover</summary>

These short runs measured the queue alone. The speed ranges overlapped. CPU includes the database. RAM covers the Node process.

**BP prepared** reuses PostgreSQL statements. **BP batch** also saves up to eight results together. Use batches for work that can safely repeat. The sandbox worker saves each result separately.

[All 123 trials and methodology](bench/matched/README.md) · [Raw trials](bench/matched/trials.jsonl) · [Sandbox performance](bench/results/strict/README.md)

</details>

<details>
<summary>PGlite vs. PostgreSQL · 54 storage trials</summary>

![Small jobs per second, individual saves versus batches of eight. PostgreSQL 1,780 vs 1,754. PGlite memory 493 vs 2,515. PGlite disk 460 vs 1,967.](assets/storage.svg)

PostgreSQL led on individual saves and used less memory. In-memory PGlite had the highest median batch throughput for small jobs. This separate experiment used smaller workloads and disabled named prepared statements.

[Setup time, CPU, memory and throughput](bench/embedded/README.md) · [Raw trials](bench/embedded/trials.jsonl)

</details>

## Documentation

- **Build** · [Echo example](adapters/echo/adapter.mjs) · [Write an adapter](docs/adapters.md) · [Architecture](docs/architecture.md)
- **Operate** · [Configuration](docs/operations.md#environment) · [HTTP API](docs/operations.md#http-routes) · [Schema upgrades](docs/operations.md#schema-migration) · [Security limits](docs/security.md)
- **Verify** · [Run the benchmarks](bench/README.md) · [Research archive](docs/research/README.md)
