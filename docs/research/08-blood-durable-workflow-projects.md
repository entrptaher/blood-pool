# 08 - Blood durable-workflow projects: evidence study

Status: research only. No design, no product code, no commits. Date of study: 2026-12-28.

Purpose: reports 03, 05 and 00 say no workflow engine exists in Blood. That is wrong. A wider search found at least 14 projects that claim durable execution in or for Blood. This report studies them from source.

## 0. Method, tags and warnings

Evidence tags:

- `[read]` a clone was read (by me or by a fork sub-agent that I briefed). The report names the file.
- `[read*]` I re-checked this item myself after a sub-agent reported it.
- `[inferred]` my deduction from code that I read.
- `[unverified]` a README claim, a PR body, a web summary, or an author number. Nobody ran it.

Rules followed:

- Every repo was cloned with `git clone --depth 1` into its own directory under `scratchpad/repos3/`. Nothing was built, installed or run. Nothing was executed with `blood`.
- Clone path root: `<research-cache>/repos3/`. Directory name is `<owner>_<repo>`.
- "Compiles" and "tests pass" mean only that a CI run was green (read through `gh run list`). I did not run the tests. Where a repo has no CI, I say so.
- Every project is days or weeks old. The Blood language itself is pre-alpha and ships about one release a day. Blood pins in these repos run from 0.0.19 to 0.0.25 and do not combine (see section 4).
- Sub-agents read most repos. I re-checked these items: chibitempo `Suspended` park (`sdk/blood/src/worker.blood:161-171`), bloody-durable pending effects written after the handler returns (`durable/workflow/engine.blood:369-372`), systole `Job.park` returning `Error.Stopped(.Parked)` (`sdk/blood/job.blood:254-262`), notationlabs/durable forbidden-services text (`blood/docs/core/workflows.md:110-120`) and its `docs/refused/` fixtures, temporal-blood compile-fail check (`pkg/sdk-core/tests/workflows_trybuild/check:22`) and the 156-of-158 parity count (`docs/parity.md`).
- The GitHub search API quota ran out twice. The topic searches cover `blood-lang` and these words: durable, workflow, queue, saga, actor, agent, scheduler, cron, retry, temporal, journal, worker, jobs, orchestration, state-machine, checkpoint, sandbox, supervisor, idempotent, resumable. Searches for `event sourcing` and `pool` returned 0. Topics other than `blood-lang` could not be searched in time. This list is therefore not complete. `[unverified]` completeness.

## 1. The projects found

Counts of stars and commits were read with `gh api` on 2026-12-28. "Pin" is the Blood version in the repo. All repos were created 2026-12-22 to 12-28, except where noted.

| # | Repo | What it is | Stars | Commits / authors | Pin | CI |
|---|---|---|---|---|---|---|
| 1 | `notationlabs/durable` (Blood part) | TS and Blood durable engine, replay by step key | 4 | 688 total; Blood part 2 days old, 1 author | 0.0.23 | one workflow; Blood coverage unconfirmed |
| 2 | `jmeyers35/temporal-blood` | Native Temporal client and replaying worker | 0 | 87 / 1 | 0.0.22 | green, live Temporal dev server |
| 3 | `MohamedBassem/restate-sdk-blood` | Restate SDK, Rust shared core by FFI | 3 | 20 / 2 | 0.0.19 (branch 0.0.25) | green, real `restate-server` |
| 4 | `golemcloud/blood-golem` | Blood SDK for Golem actors (wasm + Asyncify) | 10 | 64 / 1 (Golem employee) | 0.0.25 | green, real Golem server |
| 5 | `TheLiberal/vein` | Inngest-compatible server in Blood; TS SDK | 0 | 183 / 1 | 0.0.21-22 | partly red |
| 6 | `imranbarbhuiya/systole` | Job server with workflows, SQLite | 2 | 317 / 1 | 0.0.20 | green |
| 7 | `upamune/chibitempo` | Temporal-like server: SQLite, TS and Blood workers | 0 | 275 / 219 `claude` + 52 human | 0.0.23 | green |
| 8 | `bangedorrunt/bloody-durable` | Journal and engine, saga, version pin | 0 | 12 / 1 | 0.0.25 | none |
| 9 | `oieduardorabelo/bloodgraph` | Checkpointed graph runtime | 7 | 62 / 1 | 0.0.20 (README) | none |
| 10 | `calionauta/dag.blood` | DAG engine, JSON definitions | 0 | 42 / 1 | 0.0.25 | green |
| 11 | `ryuzcorp/blade` | Durable Objects runtime; JS workflows | 29 | 206 / 2 | 0.0.22 | yes |
| 12 | `danieljvdm/dracula` | Resumable agent engine, "ask, do not guess" | 29 | 18 / 2 | 0.0.19 | none |
| 13 | `hlix-ai/bloody-agents` | Durable agent runs, `Storage` service | 1 | 30 / 2 | 0.0.24 | green |
| 14 | `jimmystridh/agent-fx-blood` | Agents and workflows that survive restarts | 2 | 111 / 1 | 0.0.24 | green, Postgres |
| 15 | `syamilAbdillah/hemo` | Event-sourced DDD, sagas (FoundationDB) | 0 | 6 / 1 | not read | none |
| 16 | `logres-io/blood-actor` | Durable actors, transactional outbox | 0 | 5 / 1 | 0.0.25 | green |
| 17 | `mikeacjones/temporal-sdk-blood` | Temporal SDK via Rust FFI, not working | 0 | 8 / 1 | 0.0.25 | green on main |

Duplicate or fork: `AmeinEskinder/blade` is a stale fork of `ryuzcorp/blade` `[read]`. The "Workflows" PR #28 was closed, not merged. The code was re-applied in commit `a89e10c` on `ryuzcorp` main `[read]`. `pcholakov/restate-sdk-blood` is a fork of #3 `[read]`.

Not durable-workflow engines (checked and ruled out): `lestercrafton/latchscribe` is an agent permission gate with a Python host (the Blood part is a 157-line pure policy) `[read]`. `monikalnbo/blood-agent` has an in-process DAG runner with "no persistence" in its own header `[read]`. `R3DIANCE/blood-cron` is a cron parser plus in-memory queue `[read]`. `gakawarstone/gkbroker` is an in-memory HTTP broker `[read]`. `yashraj-gaikwad/retry-lab` is a 6-file demo `[read]`. `lestercrafton/blood-meter` and `krimvp/breaker` are small helpers (retry classifier, circuit breaker) `[read]` (breaker) `[unverified]` (meter).

Related, relevant to a "pool" or "sandbox" part of the user's goal, not to workflows (details in section 7):
`ericfode/blood-workers`, `maria-rcks/bleet`, `blood-stack/bring`, `aoprisan/hird`, `dylbradley/atria`, `wasmkeep/wasmkeep`, `pnocera/nats-blood`, `travisjeffery/nomak`, `kllymx/firecrawl-blood`.

Directories and lists used: `useblood.dev` (371 projects, front page only), `hol.org/blood-lang` (129 entries, first 18 read), `madewithblood.com`, `buildwithblood` repo, `awesome-blood` repos by ExtraBinoss, usamaejaz, AkashPriyadarshii, hashgraph-online, kulterryan, cargopete, ibraschwan. The URL `awesome-blood.pages.dev` did not appear in search results and was not fetched `[unverified]`. The kulterryan list also names official packages `schedule` ("timing retries and recurring work, with optional jitter") and `pool` (resource pool, "not processes") in `anomalyco/blood` `[unverified]` (not checked in the compiler repo).

## 2. How each project resumes (key question a)

Four resume models appear. Blood does not give coroutines, so each project chose one.

| Model | Projects | How a Blood function "parks" |
|---|---|---|
| A. Replay from the top against recorded results, park by failure | notationlabs/durable, temporal-blood, systole (SDK), chibitempo (Blood SDK), hemo (saga), bloody-agents, restate-sdk-blood | A typed failure (`Stopped`, `Suspended`, `Parked`, `Halt`, `Sleeping`, `AttemptEnded`) unwinds through `?`. The worker re-runs the function later. |
| B. Replay by cooperative return value | bloody-durable | `ctx.sleep(until)` returns `bool`. The handler must write `if ctx.sleep(...) { return ... }`. |
| C. Host-side replay with stack unwind | blood-golem | Binaryen Asyncify unwinds the wasm stack into a buffer. The Golem host replays the oplog. |
| D. Persisted state machine, no replay of user code | dag.blood, bloodgraph, dracula, blood-actor, blade (own JS), vein (TS SDK replays) | No function parks. State is data in a table. |

Details for model A (the closest to WDK):

- **notationlabs/durable.** Each delivery runs the workflow from the top. Each step looks up its record by an author-chosen key `[read]` `blood/docs/core/replay-stability.md:1-4`. Park is a `Stopped` failure: "Blood has no coroutines, so a branch that has to wait raises `Stopped`, and the delivery runs the workflow again from its start" `[read]` `branch.blood:6-8` (cited by fork). For parallel branches, each ready step gets its own run on a thread that replays up to that step `[read]`. The workflow signature is `fails { durable.WorkflowCancelled, durable.Stopped }`. Activities are `service`s with `@derive(durable.Activity)`, so no `dyn` `[read]`.
- **temporal-blood.** Replay against the Temporal server's history. `reconstruct` in `pkg/workflow/src/turns.blood:3-52` compares recorded and new commands and fails on an unrecorded command `[read]`. Park is `temporal.internal.Suspended { pending }`, raised by `wait` `[read]` `workflow.blood:3-13,256-265`. Users cannot name it: the constructor is private, and a trybuild test checks that outside code cannot forge it `[read]`. The public failure type is `temporal.WorkflowError`. This is the cleanest answer to "closures cannot name failures": a private suspension type plus a public error type.
- **systole and chibitempo.** `Job.sleep` does `fail job.park(...)`, which returns `Error.Stopped(.Parked)` `[read*]`. chibitempo's `Context.wait_step` sets `ctx.parked = true` and does `fail Error.Suspended` `[read*]`. The worker checks `ctx.parked` after the user function returns and posts `suspend`, even if user code swallowed the failure `[read*]` `worker.blood:191-194`. The workflow is a closure typed `(mut Context) -> Result<T, Error> from { workflow }`. The Blood SDK is basic: one workflow per worker, serial, no parallel branches `[read]`. The TS SDK is richer.
- **restate-sdk-blood.** The Rust `restate-sdk-shared-core` does the replay state machine, linked as a static library by C functions (`rsb_vm_new`, `rsb_vm_do_await`, ...) `[read]` `core/src/lib.rs:305-745`. Blood supplies the HTTP/2 server, context API and derives. Each active attempt holds a Blood task that holds an OS thread and blocks on a channel. The cap is about 1,800 attempts per process (author's note). On suspension the handler gets `Error.AttemptEnded`. If user code swallows it in a `catch`, compensation runs on every suspension (README "Known limits") `[read]`.
- **hemo saga.** A saga "runs again from the top every time something happens to it". `Halt::Waiting`, `Halt::GiveUp` and `Halt::Stop` are returned as `Result` errors `[read]`.

How they got around the Blood limits:

- Closures cannot name failures: use a generic `E` in `work: () -> T fails E` (systole `Job.step`), a private suspension type (temporal-blood), a `Result`-returning closure (chibitempo), or no closure at all (a function pointer in bloody-durable; a `service` in notationlabs/durable). `[read]`
- No `dyn`: services with derives (notationlabs/durable, dracula tools), or all values as `str` / JSON (bloody-durable, chibitempo, systole, dracula). `[read]`
- Linear types: used as an ordering rule, not as step data. dracula uses `linear struct BudgetReservation` and `DispatchedIntent`, so the compiler forces a refund or a commit `[read]`. bloody-agents `Run` is a `linear struct` `[read]`. blood-golem requires linear handles (`PromiseWait`, `Timer`, `Webhook`) to be closed by `defer` or the build fails `[read]`. No project explains how a recorded result that was originally a moved linear value is replayed. That question from report 05 stays `[unverified]`.
- A trap in any task exits the whole process. restate-sdk-blood says so and tells users to run under a supervisor `[read]`. blood-golem says a task that uses more than 256 KiB of stack traps the instance `[read]`.

## 3. Determinism (key question b)

Report 05 and the synthesis list "does the compiler enforce determinism through `needs`" as an open question. The answer: three projects use the compiler partly. The rest use convention. None seeds a clock or random generator in a sandbox like WDK.

| Project | What is enforced | By whom |
|---|---|---|
| notationlabs/durable | A workflow that `needs` `std.sys.Clock`, random, or file services is refused `[read*]` (`workflows.md:110-120`). A `docs/refused/` folder holds compile-fail programs (`clock.blood`, `stores_in_workflow.blood`, `shared_variable.blood`, `needs_try_run.blood`, ...) `[read*]`. A model checker `durable.check` explores crashes, cancel and deploys `[read]`. Calls outside a step are only found by `durable.check`, not refused `[read]`. | compiler for ambient services; checker for the rest. I did not run the compiler `[unverified]`. |
| temporal-blood | A workflow has no `needs` row. A compile-fail script asserts the text "cannot declare `needs`" for an implementation that adds `std.sys.Env` `[read*]`. Time and random come from `wf.workflow_time()` and seeded streams `[read]`. Hash-map iteration order is not discussed `[unverified]`. | compiler (tested by script; I did not run it) |
| dracula | The engine functions list every effect in a `bundle Runtime` ("Nothing else in the engine has an effect") `[read]`. A user `Tools` layer is free `[read]`. There is nothing to replay, so this is effect hygiene, not replay determinism. | compiler, engine only |
| atria (actors) | Handlers cannot sleep, read the clock or do I/O, enforced by `needs` rows `[read]` (fork report). | compiler |
| blood-actor | Claims trait methods are pure in Blood, so `receive` cannot do I/O `[read]`. No test that the compiler rejects it `[unverified]`. | claim |
| blood-golem | The wasm component has no ambient I/O. `golem.Machine` implements `std.sys.Clock`, `Random`, `Fs` on recorded host calls `[read]` | the host and the wasm boundary |
| systole, chibitempo, bloody-durable, bloody-agents, hemo, vein, blade, restate-sdk-blood, agent-fx-blood | Convention. Time is a `now_ms` argument. Duplicate step keys are rejected. No order check in systole `[inferred]` or bloody-durable `[inferred]`. | author |

Divergence checks (what happens when code does not match the record):

- temporal-blood: command-by-command comparison, plus `patched`/`deprecate_patch` markers `[read]` `docs/parity.md:154-155`.
- notationlabs/durable: the rule is "no step does new work while a recorded step has not been requested". A diverged run is parked, not failed `[read]`.
- blood-golem: `durable()` checks the step name and effect at the position and fails with `golem.BadValue` `[read]` `sdk/src/durable.blood:30-60` (cited by fork).
- bloody-durable: a different `blake3(input)` for the same step key gives `history_diverged`. No ordinal check `[read]`.
- systole, chibitempo (kind check only), blade, vein, bloody-agents: match by key or name. A renamed key re-runs the step. `[read]`

## 4. Event log, idempotency, retries, sleeps, signals, compensation, versioning (key question c)

| Project | Truth is | Idempotency key | Retries | Sleep / signal | Compensation | In-flight code change |
|---|---|---|---|---|---|---|
| notationlabs/durable | `step_responses` keyed by (execution, key, attempt) `[read]`. Not an event log. | `effect_id` per effect. `try_effect` does lookup-before-retry `[read]` | typed `Retry{max_attempts, interval_ms}` | `Step.delay`, stores with waiters, joins, child workflows | in workflow code, with cancel cleanup | **Workflow `version: N`, patches, divergence parks the run, cross-language handoff** `[read]` |
| temporal-blood | Temporal history (server) | Temporal rules | Temporal rules | Temporal | in workflow code | `patched`, worker deployment versioning, replay before deploy `[read]` |
| restate-sdk-blood | Restate journal (server) | idempotency keys, awakeables `[read]` | `run` with retry policy | `sleep`, awakeables, promises | in handler code | Restate deployment pinning |
| blood-golem | Golem oplog (server) | `golem.idempotency_key()` recorded `[read]` | policies: exponential, clamp, jitter | timers unload the actor; promises, webhooks, `.at(when)` | **LIFO saga API under a 30 s shield** `[read]` | **`automatic` update replays the log, `UPDATE_REPLAY_FAILED` on mismatch; `manual` hands over a snapshot** `[read]` |
| vein | `runs.steps_json` | idempotency key column | backoff per Inngest | `run_after_ms`; `event_waiters` with expressions | failure handler on the function | step ID match; a rename re-runs `[read]` |
| systole | `steps` + `signals` tables; deadlines are special steps `$sleep:`, `$wait:` `[read]` | `unique_key` + `unique_for_ms`; job id is the effect key | fixed/exponential, rate limits, groups, priority | yes, no attempt used | none found | none; schema upgrade test only |
| chibitempo | `steps` table; `events` is audit only `[read]` | `run_id:step_key`; run start key; signal key; schedule firing key | per step; poison-run backoff 5 s to 5 min, fail at 5 lease expiries `[read]` | sleep, signal wait and child run are step kinds; cron with catch-up | none (user catches) | **none**: "keep code compatible with active histories" `[read]` |
| bloody-durable | `EffectRecord` + `JournalEvent{seq,...}` `[read]` | `run:step` + `input_hash` | run-level backoff; step retry has none | `park_until`; signals latched by `signal_id` | **LIFO rollback, each compensation journaled as `compensate:<name>`, resumable** `[read]` | `__version` string pin; mismatch fails `version_mismatch` `[read]` |
| bloodgraph | `(thread, scope, revision)` checkpoints | `Ticket.key` stable across restarts; `claim` saves "may have run" | recipes only | pause by `.Pause(name)`; no durable timer | none found | identity + `migrate`; changed handler body not detected |
| dag.blood | `step_states` rows; `events` is telemetry `[read]` | HTTP `Idempotency-Key`; `step_effects` journal per (run, step, iteration, seq) | fixed/linear/exponential, DLQ with replay | sleep, wait_for_event, approval | **declared `compensate` per step, reverse topological order** `[read]` | **`def_hash` pin (BLAKE3 of definition), immutable `workflow_def_revisions`** `[read]` |
| blade | `steps(k,phase,attempt,due,result)` mutable table `[read]` | none; a crash after an effect repeats it | const/linear/exponential; a crash consumes an attempt | alarms; `sendEvent` FIFO | none | none; `restart` deletes all steps |
| dracula | `RunState` JSON + append-only history stream | `"${run}:${model_calls}:${call.id}"` per tool call; run key | per-tool `RetryPolicy` (`Never`, `ReadOnly`, `Idempotent`) | `WaitRequest.Until(ms)` / `Input` | none | `Error.Incompatible` if the agent spec changed; no migration |
| bloody-agents | position-fenced log of `Entry{v,step,out}` | step name | in-process loop, no durable count | `Error.Sleeping`/`Waiting` | none | `Entry.v` + frozen fixture; no code pin |
| agent-fx-blood | event stream `StepStarted`/`StepFinished` | step name; `step_once` asks a person if a prior attempt is open | not read | approvals | none | step naming only |
| hemo | event-sourced saga aggregate | command id receipts | not read | `Flow.sleep`, `signal_within` | `Flow.undo`, `Undone{left}` | "only when none is running, or under a new name" |
| blood-actor | `actor_states` + outbox | `"${kind}/${id}/${effect_id}"` | 5 attempts; effect back-off 1,2,4,8 s | stored timer message; cannot cancel | none | none ("old rows must still decode") |

Event types: none of the Blood projects has the WDK event enum (`step_created`, `step_started`, ..., `wait_created`, `hook_received`, `lock_*`, `rate_*`). The nearest are bloody-durable `JournalEvent{seq,at_ms,kind,key,detail}`, bloody-agents and agent-fx-blood position-fenced streams, and the Temporal and Golem histories (held by those servers).

## 5. Storage, queue, lease, crash tests (key question d)

| Project | Storage | Lease / fence | Multi-process | Crash tests |
|---|---|---|---|---|
| notationlabs/durable | SQLite; group commit up to 64 writers as savepoints; optional remote Cloudflare `RuntimeObject` `[read]` | lease checked while reading history; stores and effects fenced by receipts `[read]` | four processes, two writers each `[read]` | process death simulated; **no power-cut test**. Author report: 117 writers killed over 44 rounds, 123,561 acknowledged writes kept `[unverified]` |
| chibitempo | one SQLite file, single writer, group commit up to 256, WAL synced by the server `[read]` | lease id + expiry + heartbeat; a stale lease id is rejected on every write; grace after restart `[read]` | one server per file ("server lock excludes a second engine" test) | `durability_tests.blood:79` starts the server, **kills it**, restarts on the same DB `[read]`. Quint/Lean model traces |
| systole | one SQLite file, single writer, group commit `[read]` | `claim_no` fence; stale lease gets `lease_lost` 409; `on_lost:"hold"` | second server on the same file fails "Data file is locked" | Blood SDK test kills the real server in each part of a workflow `[read]` `sdk/blood/tests/crash_tests.blood:75`. Power-cut claim `[unverified]` |
| dag.blood | one SQLite file, `BEGIN IMMEDIATE` claim `[read]` | `claim_epoch` + rotated `dispatch_nonce`; a stale worker gets 409 with no side effects `[read]` | claimed (WAL + busy_timeout), untested | close-and-reopen only; **no kill test** |
| bloodgraph | memory, file and SQLite savers behind one contract; WAL, `synchronous=FULL`, `fullfsync` `[read]` | revision conflict; a second process gets `Conflict` | three processes race on one run | **real child processes killed up to 80 times**; power loss only on a simulated disk `[read]` |
| bloody-durable | in-memory maps; file mode rewrites the whole `journal.json` per mutation `[read]` | `generation`; lease `lease_ms:0` (expired at once) `[inferred]`; `recover()` re-drives every `Running` run with no lease check `[read]` | none | one simulated crash; **no kill**. Pending effects are persisted only after the handler returns `[read*]`, so a mid-handler crash repeats every side effect of that pass |
| bloody-agents | `Storage` service: Memory, Files (one file per entry, `CreateNew`), SQL (lock table + `PK(log_id,seq)`) `[read]` | none: a crash leaves the lock `[read]` | no | `DieAfter(n)` in-process only |
| dracula | SQLite via a C shim; format version 3 `[read]` | `generation`/`revision` fencing; "one writer and one driver per store. There is no background supervisor or lease failover" (`docs/limits.md`) | single writer by contract | `tests/recovery.py` **SIGKILLs a real process** after the effect is printed; next start shows `Unknown` `[read]` |
| blood-actor | SQLite or Postgres behind `sql.Db` `[read]` | 60 s `leased_ms`; attempts saved first; stale worker's DELETE is a no-op; Postgres `FOR UPDATE SKIP LOCKED` | Postgres only, untested | simulated with fixed clock; no kill |
| agent-fx-blood | Postgres; one-file and Firestore backends `[read]` | `epoch = epoch + 1`, 20 s lease renewed every 5 s `[read]` | doc describes a two-server kill test | author reports `kill -9` runs `[unverified]` |
| vein | SQLite, WAL, Litestream to S3 | `run_claims.claim_token`, `runs.claim_gen`, `cell_fence` `[read]` | single node | `std.sim` torn writes and power cuts, acknowledged-prefix check; 2 tests + 2 `dst_tests` `[read]`. Real-kill soak is red in CI `[read]` |
| blade | SQLite per object; fleet of nodes using S3 conditional writes, 10 s node lease, owner epochs `[read]` | node lease; actor turn model | `tests/chaos.py` kills, freezes and starves 3 nodes `[read]` | real |
| temporal-blood, restate-sdk-blood, blood-golem | in the foreign server | in the foreign server | in the foreign server | live tests against a real server; Restate tests set `inactivity-timeout = "300ms"` to force replay and kill the endpoint with calls in flight `[read]` |

Queue: no Blood project implements a WDK-style Queue (delayed, deduplicated, at-least-once, one runner per run) as a separate contract. systole, chibitempo and dag.blood fuse queue and storage in one SQLite file behind an HTTP server. The foreign-server SDKs (Temporal, Restate, Golem) leave the queue to the server.

## 6. Per-project notes: verdicts and unsupported claims

Reuse verdicts: **dependency** (use as code), **reference** (read, copy ideas), **ignore**.

1. **notationlabs/durable** (Blood part). Reference, and the first candidate to study as a dependency. It is the only Blood project with: a conformance suite (`packages/conformance`), runtime adapters that resemble a WDK World (SQLite and Durable Object), a model checker, divergence parking, workflow versions and patches, and a TS to Blood handoff of a live run `[read]`. Risks: Blood port is 2 days old; one author; the FINDINGS numbers (470 tests, 4,374 Wasm comparisons, 117 killed writers) are the author's `[unverified]`; the CI workflow may not build the Blood suites `[unverified]`. Needs a TypeScript story if the goal is Blood only.
2. **jmeyers35/temporal-blood**. Dependency only if Temporal is the engine. Best reference for a Blood replay engine. Mostly native Blood: `pkg/workflow` (3.2k lines), `pkg/sdk-core/src/worker` (2k), `pkg/client` (4.6k), `pkg/protos` (1.6k) on Anomaly's own `grpc`, `http`, `proto` packages `[read]`. Exceptions: mTLS through OpenSSL FFI, an optional Rust wasm host `[read]`. The README figure "157 of 159" came from a web summary. The repo says 156 of 158 rows Yes and 2 Partial `[read*]`. Each row links a test; many "Paired" tests compare histories against a Rust SDK 1.4.0 worker `[read]`. Whether they pass is `[unverified]`; CI on main is green `[read]`. Needs a Temporal server, Rust and OpenSSL for the full test run.
3. **restate-sdk-blood**. Dependency only if Restate (BSL server) is the engine. It proves the "FFI to a shared Rust core" shortcut. It also proves the thread-per-attempt cost in Blood.
4. **blood-golem**. The strongest durable path for Blood code that runs today `[read]` (green live CI against a real Golem 1.6.6). It is not Blood-native: it compiles to `wasm32-unknown-unknown`, post-processes with `wasm-merge`, `wasm-opt --asyncify` and `wasm-tools component new`, and runs inside Golem's Rust host `[read]`. Costs: six external tools, Clang 19, `allow_ffi: true`, 320 KiB per waiting invocation, no threads, no sockets, no SQLite in wasm, Asyncify called "a temporary workaround" in its own docs `[read]`. Reuse: reference for the `Cx`/`Io` split, `durable()` wrapper, saga API and the two update modes.
5. **vein**. Reference. The Blood part is the Inngest-compatible server only; workflow code is TypeScript `[read]`. Best ideas: fence design, sim-disk power-cut test, differential conformance against the real Inngest CLI (CI green) `[read]`. Claims the code does not support: "100% drop-in Inngest API" (the conformance README has an allow-list of intended differences `[read]`); HA cloud (the deploy job fails in CI `[read]`); throughput and 24 MB RSS (author's local numbers `[unverified]`).
6. **systole**. Reference, and the most mature Blood queue server by commit count (317 commits). Real kill test of the server `[read]`. It has queue features WDK lacks (rate limits, groups, priority, cron, `after` dependencies). It has no versioning for workflow code and no order check `[read]`. Pin 0.0.20 is old.
7. **chibitempo**. Reference. Strongest lease and poison-run logic (`lease_expiries`, backoff 5 s to 5 min, fail at 5, "suspect" isolation) `[read]` `docs/DESIGN.md:895-940`. Formal checks with Quint and Lean `[read]`. About 80% of commits are by `claude` `[read]`. It has no determinism check and no versioning. Its docs say "Temporal-style" but there is no history replay `[read]`.
8. **bloody-durable**. Reference for compensation (journaled, resumable LIFO) and the `Unknown`/`reconcile` run phase. The README title "port of elm-effect-rs" is weak: `NOTICE` only credits Effect-TS and the README uses elm-effect-rs as a benchmark baseline `[read]`. Stringly typed (`fn(str)->Result<str,str>`), a whole-file snapshot per mutation, effects written after the handler returns `[read*]`. The claim "483 tests pass" is `[unverified]`; there is no CI.
9. **bloodgraph**. Reference for the crash harness (real kills, three-process race), saver contract tests and the `Claim`/`Unsure` model. It does not replay user code and has no durable timers `[read]`. README says "not for production".
10. **dag.blood**. Reference for `def_hash` pinning, `claim_epoch` + `dispatch_nonce` fence, declared saga order, per-step effect journal. About 42k lines and 38 tables in 3 days: breadth is claimed faster than depth is shown `[inferred]`. Its claim "zero split-brain" holds only inside one SQLite file; the "crash recovery simulation" is a reopen test `[read]`.
11. **blade**. Reference for the fleet, lease and journal design and for per-process sandboxing (section 7). The workflow engine is about 430 lines of JavaScript run in "Bless", an interpreter written in Blood, not Blood code `[read]`. A mutable `steps` table, no determinism, no versioning, no idempotency. The README says "Proof of concept ... nobody has audited any of it" `[read]`. The "352 passing workerd cases" figure is from the PR body `[unverified]`.
12. **dracula**. Reference. Best idea in the set: before a tool call the engine checkpoints `Dispatched`. On restart a `Never`-retry tool becomes `Unknown` and the run blocks until a person or program `Reconcile`s. `ReadOnly` and `Idempotent` tools retry with the same key `[read]` `agent/engine.blood:~60,~85`. `tests/recovery.py` kills a real process and shows `Unknown` `[read]`. This is the honest answer to "did the effect happen", which replay engines only cover with at-least-once plus idempotent steps. Limits: agent-specific, single writer, no CI, pin 0.0.19.
13. **bloody-agents**. Reference: its `Storage` service (`open`, `append(log, at, entry)` fails `Conflict` unless `at` is next, `close`) with Memory, Files and SQL layers is the closest Blood shape to a pluggable WDK Storage `[read]`. No lease on the lock. Only an in-memory `SqlDriver` exists in Blood; real drivers are JS `[read]`. No project named "dracula" other than `danieljvdm/dracula` was found.
14. **agent-fx-blood**. Reference for `step_once` ("ask a person before repeating an open step") and the Postgres lease-epoch SQL `[read]`.
15. **hemo**. Reference for saga-as-aggregate and the event-store contract. The GitHub description says Postgres; the README says FoundationDB and the repo includes a pure-Blood FoundationDB wire client without TLS `[read]`.
16. **blood-actor**. Reference for the message and effect outbox plus per-key serialization. 765 lines, 9 tests, simulated crashes only `[read]`.
17. **mikeacjones/temporal-sdk-blood**. Ignore for now. 8 commits in 4 hours, a Gemini-driven pipeline, no code that calls a server on main `[read]`. It plans to link Temporal's Rust `sdk-core-c-bridge` by FFI. Open PRs hold a proto3 codec (#24), determinism primitives (#29), a `Core` seam (#30) and an activation IR (#32) `[read]`. Issues #3 (activation runtime) and #4 (worker polling) are specs without code `[read]`. It shares no code with `jmeyers35/temporal-blood`, which is far ahead. Its ADR-0001 reasons for replay-with-`Suspend` are still useful: Blood 0.0.25 has no async; `std.tasks.Tasks` needs `.Scheduler` and would break `caps: []`; `defer` fires on every suspension, so cleanup needs `shield()` and `errdefer` guards `[read]`.

## 7. Related pool, sandbox and queue pieces (not workflows)

These contradict the synthesis lines "no supervisor" and "no cgroup writes".

- **`ericfode/blood-workers`.** A `Pool` with lanes of worker processes. `submit(lane, body, within_ms, tries)` ends in exactly one `Done` event: answer, refusal, `TimedOut`, `Crashed` or `Cancelled`. It has `cancel`, `retire`, `shutdown` and a blue-green `deploy` `[read]`. Limits are weak: `/bin/sh -c 'ulimit -d ...; exec ...'` (RLIMIT_DATA only; macOS rejects it), `SIGKILL` on deadline, own process group; no cgroup, no seccomp `[read]` `pool.blood:162,166,313`. Wire protocol: Unix socket with length-prefixed frames. Not durable. Pin 0.0.19, no CI. Its `lane_tests.blood` must catch four planted bugs `[read]`. Reference for the lane state machine.
- **`maria-rcks/bleet`.** Runs a job on whichever machine has room. It writes cgroup v2 files from Blood on Linux (`memory.max`, `memory.swap.max=0`, `memory.oom.group=1`, `cpu.max`, `pids.max`) and kills through `cgroup.kill`, with systemd delegation and a local `extern service C` FFI `[read]` `src/groups.blood:15-55,67`. STATUS.md says no machine that matters takes jobs yet `[read]`. Jobs of one user are not isolated from each other.
- **`ryuzcorp/blade`.** Each process runs in `bwrap` with a seccomp allow-list per role, `RLIMIT_NPROC` and `RLIMIT_FSIZE`; `tests/escape.py` tries escapes `[read]`. Linux only. The docs say "nothing in JavaScript is a security boundary".
- **`blood-stack/bring`.** Each agent turn runs in `bwrap` with masked credentials; state is one `events.jsonl` folded at start `[read]`.
- **`aoprisan/hird`.** Rust project with a second Blood implementation on the same SQLite file; agent work queue with claim, heartbeat and `lease_expired` events `[read]`. The lease SQL was not read `[unverified]`.
- **`dylbradley/atria`.** Actors with `needs`-enforced handler purity and linear `Reply` `[read]`.
- **`wasmkeep/wasmkeep`.** A Rust server for stateful Wasm actors, SQLite per actor, S3 replication. Blood is one guest SDK `[read]`.
- **`pnocera/nats-blood`.** A NATS server in Blood with single-node JetStream; conformance and crash claims `[unverified]`.
- **`travisjeffery/nomak`.** Kafka-compatible log broker with `pkg/raft` and loopback multi-node tests `[unverified]`.
- **`kllymx/firecrawl-blood`.** A Blood port of the Firecrawl CLI (crawler) `[read]` (existence only; code not studied).

## 8. Comparison with Vercel WDK (key question f)

WDK concepts (report 05, section 1): replay of the workflow function against an append-only event log; World = Queue + Storage + Streamer; dense per-run event positions; hook tokens; seeded RNG and fixed clock in a VM; replay divergence detection; run `specVersion` stamps with `requiresNewerWorld`; deployment pinning; `lock_*` and `rate_*` events; conformance suite.

| WDK concept | Copied by | Missed by |
|---|---|---|
| Replay from the top with recorded results | A-model projects (section 2) | state-machine projects |
| Append-only event log as truth | bloody-agents, agent-fx-blood (position-fenced stream), bloody-durable (`seq` journal), temporal-blood / blood-golem / restate (server-held history) | notationlabs/durable, chibitempo, systole, dag.blood, blade (mutable step tables) |
| Dense positions with a uniqueness fence | bloody-agents (`at` must equal next), dracula (stream `at` = length), bloodgraph (`(thread,scope,revision)` PK) | the rest |
| World = Queue + Storage + Streamer | **no one.** Nearest: notationlabs/durable adapters; bloody-agents `Storage` service; blood-actor `sql.Db` dialect split | everyone has Queue and Storage fused or server-owned. No Streamer anywhere (dracula has a progress sink, not a streamer) |
| Single runner per run, fenced writes | chibitempo lease id, systole `claim_no`, dag.blood epoch + nonce, bloodgraph revision, agent-fx-blood epoch, vein `claim_gen` | bloody-durable (weak), bloody-agents (no TTL) |
| Seeded clock and RNG | temporal-blood (`workflow_time`, seeded streams), restate-sdk-blood (seeded RNG), blood-golem (recorded host calls) | all others. Several use a `now_ms` argument |
| Compiler refuses ambient effects | notationlabs/durable, temporal-blood (both `[read]`, neither run by me), atria | all others |
| Divergence detection | temporal-blood, notationlabs/durable, blood-golem, bloody-durable (input hash only) | systole, chibitempo, blade, vein |
| Spec versions on runs, `requiresNewerWorld` | no one. Closest: Golem update protocol, notationlabs workflow `version: N`, bloody-durable `__version`, `Entry.v` in bloody-agents | everyone |
| Deployment pinning | Restate and Golem (server-side); dag.blood `def_hash` (pins definitions, not code) | chibitempo (documented: none) |
| Hooks with unique tokens | notationlabs/durable stores with waiters (not read in detail); hemo and chibitempo have named signals with unique key per run | token ownership across runs: no one `[inferred]` |
| `lock_*` and `rate_*` as events | no one. systole has rate limits and group caps as queue features; dag.blood has singleton leases | |
| Conformance suite for backends | notationlabs/durable (`packages/conformance`); bloodgraph (saver contract tests); vein (differential against Inngest CLI) | |
| Test-time skipping of sleeps | dag.blood and chibitempo inject `now_ms`; `std.sim` use in vein | no WDK-style `wakeUp()` helper found |
| Event-log growth ceiling | no project handles it. Only the foreign servers do (Temporal continue-as-new; Golem snapshots) | |

Concepts that WDK lacks and Blood projects have:

- "Unknown outcome" run state with a reconcile step (dracula, agent-fx-blood `step_once`, bloodgraph `Unsure`, hird/chibitempo poison isolation).
- Compensation as journaled, resumable steps (bloody-durable) or a declared reverse-topological saga (dag.blood).
- Formal or model-checked recovery: Quint and Lean traces (chibitempo), `durable.check` (notationlabs), `pkg/verify` models (bloody-durable), `std.sim` power cuts (vein).
- Worker-deployment versioning with replay-before-deploy (temporal-blood), and a patch API (temporal-blood, notationlabs/durable). WDK has no patch API (report 05, section 1.6).

## 9. Maturity summary (key question e)

- All 17 workflow projects are 0 to 8 weeks old. Most were created between 2026-12-22 and 12-28. `chibitempo` was created 2026-09-25 as a TypeScript project and rewritten in Blood in PR #31 `[read]`. `notationlabs/durable` was created 2024-06-12 as a TypeScript project and got its Blood port on 2026-12-26 `[read]`.
- 13 of 17 have one human author. chibitempo is about 80% `claude` commits `[read]`. temporal-sdk-blood and dag.blood show AI-agent working files `[inferred]`.
- Stars are low: highest are blade and dracula (29 each).
- CI: green and relevant (a real server or a real kill): temporal-blood, restate-sdk-blood, blood-golem, chibitempo, systole, agent-fx-blood. No CI: bloody-durable, bloodgraph, dracula, blood-workers, bleet. Partly red: vein.
- Blood pins span 0.0.19 to 0.0.25. The packages lock to the compiler tag (synthesis, section 3), so most of these cannot be built together. `[inferred]`
- Test counts (blocks counted by `grep`, not run): bloody-durable 483, bloodgraph 265, chibitempo about 260 plus TS suites, systole about 300, temporal-blood about 348, dag.blood about 82, vein about 76 engine tests, blood-golem 143 unit plus about 40 live files, bloody-agents about 210, dracula about 70.
- Real process-kill evidence in tests: chibitempo, systole, dracula, bloodgraph (80 kills), blade (`chaos.py`), notationlabs (author numbers), vein (soak, red), agent-fx-blood (doc), blood-golem and restate (live server). No kill test: dag.blood, bloody-durable, bloody-agents, blood-actor, temporal-sdk-blood.

## 10. Comparison table

| Project | Resume | Park | Determinism | Truth | Versioning | Compensation | Kill tests | Blood-native? | Reuse |
|---|---|---|---|---|---|---|---|---|---|
| notationlabs/durable | replay by key | `Stopped` failure | compiler refuses clock/random/file; model checker | step records | version, patch, divergence park | in code | process death (sim), author kills | yes (SQLite) | reference / candidate dependency |
| temporal-blood | replay vs history | private `Suspended` | no `needs`; compile-fail test | Temporal history | patch markers, deployment versioning | in code | live server | yes + Temporal server | dependency (Temporal only) |
| restate-sdk-blood | Rust core replay | `AttemptEnded` | seeded RNG; convention | Restate journal | deployment pinning | in code | real server, endpoint kill | Blood glue + Rust FFI | dependency (Restate only) |
| blood-golem | host oplog replay | Asyncify unwind | wasm boundary | Golem oplog | automatic/manual update | LIFO saga API | live crash tests | no (wasm in Golem) | reference |
| vein | TS SDK replay | none in Blood | none | `steps_json` | step ID | failure handler | sim disk + red soak | server only | reference |
| systole | SDK replay | `Parked` failure | none | steps + signals | none | none | server kill | yes | reference |
| chibitempo | SDK replay | `Suspended` failure | key/kind checks | steps + audit events | none | none | server kill | yes | reference |
| bloody-durable | replay by name | `bool` return | none | effects + journal | string pin | LIFO journaled | none | yes | reference |
| bloodgraph | graph checkpoint | `.Pause` | n/a | revisions | identity + migrate | none | 80 real kills | yes | reference |
| dag.blood | DAG state machine | none | n/a | `step_states` | `def_hash` pin | declared saga | reopen only | yes | reference |
| blade | replay by key (JS) | never-resolving promise | none | mutable steps | none | none | chaos.py | runtime in Blood, workflow in JS | reference |
| dracula | state machine | `Waiting` return | engine effect bundle | RunState + stream | `Incompatible` | none | real SIGKILL | yes | reference |
| bloody-agents | replay by name | `Sleeping`/`Waiting` | convention | position-fenced log | `Entry.v` | none | in-process | yes (+JS drivers) | reference |
| agent-fx-blood | replay by name | blocks on approval | convention | event stream | naming | none | doc / author | yes (Postgres) | reference |
| hemo | saga replay | `Halt` failure | convention | event store | new name or drain | `Flow.undo` | model-checked sims | yes (FoundationDB) | reference |
| blood-actor | outbox | timer message | claimed pure | state + outbox | none | none | simulated | yes | reference |
| temporal-sdk-blood | planned (Rust core) | `Suspend` (PR) | planned | n/a | planned | n/a | none | no (FFI plan) | ignore |

## 11. Overlap with the user's goal

The goal (from the brief): durable workflows "like Vercel Workflow" in a Blood "blood pool", fast, memory-safe, with sandbox execution. Overlaps:

1. **A Blood function can park and re-enter.** Done in at least seven projects (model A). The mechanism that appears most often is a typed failure propagated by `?`, plus a worker that checks a "parked" flag. Report 05 listed this as open (part C item 3).
2. **Compiler-assisted purity of a durable function is feasible.** Two projects test it (notationlabs/durable refuses `std.sys.Clock` and friends; temporal-blood forbids a `needs` row). I did not run either compiler. `[unverified]` until a spike runs `blood check` on the fixtures.
3. **Replay across a pluggable store.** bloody-agents `Storage` service and notationlabs/durable adapters are the two nearest to a World. Nothing splits Queue, Storage and Streamer.
4. **Single-file SQLite with a single writer and group commit** is the common storage choice in six projects (systole, chibitempo, dag.blood, notationlabs, vein, dracula). All limit themselves to one process per file.
5. **Version handling** has three working families in Blood: pin by run version string (bloody-durable, notationlabs), pin by definition hash (dag.blood), and patch markers (temporal-blood, notationlabs). WDK pins by deployment and has no patch API.
6. **Sandboxing per job process** has working examples: `bwrap` + seccomp + rlimits (blade), `bwrap` per turn (bring), cgroup v2 via FFI (bleet), `ulimit -d` + `SIGKILL` (blood-workers). Each has limits (Linux only, delegation, no isolation between jobs).
7. **Real-kill tests** are rare. Six projects have them. The most useful harnesses to study are bloodgraph (kill loop with `Command timeout_ns`, three-process race), dracula (`recovery.py`), systole (`crash_tests.blood`), and vein (`std.sim` `CutSweepTarget` with torn writes).
8. **A browser pool plus a workflow engine** has no project. No found project joins a durable workflow with a browser pool.

Nothing found offers: a WDK-like event enum with spec versions, `lock_*`/`rate_*` events, a Streamer, test-time `wakeUp()`, or a protection for log growth.

## 12. Where these findings CONTRADICT the earlier reports

Contradictions of fact:

1. **Report 03, line 203, and synthesis finding 3 ("Nothing in the Blood world has a durable queue, a workflow engine or a supervisor")**. False for the wider ecosystem. Sections 1 and 7 list 17 workflow projects, a pool with deadlines and blue-green deploys (blood-workers) and a supervisor-like init (`bsys`, `undermind` `[unverified]`). It is true that the `anomalyco/blood` repo itself has none `[read]` in report 03.
2. **Report 05 intro and synthesis section 1 ("earlier work wrongly concluded...")**. See item 1. Report 05 claims Blood facts came only from guides. Several open items in its part C are answered by source in section 2 and 3 of this report.
3. **Report 05 part C, "Does not carry over" item 3 (suspension in Blood is open)**. Answered: a typed failure plus a parked flag works in systole, chibitempo, notationlabs/durable, temporal-blood, hemo, bloody-agents (all `[read]`, none run). blood-golem also shows a second way: Asyncify.
4. **Report 05 part C item 2 / synthesis section 7 ("how strongly the compiler enforces determinism through `needs`")**. Partly answered by two projects with compile-fail fixtures. The evidence is fixtures and scripts that I read; I did not compile them `[unverified]`.
5. **Synthesis finding 8 ("All engines re-run the function from the top")**. Not true of the Blood ecosystem: dag.blood, bloodgraph, dracula and blood-actor never replay user code. blood-golem resumes mid-function by Asyncify, with replay on the host. Report 05's own cross-engine list already had Hatchet DAG mode as an exception, so the exception is wider than stated.
6. **Synthesis finding 4 ("no sandbox exists anywhere in this space")**. Narrow in scope there ("this space": Blood Browser, bloodwright, BullMQ, Crawlee). The wider Blood ecosystem has process sandboxes: blade (`bwrap`, seccomp, rlimits, escape tests), bring (`bwrap`), bleet (cgroup v2). They are not browser sandboxes. `[read]`
7. **Synthesis section 3 ("`std.sys` gaps: no rlimits at spawn, no cgroup writes")**. bleet writes cgroup v2 control files from Blood using `Fs` plus a local FFI declaration, with systemd delegation `[read]`. blood-workers sets `RLIMIT_DATA` through `/bin/sh ulimit` `[read]`. blade sets `RLIMIT_NPROC` and `RLIMIT_FSIZE` `[read]`. The gaps are in `std.sys`, not in what a program can do.
8. **Synthesis section 3 ("Language limits: closures cannot name failures")**. True in 0.0.19 to 0.0.25 as written, but four workarounds are in use (section 2). Restate's README adds a limit not in the earlier reports: Blood 0.0.19 refuses closures in a layer op that returns `str` ("a closure is second-class") `[read]`.
9. **Synthesis section 6, Phase A item 6 ("function park test")**. Already done by others. Phase A item 6 can start from their code.
10. **Report 05 section 9 ("compiled-language evidence")** does not list Blood. Add: temporal-blood replays natively in Blood; restate-sdk-blood links the Rust core; blood-golem runs the wasm host.
11. **Synthesis section 2 table ("Workflow | Vercel WDK ... Language-independent? Part of it needs a JS VM")**. No change, but note that no Blood project implements WDK's spec. There is no WDK-compatible World in Blood.

Items that are NOT contradicted, only confirmed:

- Blood churn: pins range from 0.0.19 to 0.0.25 across 17 repos `[read]`.
- A trap kills the whole process (restate-sdk-blood README) `[read]`.
- `kv` and `bsqlite` single-writer limits: all SQLite engines here are one process per file `[read]`.
- No multi-node durable engine in Blood: only blade's fleet uses S3 conditional writes and leases `[read]`; Postgres is used by agent-fx-blood and blood-actor.

## 13. Open questions that this study did not close

1. Do the compile-fail fixtures of notationlabs/durable and temporal-blood really fail on a current Blood? Needs `blood check` on a scratch machine.
2. Do the "Paired" parity tests of temporal-blood pass, and what does replay cost per event in Blood? No timing for compiled replay exists in any source.
3. Does notationlabs/durable's conformance suite run in CI on the Blood port?
4. How does a replayed linear value behave? No project addresses it.
5. Can Blood's `Tasks.Deterministic` scheduler run in production for durable functions (report 05, part C)? No project tries.
6. What does the official `schedule` package in `anomalyco/blood` give (retries with jitter)? Not read.
7. What do the 129 entries on `hol.org` and the 371 on `useblood.dev` contain beyond the first page? Not read. The GitHub topic search could not cover topics other than `blood-lang`.
8. The author numbers (vein throughput, notationlabs kills, systole power-cut test, agent-fx-blood `kill -9` runs, blade workerd cases) are unverified.
