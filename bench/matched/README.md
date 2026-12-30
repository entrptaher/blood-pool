# Queue performance and automatic recovery · 30 December 2026

## Recovery

The [earlier run](../results/strict/summary.tsv) held 17 jobs. The [new run](summary.tsv) held one.
Both passed the same 16 cases. The receiver accepted 960 deliveries with no duplicate keys within
a case. Automatic completions rose from 943 to 959. A pass permits a hold.

The change was one read-only receipt check after an ambiguous send. The receiver dropped eight
replies in each mode. All 16 lookups found receipts. During takeover with a non-deduplicating
receiver, the replacement checked before the first request arrived. Blood Pool held that job.
A miss cannot prove that another send is safe. The [independent checks](verification.tsv) covered
the 960 receiver digests, 959 completed outputs, eight forced worker deaths and four stale workers.

The standard run used the recovery patch with the original store, from 14:34:20 to 14:42:19 UTC.
A separate check on the final store with prepared statements enabled repeated the 16 cases with a
single recovery pass after three seconds for the crash matrix. It produced the same verdicts,
holds and duplicate counts. These checks exercise single claims and the effect engine. The bulk
store methods have separate PostgreSQL tests for takeover and mixed ownership. The Linux suite
passed 198 tests with prepared statements off and again with them on.

## Matched runs

The [raw trials](trials.jsonl) measure clean queue drains. They exclude the sandbox, checkpoints
and effect ledger for every queue. The [separate sandbox sample](../results/strict/README.md)
uses the full Blood Pool worker. Throughput here does not imply equivalent recovery guarantees.

From 14:42:29 to 14:46:11 UTC we verified 41,820 stored results and 17,220 HTTP receipts
across 123 trials. The table shows medians at eight concurrent jobs. CPU is milliseconds per job
and RAM is MiB. See `node bench/matched/check.mjs` for both concurrency levels and all ranges.

| Workload | Setup | Jobs/s | CPU | RAM |
| --- | --- | ---: | ---: | ---: |
| Small | BP default | 892.0 | 3.41 | 72.0 |
| Small | BullMQ | 1638.4 | 0.47 | 100.9 |
| Small | BP prepared | 881.3 | 2.38 | 70.8 |
| Small | pg-boss | 1022.2 | 2.43 | 86.4 |
| Small | BP batch | 1909.9 | 0.39 | 69.9 |
| Webhook | BP default | 469.8 | 4.93 | 86.8 |
| Webhook | BullMQ | 865.9 | 1.60 | 110.7 |
| Webhook | BP prepared | 532.7 | 3.77 | 89.1 |
| Webhook | pg-boss | 488.6 | 3.94 | 105.6 |
| Webhook | BP batch | 664.6 | 1.50 | 86.2 |
| Archive | BP default | 42.9 | 27.14 | 146.2 |
| Archive | BullMQ | 46.4 | 22.42 | 131.3 |
| Archive | BP prepared | 44.3 | 26.07 | 137.1 |
| Archive | pg-boss | 45.5 | 25.59 | 147.8 |
| Archive | BP batch | 47.2 | 21.77 | 145.2 |

The batch path led on small jobs by 16.6% over BullMQ and used 16.5% less CPU per job.
The speed ranges overlapped (1,479–2,229 versus 1,124–2,038 jobs/s). At concurrency one,
BullMQ led all three workloads. It also led the eight-way webhook test. The archive results
were close enough that a different run could easily reverse the order. These are short drains
on one host. They cannot establish a sustained lead or predict tail latency.

### Follow-up experiments

We varied one setting at a time after the main runs. These trials are excluded from the table.

- [Webhook group sizes](groups.jsonl). Six rounds at eight concurrent jobs gave 836 jobs/s
  with one group of eight, 774 with two groups of four and 787 with four groups of two.
  CPU cost rose from 1.35 to 1.74 and 2.38 ms/job. Splitting groups did not improve the
  median. The change in the one-group baseline from 665 to 836 also shows run-to-run noise.
  Reproduce with `bash bench/matched/groups.sh` (requires jq). The main run used one fixed
  group. The follow-up generalized the same loop to allow multiple groups.
- [Redis persistence](everysec.jsonl). Five further BullMQ small-job trials with
  `appendfsync everysec` ranged from 876 to 2,436 jobs/s, median 1,370. This variability
  prevents a conclusion about the effect of fsync frequency. To repeat, set that policy
  on a disposable Redis instance and run the BullMQ trial command below five times with
  round numbers 1 through 5.

```sh
BP_APP_CGROUP=self systemd-run --user --scope --quiet timeout 120s \
  node bench/matched/trial.mjs bullmq queue 8 600 1
```


### Setup

- One dev-2 Linux x86-64 host, 16 logical CPUs, Node 22.23.5. Dedicated Docker services on
  loopback. PostgreSQL 17.12 with fsync and synchronous commit on. Redis 7.4.12 with AOF and
  appendfsync always. Different persistence policies can change the ranking.
- BullMQ 6.9.8 uses its worker and completion events. pg-boss 12.43.0 uses independent fetch and
  complete loops without a poll delay. Both persist each individual result. All setups use the
  same handler, a fresh Node process and unique queues or schemas. Services stay warm between
  trials. The runners use the adapters in this directory, with no changes to competitor libraries.
- Blood Pool runs with the default store, then with reusable statements (`BP_PREPARED=1`).
  The additional batch mode uses the prepared store's `claimMany` and `completeMany` at width
  eight. Each job retains its own result, lease, attempt and ownership check. A group waits for
  its slowest member before acknowledging. A crash before that commit can replay the whole
  outstanding group. Use it for short, replay-safe work with capacity reserved. The sandbox
  worker continues to claim individually. No other queue was tested with custom bulk writes.
- Timed from worker drain start through acknowledgements, excluding setup, preload, final database
  readback and shutdown. Empty polling at the end and connection startup can affect short runs.
  Every output was read back and checked. Each configuration appeared once at every position
  in its group, sequentially, in four rounds at concurrency one and five at eight.
- Small jobs hash the metadata of the 60-job manifest, repeated to 600 jobs with unique IDs.
  Webhook jobs use the same hash plus a local JSON POST and checked reply, 360 jobs.
  Archive trials read 60 actual shards, verify the bytes, parse 60,000 public GitHub events,
  compare type counts against [known digests](../results/bp/bp-clean-dedupe/outputs.jsonl),
  and post the result. File reads and parsing run synchronously in one Node process.
- CPU is the sum of the application and relevant datastore cgroup CPU time during the drain,
  divided by jobs. The application includes the local receiver. CPU hours per million jobs
  equal milliseconds per job divided by 3.6. This excludes provisioning, idle time, network
  infrastructure and post-run maintenance. A dollar estimate needs the deployment price model.
- RAM is sampled Node process peak RSS, including the receiver. The 25 ms sampler can miss short
  spikes, especially during parsing. Separate service memory counters in the JSON include cache
  and accumulated state. Do not sum independent peaks or treat RSS as total infrastructure RAM.

### Reproduce

Use disposable services and a Linux user systemd session with readable cgroup v2 counters. Prepare
the [GH Archive fixture](../README.md#the-workload) with the same 60 shards, then set
`BP_BENCH_MANIFEST` to the absolute path of manifest-60.json, `DATABASE_URL` and `REDIS_URL`.
Set `BP_POSTGRES_CGROUP` and `BP_REDIS_CGROUP` to the respective absolute cgroup directories
or `pid:<host PID>` for each dedicated container. Keep other clients off the services. The harness
leaves its data in those services.

```sh
npm ci
npm run build
export MATCHED_DEPS_DIR="$(mktemp -d)"
npm install --prefix "$MATCHED_DEPS_DIR" bullmq@6.9.8 ioredis@6.2.0 pg-boss@12.43.0 pg@8.23.1
out=$(mktemp -d)
BP_BENCH_NODE_MODULES="$PWD/node_modules" BP_BENCH_STATE="$out/state" \
  bash bench/run.sh --adapters bp --jobs 1 --results "$out/recovery"
node bench/adapters/bp/verify.mjs "$out/recovery" > "$out/verification.tsv"
bash bench/matched/run.sh > "$out/trials.jsonl"
node bench/matched/check.mjs "$out/trials.jsonl"
```

Run `node bench/matched/check.mjs` without arguments to validate and summarize the published trials. Run `node bench/matched/charts.mjs` to regenerate the SVG charts in the [project README](../../README.md) and [storage comparison](../embedded/README.md).
