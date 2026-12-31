# Node.js producers and workers

A **producer** is your application. It sends a job name and JSON to a queue. A **worker** subscribes to that queue and runs a processor you deploy on its host. The API never accepts JavaScript source. The same producer can have many workers.

## Run one job

From the private repository, use Node.js 22.6+ and run `npm ci`. Choose one example.

| Command | What runs | Requirements |
| --- | --- | --- |
| `npm run try` | A lost webhook reply, recovered in process | Node.js |
| `npm run build && node examples/node/local.mjs` | A [sandboxed sum](../examples/node/local.mjs) with PGlite | [Linux worker host](operations.md#linux-sandbox) |
| `npm run demo:failover` | [Recover a saved draft after losing the primary browser](../examples/node/failover.mjs) | Linux worker host and Chromium |
| `npm run demo:playwright` | [Fill a form, click Save and take a screenshot](../examples/node/playwright.mjs) | Linux worker host and Chromium |
| `npm run demo:browser` | [Read an offline HTML title](../examples/node/browser-demo.mjs) with real Chromium and PGlite | Linux worker host and Chromium |

Set `CHROMIUM_PATH` for the examples if your executable is elsewhere than `/usr/bin/chromium`. Run as a regular user. A failed isolation probe stops the SDK worker before it claims anything.

## Install in your own app

From the Blood Pool checkout, run `npm ci && npm pack`. This builds the ESM package including the CLI, schema and TypeScript declarations. Install the resulting archive in each Node project with `npm install /path/to/blood-pool-0.1.0.tgz`. The repository is private. No public npm release is required.

## Run across servers

Use one private PostgreSQL 14+ database. Configure `DATABASE_URL` on the API host and each worker host. The HTTP producer only needs the API address. Run these commands from the built checkout, or substitute `npx --no-install bp` for `node dist/cli.js` in an app that installed the tarball.

### App server

Apply the migration once before starting services. For an upgrade, follow [the migration instructions](operations.md#schema-migration). Start the API alongside your Node application.

```sh
node dist/cli.js migrate
node dist/cli.js api --node
```

The API binds to loopback by default. The `--node` flag skips loading the legacy manifest directory on the API host. Workers hold the bundles and destination configuration. Keep the API private. For remote clients put it behind authentication, authorization and TLS. It includes operator controls and does not authenticate callers.

### Worker hosts A and B

Deploy the **same** [worker.mjs](../examples/node/worker.mjs) and [title.ts](../examples/node/title.ts) to both Linux hosts. Run the command below once on each, under your usual service manager. The TypeScript handler is bundled at worker startup. It needs no runtime TypeScript loader.

```sh
node examples/node/worker.mjs
```

These workers use the `browser` queue, two slots per process and an exact allowlist for `example.com`. Each job gets a new Node sandbox. When it requests a page, that worker launches Chromium with its native sandbox enabled and a fresh context. No remote debugging port is exposed.

### Submit from Node

Run [producer.mjs](../examples/node/producer.mjs) on the app server, or use the code below in your app.

```sh
node dist/cli.js workers --queue browser
node examples/node/producer.mjs request-42
```

```js
import { Queue } from 'blood-pool/producer';

const queue = new Queue('browser');
const job = await queue.add('title', { url: 'https://example.com/' }, {
  idempotencyKey: 'request-42', maxAttempts: 3
});
console.log(job.id);
console.log(await job.waitUntilFinished()); // { title: 'Example Domain' }
```

Supply a stable request ID for retries of the same submission and a new one for new work. If your HTTP request should return immediately, save `job.id` and check `await queue.getJob(id)` later. A timeout only cancels your wait. Jobs may continue to run.

## Write a processor

For small functions, inline the processor. It runs in a separate process, so variables captured from your application are unavailable. Put imported dependencies in a module with a default export, as in the [TypeScript example](../examples/node/title.ts).

```js
import { Worker } from 'blood-pool';

const worker = new Worker('browser', async (job, ctx) => {
  return ctx.step('read title', async () => {
    const page = await ctx.browser.newPage();
    try {
      await page.goto(job.data.url);
      return { title: await page.title() };
    } finally {
      await page.close();
    }
  });
}, {
  concurrency: 2, memory: '256MB', timeoutMs: 60000,
  browser: { allowHosts: ['example.com'] }
});
await worker.ready();
process.once('SIGTERM', () => worker.close());
```

- **Deployment.** Use only operator-controlled source and dependencies. esbuild follows static JS, TS, npm and JSON imports. Imported files, including secrets, can end up inside the bundle. Native add-ons, runtime asset files and computed imports need separate packaging. The queue carries data, never worker code. For incompatible deployments use a new queue name and drain the old one.
- **Scheduling.** Each worker claims jobs for its queue from PostgreSQL. `job.name` selects a task inside the processor. There is no host affinity or automatic provisioning. `queue.workers()` and `GET /v1/workers?queue=browser` show host, ID, activity and capacity. Heartbeats run every four seconds. Workers unseen for 15 seconds disappear from the list. Job ownership follows the database lease, independently of the list.
- **Lifecycle.** Await `worker.ready()` for startup errors. `await worker.close()` stops new claims and drains active work. `close({force:true})` requests immediate shutdown and releases interrupted claims. Set `workRoot` to retain attempt logs on the worker. A killed worker can leave temporary files. Use your host’s temporary-file cleanup policy.
- **Resources.** The default is one slot, a 30-second lease, a 60-second adapter timeout, 256 MiB and 32 processes. Set `concurrency`, `leaseSeconds`, `timeoutMs`, `memory` (bytes or e.g. `'512MB'`), `cpuMs` and `pids` on the worker. Give heartbeats ample time for database round trips. `sandbox` and `durable` are always on.
- **Connections.** Queue defaults to `BP_API_URL` or loopback port 8080. Use `{apiUrl, headers}` for a private gateway. Alternatively pass a migrated `{pool}` to either class. The caller closes a supplied pool. Use a single shared pool in one process for PGlite. For separate processes use PostgreSQL.
- **Results.** A handler receives `{id, name, data, attempt}` and returns JSON. `job.waitUntilFinished({timeoutMs, pollIntervalMs, signal})` polls for 60 seconds by default. It throws `JobStateError` for failed, cancelled or held jobs. Inspect `job.getRecord()` or `job.getState()`. A held job requires [operator review](operations.md#the-held-state).

## What survives a crash?

Await each `ctx.step(name, fn)` sequentially and keep names and order stable. On retry the processor starts again. Completed callbacks return their saved JSON and the final result is also checkpointed. An interrupted step may run again. Code outside checkpoints runs on replay. Keep browser interactions that depend on one live page together in one step. Save plain data, never a page or a browser handle.

For a write, configure a destination driver on the worker, for example `drivers: new Map([['mail', createHttpDriver({id:'mail', url, queryUrl})]])`. Import `createHttpDriver` from `blood-pool`. Call `await ctx.effect('mail', request, 'send-report')` as its own checkpoint outside any step. This uses the [receipt and hold protocol](adapters.md#when-the-runtime-resends). A browser click or an arbitrary network call cannot inherit those guarantees.

## Native Playwright

Use a dedicated queue for trusted, operator-controlled handlers and inputs. Set the mode on the worker. Producers cannot enable it in a job. The handler gets a [Playwright Browser](https://playwright.dev/docs/api/class-browser) through Playwright's own connection protocol. There is no Blood Pool method list between you and its pages, contexts, locators, routing, events, tracing or downloads.

```js
import { Worker } from 'blood-pool';

const worker = new Worker('forms', async (job, ctx) => {
  return ctx.step('save draft', async () => {
    const page = await ctx.browser.newPage();
    await page.goto('https://app.example.org/drafts/new');
    await page.getByLabel('Title').fill(job.data.title);
    await page.getByRole('button', { name: 'Save' }).click();
    return page.getByRole('status').innerText();
  });
}, { browser: { mode: 'playwright', trusted: true } });

await worker.ready();
```

Replace the example URL and selectors with your application. For a working self-contained example, use `npm run demo:playwright`. The [demo](../examples/node/playwright.mjs) runs offline with PGlite. For handler modules, import the `PlaywrightProcessor<Data, Result>` type from `blood-pool`. Use `PlaywrightWorkerOptions` for separately typed options.

- **Engines.** The default is Chromium at `/usr/bin/chromium`. Set `browser.executablePath` or use `engine: 'firefox'` or `'webkit'` with the corresponding Playwright binaries and OS dependencies installed. The demo reads `BROWSER_ENGINE` and `BROWSER_PATH`. Use matching [Playwright browser versions](https://playwright.dev/docs/browsers).
- **Lifecycle.** By default each attempt gets a fresh [browser server](https://playwright.dev/docs/api/class-browsertype#browser-type-launch-server). The worker owns launch and teardown. Pass supported server options through `browser.launchOptions`. Blood Pool controls the endpoint and process environment and enables Chromium's native sandbox. A connected browser follows Playwright's remote API semantics. Persistent-profile launch and the Playwright Test runner are separate workflows.
- **Files.** Use paths under `/work` for client output. Use `download.saveAs()` for remote downloads. Workspaces are temporary unless the worker has a retained `workRoot`. Store large artifacts outside job results. Avoid committing cookies, traces or credentials to logs or job history.
- **Network.** Native Playwright can reach the browser host's network. The restricted browser's `allowHosts`, `maxPages` and `timeoutMs` options are rejected. Use Playwright context timeouts and separate host-level controls. Never pass untrusted URLs or arbitrary scripts into this worker.
- **Replay.** By default the worker writes a durable marker before handing over the Playwright connection. If the attempt then fails, or another worker takes over without a final result, Blood Pool fails the job without running the handler again. This is conservative even when no click occurred. Check the destination before submitting a new request. A saved final result can still complete on takeover. Keep the event history until the job is terminal.
- **Safe retries.** For repeatable work set `browser.allowReplay: true` on every worker for that queue. Completed checkpoints can be reused and unfinished steps can run again in a fresh browser. Neither a live tab nor a website's transaction is checkpointed. An idempotency key on the queue deduplicates submissions only. For irreversible effects, prefer the receipt protocol or enforce idempotency at the destination.

## Live Chromium handoff

If a worker dies after filling a form, its replacement can resume on the **same tab**. Keep Chromium on an independent host. Workers connect through a private Unix socket and PostgreSQL determines which worker may control the job. A trusted browser host owns one Chromium process per active job. Place it in a separate failure domain from the workers.

```sh
npm run demo:handoff
```

This [local demo](../examples/node/live.mjs) uses PGlite and deliberately fails the first attempt after a checkpoint. The second attempt reads the unsaved input and JavaScript value without navigating again. The expected result includes `samePage: true`. The [two-server test](../bench/handoff/README.md) also killed a worker process.

### Separate servers

Use the same migrated PostgreSQL database on the browser host and worker machines. Use the same dedicated queue name and browser policy everywhere. The commands below run from a built checkout.

1. On the browser host, start one long-running process as a regular user with Chromium installed.

```sh
install -d -m 700 "$HOME/.bp-live"
export BP_SESSION_SOCKET="$HOME/.bp-live/host.sock"
node examples/node/live.mjs host
```

2. On each Linux worker, forward the private socket to that same host through authenticated SSH or an equivalent private transport. Replace the remote login and path. Keep the tunnel running.

```sh
install -d -m 700 "$HOME/.bp-live"
export BP_SESSION_SOCKET="$HOME/.bp-live/worker.sock"
ssh -N -o ExitOnForwardFailure=yes -L "$BP_SESSION_SOCKET:/home/browser/.bp-live/host.sock" browser@browser-host
```

3. In another shell with the same `BP_SESSION_SOCKET` and `DATABASE_URL`, run `node examples/node/live.mjs worker`. On the application server run `node examples/node/live.mjs submit`. This demo submits through the database directly. A normal HTTP producer can still use `Queue.add()`.

### Use in your app

On the browser host, call `await startBrowserHost({ pool, queue, socketPath })` from `blood-pool`. The caller owns the migrated pool. On shutdown, call `await host.close()` before `await pool.end()`. A worker needs the forwarded socket and no local Chromium installation.

```js
import { Worker } from 'blood-pool';

if (!process.env.BP_SESSION_SOCKET) throw new Error('Set BP_SESSION_SOCKET');
const worker = new Worker('drafts', async (job, ctx) => {
  const page = ctx.browser.contexts()[0].pages()[0];
  await ctx.step('prepare', async () => {
    await page.setContent('<input id="draft">');
    await page.fill('#draft', job.data.text);
    return true;
  });
  return ctx.step('read', () => page.inputValue('#draft'));
}, {
  browser: {
    mode: 'playwright', trusted: true, allowReplay: true,
    sessionSocket: process.env.BP_SESSION_SOCKET,
  },
});
await worker.ready();
```

- **Use the existing tab.** `newPage()` opens a different tab. The default Chromium context remains on the host. Reacquire page and locator objects after takeover. Private contexts, client event listeners and job process memory are outside this guarantee.
- **Trust and access.** The socket grants privileged browser control. Use a private directory owned by the service account, protect both ends of the tunnel, and never publish the debugging port. Dedicate the browser host to trusted workloads. Chromium has that host's network access. Browser memory and CPU are outside worker limits.
- **Recovery.** The host checks queue, owner, generation and remaining database lease before attachment. A newer generation disconnects the old controller. A watchdog rechecks ownership and expires the connection if renewal stops. A page may still run scripts while detached. Already issued requests may complete. Replay is explicit because an unfinished action can repeat. Use only repeatable work or destination-level idempotency.
- **Lifetime.** `maxSessions` defaults to 4 and `idleTimeoutMs` to 120000. Set the latter above your lease and expected reconnect delay. Size the host for all attached and idle sessions. Terminal jobs and expired idle sessions are cleaned up. Preserve `bp_events` while jobs are live. If the host dies or the session expires, a worker cannot recreate the original page and the job can exhaust its attempts. No automatic fallback to a new tab.
- **Scope.** This mode uses [Playwright's Chromium CDP connection](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp), which has lower fidelity than its native protocol. Firefox and WebKit still use fresh per-attempt browsers. Moving the running browser host itself requires infrastructure support such as [VM live migration](../bench/handoff/README.md).

## Browser host failover

Use this mode for **replay-safe jobs** when a new browser can rebuild the application from saved data. Keep the original `sessionSocket` configuration for work that requires the exact live tab. It still fails closed if that browser disappears.

```sh
npm run demo:failover
```

The [local demo](../examples/node/failover.mjs) starts two browser services, checkpoints a draft in PGlite and closes the primary. The [integration test](../src/node/__tests__/failover.test.ts) kills a separate host process without cleanup. The [two-server trial](../bench/handoff/README.md#sudden-browser-host-failure) kills the browser service and Chromium together.

### Configure both ends

1. Use a separate PostgreSQL service that survives either browser host. Deploy two or more Chromium hosts on separate machines. On each, run `await startBrowserHost({ pool, queue: 'drafts', socketPath, recovery: 'checkpoint' })` with its own private socket.
2. On each worker, [forward the private sockets](#separate-servers) from the hosts to distinct local paths. Use the same ordered list for this queue on every worker. Do not mix strict and checkpoint policies or run older workers on that queue.
3. Submit jobs with at least two attempts. A failure consumes retry budget. Allow enough time for a replacement browser to start and for the application to reconnect.

```js
import { Worker } from 'blood-pool';

const worker = new Worker('drafts', async (job, ctx) => {
  const page = ctx.browser.contexts()[0].pages()[0];
  const draft = await ctx.step('read draft', async () => {
    await page.goto('https://app.example.org/draft');
    return { title: await page.getByLabel('Title').inputValue() };
  });

  // This runs again on retry. Rebuild only missing, safe application state.
  if (page.url() === 'about:blank') {
    await page.goto('https://app.example.org/draft');
    await page.getByLabel('Title').fill(draft.title);
  }
  return { title: await page.getByLabel('Title').inputValue(), session: ctx.browserSession };
}, {
  browser: {
    mode: 'playwright', trusted: true, allowReplay: true,
    sessionSockets: ['/run/private/primary.sock', '/run/private/standby.sock'],
    sessionProbeTimeoutMs: 1000, // first reply per host
    sessionTimeoutMs: 30000,    // one budget for all hosts and launches
  },
});
await worker.ready();
```

**Tuning failover** · Both values above are defaults in milliseconds. Upgrade hosts first so that cold launches can signal startup. Set the first response deadline above your measured high-percentile tunnel and database round trip, including transient load. A slow reachable host can otherwise be skipped. The worker gives each launch a share of the remaining budget and skips silent hosts on the second pass. A rejected lease or malformed grant stops the attempt. With a single strict socket, only the total timeout applies. These deadlines end when the worker has a local socket. Job retry backoff, Playwright connection and restoring the page take additional time.

**What happens on retry** · A worker checks for a surviving tab on every configured host before requesting a new one. If none answers, it tries hosts in order. PostgreSQL serializes the binding on the job row and rejects another grant for the same or an older generation. Each grant adds a `live_browser` event. Preserve the event history until the job ends.

| `ctx.browserSession` | Meaning |
| --- | --- |
| `created` | First browser binding for this job. |
| `resumed` | Reconnected to the same Chromium process. Check the page before acting. |
| `recovered` | A new browser replaced a missing one. Your handler restores the application from completed steps. |

A browser disconnect normally fails the pending Playwright call. Let that failure propagate so the worker can retry. Local code that never contacts the browser again may continue. This is job recovery, not a transparent retry of individual browser methods. No cookies, credentials, JavaScript heap or form fields are automatically copied. Save only the minimum JSON required. Treat step outputs as database records visible to operators. Reauthenticate through trusted application mechanisms.

### Deploying across failure domains

**Drain older browser hosts before enabling replacement.** All checkpoint hosts must enforce the same two-second limit on forwarding authority. Point them at the PostgreSQL writer. Stale read replicas cannot safely authorize a controller. Keep the complete authorization round trip, including pool wait, below two seconds. Monitor pool saturation, authentication failures and unexpected disconnects. If you supply your own pool, install an idle connection error handler.

A checkpoint host checks ownership repeatedly and closes both directions of the browser connection when its last grant expires. Delayed replies cannot revive it. Before exposing a replacement, another host waits two seconds from observing the new owner, overlapping Chromium startup. The job lease itself is unchanged. Allow for this delay in the attachment budget. Binding transactions set a local PostgreSQL idle timeout of at most two seconds so a lost response after acquiring the job lock cannot leave that transaction idle indefinitely.

The [partition tests](../src/node/__tests__/partition.test.ts) block PostgreSQL replies while the TCP connection stays open, release the job before its 60-second lease expires, then deliver stale replies. The original controller disconnects before the replacement grant. On rejoin the worker resumes the replacement. A second test interrupts a row-lock grant and checks that PostgreSQL releases the lock.

The [worker-crash test](../src/node/__tests__/continuity.test.ts) keeps the browser service alive. The site sees one login, one page load and one WebSocket upgrade. Two of its four challenges arrive between worker processes. Killing the browser service itself still requires application recovery. The [VM network trials](../bench/replication/online/) run independently of the SDK.

**Partitions and writes** · An unreachable host may still be running. Losing a lease prevents it from committing Blood Pool results, but cannot undo a submitted form or prevent a detached page from issuing requests. Use this mode only for safe replays. For irreversible actions use destination-side idempotency, the [receipt protocol](adapters.md#when-the-runtime-resends), or operator reconciliation. Keep this feature off when these guarantees are unavailable.

### Recover a browser write

Use `ctx.browserWrite` as a top-level checkpoint for a destination you control or whose receipt semantics you have verified. Keep a stable operation name, destination, account and payload across retries. Establish the session again on a new browser, then check the account and cart before calling this helper. Never put passwords or cookies in job data, logs or step results.

```js
// Inside a replay-safe Playwright processor, after signing in.
const page = ctx.browser.contexts()[0].pages()[0];
return ctx.browserWrite('place-order', {
  async submit(reference) {
    await page.goto('https://shop.example.org/checkout');
    await page.fill('[name=reference]', reference);
    await page.getByRole('button', { name: 'Place order' }).click();
    return page.locator('output').innerText();
  },
  async lookup(reference) {
    const reply = await page.goto('https://shop.example.org/orders/' + encodeURIComponent(reference));
    if (reply?.status() === 404) return null;
    if (!reply?.ok()) throw new Error('Receipt lookup failed');
    return page.locator('output').innerText();
  },
});
```

The first checkpoint saves a reference derived from job ID, checkpoint position and name. The next saves `{via, receipt}` as JSON. If the outcome is uncertain, the next attempt calls `lookup` first, even if the initial worker died before sending anything. A lookup error prevents submission. A confirmed receipt returns `via: 'lookup'`. A submission returns `via: 'post'`.

A missing receipt must return `null`. By default the attempt fails and later retries only look up the receipt. Once the retry budget is exhausted the job is **failed**. Inspect the saved intent and reconcile with the site before creating another job. A new job gets a new reference. This helper does not create a held `ctx.effect` record. Enable `destinationDeduplicates: true` only if the site atomically enforces uniqueness of the exact submitted reference for the entire retry window. A successful lookup must verify the intended order. A new tab, ordinary button click or queue deduplication alone provides no such protection.

The [integration tests](../src/node/__tests__/online-failover.test.ts) use a local HTTP checkout and real Chromium. Each run kills the primary browser service after PostgreSQL commits an order, before any HTTP response. The standby signs into the same test cart with a new cookie. One path returns a receipt after one POST. A stale lookup on a deduplicating destination requires two POSTs but records one order. With no deduplication the worker declines a second POST and exhausts its two attempts. All three paths check the destination ledger. This fixture tests application recovery, separate from live VM migration or retaining a third-party login.

## Browser boundaries

The following restrictions apply to the default broker. Browser access is opt-in. Without `browser`, page requests are rejected. With `browser: {}`, use `page.setContent(html)` for offline static HTML with JavaScript disabled. With `allowHosts`, use `page.goto(url)`. The worker proxies HTTPS GETs to exact public hostnames on port 443, including page resources. Redirects, cookie forwarding, arbitrary JavaScript evaluation, browser automation of writes and WebSockets are outside this interface. Await each browser command in order. Use `title()`, `textContent(css)` and `close()`. The default is four total pages per attempt and a 15-second browser operation timeout.

The adapter has a separate HTTP allowlist for `ctx.fetch` via the `egress` worker option. Chromium is a **separate host-side process** outside the adapter’s bubblewrap sandbox and resource limits. Give browser workers their own OS resource and network controls. Do not mix mutually hostile tenants. See [security limits](security.md).

## Verification

The Linux suite includes a [worker handoff test](../src/node/__tests__/worker.test.ts). To include Chromium tests, set `BP_TEST_CHROMIUM=/usr/bin/chromium` and optionally `BP_TEST_BROWSER_HTTPS=https://example.com/` before `npm test`. Use a disposable PostgreSQL database. The live check needs outbound HTTPS.

On December 30, 2026, the installed Node SDK also ran on two separate Linux VMs with Node 22.23.5, Chromium 154 and a shared PostgreSQL 17 database. After the first worker saved a page title, we killed it. A replacement on the other VM reused that title and read a second fixture in a fresh browser. PostgreSQL recorded an expired lease and a completed second attempt. The replacement used a 60-second lease over a high-latency private connection. An earlier trial with an eight-second lease required four attempts, including a final acknowledgement of the saved result. These were functional tests with offline fixtures. A separate two-worker test on one VM used the live HTTPS example.
