# Correctness benchmark: does a job survive a crash without duplicating its side effect?

First measured results. Everything here was executed on 2026-12-30 on one Linux box
(instabox `dev-2`, 16 vCPU, 32 GiB), not simulated and not read from documentation.

## What was measured

**Workload.** One real hour of GH Archive (2023-02-08 hour 0, 4.4 M events), split into 173 plain
JSONL shards of 1000 events. Each cell runs the first 60 shards as 60 jobs. A job reads its shard,
verifies its SHA-256, counts events per `type`, POSTs that summary to an external receiver, stores
an output row and acknowledges.

**The receiver** stands in for a side-effecting destination. It runs in two modes: `dedupe`
(idempotent on `effect_key`) and `no-dedupe` (accepts every request). It can drop the
acknowledgement of every n-th accepted effect, and it can be queried by key
(`GET /effect?key=…`) to find out whether an effect already landed.

**The matrix** is 6 cells × 2 receiver modes = 12 cells per adapter:

| cell | what is injected |
| --- | --- |
| `clean` | nothing |
| `after_claim` | SIGKILL right after the job is claimed |
| `mid_work` | SIGKILL after the input is parsed, before the effect |
| `after_effect_before_ack` | SIGKILL after the effect landed, before it is recorded |
| `after_output_before_ack` | SIGKILL after the output row, before the queue acknowledgement |
| `lostack` | every 7th acknowledgement is dropped by the receiver |

Recovery passes then run until the queue is quiescent, and a checker verifies four ledgers:
no job lost at submit, no job without a terminal state, no stalled job, no effect for an unknown
job, no duplicate effect on a job marked completed, no job completed without an effect, no orphan
effect, and digest agreement.

## Controls

| adapter | what it is | result |
| --- | --- | --- |
| `fsq` | hand-written reference: outbox intent before the effect, query before resend | **12/12 pass** |
| `naive` | same shape, no intent record, blind retry on an unknown outcome | 10/12 — fails `after_effect_before_ack` and `lostack` in no-dedupe |

`naive` produced 9 duplicated effect keys (69 accepted effects for 60 jobs) in `lostack` and 1 in
`after_effect_before_ack`, and marked those jobs completed. The checker catches that, so a library
that fails is failing on its own merits. In dedupe mode the same adapter passes 6/6: the
destination absorbs the resends and the duplication becomes invisible.

## Results

| adapter | version | dedupe | no-dedupe | how it fails |
| --- | --- | --- | --- | --- |
| `fsq` (reference) | — | 6/6 | 6/6 | — |
| `pgboss` | pg-boss 12.43.0 | 6/6 | 4/6 | 1 duplicated effect in each of the two post-effect crash cells |
| `bullmq` | BullMQ 6.9.8 | 6/6 | 4/6 | identical to pg-boss, byte-identical summaries |
| `river` | river v0.51.3 | 6/6 | 4/6 | same two cells; redelivery after rescue |
| `dbos` | dbos 3.9.0 (Python) | 6/6 | 5/6 | only `after_effect_before_ack` |
| `varmq` | commit e7af64a (post v1.11.0) | 2/6 | 2/6 | every crash cell: all 60 jobs lost, one orphan effect |
| `pgboss_intent` | pg-boss 12.43.0 + intent record | 6/6 | 6/6 | — |
| `bpmin` | our own design, Node + `pg` 8.23.1 | 6/6 | 6/6 | — |
| `bloodjobs` | blood-jobs 0.3.1 on Blood 0.0.26 | 6/6 | 6/6 | — |

`bpmin` is the design this project would build: `FOR UPDATE SKIP LOCKED` claim with a lease, a
fencing token compared on every write, an outbox intent before the effect, query before resend and
a step checkpoint keyed by `(job_id, ordinal)`. It passes the same 12 cells as the `fsq` reference
and the intent-wrapped pg-boss. The child that built it also reported ad-hoc checks of stale-worker
fencing, checksum rejection and resend after an HTTP 503; those left no artefacts on the box, so
treat them as reported rather than reproduced.

`bloodjobs` wraps blood-jobs' own claim, retry and acknowledgement and still reaches 12/12 without
an outbox of its own: the library's durable `job.attempt` counter is enough of an intent signal —
the worker queries the destination before posting whenever `attempt > 1`, and again after any POST
whose outcome is unknown. Its output row is written in a separate transaction fenced on
`(claim_generation, worker_id, lease_until_ns > now)`, so the `after_output_before_ack` window stays
real. Two things about it are worth recording: `blood check` rejects the package
(`jobs.run_queue_until_cancelled needs std.tasks.Tasks (.Scheduler), which its external package was
not granted`) while `blood build` succeeds because that function is unreachable from the adapter's
entry point, so the adapter uses `drain_queue_at` / `rescue_stuck_in_queue` instead; and blood-jobs
has no `held` state, which the adapter maps to an output row plus `Outcome.Discard` (never
triggered in these cells).

## What the numbers say

1. **A crash between the effect and the acknowledgement duplicates the effect.** pg-boss, BullMQ
   and River all re-deliver the job, the worker posts again, and the job is marked completed with
   two effects recorded. A destination that dedupes hides this completely; a destination that does
   not dedupe pays for it. This is the single most important result here.

2. **DBOS narrows the window but does not close it.** Once a step is checkpointed it is not
   replayed, so `after_output_before_ack` passes where the three queue libraries fail. A crash
   *inside* the effect step, before its checkpoint, still duplicates.

3. **The fix is the effect-identity layer, not a different queue.** Adding only a durable intent
   record written before the effect, plus a query before resending, turns pg-boss from 10/12 into
   12/12 — no change to its claiming, retry or acknowledgement behaviour. The intent signal does not
   even have to be a separate table: blood-jobs reaches the same 12/12 using only its own durable
   attempt counter as the trigger to query first.

4. **The lost-acknowledgement cells are not a library property.** Every adapter queries the
   destination on an in-process error, so all of them pass those cells. With that query disabled,
   DBOS's own step retries produced 9 duplicated keys in no-dedupe mode. Treat `lostack` as a test
   of the reconciliation logic, and the crash cells as the test of the library.

5. **An in-memory pool is at-most-once, not at-least-once.** varmq loses all 60 jobs on any
   SIGKILL, and when the crash lands after the effect it leaves an orphan effect: the side effect
   happened and the job no longer exists anywhere.

## Split-brain and takeover

A second matrix was added: two workers, one job. The receiver holds the first effect request
(`BP_HOLD_WHEN=after` withholds only the response, `before` withholds the request itself). Worker A
is frozen with `SIGSTOP` on its process group while it is inside that request, the lease expires, a
second worker takes the job over, and only then is the hold released and A resumed — so A continues
as a stale owner that still believes it is in charge. Each cell is run against a deduplicating and a
non-deduplicating destination.

The first attempt at this matrix produced results that were wrong, and they are not reported here.
Two defects made every cell look like a pass: A's own HTTP client timed out, escaped the hold,
reconciled through a query and completed the job, so no takeover ever happened; and the takeover
detector counted any row in the attempts ledger, including A's own post-release completion. The
published method freezes A's whole process group and verifies the frozen state, counts only
claim-phase rows, disables the receiver's request timeouts while a hold is armed, and marks a cell
`invalid` when no second claim was observed. All first-run numbers were discarded.

Results, `status: ok` cells only, 60 jobs each:

| adapter | hold after, no-dedupe | hold before, no-dedupe | dedupe destination |
| --- | --- | --- | --- |
| `fsq` | pass | **fail** (61 effects for 60 jobs) | pass |
| `pgboss_intent` | pass | **fail** (61) | pass |
| `bloodjobs` | pass | **fail** (61) | pass |
| `naive` | **fail** (1 duplicate) | **fail** (61) | pass |
| `pgboss` | **fail** (1 duplicate) | **fail** (61) | pass |
| `bullmq` | **fail** (1 duplicate) | **fail** (61) | pass |
| `river` | **fail** (1 duplicate) | **fail** (61) | pass |
| `dbos` | **fail** (1 duplicate) | **fail** (61) | pass |
| `bpmin` | *invalid* | *invalid* | *invalid* |

Three things follow.

6. **A stale owner duplicates the effect unless the destination deduplicates.** When the effect has
   already landed and only the acknowledgement is missing, an intent record plus query-before-resend
   is enough: `fsq`, `pgboss_intent` and `bloodjobs` produce exactly one effect per job. Every
   adapter without that layer duplicates, including River, whose stale-owner weakness on completion
   was previously untested.

7. **An in-flight request cannot be un-sent.** In the `before` cells the destination has not
   processed anything when the takeover happens, so a query cannot prove anything and the correct
   behaviour is to hold. Every adapter in the table failed this cell, including the three that pass
   everything else: they resent and produced 61 effects for 60 jobs. Exactly-once delivery against a
   destination that does not deduplicate on the effect key is not achievable, and a runtime that
   claims otherwise is wrong. The product requirement is to hold for an operator decision instead of
   resending.

8. **A live-but-stalled worker can block its own takeover.** `bpmin` produced no valid cell at all:
   no second worker ever claimed the held job. Its claim kept a lock for the duration of the job, so
   a worker that is alive but not making progress cannot be replaced. This is why the schema rule
   "no statement holds a lock across the body of a job" exists, and it is a defect a queue library
   can hide for a long time because it only appears when a process is frozen rather than killed.

## Limits of this run

- The split-brain cells above cover one frozen worker and one takeover. They do not cover three or
  more concurrent owners, or a takeover that happens while the runtime itself is restarting.
- No throughput, latency or memory numbers yet. Correctness came first on purpose.
- One machine, 60 jobs per cell, no real power loss.

## Artefacts

Harness, adapters, per-cell ledgers and `check.json` are on `dev-2` under
`/data/workspace/bp-bench/{suite,results,data}`. The 173-shard dataset and the manifests are in
`data/`; each cell's `submissions.jsonl`, `attempts.jsonl`, `accepted.jsonl`,
`receiver-attempts.jsonl`, `outputs.jsonl` and `check.json` are in `results/<cell>/`. The split-brain
harness (`run_takeover.sh`, `takeover_matrix.sh`, `takeover.mjs`, the receiver's hold support) is in
`suite/`, with per-adapter summaries in `results/summary-takeover-<adapter>.tsv` and per-cell
`takeover.json`.
