# Blood Pool architecture

Blood Pool is a durable job execution runtime. A job is submitted once and is then executed by a
worker that holds a *leased claim*; the work itself runs in an adapter process inside a sandbox, and
every external side effect is performed by the runtime, not by the adapter, under an identity that
survives a crash.

This document is the integration contract. Every package is built against it, and no package may
redefine the types in `src/contract.ts` or `src/ports.ts`.

## 1. What the runtime guarantees

| Guarantee | Mechanism | Evidence |
| --- | --- | --- |
| A job is executed at least once until it reaches a terminal state | leased claim, DB time authority, sweeper | `docs/research/32-correctness-benchmark-results.md` |
| A stale owner cannot corrupt a job | ownership generation, fenced writes | invariant 2 |
| A lost acknowledgement does not become a duplicate effect | intent row + query-before-resend | 12/12 in the correctness benchmark |
| An effect whose outcome cannot be classified is never resent | `unknown` effect state, job goes `held` | invariant 5 |
| A request left in flight by a stalled worker never becomes a duplicate | hold unless the destination deduplicates on the effect key | invariant 7, takeover cells |
| A crashed worker is replaced without waiting for it to notice | single-statement claim, expired lease is claimable | invariant 3 |
| The same submission is not enqueued twice | `(tenant, submission_key)` unique, digest compared | invariant 6 |
| An adapter cannot reach the network except through the runtime | private network namespace, SDK egress proxy | §6 |
| An adapter cannot see or write the host filesystem | read-only root, private `/tmp`, one work dir | §6 |

The benchmark in `docs/research/32-correctness-benchmark-results.md` measured the incumbents against
these properties. Two results shape the design:

* Every incumbent we measured duplicates an external effect when the process dies between the effect
  and its acknowledgement. Only an intent record written *before* dispatch plus a query before any
  resend closes the window.
* An in-flight request cannot be un-sent. When a worker is frozen *before* the destination receives
  the request and a second worker takes over, every adapter in the benchmark produced a duplicate.
  The conclusion is a product requirement: a destination that does not deduplicate on the effect key
  cannot be made exactly-once, and Blood Pool must hold rather than resend in that case.

## 2. Layout and ownership

```
src/contract.ts      shared types (owned by the integrator)
src/ports.ts         internal ports (owned by the integrator)
src/db/schema.sql    schema (owned by the integrator)
src/db/pool.ts       pg pool + transaction helper          -> integrator
src/db/migrate.ts    schema application                     -> integrator
src/core/            JobStore, EffectStore, admission       -> core
src/effects/         EffectEngine + destination drivers     -> effects
src/sandbox/         probe, launch, egress proxy            -> sandbox
src/control/         runtime side of the control socket     -> sdk
src/sdk/             adapter side of the control socket     -> sdk
adapters/            reference adapters                     -> sdk
bench/               correctness + throughput harness       -> bench
src/worker.ts        worker loop                            -> integrator (phase 2)
src/api/             HTTP API                               -> integrator (phase 2)
src/cli.ts           `bp` CLI                               -> integrator (phase 2)
```

A package may create files only under the paths it owns. If a package needs a change in
`src/contract.ts`, `src/ports.ts`, `src/db/schema.sql`, `src/db/pool.ts` or `src/db/migrate.ts`, it
stops and reports it as a blocker instead of editing them.

## 3. Invariants

1. **Time authority is the database.** No code compares a worker clock to a lease. Every expiry
   test is `lease_until < now()` inside SQL.
2. **Ownership is a generation.** `claim` increments `lease_generation`. Every write made on behalf
   of an attempt carries `(job_id, lease_generation, lease_owner)` and is rejected when it no longer
   matches or when `lease_until <= now()`. The rejection is `fenced_out`, never a silent no-op, and a
   fenced-out writer must not report success.
3. **No statement holds a lock across the body of a job.** Claiming is one statement
   (`for update skip locked` inside the same statement as the update). A worker that is alive but
   stalled therefore cannot block a takeover — the measured failure mode of a naive
   "claim then work under a held lock" design.
4. **Intent is recorded before dispatch.** `bp_effects` gets its row in state `intent`, fenced, in
   its own committed transaction *before* any bytes leave the process. A crash between the two is
   the case the whole design exists for.
5. **Unknown is not failure.** A timeout, a dropped connection or a 5xx is `unknown`. The effect row
   moves to `unknown` and the job moves to `held`. A `held` job is never claimed by a worker and is
   never swept; only an operator decision moves it out.
6. **Submission is idempotent per caller intent.** `(tenant, submission_key)` is unique. Reusing a
   key with the same payload digest returns the existing job; reusing it with a different digest is
   a conflict.
7. **A retry is a second effect.** No driver, adapter or engine path may resend an effect whose
   outcome is unknown unless the destination has been asked first and answered "not applied". That
   answer is evidence of absence only when the destination deduplicates on the effect key or the key
   already has a recorded outcome: a lookup that reports applied effects cannot exclude a request
   still in flight, so an unrecorded key against a non-deduplicating destination is held, never sent.
8. **Effect keys are derived from stable inputs.** `effect_key` is a function of the job id, the step
   and the logical name of the effect — never of the attempt, the generation, the worker or the
   clock. The conformance suite fails an adapter that produces a different key on replay.
9. **A fenced-out adapter stops.** When the control socket answers `fenced_out`, the adapter must
   stop touching the job and exit. It must not retry the effect, and it must not report success.

## 4. Job lifecycle

```
submit -> pending -> running -> completed
                 \-> failed        (terminal; attempts exhausted or deterministic error)
                 \-> cancelled     (terminal; operator)
running -> held -> pending         (only through an operator effect decision)
running -> pending                 (attempt released: crash, timeout, fenced out)
```

`claim` selects `pending` jobs whose `run_after <= now()` **and** `running` jobs whose
`lease_until < now()`, ordered by `priority desc, run_after, created_at`. The reference statement is
at the bottom of `src/db/schema.sql`.

The worker renews the lease while the adapter runs. On adapter exit the worker calls exactly one of
`complete`, `fail`, `hold` or `release`. A sweeper releases expired leases that no worker has
picked up, increments nothing (the claim already counted the attempt) and fails the job when
`attempts >= max_attempts`.

## 5. Control API: adapter to runtime

The runtime starts the adapter with:

* one JSON line on **stdin**: an `AdapterInvocation` (`src/contract.ts`), then EOF;
* environment: `BP_CONTROL_SOCKET`, `BP_EGRESS_SOCKET`, `BP_JOB_ID`, `BP_ATTEMPT`, `BP_GENERATION`,
  `BP_WORK_DIR`, `BP_TENANT`;
* a unix socket at `BP_CONTROL_SOCKET`, bound into the sandbox.

The wire protocol is newline-delimited JSON, UTF-8, one object per line, in both directions.
Requests are `{ id, method, params }`; responses are `{ id, ok: true, result }` or
`{ id, ok: false, error: { code, message } }`. Requests may be pipelined; responses may be out of
order and are matched by `id`. Error codes are `fenced_out`, `bad_request`, `not_found`,
`unavailable`, `internal`. `fenced_out` is the only one an adapter must treat as fatal.

Methods are exactly the `ControlApi` surface in `src/contract.ts`: `stepStart`, `stepComplete`,
`artifact`, `effect`, `progress`, `log`.

Steps are the unit of resumption. `stepStart` is idempotent for the same `(job, ordinal, name)`.
`stepComplete` persists the output and is what makes `resume_step` advance. The runtime computes
`resume_step` as the first ordinal that is not `completed` **with a matching `code_version`**, so a
code change replays the steps it invalidates instead of trusting stale output.

## 6. Effects

`POST effect` on the control socket runs this algorithm; the adapter never performs the effect
itself.

1. `beginEffect(claim, {effect_key, destination, request, step_ordinal})` — fenced insert. Returns
   `{ effect, created }`.
2. `effect.state === 'confirmed'` → return `{ status: 'confirmed', receipt }`. **No send.**
3. `effect.state === 'abandoned'` → return `{ status: 'failed', reason: 'abandoned by operator' }`.
4. `effect.state === 'failed'` → return `{ status: 'failed', reason: last_error }`.
5. `created === false` and the driver can query → `driver.query(effect_key, request)`. Found →
   `recordAttempt(accepted, receipt)` → confirmed. Not found → continue to 6, unless the destination
   does not deduplicate and the key has no recorded outcome (`attempts = 0`) or its last outcome is
   `unknown`: such a lookup reports only applied effects and cannot exclude a request still in
   flight, so the engine records `unknown` and holds the job instead of sending (§1, invariant 7).
6. `driver.send(effect_key, request, ctx)`. Classify:
   * `accepted` → `recordAttempt(accepted)` → `{ status: 'confirmed', receipt }`
   * `refused` → `recordAttempt(refused)` → `{ status: 'failed', reason }` (job is not held)
   * `unknown` → `recordAttempt(unknown)` → `store.hold(claim, reason)` →
     `{ status: 'unknown', reason, evidence }`
7. Any `fenced_out` from the store aborts the whole call and returns `fenced_out`; the job is left to
   its current owner.

A driver declares `capabilities: { dedupe, query }`. When `query` is false and a send comes back
`unknown`, the engine must hold and must not resend — this is the in-flight race from §1. A driver
must not retry internally; one `send` call is one attempt. It must honour `ctx.timeout_ms` and
`ctx.signal`, and may only report `refused` for a deterministic rejection that means the change was
not applied.

Operator resolution (`EffectStore.resolveEffect`) is not fenced:

| decision | effect row | job |
| --- | --- | --- |
| `confirm` | `confirmed` with the supplied receipt | back to `pending` |
| `resend` | back to `intent` | back to `pending` |
| `abandon` | `abandoned` | back to `pending` |

## 7. Sandbox and trust

An `AdapterManifest` declares `trust: 'trusted' | 'untrusted'`, resources, an egress allowlist and
the destinations it may use. The runtime launches the adapter with bubblewrap inside a systemd user
scope:

```
systemd-run --user --scope --expand-environment=no \
  -p MemoryMax=<memory_bytes> -p MemorySwapMax=0 -p CPUQuota=<cpu%> -p TasksMax=<pids> \
  -- bwrap \
     --ro-bind /usr /usr --ro-bind /bin /bin --ro-bind /lib /lib --ro-bind /lib64 /lib64 \
     --ro-bind /etc /etc --dev /dev --tmpfs /tmp \
     --bind <workDir> /work \
     --bind <controlSocketDir> <controlSocketDir> \
     --bind <egressSocketDir> <egressSocketDir> \
     --unshare-pid --unshare-ipc --unshare-uts --unshare-net \
     --die-with-parent --new-session --uid 65534 --gid 65534 \
     --proc /proc \
     --setenv ... -- <command...>
```

Egress is SDK-mediated. The network namespace has no route, so the only way out is
`bp.fetch()` in the adapter SDK, which speaks the same newline-delimited JSON framing over
`BP_EGRESS_SOCKET` to a proxy in the runtime:

```
-> {"id":1,"method":"fetch","params":{"url":"https://host/path","method":"GET","headers":{},"body":null}}
<- {"id":1,"ok":true,"result":{"status":200,"headers":{},"body":"...","body_encoding":"utf8"}}
<- {"id":1,"ok":false,"error":{"code":"denied","message":"host not in manifest egress allowlist"}}
```

`body` is a string; non-UTF-8 payloads set `body_encoding: "base64"` in both directions. Egress error
codes are `denied`, `bad_request`, `unavailable`, `internal`.

The proxy enforces the manifest allowlist by hostname, refuses private and loopback ranges unless
they are explicitly allowlisted, applies a response size limit and a timeout, and records the
request as a job event.

Measured facts on the reference host (`instabox-dev-2`, kernel 6.x, systemd 257, bubblewrap 0.12):

* `--unshare-net`, `--unshare-pid`, `--unshare-ipc`, `--unshare-uts`, `--uid/--gid`,
  `--die-with-parent`, `--new-session`, read-only binds and `--tmpfs /tmp` all work.
* A unix socket bound on the host is reachable from inside the network namespace, which is what
  makes the control socket and the egress proxy possible.
* cgroup v2 limits apply through `systemd-run --user --scope` with no privileges:
  `MemoryMax`, `MemorySwapMax`, `CPUQuota` (`cpu.max` observed as `25000 100000` for 25%) and
  `TasksMax` (fork fails at the limit).
* **A fresh procfs cannot be mounted** (`bwrap --proc /proc` and `unshare --mount-proc` both fail
  with `EPERM`), so `--ro-bind /proc /proc` is the only option and the adapter can enumerate host
  processes. Reading another process's `environ` is denied, and signals to host pids do not resolve
  inside the pid namespace, but process *visibility* is not isolated.

`Sandbox.probe()` reports each boundary separately and `launch` refuses to start an adapter whose
manifest requires a boundary the host cannot provide — it never silently downgrades. `untrusted`
placement requires `filesystem`, `network`, `egress_allowlist`, `cgroup_memory` and `cgroup_pids`,
plus `pid` unless the operator explicitly allows degraded isolation. `trusted` placement requires
`filesystem` and `cgroup_memory`.

`resources.timeout_ms` is enforced by the runtime: `manifest.stop.signal`, then `SIGKILL` after
`manifest.stop.grace_ms`. The exit reports `timedOut` and, when the memory cgroup killed the
process, `oom`.

## 8. Admission

`Admission.decide` is pure. `Admission.measure` reads `bp_limits` for `global`, `tenant:<id>` and
`service:<destination>` and the current running counts. A job is declined with
`tenant_concurrency`, `service_concurrency`, `worker_capacity`, `budget_exhausted` or
`isolation_unavailable`. A declined job stays `pending`; nothing is lost.

## 9. HTTP API and CLI (phase 2)

```
POST /v1/jobs                    Idempotency-Key header -> submission_key
GET  /v1/jobs/:id                job, steps, effects, events on request
GET  /v1/jobs                    filter by tenant, state, adapter
POST /v1/effects/:key/resolve    operator decision (confirm | resend | abandon)
GET  /v1/capabilities            sandbox probe
GET  /v1/health
```

`bp submit | status | list | steps | effects | events | resolve | capabilities | migrate | worker | api`

## 10. Building and testing

The package builds and tests on any host with Node 22.6 or newer; the database-backed tests and the
sandbox need Postgres and Linux.

```bash
npm ci                 # pg, typescript
npm run build          # tsc -p tsconfig.json -> dist/
npm test               # builds, then node --test "dist/**/*.test.js"
npm run migrate        # node dist/db/migrate.js, applies src/db/schema.sql
```

Tests live in `src/<package>/__tests__/*.test.ts`, so `tsc` emits them into `dist/` and the test
runner picks them up. Tests that touch Postgres need `DATABASE_URL` and the schema applied first.

The correctness harness and the throughput benchmark need Linux with `bubblewrap` and a systemd user
session. `bench/README.md` and `bench/throughput/README.md` describe each run and its checks. The
recorded results under `bench/results/` were produced on a private reference host through a wrapper
that syncs the owned paths to that host and runs the command there against its own database. The
reproduction commands in `bench/**` therefore name that private wrapper, which is not part of this
repository; the commands it wraps are the ones above plus `bench/run.sh` and
`bench/adapters/bp/measure.sh`.

## 11. Rules for every contributor

* Create files only under the paths you own. Never edit the shared contract files; report the need.
* Run no git command. No staging, no commits, no checkout, no reset, no stash.
* Install nothing locally or remotely; add no dependency. If a dependency is genuinely required,
  stop and report it.
* Never read or write credentials, and never print a token.
* Ask no questions. Make the decision, record it in the handoff, and continue.
* Keep the Mac idle: no local builds, no local test runs, no local servers.
* A handoff is evidence or it is not a handoff: exact commands, exact output, pass/fail per test,
  the files you created, every deviation from this document, and every blocker.

## 12. Evidence bar

| Package | Must prove, with a test that fails without the fix |
| --- | --- |
| core | fenced write rejects a stale generation; expired lease is claimable; a live-but-stalled worker does not block a takeover; submission key duplicate and conflict; `held` is never claimed; sweeper releases an expired lease and fails at `max_attempts`; admission declines each reason |
| effects | lost acknowledgement becomes exactly one effect (query-first); a frozen worker plus a takeover yields one effect; an in-flight race against a non-deduplicating destination yields `held`, never a duplicate; a confirmed effect is never resent on replay; `abandon` never resends |
| sandbox | probe reports each boundary truthfully on this host; `untrusted` is refused when a required boundary is missing; an adapter cannot reach the network directly; the egress proxy refuses a host outside the allowlist and a private address; memory, pids and timeout limits are enforced and reported |
| sdk | an adapter resumes at `resume_step` and skips completed steps; a fenced-out adapter stops; effect keys are stable across replay; the conformance suite passes for the reference adapters |
| bench | the harness reproduces the published results for the competitor adapters, and the Blood Pool adapter is measured by the same cells |

## 13. Non-goals for this release

A hosted control plane, a web UI, multi-node scheduling, non-Postgres storage, workflow fan-out, and
scheduled (cron) submission. The runtime is a single Postgres plus worker processes.

## 14. As-built package surface

Written from the finished packages, so phase 2 and the documentation do not have to guess. Anything
here that contradicts a package's own code is a bug in this section, not in the package.

### sandbox (`src/sandbox`)

| Export | Contract |
| --- | --- |
| `createSandbox(opts?)` | `{ probe(): Promise<SandboxCapabilities>, launch(plan): Promise<LaunchedSandbox> }`. `opts.capabilities` uses a fixed report instead of measuring the host; every other option is a `LaunchOptions` field. |
| `LaunchOptions` | `bwrapPath`, `systemdRunPath`, `allowDegradedIsolation`, `readOnlyBinds`, `onEgressRequest`, `egress`, `outputFiles` |
| `LaunchedSandbox` | `pid` (the `systemd-run` pid, not the adapter's), `wait(): Promise<SandboxExit>`, `kill('SIGTERM' \| 'SIGKILL')`, `stdoutPath`, `stderrPath`, `unit`, `cgroupPath` |
| `validateManifest` / `manifestProblems` | `validateManifest` throws `ManifestError` carrying every problem; `manifestProblems` returns them |
| `resolveCommand(manifest, baseDir)` | opt-in bridge: resolves a bare program name on the sandbox PATH and makes relative arguments that exist under `baseDir` absolute |
| `requiredBoundaries` / `assertIsolation` | `trusted` needs `filesystem` + `cgroup_memory`; `untrusted` adds `network`, `egress_allowlist`, `cgroup_pids` and — unless `allowDegradedIsolation` — `pid`. `assertIsolation` throws `IsolationUnavailableError` |
| `probeSandbox()` | `{ capabilities, pidNamespace, freshProc }`; `capabilities.pid` is true only with a fresh procfs |
| `startEgressProxy`, `EGRESS_DEFAULTS`, `SANDBOX_WORK_DIR` (`/work`), `SANDBOX_EGRESS_SOCKET` (`/run/bp/egress.sock`), `BOUNDARIES` | the egress proxy and the sandbox constants |

### effects (`src/effects`)

`createEffectEngine({ store, jobStore, drivers, timeout_ms?, signal? })` needs `beginEffect` and
`recordAttempt` from the effect store and `hold` from the job store; `drivers` is an array or a Map
and a duplicate id throws. An effect whose destination has no driver throws, which reaches an
adapter as `internal` — which is why a manifest naming an unknown destination must stop the worker
at startup rather than at run time. `createHttpDriver({ id, url, queryUrl?, dedupe? })` is the
reference driver: only a known deterministic 4xx is `refused`; a timeout, a 5xx or an unrecognised
status is `unknown`; a lookup that fails is never evidence of absence.

### control and sdk (`src/control`, `src/sdk`)

`startControlServer(api, socketPath)` resolves `{ socketPath, close() }`. The injected `ControlApi`
signals a lost claim by throwing an `Error` whose `code` is a `WireErrorCode` or whose `name` is
`FencedOutError`; anything else becomes `internal`, and a line that cannot be parsed is answered
with id `0`. The adapter side is `readInvocation(stream?)`, `connect(invocation, { egressSocket? })`
returning `Bp` (`ControlApi` plus `fetch`, `fenced`, `close`), `effectKey(jobId, stepOrdinal, name)`,
`ControlClient`, `ControlError`, `FencedOutError`, `egressFetch`, `EgressError`.

### Integration rules the packages impose

1. **Resolve the manifest command before launching.** The reference manifests declare
   `["node", "adapters/echo/adapter.mjs"]`; `validateManifest` requires an absolute `command[0]` and
   `launchSandbox` does not call `resolveCommand`. The runtime loads each manifest with
   `resolveCommand(validateManifest(raw), packageRoot)`, where `packageRoot` is the directory that
   contains `adapters/` and `dist/` — not the adapters directory itself.
2. **`SandboxPlan` mixes host and inside paths.** `workDir` and `controlSocket` are host paths that
   must already exist (the control socket must be a real unix socket, so start the control server
   first). `plan.invocation.control_socket` is the inside mount point, for example
   `/run/bp/control.sock`; it may not be `/work`, inside `/work`, the egress socket path, or any of
   `/`, `/tmp`, `/usr`, `/bin`, `/sbin`, `/lib`, `/lib64`, `/etc`, `/dev`, `/proc`, `/sys`. `launch`
   rewrites `invocation.work_dir` to `/work` and `invocation.control_socket` to that mount point
   before writing the invocation to the adapter's stdin.
3. **One egress proxy, owned by launch.** With `plan.egressSocket` undefined, `launch` starts a proxy
   from `manifest.egress` and mounts it at `/run/bp/egress.sock`; `onEgressRequest` is the hook for
   recording egress events. Passing an `egressSocket` is only for a proxy the runtime deliberately
   shares.
4. **Degraded isolation is an explicit operator decision.** On the reference host the probe reports
   `filesystem`, `network`, `egress_allowlist`, `cgroup_cpu`, `cgroup_memory`, `cgroup_pids` true and
   `pid` false — a fresh procfs cannot be mounted (`bwrap: Can't mount proc on /proc: Operation not
   permitted`), although `pidNamespace` is true and host `/proc` is bound read-only. Every
   `untrusted` adapter is therefore refused there unless the runtime is created with
   `allowDegradedIsolation: true`, and a runtime that uses the opt-in must record it as an event.
5. **Reference adapter exit codes** are `0` success, `1` failure, `2` effect outcome unknown (the
   engine has already moved the job to `held`, so the worker must not fail it), `9` fenced out (stop
   and report nothing).
6. **The SDK conformance suite spawns the adapters directly**, not through the sandbox, so the
   manifest-to-launch path is proven by the worker's tests, not by the SDK package.

### Contract clarifications (binding on every package)

1. **Numeric columns.** `pg` returns `bigint` as a string. `lease_generation`, `artifact_id`,
   `event_id`, artifact `bytes`, `bp_limits.max_cpu_ms` and `bp_limits.max_memory_bytes` are
   `bigint` in the schema and `number` in the ports, so every implementation converts explicitly. A
   port that declares a number must never hand a string to its caller.
2. **A released attempt does not consume the retry budget.** `release` restores `attempts` to its
   value before the claim, ends the `bp_attempts` row with `outcome = 'released'` and leaves the job
   `pending`. An admission decline is a release, not a failure; otherwise a job declined a few times
   would reach `max_attempts` without ever running.
3. **A job at `max_attempts` is not claimable.** The claim predicate includes
   `attempts < max_attempts`; the sweeper (expired lease) or the worker's `fail(retry: false)` makes
   such a job terminal.
4. **`held` is never automatic.** A held job is not claimed, not swept, and never failed or
   completed by a worker; only `resolveEffect` moves it back to `pending`.
