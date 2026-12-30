# Offline execution experiment · 30 December 2026

**Keep bubblewrap as the default. Evaluate Olostep only where a separate guest kernel matters.** For small offline work, first investigate grouping repeatable transforms with the same owner. In the matched Linux test, ten transforms shared the launch cost and delivered 7.43× as many transforms per second. They also shared a failure boundary.

This is a local, uncommitted result bundle. Read the JSON without launching any service using `python3 -I summary.py`. `SHA256SUMS` covers the harness, fixture and results.

## Scope and method

Both existing Linux x86-64 boxes lacked /dev/kvm and exposed neither vmx nor svm. There was no [dedicated Olostep Linux host](https://github.com/olostep-api/blood-sandbox/blob/c5e548a9d8a1360311cfdb97c26764b11fa5f4df/docs/distribution.md). The Mac has Apple Virtualization but cannot run the Linux systemd and bubblewrap backend natively. **These are separate within-host measurements. Cross-host speed and memory rankings would be misleading.**

The same [fixture](fixture.json) runs a POSIX shell reduction of 512 deterministic integers. It returns count, sum, maximum and count ≥750. The independent Python answer is `512 257047 1007 131`. The negative control replaces one input with an invalid token. Both backends produced exit 23, empty stdout and `invalid` on stderr in each of three blocks per mode. All 120 successful timed calls had the expected output. Each host ran one task at a time, alternating block order, with 30 measured calls per mode. Median is the mean of the middle pair. P95 is the 29th sorted value. Serial rate is calls divided by the sum of measured durations. Only 30 samples and one tiny job type, with no forced filesystem-cache eviction. Cold means a newly launched environment. No vendor timing numbers are included.

## Apple M4 · macOS 27.2.1 · 24 GiB

[Olostep v0.1.11](https://www.olostep.com/labs/blood-sandbox), base guest only. Verified the bootstrap digest against [pinned instructions](https://github.com/olostep-api/blood-sandbox/blob/c5e548a9d8a1360311cfdb97c26764b11fa5f4df/docs/distribution.md#L24-L28), signed catalog, asset digests and code signature. The public repository was at [c5e548a](https://github.com/olostep-api/blood-sandbox/tree/c5e548a9d8a1360311cfdb97c26764b11fa5f4df). We ran the signed release with a temporary base-only image, not a build of that commit. The default compiler pack was excluded. The all-pack doctor command expected the absent Blood pack. Explicit `--languages none` selected the tested base mode. No project key, guest NIC, global install or PATH modification.

| [CLI path](mac.json) | Median ms | P95 ms | Calls/s |
| --- | ---: | ---: | ---: |
| Fresh VM, run through CLI exit | 192.72 | 207.91 | 5.07 |
| Existing VM, fresh exec process | 6.65 | 7.61 | 151.76 |

Three named sessions each ran ten successful calls and a negative control. Median creation was 196.90 ms, destruction 6.76 ms. Counting creation and teardown but excluding the negative control, **36.81 successful transforms/s**. Reuse retains guest files. Warm throughput alone is a poor estimate for short sessions.

## Linux dev-2 · x86-64 AMD EPYC · 16 vCPUs

[Blood Pool d89f293](https://github.com/entrptaher/blood-pool/tree/d89f29344a7d215f42d6fd1def0b8d9ef53f5afb) on Node 22.23.5, TypeScript 5.9.3, bubblewrap 0.12.0. Source exported from that commit. The [actual sandbox](https://github.com/entrptaher/blood-pool/blob/d89f29344a7d215f42d6fd1def0b8d9ef53f5afb/src/sandbox/launch.ts) used a 512 MiB limit, 64 processes, a 15-second deadline and empty egress allowlist. The existing host lacked a fresh procfs mount. We explicitly allowed degraded PID isolation for these trusted synthetic jobs. No hostile-code conclusions.

| Path | Median ms | P95 ms | Calls/s |
| --- | ---: | ---: | ---: |
| [Fresh probe plus fresh scope and sandbox](linux.json) | 145.78 | 165.93 | 7.03 |
| [Reused probe plus fresh scope and sandbox](linux.json) | 49.99 | 71.05 | 19.47 |
| [Postgres job through terminal status](pipeline.json) | 205.76 | 234.74 | 4.84 |

The first two rows time sandbox launch through wait, with the control socket and directory prepared outside the timer. Only the capability result was cached. The third times sequential submission to the running worker, admission, Node adapter, shell, SDK checkpoint, commit and observation by polling every 5 ms. The worker can wait 100 ms on an empty queue. No external effects, API server or VM bridge participated. All 30 results and 30 checkpoints verified. One malformed job failed with adapter exit 23 and no retry. All 31 attempts reported degraded isolation. PostgreSQL 17.12, pg 8.23.1. This is single-request latency, not saturated capacity.

**Matched [Linux batching control](batch.json).** A shell wrapper ran either one or ten fresh child shells in one sandbox. Thirty trials per condition, alternating order. One took 46.78 ms median and 77.03 ms p95 per sandbox, 21.46 transforms/s. Ten took 62.53 ms median and 109.23 ms p95 per sandbox, 159.53 transforms/s. Verified all 330 outputs. This compares backend work, not ten independently acknowledged jobs.

## Aggregate memory and failure handling

Separate diagnostics held the successful transform alive for one second. These are the medians of three sampled aggregate RSS maxima, not kernel high-water marks. Samples began after 250 ms, so early boot peaks may be higher. Summed RSS can double-count shared pages. The external observer, system services, pre-existing VMs and database are excluded.

- **Mac** measured 160.64 MiB for both CLI processes and the additional Virtualization VM helper. Sample interval about 40 ms. A pre-existing VM stayed outside the measurement.
- **Linux** measured 72.75 MiB for Node plus the attempt's cgroup processes. The median cgroup memory peak alone was 2.14 MiB. Node was outside that cgroup. These figures cover the backend probe workload only.

Each interruption ran three times after 250 ms of a job with a nine-second sleep. Timings include detection and polling.

| Fault | Observed result |
| --- | --- |
| Olostep SIGTERM to exec client then explicit destroy | 3/3 VM helpers and clients gone, inspect unavailable, median 27.82 ms |
| Olostep SIGKILL to active exec client, no initial destroy | 3/3 gone, median 21.24 ms |
| [Olostep dispatcher killed between calls](idle.json) | 3/3 sessions still usable by inspect after 250 ms. All expired, median 4.04 s from controller death with a deliberately short 4 s TTL. |
| Blood Pool handle SIGTERM | 3/3 scopes empty, median 5.03 ms |
| [Blood Pool launcher killed with real egress](death.json) | 3/3 scopes empty and tracked processes gone, median 14.66 ms. All three left an egress socket path after 200 ms. The harness removed only its own inode-checked sockets. |

The extra death cases in linux.json used a stand-in egress socket. The final row uses the normal egress service. These are client and launcher deaths, not a full queue takeover. Process exit does not imply that every file is cleaned. No mixed-tenant safety claim, exactly-once effect claim or full Blood Pool on Olostep was tested. Olostep lacks the [mounted control socket interface](https://github.com/entrptaher/blood-pool/blob/d89f29344a7d215f42d6fd1def0b8d9ef53f5afb/src/ports.ts#L219-L252). Retain claim ownership, retries and effect receipts on the host.

## Reproduction

Use disposable, otherwise idle directories on each host. Copy only the scripts from this bundle. Leave the saved measurements in place. These scripts intentionally launch and stop only their own test workloads. Use the same pinned dependencies and compare the generated input digest against SHA256SUMS.

**Mac.** Review the release and scripts first. The guest recipe downloads and verifies its own prerequisites. This prepares only the optional base-only test environment in the current scratch directory.

```sh
mkdir home tmp
python3 -I prep.py
env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME="$PWD/home" TMPDIR="$PWD/tmp" nice -n 12 /usr/bin/python3 -IS stage/guest.pyz arm64 base
python3 -I input.py
nice -n 10 python3 -I mac.py
nice -n 10 python3 idle.py
```

Observed release binary SHA-256 `da4aa6567560d8466638d86dea46e5f4353c556b32e7afaaefc3d27742dc60ef`, recipe `7af0d2e426900e2bc9060713bf9db76aa92e97a821c10a353bd4ad6929fa626a`, kernel `688bddc50a8df6972ec29014bfca87393acb38e2a39ceebbc8fdab90873aa3e6`. Generated disk and initramfs digests may vary across builds.

**Linux.** Use a disposable export of the pinned repository with a compatible systemd user session, cgroup v2 and bubblewrap. Place the four .mjs harness files, reduce.mjs and input.py at its root. Use the pinned dependency tree. This run symlinked dev-2's existing node_modules into the export. Set DATABASE_URL to a newly created disposable PostgreSQL database named bp_olo_ followed by a random lowercase alphanumeric suffix. The pipeline migrates that database and refuses a pre-existing jobs table. No credential belongs in this bundle.

```sh
python3 -I input.py
node_modules/.bin/tsc -p tsconfig.json
node linux.mjs
node pipeline.mjs
node death.mjs
node batch.mjs
```

After collecting results, remove the disposable database and scratch exports. Gather the generated JSON files with summary.py to check the fixture and recalculate the measurements. For a fair head-to-head, run both Linux backends on one authorized, dedicated x86-64 KVM host under matched workloads and policies.
