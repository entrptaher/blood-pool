# Blood Pool correctness adapter

This executable runs the 16 cells in [the shared harness](../../README.md) using the product's
Postgres stores, leases, fenced checkpoints, effect engine and HTTP driver. It takes the workload
and the effect key from the supplied manifest. The benchmark adds no outbox, automatic operator
decision or destination-side deduplication.

## Scope and isolation

All 16 cells run the workload **in the worker process**. The harness freezes the process group
with `SIGSTOP`. The production launcher uses `bwrap --new-session` inside a systemd scope, so
that signal would miss the sandbox child. Keeping the same process layout for every cell lets the
harness freeze all job code and the HTTP client together. A second worker can reclaim a job only
when Postgres considers its lease expired. A stale worker stops at the first fenced result.

These cells exclude the production worker loop, admission, sandbox and control socket. No trust
setting or degraded isolation override is used here. See the sandbox package tests for isolation
coverage. The [throughput run](../../throughput/README.md) uses the production worker and untrusted
sandboxed adapters with `allowDegradedIsolation: true` because the host cannot mount a fresh procfs.
The probe reports `pid: false` and the worker records a degraded isolation event on every such launch.

## Commands and ledgers

| Command | What the harness observes |
| --- | --- |
| `adapter reset` | Apply the product schema, then truncate only the six job-related tables in the dedicated `bp_correctness` schema. Use `BP_PG_URL` if supplied, otherwise `DATABASE_URL`. No Redis or filesystem queue. |
| `adapter submit <manifest>` | Call `JobStore.submit` for each entry using its external job ID as the submission key. Append the external ID, effect key, internal UUID and timestamp to `$BP_OUT/submissions.jsonl`. |
| `adapter worker` | Claim until the store has no eligible jobs. Append exactly one `phase: claim` row per attempt to `$BP_OUT/attempts.jsonl`, including worker ID and generation. Both ledgers use `appendFileSync`. |
| `adapter dump` | Print one JSON line per job with the manifest ID, persisted job state and checkpoint digest. Map terminal `failed` to `failed_permanent`. The harness writes `outputs.jsonl` and the receiver owns both destination ledgers. |

The worker takes a lease of `BP_LEASE_MS` milliseconds (default 2000). There is one step. It
verifies the SHA-256 of the shard bytes and fails permanently on mismatch. It counts every line
in the total and sorts the type counts by UTF-8 byte order. The request contains `job_id`,
`effect_key` and the canonical string. The receiver URL defaults to `http://127.0.0.1:8099`.

`createHttpDriver` uses `$BP_RECEIVER_URL/effect` for both POST and GET. Each worker asks the
receiver's `/stats` endpoint which mode it runs in and declares that deduplication capability to
the driver, because the receiver in `dedupe` mode honours the effect key and the one in `no-dedupe`
mode does not. Replaying an unresolved intent makes the engine query by key. A positive lookup
supplies the receiver digest. A negative lookup authorizes another POST only when a second POST
cannot duplicate the effect — the destination deduplicates, or the key already has a recorded
outcome. Otherwise the engine records `unknown` and holds the job. The benchmark does not inspect
the receiver's private state to detect that race.

A dropped reply in a live attempt follows a different path. The engine records `unknown` and
immediately parks the job in `held`. It does not perform a lookup on that path. This differs from
the immediate reconciliation described in the [generic contract](../../CONTRACT.md). Only an
operator may release a held job, so recovery passes leave it held. The checker accepts held jobs.
See the [raw results](../../results/bp/summary.tsv) for separate completion and hold counts.

## Fault boundaries

`BP_FAULT_AFTER` counts hits of the configured `BP_FAULT` point, starting at 1. At the selected
hit the worker kills itself with `SIGKILL` without cleanup.

| Point | Last operation before the kill |
| --- | --- |
| `after_claim` | Durable claim and synchronous claim ledger append |
| `mid_work` | Verified and computed the canonical shard summary |
| `after_effect_before_ack` | The real HTTP send returned an accepted receipt. The hook fires before the engine receives it and calls `recordAttempt`, leaving an unresolved intent. |
| `after_output_before_ack` | Fenced `stepComplete` committed the digest. The job acknowledgement is a separate `complete` call. On replay the worker uses the completed step's output. |

## Reproduce on the reference host

Run from the repository root with the preinstalled toolchain and database `bp_bp_bench`.
The script compiles only the measured product modules and their dependencies using the project's
TypeScript settings. It records the synced harness mtimes and input checksums before running
`bash bench/run.sh --adapters bp --jobs 1 --results "$BP_BENCH_RESULTS"`.

```bash
BP_REMOTE_DIR=/data/workspace/bp-bench/bp BP_DB=bp_bp_bench \
  /tmp/bp-suite/bprun.sh bench-bp bench/adapters/bp bench/throughput bench/harness \
  bench/CONTRACT.md bench/README.md bench/run.sh src -- @"$PWD/bench/adapters/bp/measure.sh"
```

Results go to `/data/workspace/bp-bench/bp-results` and state goes to
`/data/workspace/bp-bench/bp-state`. The harness selects the receiver ports.
Wait for this command to finish before using the same remote directory again. Each sync
replaces its source tree.

## Check the evidence

The optional read-only check recomputes expected digests from the original shards, inspects the
worker exit codes and lists the owners and generations of the frozen job. It leaves the shared
checker's output intact. To reproduce the additional `verification.tsv` report, run after the
matrix has finished.

```bash
BP_REMOTE_DIR=/data/workspace/bp-bench/bp BP_DB=bp_bp_bench \
  /tmp/bp-suite/bprun.sh bench-bp bench/adapters/bp bench/throughput bench/harness \
  bench/CONTRACT.md bench/README.md bench/run.sh src -- \
  'out=/data/workspace/bp-bench/bp-results; node bench/adapters/bp/verify.mjs "$out" > "$out/verification.tsv"'
```
