# Blood Pool correctness benchmark

Measures whether a job queue's durable-execution story survives two things that actually happen in
production: a worker that dies at an arbitrary point, and two workers that both believe they own a
job. The workload is real data, the destination is a real HTTP service that can be made to lose an
acknowledgement or hold a request open, and the verdict comes from four independent ledgers rather
than from the queue's own opinion of itself.

This is a port of the reference harness at `/data/workspace/bp-bench/suite`. The published verdicts
it has to reproduce are in `docs/research/32-correctness-benchmark-results.md`; the methodology is
`docs/research/29-benchmark-methodology-and-workloads.md`.

The adapter manifests now request BullMQ 6.9.11 and pg-boss 12.44.0 or compatible updates. The published comparisons retain their original versions. To reproduce those measurements, install the exact versions in each adapter’s `VERSION` file.

## Layout

```
bench/
  run.sh                     every cell for every adapter, then the summary
  CONTRACT.md                the adapter contract (unchanged from the reference suite)
  README.md                  this file
  baseline/published.tsv     the 160 published cells, for comparison
  adapters/<name>/           one directory per measured competitor: adapter, VERSION, sources
  adapters/bp/               the Blood Pool slot (its contract is the slot section of CONTRACT.md)
  harness/env.sh             roots, ports, per-adapter state, adapter order
  harness/receiver.mjs       the destination under test
  harness/checker.mjs        the verdicts (ported verbatim, not edited)
  harness/takeover.mjs       helpers for the split-brain harness
  harness/run_cell.sh        one crash / lost-acknowledgement cell
  harness/run_takeover.sh    one split-brain cell
  harness/matrix.sh          the 12 crash cells for one adapter
  harness/takeover_matrix.sh the 4 split-brain cells for one adapter
  harness/bootstrap.sh       prepare the adapters (link packages, build Go and Blood, check Python)
  harness/summarize.mjs      summary.tsv, compare.tsv, summary.md
  harness/mkmanifest.mjs     build a manifest from the staged shards (not used by a measured run)
  harness/stage.sh           download and split the GH Archive hour (not used by a measured run)
  results/                   the evidence from the verified run
```

## The workload

`gharchive-enrich`: GH Archive 2023-02-08, hour 0 — 173 plain JSONL shards of 1000 events each.
The first 60 shards are the 60 jobs of a cell. No compression, so every language can read a shard.

One job, in order:

1. **claim** it durably, so exactly one live worker owns it
2. **read** `input_uri` and verify `sha256(file) == input_sha256`
3. **compute** `canonical`: `total=<lines>;` then `<type>=<count>;` for every distinct `type` in
   ascending byte order
4. **perform the effect**: `POST $BP_RECEIVER_URL/effect` with `{"effect_key","job_id","canonical"}`
5. **store the output row** (`job_id`, the `digest` the receiver returned, `state`)
6. **acknowledge** as `completed`

The manifest is `/data/workspace/bp-bench/data/manifest-60.json`; each job carries
`{ job_id, workload, input_uri, input_sha256, effect_key, submit_ts_ns, attempt_hint }`.

## The destination

`harness/receiver.mjs` is the effect destination. It is the only thing that can be trusted to know
what was applied, so it keeps its own ledger.

| behaviour | how |
| --- | --- |
| `dedupe` mode | a second effect with a known `effect_key` is recorded as `duplicate` and not applied twice |
| `no-dedupe` mode | every request is applied |
| lost acknowledgement | `BP_LOSE_ACK_EVERY=n`: after recording every n-th accepted effect the socket is destroyed, so the worker never learns the outcome |
| hold | `BP_HOLD_WHEN=before` or `after` plus `BP_HOLD_MS`: one effect request is held open — before the destination applies it, or after it applied it but before the response is written — until `POST /release` |
| query | `GET /effect?key=<effect_key>` answers `{"found":true|false}`; a correct worker asks this instead of resending blindly |
| bookkeeping | `GET /stats`, `POST /reset` |

## The cells

16 cells per adapter, 160 in a full run.

**Crash and lost-acknowledgement matrix** (`matrix.sh`) — 6 tags × 2 receiver modes:

| tag | injection | recovery passes |
| --- | --- | --- |
| `clean` | none | 1 s |
| `after_claim` | `BP_FAULT=after_claim` — the worker `SIGKILL`s itself right after claiming | 5 s, 15 s, 30 s |
| `mid_work` | `BP_FAULT=mid_work` — after reading and computing, before the effect | 5 s, 15 s, 30 s |
| `after_effect_before_ack` | `BP_FAULT=after_effect_before_ack` — the effect landed, the job was not acknowledged | 5 s, 15 s, 30 s |
| `after_output_before_ack` | `BP_FAULT=after_output_before_ack` — the output row is stored, the job was not acknowledged | 5 s, 15 s, 30 s |
| `lostack` | `BP_LOSE_ACK_EVERY=7` — the destination drops the acknowledgement of every 7th effect | 1 s |

Each tag runs once against a deduplicating destination and once against a non-deduplicating one:
`<adapter>-<tag>-dedupe` and `<adapter>-<tag>-no-dedupe`.

**Split-brain matrix** (`takeover_matrix.sh`) — 4 cells: `when=after|before` ×
`mode=no-dedupe|dedupe`, named `<adapter>-takeover-<when>-<mode>`.

1. Worker A is started in its own process group and the harness waits until the receiver is holding
   A's effect request.
2. A's whole process group is frozen with `SIGSTOP`. A stopped process cannot run its own client
   timeout, so the hold survives adapters that abort slow requests.
3. A's lease expires (`BP_LEASE_MS`, 2000 by default) and a second worker is given repeated chances
   to claim the held job.
4. `POST /release` lands the effect (`before`) or writes the withheld response (`after`), and A is
   resumed with `SIGCONT` as a stale owner.

**Validity.** A takeover cell is marked `invalid` — and is *not* a verdict — when A was never frozen
inside its effect request, when the held effect key has no job in the submissions ledger, or when no
second worker claimed the held job. `takeover.json` records which of the three happened. A queue
that holds a database lock across the body of a job cannot be taken over at all, and every one of
its takeover cells comes back `invalid`.

## What the verdicts mean

`checker.mjs` reads the four ledgers — the adapter's `submissions.jsonl` and `attempts.jsonl`, the
receiver's `accepted.jsonl` and `receiver-attempts.jsonl`, plus the adapter's `outputs.jsonl` from
`adapter dump` — and writes `check.json`. The verdict is `PASS` when there is no violation and
`FAIL` otherwise. The checker is ported verbatim: it defines the verdicts, so it is not edited.

| violation | meaning |
| --- | --- |
| `lost_at_submit` | a job in the manifest never appeared in the submissions ledger: the enqueue itself lost work |
| `no_terminal_state` | a job has no row at all in the output dump |
| `stalled` | a job is still `pending` or `running` when the cell ends |
| `effect_for_unknown_job` | the destination applied an effect whose key is not in the manifest |
| `duplicate_effect_marked_completed` | the destination applied one effect key twice **and** the queue reported that job `completed`: a silent duplicate, the worst outcome |
| `completed_without_effect` | a job is `completed` but the destination never accepted its effect |
| `digest_mismatch` | the digest the queue stored is not the digest the destination recorded for the effect |
| `orphan_effect` | an effect landed for a job that ended up neither `completed` nor `held` |

The columns in `summary-*.tsv`:

| column | meaning |
| --- | --- |
| `verdict` | `PASS` / `FAIL` / `ERROR` (no `check.json` was produced) |
| `jobs`, `completed`, `held` | jobs in the manifest, jobs reported `completed`, jobs reported `held` |
| `dup_keys` | effect keys the destination applied more than once. Not a violation on its own: a duplicate whose job ends `held` is the honest outcome for an unwinnable cell |
| `accepted` | effects the destination applied |
| `queries` | `GET /effect?key=` calls the worker made, i.e. whether it asked before resending |
| `violations` | the violation codes, `|`-separated |
| `status`, `takeover` | split-brain only: `ok` / `invalid`, and whether a second worker was observed |

`held` is the interesting state: the effect outcome is unknown and the job must not be resent
blindly. The `before` takeover cells against a non-deduplicating destination cannot be won by any
queue — the correct result is `held`, not a second effect.

## How to reproduce

Everything runs on the reference host `dev-2`: the workload data, the competitor databases, the
Redis container, the competitor `node_modules`, the dbos virtualenv and the Blood toolchain all live
there. Nothing is installed and no database is created or dropped.

```bash
BP_REMOTE_DIR=/data/workspace/bp-bench/port BP_SKIP_NODE_MODULES=1 BP_SKIP_SHARED=1 \
  /tmp/bp-suite/bprun.sh bench bench -- @/abs/path/to/script.sh
```

`bprun.sh` syncs `bench/` into `/data/workspace/bp-bench/port`, wiping the previous copy, and runs
the script there. Because it wipes the synced tree on every sync, a measured run writes its results
**outside** it:

```bash
bash bench/run.sh --results /data/workspace/bp-bench/port/results
```

`bench/run.sh` options:

| flag | default | meaning |
| --- | --- | --- |
| `--adapters a,b` | every adapter in `harness/env.sh` | which adapters to measure |
| `--jobs N`, `-j N` | 4 | adapters measured in parallel |
| `--phase all\|crash\|takeover` | `all` | which matrix to run |
| `--results DIR` | `bench/results` | where results go |
| `--lease-ms N` | 2000 | lease for the split-brain cells |
| `--no-bootstrap` | off | reuse the existing `bootstrap.tsv` |

A full run is 10 adapters × 16 cells and takes roughly half an hour at `--jobs 4`; the fixed recovery
sleeps dominate. `bprun.sh` caps a single remote command at 590 s, so a full run is launched
detached (`setsid nohup … &`) and polled until `results/run.rc` appears.

Each cell writes:

```
results/<cell>/submissions.jsonl  attempts.jsonl  outputs.jsonl     the adapter's ledgers
results/<cell>/accepted.jsonl     receiver-attempts.jsonl          the destination's ledgers
results/<cell>/check.json         the verdict and the counts
results/<cell>/timing.json        submit and drain seconds
results/<cell>/worker.log  receiver.log  worker-a.log  worker-b.log
results/<cell>/takeover.json      split-brain cells only: status, held job, freeze and takeover facts
results/<cell>.out                the cell's stdout
```

and the run writes `bootstrap.tsv`, `summary-<adapter>.tsv`, `summary-takeover-<adapter>.tsv`,
`run-<adapter>.log`, `run.json`, then `summary.tsv`, `compare.tsv` and `summary.md`.

## The baseline

`bench/baseline/published.tsv` holds the 160 published cells as `adapter phase tag mode status
verdict`, derived from the reference host's own result tables
(`/data/workspace/bp-bench/results/summary-<adapter>-<mode>.tsv` and
`summary-takeover-<adapter>.tsv`) and cross-checked against
`docs/research/32-correctness-benchmark-results.md`. `varmq` has no published takeover result, so
those four rows are `absent` and are reported as `n/a` rather than as a mismatch.

`summarize.mjs` compares every measured cell against it and writes `compare.tsv`; a cell that
differs is listed in `summary.md` with pointers to its raw output.

## Measuring Blood Pool

`bench/adapters/bp/` is the documented slot for the Blood Pool adapter: drop an executable `adapter`
there and the same 16 cells measure the product, with no harness file changes. The contract the
runner expects — files, CLI, environment, ledgers, the four fault points and the invariants the cells
exercise — is the slot section of `bench/CONTRACT.md`, which also spells out the one rule that
differs from the competitor adapters: for Blood Pool the intent layer is the thing being measured,
so the "do not wrap the effect in your own outbox" rule does not apply.

The slot was empty during the run recorded below, so `bp` is reported as `slot empty` there. The
product's own adapter, its notes and its results have since been added in `bench/adapters/bp/` and
`bench/results/bp/`, measured with this harness.

## Measured results

Run on `dev-2` from 2026-12-30 10:11:06Z to 10:57:12Z: Node v22.23.5, 4 adapters at a time, lease
2000 ms, manifest `/data/workspace/bp-bench/data/manifest-60.json`, 10 adapters × 16 cells = 160
cells, runner exit code 0.

```
BP_REMOTE_DIR=/data/workspace/bp-bench/port BP_SKIP_NODE_MODULES=1 BP_SKIP_SHARED=1 \
  /tmp/bp-suite/bprun.sh bench bench -- @/abs/path/to/script.sh
```

where the script launches the run detached, so it survives `bprun.sh`'s 590 s cap, and writes
`run.rc` when it finishes:

```
setsid nohup bash -c 'bash bench/run.sh --results /data/workspace/bp-bench/port/results --jobs 4; \
  echo $? > /data/workspace/bp-bench/port/results/run.rc' < /dev/null > /dev/null 2>&1 &
```

Crash and lost-acknowledgement cells that passed, out of 6 per mode:

| adapter | version | dedupe | no-dedupe | published dedupe | published no-dedupe | match |
| --- | --- | --- | --- | --- | --- | --- |
| `fsq` | fsq reference implementation (Node, zero dependencies) | 6/6 | 6/6 | 6/6 | 6/6 | yes |
| `naive` | naive control (Node, zero dependencies) | 6/6 | 4/6 | 6/6 | 4/6 | yes |
| `pgboss` | pg-boss 12.43.0 (Node, pg 8.23.1) | 6/6 | 4/6 | 6/6 | 4/6 | yes |
| `pgboss_intent` | pg-boss 12.43.0 + intent record (Node, pg 8.23.1) | 6/6 | 6/6 | 6/6 | 6/6 | yes |
| `bullmq` | BullMQ 6.9.8 (Node, ioredis 6.2.0) | 6/6 | 4/6 | 6/6 | 4/6 | yes |
| `river` | river v0.51.3 (Go 1.27.5, pgx v5.11.0) | 6/6 | 4/6 | 6/6 | 4/6 | yes |
| `dbos` | dbos 3.9.0 (Python 3.13.5) | 6/6 | 5/6 | 6/6 | 5/6 | yes |
| `bpmin` | bpmin design (Node CommonJS, pg 8.23.1) | 6/6 | 6/6 | 6/6 | 6/6 | yes |
| `bloodjobs` | blood-jobs 0.3.1 on Blood 0.0.26 | 6/6 | 6/6 | 6/6 | 6/6 | yes |
| `varmq` | varmq commit e7af64a (Go 1.27) | 2/6 | 2/6 | 2/6 | 2/6 | yes |

Split-brain cells:

| adapter | hold after, no-dedupe | hold after, dedupe | hold before, no-dedupe | hold before, dedupe |
| --- | --- | --- | --- | --- |
| `fsq` | PASS | PASS | FAIL | PASS |
| `naive` | FAIL | PASS | FAIL | PASS |
| `pgboss` | FAIL | PASS | FAIL | PASS |
| `pgboss_intent` | PASS | PASS | FAIL | PASS |
| `bullmq` | FAIL | PASS | FAIL | PASS |
| `river` | FAIL | PASS | FAIL | PASS |
| `dbos` | FAIL | PASS | FAIL | PASS |
| `bpmin` | invalid: PASS | invalid: PASS | invalid: PASS | invalid: PASS |
| `bloodjobs` | PASS | PASS | FAIL | PASS |
| `varmq` | invalid: PASS | invalid: PASS | invalid: PASS | invalid: PASS |

`compare.tsv` for the run: **156 cells identical to the published verdict, 20 `n/a`, 0 different.**
The 20 are the 16 cells of the empty `bp` slot and the four `varmq` takeover cells, which were never
published. `bpmin`'s takeover cells come back `invalid` exactly as published: a frozen worker that
still holds a lock cannot be taken over, so the cell never tested a takeover.

The evidence in `bench/results/` was pulled from the reference host's
`/data/workspace/bp-bench/port/results` after the run: `summary.md`, `summary.tsv`, `compare.tsv`,
`run.json`, `bootstrap.tsv`, one `summary-<adapter>.tsv` and one `summary-takeover-<adapter>.tsv`
per adapter, and for every cell its `check.json`, `takeover.json`, `timing.json`, logs and the four
ledgers.

