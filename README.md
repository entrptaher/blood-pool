<img src="assets/icon.svg" width="56" height="56" alt="">

# Blood Pool

Run a background job, save its progress in PostgreSQL and recover after a worker dies. Blood Pool runs SDK adapters inside Linux bubblewrap sandboxes. A separate worker mode runs reviewed, offline JSON commands in disposable Olostep Linux VMs on Apple Silicon.

**Upgrading an existing deployment?** Stop the old workers, run `npm run migrate` for schema 2 and restart the API and workers together. Never mix old and new retry logic. See [recovery and upgrades](docs/operations.md#schema-migration).

- [What it guarantees](#what-it-guarantees)
- [Requirements](#requirements)
- [Install and run](#install-and-run)
- [A minimal adapter](#a-minimal-adapter)
- [The `held` state](#the-held-state)
- [Isolation on the reference host](#isolation-on-the-reference-host)
- [When not to use it](#when-not-to-use-it)
- [Documents](#documents)

## What it guarantees

| Guarantee | Mechanism | Where it is evidenced |
| --- | --- | --- |
| An expired attempt with budget left becomes eligible for takeover | leased claim, database time authority (`lease_until < now()`), sweeper | `src/core/store.ts` (`claim`), `src/core/sweeper.ts`, [operations.md](docs/operations.md) |
| Stale attempts cannot commit job state | `lease_generation` plus a fenced predicate on every write; a rejected write is `fenced_out`, never a silent no-op | `src/core/store.ts` (`OWNED`), `src/worker.ts` (`lostClaim`) |
| A submission key deduplicates work for one tenant | unique `(tenant, submission_key)`, payload digest compared | `src/core/store.ts` (`submit`); `POST /v1/jobs` answers 201, 200 or 409 |
| An effect is recorded before it is dispatched | fenced insert of an `intent` row, committed before any bytes leave the process | `src/core/store.ts` (`beginEffect`), `src/effects/engine.ts` |
| Confirmed effects replay from their saved receipt | the engine returns the stored receipt for state `confirmed` without dispatching | `src/effects/engine.ts` (`perform`) |
| An ambiguous outcome requires reconciliation | `unknown` effect state, job moved to `held`, only an operator decision moves it out | `src/effects/engine.ts` (`dispatch`), `src/core/store.ts` (`hold`, `resolveEffect`) |
| A takeover cannot reuse an operator resend approval | query first, then require receiver deduplication or a single-use operator approval before another dispatch | `src/effects/engine.ts` (`dispatch`), [adapters.md](docs/adapters.md#when-the-runtime-resends) |
| An untrusted Linux adapter needs a verified private network | private network namespace, SDK egress proxy with a manifest allowlist | [security.md](docs/security.md) |
| Linux adapters receive a private writable workspace | read-only root, private `/tmp`, one work directory per attempt | [security.md](docs/security.md) |

An interrupted request can still be applied by the receiver. A missing receipt alone cannot establish that it is safe to repeat. Verify the destination before approving a resend. No queue guarantees exactly-once writes to arbitrary external services.

## Requirements

- Node.js 22.6+ and PostgreSQL 14+.
- **Linux SDK workers** need bubblewrap, systemd user scopes and cgroup v2. Run the worker as a regular user.
- **Offline VM workers** need the [Olostep CLI](https://github.com/olostep-api/blood-sandbox) with a working base guest. Tested on Apple Silicon. No browser or hosted API key required.

## Install and run

Use a development database owned by your Postgres role. The demo creates and drops its own random schema and temporary work directory. It checks that two identical submissions yield a single completed job.

```sh
npm ci
npm run build
export DATABASE_URL='postgres://bp:bp@127.0.0.1:5432/bp_dev'
npm run demo
```

On Linux the demo uses an ephemeral loopback receiver and the bundled echo adapter. For the offline VM demo set `BP_OLOSTEP_BIN` to the absolute path of a verified installation before running `npm run demo`.

### Run persistent jobs

Use the same database and settings for both processes. Select **one** adapter directory per worker. The API listens on loopback by default. Keep it private because the operator endpoints have no built-in authentication.

**Linux** · The bundled adapters require real receiving endpoints. Replace these example addresses with your own. Configure query support and deduplication only if the destination honors them.

```sh
export BP_DESTINATION_ECHO_URL='http://127.0.0.1:9000/echo'
export BP_DESTINATION_REPORT_URL='http://127.0.0.1:9000/report'
```

**Offline VM** · Use the included byte-count example. See the [guest contract](docs/adapters.md#offline-vm-commands) for how payloads, results and limits work.

```sh
export BP_OLOSTEP_BIN="$(command -v blood-sandbox)"
export BP_ADAPTERS_DIR="$PWD/examples/offline"
export BP_CONCURRENCY=1
```

After choosing a mode, run the migration once. Start the API and worker in separate terminals with the same settings. The commands below work from a source checkout without installing a global bin.

```sh
npm run migrate
npm run api
npm run worker
node dist/cli.js capabilities
node dist/cli.js submit --adapter size --payload '{"message":"hello"}' --idempotency-key size-1
node dist/cli.js status <job-id> --include steps,effects,events
```

Use `--adapter echo` in the Linux example. The VM example returns `{"bytes":20}`, counting the compact JSON and its newline. For the rest of this guide, `bp` means `node dist/cli.js` or the linked package binary. See [operator commands](docs/operations.md) for recovery and [measurements](docs/comparison.md) for benchmark conditions.

### Environment

Read by `bp api` and `bp worker` (`src/api/config.ts`, `src/db/pool.ts`):

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | none | Required. `createPool` throws `DATABASE_URL is not set` without it. |
| `BP_OLOSTEP_BIN` | unset | Absolute path to the Olostep CLI. Selects the offline backend explicitly. |
| `BP_API_HOST` | `127.0.0.1` | Bind address. Protect any non-loopback listener. |
| `BP_ADAPTERS_DIR` | `<package root>/adapters` | Directory of adapter directories, each with a `manifest.json`. |
| `BP_WORK_ROOT` | `<tmpdir>/bp-work` | Parent of the per-attempt work directories. |
| `BP_CONCURRENCY` | `4` | Attempts this worker runs at once. Integer ≥ 1. |
| `BP_LEASE_SECONDS` | `30` | Lease length, and the base of the heartbeat and sweep intervals. Integer ≥ 1. |
| `BP_ALLOW_DEGRADED_ISOLATION` | off | `1` or `true` waives the `pid` boundary, and only that one. |
| `BP_API_PORT` | `8080` | Port for `bp api`. |
| `BP_POOL_MAX` | `10` | Postgres pool size. |
| `BP_PREPARED` | off | Set to `1` to reuse named claim and completion statements on compatible PostgreSQL sessions. |
| `BP_NAME` | `blood-pool` | Postgres `application_name`. |
| `BP_DESTINATION_<ID>_URL` | none | `POST` endpoint for destination `<ID>`. |
| `BP_DESTINATION_<ID>_QUERY_URL` | none | `GET ?key=<effect key>` lookup endpoint. Without it the driver cannot query. |
| `BP_DESTINATION_<ID>_DEDUPE` | off | `1` or `true` declares that the receiver deduplicates on `Idempotency-Key`. |

Read by the client subcommands (`bp submit`, `status`, `list`, `steps`, `effects`, `events`,
`resolve`, `capabilities`): `BP_API_URL`, default `http://127.0.0.1:8080`.

### HTTP API

| Route | Purpose |
| --- | --- |
| `POST /v1/jobs` | Submit a job. `Idempotency-Key` becomes `submission_key`. 201 created, 200 duplicate, 409 same key with a different payload. |
| `GET /v1/jobs/:id?include=steps,effects,events` | One job with the requested sections. |
| `GET /v1/jobs` | Filter by `tenant`, `state` (repeatable), `adapter`, `limit`, `before`. |
| `POST /v1/effects/:key/resolve` | Operator decision: `confirm`, `resend` or `abandon`. |
| `GET /v1/capabilities` | Sandbox probe of this host. |
| `GET /v1/health` | `{ status, jobs_running, held_effects }`. |

Request bodies over 1 MiB are answered `413`. The API has no authentication and no TLS: keep it on
a trusted network or behind a proxy that provides both. It never claims or runs a job; it reads jobs
and effects and records operator decisions (`src/api/server.ts`).

## A minimal adapter

An adapter is a program that does the work of one job. It receives the job on stdin, reports steps
over a control socket, asks the runtime to perform effects, and exits. It never sends an effect
itself. `adapters/echo` is the smallest one in the repository.

`adapters/echo/manifest.json`:

```json
{
  "name": "echo",
  "version": "1.0.0",
  "command": ["node", "adapters/echo/adapter.mjs"],
  "trust": "untrusted",
  "resources": { "timeout_ms": 30000, "memory_bytes": 134217728, "pids": 32 },
  "egress": [],
  "destinations": { "echo": {} },
  "stop": { "signal": "SIGTERM", "grace_ms": 2000 }
}
```

`adapters/echo/adapter.mjs`, reduced to its shape:

```js
import { readInvocation, connect, effectKey, FencedOutError } from '../../dist/sdk/index.js';

const inv = await readInvocation();               // one JSON line on stdin
const bp = await connect(inv);                    // control socket
try {
  await bp.stepStart({ ordinal: 0, name: 'prepare' });
  await bp.stepComplete({ ordinal: 0, output: { message: inv.payload.message } });

  await bp.stepStart({ ordinal: 1, name: 'emit' });
  const outcome = await bp.effect({
    effect_key: effectKey(inv.job_id, 1, 'echo'), // "<job_id>:1:echo" — never the attempt
    destination: 'echo',
    request: { message: inv.payload.message },
    step_ordinal: 1,
  });
  if (outcome.status === 'unknown') return 2;     // the runtime has already held the job
  if (outcome.status === 'failed') return 1;
  await bp.stepComplete({ ordinal: 1, output: { receipt: outcome.receipt } });
  return 0;
} catch (err) {
  if (err instanceof FencedOutError) return 9;    // another attempt owns the job
  return 1;
} finally {
  await bp.close().catch(() => {});
}
```

Exit codes: `0` success, `1` failure, `2` an effect outcome is unknown, `9` fenced out. Steps are
the unit of resumption, effect keys must be derived only from the job id, the step ordinal and a
logical name, and `egress: []` means the adapter may not fetch anything. The full contract — the
invocation, the environment, step semantics, effect keys, `bp.fetch`, the manifest fields and the
control protocol — is in [adapters.md](docs/adapters.md).

## The `held` state

After an ambiguous send, the runtime makes one read-only receipt lookup when the destination
supports it and the call has not been cancelled. A positive answer confirms the delivery.
If delivery remains uncertain, the runtime records the effect as `unknown` and moves the job to `held`. A held job is not claimed, not swept and never failed or completed by a worker.
It is a correct outcome that needs an operator decision, not an automatic recovery.

```bash
bp status <job-id> --include effects,events          # effect state, attempts, and why it was held
bp resolve <effect-key> --decision confirm --reason '...' --operator <name> --receipt '{...}'
bp resolve <effect-key> --decision resend  --reason '...' --operator <name>
bp resolve <effect-key> --decision abandon --reason '...' --operator <name>
```

Use `confirm` with evidence of acceptance. `resend` grants one lookup and, on a miss, one new send. It cannot make an unqueryable destination safe. `abandon` stops future dispatches. See [operator decisions](docs/operations.md#the-held-state).

## Isolation on the reference host

The Linux worker measures its boundaries at startup. It uses a private PID namespace with private procfs when available. Where the kernel blocks a fresh mount, the worker can instead verify an empty, read-only `/proc`. The reference host passed the isolation checks in this mode without a degraded-isolation override. Applications that need procfs still require a compatible host.

The offline worker requires a reviewed command and a working VM. It never falls back to executing a command on the host. Neither mode has been independently audited for hostile tenants. See [security](docs/security.md).

## When not to use it

- **You need an unattended retry against a destination that neither deduplicates on the effect key
  nor answers a lookup.** Blood Pool holds the job instead of risking a duplicate, so someone has to
  make the decision.
- **You need scheduled (cron) submission, workflow fan-out, a hosted control plane, a web UI,
  multi-node scheduling or storage other than Postgres.** These are out of scope for this release
  (`docs/architecture.md`, §13).
- **You need to separate mutually hostile tenants on one machine.** The sandboxes share the host
  kernel and apply no system call filter; [security.md](docs/security.md) says what that leaves
  open.
- **You need the SDK socket inside an Olostep guest.** The VM path accepts offline JSON commands only.
- **You want a queue whose throughput is the deciding factor.** See the [matched queue runs](bench/matched/README.md) before choosing a configuration.

## Verification

[Matched queue benchmarks and recovery](bench/matched/README.md) compare Blood Pool, BullMQ and pg-boss on the same jobs.

[Earlier recovery and strict worker results](bench/results/strict/README.md) cover 16 failure cases and a separate 864-job run. The Linux suite includes a deterministic Olostep protocol fixture. To test actual VM execution on a compatible host, set `BP_TEST_OLOSTEP_BIN` to the absolute CLI path and use a disposable PostgreSQL database.

```sh
npm run build
node --test dist/__tests__/offline.test.js
```

Use `npm test` on the Linux reference setup for all worker, sandbox, API, database and recovery checks.

## Documents

| Document | What it covers |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | The integration contract: invariants, lifecycle, effects algorithm, sandbox, admission |
| [docs/operations.md](docs/operations.md) | Running it: migration, processes, limits, `held`, the sweeper, worker death, diagnosis |
| [docs/adapters.md](docs/adapters.md) | Writing an adapter: SDK, steps, effects, egress, manifest, control protocol |
| [docs/security.md](docs/security.md) | What the sandbox isolates, what it does not, and the operator checklist |
| [docs/comparison.md](docs/comparison.md) | Comparative correctness and separate Blood Pool throughput |
| [Offline runtime experiment](bench/olostep-2026-12-30/README.md) | Original backend measurements on two different hosts, before the integration |
| [bench/README.md](bench/README.md) | The correctness harness and how to reproduce a run |
| [docs/design.md](docs/design.md), [docs/evaluation.md](docs/evaluation.md), [ROADMAP.md](ROADMAP.md) | Pre-implementation proposals kept for reference |
| [docs/research/README.md](docs/research/README.md) | The research archive, indexed by topic |
