# Blood Pool 0.1.0 correctness results

**16 passed, 0 failed, 0 invalid.** In the previously failing takeover without destination
deduplication, the receiver applied the in-flight effect once and the job ended `held`.
With deduplication, the worker resent the request and the receiver suppressed the repeat.
All four takeovers were valid. In every cell the receiver accepted each effect key once.

This [run](run.json) used Node v22.23.5 on dev-2 from 11:10:25 to 11:18:22 UTC on
2026-12-30. Each cell processed the same 60 GH Archive shards. [summary.tsv](summary.tsv)
records the checker verdicts, counts and violation codes. The [generated summary](summary.md)
shows 0/6 in the published columns because the harness had no published Blood Pool baseline.
[compare.tsv](compare.tsv) marks that baseline absent for every cell.

## What was measured

The [adapter](../../adapters/bp/README.md) runs the workload in the worker process using
the product's leased claims, checkpointed steps, effect engine and HTTP driver. The harness
freezes the worker's process group. A sandbox child would start a new session and escape
that freeze. These 16 cells exclude sandbox isolation, control RPC, admission and the
production worker scheduler. The [throughput benchmark](../../throughput/README.md) uses the
production worker and untrusted adapters with `allowDegradedIsolation: true`.

| Cell | Dedupe | No dedupe | Evidence per mode |
| --- | --- | --- | --- |
| Clean | PASS | PASS | 60 completed, 60 accepted |
| After claim | PASS | PASS | 61 claims, 60 completed, 60 accepted |
| Mid-work | PASS | PASS | 61 claims, 60 completed, 60 accepted |
| After effect, before recording | PASS | PASS | One successful lookup, 60 completed, 60 accepted |
| After output, before acknowledgement | PASS | PASS | Zero lookups, 60 completed, 60 accepted |
| Lost acknowledgements | PASS | PASS | 8 dropped replies, 52 completed, 8 held, 60 accepted, zero lookups |
| Takeover after application | PASS | PASS | One successful lookup, 60 completed, 60 accepted |
| Takeover before application | PASS | PASS | One negative lookup and 60 accepted in each mode. Dedupe completed 60. No dedupe completed 59 and held 1. |

A pass allows held jobs. In the [dedupe](bp-lostack-dedupe/check.json) and
[no-dedupe](bp-lostack-no-dedupe/check.json) lost-acknowledgement cells, the receiver applied
all 60 effects and dropped eight replies. The engine held those eight jobs in each cell.
The recovery pass left them held, so these cells do not demonstrate automatic recovery
of lost replies.

## Takeover before application

In [no-dedupe mode](bp-takeover-before-no-dedupe/takeover.json) the harness froze worker A
with the first POST for job `j000001` in flight. After the 2,000 ms lease expired,
[worker B claimed generation 2](bp-takeover-before-no-dedupe/attempts.jsonl).
The [receiver ledger](bp-takeover-before-no-dedupe/receiver-attempts.jsonl) shows three
events for `gharchive-enrich:2023-02-08-0:s000000`.

| Timestamp (ms) | Observation |
| ---: | --- |
| 1798629486375 | Receiver held the original POST before application |
| 1798629490938 | Worker B's lookup returned `query_missing` |
| 1798629493513 | Receiver accepted the released original at sequence 60 |

The lookup saw only effects already applied. Worker B could not rule out an in-flight POST,
so it held the job without resending. [Worker A](bp-takeover-before-no-dedupe/worker-a.log)
was fenced out. The [accepted ledger](bp-takeover-before-no-dedupe/accepted.jsonl) has one
row for the key and the [job output](bp-takeover-before-no-dedupe/outputs.jsonl) says `held`
with a null digest. The [checker](bp-takeover-before-no-dedupe/check.json) counted 60 distinct
keys, 59 completed jobs, one hold and no violations. The previous
`duplicate_effect_marked_completed` violation did not recur.

In [dedupe mode](bp-takeover-before-dedupe/takeover.json) the same negative lookup led to
a resend. The [receiver](bp-takeover-before-dedupe/receiver-attempts.jsonl) accepted it at
sequence 1, then marked the released original `duplicate` at the same sequence.
[Job `j000001`](bp-takeover-before-dedupe/outputs.jsonl) completed. The
[checker](bp-takeover-before-dedupe/check.json) counted 60 completed jobs and 60 unique
accepted keys.

## Changes since the previous run

For a destination without deduplication, the engine now treats a negative lookup as
inconclusive in two cases. Either the previous dispatch has no recorded outcome, or its last
outcome was `unknown`. In both cases the engine records `unknown` and holds the job.
The [input hashes](inputs.sha256) identify the measured engine and HTTP driver.

The harness port finished after the previous run. Its final edits changed `bench/README.md`,
`bench/CONTRACT.md` and `bench/harness/summarize.mjs`, so the formatting of the generated
summaries may differ. Both `checker.mjs` and `receiver.mjs` are byte-identical to the
versions recorded in the previous run's hashes. The checker rules and receiver behaviour
stayed the same.

The [adapter](../../adapters/bp/adapter) now reads the receiver's mode from `GET /stats` and
sets the HTTP driver's `dedupe` flag only for `dedupe` mode. Previously the driver defaulted
to `false` in both modes. With the revised engine, that setting would have held the job even
when the destination could safely suppress a duplicate. The lookup counts above cover
`GET /effect` only.

| File | Run | SHA-256 |
| --- | --- | --- |
| `bench/README.md` | Previous | `348fbb6b000cc6429595d67b397fc6454e6c9f7dbd22362917c4e3332d14a84d` |
| | Current | `70eb41a893c5924bcab91975266d7eecf932696f71d2f4450bef82b65e17aacd` |
| `bench/CONTRACT.md` | Previous | `1e375fc0fad537fb5d80bdbba52018e73507d28fe6c307a12a887fd09fc2d97b` |
| | Current | `4c7dd5376e8e52e36260ff0210b2cf42b53701a3f4cf2772ed04593aad853336` |
| `bench/harness/summarize.mjs` | Previous | `8b6ad437f614bdd0f7b2a03ee069919ba85205f030bd90ab5c8ad70840869025` |
| | Current | `83c6963923e501a9186f6084478679d5ffaa70b3f78b8e9deba5e61a3d62171e` |
| `bench/adapters/bp/adapter` | Previous | `81f5994ec79487ebf9a10e8dc0949627104c43bfa9a8d438c93ee6ee67a537d6` |
| | Current | `18712d63bee3f900317a113cf7363c34bcb002a62053f7f41d00d070131283c9` |

## Reproduce and verify

Run these commands in order from the package root with the dev-2 toolchain and database
`bp_bp_bench`. The adapter needs permission to create the `bp_correctness` schema. Each
invocation replaces the synced source tree, so wait for the previous one to finish.

```bash
BP_REMOTE_DIR=/data/workspace/bp-bench/bp BP_DB=bp_bp_bench \
  /tmp/bp-suite/bprun.sh bench-bp bench/adapters/bp bench/throughput bench/harness \
  bench/CONTRACT.md bench/README.md bench/run.sh src -- @"$PWD/bench/adapters/bp/measure.sh"

BP_REMOTE_DIR=/data/workspace/bp-bench/bp BP_DB=bp_bp_bench \
  /tmp/bp-suite/bprun.sh bench-bp bench/adapters/bp bench/throughput bench/harness \
  bench/CONTRACT.md bench/README.md bench/run.sh src -- \
  'out=/data/workspace/bp-bench/bp-results; node bench/adapters/bp/verify.mjs "$out" > "$out/verification.tsv"'
```

The [run log](run-bp.log) records the adapter version and exit status. The scripts keep
results and state outside the synced tree. [harness-mtimes.tsv](harness-mtimes.tsv) records
the synced modification times in Unix seconds. The protected files and manifest matched
their expected SHA-256 values before and after each invocation. All [measured inputs](inputs.sha256)
match the current sources and the manifest on dev-2.

The [independent verification](verification.tsv) recomputed the expected digests from the
60 source shards and checked all 960 accepted rows and 943 completed outputs. It confirmed
exit 137 at all eight injected crashes. In each takeover a different worker claimed
generation 2 and the generation 1 worker logged `fenced_out`.
