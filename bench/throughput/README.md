# Sandboxed worker throughput

The worker drains 48 preloaded jobs at concurrency 1, 4 and 8. Each job gets a fresh
systemd scope, bubblewrap sandbox and Node process. The same SDK program implements two
untrusted adapters. Both checkpoint one empty step. The HTTP adapter also declares a
single effect through the control socket. The built-in HTTP driver posts a job ID to
an ephemeral loopback server, which checks the idempotency header and returns a JSON receipt.

## Results on dev-2

The [run](results.json) lasted from 11:22:17.094 to 11:23:03.616 UTC on 2026-12-30.
The host exposed 16 CPUs and ran Node v22.23.5 and PostgreSQL 17.12. Each median and
range below is in jobs per second across three trials of 48 jobs.

| Concurrent attempts | No-op median | One HTTP effect median | No-op range | One HTTP effect range |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 10.52 | 9.82 | 9.75–10.92 | 9.18–10.54 |
| 4 | 29.76 | 27.60 | 29.72–31.21 | 24.79–28.23 |
| 8 | 75.52 | 63.45 | 71.02–76.24 | 63.03–74.31 |

All 18 trials completed in one invocation. The worker completed 864 attempts and 864
checkpointed steps. The 432 HTTP jobs produced 432 POSTs and 432 confirmed receipts.
The no-op jobs produced zero POSTs. Peak concurrency reached the configured limit in
every trial. The probe reported `pid: false` and the worker logged 864 degraded isolation
events. The [input hashes](inputs.sha256) match the current sources.

The previous run on 2026-12-30 measured 9.00, 25.11 and 54.53 jobs/s for no-op and
8.27, 20.06 and 43.70 for HTTP at concurrency 1, 4 and 8. Its entire 10:50:02–10:50:58 UTC
window fell inside the [combined correctness run](../results/run.json) from 10:11:06
to 10:57:12 UTC. The [varmq log](../results/run-varmq.log) confirms that adapter was
running from 10:38:49 to 10:57:12 UTC. The earlier measurement shared dev-2 with that
workload. Host contention could explain the lower rates. The new run started after
the other benchmark finished, so the difference cannot be attributed to the engine
change alone. All six trials at concurrency 8 took less than a second each.

The first remeasurement ended with exit 137 during trial 2. The modification times of
`inputs.sha256` and `worker.log` put the observed window at 11:21:21.444–11:21:29.984 UTC
on 2026-12-30.
The log showed one verified no-op trial and 33 HTTP launches. The cause is undetermined.
We discarded that partial run and repeated the same command from the start. Only the
complete 11:22:17.094–11:23:03.616 UTC run contributed to the table.

## Reproduce

Run this from the repository root after the correctness run has finished. Both commands
use the same synced directory, which the helper replaces on every call.

```bash
BP_REMOTE_DIR=/data/workspace/bp-bench/bp BP_DB=bp_bp_bench \
  /tmp/bp-suite/bprun.sh bench-bp bench/adapters/bp bench/throughput bench/harness \
  bench/CONTRACT.md bench/README.md bench/run.sh src -- @"$PWD/bench/throughput/measure.sh"
```

The wrapper uses the preinstalled TypeScript compiler to build the production runtime, SDK
and migrations. It writes the report, source checksums and worker log to
`/data/workspace/bp-bench/bp-state/throughput`. It resets only the benchmark job tables
in schema `bp_throughput`. The correctness run uses a separate schema.

## Timing and validation

* Each trial starts with a fresh runtime and pool. The runner uses `createRuntime` with
  the requested concurrency, the standard worker loop and the default 30-second lease.
  It stages the program and built SDK in the worker's read-only adapter directory.
* The sandbox probes the host for each trial. The manifests require untrusted placement.
  The explicit `allowDegradedIsolation: true` option waives only the PID visibility check.
  A private PID namespace is available here but host procfs is visible read-only. The
  runner verifies that the worker records a `degraded_isolation` event for each launch
  when the probe reports `pid: false`.
* The denominator is the interval between the earliest `bp_attempts.started_at` and
  the latest `bp_attempts.ended_at`, both recorded by Postgres. This covers claim,
  admission, per-attempt launch and teardown, SDK calls, effects and completion up to
  the start of the final completion statement. Submission, the initial capability probe,
  completion polling delay and worker shutdown fall outside the interval.
* The runner checks the peak overlap of the attempt intervals against the configured
  concurrency. It requires 48 completed attempts and 48 completed steps, and verifies
  the HTTP receiver's job IDs against all submitted job IDs and the confirmed receipts
  against their stored jobs. The no-op adapter must produce zero HTTP requests.
* The runner rotates the concurrency order and alternates the adapter order across
  three rounds. Each rate is 48 divided by elapsed seconds. The headline number
  is the median of the three rates for that condition. These short batches measure
  a shared host and a local destination. They include process startup for every job.
