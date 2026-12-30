# Operating Blood Pool

How to run the runtime, what each process does, and what to do when a job stops. Everything here is
what the code in `src/` does; where a behaviour was checked by running it, see
[Verification status](#verification-status).

- [Local setup](#local-setup)
- [Processes](#processes)
- [Schema migration](#schema-migration)
- [Submitting and reading jobs](#submitting-and-reading-jobs)
- [Admission limits](#admission-limits)
- [The held state](#the-held-state)
- [The sweeper](#the-sweeper)
- [When a worker dies](#when-a-worker-dies)
- [Diagnosing a job](#diagnosing-a-job)
- [Health, exit codes and error codes](#health-exit-codes-and-error-codes)
- [Verification status](#verification-status)

## Local setup

Run `npm ci` and `npm run build` with Node.js 22.6+ in a source checkout. In this guide, `bp` means `node dist/cli.js`.

| I want to… | Run | Storage |
| --- | --- | --- |
| See a lost webhook reply recovered | `npm run try` | Temporary in-memory PGlite |
| Use the queue from my Node app | `openLocalQueue('./.blood-pool')` | Local PGlite directory |
| Run a sandboxed worker and API together | `npm run local` | Local PGlite directory |
| Run separate API and worker processes | [Start both services](#run-persistent-jobs) | PostgreSQL 14+ |

### Embedded queue

Save this as `example.mjs` in the project root and run `node example.mjs`. It runs trusted code in the calling process. No sandbox or background worker starts. Your code claims and completes each job.

```js
import { openLocalQueue } from './dist/local.js';

const queue = await openLocalQueue('./.blood-pool');
try {
  const { job } = await queue.jobs.submit({
    adapter: 'count', submission_key: 'report-42', payload: { words: ['one', 'two'] },
  });
  const claim = await queue.jobs.claim('my-worker', 30, { adapters: ['count'] });
  if (claim) {
    const result = await queue.jobs.complete(claim, { count: claim.job.payload.words.length });
    if (!result.ok) throw new Error('Lost the lease');
  }
  console.log(await queue.jobs.getJob(job.job_id));
} finally {
  await queue.close();
}
```

Omit the directory for a fresh in-memory queue that disappears on close. A disk directory must be new, empty or created by Blood Pool. Reopening it restores jobs, steps and receipts. Each database has one session. Run **one owner per directory** on a local filesystem. Never share it across containers, hosts or network mounts. Keep it outside directories visible to adapters. Close the queue before switching processes.

After an abrupt exit on macOS, a `.bp-lock` file may remain. Check the PID in that file and verify the owner has exited before removing the lock. Use server PostgreSQL for independent workers, high availability or recovery requirements beyond the [tested scenarios](../bench/embedded/README.md).

### Local worker

On a [Linux sandbox host](#linux-sandbox), run `npm run local`. On a configured [Apple Silicon VM host](#offline-vm), set `BP_OLOSTEP_BIN` first. This command starts the loopback API and worker with one PGlite database. It ignores `DATABASE_URL` and `BP_API_HOST`. The default directory is `.blood-pool` under the current working directory. To change it, use `npm run local -- --dir ./my-queue`. The schema is applied at startup. Stop with Ctrl+C.

With the default example adapters, open a second terminal in the checkout and run

```sh
node dist/cli.js submit --adapter size --payload '{"message":"hello"}' --idempotency-key size-1
node dist/cli.js list
```

The `size` job counts bytes in one line of JSON. Use `node dist/cli.js status <job-id>` to see `{"bytes":20}`. To run your own jobs, set `BP_ADAPTERS_DIR` and any destination URLs before starting the worker. The API has no authentication. Only use it on a trusted machine.

### Server PostgreSQL

Use a development PostgreSQL 14+ database owned by your role. Replace the sample URL with your own. The full sandbox demo (`npm run demo`) also works without `DATABASE_URL`, using in-memory PGlite. The separate `bp api`, `bp worker` and `bp migrate` commands always require a PostgreSQL server.

### Linux sandbox

Run as a regular user with bubblewrap, systemd user scopes and cgroup v2. The sandbox demo starts its own loopback receiver, runs the echo adapter and checks that two identical submissions produce one delivery. With a server it creates and drops a random schema. Both modes remove their temporary work directory.

```sh
export DATABASE_URL='postgres://bp:bp@127.0.0.1:5432/bp_dev'
npm run demo
```

For a persistent worker, point the two bundled adapters at your own receiving endpoints. Replace these example addresses. Configure query support and deduplication only when the destination honors them.

```sh
export BP_DESTINATION_ECHO_URL='http://127.0.0.1:9000/echo'
export BP_DESTINATION_REPORT_URL='http://127.0.0.1:9000/report'
```

### Offline VM

On Apple Silicon, install the [Olostep CLI](https://github.com/olostep-api/blood-sandbox) and verify its base guest. Set `DATABASE_URL` as above. The [example offline command](adapters.md#offline-vm-commands) takes JSON input and returns a byte count. This mode requires a reviewed command and has no SDK socket.

```sh
export BP_OLOSTEP_BIN="$(command -v blood-sandbox)"
export BP_ADAPTERS_DIR="$PWD/examples/offline"
export BP_CONCURRENCY=1
npm run demo
```

### Run persistent jobs

For an existing installation, [read the upgrade steps](#schema-migration) first. Use the same settings in each terminal. The API has no built-in authentication or TLS. Keep it on loopback or behind an authenticated proxy.

1. Run `npm run migrate` once and start `npm run api`.
2. In another terminal, start `npm run worker`.
3. In a third terminal, run `node dist/cli.js capabilities`, then submit one job.

```sh
node dist/cli.js submit --adapter echo --payload '{"message":"hello"}' --idempotency-key hello-1
```

For the VM, use `--adapter size` instead. The byte count is 20 for the compact JSON plus its newline. Inspect the returned job ID with `node dist/cli.js status <job-id> --include steps,effects,events`.

## Processes

For the Node SDK, run [the producer and worker walkthrough](node.md). Inspect active workers with `bp workers [--queue name] [--json]`. Use `bp api --node` to serve Node SDK queues without requiring adapter manifests on the API host.

### `bp api` (`npm run api`)

Serves the operator HTTP API on `BP_API_PORT` (default 8080) and nothing else. It creates a job
store, an effect store and a sandbox — the sandbox only to answer `GET /v1/capabilities` — and
passes the **effect store** to `createApiServer` (`src/cli.ts`, `api`). It never claims a job, never
runs an adapter and never dispatches an effect: it reads jobs, steps, effects and events, and records
operator decisions.

At startup it reads the environment, loads every manifest in `BP_ADAPTERS_DIR` and builds the
destination drivers. A manifest that names a destination without a `BP_DESTINATION_<ID>_URL`
variable is a startup error:

```
error: adapter "report" names destination "report" but BP_DESTINATION_REPORT_URL is not set; set
BP_DESTINATION_REPORT_URL to the destination endpoint before starting
```

The default bind address is `127.0.0.1`. Use `BP_API_HOST` only behind access controls. There is no built-in authentication or TLS. A caller can approve a resend, so restrict access to operators.

`SIGTERM` or `SIGINT` closes the server; a stop that hangs is forced after 10 seconds.

### `bp worker` (`npm run worker`)

Claims jobs, decides admission, launches each adapter in the sandbox, renews leases, performs
effects and ends attempts. It loads the composition root from `dist/index.js` (`src/cli.ts`,
`worker`), and once the runtime has started it prints
`bp worker started (concurrency N, adapters <BP_ADAPTERS_DIR>)` and runs until `SIGTERM` or
`SIGINT`.

For offline guests see [the command contract](adapters.md#offline-vm-commands). What the Linux SDK worker does at startup (`src/worker.ts`):

1. reads the environment (`src/api/config.ts`);
2. loads every `manifest.json` under `BP_ADAPTERS_DIR`, resolving bare program names and relative
   script paths against the package root, then validating each manifest — a duplicate adapter name
   or a destination with no driver is a startup error;
3. creates `BP_WORK_ROOT` with mode `0700`;
4. probes the sandbox and logs `sandbox capabilities {...}`;
5. starts two loops: the claim/admission loop and the sweep loop.

An SDK attempt gets a private control socket. An [offline VM command](adapters.md#offline-vm-commands) instead returns one JSON value to the host. Both renew their claim every third of the lease. The worker completes, fails or releases attempts it still owns. The effect engine holds the job when the outcome is uncertain, and the worker stops the adapter.

| Adapter exit | What the worker does |
| --- | --- |
| `0` | `store.complete` with the last completed step's output, or `null`. |
| non-zero, `timedOut` or `oom` | `store.fail` with `adapter exit N`, `adapter timeout`, `adapter out of memory (oom)` or `adapter signal S`; retried while `attempt < max_attempts`. |
| `2` (an effect outcome came back `unknown`) | The effect engine already parked the job. The SDK worker makes no subsequent terminal write. |
| the adapter never launched | `store.fail` with `adapter launch failed: <error>`. |
| SDK adapter `9` and not timed out or OOM | nothing: the attempt lost the claim and must not write. |
| the claim was lost during the attempt | nothing; the adapter is killed with `SIGKILL` 150 ms after the loss is detected. |
| launch refused for a missing boundary | an admission decline with `isolation_unavailable`. |
| the limits could not be read | `store.release` with reason `admission measurement failed`. |
| shutdown | `store.release` with reason `worker shutdown`. |

### Environment

Read by `bp api` and `bp worker`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | none | Required by `createPool`; without it the process fails with `DATABASE_URL is not set`. |
| `BP_OLOSTEP_BIN` | unset | Select the offline VM backend with the absolute path to the verified CLI. Use a separate adapter directory. |
| `BP_API_HOST` | `127.0.0.1` | Bind address of the operator API. |
| `BP_ADAPTERS_DIR` | `<package root>/adapters` | Adapter directories, each with a `manifest.json`. |
| `BP_WORK_ROOT` | `<tmpdir>/bp-work` | Parent of the per-attempt work directories. |
| `BP_CONCURRENCY` | `4` | Attempts run at once by this worker. Integer ≥ 1. |
| `BP_LEASE_SECONDS` | `30` | Lease length. Also sets the heartbeat interval and the sweep interval. Integer ≥ 1. |
| `BP_ALLOW_DEGRADED_ISOLATION` | off | `1` or `true` waives the `pid` boundary for `untrusted` adapters, and only that boundary. |
| `BP_API_PORT` | `8080` | API port. |
| `BP_POOL_MAX` | `10` | Postgres pool size (`src/db/pool.ts`). |
| `BP_PREPARED` | off | Set to `1` to reuse named claim and completion statements on compatible PostgreSQL sessions. |
| `BP_NAME` | `blood-pool` | Postgres `application_name`. |
| `BP_DESTINATION_<ID>_URL` | none | `POST` endpoint of destination `<ID>`. Required for every destination a manifest names. |
| `BP_DESTINATION_<ID>_QUERY_URL` | none | `GET ?key=<effect key>` lookup. Without it the driver reports `query: false`. |
| `BP_DESTINATION_<ID>_DEDUPE` | off | `1` or `true` declares that the receiver deduplicates on `Idempotency-Key`. |

`<ID>` is the destination id uppercased with every character outside `[A-Za-z0-9]` replaced by `_`.
The client subcommands (`submit`, `status`, `list`, `steps`, `effects`, `events`, `resolve`,
`capabilities`) read `BP_API_URL`, default `http://127.0.0.1:8080`.

## Schema migration

```bash
npm run migrate          # node dist/db/migrate.js  -> "schema version 3"
bp migrate               # same, through the CLI
bp migrate --json        # {"schema_version": 3}
```

Drain and stop old workers before running the migration. Schema 3 adds the worker registry and an index for active claims. Run the migration before starting the new workers. Schema 2 added `bp_effects.resend_authorized` with a default of false. Existing intent records do not inherit any permission from old attempt counts. Inspect unresolved effects after the upgrade. Start all workers on the new version together.

`src/db/schema.sql` is idempotent and runs in one transaction. The version is stored in `bp_schema_version`. There is no down migration.

The schema creates `bp_jobs`, `bp_steps`, `bp_effects`, `bp_attempts`, `bp_artifacts`, `bp_events`,
`bp_limits` and `bp_schema_version`.

## Submitting and reading jobs

```bash
bp submit --adapter echo --payload '{"message":"hello"}' [--tenant t] [--idempotency-key k] [--priority n]
bp status <job-id> [--include steps,effects,events]
bp list [--tenant t] [--state s] [--adapter a] [--limit n]
bp steps <job-id> | bp effects <job-id> | bp events <job-id>
```

`POST /v1/jobs` accepts `adapter` (required), `payload` (required, any JSON value), `tenant`,
`priority`, `max_attempts` (default 5, minimum 1), `run_after`, `deadline` and `code_version`.
`bp submit` exposes only `adapter`, `payload`, `tenant`, `priority` and `idempotency-key`; the other
fields need the HTTP route. An `Idempotency-Key` header becomes `submission_key`.

| Answer | Meaning |
| --- | --- |
| 201 `created job <id> (state pending, adapter …)` | A new job. |
| 200 `duplicate job <id> …` | Same `(tenant, submission_key)` and the same payload digest. |
| 409 `the submission key already exists with a different payload` | Same key, different payload. `bp submit` exits 1. |

`GET /v1/jobs` filters by `tenant`, `state` (repeatable), `adapter`, `limit` and `before`; the store
returns the newest 100 jobs unless `limit` says otherwise. `GET /v1/jobs/:id` takes
`include=steps,effects,events`. `bp events` shows the most recent 1000 events of a job, oldest
first.

### HTTP routes

| Route | Purpose |
| --- | --- |
| `POST /v1/jobs` | Submit a job. `Idempotency-Key` becomes `submission_key`. 201 created, 200 duplicate, 409 same key with a different payload. |
| `GET /v1/jobs/:id?include=steps,effects,events` | One job with the requested sections. |
| `GET /v1/jobs` | Filter by `tenant`, `state` (repeatable), `adapter`, `limit`, `before`. |
| `POST /v1/effects/:key/resolve` | Operator decision: `confirm`, `resend` or `abandon`. |
| `GET /v1/capabilities` | Sandbox probe of this host. |
| `GET /v1/workers?queue=browser` | Recently seen workers and their active claims. Omit the filter for all queues. |
| `GET /v1/health` | `{ status, jobs_running, held_effects }`. |

Request bodies over 1 MiB are answered `413`. The API has no authentication and no TLS: keep it on
a trusted network or behind a proxy that provides both. It never claims or runs a job; it reads jobs
and effects and records operator decisions (`src/api/server.ts`).

## Admission limits

`bp_limits` holds one row per scope. There is no CLI command and no API route for it; insert and
update rows with SQL.

```sql
insert into bp_limits (scope, max_running) values ('tenant:acme', 4)
  on conflict (scope) do update set max_running = excluded.max_running, updated_at = now();
```

| `scope` | Applies to | Decline reason |
| --- | --- | --- |
| `global` | every running job | `worker_capacity` (the contract has no reason of its own for the global ceiling) |
| `tenant:<id>` | running jobs of that tenant | `tenant_concurrency` |
| `service:<destination id>` | running jobs that already declared an effect on that destination | `service_concurrency` |

Columns: `max_running` (concurrent jobs), `max_cpu_ms` and `max_memory_bytes` (budgets; `null` means
no limit). A scope with no row is not limited.

`Admission.measure` reads the limits and the running counts in one statement, so they come from the
same snapshot. `Admission.decide` is pure and checks in a fixed order:

1. **isolation** — the boundaries the manifest's `trust` requires must all be reported `true`;
   `untrusted` needs `filesystem`, `network`, `egress_allowlist`, `cgroup_memory`, `cgroup_pids`,
   plus `pid` unless `allowDegradedIsolation` is set. Missing boundaries decline with
   `isolation_unavailable` and a detail listing them.
2. **budget** — for every scope that has a row, `max_cpu_ms` and `max_memory_bytes` are compared with
   what the candidate needs: `cpu_ms` from `resources.cpu_ms`, else `resources.timeout_ms`, else 0;
   `memory_bytes` from `resources.memory_bytes`, else 512 MiB. A budget of 0 or less, or a need above
   the budget, declines with `budget_exhausted`.
3. **worker capacity** — `concurrency - attempts running in this worker` must be above 0, otherwise
   `worker_capacity`.
4. **concurrency** — `max_running` per scope, in the order global, tenant, service; the reason is the
   one in the table above.

What a decline does to a job:

- an `admission_declined` event is written with `reason`, `detail`, `backoff_ms` and `generation`;
- the attempt is **released**, not failed: the job goes back to `pending`, `attempts` is restored to
  its value before the claim, and `run_after` is set to `now()`, so the decline does not consume the
  retry budget and the job stays immediately eligible;
- the worker backs off for that adapter: 250 ms, doubling per decline up to 4000 ms, cleared when an
  attempt of that adapter completes. The backoff is per worker process, not stored.

A declined job is never lost; it waits for capacity. A job whose adapter keeps being declined shows
a growing `admission_declined` event list and `attempts: 0` in `bp status`.

## The held state

An effect whose outcome cannot be classified leaves the effect row in state `unknown` and the job in
state `held`. A held job is not claimed, is not swept, and is never completed or failed by a worker.
It is a correct outcome that needs an operator decision, not an automatic recovery.

A final failure or expired last attempt with an outstanding intent may mean the receiver accepted a request. The store converts such intents to `unknown` and parks the job in `held` in the same statement. Check the destination before deciding.

### How a job gets there

The engine records the intent row first, then dispatches (`src/effects/engine.ts`):

1. `beginEffect` — fenced insert of the effect row in state `intent`, plus an `effect_intent` event.
2. State shortcuts, with no dispatch: `confirmed` returns the stored receipt, `abandoned` returns
   `failed: abandoned by operator`, `failed` returns the recorded error.
3. If the key already existed (`created === false`):
   - a driver that **cannot query** returns `unknown: prior dispatch cannot be queried` — nothing is
     sent;
   - otherwise the driver is asked first. `found` confirms the effect without sending;
   - after a miss, the receiver must deduplicate or this declaration must have consumed an explicit single-use resend grant. Otherwise the engine holds the job.
4. The driver sends once. A 2xx confirms the effect. The HTTP driver treats the deterministic
   refusals listed in [http.ts](../src/effects/drivers/http.ts) as final. A timeout, lost reply,
   ambiguous status or thrown send triggers one read-only lookup if supported and still active.
   A positive lookup confirms the effect under the current lease. A miss or lookup error leaves
   the job on hold with the original error. This check never sends again. Each HTTP exchange
   has its own timeout (30 seconds by default), so budget for both calls and, on replay, a
   possible pre-send lookup.
5. A recorded outcome never un-confirms an effect: on a row that is already `confirmed` or
   `abandoned`, `recordAttempt` counts the attempt and stores `last_error`, and leaves the state and
   the receipt alone.

A missed lookup cannot exclude a request still in flight. Only approve `resend` after verifying the prior dispatch cannot still be applied. Exactly one new declaration consumes the approval before lookup. A crash can therefore require another decision. Without a working query endpoint, a replay returns to hold even after authorization.

### Reading a held job

```bash
bp status <job-id> --include effects,events
bp effects <job-id>
```

| Column or event | What it tells you |
| --- | --- |
| `bp_effects.state` | `unknown` — the outcome was never classified. |
| `bp_effects.attempts` | How many dispatch outcomes were recorded. `0` means nothing was ever answered for this key. |
| `bp_effects.last_error` | The reason of the last non-accepted outcome, e.g. `HTTP 500`, `prior dispatch cannot be queried`, or `a previous dispatch of this effect may still be in flight and the destination does not deduplicate`. |
| `bp_effects.request` | Exactly what would be sent. |
| `effect_intent` | The intent row was created, before any dispatch. |
| `effect_unknown`, `effect_confirmed`, `effect_failed` | One per recorded outcome, with `attempts`. |
| `held` | The job was parked; the detail carries the reason. |
| `effect_outcome_fenced_out` | An outcome arrived after the attempt had lost the job; it changed nothing but is kept as evidence. |
| `effect_resolved` | An operator decision: `decision`, `operator`, `reason`, `receipt`, `previous_state`. |

### Making the decision

```bash
bp resolve <effect-key> --decision confirm --reason 'checked the destination' --operator <name> --receipt '{"id":"..."}'
bp resolve <effect-key> --decision resend  --reason 'destination confirmed it never applied' --operator <name>
bp resolve <effect-key> --decision abandon --reason 'will never be applied' --operator <name>
```

The route is `POST /v1/effects/:key/resolve` with a JSON body
`{ "decision": "confirm" | "resend" | "abandon", "reason": "<string>", "operator": "<string>", "receipt": <any JSON> }`.
`receipt` is optional and only stored for `confirm`.

Preconditions, in order:

| Condition | Answer |
| --- | --- |
| body is not a JSON object, or `decision`, `reason` or `operator` is missing or invalid | 400 `bad_request` |
| no effect with that key | 404 `no effect <key>` |
| the effect is not `unknown` | 409 `effect <key> is <state>, not unknown` |
| the job is not `held` | 409 `job <id> is <state>, not held` |

The decision itself is one transaction that is **not** fenced by a claim (`resolveEffect`): it locks
the job, then the effect, and writes both together.

| Decision | Effect row | Job | What the next attempt does |
| --- | --- | --- | --- |
| `confirm` | `confirmed`, `receipt` = the receipt you supplied (or the existing one), `confirmed_at` set | `pending`, `attempts = least(attempts, max_attempts - 1)`, `terminal_reason` cleared | `bp.effect` returns `confirmed` with that receipt. Nothing is sent. |
| `resend` | back to `intent` | same | Queries first; sends only under the rule above; otherwise `unknown` and the job is held again with `attempts` incremented. |
| `abandon` | `abandoned` | same | `bp.effect` returns `failed: abandoned by operator`. Nothing is sent; the adapter fails and the job is retried until its attempts are exhausted, then ends `failed`. |

Every decision writes an `effect_resolved` event and leaves the job with at least one free attempt,
so the job is always claimable afterwards.

Guidance:

- Prefer a destination that deduplicates on the effect key. Set `BP_DESTINATION_<ID>_DEDUPE=1`
  only when the receiver really honours `Idempotency-Key`; a wrong declaration turns a hold into a
  possible duplicate.
- The correctness benchmark makes the same declaration in code rather than by hand: each worker asks
  the destination's `/stats` which mode it runs in and passes that to `createHttpDriver` as `dedupe`,
  which is what `BP_DESTINATION_<ID>_DEDUPE` does (`bench/adapters/bp/adapter`,
  `bench/adapters/bp/README.md`).
- Give the driver a `BP_DESTINATION_<ID>_QUERY_URL` when the destination can answer "did you apply
  this key?". Without it, `resend` can never send.
- Check the destination before `confirm`. `confirm` is a permanent statement that the effect
  happened; later attempts rely on it and never send again.
- Use `abandon` when the effect must never be applied. The job will keep retrying the adapter until
  its attempts run out, and each attempt is refused without a send.

## The sweeper

`sweep` in `src/core/sweeper.ts` accounts for attempts whose lease expired and that no worker has
taken over. It is one statement in its own implicit transaction, so a sweeper frozen at any point
holds no lock and the job, its attempt row and its event commit together.

For every `running` job with `lease_until < now()`, oldest expiry first, at most 100 per sweep
(`for update of j skip locked`):

| Condition | Next state |
| --- | --- |
| `attempts < max_attempts` | `pending`, `run_after = now()`, `terminal_reason` cleared |
| `attempts >= max_attempts` and an `unknown` or `intent` effect exists for the job | `held`, with the same `terminal_reason` as the `failed` branch |
| otherwise | `failed`, with `terminal_reason` = `lease expired after attempt N of M` |

`attempts` is never changed by a sweep — the claim already counted the attempt and an expired lease
consumes it. The open `bp_attempts` row of that generation is ended with `outcome = 'lease_expired'`
and `detail` gaining `{ "reason": …, "swept": true }`, and a `lease_expired` event is written with
`state`, `generation`, `worker_id`, `attempt`, `max_attempts`, `lease_until`, `reason` and
`swept: true`. `sweep` returns `{ scanned, released, failed }`; `scanned` exceeds
`released + failed` only when an exhausted job with an unknown effect was parked in `held`.
`sweep(pool, { limit })` processes at most `limit` jobs and defaults to 100; `limit: 0` sweeps
nothing and returns three zeros, and a limit that is not an integer ≥ 0 throws
`RangeError: limit must be an integer >= 0, got <value>` with `code: 'bad_request'`.

**How it is run:** only from inside a worker, by `sweepLoop`, every
`min(10 s, max(1 s, BP_LEASE_SECONDS * 1000 / 3))`. There is no CLI command, no API route and no
separate process. A worker that is not running sweeps nothing; a live worker usually takes an expired
lease over through `claim` before the sweeper sees it.

## When a worker dies

A crash releases nothing. The job row stays `running` with `lease_until` in the past, and time is
the database's: every expiry test is `lease_until < now()` inside SQL.

**Takeover.** `claim` selects `pending` jobs with `run_after <= now()` **and** `running` jobs with
`lease_until < now()`, ordered by `priority desc, run_after, created_at`, `for update skip locked`,
in the same statement as the update. It sets `state = 'running'`, `lease_owner`, increments
`lease_generation` and `attempts`, and sets `lease_until = now() + BP_LEASE_SECONDS`. Because the
statement holds no lock across the body of a job, a worker that is alive but stalled does not block a
takeover. A job whose `attempts` already reached `max_attempts` is not claimable.

**Fencing.** Every write made for an attempt joins
`job_id = $1 and lease_generation = $2 and lease_owner = $3 and state = 'running' and lease_until > now()`.
A write that no longer matches returns `fenced_out`; the worker turns that into a control-socket
error, the adapter must stop and exit `9`, and the worker kills the adapter with `SIGKILL` 150 ms
after it detects the loss. The fenced writes are `event`, `renew`, `stepStart`, `stepComplete`,
`complete`, `fail`, `hold`, `release`, `recordArtifact`, `beginEffect` and `recordAttempt`; each of
them answers `{ "ok": false, "reason": "fenced_out" }` and changes no row. An effect outcome that
arrives after the loss is kept as an `effect_outcome_fenced_out` event — `effect_key`, `generation`,
`worker_id`, `outcome` and the receipt or error the destination gave — and changes no row.

**Bookkeeping of a takeover.** The previous generation's open `bp_attempts` row is ended with
`outcome = 'lease_expired'`; a `lease_expired` event carrying `state`, `worker_id` and `generation`
of the lost attempt is written, and a `claimed` event carrying `state`, `attempt`, `worker_id`,
`generation` and `code_version`; `resume_step` is recomputed as the lowest recorded step ordinal that
is not `completed` under the job's current `code_version`, otherwise the highest recorded ordinal
plus one, otherwise `0`. A step recorded under an older `code_version` therefore sends the new
attempt back to that ordinal. The new attempt is invoked with `resume_step` and with the outputs of
the steps that are `completed` under the job's current `code_version` (`src/worker.ts`).

**What an operator should do.** Usually nothing: another worker takes the job over, or the sweeper
releases it. Intervene when:

- the job is `held` — read the effect and decide (`confirm`, `resend`, `abandon`);
- a job stays `running` with an expired lease — check that a worker is alive and that
  `attempts < max_attempts`. If the attempts are exhausted the sweeper makes the job terminal
  (`failed`, or `held` when an unknown effect exists) within one sweep interval;
- an adapter keeps failing — read `bp_attempts` and the `failed` events for the exit reason
  (`adapter exit N`, `adapter timeout`, `adapter out of memory (oom)`, `adapter signal S`).

## Diagnosing a job

| Table | One row per | Useful columns |
| --- | --- | --- |
| `bp_jobs` | job | `state`, `attempts`, `max_attempts`, `priority`, `run_after`, `deadline`, `lease_owner`, `lease_generation`, `lease_until`, `code_version`, `result`, `terminal_reason`, `payload_digest` |
| `bp_steps` | `(job, ordinal)` | `name`, `state`, `input_version`, `code_version`, `output`, `started_at`, `completed_at` |
| `bp_effects` | effect key | `job_id`, `step_ordinal`, `destination`, `state`, `request`, `receipt`, `attempts`, `last_error`, `confirmed_at` |
| `bp_attempts` | `(job, generation)` | `worker_id`, `started_at`, `ended_at`, `outcome`, `detail` |
| `bp_events` | event | `at`, `kind`, `detail` |
| `bp_artifacts` | artifact reference | `step_ordinal`, `uri`, `digest`, `bytes` |
| `bp_limits` | scope | `max_running`, `max_cpu_ms`, `max_memory_bytes` |

Event kinds:

| Kind | Written by | Meaning |
| --- | --- | --- |
| `submitted` | `submit` | The job was created. |
| `claimed` | `claim` | An attempt started: `attempt`, `generation`, `worker_id`, `code_version`. |
| `lease_expired` | `claim`, sweeper | An expired lease was taken over (`state` is the state at claim time, `running`, plus `worker_id`, `generation`) or swept (`swept: true`, `state` is the state the job was moved to, plus `attempt`, `max_attempts`, `lease_until`, `reason`). |
| `completed`, `failed`, `held`, `released` | `endAttempt` | How the attempt ended; `failed` also appears on a retried job. |
| `admission_declined` | worker | `reason`, `detail`, `backoff_ms`, `generation`. |
| `degraded_isolation` | worker | An `untrusted` adapter ran without the `pid` boundary: `adapter`, `generation`, `missing`, `reason`. |
| `progress`, `log` | adapter | `bp.progress` and `bp.log`. |
| `egress` | egress proxy | A `bp.fetch` request, recorded by the runtime. |
| `effect_intent` | `beginEffect` | The intent row was created, before any dispatch. |
| `effect_confirmed`, `effect_unknown`, `effect_failed` | `recordAttempt` | One per recorded dispatch outcome, with `attempts`. |
| `effect_outcome_fenced_out` | `recordAttempt` | An outcome arrived after the claim was lost: `effect_key`, `generation`, `worker_id`, `outcome`, and the receipt or error. |
| `effect_resolved` | `resolveEffect` | An operator decision: `effect_key`, `decision`, `operator`, `reason`, `previous_state`, `generation`, and `receipt` when one was supplied. |

Queries for the questions that have no CLI command:

```sql
-- every job waiting for an operator decision
select j.job_id, j.adapter, j.tenant, e.effect_key, e.destination, e.attempts, e.last_error
  from bp_effects e join bp_jobs j on j.job_id = e.job_id
 where e.state = 'unknown' and j.state = 'held'
 order by e.created_at;

-- leases that expired and nobody took over
select job_id, adapter, attempts, max_attempts, lease_owner, lease_generation, lease_until
  from bp_jobs
 where state = 'running' and lease_until < now()
 order by lease_until;

-- the attempts of one job
select generation, worker_id, started_at, ended_at, outcome, detail
  from bp_attempts where job_id = $1 order by generation;
```

The stores answer the first two in code as well: `listHeldEffects(limit)` returns the `unknown`
effects whose job is `held`, oldest first, and `listExpiredLeases(limit)` the jobs whose lease
expired. An `unknown` effect on a job that is not `held` is in neither list.

## Health, exit codes and error codes

`GET /v1/health` answers `{ "status": "ok", "jobs_running": N, "held_effects": M }`. Both counts are
capped at 1000, so a larger backlog reads as 1000.

CLI exit codes: `0` success, `1` an error response or a runtime failure (including a configuration
error), `2` bad usage.

API errors are `{ "error": { "code": …, "message": … } }`:

| Status | Code | When |
| --- | --- | --- |
| 400 | `bad_request` | Invalid body, unknown `include` or `state`, malformed path segment, or a store validation error. |
| 404 | `not_found` | Unknown route, job or effect. |
| 409 | `conflict` | Submission key conflict, resolving an effect that is not `unknown`, resolving an effect whose job is not `held`. |
| 413 | `payload_too_large` | A request body over 1 MiB. |
| 500 | `internal` | Anything else; the message is also written to the API's stderr. |

The `400` answers of `POST /v1/jobs`, in the order the route checks them: `the request body is
empty`, `the request body is not valid JSON`, `the body must be a JSON object`, `adapter must be a
non-empty string`, `payload is required`, `<tenant|run_after|code_version> must be a string`,
`deadline must be a string or null`, `<priority|max_attempts> must be a number`, and then the
store's `max_attempts must be an integer >= 1, got 0` and
`run_after must be an ISO timestamp with a time zone, got "nope"`. `GET /v1/jobs` answers
`unknown state <state>`, `limit must be a non-negative integer` and
`before must be an ISO timestamp with a time zone, got "<value>"`; `GET /v1/jobs/:id` answers
`unknown include <token>`, `malformed path segment <segment>` and `404 no job <id>`. An unknown
route answers `404 no route for <METHOD> <path>`. The submission-key conflict answers `409` with the
`error` object **and** the existing `job`.

## Verification status

See the [strict worker verification](../bench/results/strict/README.md) for the current results. The historical acceptance observations below refer to d89f293 and its original process visibility. The new strict Linux mode and the [offline command path](adapters.md#offline-vm-commands) are separate checks.

The behaviour above was read from `src/`. The following was also exercised on the reference host
(Linux, Node v22.23.5, PostgreSQL 17.12, bubblewrap 0.12.0, systemd 257), against a real HTTP
destination and with the shipped `bp worker`, `bp api` and client subcommands:

- `bp worker` and `npm run worker` starting, printing the sandbox probe and the started line, and
  exiting 0 on `SIGTERM`;
- `bp migrate` twice, and `bp migrate --json`;
- exit code 2 for no command, an unknown command, a missing required flag, an unknown flag, a
  missing job id, `--limit -1` and `--decision maybe`;
- submission: 201 created, 200 duplicate, 409 on a reused key with a different payload, and every
  `400` answer listed above;
- the happy path: two steps, one effect, one `POST` at the destination;
- an unknown outcome holding the job, and `confirm` completing it with no second `POST`;
- `resend` sending against a destination the driver can query, and holding again against one it
  cannot;
- `abandon` failing the job after its attempts are exhausted, with no further `POST`;
- `POST /v1/effects/:key/resolve` answering 400, 404, 409 for an effect that is not `unknown` and 409
  for a job that is not `held`;
- `admission_declined` for each limit scope, and `isolation_unavailable` without the
  degraded-isolation opt-in;
- `GET /v1/health`, `GET /v1/capabilities`, the list filters and the `include` sections;
- the startup configuration errors of `bp api` and `bp worker`;
- with no worker running, directly against the database: the sweeper's three outcomes, a claim
  taking over an expired lease, `resume_step` for four step layouts, every fenced write of a stale
  owner, a fenced-out effect outcome, the finality of a confirmed effect, and the sweep limit.

A final end-to-end pass on 2026-12-30, 12:04–12:06 UTC, re-ran the shipped `bp worker` and
`bp api` on the same host against a fresh database, with `BP_CONCURRENCY=1`, `BP_LEASE_SECONDS=5`,
`BP_ALLOW_DEGRADED_ISOLATION=1` and one HTTP receiver, and passed 17 of 17 checks:

- `bp worker started (concurrency 1, adapters <dir>)`, and the sandbox probe with `pid: false`;
- a job through the real sandbox: steps `prepare` and `emit` completed, the effect `confirmed` with
  `attempts=1`, `result: {"receipt":{"id":"r-<effect key>", …}}`, exactly one `POST` and no lookup,
  and the events `submitted`, `claimed`, `degraded_isolation`, `effect_intent`, `effect_confirmed`,
  `log`, `completed`;
- an `HTTP 500` from the destination: the effect `unknown` with `last_error: HTTP 500`, the job
  `held` with `reason: HTTP 500`, one `POST` and no lookup — and after 14 s, with a 5 s lease and the
  sweeper running, the job still `held`, its `bp_attempts` rows still 1 and its events unchanged;
- `bp resolve <key> --decision confirm …` answering `effect … -> confirmed; job … -> pending` with
  exit 0, and the job `completed` by a second attempt with **no** second `POST`;
- `bp resolve <key> --decision resend …` against a destination the driver can query answering
  `effect … -> intent; job … -> pending`, then one lookup and one more `POST` (2 in total), the
  effect `confirmed` with `attempts=2`, and the job `completed`;
- `GET /v1/health` answering `{"status":"ok","jobs_running":0,"held_effects":0}`;
- five `degraded_isolation` events, one per attempt;
- `worker exit after SIGTERM: 0` and `api exit after SIGTERM: 0`.

Not exercised: `npm ci` (nothing was installed), the package `bin` link, `bp.fetch` egress, and the
sandbox boundaries themselves — only their probe.
