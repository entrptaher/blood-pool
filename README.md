<img src="assets/icon.svg" width="56" height="56" alt="">

# Blood Pool

A durable job execution runtime on Postgres. A job is submitted once and then executed by a worker
that holds a *leased claim* on it. The work runs in an adapter process inside a sandbox, and every
external side effect is performed by the runtime — not by the adapter — under an identity that
survives a crash.

Version 0.1.0 (`package.json`). The deployment is one Postgres database, one or more worker
processes and one HTTP API process.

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
| A job keeps being attempted until it reaches a terminal state or is parked for a decision | leased claim, database time authority (`lease_until < now()`), sweeper | `src/core/store.ts` (`claim`), `src/core/sweeper.ts`, [operations.md](docs/operations.md) |
| A stale owner cannot corrupt a job | `lease_generation` plus a fenced predicate on every write; a rejected write is `fenced_out`, never a silent no-op | `src/core/store.ts` (`OWNED`), `src/worker.ts` (`lostClaim`) |
| The same submission is not enqueued twice | unique `(tenant, submission_key)`, payload digest compared | `src/core/store.ts` (`submit`); `POST /v1/jobs` answers 201, 200 or 409 |
| An effect is recorded before it is dispatched | fenced insert of an `intent` row, committed before any bytes leave the process | `src/core/store.ts` (`beginEffect`), `src/effects/engine.ts` |
| A confirmed effect is never sent again | the engine returns the stored receipt for state `confirmed` without dispatching | `src/effects/engine.ts` (`perform`) |
| An outcome that cannot be classified is never resent | `unknown` effect state, job moved to `held`, only an operator decision moves it out | `src/effects/engine.ts` (`dispatch`), `src/core/store.ts` (`hold`, `resolveEffect`) |
| A request a stalled worker left in flight never becomes a duplicate | query before any resend, and hold unless the destination deduplicates on the effect key or the key already has a recorded outcome | `src/effects/engine.ts` (`dispatch`), [adapters.md](docs/adapters.md#when-the-runtime-resends) |
| An adapter cannot reach the network except through the runtime | private network namespace, SDK egress proxy with a manifest allowlist | [security.md](docs/security.md) |
| An adapter cannot write the host filesystem | read-only root, private `/tmp`, one work directory per attempt | [security.md](docs/security.md) |

What Blood Pool does **not** claim is exactly-once delivery to a destination that neither
deduplicates on the effect key nor answers a lookup. In that case it stops and asks: a duplicate
external effect is never produced silently, and the price is a job that waits for an operator.

Measured results, including how this compares with other queues, are in
[comparison.md](docs/comparison.md).

## Requirements

- Node 22.6 or newer (`engines` in `package.json`).
- Postgres 14 or newer (`src/db/schema.sql`).
- Linux with `bubblewrap` and a systemd user session, for the sandbox (`src/sandbox`).
  [security.md](docs/security.md) lists what the sandbox does and does not isolate.

## Install and run

```bash
npm ci                                        # 1  dependencies (pg, typescript)
npm run build                                 # 2  tsc -> dist/
export DATABASE_URL='postgres://bp:bp@127.0.0.1:5432/bp_dev'   # 3  environment
export BP_DESTINATION_ECHO_URL='http://127.0.0.1:9000/echo'
export BP_DESTINATION_REPORT_URL='http://127.0.0.1:9000/report'
export BP_ALLOW_DEGRADED_ISOLATION=1          #    see "Isolation on the reference host"
npm run migrate                               # 4  applies src/db/schema.sql
npm run api                                   # 5  terminal 1: HTTP API on BP_API_PORT (8080)
npm run worker                                # 6  terminal 2: claims and runs jobs
bp submit --adapter echo --payload '{"message":"hello"}'        # 7
bp status <job-id> --include steps,effects,events               # 8
bp capabilities                               # 9  what this host's sandbox provides
bp resolve <effect-key> --decision confirm --reason 'checked the destination' \
  --operator <name> --receipt '{"id":"..."}'  # 10 settle a held effect
```

Notes on those commands, all checked against the code:

- `bp` is the package bin (`package.json` → `dist/cli.js`). `npm ci` installs dependencies only, so
  until the bin is linked run the same commands as `node dist/cli.js …`.
- Step 3 must export a URL for **every** destination any manifest in `BP_ADAPTERS_DIR` names.
  The bundled `adapters/` directory holds `echo` and `report`, so both variables are needed; a
  manifest whose destination has no `BP_DESTINATION_<ID>_URL` makes `bp api` and `bp worker` exit
  non-zero at startup (`src/api/config.ts`, `buildDrivers`). `<ID>` is the destination id uppercased
  with every character outside `[A-Za-z0-9]` replaced by `_`.
- `npm run migrate` and `bp migrate` apply the same idempotent schema and print `schema version 1`.
  `bp migrate --json` prints `{"schema_version": 1}`.
- `bp submit` accepts `--adapter`, `--payload <json|@file>`, `--tenant`, `--idempotency-key` and
  `--priority`. `max_attempts`, `run_after`, `deadline` and `code_version` are accepted by
  `POST /v1/jobs` but have no CLI flag.
- CLI exit codes: `0` success, `1` an error response or a runtime failure, `2` bad usage.

### Environment

Read by `bp api` and `bp worker` (`src/api/config.ts`, `src/db/pool.ts`):

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | none | Required. `createPool` throws `DATABASE_URL is not set` without it. |
| `BP_ADAPTERS_DIR` | `<package root>/adapters` | Directory of adapter directories, each with a `manifest.json`. |
| `BP_WORK_ROOT` | `<tmpdir>/bp-work` | Parent of the per-attempt work directories. |
| `BP_CONCURRENCY` | `4` | Attempts this worker runs at once. Integer ≥ 1. |
| `BP_LEASE_SECONDS` | `30` | Lease length, and the base of the heartbeat and sweep intervals. Integer ≥ 1. |
| `BP_ALLOW_DEGRADED_ISOLATION` | off | `1` or `true` waives the `pid` boundary, and only that one. |
| `BP_API_PORT` | `8080` | Port for `bp api`. |
| `BP_POOL_MAX` | `10` | Postgres pool size. |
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

When the runtime cannot classify what a destination did — a timeout, a dropped connection, a 5xx, or
a lookup that cannot exclude a request still in flight — it records the effect as `unknown` and moves
the job to `held`. A held job is not claimed, not swept and never failed or completed by a worker.
It is a correct outcome that needs an operator decision, not an automatic recovery.

```bash
bp status <job-id> --include effects,events          # effect state, attempts, and why it was held
bp resolve <effect-key> --decision confirm --reason '...' --operator <name> --receipt '{...}'
bp resolve <effect-key> --decision resend  --reason '...' --operator <name>
bp resolve <effect-key> --decision abandon --reason '...' --operator <name>
```

`confirm` states that the effect happened and stores the receipt you supply; later attempts return
that receipt without sending anything. `resend` authorises another dispatch — but only when the
driver can query the destination and the key already has a recorded outcome; otherwise the runtime
holds the job again. `abandon` records that the effect will never be applied; the job is retried and
ends `failed` once its attempts are exhausted. Check the destination before `confirm`.
[operations.md](docs/operations.md#the-held-state) has the exact preconditions, the events to read
and what each decision does to the job.

## Isolation on the reference host

The sandbox measures its own boundaries at startup. On the reference host the probe reports:

```
filesystem: true    pid: false    network: true    egress_allowlist: true
cgroup_cpu: true    cgroup_memory: true    cgroup_pids: true
```

`pid` is `false` because a fresh procfs cannot be mounted there
(`bwrap: Can't mount proc on /proc: Operation not permitted`), so the host's `/proc` is bound
read-only and **host processes are visible to an adapter**.

An `untrusted` manifest requires the `pid` boundary, so on this host every `untrusted` adapter — both
reference adapters included — is refused unless the runtime is created with
`allowDegradedIsolation`. `BP_ALLOW_DEGRADED_ISOLATION=1` is that opt-in: it waives the `pid`
boundary and nothing else, and each attempt records a `degraded_isolation` event. Without it,
admission declines an untrusted job with `isolation_unavailable` and nothing runs. Run
`bp capabilities` on every host you deploy to; [security.md](docs/security.md) explains what the
missing boundary exposes.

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
- **You cannot run Linux with `bubblewrap` and a systemd user session.** The sandbox is not optional
  for an `untrusted` adapter.
- **You want a queue whose throughput is the deciding factor.** The measured numbers, and what they
  do and do not cover, are in [comparison.md](docs/comparison.md).

## Documents

| Document | What it covers |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | The integration contract: invariants, lifecycle, effects algorithm, sandbox, admission |
| [docs/operations.md](docs/operations.md) | Running it: migration, processes, limits, `held`, the sweeper, worker death, diagnosis |
| [docs/adapters.md](docs/adapters.md) | Writing an adapter: SDK, steps, effects, egress, manifest, control protocol |
| [docs/security.md](docs/security.md) | What the sandbox isolates, what it does not, and the operator checklist |
| [docs/comparison.md](docs/comparison.md) | Measured correctness and throughput against other queues |
| [bench/README.md](bench/README.md) | The correctness harness and how to reproduce a run |
| [docs/design.md](docs/design.md), [docs/evaluation.md](docs/evaluation.md), [ROADMAP.md](ROADMAP.md) | The design proposal, how a claim would be earned, and what is planned |
| [docs/research/README.md](docs/research/README.md) | The research archive, indexed by topic |
