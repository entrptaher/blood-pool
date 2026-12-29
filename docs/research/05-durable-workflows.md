# 05 - Durable workflow engines: evidence study

Status: research only. No design, no code, no recommendation. Date of study: 2026-12-28.

Purpose: establish how existing durable-workflow engines work, so a decision about a Blood "blood pool" durable-workflow capability can be made on evidence.

## 0. Method and evidence tags

Every claim carries one tag:

- `[read-source]` the claim comes from source code in a shallow clone.
- `[read-docs]` the claim comes from vendor documentation.
- `[issue]` the claim comes from a GitHub issue or community forum thread.
- `[blog]` the claim comes from a blog post, talk, or press article (vendor-affiliated unless said otherwise).
- `[unverified]` the claim is a search summary, an inference, or something no source confirmed.

How the evidence was gathered:

- Vercel Workflow DevKit (WDK): read directly by the author of this document from a shallow clone of https://github.com/vercel/workflow at commit `ae9b02952959278fa7a11fd0e5983bf066b80df7` (2026-12-22, `workflow` package 5.13.2). Paths below are relative to that repo.
- Temporal, Inngest, Hatchet, Cloudflare Workflows, Restate, DBOS, Absurd and the new entrants: gathered by three research sub-agents that read shallow clones and docs, then reported with paths and URLs. The author spot-checked these items against the clones: Temporal patch marker name `core_patch` and history limits `limit.historyCount.error` / `limit.historySize.error`; Absurd `for update skip locked` at `sql/absurd.sql` lines 1001 and 1031; DBOS `with_for_update(skip_locked=True)` in `dbos/_sys_db.py`. All other sub-agent items are single-read and should be treated as `[read-*]` as reported by that agent.
- Scratch clones (untrusted, not executed): `<research-cache>/{wf,temporal,inngest-hatchet-cf,restate-dbos-absurd,vercel-limits,blogs}`.
- Vendor comparison pages (for example WDK's "WDK vs Temporal") are not used as evidence of competitors. They are vendor claims.

Blood facts used in section 8 come only from the existing local copies of the Blood guides (`g_effects.md`, `g_concurrency.md`) in the scratchpad `dl` directory. No Blood source was re-read for this study.

Note on the WDK version: the repository has moved far since the 2025 beta. It is at "spec version 11" with a QuickJS VM option, snapshotting, a single-orchestrator model, `lock_*` and `rate_*` events. Older blog posts about WDK describe a different architecture (every step as a separate queue-triggered function). [read-docs] `packages/core/src/runtime/eager-processing.md` (dated March 2026).

---

## 1. Vercel Workflow DevKit (WDK)

### 1.1 Execution model: replay of workflow code against an event log

- A workflow function is re-executed from its first line on every resume. It is not a coroutine that parks. A replay pass is "a pure function of (workflow code, run identity, event log prefix)". [read-docs] `packages/world-sim/DESIGN.md` section 2.
- Steps are the side-effect boundary. A step is "a named RPC call": it runs once, its result is persisted, it can be retried. On replay the step call returns the recorded result and the body does not run. [read-docs] `docs/content/docs/v5/how-it-works/understanding-directives.mdx`.
- First time through, a step consumer reaches the end of the log and returns "not consumed". The promise never resolves, so the workflow cannot proceed. When nothing can progress, a `WorkflowSuspension` is raised carrying the queue of pending operations. The runtime commits the pending `*_created` events, runs what it can, then replays again against a longer log. [read-docs] `packages/world-sim/DESIGN.md`.
- "Resume in the middle of a function" is therefore: re-run from the top, feed recorded results to each `await`, stop at the first `await` with no recorded result.
- Since March 2026 steps usually run inline in the same invocation as the replay (not through a queue message per step). A step is handed to the queue only when the invocation runs out of inline budget or approaches its timeout. [read-docs] `docs/content/docs/v5/foundations/workflows-and-steps.mdx` line 130; `packages/core/src/runtime/eager-processing.md`.
- Spec 9 and later use a "single orchestrator" model. Only the run's orchestrator invocation decides (writes `step_created`, `wait_created`, `wait_completed`, hook events, terminal events). A background step only runs its body and reports its outcome. The World fences orchestrator writes so that at most one orchestrator is the writer even when two invocations overlap. [read-source] `packages/world/src/spec-version.ts` (`SPEC_VERSION_SINGLE_ORCHESTRATOR`); `packages/core/src/runtime/spec9/README.md`.
- Optional alternative engine: the QuickJS VM (WASM) with heap snapshots. After 1,000 events the VM memory is saved at suspension. The next resume restores the snapshot and replays only newer events. This is a form of checkpointing layered on top of replay. The event log stays authoritative. A missing, corrupt, oversized (over 32 MB uncompressed) or incompatible snapshot falls back to full replay. [read-docs] `docs/content/docs/v5/advanced/quickjs-runtime.mdx`.
- A snapshot "can only be restored by the exact QuickJS engine build that captured it". An engine upgrade makes every in-flight run fall back to full replay at once. [read-docs] same page, section "Upgrading".
- A snapshot contains a copy of `process.env` and "is executable state, so write access to snapshot storage is equivalent to running code in the workflow VM". [read-docs] same page.

### 1.2 Determinism enforcement

Compiler transform (SWC plugin, Rust):

- Directives `"use workflow"` and `"use step"`. The plugin has three modes: step, workflow, detect. [read-docs] `docs/content/docs/v5/how-it-works/code-transform.mdx`; [read-source] `packages/swc-plugin-workflow/spec.md`.
- Workflow mode: step function bodies are replaced by a call to `globalThis[Symbol.for("WORKFLOW_USE_STEP")]("step//./path//name")(args)`. Workflow bodies stay intact. [read-docs] code-transform.mdx.
- Step mode: step bodies stay intact and are registered by ID in a global map. Workflow bodies are replaced with a `throw` so a direct call fails. A dead-code pass removes code reachable only from replaced workflow bodies. [read-docs] code-transform.mdx.
- IDs are `step//./{filepath}//{fn}` and `workflow//./{filepath}//{fn}`. Identity of a step is its source path plus name. [read-docs] code-transform.mdx.
- The plugin validates usage at build time: workflow functions must be async, no instance-method workflows, no nested classes with directives, misplaced or misspelled directives are errors. [read-source] `packages/swc-plugin-workflow/spec.md` section "Validation errors".
- Closure variables captured by nested steps are extracted by the compiler and serialized into the step context. [read-source] spec.md section "Closure variables".

Runtime sandbox:

- Default engine: a Node `vm` context. `Math.random` is a seeded PRNG (`seedrandom`), seed `${runId}:${workflowName}:${deploymentId}`. `Date.now()` and `new Date()` return a fixed timestamp that is advanced only from each consumed event's `createdAt`. `crypto.randomUUID` is seeded. `Temporal.Now` is pinned to the same clock. `process.env` is a frozen copy. [read-source] `packages/core/src/vm/index.ts`; [read-docs] `packages/world-sim/DESIGN.md`.
- `fetch`, `setTimeout`, `setInterval` and similar are replaced with functions that throw a pointed error ("use the fetch step", "use sleep"). A list of Node globals is left undefined and mapped to a remedy message. [read-source] `packages/core/src/workflow.ts` lines ~809-850; `packages/core/src/unavailable-global-error.ts`.
- Entity IDs for steps, hooks and waits come from one seeded sequence: "the Nth entity the workflow asks for gets the same id in every pass". [read-docs] `packages/world-sim/DESIGN.md`.
- The divergence check is a step-name comparison at the same ordinal. A flipped branch "does not produce a different step; it produces a different step wearing the same name badge". [read-docs] `packages/world-sim/DESIGN.md`.
- Both engines "implement the same event-replay execution model (seeded PRNG, deterministic clock, and correlation-ID sequences are identical)". QuickJS has no `Intl`, no `crypto.subtle`, no `WebAssembly`/`Atomics` inside workflow functions. [read-docs] quickjs-runtime.mdx.

What breaks determinism, per the docs and issues:

- Reordering, adding, or removing steps, sleeps or hooks between deploys fails the replay with `REPLAY_DIVERGENCE`, then `CORRUPTED_EVENT_LOG` after 3 recovery replays by default. [read-docs] `docs/content/docs/v5/errors/replay-divergence.mdx`, `corrupted-event-log.mdx`; `WORKFLOW_REPLAY_DIVERGENCE_MAX_RETRIES` default 3 in `runtime-tuning.mdx`.
- Divergence is treated as possibly transient (async delivery order of events from another writer). The runtime queues another replay before declaring corruption. [read-docs] replay-divergence.mdx.
- Module-scope state that reads the clock or randomness blocks the startup snapshot optimization. [read-docs] quickjs-runtime.mdx.
- try/finally around steps, `Promise.race` of hooks and sleeps, and `setAttributes` ordering have all produced divergence bugs (section 1.7).

### 1.3 Event log contents

Event types (the full enum): [read-source] `packages/world/src/events.ts` lines 20-58.

| Group | Events |
|---|---|
| Run | `run_created`, `run_started`, `run_completed`, `run_failed`, `run_cancelled`, `attr_set` |
| Step | `step_created`, `step_started`, `step_completed`, `step_failed`, `step_retrying` (optional) |
| Hook | `hook_created`, `hook_received`, `hook_disposed`, `hook_conflict` (written by the World) |
| Wait | `wait_created`, `wait_completed` |
| Rate (spec >= 10) | `rate_created`, `rate_acquired`, `rate_failed` |
| Lock (spec >= 11) | `lock_created`, `lock_acquired`, `lock_released`, `lock_failed` |
| System (spec >= 7) | `noop` (backend-only filler for an abandoned log position) |

Details:

- Each event has a `correlationId`: the stepId, hookId or waitId. Run events use the runId. IDs are prefixed ULIDs (`wrun_`, `step_`, `hook_`, `wait_`, `strm_`). Event IDs are slot numbers: `evnt_` plus the 1-based log position zero-padded to 26 digits. [read-docs] `docs/content/docs/v5/how-it-works/event-sourcing.mdx`; [read-source] `packages/world/src/spec-version.ts`.
- Entity state (run, step, hook, wait) is materialized in storage from events. Terminal states cannot be left. [read-docs] event-sourcing.mdx.
- A step that succeeds first time writes 3 events. A retry adds a `step_started` (plus `step_retrying` when emitted). A sleep writes 2 events. A hook writes at least 2, plus one per resume. [read-docs] event-sourcing.mdx section "How fast a log grows".
- Duplicate events are tolerated: concurrent invocations can commit a second `step_created` or `step_started`. Replay groups event types into "classes" and treats a repeat in an already-consumed class as inert. A repeat that decides a class differently is not skipped. [read-docs] event-sourcing.mdx section "Duplicate events".
- Positions must be dense. A World that pre-assigns positions must "seal" abandoned positions with `noop` events. A hole makes the run un-replayable. [read-docs] `docs/content/worlds/v5/building-a-world.mdx` section "Event ID allocation".
- A run ends as soon as the workflow function returns. Un-awaited steps may never start. A step still running can write `step_completed` after the run's terminal event. [read-docs] event-sourcing.mdx section "When a run ends".

### 1.4 Retries, idempotency, sleep, hooks

Step retries:

- Default `maxRetries = 3` (4 total attempts). `FatalError` skips retry. `RetryableError` with `retryAfter` sets the delay. Steps are re-enqueued immediately on failure by default. [read-docs] `docs/content/docs/v5/foundations/errors-and-retries.mdx`.
- A step whose arguments or return value cannot be serialized fails like a `FatalError` (no retry). [read-docs] same page.
- A crashed invocation (timeout, OOM) leaves a second `step_started`. The step is retried per policy but "no error will be visible". [read-docs] `docs/content/docs/v5/errors/step-executed-multiple-times.mdx`.
- Delivery is at-least-once. Side effects must be idempotent. [read-docs] errors-and-retries.mdx; `building-a-world.mdx` "Implementation considerations".

Idempotency keys:

- `stepId` is stable across retries and is the documented key for third-party idempotency headers (for example Stripe). [read-docs] `docs/content/docs/v5/foundations/idempotency.mdx`.
- Caveat: with "speculative decisions" enabled, a step can run for a branch that is never recorded, and the step recorded in its place has the same `stepId`. The docs tell users to add the action name to the key. [read-docs] idempotency.mdx; `docs/content/docs/v5/advanced/speculative-decisions.mdx`.
- Queue messages for background steps carry a stable idempotency key; they are re-sent by later orchestrator deliveries only while the step is under 23 hours old (inside the queue's 24-hour dedup window). [read-docs] `packages/core/src/runtime/spec9/README.md` section "What changes for a spec 9 run".
- Run-level idempotency: a hook token is the key. `start(workflow, args, { hook: { token } })` fails with `HookConflictError` if another run owns the token. [read-docs] idempotency.mdx.

Sleep:

- `sleep()` writes `wait_created` (with the wake time) and is woken by a delayed queue message. A World that ignores `delaySeconds` "redelivers immediately and causes every sleeping run to enter a busy loop". [read-docs] `building-a-world.mdx` "Implementation considerations".
- The Vercel World caps the delay of one queue continuation message; longer sleeps hop. Each hop is keyed by the wait and the hop's deadline. [read-docs] `docs/content/worlds/v5/vercel.mdx` (env var for max delay); spec9 README.
- On spec 9 and later, `wait_completed` is written only by the orchestrator. An out-of-band `wait_completed` is refused with HTTP 409. [read-docs] `building-a-world.mdx` "in-band writer fence".
- Tests skip sleeps with `getRun(runId).wakeUp()` after `waitForSleep(run)`. [read-docs] `docs/content/docs/v5/testing/index.mdx`.

Hooks:

- `hook_created` reserves a unique token. A token held by another run (or retained by `minRetention`) yields `hook_conflict`. `resumeHook()` or a webhook writes `hook_received` out of band and enqueues a delivery that loads the log. A hook can receive many payloads. [read-docs] event-sourcing.mdx; building-a-world.mdx.
- A second run can take a token with `experimental_force`. The victim gets a `hook_disposed` carrying `forceClaimedBy`. A reader older than spec 8 would hang forever on it, so the World refuses to force-claim from such a run. [read-source] `packages/world/src/spec-version.ts` (`SPEC_VERSION_SUPPORTS_HOOK_FORCE_CLAIM`).

Rate limits and locks as first-class events:

- `experimental_rateLimit({ key, limit, period })` uses GCRA (one "next free slot" number per key). A call whose slot is later suspends the run like `sleep()`. Events `rate_created`, `rate_acquired`, `rate_failed`. Available from `workflow` 5.8.0 and marked experimental. [read-docs] `docs/content/docs/v5/foundations/rate-limits.mdx`; [read-source] `packages/world/src/events.ts`.
- `experimental_lock()` limits concurrent holders per key across runs. Events `lock_created`, `lock_acquired`, `lock_released`, `lock_failed`. Available from 5.11.0 and marked experimental. [read-docs] `docs/content/docs/v5/foundations/concurrency.mdx`.
- Both are gated by a spec version. A World only accepts these events on a run stamped at or above that version, so older readers never meet them. [read-source] `packages/world/src/spec-version.ts`.

### 1.5 The World interface, local and Postgres worlds, minimum viable backend

World = Storage + Queue + Streamer, plus `specVersion` and optional capabilities. [read-docs] `building-a-world.mdx` section "What is a World?".

Storage requirements:

- `events.create` must persist the event and atomically update the affected entity, and return both. `events.list` with cursor. `runs.get/list`, `steps.get/list`, `hooks.get/getByToken/list`. [read-docs] building-a-world.mdx section "Storage interface".
- Event IDs must be dense per-run slot numbers allocated at commit (unique constraint or conditional write), or pre-assigned with `noop` sealing. "There is no capability flag or fallback path." [read-docs] building-a-world.mdx.
- Hook tokens must be unique. Terminal-run start fence: reject `step_started` on a terminal run. [read-docs] building-a-world.mdx.
- Optional: `createBatch` (atomic multi-event write), the in-band writer fence (two counters per run, `expectedSeqInBand`, `InBandSupersededError`), `consumedThrough`, `waitForTerminalStatus`, analytics. [read-docs] building-a-world.mdx.

Queue requirements:

- `queue(name, payload, { delaySeconds, idempotencyKey })`, `createQueueHandler(prefix, handler)`, `getDeploymentId()`. At-least-once delivery, configurable retry, attempt tracking, honor `delaySeconds`, honor `idempotencyKey` (a duplicate keeps the pending message's delivery time). [read-docs] building-a-world.mdx sections "Queue interface" and "Implementation considerations".
- Queue names: `__wkf_workflow_*` (and `__wkf_step_*` in older specs). [read-source] `packages/world/src/queue.ts`.
- For single-orchestrator runs the World must guarantee at most one active workflow runner per `runId` (capability `maxConcurrency` / `invoke`). [read-docs] building-a-world.mdx "Invocation delivery".

Streamer: ordered, resumable chunk streams per run. [read-docs] building-a-world.mdx section "Streamer interface".

Local world: file-system based. In-process timers and queue. `WORKFLOW_MAX_EVENTS` default 25,000. [read-docs] `docs/content/docs/v5/configuration/runtime-tuning.mdx`; `docs/content/worlds/v5/local.mdx`.

Postgres world (called a "reference implementation ... not optimized for scale, speed, or security"): [read-docs] building-a-world.mdx callout.

- Queue is graphile-worker 0.16.6 (dependency in `packages/world-postgres/package.json`). Own SQL touches graphile's private tables with `FOR UPDATE ... SKIP LOCKED` for job leases and cleanup. [read-source] `packages/world-postgres/src/job-lease.ts` lines 175-234; `legacy-job-queues.ts` line 79; `src/run-lease.ts`.
- Storage via drizzle with tables including `workflow_runs`, `workflow_events` (PK `(run_id, event_id)`), `workflow_event_slots`, `workflow_steps`, `workflow_hooks` (unique token claim), `workflow_waits`, `workflow_rate_limits`, `workflow_lock_keys`, `workflow_lock_calls`, `workflow_invocations`, `workflow_snapshots`, `workflow_job_lock_holders`, `workflow_run_delivery_leases`, `workflow_stream_chunks`. [read-source] `packages/world-postgres/src/drizzle/schema.ts`.
- `LISTEN/NOTIFY` is used for run-status waits and invocation inputs and results. [read-source] `src/invocation-notifications.ts`, `src/invocations.ts`.
- Unique indexes enforce one-shot events per entity (`workflow_events_entity_creation_unique`) and hook resume uniqueness. [read-source] schema.ts lines 294-306.
- Default crash recovery: a killed process's job stays locked for 4 hours (graphile default), except a run's orchestrator jobs which the World releases after 300 seconds. Set `WORKFLOW_POSTGRES_JOB_LOCK_STALE_SECONDS=30` with more than one process. [read-docs] `docs/content/worlds/v5/postgres-production.mdx` section "Recover from crashed processes".
- Rolling shutdown gives running deliveries 5 s by default, then aborts them. Aborted deliveries run again. [read-docs] same page.

Minimum viable backend (facts, not a recommendation):

- The documented contract needs: an append-only per-run log with dense positions and a uniqueness fence; atomic entity updates with the append; a unique hook-token index; a delayed, deduplicating, at-least-once queue; a per-run single-runner guarantee (for spec 9+). [read-docs] building-a-world.mdx.
- Streams, analytics, batch writes, the in-band fence, and snapshots are optional. A World without the fence "stays fully supported and keeps creating spec 8 runs". [read-docs] building-a-world.mdx.
- Open: the exact minimum for a spec 8 World versus a spec 11 World was not tested by implementing one. [unverified]

### 1.6 Versioning of in-flight runs

- WDK has no patch-marker API (no `patched()` / `getVersion`). A search of the v5 docs finds the term only in a comparison page about Temporal. [read-docs] grep of `docs/content/docs/v5`.
- Default mechanism: deployment pinning. "Workflow runs are pinned to the deployment that starts them." A paused run resumes on the original copy of the code. [read-docs] `docs/content/docs/v5/foundations/versioning.mdx`. Each queue delivery for a run goes only to the deployment that created it (Vercel). [read-docs] spec9 README.
- On the Postgres world pinning is off unless `WORKFLOW_POSTGRES_DEPLOYMENT_ID` is set. "Without it, a deploy continues existing runs on the new code." Then "Reorder them, and the runs already in flight fail with a replay divergence." The old build's workers must stay up until its runs finish. [read-docs] versioning.mdx callout; `postgres-production.mdx` section "Pin runs to the build that started them". A Helm chart pins each release to its image tag and keeps old workers. [read-docs] same page.
- Fixing in-flight runs after a bug: cancel and rerun on the latest deployment with `start(wf, args, { deploymentId: "latest" })`. "deploymentId: latest" is Vercel-specific and may be renamed. [read-docs] versioning.mdx.
- Long-lived workflows: "self upgrading" via explicit recursion. The run does a bounded piece of work, then `start(self, [state], { deploymentId: "latest" })` and exits. Serialized state is the migration boundary. Described as similar to `continueAsNew`. [read-docs] versioning.mdx; `docs/content/docs/v5/cookbook/advanced/upgrading-workflows.mdx`.
- A cross-deployment `start()` stamps the lower of the caller's and target's spec versions. [read-docs] spec9 README section "Upgrading to spec 9".
- Spec versions: each run is stamped with a `specVersion` at creation (currently up to 11). The runtime drives runs of every version from 6 to the max. Capability-only versions (10, 11) may be raised on a running run. Structural versions (9) never are. Once spec 9 runs exist "do not roll back below this release". [read-source] `packages/world/src/spec-version.ts`; [read-docs] spec9 README section "The rollback floor".
- A reader older than a spec feature "rejects the run via `requiresNewerWorld()`" instead of failing on individual payloads. [read-source] spec-version.ts.
- Replay compatibility within a pinned deployment is only about the SDK's own protocol version, not the user's workflow code. Since user code never changes under a pinned run, "replay divergence" in normal operation is a runtime bug class, not a user error. [read-docs] `corrupted-event-log.mdx`: "This error indicates a bug in the Workflow SDK or Workflow server, not in your workflow code".
- Open: nothing in the docs covers migrating an in-flight run's state across a code change other than continue-as-new-style restart. [unverified]

### 1.7 Failure and scale limits

Vercel World limits (managed service): [read-docs] https://vercel.com/docs/workflows/pricing (fetched 2026-12-28, `lastUpdated: 2026-12-15`).

| Limit | Value |
|---|---|
| Events per run | 25,000 on Node.js (default). No limit on QuickJS with snapshotting, `workflow` >= 5.2.3 |
| Event creations per run per second | 200 |
| Hook creations per second | 200 (across runs in a project and environment) |
| Max payload size | 50 MB |
| Max total entity storage per run | 2 GB |
| Max workflow replay duration | 240 seconds |
| Max run duration, max sleep duration | no limit |
| Max stream chunk | 10 MB; 1,000 chunks per second per stream |
| Hook token | 255 bytes; attributes per run: 64; attribute write: 8 KiB |

- The docs say Node.js runs over 2,000 events or 1 GB of entity storage "can have slower replay times". [read-docs] same page. Split into child workflows "once a run would grow past a few thousand events". [read-docs] event-sourcing.mdx.
- Warnings are logged at 50%, 80% and 95% of the event ceiling. `MAX_EVENTS_EXCEEDED` "cannot be caught". [read-docs] `docs/content/docs/v5/errors/max-events-exceeded.mdx`.
- Replay has a time budget per invocation (`WORKFLOW_REPLAY_TIMEOUT_MS`); after `WORKFLOW_REPLAY_TIMEOUT_MAX_RETRIES` the run fails with `REPLAY_TIMEOUT`. Replay time grows with log length. [read-docs] `errors/replay-timeout.mdx`.
- Local world default 25,000 events (`WORKFLOW_MAX_EVENTS`). [read-docs] runtime-tuning.mdx.
- Measured cost of replay: "tens of milliseconds at a few hundred events, seconds at several thousand". A snapshot restore costs "tens of milliseconds" regardless of length. [read-docs] quickjs-runtime.mdx section "Choosing a threshold".
- Published benchmarks (vendor, Vercel production, iad1): step-to-step overhead p75 818 ms (v4.8.18), 260 ms (v5.2.0), 7 ms (v5.8.0), with speculative decisions on from v5.10.0. [read-docs] `docs/content/docs/v5/performance.mdx`.
- Step timeouts: limited by the host function duration (Vercel Functions). WDK defines no per-step timeout of its own in the docs read. [read-docs] pricing page ("Max runtime of individual step: see Vercel Functions limits").
- Concurrency controls: `experimental_lock` and `experimental_rateLimit` are the only first-class cross-run controls. Both marked experimental. A design RFC for weighted cost and back-off exists. [issue] https://github.com/vercel/workflow/issues/6129.

### 1.8 Observability and testing

- Observability: web UI, CLI (`workflow inspect`, `workflow cancel`), OpenTelemetry spans, run "attributes" (up to 64 per run), usage view per run. [read-docs] `docs/content/docs/v5/observability/`.
- Testing: steps unit-test as plain functions (the directive is a no-op without the compiler). Integration tests use a Vitest plugin that runs workflows in-process, with `waitForHook`, `waitForSleep`, `resumeHook`, `wakeUp` to skip sleeps. [read-docs] `docs/content/docs/v5/testing/index.mdx`.
- `@workflow/world-sim`: a deterministic in-memory World, virtual clock (patches `Date.now()` readings, not timers), a queue that "records messages, never delivers on its own", named writers with "park / permit" scripting, replay verification of finished logs, and invariants re-derived from the log. It exists to attack the property "same log prefix means same decisions" under adversarial interleavings. [read-source] `packages/world-sim/DESIGN.md` section 1 and 2.
- `@workflow/world-testing`: an E2E conformance suite that third-party Worlds must pass. Files include `idempotency`, `hooks`, `event-ids`, `event-limit`, `in-band-fence`. [read-source] `packages/world-testing/src/`; [read-docs] building-a-world.mdx "Testing your World".

### 1.9 Weak spots and sharp edges (issues and docs)

All items [issue] unless tagged, from https://github.com/vercel/workflow:

- Postgres world, step state not transactional: `step_created` entity row and event were written as two statements without a transaction. A crash between them wedged a run permanently (closed). #3081.
- Postgres world, startup recovery re-enqueued runs a live peer was executing. Two processes replayed concurrently and the run died `CORRUPTED_EVENT_LOG` (closed). #3758. Related open items: #3138 (owner-aware boot recovery), #5237 (recovery enqueues the entire active set on every boot).
- Postgres world, a killed process's step job stays locked for 4 hours on default settings (open, 2026-12-22). #6250.
- Postgres world, apps sharing a database and job prefix claim each other's jobs with no warning (open). #5978.
- Replay divergence from workflow code shapes: try/finally around steps consumed the wrong step (closed) #4663; `Promise.race([Promise.all(hooks), sleep()])` produced `CORRUPTED_EVENT_LOG` (closed) #3070; `Hook.then` delivered a payload to an iteration that had already lost a race (closed) #4264; `setAttributes()` resolution out of log order caused divergence (closed) #4770.
- A replay after a terminal `step_failed` could exit with no write and leave a run "running" forever (closed). #3747.
- A truncated CBOR event replay hung workflows indefinitely (closed). #1735.
- Stranded hook resumes: committed `hook_received` with no delivered wake (open). #3911.
- Stream writes carry no idempotency key, so a retried step re-appends chunks (open). #3387.
- node:vm workflow code ran about 35x slower in the contextified global (closed, fix: `DONT_CONTEXTIFY`). #5929.
- `cancelAbortReaders()` leaks workflow VM contexts (open). #6228.
- Custom `[WORKFLOW_SERIALIZE]` step arguments discarded the retained VM so agent loops replayed the full log every iteration (closed). #4316.
- Replay of a frozen step result holding a typed array checks every byte (open). #6246.
- [read-docs] Documented sharp edges: un-awaited steps are lost when the function returns; a losing `Promise.race` step still runs; speculative decisions can run an unrecorded step whose side effects no step in the run shows; Postgres world is not hardened (route auth must be added by the user).
- [blog] Competitor critique (Inngest): directives are processed after TypeScript checking, stack traces point at transformed code, and "you must use Vercel as your compute layer". Vendor-opposed source. https://www.inngest.com/blog/explicit-apis-vs-magic-directives
- [blog] A Vercel author describes the Temporal experience WDK reacts to: patching ("thicket of version flags"), worker fleet operation, encryption setup. https://vercel.com/blog/the-best-workflow-engine-is-a-programming-language
- No independent HN or forum thread on WDK was found by one search. [unverified]

---

## 2. Temporal

Sources: sub-agent read of `temporalio/{temporal,sdk-typescript,sdk-core,documentation}` (commits in the agent report: temporal `3d5633b`, sdk-typescript `6f35fd2`, sdk-core `043a5cd`, documentation `2b87ee3`). "SRV" = temporal server, "CORE" = sdk-core Rust crate.

1. Execution model: deterministic replay of workflow code against an event history.
   - Workers run workflow code until it blocks, then send Commands. The server maps Commands to Events. After a crash another worker replays the history. [read-source] SRV `docs/architecture/README.md`; [read-docs] `docs/encyclopedia/event-history/event-history.mdx`.
   - Two task types: Workflow Task (resume code, return Commands) and Activity Task. History service appends events, writes a Transfer Task, pushes to Matching. Timers create Timer Tasks. [read-source] SRV `docs/architecture/history-service.md`, `workflow-lifecycle.md`.
   - CORE (Rust, shared by TS, Python, .NET, Ruby) turns history into activations and compares returned commands with history through per-command state machines. [read-source] CORE `ARCHITECTURE.md`.
   - Sticky execution: the worker caches workflow state and polls a sticky queue; after a 5 s default the server reschedules to the normal queue. An uncached run fetches and replays the full history. [read-docs] `docs/encyclopedia/workers/sticky-execution.mdx`.
2. Determinism:
   - TypeScript: webpack bundle in a Node `vm` context (not isolated-vm), `reuseV8Context` default true, one context per worker thread reused across workflows. `Date`, `Math.random`, timers and `Temporal.Now` patched. `WeakRef` and `FinalizationRegistry` throw. Only `assert`, `url`, `util` allowed from Node built-ins. [read-source] `packages/worker/src/workflow/reusable-vm.ts`, `packages/workflow/src/global-overrides.ts`, `packages/worker/src/workflow/bundler.ts`.
   - Python: sandbox via `exec` and module proxies, documented as "not completely isolated". Go: no sandbox, deterministic coroutine runner plus a static checker `workflowcheck`. Java: no sandbox, workflow threads run one at a time under a lock. [read-docs] `docs/develop/python/best-practices/python-sdk-sandbox.mdx`, `docs/develop/go/best-practices/multithreading.mdx`, `docs/develop/java/index.mdx`.
   - Replay compares each Command with the history event at that position. Activities match by type and ID only. [read-docs] `docs/encyclopedia/workflow/workflow-definition.mdx`.
   - Error: `[TMPRL1100] Nondeterminism error: ...`. Server records `WorkflowTaskFailed` with cause `NON_DETERMINISTIC_ERROR`. The task is retried and the workflow stays open and stuck until the code is fixed. [read-source] CORE `src/worker/workflow/mod.rs`; [read-docs] `docs/references/workflow-task-errors.mdx`.
   - A deadlock detector fires `[TMPRL1101]` when one activation exceeds 5 s. [read-source] TS.
3. Storage and queue: persistence DB required (Cassandra, MySQL, PostgreSQL; SQLite dev only). Tables for tasks, executions (mutable state), append-only history, namespaces, visibility. History shard count is fixed at first start (docs advise 512, image default 4). One shard allows one concurrent operation per partition. Queues in the history service: transfer, timer, visibility, outbound, archival. [read-docs] `docs/encyclopedia/temporal-service/persistence.mdx`, `docs/production-deployment/self-hosted-guide/small-deployment.mdx`; [read-source] SRV `service/history/*_queue_factory.go`.
   - Minimum: `temporal server start-dev` (single binary, SQLite, dev only); or one `temporalio/server` plus one PostgreSQL, no HA. [read-docs] `docs/develop/run-a-development-server.mdx`, small-deployment.mdx.
4. Versioning:
   - `patched(id)` records a marker command, name `core_patch` (verified), and upserts search attribute `TemporalChangeVersion`. Replay table: marker in history and `patched()` in code gives true; no marker and `patched()` in code gives false; marker in history but no `patched()` in code is an error. `deprecate_patch` is always allowed. [read-source] CORE `crates/protos/src/protos/constants.rs`, `patch_state_machine.rs`.
   - Go/Java `GetVersion` use their own marker names. [read-docs] `docs/encyclopedia/workflow/patching.mdx`.
   - Worker Versioning: Worker Deployments with Build IDs. Pinned workflows finish on one version. Auto-Upgrade workflows move to the current version and still need patching. Version states: Inactive, Active, Draining, Drained. GA across SDKs 2026-03-30 [blog] https://temporal.io/blog/ga-worker-versioning-public-preview-upgrade-on-continue-as-new. [read-docs] `docs/encyclopedia/workers/worker-versioning.mdx`.
   - Continue-as-new suggested at 4,096 events or 4 MB (server dynamic config `limit.historyCount.suggestContinueAsNew`). [read-source] SRV `common/dynamicconfig/constants.go`.
   - Replay testing: replay downloaded histories in CI. [read-docs] `docs/develop/typescript/best-practices/testing-suite.mdx`.
5. Limits: history error at 51,200 events or 50 MB, warning at 10,240 events or 10 MB (verified keys exist). Blob error 2 MiB, warning 512 KiB. gRPC 4 MB on Cloud. Pending activities, children, outgoing signals, cancel requests 2,000 each. Incoming signals 10,000 per execution. Activity timeouts: schedule-to-close, start-to-close, heartbeat. Retry defaults: 1 s initial, backoff 2.0, max interval 100 s, unlimited attempts; workflows have no default retry. Timers up to 100 years on Cloud. [read-source] SRV `constants.go`; [read-docs] `docs/evaluate/cloud/limits.mdx`, retry-policies.mdx.
6. Testing: `TestWorkflowEnvironment.createTimeSkipping()` downloads a test server; time skips while no activity runs. Replayer. Web UI with search attributes. [read-docs] testing-suite.mdx.
7. Weak spots:
   - [issue] sdk-typescript #2821 (open, 2026-12-21): after a TMPRL1101 timeout with the default `reuseV8Context`, an aborted workflow's pending microtasks run during another workflow's activation and write commands into that other workflow's history, then its replay fails nondeterministically. https://github.com/temporalio/sdk-typescript/issues/2821
   - [issue] sdk-typescript #2455 histories written by >= 1.23.0 failed replay on >= 1.23.0 with concurrent local activities. https://github.com/temporalio/sdk-typescript/issues/2455
   - [issue] sdk-go #2537 (open) nondeterminism after upgrading SDK v1.39 to v1.46. https://github.com/temporalio/sdk-go/issues/2537
   - [issue] sdk-typescript #1557 top-level `new AsyncLocalStorage` re-runs per isolate, OOM found only in production. https://github.com/temporalio/sdk-typescript/issues/1557
   - [issue] temporal #5643 visibility inconsistency on self-hosted; #3366 production SQLite requested.
   - [issue] forum: nondeterminism stuck until code reverted after adding `getVersion`. https://community.temporal.io/t/non-determinism-after-versioning/7527
   - [blog] Operational burden and per-action cost at volume (vendor-affiliated): https://www.quo.com/blog/postgres-to-cassandra/.
8. Language-specific versus independent: the server, event history, Command/Event protos, task queues, timers, signals, retries and limits are language-independent. CORE (Rust) holds state machines, replay matching, patch logic, sticky cache and is shared by several SDKs. Per language: how "a function suspends" (promises in TS, coroutines in Go, locked threads in Java, asyncio in Python), the sandbox or checker, patched globals, bundling. [read-source] CORE `ARCHITECTURE.md`; [read-docs] encyclopedia pages above.

2026 items: Serverless Workers (Lambda first), External Storage (claim check) preview, Nexus. [read-docs] `docs/encyclopedia/data-conversion/external-storage.mdx`; [blog] https://temporal.io/blog/replay-2026-product-announcements. Cloud price example: $50 per million Actions, tiered down. [read-docs] `docs/evaluate/cloud/pricing.mdx`.

---

## 3. Inngest

Sources: sub-agent read of `inngest/inngest`, `inngest/inngest-js` v4.28.1 and docs. "INN" server repo, "JS" TS SDK.

1. Execution model: memoized step functions with re-invocation. The server calls the function's HTTP endpoint with saved step results (map of hashed step ID to data). The SDK returns the saved result for a matching hashed ID and stops the handler at the first new step. The function re-runs from the top each time. [read-docs] https://www.inngest.com/docs/learn/how-functions-are-executed; [read-source] INN `pkg/execution/driver/driver.go`.
   - Over about 4 MB of state the server sends `use_api: true` and the SDK fetches state itself. [read-source] same file.
   - TS SDK v4 (GA 2026-03-16) turns on "checkpointing" by default: steps run back to back in one handler call and results are reported by API. Replay still occurs after waits, retries and parallel steps. Python has no checkpointing. [read-docs] https://www.inngest.com/docs-markdown/durable-execution/guides-and-advanced/checkpointing; [blog] https://www.inngest.com/changelog/2026-03-04-typescript-sdk-v4.
   - Sleep and `waitForEvent` are opcodes. The backend schedules them. [read-source] JS `components/execution/ARCHITECTURE.md`.
2. Determinism: not enforced. No patching of `Date` or `Math.random`. Docs say to put non-deterministic code in `step.run`. The ESLint plugin has only no-nested-steps, no-variable-mutation-in-step, await-inngest-send. Step state key is SHA-1 of step ID, repeated IDs get `:N`. If the server requests a step the code no longer has, the SDK returns `StepNotFound`. Parallel steps use "planning" (`StepPlanned` ops, server requests each by ID). [read-docs] same page; [read-source] JS `components/execution/engine.ts`, eslint-plugin rules.
3. Storage and queue: single binary `inngest start`, embedded Redis-compatible store for queue and run state, SQLite for config and history. Production: `--redis-uri` and `--postgres-uri`. Run state and queue live in Redis (Lua scripts). Postgres holds config, events, history. `inngest start` is labeled Beta. [read-docs] https://www.inngest.com/docs-markdown/durable-execution/platform-and-operations/self-host-inngest; [read-source] INN `cmd/start/cmd.go`, `pkg/execution/state/redis_state/`.
4. Versioning: a resumed run uses the current deployed code and reuses results whose step IDs still match. Add a step: runs when reached. Rename: new step, re-runs (side effect can repeat). Remove: result unused. Reorder: only a warning. For a rewrite, create a new function ID and keep the old one until its runs finish. [read-docs] https://www.inngest.com/docs-markdown/durable-execution/guides-and-advanced/versioning; [read-source] INN `pkg/execution/executor/executor.go` (`LoadFunction`).
5. Limits (Cloud): 1,000 steps per function, 4 MiB per step output, 32 MiB state per run, 2 h max step, sleep up to 1 year, event size 256 KiB (Free) or 3 MiB. OSS defaults: 512 KB event, 1,000 steps default, 10,000 absolute. First-class flow control: concurrency (keys, scopes), throttle, rate limit, debounce, priority, singleton, batching. [read-docs] limits page and flow-control pages; [read-source] INN `pkg/consts/consts.go`.
6. Testing: dev server (port 8288, UI). `@inngest/test` mocks step handlers and events; sleep ops return without waiting. Go has no test engine. [read-source] JS `packages/test`.
7. Weak spots: [issue] self-host `inngest start` without `--redis-uri` never snapshots in-memory Redis, a restart drops sleeping runs (single reporter) https://github.com/inngest/inngest/issues/5492; events acked with 200 that start no run after Redis restart https://github.com/inngest/inngest/issues/5335; unbounded memory growth on self-host https://github.com/inngest/inngest/issues/3892; `cancelOn` can be dropped https://github.com/inngest/inngest/issues/5334. Rename-a-step re-executes side effects (above).
8. Language split: the protocol is language-independent: HTTP, a signed call request, a JSON array of opcodes in the response; step IDs are SHA-1 hex, so state can move between SDKs. Language-specific: how an SDK stops the handler, checkpointing (TS and Go only), test engine. [read-source] INN `docs/SDK_SPEC.md`, `pkg/execution/state/README.md`.

---

## 4. Restate

Sources: sub-agent read of `restatedev/restate` (commit `5e92593`, v1.8.2 notes), `sdk-typescript`. License BSL 1.1 (Change License Apache 2.0 after 4 years per release; forbids a managed "Public Restate Platform Service"). SDKs MIT. [read-source] `restate/LICENSE`, `sdk-typescript/LICENSE`.

1. Execution model: journaled replay. The SDK re-runs the handler; recorded entries (`ctx.run` results, state, calls, awakeables, sleeps) are returned from the journal; execution continues at the first unrecorded entry. No stack snapshot. The journal state machine is a shared Rust crate (`restate-sdk-shared-core`), used by the Rust SDK and compiled to WASM for the TS SDK. [read-docs] https://docs.restate.dev/develop/ts/durable-steps.md; [read-source] `sdk-typescript/sdk-shared-core-wasm-bindings/Cargo.toml`.
   - If a connection drops during `ctx.run`, the old attempt keeps running and its side effects still happen; its result is discarded. [read-docs] same page.
   - Virtual Objects: keyed exclusivity, one handler at a time per key, lock in `lock_table`. [read-source] `crates/storage-api/src/lock_table`; code path not read. [unverified] for exact semantics.
2. Determinism: not enforced. The SDK checks the replayed command sequence against the journal. Mismatch is error RT0016 (`JOURNAL_MISMATCH`). Helpers: `ctx.rand` seeded by invocation ID, `ctx.date.now` journaled. Context calls inside `ctx.run` are not allowed. [read-source] `crates/errors/src/error_codes/RT0016.md`, `sdk-typescript/.../context_impl.ts`.
3. Storage: per-partition RocksDB plus the Bifrost replicated log (providers: local, in-memory, replicated; default replicated). Partition store tables include `journal_table_v2`, `invocation_status_table`, `state_table`, `promise_table`, `timer_table`, `lock_table`, `vqueue_table`. VQueues scheduling on by default since 1.8.0. A `restate-lite` crate exists; its limits were not verified. [read-source] `crates/bifrost/src/providers`, `crates/types/src/logs/metadata.rs`, `crates/storage-api/src/`, `lite/Cargo.toml`; [read-docs] `release-notes/v1.8.0.md`.
4. Versioning: deployments are immutable and versioned. An invocation is pinned to its deployment. New requests go to the latest. A bug fix inside `ctx.run` is safe in place; reordering, adding or removing operations, or changing inputs is not. For a stuck run: `restate invocations pause <id>` then `resume <id> --deployment <new_id>` with a journal-compatible build. `--force` re-registration can leave RT0016 errors. Journal v1 retirement in 1.9 kills unfinished invocations pinned to such deployments. [read-docs] https://docs.restate.dev/services/versioning.md; [read-source] `release-notes/v1.8.0.md`, `v1.8.2.md`.
5. Limits: retry default 500 ms initial, factor 2.0, max interval 60 s, 70 attempts then Pause. Message size limit 32 MiB. Journal retention 24 h. Invoker concurrency 24,000 per node (1.8.0). Flow control: scope plus limit key, concurrency only; throttling, rate limits and priorities are "planned"; scope maps to one partition. An idle invocation is suspended to free a slot (1.8.2). No official benchmark found. [read-source] `crates/types/src/config/invocation.rs`, `networking.rs`; [read-docs] https://docs.restate.dev/services/flow-control.md.
6. Testing: testcontainers run the real server image. Harness option `alwaysReplay: true` forces replay at every suspension to catch non-determinism. No time skipping found. [read-source] `restate-sdk-testcontainers`; [read-docs] https://docs.restate.dev/harness/testing.md.
7. Weak spots: [issue] followers skipped Admin API state changes in multi-replica clusters (fixed 1.8.x) https://github.com/restatedev/restate/issues/5416; partition leaders stop applying the log after a failed chain seal https://github.com/restatedev/restate/issues/5033; inactivity timeout under load https://github.com/restatedev/restate/issues/2761. Breaking upgrades need staged versions. [read-docs] release notes. $20M Series A 2026-09-30 [blog] https://techcrunch.com/2026/09/30/restate-lands-20m-as-the-need-for-durable-infrastructure-increases-with-ai-agents/.
8. Split: server plus service protocol plus shared Rust core are language-independent; SDKs are thin. TS also offers generator "durable coroutines" (`restate-sdk-gen`). [read-source] as above.

---

## 5. DBOS

Sources: sub-agent read of `dbos-inc/dbos-transact-py` (`92efdb3`) and `dbos-transact-ts`. Library license MIT. Enterprise add-ons are proprietary. [read-source] `dbos/_enterprise.py`.

1. Execution model: Postgres-backed step checkpoints. A step output is recorded in `operation_outputs` keyed by `(workflow_uuid, function_id)`. On recovery the workflow function re-runs from the top and a call counter maps each step to its recorded output. Recovery re-enqueues PENDING workflows; the atomic ENQUEUED to PENDING dequeue admits one runner. [read-source] `dbos/_schemas/system_database.py`, `dbos/_recovery.py`; [read-docs] https://docs.dbos.dev/architecture.
2. Determinism: developer duty. Checks at replay: `DBOSUnexpectedStepError` when the recorded step name differs; `DBOSStepNondeterminismError`. `asyncio.gather` of distinct steps records in scheduler order, so another worker can fail in a loop. [read-source] `dbos/_error.py`; [issue] https://github.com/dbos-inc/dbos-transact-py/issues/688 (closed).
3. Storage and queue: tables `workflow_status`, `operation_outputs`, `workflow_input`, `workflow_output`, `notifications`, `workflow_events`, `workflow_events_history`, `durable_object_state` and others. There is no separate queue table: a queue is `workflow_status` rows with status ENQUEUED. Dequeue: filter by queue and application version, order by priority then created_at, `FOR UPDATE SKIP LOCKED` (verified), `NOWAIT` when a global concurrency or rate budget is shared. Minimum backend: Postgres, or SQLite (default when no URL is set). [read-source] `dbos/_sys_db.py` ~6340-6470, `dbos/_dbos_config.py`.
4. Versioning: application version defaults to an MD5 of sorted workflow source plus DBOS version plus app name. Recovery and dequeue only run workflows whose version matches the local version. `DBOS.patch("name")` records a marker in `operation_outputs` (true for new runs, false for old). Auto-upgrade of old runs to the latest version is an Enterprise feature. Fork copies inputs and steps up to a chosen step into a new workflow, optionally on a new version. [read-source] `dbos/_dbos.py`, `dbos/_sys_db.py`, `dbos/_enterprise.py`; [read-docs] https://docs.dbos.dev/python/tutorials/upgrading-workflows, https://docs.dbos.dev/python/tutorials/workflow-management.
5. Limits: max recovery attempts 100. Queue controls: global and per-worker concurrency, rate limit, priority, deduplication ID, partitioned queues. Step retries off by default (when on: 3 attempts, 1 s, backoff 2.0). Vendor benchmark: 43K no-op workflows per second on one server, 12.1K queued per second, one write per step. Payload limits not found. [read-docs] https://docs.dbos.dev/python/tutorials/queue-tutorial; [blog] https://dbos.dev/blog/benchmarking-workflow-execution-scalability-on-postgres.
6. Testing: web console and Conductor (proprietary). `workflow_status` queryable in SQL. A time-travel debugger is not confirmed. [unverified]
7. Weak spots: [issue] a step failure not checkpointed if the exception cannot be pickled, so recovery can re-run the step https://github.com/dbos-inc/dbos-transact-py/issues/1059; a recovered queued workflow stayed PENDING and blocked a concurrency-1 queue (closed) https://github.com/dbos-inc/dbos-transact-py/issues/805; a dropped connection after dequeue left a workflow PENDING until restart (closed) https://github.com/dbos-inc/dbos-transact-py/issues/1007.
8. Split: the SDK is the engine. The schema is shared across SDKs but the logic is per SDK (Python, TS, Go, Java). [read-docs] architecture page; [unverified] for shared-logic claim.

---

## 6. Cloudflare Workflows

Sources: sub-agent read of `cloudflare/workers-sdk` (`packages/workflows-shared`), Cloudflare docs and blog. The production engine is closed source.

1. Execution model: journaled steps on Durable Objects. Each instance has one Engine, a SQLite-backed Durable Object. Sleeps use `scheduler.wait()` and DO alarms. After a restart the engine re-runs `run()` from the top and loads cached step results. [blog] https://blog.cloudflare.com/building-workflows-durable-execution-on-workers/.
2. Determinism: not enforced. Step name is the cache key. Docs say not to use `Math.random` or `Date` outside a step and not to mutate the event. In the local engine the key is `hash(name)-count`; it does not hash step config or code and no mismatch detection was found. [read-docs] https://developers.cloudflare.com/workflows/build/rules-of-workflows/; [read-source] `packages/workflows-shared/src/context.ts`.
3. Storage: Durable Object SQLite per instance plus an account-level control plane. Not self-hostable. Minimum: a Cloudflare account on the Free plan. [blog] above; [read-docs] https://developers.cloudflare.com/workflows/reference/limits/.
4. Versioning: the docs have no rule for code changes to running instances. State survives deploys. Each instance records a `versionId`. Dynamic Workflows tag instances so the engine can reload the right tenant code. What happens when step names change in production was not found. [blog] building-workflows post; [read-docs] https://developers.cloudflare.com/changelog/post/2026-05-01-dynamic-workflows/; [unverified] for in-flight behavior.
5. Limits (Paid): steps per instance 10,000 (up to 25,000), Free 1,024. Step result 1 MiB. Event payload 1 MiB. State per instance 1 GB. Sleep and wait up to 5 years. CPU per step 30 s default, 5 min max. Up to 10,000 retries per step. Retention 7 days default (cut from 30, 2026-09-10), 30 max. 50,000 concurrent instances per account, 300 creates per second. Per-Workflow concurrency limits, cron schedules, rollback (saga) handlers are first class. Billing: $0.80 per 100k steps after 500k per month. [read-docs] limits page and changelog posts dated 2026-03-03, 2026-06-02, 2026-06-05, 2026-07-07, 2026-09-10, 2026-11-10.
6. Testing: Vitest `introspectWorkflowInstance` gives `disableSleeps`, `mockStepResult`, `mockStepError`, `forceStepTimeout`, `mockEvent`, `waitForStatus`. [read-docs] https://developers.cloudflare.com/workers/testing/vitest-integration/test-apis/.
7. Weak spots: [issue] `waitForStatus` can lose its wakeup and hang https://github.com/cloudflare/workers-sdk/issues/16298; persisted `sleepUntil` does not complete after reload https://github.com/cloudflare/workers-sdk/issues/16794; a non-serialisable step result can cancel `run()` before `step.do()` rejects https://github.com/cloudflare/workers-sdk/issues/17804.
8. Split: JavaScript SDK on Workers; Python in beta. The engine is not portable. [blog] above.

---

## 7. Hatchet

Sources: sub-agent read of `hatchet-dev/hatchet` (docs under `frontend/docs/content/docs/v1`). MIT per vendor pricing page. [read-docs] https://hatchet.run/pricing.

1. Execution model: two kinds of work. Normal tasks and DAGs (no determinism rules; the engine schedules from a stored DAG). Durable tasks: a task may only wait (sleep, event) or spawn children; each wait or spawn writes a checkpoint to a durable event log. The task is evicted from the worker while waiting, then re-queued; the function runs again from the top and the engine replays the log up to the checkpoint. There is no memoized `step.run` for arbitrary code; side effects go into child tasks. Transport: a bidirectional gRPC stream `DurableTask`. [read-docs] `durable-tasks.mdx`, `task-eviction.mdx`, `from-temporal-to-hatchet.mdx`; [read-source] `api-contracts/v1/dispatcher.proto`.
2. Determinism: durable-task code between checkpoints must be deterministic. The engine checks it: log entry kind plus an idempotency key (for child runs, the child input with sorted JSON keys). A mismatch raises `NonDeterminismError`. [read-source] `pkg/repository/durable_events.go`, `sql/schema/v1-core.sql` (`v1_durable_event_log_entry`).
3. Storage and queue: Postgres is the source of truth. RabbitMQ optional (`SERVER_MSGQUEUE_KIND` `rabbitmq` or `postgres`; docs list rabbitmq as default, not confirmed in source). Queue SQL uses `FOR UPDATE SKIP LOCKED`. Minimum: Postgres plus one engine binary; an embedded mode starts its own Postgres. [read-docs] `architecture-and-guarantees.mdx`, `self-hosting/hatchet-lite.mdx`, `embedded.mdx`; [read-source] `pkg/repository/sqlcv1/queue.sql`.
4. Versioning: no `patched()` equivalent. For breaking changes to durable tasks, deploy a new definition and let old work drain. Which worker code runs an in-flight DAG task after a deploy is not documented. [read-docs] `from-temporal-to-hatchet.mdx`; [unverified] for DAG behavior.
5. Limits: schedule timeout 5 min, execution timeout 60 s (defaults). gRPC message 4 MiB. Retention 30 days self-host. Priority 1 to 3 within one workflow. Concurrency strategies include GROUP_ROUND_ROBIN (fairness), CANCEL_IN_PROGRESS, CANCEL_NEWEST. Rate limits with windows SECOND to YEAR. No debounce or throttle found. Max steps, state size, sleep not found. [read-docs] `timeouts.mdx`, `configuration-options.mdx`, `priority.mdx`, `rate-limits.mdx`; [read-source] `api-contracts/v1/workflows.proto`.
6. Testing: dashboard, OpenTelemetry, Prometheus; Python `mock_run`; embedded mode for CI. No time skipping found. [read-docs] as above; [unverified] for time skipping.
7. Weak spots: [issue] scheduler OOM when slots are full and the Postgres queue is slow https://github.com/hatchet-dev/hatchet/issues/5857; Postgres 18 backend segfault stranded durable parents (closed) https://github.com/hatchet-dev/hatchet/issues/5101; duplicate child dispatch after durable reset (closed) https://github.com/hatchet-dev/hatchet/issues/4043; eviction races (closed) https://github.com/hatchet-dev/hatchet/issues/5390. Docs warn replay re-runs code so durable tasks must not do non-idempotent writes. [read-docs] `task-eviction.mdx`.
8. Split: gRPC protos plus a Postgres log are language-independent (SDKs for Go, Python, TS, Ruby). Durable tasks need an open websocket per invocation on the serverless Labs path. [read-docs] `serverless/cloudflare-workers.mdx`.

---

## 8. Absurd (Postgres-only, Apache 2.0)

Sources: sub-agent read of `earendil-works/absurd` (`126533a`, 2026-12-12, 0.5.x). Verified: `for update skip locked` at `sql/absurd.sql` lines 1001 and 1031.

1. Execution model: a task function re-runs from the top for each run (attempt). `ctx.step(name, fn)` looks up the checkpoint by name; if found returns the cached value, else runs `fn` and writes it. Duplicate names get `#2`, `#3`. Sleep: write the wake time as a checkpoint, call `schedule_run`, throw `SuspendTask`. `awaitEvent` throws `SuspendTask`; events are first-emit-wins. [read-source] `sdks/typescript/src/index.ts`, `docs/concepts.md`.
2. Determinism: not enforced. "does not try to turn your code into a deterministic workflow runtime". A changed step order silently reuses names. [read-docs] `docs/comparison.md`. [issue] awaitEvent timeout does not persist a checkpoint, so replay desyncs with several awaits https://github.com/earendil-works/absurd/issues/96 (open).
3. Storage and queue: one SQL file (`sql/absurd.sql`, 3,292 lines) of stored functions; workers pull, no server. Per-queue tables: tasks `t_Q`, runs `r_Q`, checkpoints `c_Q` (PK `(task_id, checkpoint_name)`), events `e_Q`, waits `w_Q`. Claim: expire leases, fail them with `$ClaimTimeout`, then pick runs with `available_at <= now` using `FOR UPDATE SKIP LOCKED`, set a `claim_expires_at` and `claim_token`. Checkpoint write rejects cancelled or failed runs and checks the claim token. `absurd.fake_now` controls time in tests. No extension required. [read-source] `sql/absurd.sql`, `CHANGELOG.md`.
4. Versioning: no code-version concept. A completed step returns its cached value forever; use a new step name or compatibility code. Unknown task names are deferred, not failed. [read-docs] `docs/patterns/living-with-code-changes.md`, `docs/patterns/deployments.md`.
5. Limits: SDK defaults max attempts 5, claim timeout 120 s, concurrency 1. Retry strategies none, fixed, exponential. A brief overlap of two runs is possible after a lease expiry; per-claim tokens fence stale workers. No throughput benchmark found. [read-source] SDK source, CHANGELOG.
6. Testing and UI: Habitat (Go web UI, no authentication), `absurdctl`, pytest against Postgres with `fake_now`. [read-source] `habitat/README.md`.
7. Weak spots: young project (0.5.x). Closed issues about cleanup scans and sleeping tasks claimed repeatedly: https://github.com/earendil-works/absurd/issues/122, #130, #145. [issue]
8. Split: the logic is in SQL. SDKs are thin (TypeScript, Python, experimental Go). [blog] https://lucumr.pocoo.org/2025/11/3/absurd-workflows/.

---

## 9. New entrants and compiled-language evidence (2025-2026)

All from the sub-agent report. Mechanism for each is one line.

- Microsoft `pg_durable` plus Duroxide: workflows in Postgres, run by an embeddable async Rust runtime with a Provider trait (SQLite built in), "inspired by DTF and Temporal". Preview. [blog] https://infoq.com/news/2026/06/postgresql-pg-durable/; [read-docs] https://github.com/microsoft/duroxide.
- Golem (BSL 1.1): actors in WebAssembly VMs with an oplog; recovery replays recorded results. The runtime, not the guest language, owns resumption. [read-docs] https://github.com/golemcloud/golem. golem-rust has a `Durability` wrapper that reads persisted calls in replay mode. [blog] https://docs.rs/golem-rust/2.0.0/source/src/durability.rs.
- Resonate (Rust server, Apache 2.0): durable promises, `context.run` and `context.rpc`. Resume mechanism not confirmed. [read-docs] https://github.com/resonatehq/resonate; [unverified] for mechanism.
- Trigger.dev v4: CRIU checkpoint and restore of the container on waits; waits under about 60 s do not checkpoint; needs CRIU-capable infrastructure. [blog] https://indepth.dev/posts/1020/en/how-trigger-dev-checkpoints-containers.
- Effect Workflow / Cluster: workflows, activities and `DurableDeferred` are persisted entity messages in cluster storage. v4 module "unstable". [read-docs] https://effect.website/docs/v4/api/effect/unstable/cluster/ClusterWorkflowEngine.
- pgflow (Postgres DAG over pgmq), Convex workflow component (mechanism unread). [read-docs] https://pgflow.hexdocs.pm/comparison.html, https://github.com/get-convex/workflow; [unverified] for Convex.
- Compiled languages: the Restate Rust SDK and the Temporal Rust core both use replay of an async function against a recorded history. Neither captures a stack. [read-source] restate `Cargo.toml` (shared core); [read-docs] https://raw.githubusercontent.com/temporalio/sdk-rust/master/README.md. Duroxide is plain async Rust with a replay runtime. DBOS has a Go SDK (MIT). A durable-go library (6 stars, single process, memoized steps) exists. [blog] https://github.com/agenticenv/durable-go. No open-source durable-execution library for Zig or C++ was found. [unverified]

---

## 10. Comparison table

Cells are short facts with tag in the sections above. "log" = ordered history of events; "journal" = ordered record of operation results.

| Engine | Resume model | Determinism enforcement | Durable state | Queue / dispatch | In-flight code change | Event / history limit | Key first-class controls | Test time skipping | License |
|---|---|---|---|---|---|---|---|---|---|
| WDK | Replay of workflow fn against event log; optional QuickJS heap snapshot | Compiler transform plus VM sandbox: seeded RNG, fixed clock, throwing globals | Append-only per-run event log, dense slots, entity tables | World-defined queue; at-least-once, delayed, dedup; Postgres uses graphile-worker | Deployment pinning; no patch API; Postgres world pins only if configured | 25,000 events/run on Node (Vercel); none on QuickJS snapshots; 50 MB payload | `experimental_lock`, `experimental_rateLimit` as events | `wakeUp()`; world-sim virtual clock | Apache 2.0 [read-source] `LICENSE.md` |
| Temporal | Replay of workflow fn against event history | TS: vm sandbox + patched globals; Go/Java: scheduler + lint; Python: sandbox | Append-only history + mutable state in DB | Server task queues (transfer, timer, matching), sticky queues | `patched()` markers (`core_patch`); Worker Versioning pin / auto-upgrade; continue-as-new | 51,200 events or 50 MB; 2 MiB blob | Retry policy, timeouts, task-queue rate limit, priority/fairness | `createTimeSkipping` | MIT server (not verified here) |
| Inngest | Re-invoke function over HTTP with memoized step results | None; developer duty; planning mode for parallel | Redis (state + queue), Postgres/SQLite (history) | Server pushes HTTP calls | New code runs with old results matched by step ID; rename re-runs | 1,000 steps, 32 MiB state/run (Cloud) | concurrency, throttle, rate limit, debounce, priority, singleton, batch | `@inngest/test` skips sleeps | Source-available server (not verified here) |
| Restate | Replay of handler against per-invocation journal | SDK checks command sequence (RT0016) | RocksDB partition store + Bifrost log | Server pushes to registered deployments; VQueues | Deployment pinning; pause and resume on new deployment | 32 MiB message; 24 h journal retention default | Keyed concurrency (virtual objects), scope limits | none found | BSL 1.1 (SDKs MIT) |
| DBOS | Re-run workflow fn with recorded step outputs by call counter | Name check at replay (`DBOSUnexpectedStepError`) | Postgres/SQLite rows | `workflow_status` rows with SKIP LOCKED dequeue | App version match; `DBOS.patch`; fork; auto-upgrade is Enterprise | 100 recovery attempts default | queue concurrency, rate limit, priority, dedup, partitions | none confirmed | MIT library; proprietary enterprise |
| Cloudflare Workflows | Re-run `run()` with cached step results | None; step name is key | SQLite Durable Object per instance | Platform-managed (DO alarms) | Not documented for in-flight steps | 10,000 steps (up to 25,000), 1 GB state | per-workflow concurrency, cron, rollback | `introspectWorkflowInstance` | Closed |
| Hatchet | DAG tasks; durable tasks re-run with event-log replay and eviction | Engine compares log entry kind + key (`NonDeterminismError`) | Postgres | Postgres (SKIP LOCKED), RabbitMQ optional, gRPC to workers | Drain old definitions; no patch API | not found | concurrency strategies, rate limits, priority 1-3 | none found | MIT (vendor page) |
| Absurd | Re-run task fn; named checkpoints in Postgres | None | Postgres tables per queue | Pull with SKIP LOCKED + lease tokens | None; use new step names | none documented | retries, cancel, cron | `fake_now` | Apache 2.0 |

Where a cell says "not verified here", the claim is outside the scope read for this study.

---

## 11. Cross-engine facts

Facts that held in every engine read:

- Every engine read stores an ordered record of effect results per run (an append-only log in WDK, Temporal and Restate; keyed checkpoints in DBOS, Absurd and Cloudflare), and recovers by re-running the user function from its start with those results injected. Hatchet DAG tasks are the exception: the engine schedules a stored DAG and does not re-run user code. No engine read captures an execution stack, except: WDK's optional QuickJS heap snapshot, Trigger.dev v4 CRIU container checkpoint, and Golem's WASM VM (oplog replay). [synthesis of sections 1-9]
- Delivery is at-least-once everywhere. Step side effects need idempotency keys. WDK's key is `stepId`. [read-docs] WDK idempotency.mdx; Temporal, Restate, Inngest docs state the same (sub-agent reports).
- Enforcement strength of determinism ranges from none (Inngest, Cloudflare, Absurd, DBOS by convention) through runtime comparison against the record (Temporal, Restate, DBOS name check, Hatchet) to sandbox plus comparison (WDK, Temporal TS).
- Versioning strategies fall into four families: (a) pin the run to the deployment that started it (WDK on Vercel, Restate, Temporal pinned); (b) patch markers in the record (Temporal, DBOS); (c) match by step identity and accept drift (Inngest, Cloudflare, Absurd); (d) drain old definitions (Hatchet, Inngest rewrite advice). WDK adds (e) restart-with-state (`start(self, state, deploymentId: latest)`), described as like Temporal's `continueAsNew`.
- Long runs hit a log ceiling in the engines that replay: WDK 25,000 events (default), Temporal 51,200 events or 50 MB, Cloudflare 10,000 to 25,000 steps, Inngest 1,000 steps. Escape routes: continue-as-new or child runs (Temporal, WDK), heap snapshot (WDK QuickJS), eviction (Hatchet).
- The two operational bug classes most seen in issues are (1) concurrent processing of one run by two workers and (2) crash between "state row written" and "event written". WDK #3758 and #3081, DBOS #805 and #1007, Restate #5033, Absurd lease overlap, Temporal TS #2821 are examples.

---

## 12. Language-specific tricks versus language-independent core

Part A is what the engines show. Part B states what carries over to a statically typed, compiled, non-GC language without a VM, with the reason in evidence. Facts and open questions only. No design.

### Part A. What is a language trick

Language-specific in the engines read:

1. Directive and compiler transform (`"use workflow"`, `"use step"`): a JavaScript syntax hook plus an SWC plugin that rewrites function bodies per mode and extracts closure variables. [read-docs] code-transform.mdx; [read-source] swc spec.md. It exists to mark the boundary at build time and to replace step bodies inside the workflow bundle.
2. VM sandbox with patched globals (`node:vm`, QuickJS): seeded `Math.random`, fixed `Date`, throwing `fetch`/`setTimeout`. It exists because JavaScript has ambient access to time, randomness and I/O. [read-source] `packages/core/src/vm/index.ts`.
3. Suspension through promises: an `await` that never resolves, then a thrown `WorkflowSuspension` that carries the pending queue. [read-docs] `packages/world-sim/DESIGN.md`.
4. Heap snapshot of the VM (QuickJS WASM): possible because the whole interpreter heap is one linear memory. [read-docs] quickjs-runtime.mdx.
5. Serialization of arbitrary values (classes, streams, `AbortSignal`) across steps through a custom serializer registry. [read-docs] `docs/content/docs/v5/foundations/serialization.mdx`; [read-source] spec.md "Custom serialization".
6. Per-language determinism helpers elsewhere: Go's `workflow.Go` coroutine runner and `workflowcheck` linter, Java's one-thread-at-a-time lock, Python's `exec` sandbox. [read-docs] Temporal docs listed in section 2.

### Part B. What is language-independent

The following concepts do not reference the language in any engine's own protocol or storage. They appear in at least three engines each:

- An ordered, append-only per-run record of effects with a correlation ID per effect (WDK events, Temporal history, Restate journal, DBOS `operation_outputs`, Absurd checkpoints, Hatchet durable log).
- A unique-write fence for log positions (WDK `(run_id, event_id)` primary key and in-band fence counters; Absurd `claim_token`; Temporal shard ownership; DBOS atomic ENQUEUED to PENDING).
- An at-least-once queue with delay, deduplication key and a per-run single-runner guarantee (WDK World Queue contract; Temporal task queues; Restate invoker; DBOS dequeue; Absurd claim with `SKIP LOCKED`; Hatchet queue).
- Idempotency key equals stable step identity.
- Durable timers as a log entry plus a delayed wake message (WDK `wait_created` + `delaySeconds`; Temporal timer tasks; Absurd checkpointed wake time + `schedule_run`).
- Unique-token signals or hooks, with at-most-one owner (WDK hook token; Temporal signals; Restate awakeables; Absurd events).
- Version stamp on each run (WDK `specVersion` and `deploymentId`; Restate deployment; DBOS application version; Temporal Build ID).
- Cross-run concurrency and rate limits as stored state (WDK `lock_*` and `rate_*`; Inngest flow control; DBOS queue limits; Hatchet; Restate scopes).
- A conformance suite for backends (WDK `world-testing`, `world-sim` invariants re-derived from the log).

Protocol-level evidence that the core is separable from the language: Inngest's SDK spec is HTTP plus JSON opcodes; Hatchet's is gRPC protos; Temporal's is Command/Event protos with a shared Rust core used by five SDKs; Restate's shared journal state machine is Rust compiled to WASM for TS. [read-source] sections 2, 3, 4, 7.

### Part C. Which concepts carry over to a statically typed, compiled, non-GC language with no VM

Stated as dependencies, not as decisions. Blood facts used: `fn f() needs { S } fails { E }`; `provide { Layer } { ... }` binds services; `std.sys.Clock` is a service; `std.tasks.Tasks.Deterministic` and `SimClock` exist for tests; linear types; structured concurrency (`scope`, `fork`, `all`, `race`, `with_timeout`); embedded KV and SQLite exist. [source: scratchpad `dl/g_effects.md`, `dl/g_concurrency.md`; Blood sources not re-read]

Carries over (no dependence on a VM or on JavaScript):

1. The event log, correlation IDs, dense position allocation with a uniqueness fence, and entity state folded from the log (evidence: Part B).
2. The queue contract (delayed, deduplicated, at-least-once, single runner per run).
3. Idempotency keys derived from stable step identity (Part B).
4. Version stamps on runs and the "reader refuses a run it does not understand" rule (`requiresNewerWorld`). [read-source] WDK `spec-version.ts`.
5. Replay of a compiled function against a recorded result stream. This already exists outside JavaScript: Restate and Temporal Rust SDKs replay an async function against a recorded history without capturing a stack. [read-source] restate shared core; [read-docs] Temporal Rust SDK README. Duroxide does the same in plain async Rust. [read-docs]
6. Rate and lock events as log entries (the WDK design is language-neutral: GCRA per key and a lock waitlist, decided by the orchestrator's fenced write). [read-source] WDK `packages/world/src/{rate-limits,locks}.ts`.
7. Deterministic simulation tests of the log and queue (WDK `world-sim` needs a virtual clock and a queue that never delivers on its own; it does not depend on JavaScript semantics beyond the clock patch). [read-source] `packages/world-sim/DESIGN.md`.

Does not carry over as-is (depends on JavaScript or a VM):

1. The `"use workflow"` directive, the SWC transform and the dual-bundle build. Open question: what marks a durable boundary in Blood source, and whether `needs { ... }` rows can play the role the directive plays (WDK: "enables compile-time transformations and validation, prevents accidental use of non-deterministic APIs"). [open]
2. The VM sandbox and patched globals. In Blood, `std.sys.Clock` is a provided service, so time is not ambient. Open question: whether randomness, I/O, threads and FFI are all behind services, and whether the type system can reject a function that `needs` a host service from a durable function. Not established from the sources read. [open]
3. Suspension via a never-resolving promise and a thrown suspension object. The equivalent in Blood is open: what makes a durable function stop at a step and later be re-run. Blood has `fails { E }` raising and structured concurrency, but whether a suspension can be a failure type, or a fiber park on the VM engine, is not established. [open]
4. Heap snapshot of a VM. QuickJS can snapshot because it is one WASM linear memory. A native compiled process has no equivalent without OS-level checkpoint (CRIU, as Trigger.dev v4 does) or a VM. Whether Blood's `--engine vm` fibers could be snapshotted is not established. [open]
5. Arbitrary-value serialization between steps. WDK, Temporal, Inngest and Restate all store step inputs and outputs as serialized values. In Blood, open questions: which types can cross a step boundary (existing `std.Portable` and `std.Storable` markers exist; whether they fit is not established), how linear values are handled when a step output is recorded and replayed (a replayed result is a second copy of a value that was originally moved), and how `std.Json`-style derives would be used. [open]
6. Closure capture across steps. WDK extracts closure variables at compile time and serializes them. Open: closure capture rules in Blood and how a recorded closure would be restored. [open]

Properties of a non-GC, linear-type language that no surveyed engine had to face (facts of the engines plus open questions):

- Engines assume values are freely copyable and garbage collected. A replay hands the same recorded result to each re-execution. Linear values cannot be copied by definition. Open: how a recorded result interacts with `move` and with `Discard`. [open]
- Memory safety of a long-lived worker that replays many runs: WDK shows leak and cache issues from reusing VM contexts (#6228) and Temporal TS shows cross-workflow microtask leakage under context reuse (#2821). Whether a compiled runtime avoids this class by construction is not established; the engines' own data does not cover it. [open]
- The cost of replay: WDK measured tens of milliseconds at a few hundred events and seconds at several thousand on `node:vm`. No measurement for a compiled runtime exists in these sources. [open]
- Compiled replay still needs an answer to non-determinism that is not time or randomness: iteration order of hash maps, allocator addresses, thread scheduling. Restate's docs list "map iteration order" as not enforced. [read-source] sub-agent report on `context_impl.ts`. Blood has a deterministic task scheduler for tests (`Tasks.Deterministic`); whether it can be the production scheduler for durable functions is not established. [open]

---

## 13. Open questions index

From the engines:

1. WDK: is a minimum viable spec 8 World much smaller than spec 11? Not tested by implementing one.
2. WDK: behavior of an in-flight run across a change that keeps the step sequence but changes step bodies (pinned in Vercel, unpinned on Postgres): the docs say "fine while your changes keep each workflow's sequence of steps, sleeps and hooks the same". Not verified by test. [read-docs] `postgres-production.mdx`.
3. Cloudflare: in-flight behavior on redeploy with changed step names.
4. Hatchet: which worker code runs an in-flight DAG task after a deploy; hard limits on steps and state.
5. Restate: minimum production topology, journal entry count limit, official throughput.
6. DBOS: payload limits, current status of a time-travel debugger.
7. Resonate, Convex, Rivet: resume mechanism not read.
8. Temporal: real-world frequency of nondeterminism errors (anecdotes only).
9. All engines: independent benchmarks. Published numbers are vendor numbers.

From Blood (facts needed, not established by the sources read for this study):

1. Whether a Blood function can be parked and later re-entered at a step boundary.
2. Which Blood types are serializable across a step boundary, and the rule for linear values.
3. Whether non-determinism sources beyond `Clock` (randomness, scheduling, hash order, FFI) are all expressible as services in `needs`.
4. Whether `std.tasks.Tasks.Deterministic` and `SimClock` give an engine-grade deterministic scheduler outside tests.
5. How embedded KV and SQLite would meet the log contract: dense slot allocation under a uniqueness fence, atomic entity update with append, delayed deduplicating queue. (The WDK contract lists these needs; no Blood storage source was read.)
