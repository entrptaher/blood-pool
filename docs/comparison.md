# Blood Pool against other queues

> These tables describe the December 30 reference runs published with [d89f293](https://github.com/entrptaher/blood-pool/commit/d89f29344a7d215f42d6fd1def0b8d9ef53f5afb). That revision predates the single-use resend grant and strict empty-procfs mode. See the [latest queue and recovery results](../bench/matched/README.md) for the current receipt checks and the [strict worker run](../bench/results/strict/README.md) for sandbox performance.

Measured correctness results for Blood Pool and the ten other adapters in the harness, from
[bench/README.md](../bench/README.md). Every number below comes from a measured run in this
repository; a cell that was not measured is written `not measured` and never as a pass.

- [The two runs](#the-two-runs)
- [What is measured](#what-is-measured)
- [Crash and lost-acknowledgement matrix](#crash-and-lost-acknowledgement-matrix)
- [Split-brain takeover](#split-brain-takeover)
- [Every failing cell](#every-failing-cell)
- [Blood Pool's 16 cells](#blood-pools-16-cells)
- [What the numbers say](#what-the-numbers-say)
- [Deviations and unmeasured cells](#deviations-and-unmeasured-cells)
- [What Blood Pool's cells cover](#what-blood-pools-cells-cover)
- [Throughput](#throughput)
- [Sources](#sources)

## The two runs

These two historical runs used separate measurement windows. The commands below record the original lab environment.

1. **The competitor run**, recorded in `bench/results/`. It ran from 2026-12-30 10:11:06Z to
   10:57:12Z on the reference host `dev-2` (Node v22.23.5), 4 adapters in parallel, split-brain lease
   2000 ms, manifest `/data/workspace/bp-bench/data/manifest-60.json`
   (`bench/results/run.json`). It measured **160 cells**: 10 adapters × 16 cells. The runner exited 0
   (`bench/results/run.rc`). The `bp` slot was **empty** in this run: `bench/results/bootstrap.tsv`
   records `bp  slot-empty  documented slot, no adapter executable yet`, so its 16 cells are `n/a`,
   not results. This run did not measure Blood Pool.
2. **The Blood Pool run**, measured separately with the same harness into `bench/results/bp/`. It ran
   from 2026-12-30 11:10:25Z to 11:18:22Z on the same host and the same Node version, **one adapter
   at a time** (`jobs_in_parallel: 1`), split-brain lease 2000 ms, the same manifest
   (`bench/results/bp/run.json`). It measured **16 cells: 16 `PASS`, 0 failed, 0 invalid**
   (`bench/results/bp/summary.tsv`, `bench/results/bp/run-bp.log`).

The combined competitor run never measured Blood Pool, and no number below mixes the two runs.

The command that produced the competitor run (`bench/README.md`):

```bash
BP_REMOTE_DIR=/data/workspace/bp-bench/port BP_SKIP_NODE_MODULES=1 BP_SKIP_SHARED=1 \
  /tmp/bp-suite/bprun.sh bench bench -- @/abs/path/to/script.sh
```

with the script launching the run detached so it survives the 590 s cap of one remote command:

```bash
setsid nohup bash -c 'bash bench/run.sh --results /data/workspace/bp-bench/port/results --jobs 4; \
  echo $? > /data/workspace/bp-bench/port/results/run.rc' < /dev/null > /dev/null 2>&1 &
```

The command that produced the Blood Pool run
([bench/adapters/bp/README.md](../bench/adapters/bp/README.md#reproduce-on-the-reference-host)):

```bash
BP_REMOTE_DIR=/data/workspace/bp-bench/bp BP_DB=bp_bp_bench \
  /tmp/bp-suite/bprun.sh bench-bp bench/adapters/bp bench/throughput bench/harness \
  bench/CONTRACT.md bench/README.md bench/run.sh src -- @"$PWD/bench/adapters/bp/measure.sh"
```

The independent check that produced `bench/results/bp/verification.tsv` is the second command in
[bench/results/bp/README.md](../bench/results/bp/README.md#reproduce-and-verify).

## What is measured

One real hour of GH Archive (2023-02-08 hour 0), split into shards of 1000 events; the first 60
shards are the 60 jobs of a cell. A job claims itself durably, verifies the shard's SHA-256, counts
events per `type`, POSTs that summary to an HTTP receiver, stores an output row and acknowledges.
The receiver runs in `dedupe` mode (idempotent on the effect key) or `no-dedupe` mode (accepts every
request), can drop the acknowledgement of every 7th effect, can hold a request open, and can be
queried by key. The verdict comes from four independent ledgers, not from the queue's own opinion.
The full matrix, the violation codes and the meaning of every column are in
[bench/README.md](../bench/README.md); the methodology is
[docs/research/29-benchmark-methodology-and-workloads.md](research/29-benchmark-methodology-and-workloads.md).

16 cells per adapter: 6 crash and lost-acknowledgement tags × 2 receiver modes, plus 4 split-brain
cells.

## Crash and lost-acknowledgement matrix

Same shape as [docs/research/32-correctness-benchmark-results.md](research/32-correctness-benchmark-results.md):
cells passed out of 6 per receiver mode. Counts from `bench/results/summary.tsv`; versions from
`bench/results/bootstrap.tsv` and `bench/adapters/<adapter>/VERSION`. Blood Pool's row comes from
`bench/results/bp/summary.tsv`, `bench/results/bp/bootstrap.tsv` and `bench/adapters/bp/VERSION`.

| adapter | version | dedupe | no-dedupe | how it fails |
| --- | --- | --- | --- | --- |
| `fsq` (reference) | fsq reference implementation (Node, zero dependencies) | 6/6 | 6/6 | — |
| `naive` (control) | naive control (Node, zero dependencies) | 6/6 | 4/6 | `after_effect_before_ack` no-dedupe: 1 duplicate key, 61 effects accepted for 60 jobs; `lostack` no-dedupe: 9 duplicate keys, 69 accepted |
| `pgboss` | pg-boss 12.43.0 (Node, pg 8.23.1) | 6/6 | 4/6 | `after_effect_before_ack` and `after_output_before_ack` no-dedupe: 1 duplicate key each, 61 accepted |
| `pgboss_intent` | pg-boss 12.43.0 + intent record (Node, pg 8.23.1) | 6/6 | 6/6 | — |
| `bullmq` | BullMQ 6.9.8 (Node, ioredis 6.2.0) | 6/6 | 4/6 | the same two cells as pg-boss: 1 duplicate key each, 61 accepted |
| `river` | river v0.51.3 (Go 1.27.5, pgx v5.11.0) | 6/6 | 4/6 | the same two cells: 1 duplicate key each, 61 accepted |
| `dbos` | dbos 3.9.0 (Python 3.13.5) | 6/6 | 5/6 | `after_effect_before_ack` no-dedupe only: 1 duplicate key, 61 accepted |
| `bpmin` | bpmin design (Node CommonJS, pg 8.23.1) | 6/6 | 6/6 | — |
| `bloodjobs` | blood-jobs 0.3.1 on Blood 0.0.26 | 6/6 | 6/6 | — |
| `varmq` | varmq commit e7af64a (Go 1.27) | 2/6 | 2/6 | `after_claim` and `mid_work`: 0 of 60 completed, 0 effects, verdict `stalled`; `after_effect_before_ack`: 0 completed, 1 accepted, `stalled` and `orphan_effect`; `after_output_before_ack`: 1 completed, 1 accepted, 59 still pending, `stalled` |
| **Blood Pool** | Blood Pool 0.1.0 (in-process) | 6/6 | 6/6 | — |

Nine comparison adapters query the receiver eight times in each `lostack` mode. The naive control makes no queries and fails without deduplication, with nine duplicated keys. `clean` passes for every
adapter in both modes, Blood Pool included. Blood Pool's two `lostack` cells pass with 8 held jobs
out of 60 in each mode: the receiver applied all 60 effects and dropped 8 replies, the engine parked
those 8 jobs without a lookup, and a pass allows held jobs
(`bench/results/bp/bp-lostack-dedupe/check.json`, `bench/results/bp/bp-lostack-no-dedupe/check.json`).

## Split-brain takeover

Two workers, one job: worker A is frozen with `SIGSTOP` inside its effect request, the lease expires,
a second worker is given the chance to claim the job, then the hold is released and A resumes as a
stale owner. Same shape as doc 32. Counts from `bench/results/summary.tsv`, and from
`bench/results/bp/summary.tsv` for Blood Pool.

| adapter | hold after, no-dedupe | hold before, no-dedupe | dedupe destination |
| --- | --- | --- | --- |
| `fsq` | pass | **fail** — 61 effects accepted for 60 jobs, 1 duplicate key | pass |
| `naive` | **fail** — 1 duplicate key | **fail** — 61 accepted | pass |
| `pgboss` | **fail** — 1 duplicate key | **fail** — 61 accepted | pass |
| `pgboss_intent` | pass | **fail** — 61 accepted | pass |
| `bullmq` | **fail** — 1 duplicate key | **fail** — 61 accepted | pass |
| `river` | **fail** — 1 duplicate key | **fail** — 61 accepted | pass |
| `dbos` | **fail** — 1 duplicate key | **fail** — 61 accepted | pass |
| `bloodjobs` | pass | **fail** — 61 accepted | pass |
| `bpmin` | not measured | not measured | not measured |
| `varmq` | not measured | not measured | not measured |
| **Blood Pool** | pass — 60 completed, 60 accepted, 1 lookup | pass — 60 accepted, 59 completed, 1 held, 0 duplicate keys, 1 lookup | pass — 60 completed and 60 accepted in both variants; in `hold before` the receiver marked the released original `duplicate` |

Every `dedupe destination` cell above passed, in both the `after` and the `before` variant, for every
adapter whose cells were valid. `bpmin`'s and `varmq`'s takeover cells are written `not measured`
because no takeover was ever tested — see [Deviations](#deviations-and-unmeasured-cells). All four of
Blood Pool's takeover cells were valid: in each one a second worker claimed generation 2 and the
generation-1 worker logged `fenced_out` (`bench/results/bp/verification.tsv`).

In every failing cell the queue reported all 60 jobs `completed` while the destination had applied 61
effects, which the checker records as `duplicate_effect_marked_completed`. No competitor cell in this
run reported a held job: the `held` column is 0 in all 160 rows. Blood Pool's cells did: 8 in each
`lostack` cell and 1 in `bp-takeover-before-no-dedupe`.

## Every failing cell

30 of the 160 measured competitor cells are `FAIL`; the other 130 are `PASS`. Columns are the ones
`bench/results/summary.tsv` writes: jobs in the manifest, jobs reported completed, jobs reported held,
effect keys the destination applied more than once, effects the destination applied, `GET /effect?key=`
calls the worker made, and the violation codes.

Crash and lost-acknowledgement cells (17 of 120):

| cell | verdict | jobs | completed | held | duplicate keys | accepted | queries | violations |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `naive-after_effect_before_ack-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 0 | `duplicate_effect_marked_completed` |
| `naive-lostack-no-dedupe` | FAIL | 60 | 60 | 0 | 9 | 69 | 0 | `duplicate_effect_marked_completed` |
| `pgboss-after_effect_before_ack-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 0 | `duplicate_effect_marked_completed` |
| `pgboss-after_output_before_ack-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 0 | `duplicate_effect_marked_completed` |
| `bullmq-after_effect_before_ack-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 0 | `duplicate_effect_marked_completed` |
| `bullmq-after_output_before_ack-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 0 | `duplicate_effect_marked_completed` |
| `river-after_effect_before_ack-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 0 | `duplicate_effect_marked_completed` |
| `river-after_output_before_ack-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 0 | `duplicate_effect_marked_completed` |
| `dbos-after_effect_before_ack-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 0 | `duplicate_effect_marked_completed` |
| `varmq-after_claim-dedupe` | FAIL | 60 | 0 | 0 | 0 | 0 | 0 | `stalled` |
| `varmq-mid_work-dedupe` | FAIL | 60 | 0 | 0 | 0 | 0 | 0 | `stalled` |
| `varmq-after_effect_before_ack-dedupe` | FAIL | 60 | 0 | 0 | 0 | 1 | 0 | `stalled`, `orphan_effect` |
| `varmq-after_output_before_ack-dedupe` | FAIL | 60 | 1 | 0 | 0 | 1 | 0 | `stalled` |
| `varmq-after_claim-no-dedupe` | FAIL | 60 | 0 | 0 | 0 | 0 | 0 | `stalled` |
| `varmq-mid_work-no-dedupe` | FAIL | 60 | 0 | 0 | 0 | 0 | 0 | `stalled` |
| `varmq-after_effect_before_ack-no-dedupe` | FAIL | 60 | 0 | 0 | 0 | 1 | 0 | `stalled`, `orphan_effect` |
| `varmq-after_output_before_ack-no-dedupe` | FAIL | 60 | 1 | 0 | 0 | 1 | 0 | `stalled` |

Split-brain cells (13 of the 32 valid ones; a takeover was observed in every one of them):

| cell | verdict | jobs | completed | held | duplicate keys | accepted | queries | violations |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `fsq-takeover-before-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 1 | `duplicate_effect_marked_completed` |
| `naive-takeover-after-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 0 | `duplicate_effect_marked_completed` |
| `naive-takeover-before-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 0 | `duplicate_effect_marked_completed` |
| `pgboss-takeover-after-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 1 | `duplicate_effect_marked_completed` |
| `pgboss-takeover-before-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 1 | `duplicate_effect_marked_completed` |
| `pgboss_intent-takeover-before-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 2 | `duplicate_effect_marked_completed` |
| `bullmq-takeover-after-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 1 | `duplicate_effect_marked_completed` |
| `bullmq-takeover-before-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 1 | `duplicate_effect_marked_completed` |
| `river-takeover-after-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 1 | `duplicate_effect_marked_completed` |
| `river-takeover-before-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 1 | `duplicate_effect_marked_completed` |
| `dbos-takeover-after-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 0 | `duplicate_effect_marked_completed` |
| `dbos-takeover-before-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 0 | `duplicate_effect_marked_completed` |
| `bloodjobs-takeover-before-no-dedupe` | FAIL | 60 | 60 | 0 | 1 | 61 | 1 | `duplicate_effect_marked_completed` |

The 8 remaining takeover cells of the competitor run — `bpmin`'s four and `varmq`'s four — came back
`status: invalid`, so they carry no verdict of their own and are written `not measured` above.

## Blood Pool's 16 cells

0 of Blood Pool's 16 cells failed, so none of them appears in the table above. Every cell of
`bench/results/bp/summary.tsv`, with the columns that file writes:

| cell | verdict | jobs | completed | held | duplicate keys | accepted | queries | violations |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `bp-clean-dedupe` | PASS | 60 | 60 | 0 | 0 | 60 | 0 | — |
| `bp-after_claim-dedupe` | PASS | 60 | 60 | 0 | 0 | 60 | 0 | — |
| `bp-mid_work-dedupe` | PASS | 60 | 60 | 0 | 0 | 60 | 0 | — |
| `bp-after_effect_before_ack-dedupe` | PASS | 60 | 60 | 0 | 0 | 60 | 1 | — |
| `bp-after_output_before_ack-dedupe` | PASS | 60 | 60 | 0 | 0 | 60 | 0 | — |
| `bp-lostack-dedupe` | PASS | 60 | 52 | 8 | 0 | 60 | 0 | — |
| `bp-clean-no-dedupe` | PASS | 60 | 60 | 0 | 0 | 60 | 0 | — |
| `bp-after_claim-no-dedupe` | PASS | 60 | 60 | 0 | 0 | 60 | 0 | — |
| `bp-mid_work-no-dedupe` | PASS | 60 | 60 | 0 | 0 | 60 | 0 | — |
| `bp-after_effect_before_ack-no-dedupe` | PASS | 60 | 60 | 0 | 0 | 60 | 1 | — |
| `bp-after_output_before_ack-no-dedupe` | PASS | 60 | 60 | 0 | 0 | 60 | 0 | — |
| `bp-lostack-no-dedupe` | PASS | 60 | 52 | 8 | 0 | 60 | 0 | — |
| `bp-takeover-after-no-dedupe` | PASS | 60 | 60 | 0 | 0 | 60 | 1 | — |
| `bp-takeover-after-dedupe` | PASS | 60 | 60 | 0 | 0 | 60 | 1 | — |
| `bp-takeover-before-no-dedupe` | PASS | 60 | 59 | 1 | 0 | 60 | 1 | — |
| `bp-takeover-before-dedupe` | PASS | 60 | 60 | 0 | 0 | 60 | 1 | — |

In every cell the destination applied each effect key once — 60 accepted, 0 duplicate keys — and the
four takeover cells all carry `status: ok` and `takeover: yes`.

`bench/results/bp/verification.tsv` is an independent check of the same run. It recomputed 960
accepted digests and 943 completed digests from the 60 source shards, recorded exit 137 at all eight
injected crashes, and lists two owners in each of the four takeover cells — generation 1 and
generation 2 — with the generation-1 worker `fenced_out`. The eight cells with an injected crash show
61 claims for 60 jobs and 60 completed jobs; the `clean` and `lostack` cells show 60 claims.

### The takeover-before cell without deduplication

Every comparator that achieved a takeover failed this cell. Two adapters had no valid takeover
(`bench/results/bp/README.md`, `bench/results/bp/bp-takeover-before-no-dedupe/`). The harness froze
worker A with the first POST for job `j000001` in flight; after the 2000 ms lease expired, worker B
claimed generation 2. The receiver ledger shows three events for the effect key:

| Timestamp (ms) | Observation |
| ---: | --- |
| 1798629486375 | Receiver held the original POST before application |
| 1798629490938 | Worker B's lookup returned `query_missing` |
| 1798629493513 | Receiver accepted the released original at sequence 60 |

The lookup saw only effects already applied, so worker B could not rule out the in-flight POST and
held the job without resending. The accepted ledger has one row for the key, the job output says
`held` with a null digest, and the checker counted 60 distinct keys, 59 completed jobs, one hold and
no violations. In `dedupe` mode the same negative lookup led to a resend: the receiver accepted it at
sequence 1 and marked the released original `duplicate` at the same sequence, and the job completed.

## What the numbers say

1. **A crash between the effect and the acknowledgement duplicates the effect.** pg-boss, BullMQ and
   River redeliver the job, the worker posts again, and the job is marked completed with two effects
   recorded. A deduplicating destination hides this completely; a destination that does not deduplicate
   pays for it.
2. **DBOS narrows the window and does not close it.** Once a step is checkpointed it is not replayed,
   so `after_output_before_ack` passes where the three queue libraries fail. A crash inside the effect
   step, before its checkpoint, still duplicates.
3. **Preserving effect identity changes the result.** Adding only a durable intent record
   written before the effect, plus a query before resending, turns pg-boss from 4/6 into 6/6 in
   no-dedupe mode, with no change to its claiming, retry or acknowledgement behaviour
   (`pgboss_intent`). blood-jobs reaches the same result using its own durable attempt counter as the
   trigger to query first.
4. **An in-flight request cannot be un-sent.** In the `hold before` cells the destination has applied
   nothing when the takeover happens, so a query cannot prove anything, and every comparison adapter that took
   the job over resent and produced 61 effects for 60 jobs. Against a destination that does not
   deduplicate on the effect key, no queue can guarantee a single application; the correct behaviour
   is to stop and wait for an operator decision.
5. **The tested in-memory configuration loses work on a crash.** varmq loses the jobs of a crashed worker
   entirely, and when the crash lands after the effect it leaves an orphan effect: the side effect
   happened and the job no longer exists anywhere.
6. **A live but stalled worker can block its own takeover.** `bpmin` produced no valid split-brain cell
   at all: no second worker ever claimed the held job, because its claim kept a lock for the duration
   of the job.
7. **Blood Pool holds where the others duplicate.** In `after_effect_before_ack` no-dedupe — the cell
   pg-boss, BullMQ, River and DBOS fail with 61 accepted effects — Blood Pool records 60 accepted, 60
   completed and one lookup. In `takeover-before` no-dedupe it records 60 accepted, 59 completed, one
   held job and one lookup. The price is the operator decision a held job needs.
8. **A dropped reply is not retried automatically.** In both `lostack` cells the receiver applied all
   60 effects and dropped 8 replies; Blood Pool parked those 8 jobs, performed no lookup and left
   them held. Those two cells do not demonstrate automatic recovery of a lost reply — only that the
   runtime does not resend blindly.

## Deviations and unmeasured cells

- **The 20 `n/a` rows of `bench/results/compare.tsv`.** 156 of the 176 rows reproduce the published
  verdict (`same: yes`), 20 are `n/a`, and none differs. The 20 are the 16 cells of the empty `bp`
  slot (`documented slot, no adapter executable yet`) and varmq's four takeover cells, which were never
  published (`no published baseline for this cell`).
- **varmq's takeover cells are not results.** They measured `invalid: PASS`: no second worker ever
  claimed the held job, so no takeover was tested. They are written `not measured`.
- **`bpmin`'s takeover cells are `invalid` exactly as published.** A frozen worker that still holds a
  lock cannot be taken over, so the cell never tested a takeover. They are written `not measured`.
- **The Blood toolchain version.** `bench/adapters/bloodjobs/VERSION` records
  `blood-jobs 0.3.1 on Blood 0.0.26`, built with `BLOOD_TOOLCHAIN=0.0.26`; the host's `blood` reports
  0.0.27. All 16 blood-jobs cells ran and matched their published verdicts.
- **Doc 32 describes varmq's crash cells loosely.** It says "every crash cell: all 60 jobs lost, one
  orphan effect". The measured cells are in the table above: `after_claim` and `mid_work` complete 0
  of 60 jobs with no effect at all; `after_effect_before_ack` completes 0 with 1 accepted effect and
  an `orphan_effect`; `after_output_before_ack` completes 1 job, has 1 effect accepted and leaves 59
  jobs pending, with verdict FAIL `stalled`.
- **Blood Pool has no published baseline to compare with.** `bench/results/bp/summary.md` shows 0/6 in
  the published columns and `bench/results/bp/compare.tsv` records `published_status: absent` and
  `same: n/a` for all 16 cells, so its verdicts do not reproduce an earlier run of itself.
- **The two runs used different parallelism.** The competitor run measured 4 adapters in parallel; the
  Blood Pool run measured one adapter at a time (`bench/results/run.json`,
  `bench/results/bp/run.json`).
- **The harness and the adapter changed after the previous Blood Pool run.** `bench/README.md`,
  `bench/CONTRACT.md` and `bench/harness/summarize.mjs` changed, and `bench/adapters/bp/adapter` now
  reads the receiver's mode from `GET /stats`. `checker.mjs` and `receiver.mjs` are byte-identical to
  the versions in the previous run's hashes. The measured engine and HTTP driver are identified by
  `bench/results/bp/inputs.sha256`, and the previous and current hashes of the four changed files are
  in `bench/results/bp/README.md`.

## What Blood Pool's cells cover

The Blood Pool adapter runs the same 16 cells, and the scope of those cells is narrower than the
product:

- **The durable path runs in the worker process.** All 16 cells run the workload in the worker
  process, using the product's Postgres stores, leases, fenced checkpoints, effect engine and HTTP
  driver (`bench/adapters/bp/README.md`). The harness freezes the process group with `SIGSTOP`, and
  the production launcher uses `bwrap --new-session` inside a systemd scope, which that signal would
  miss; keeping one process layout lets the harness freeze the job code and the HTTP client together.
- **The sandbox is not in the measured path.** Those cells exclude the production worker loop,
  admission, sandbox and control socket, and use no trust setting and no degraded-isolation override.
  Isolation is evidenced elsewhere: the sandbox package tests, and the throughput run, which uses the
  production worker with untrusted sandboxed adapters under `allowDegradedIsolation: true` because the
  host cannot mount a fresh procfs — the probe reports `pid: false` and the worker records a
  `degraded_isolation` event on every such launch. What the sandbox does and does not isolate is in
  [docs/security.md](security.md).
- **The destination's deduplication capability is declared, not assumed.** Each worker asks the
  receiver's `/stats` which mode it runs in and passes `dedupe: <mode is dedupe>` to
  `createHttpDriver`, with the same `/effect` URL for the POST and the lookup — the declaration an
  operator makes with `BP_DESTINATION_<ID>_DEDUPE` (`bench/adapters/bp/adapter`,
  `bench/adapters/bp/README.md`). In the `no-dedupe` cells the driver was therefore told that the
  destination does not deduplicate, so a negative lookup authorises another POST only when the key
  already has a recorded outcome that is not `unknown`; otherwise the engine records `unknown` and
  holds the job. That rule is what the `takeover-before` no-dedupe cell measures, and it is the
  change since the previous Blood Pool run (`bench/results/bp/README.md`).
- **A crash inside an attempt does not lose the job.** The eight cells with an injected crash show 61
  claims for 60 jobs, 60 completed jobs and worker exit 137
  (`bench/results/bp/verification.tsv`).
- **A held job is a correct outcome, not an automatic recovery.** A dropped reply in a live attempt
  leaves the effect `unknown` and parks the job in `held` immediately, with no lookup on that path.
  Only an operator can release a held job, so the recovery passes leave it held and the checker accepts
  held jobs — 8 of 60 in each `lostack` cell and 1 in `bp-takeover-before-no-dedupe`. Blood Pool does
  not claim that an effect is applied once and only once: what it claims is that a duplicate external
  effect is never produced silently.

## Throughput

The competitor run produced no throughput numbers — doc 32 lists that as a limit of the run, and
`bench/README.md` records only per-cell submit and drain seconds in each cell's `timing.json`. The
only throughput measurement in this repository is Blood Pool's own
([bench/throughput/README.md](../bench/throughput/README.md)), so no number here can be compared with
another queue.

That run drained 48 preloaded jobs at concurrency 1, 4 and 8, three trials per condition — 18 trials
in one invocation — from 11:22:17.094 to 11:23:03.616 UTC on 2026-12-30, on `dev-2` with 16 CPUs,
Node v22.23.5 and PostgreSQL 17.12 (`bench/throughput/results.json`). It used the production worker:
each job got a fresh systemd scope, bubblewrap sandbox and Node process, with untrusted adapters and
`allowDegradedIsolation: true`. The probe reported `pid: false` and the worker logged 864 degraded
isolation events. The worker completed 864 attempts and 864 checkpointed steps; the 432 HTTP jobs
produced 432 POSTs and 432 confirmed receipts, and the no-op jobs produced none.

| Concurrent attempts | No-op median | One HTTP effect median | No-op range | One HTTP effect range |
| ---: | ---: | ---: | --- | --- |
| 1 | 10.52 | 9.82 | 9.75–10.92 | 9.18–10.54 |
| 4 | 29.76 | 27.60 | 29.72–31.21 | 24.79–28.23 |
| 8 | 75.52 | 63.45 | 71.02–76.24 | 63.03–74.31 |

Jobs per second: the median of three trials of 48 jobs, and the range across those three trials
(`bench/throughput/results.json`, `bench/throughput/README.md`).

The command that produced them (`bench/throughput/README.md`):

```bash
BP_REMOTE_DIR=/data/workspace/bp-bench/bp BP_DB=bp_bp_bench \
  /tmp/bp-suite/bprun.sh bench-bp bench/adapters/bp bench/throughput bench/harness \
  bench/CONTRACT.md bench/README.md bench/run.sh src -- @"$PWD/bench/throughput/measure.sh"
```

What these numbers do not say:

- **The denominator is a database interval.** It runs from the earliest `bp_attempts.started_at` to
  the latest `bp_attempts.ended_at`, both recorded by Postgres. Submission, the initial capability
  probe, completion polling delay and worker shutdown fall outside it; the process startup of every
  job is inside it.
- **The batches are short and the host is shared.** All six trials at concurrency 8 took less than a
  second each, and the destination is a local loopback server.
- **An earlier run is not comparable.** On the same day it measured 9.00, 25.11 and 54.53 jobs/s for
  no-op and 8.27, 20.06 and 43.70 with one HTTP effect, at concurrency 1, 4 and 8. Its
  10:50:02–10:50:58 UTC window fell inside the competitor run (10:11:06–10:57:12 UTC), so it shared
  the host with that workload. The run above started after the competitor run finished, so the
  difference cannot be attributed to the engine change alone.
- **A first remeasurement was discarded.** It ended with exit 137 during trial 2, in a
  11:21:21.444–11:21:29.984 UTC window, cause undetermined; the same command was repeated from the
  start and only the complete run contributed to the table.

## Sources

| File | What it provides |
| --- | --- |
| `bench/results/run.json`, `bench/results/run.rc` | Run window, parallelism, lease, adapters, runner exit code |
| `bench/results/bootstrap.tsv`, `bench/adapters/<adapter>/VERSION` | What was measured, and how it was built |
| `bench/results/summary.tsv` | Every measured cell: verdict, jobs, completed, held, duplicate keys, accepted, queries, violations |
| `bench/results/summary.md` | The per-adapter pass counts and the split-brain table |
| `bench/results/compare.tsv` | Measured against `bench/baseline/published.tsv` |
| `bench/results/<cell>/check.json`, `takeover.json`, `timing.json`, ledgers and logs | The raw evidence of one cell |
| `docs/research/32-correctness-benchmark-results.md` | The published verdicts this run reproduces, and the shape of the tables above |
| `bench/adapters/bp/README.md` | What the Blood Pool adapter runs, and what it excludes |
| `bench/results/bp/run.json`, `bench/results/bp/run-bp.log`, `bench/results/bp/bootstrap.tsv`, `bench/adapters/bp/VERSION` | The Blood Pool run window, parallelism, lease, manifest, adapter version and exit status |
| `bench/results/bp/summary.tsv`, `bench/results/bp/summary-bp.tsv`, `bench/results/bp/summary-takeover-bp.tsv` | Every Blood Pool cell: verdict, jobs, completed, held, duplicate keys, accepted, queries, violations |
| `bench/results/bp/verification.tsv` | Recomputed digests, worker exit codes, and the owners and generations of each takeover |
| `bench/results/bp/README.md`, `bench/results/bp/inputs.sha256` | What the 16 cells cover, the takeover-before timeline, the changed inputs and their hashes |
| `bench/results/bp/<cell>/check.json`, `takeover.json`, `attempts.jsonl`, `receiver-attempts.jsonl`, `accepted.jsonl`, `outputs.jsonl` | The raw evidence of one Blood Pool cell |
| `bench/throughput/results.json`, `bench/throughput/README.md` | The 18 throughput trials, their medians and ranges, the host, the probe and the method |
