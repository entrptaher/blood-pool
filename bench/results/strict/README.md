# Recovery and isolation verification · December 30, 2026

The [original comparison](../../../docs/comparison.md) describes the earlier code. This check used the new recovery logic on the same dev-2 GH Archive fixture. The [summary](summary.tsv) and [independent verification](verification.tsv) cover 13:52:01–14:00:00 UTC on Linux x86-64, Node 22.23.5 and PostgreSQL 17.12.

- All 16 cases passed. The receiver recorded 960 accepted effects with no duplicate keys within a case. The queue completed 943 jobs and held 17. Eight lost replies in each receiver mode and one live takeover without deduplication account for the holds.
- The verifier recomputed the payload digests from the original shards. It also observed eight injected worker deaths and four stale generations fenced out.
- These are in-process recovery tests. They exercise the queue and effect logic. They do not exercise bubblewrap or prove delivery guarantees for third-party receivers.
- A separate PostgreSQL test covers the specific case of an operator authorizing a resend and a new owner taking over during dispatch. Another test migrates a legacy intent twice. See [the cases](../../../src/core/__tests__/effects.test.ts).
- The Linux suite, CLI acceptance and demo ran separately with the ability to use strict PID isolation. The CLI acceptance used the real API, worker and loopback receiver with degraded isolation disabled. The Apple Silicon smoke test used a disposable PostgreSQL database and the signed Olostep v0.1.11 base guest. Its [integration test](../../../src/__tests__/offline.test.ts) takes an absolute CLI path in `BP_TEST_OLOSTEP_BIN`. The default unit-test fixture only tests protocol handling.

To repeat the matrix, use a disposable database and the [existing harness](../../README.md). The SHA-256 of the original 60-job manifest was `be585a58baf4a1998cd07317c16315b1095180f35d368523585184ab11ee5561`. Set `DATABASE_URL` and `BP_BENCH_MANIFEST` for your test environment.

```sh
npm ci
npm run build
export BP_BENCH_NODE_MODULES="$PWD/node_modules"
export BP_BENCH_STATE="$(mktemp -d)"
export BP_BENCH_RESULTS="$(mktemp -d)"
bash bench/run.sh --adapters bp --jobs 1 --results "$BP_BENCH_RESULTS"
node bench/adapters/bp/verify.mjs "$BP_BENCH_RESULTS"
```

The historical protocol tests independent job attempts. The [Olostep experiment](../../olostep-2026-12-30/README.md) also measures grouped transforms, which share a failure boundary. Its earlier measured degraded mode and socket leak describe the original Linux launcher.

## Production worker sample

The [strict run](throughput.json) used three rounds of 48 preloaded tasks for each of six conditions on dev-2. All 864 attempts completed, including 432 confirmed HTTP effects. No degraded isolation events occurred. The controller ran as a transient systemd user service. The median rates below use the original [measurement window](../../throughput/README.md) with the override switched off.

| Active attempts | No-op jobs/s | HTTP jobs/s |
| ---: | ---: | ---: |
| 1 | 10.74 | 10.20 |
| 4 | 32.89 | 32.96 |
| 8 | 59.20 | 54.04 |

Two earlier invocations stopped after six and eight verified trials. The first was killed. The second lost the runner mid-trial. The cause remains undetermined. Both partial runs are excluded. These short trials establish neither sustained performance nor superiority to other queues.

To reproduce, copy the existing throughput driver beside the original, change its `allowDegradedIsolation: true` setting to false, and run that copy against a fresh output directory and isolated Postgres database. Keep the same SDK fixture. The benchmark requires Linux. The macOS offline path uses a different protocol and is not part of these numbers.
