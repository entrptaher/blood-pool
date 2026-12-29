# 07 - Blood queue, worker, durable and supervisor projects

Status: research only. No design. No product code. Date: 2026-12-28.
This report corrects report 00 and report 03. Both said that no queue, supervisor or worker project exists in Blood. That is wrong.

## 0. Method and tags

- I read `ericfode/blood-workers` completely myself (2,193 lines of Blood). I cloned every repo with `git clone --depth 1` into `.../scratchpad/repos2/` or `repos3/` and read the files only. I built and ran nothing. Python ran only with `-I`.
- Five subagents studied the other projects with the same rules: systole, the Redis servers and actors, the agent/cron/durable repos, Blood scheduler limits, and a wide search. I spot-checked their claims in four places (systole kill test and benchmark note, durable `host/process.blood`, compile-list entries, blood-workers test counts). All four checks matched.
- Tags: `[read]` = I read it in a file or API result. `[read-sub]` = a subagent read it and I did not re-read it. `[inferred]` = my conclusion. `[unverified]` = a claim I could not check, or nobody ran.
- GitHub numbers come from `gh api` on 2026-12-28. The compile list is `https://awesome-blood.pages.dev/data/compat.json` (224 repos, checked on Blood 0.0.25, `updated_at` 2026-12-27). It runs only `blood check` on Linux x86_64. A "pass" is not a runtime test. "Not in list" does not mean "fails".
- Blood itself: 18k stars, 7 releases in 6 days (v0.0.19 on 12-22 to v0.0.25 on 12-27), `releases/pending/v0.0.26.md` exists. "No backward compatibility before 1.0." [read-sub]
- Almost all projects below are 1 to 6 days old, have one author, and are AI-assisted. At least blood-workers (commit `6f4e77c`: `Co-authored-by: Claude`; PR #5 branch is named `codex/worker-effects`) [read], SnaetWarre/pulse, redblood and rbobillot/pulse (`Co-Authored-By: Claude Opus 5.6`) [read-sub] carry AI co-author trailers. Treat every benchmark and every "N tests pass" as author-reported.

## 1. Short answer

1. A real set of Blood queue, worker, durable and supervisor projects exists. Report 00 section 2.3 is wrong.
2. The most relevant piece is `ericfode/blood-workers`. It is a small, careful, process-isolated worker pool. It has deadlines, one `RLIMIT_DATA` memory cap, restart backoff, hot deploy, and a model-checked scheduler core. It has no persistence, no CPU or fd limit, no network or filesystem sandbox, and no macOS memory cap.
3. The most complete queue is `imranbarbhuiya/systole`. It is a real durable HTTP job server with leases, fencing, retries, cron, step workflows, simulated power-cut tests and real `kill -9` tests. It runs no job code and has no sandbox. Its storage is one writer thread.
4. The best durable-workflow base is `notationlabs/durable` (Blood port). It has leases, fencing tokens, step records, a child process per delivery, and `kill -KILL` scripts. Its TypeScript core is 18 months old.
5. The best sandbox references are `ryuzcorp/blade` (bwrap, seccomp, prlimit, Linux only) and `jimmystridh/agent-fx-blood` (Seatbelt, bwrap, container).
6. No Redis-compatible server in Blood can host BullMQ today. `SnaetWarre/pulse` is the closest. It has every non-Lua command BullMQ needs. Its `EVAL` is a stub.
7. The Blood scheduler has open limits that any pool will meet: about 254 carriers, 8 MiB reserved stack each, no preemption, a trap kills the whole process, and issue #2941.

## 2. Projects

Order: blood-workers, systole, the durable group, the Redis group, the actor group, cron and supervisors, brokers and other queues, sandboxes, crawlers.

### 2.1 ericfode/blood-workers (most important)

**Purpose.** "Runs work in separate processes from a Blood program. If the work hangs, crashes or uses too much memory, only its process ends." (`README.md:3`) [read]

**Author and activity** [read via gh api]
- Author `ericfode` (GitHub account from 2009, 7 public repos, 68 followers). He also wrote blood-mcp, blood-oauth, blood-passkey, blood-pgkit, blood-views.
- First commit 2026-12-22 21:12. Last commit 2026-12-26 05:34. 7 commits, 1 committer.
- 5 PRs, all by the author, all merged within minutes (#1 to #5). 0 issues. The brief mentioned "PR #5": it is `Scope the worker pool and emit lane commands through Blood effects`. It was merged by the author 7 minutes after it opened. There is no outside review.
- 0 stars, 0 open issues, tags `v0.1.0` and `v0.2.0`, no GitHub releases. License MIT.
- The README says "The `v0.2.0` tag uses the earlier pool interface". Users must pin a 40-character commit.

**Blood version and compile status** [read]
- `workspace.blood`: `toolchain: "0.0.19"`. `package.lock` locks only the `verify` test dependency to tag v0.0.19. README: "tested with Blood 0.0.19 and may need changes for later versions."
- Not in the compile list. It has never been checked on 0.0.25 [read].

**Size** [read]
- 2,193 lines of Blood in 15 files. Production code is about 1,200 lines: `pool.blood` 593, `lane.blood` 371, `frame.blood` 93, `serve.blood` 87, `limits.blood` 37.
- Tests: `lane_tests.blood` 472, `frame_tests.blood` 82, `pool_tests.blood` 55, plus the `worker_trial` program (373 lines).

**Packages and capabilities** [read]
- `worker_core` has `caps: []`. It holds the pure scheduler (`Lane`), the frame codec and the limit types.
- `worker_pool` needs `Clock, Fs, Net, Process, Random`. `worker_serve` needs `Env, Net, Process, Scheduler`.
- The `Lane` emits commands (`Start`, `Send`, `Stop`, `Kill`, `Lost`, `Switched`, `Refused`) through an `Effects` service. `Pool.Live` carries them out. This split is the design idea worth studying.

**Process model** [read]
- The pool is one thread. `State.turn(wait_ms)` runs one `poll` loop over a listening Unix socket and all worker sockets (`pool.blood`, `State.turn`).
- Each worker is a child process started with `std.sys.spawn_io` and `own_group: true`. The environment is rebuilt from `Program.env` plus three variables: the socket path, a random key, and the frame limit (`pool.blood`, `command_for`).
- The worker connects to the pool socket and sends a `Hello` frame with the key. The pool matches the key to a pending member (`pool.blood`, `greet`).
- Wire protocol: 4-byte length, kind byte, 8-byte number, body. Kinds are hello, ask, answer, refusal (README). Workers in other languages can implement it.
- One request per worker at a time. A worker has phases `Starting, Idle, Busy, Stopping, Killed` (`lane.blood`, `enum Phase`).
- A lane is one program with its own queue and workers. One pool holds many lanes.

**How limits are enforced** [read]
- Deadline: wall clock, in the lane. `submit(lane, body, within_ms, tries)` stores `due_ms = now + within_ms`. The deadline counts queue time. At the deadline the lane emits `Lost(TimedOut)` and `Kill`. The pool sends `SIGKILL` to the pid, then `IoChild.abort` kills the process group (`lane.blood:expire`; `pool.blood:carry_out`, `bury`). The `Done` event is emitted once. Late bytes from a killed worker are ignored.
- Memory: `ulimit -d` through a shell. When `Program.data_limit_bytes` is set, the pool runs `/bin/sh -c 'ulimit -d "$1" && shift && exec "$@"' sh <KiB> <path>` (`pool.blood`, `LIMITED` and `command_for`). So the limit is `RLIMIT_DATA`. The README says the memory test "needs a shell that supporting `ulimit -d`. macOS rejects that limit." There is no RSS polling, no cgroup, and no memory limit on macOS.
- A worker that breaks the limit dies from a failed allocation or a signal. The request becomes `Lost(Crashed)`. The smallest cap is 1 MiB (`MemoryLimit` type).
- No CPU limit, no fd limit, no process count limit, no wall clock limit other than the request deadline, no filesystem or network confinement. The worker keeps the supervisor uid [inferred from absence: grep for `seccomp|landlock|unshare|setrlimit|cgroup` in the repo finds nothing].
- Frame limit: replies above `frame_limit` become a refusal and the worker lives on (README, `serve.blood:within`).
- A worker that sends false or random bytes is "misbehaved" and killed. `trial.blood` has `liar` and `noise` workers for this [read].

**Restart and backoff policy** [read]
- `Terms` (defaults in `limits.blood`): `size 1`, `queue 1024`, `start_within_ms 10000`, `stop_within_ms 2000`, `restart_min_ms 100`, `restart_max_ms 30000`, `start_tries 3`.
- When a worker dies or fails to start, the lane records "trouble" and doubles a hold time from `restart_min` up to `restart_max`. No new start happens before the hold ends (`lane.blood:worse`, `start`). A successful answer from the current version resets the trouble.
- A request whose worker crashed runs again only if `tries > 1`. Otherwise it ends as `Lost(Crashed)` (`give_back`). The README warns: use `tries > 1` only for work that can run twice. Cancel and timeout never retry.
- Hot deploy: `deploy(lane, program)` starts a full second set of workers. When all are idle and ready, `Switched` is emitted and later requests go to the new version. If the new set fails `start_tries` times, `Refused` is emitted and the old version stays. A lane can use twice its size in processes during this time.

**Lanes and queues** [read]
- Each lane has a bounded FIFO. `submit` returns `NotTaken.Busy` when the queue is full. There is no priority, no delay, no persistence, no dedupe and no rate limit.
- `cancel(ticket)`, `retire(lane)` and `shutdown(within_ms)` exist. `watch(fd, ...)` lets the caller add its own sockets to the poll.

**Parent death** [read]
- No `PDEATHSIG`. A worker built with `worker_serve` runs a listener thread. When the pool socket closes, `listen` calls `std.sys.Process.exit(0)` (`serve.blood:listen`).
- The trial `orphan` case starts a parent, lets a worker run a `spin` request, sends `SIGKILL` to the parent and checks that the worker pid is gone within 2 s (`worker_trial/trial.blood`, `orphan` and `abandon`). This is the same pipe-EOF idea as the earlier reports, and it has a real test.
- Limit [inferred]: a worker written in another language, or one that blocks the listener, can outlive the pool. After an abrupt pool death the `workers-*` directory under the parent path stays (README).

**Platforms** [read]
- `gate.sh` and the README: "Run `./gate.sh` on Linux with Blood 0.0.19 and Clang." The code uses `pidfd`/kqueue exits through the std, Unix sockets and `poll`, so the pool may run on macOS, but the memory limit does not [inferred].

**Effects and layers** [read]
- `Pool` is a `service` with layer `Pool.Live(parent, options)`. `Pool.Live` holds a `Mutex<State>`, and the `defer release` closes workers, sockets, poller and the temp dir on any exit including failure (`pool.blood`, `Pool.Live`).
- Limits are refinement types (`Count`, `Span`, `Pause`, `FrameLimit`, `MemoryLimit`). A literal out of range does not compile.
- `LaneId` carries the pool id. A lane id from another pool traps at the call (`requires owns(p, lane)`).

**Tests** [read]
- Unit: 17 `test` blocks (4 frame, 11 lane, 2 pool).
- Model checking: `lane_tests.blood` runs the real `Lane` through every order of events in small cases and checks "each request ends once and in time", with four planted unsafe variants that the checker must catch (test "each unsafe shortcut is caught"). It also has a property test over random events and bytes.
- Integration: `worker_trial` has 16 cases run by `gate.sh` as a native binary: `echo, deadline, crash, retry, refusal, swollen, liar, noise, cancel, full, deploy, bad_deploy, slow_start, memory, close, orphan`. Crash, kill, memory cap and parent-kill are all covered with real processes.
- Not tested: disk failure (it stores nothing), signals other than `SIGKILL`, many lanes under load, thousands of workers, macOS.
- I did not run `gate.sh` [unverified that it passes].

**Claims versus evidence.** The README makes a table of 8 "promises" and says where each is checked. I matched them to the code: `send` requires idle and live version (`lane.blood:send requires`), `take_over` requires full idle set, `settle` ensures `within_size` and `nothing_overdue`. The claims match [read]. The README is honest that it is "Early" and that the interface changes between tags.

**What it does NOT do** [read]
- No persistence. A pool restart loses every queued request.
- No retries with backoff for requests (only an immediate re-run, `tries` times).
- No priority, delay, schedule, dedupe, rate limit, flow, or dead-letter.
- No CPU, fd, pid or network limit. No seccomp, namespace, cgroup or jail.
- No memory limit on macOS. No RSS-based recycle. No per-job memory accounting beyond `RLIMIT_DATA`.
- One thread drives everything. A thousand lanes and workers share one loop [inferred].
- No metrics, no HTTP, no multi-node.

**Relevance to blood pool.** Very high. It already solves "supervised child worker with deadline kill, restart backoff and no zombies" in the form that report 06 identified as the strongest tier (separate OS processes). Its `Lane` core is pure and exhaustively model-checked, and could host extra policy (priority, retries, durable state) in a layer outside it.
**Reuse.** Dependency candidate for the process-isolation layer, after a compile check on 0.0.25 and after a real macOS memory strategy. At minimum a reference for the lane/effects split, the frame protocol and the trial cases. Fork instead of depend, because it is 7 commits, one author, pinned to 0.0.19 and says the interface can change between tags.
**Risks.** Blood 0.0.19 pin (six releases behind). `ulimit -d` through `/bin/sh` is a shell dependency and `RLIMIT_DATA` is not a memory cap on RSS (shared mmap files and some map types are not counted) [inferred]. Single author. Single thread.

### 2.2 imranbarbhuiya/systole

Full detail is in the subagent report. Key facts, spot-checked by me where noted.

**Purpose.** One native binary that serves an HTTP API, stores jobs in one SQLite file, and offers queues, retries, schedules and durable workflows, with TypeScript, Python, Rust and Blood clients, MCP and Prometheus (`README.md:1-12`) [read-sub].

**Author and activity** [read via gh api by subagent]
- Created 2026-12-23. 317 commits in 4 days (82, 110, 100, 25 per day). 1 committer (login `imranbarbhuiya`, commit name "parbez"). 2 stars. 0 open issues. 12 PRs/issues, all by the author.
- Releases: v0.1.0 (12-23), v0.2.0 (12-24), v0.3.0 (12-24), v0.4.0 (12-25), v0.5.0 (12-26). Notes: "nobody has run it in production yet" (`CHANGELOG.md:3-5`). Known limits: one process, no TLS, no pipelining.
- License MIT. `AGENTS.md:5` tells agents "Never write [Blood] from memory", so it is agent-driven [read-sub].

**Version and compile.** `toolchain: "0.0.20"`, lock to anomalyco/blood tag v0.0.20 (commit `aca318dd`). The Blood client is "tested with 0.0.20 and 0.0.23". Not in the compile list.

**Size** [read-sub]. 97 `.blood` files. Non-test 13,193 lines (includes the Blood SDK, examples, bench). `*_tests.blood` 8,041 lines. About 300 `test "` blocks: 211 in `pkg/core`, 29 in `apps/systole`, 47 + 13 in the Blood SDK. Plus 25 Node and Python integration scripts, and TS (about 162), Python (about 137) and Rust (about 124) SDK tests.

**Architecture** [read-sub]. `pkg/core` holds pure policy over `sql.Db` with `now_ms` passed in. `apps/systole` holds the writer, HTTP, SSE, dashboard (1,384 lines), MCP (175 lines, 14 tools), CLI. Workers are external and pull over HTTP (`/v1/claim`, `/v1/next`, `/complete`, `/fail`). The server runs no job code except "push queues" that POST signed webhooks.

**Storage** [read-sub]
- Blood's own `bsqlite` through `sql.sqlite`. One DB file plus `<db>.lock`. A second server on the same file fails with "Data file is locked" (`flock`, `main.blood:219-221`).
- One writer thread with group commit: BEGIN, up to 512 ops, COMMIT, flush (`docs/design.md:21-30`). 3 read-only connections.
- `synchronous = FULL` (`fullfsync = ON` on macOS), re-checked in every group (`storage.blood:75-76`). Shutdown does `wal_checkpoint(TRUNCATE)`.
- Schema: 5 frozen migrations. Tables `jobs` (33 columns), `uniques`, `queues`, `schedules`, `steps`, `signals`, `attempts`, `group_jobs`, `group_heads`, `links`, `waiters`, `endings`, `tokens`, `alerts`, `alert_counts`, `alert_jobs`, `schema_migrations`. Main index `jobs_ready(queue, state, rank)` and `jobs_wake(state, wake_at)`. Priority is encoded in the rank: `(100-priority)*2^43 + run_at`.

**Claim and lease** [read-sub]
- Claim is one `SELECT ... WHERE queue=? AND state=0 ORDER BY rank LIMIT n` inside the writer transaction (`jobs.blood:344-395`). It sets `state=1`, `attempt+1`, `claim_no+1`, `wake_at=lease_until`. The lease token is `"<id>.<claim_no>"`. A stale `claim_no` gives `lease_lost` (fencing).
- Lease 30 s by default (1 s to 1 h). `heartbeat` extends it. The writer tick reclaims expired leases once per second (`timers.blood:32-46`).
- Retries: default 5 attempts, backoff `min(base*2^(attempt-1), max)` with a ±10% spread.
- "Hold instead of retry" (`docs/design.md:73-84`): a job with `on_lost:"hold"`, or a worker `fail` with `hold:true`, goes to state `held` when its lease is lost. It is not retried. A person calls `/settle`, `/retry` or `/cancel`. This is meant for work that is not safe to repeat (payments). It is not exactly-once.
- Dead letter is the `failed` state kept 7 days, with `/retry`. No priority above or below -100..100. Delays, unique keys with window, per-queue GCRA rate limit, `max_active` per queue and per group, 5-field cron with IANA zone, `after`/`then` fan-in all exist.

**Durable workflows** [read-sub]. Checkpoint per step plus re-run from the top, not an event log. `PUT /v1/jobs/{id}/steps/{key}` saves a step once. `POST /v1/jobs/{id}/wait` parks the job with no worker held. A signal is stored even when sent early. On wake "the handler starts again from the top". Determinism is advice only. No workflow versioning was found.

**Crash tests** [read, partly read-sub]
- The "5 SIGKILL" claim: `bench/results/v0.5.0.md:91-104` lists 5 runs per system, each a Docker `SIGKILL` of the whole container during single enqueues after 1,000 confirmations. Result for systole: 0 missing of 1,027, 1,027, 1,024, 1,031, 1,028. The same file says on line 104: "SIGKILL leaves the OS page cache intact. This does not simulate power loss." [read, I checked lines 91 and 104]
- Real binary kill: `apps/systole/tests/integration.mjs:149-` starts the real server, loads it, kills it and checks every confirmed id [read, header lines checked].
- Simulated power loss: `pkg/core/cut_tests.blood` uses `std.sim.sim_fs_cut_sweep` with sector tears, about 15 sweeps. Seeded model test against an in-memory model (`model_tests.blood:873`). Blood client `crash_tests.blood` kills the real server in each workflow phase.
- Not tested: ENOSPC/EIO injection (faults are off), real power loss, long soak, NFS, a hung or trapping worker.

**Process model.** No isolation. A trap in the server kills every connection (`AGENTS.md:20`). A trap in the Blood worker kills all its jobs. `docs/design.md:373`: "What Blood can't do: stop a handler that never waits, or catch a trap in one."

**Benchmarks** [read-sub]. `bench/` compares BullMQ, pg-boss, Graphile Worker, River, Faktory and beanstalkd on a GitHub runner, 5 runs, reproducible from the repo with Docker. Systole, 16 clients: 14,278 enqueue/s and 7,923 completions/s, p50 pickup 0.93 ms, peak RSS 98.7 MiB. BullMQ with default settings: 13,978 and 8,945 per s. BullMQ with AOF `always`: 9,971 and 6,330 per s. At 1 client BullMQ default is faster (4,033 vs 1,321 enqueue/s). The author wrote the harness and the TS client merges concurrent enqueues into one batch. Nobody else ran it [unverified].

**Claims versus evidence.** Mostly supported. "At-least-once" is honest. "Never lost" holds for process kill and for simulated cuts only. "Faster than BullMQ" holds at 16 to 64 clients, not at 1.

**Relevance.** It already covers durable queue, retries, leases with fencing, priority, delay, cron, group limits, step workflows, signals, dashboard, metrics, MCP and four SDKs. It lacks any job execution, sandbox, crawler, in-process mode, multi-node, event-log replay and workflow versioning.
**Reuse.** Reference only. Copy the group-commit writer, the pure-core-with-`now_ms` pattern, the cut-sweep harness, the model test and the "hold" concept. Do not depend on it: one author, 0.0.20 pin, one writer.
**Risks.** `bsqlite` slow paths (#7388 `INSERT OR REPLACE` 6.7x to 15.6x slower, open; #6273 a 33rd column halves INSERT speed, open). The jobs table has 33 columns, so it is on that slow path. Systole does not use `INSERT OR REPLACE` [read-sub].

### 2.3 Durable-workflow and checkpoint projects

| Project | Model | Evidence |
|---|---|---|
| `notationlabs/durable` (Blood port in `blood/`) | step records, lease with fencing token, one child process per delivery | 306 Blood commits in 4 days on top of a 688-commit, 18-month TypeScript core. 28.4k lines Blood, 11.7k lines tests, about 470 tests. `kill.sh` kills 4 processes on one file. Pass on 0.0.25 [read-sub] |
| `upamune/chibitempo` | durable workflow engine, SQLite step results, TS and shell jobs, Blood and TS SDK | 275 commits, 35k lines, 325 tests, created 2026-09-25, not in list [read-sub] |
| `bangedorrunt/bloody-durable` | `durable.stream`, `durable.execution` (leases, fencing, retries, cron, journal), `durable.workflow` | 12 commits for 37k lines and 483 tests: big code drops [inferred]. Not in list |
| `TheLiberal/vein` | Inngest-compatible engine | 183 commits, 1 contributor, 12.8k lines engine, 76 tests including deterministic simulation, claim generation, stale lease requeue, DLQ. "10,000 steps/s" [unverified]. Not in list |
| `calionauta/dag.blood` | DAG workflows, 11 step types, bsqlite WAL | 42k lines but 95 tests. Not in list |
| `jmeyers35/temporal-blood` | Temporal client and worker SDK. Needs a real Temporal Server | 24.1k lines, about 340 tests, replay and nondeterminism checks, pass on 0.0.25. No license file. `mikeacjones/temporal-sdk-blood` is a second, separate SDK |
| `danieljvdm/dracula` | resumable LLM agent engine, SQLite | pass on 0.0.19. Unsafe tool call after a crash becomes `Unknown`, then needs `Reconcile`. Real binary kill test. No release. No supervisor: "advances runs only when you call it" |
| `oieduardorabelo/bloodgraph` | checkpoint, compare-and-set, `Claim.Unsure` | 265 tests, 8.2k lines tests vs 4.7k code. Uses `std.sim.Disk` for power-loss tests. infra-error on the list (lock pin) |
| `hlix-ai/bloody-agents` | append-only log, replay by step name, backends memory, file, Postgres, D1 | No lease. A dead process leaves a lock that needs a manual unlock. Sandbox package is an interface only (`DenyAll`, `Memory`). No crash tests found |
| `MohamedBassem/restate-sdk-blood`, `golemcloud/blood-golem` | Restate and Golem SDKs | Vendor platforms do the durability. Not a base for a pool |

Details for the top candidates [read-sub unless marked]:

- **notationlabs/durable.** Tables `executions` (with `lease_token`, `lease_expires_at`), `step_responses`, `start_requests`, `join_waiters`, `effect_waiters`, `store_waiters`, `stores`, `store_applied_steps`, `effects`, `effect_conflicts` (`packages/durable/schema.blood:42-240`). WAL, `synchronous = FULL`. Process host: `timeout_ms`, `abort_grace_ms` (SIGTERM first, then kill on lease loss), parent renews the lease while the child works. I checked `host/process.blood:8-11,55,115,125` [read]. There is no rlimit and no jail. A crash between an effect and its save repeats the effect, so you need idempotency keys. README reports 32 killed workers and 9 duplicate calls (author-run, the duplicates are the expected at-least-once case). License: no LICENSE file; MIT only in `packages/durable/package.json`. The Blood port needs `BLOOD_JOBS=1` to compile because the compiler uses much memory. It carries TypeScript, workerd and docs-site baggage.
- **Verdict.** Best reference and a fork candidate for the workflow core (lease, fencing, once-only effects). Check the license before any reuse.

### 2.4 Redis-compatible servers and actors

**Can a Blood Redis server host BullMQ today? No.** BullMQ runs nearly all queue operations as Lua scripts. No project has `EVAL`.

| BullMQ need | SnaetWarre/pulse | JeshuaCastro/redblood | rbobillot/pulse |
|---|---|---|---|
| EVAL, EVALSHA, SCRIPT, FUNCTION | stub: `ERR Pulse does not support 'eval' yet` (`src/cmd_script.blood:1-6`, `src/cmd.blood:170-176`) | no | n/a (actors) |
| cjson, cmsgpack, struct | no | no | n/a |
| ZADD, ZRANGEBYSCORE, ZREM, ZCARD | yes | yes | n/a |
| ZPOPMIN, BZPOPMIN | yes | no | n/a |
| RPOPLPUSH, LMOVE, BLMOVE, BRPOPLPUSH, BLPOP | yes | LPUSH only | n/a |
| XADD, XTRIM, XREAD, XRANGE, XREADGROUP | yes | no | n/a |
| PUBLISH, SUBSCRIBE | yes | yes, no pattern | n/a |
| MULTI, EXEC, WATCH | yes | MULTI, EXEC, DISCARD | n/a |
| INFO version, `noeviction` | yes (`redis_version:8.12.2`) | INFO and CONFIG GET exist | n/a |
| Persistence | AOF only, never rewritten, fsync about 1/s | AOF plus SAVE snapshot | none |
| Replication, cluster, TLS | none | none | none |
| Real client or BullMQ test | none | none | none |

All three: not in the compile list [read-sub: searched the JSON text].

**SnaetWarre/pulse** [read-sub]
- Created 2026-12-23. 241 commits in about 4 days, 1 committer, 17 stars, MIT (added by PR #42). `toolchain "0.0.21"`.
- 51,107 lines of Blood (12,952 in `*_tests.blood`), 330 Blood unit tests, about 9,000 lines of Python integration and compatibility tests. Linux x86-64 only. One thread, `io_uring` or epoll, no locks. Custom hash table, B+ tree zsets, streams, geo, HLL, ACL, client tracking.
- `tests/compat/run.py` sends identical bytes to a real Redis 8.12.2 and to Pulse, in RESP2 and RESP3, and compares raw replies. CI runs it for most families. The `scripting` family is in the repo but not in the CI list. This is a strong method, but it is not Redis's own test suite and no real client library or BullMQ runs against it.
- Speed claim: 1.27x to 3.50x faster than Redis 8.12.2 on one core (`tests/bench.sh` in the repo). Not reproduced [unverified].
- Lua plan: its own Lua 5.1 interpreter in `lua/` (`docs/redis-8.md:35`), not started. It has `src/sha1.blood`. Blood already has `pkg/lua` (pure Blood, Lua 5.1 style VM, step and memory limits, `register_fn`, no coroutines, no `load`) and `pkg/msgpack`. `cjson`, `cmsgpack` and `struct` would still need writing [inferred].
- Reuse: reference now. Dependency only after Lua exists and BullMQ passes. Risks: one author, AI-driven (`docs/redis-8.md` is written as instructions to AI workers), single thread, AOF grows forever, no TLS.

**JeshuaCastro/redblood** [read-sub]. 13 commits, 0 stars, `toolchain "0.0.22"`. About 90 commands, 64 shards each in a `Mutex<Store>`. No streams, no blocking pops, no Lua, no WATCH. Honest README. Ignore for BullMQ.

**rbobillot/pulse** (actors) [read-sub]
- Created 2026-12-27 12:54. 31 commits (26 human, 5 release-bot), v0.1.0 to v0.6.0 in 14 hours. 4,408 lines (1,991 tests), about 103 tests, run on fibers (seeded) and threads. CI on Linux and macOS with a race checker and memory checker. No version pin in `package.blood` (CI and README use 0.0.25). 5 open issues.
- One task and one bounded mailbox per actor. `pulse.pool(workers, capacity, handler)` runs at most 32 workers (hard-coded 32 `fork` lines, `pool.blood:652-697`). `spawn` holds one thread per waiting actor, and the wiki says "about 253 can wait at once" (blood#1881), not reproduced there.
- No supervision: "A crash ends the whole program" (blood#3113). No persistence, no remote actors, no cron. `Me.after(delay, msg)` timer exists. At most 3 actor types may hold each other's addresses (blood#10050).
- Claims: 13 to 34 ns per send on M4. Benchmarks are in the repo. Not run [unverified]. It is the best documented of the three.
- Reuse: dependency candidate for an in-process worker pool or mailboxes. Not a queue.

**Other actor projects** [read-sub]: `dylbradley/atria` (6.5k lines, 114 tests, in-memory, message-order explorer), `logres-io/blood-actor` (577 lines, 9 tests, per-actor lease and attempts in SQLite or Postgres, lease expiry tested with a fixed clock, no real kill), `dl-alexandre/bloom` (BEAM-style VM, not a job system).

### 2.5 Cron, schedulers and supervisors

| Project | What it is | Evidence |
|---|---|---|
| `puppetto/period` | per-user cron CLI. Runs `/bin/sh -c` with `own_group`, a per-job `flock` skips overlapping runs, timeout aborts the process group (exit 124), up to 10 immediate retries | 4 commits, 2 stars, 2.7k lines, about 11 tests, pin 0.0.19, not in list. Skips missed slots. Optional Cloudflare Durable Object storage for job definitions [read-sub] |
| `R3DIANCE/blood-cron` | pure cron parser and in-memory `Jobs<T>.due(now)` with `catch_up`, `max_late`, `spread` | 3 commits, 0 stars, 1.9k lines, 29 tests, `caps: []`, pin 0.0.23. No storage, no clock [read-sub] |
| `eznix86/undermind` | Procfile process supervisor and cron, scale, control socket, PID 1 safe | 11 commits, 1 star, 7.3k lines, 280 tests. `supervisor.blood` (539 lines) is a pure state machine with model tests. If one process exits, it stops all (documented). Not in list [read-sub] |
| `maria-rcks/bsys` | init system reading systemd units | listed only [read-sub] |
| `hu553in/garrote` | process and port killer with SIGINT, then SIGTERM, then SIGKILL escalation, PID-reuse guard via start time | 26 commits, 63 tests, pin 0.0.25. `src/escalate.blood` is a real state machine [read-sub] |
| `mr-jones123/blood-pi` | coding agent. `src/supervisor.blood` (138 lines): one child, byte-capped ring log, stop and reap | no license, no rlimit, no timeout. Seatbelt wrapper silently falls back to unsandboxed when `sandbox-exec` is missing [read-sub] |
| `aoprisan/hird` | shared task queue for coding agents. A Rust program (42.5k lines, 407 tests, 7 releases) with a 2-day-old Blood port (20.7k lines, pin 0.0.25) | claim is `UPDATE ... WHERE status='open'` in `BEGIN IMMEDIATE`. Lease 15 min, renewed only by `task_update`. Lazy expiry on each call. Many `hird mcp` processes share one SQLite file (WAL, `busy_timeout=5000`, `synchronous=NORMAL`). The Blood port uses a C shim (`blood/shim.c`), not `bsqlite` [read-sub]. No kill tests. No job execution. Not in list |
| `eznix86`, `taarof`, `bleet`, `bring`, `blood-core` | admission control for agents, jobs over SSH, agent scheduling, terminal keeper | listed; only taarof and bleet looked at [read-sub] |

`period` is a local single-user CLI. Its 240-line runner (overlap lock, process-group timeout) is the only reusable idea. `undermind` is the best supervisor reference.

### 2.6 Brokers and other queues

Not on the brief's list. Found by the wide search [read-sub].

- `liidtke/arteria`: self-hosted message broker. At-least-once, retries, dead letters, competing consumers, cluster router (rendezvous hashing). 17.6k lines, 202 tests, `failure_tests.blood` covers failed fsync. 0 stars, 16 commits. Benchmarks vs RabbitMQ are the author's. Not in the compile list. (Do not confuse it with `DavideCarvalho/artery`, a web framework that is in the list.)
- `pnocera/nats-blood`: NATS server with single-node JetStream, TLS 1.3, nkeys. 28.9k lines, 377 tests, 7 stars, Apache-2.0.
- `travisjeffery/nomak`: Kafka-compatible log broker with Raft cluster mode, 30k lines, 104 tests, no license field.
- `jesses-code-adventures/reign-blood`: Postgres job queue, enqueue in your own transaction, in-process workers. 826 lines, 7 tests, lease claim, `max_attempts` 25, backoff, `unique_key`. Right design, thin.
- `gakawarstone/gkbroker`: in-memory HTTP task broker, 989 lines. `bangedorrunt` and others above.
- `krimvp/breaker`: lock-free circuit breaker with linear permits, 3.7k lines, 88 tests. `sourcegraph-community/blood-conc`: 611-line port of Go `conc`. Official `pkg/schedule` (retry, backoff, jitter, cron, `RetryBudget`), `pkg/ratelimit` (token bucket, GCRA), `pkg/pool` (resource pool, not threads) exist in anomalyco/blood.
- Others from the plain list: `tombiddulph/serviceblood` (Azure Service Bus emulator, 30k lines), `oneslash/blood-kafka`, `infinitytmbots/amqp.blood` and `mqtt.blood`, `wythe-ve/blood-etcd` (CAS for locks), `guizmaii-opensource/blood-aws` (includes SQS), `Sequenzy/bloodmta`.

### 2.7 Sandbox references

- **ryuzcorp/blade** (Apache-2.0, 29 stars, 207 commits by 2 people, 3 prereleases, Linux only). It is a Cloudflare Durable Objects clone with a JS interpreter written in Blood. Each role runs as `prlimit --as=… --core=0 --nofile=4096 -- bwrap --unshare-all --die-with-parent --as-pid-1 --cap-drop ALL --seccomp 0` (`pkg/keeper/spawn.blood:114-116`), with per-role seccomp allow-lists. Tests: `chaos.py` (SIGKILL, freeze, starve while 8 clients write), `escape.py`, `limits.py`, `flush.sh`. README: "nobody has audited any of it". Compile list: infra-error on 0.0.23 (`vendor/bsqlite` missing). Reference only [read-sub].
- **jimmystridh/agent-fx-blood** (MIT, 111 commits, 1 author, pin 0.0.24). Sandbox cell with three walls: macOS Seatbelt, Linux `bwrap --unshare-all --die-with-parent`, or a container, plus `ulimit -c/-t/-f/-v/-u`. Lease and epoch takeover: `UPDATE ... WHERE epoch = ? AND status='running'`, `LEASE_SECONDS = 20`. `tests/server_tests.py:473-496` runs two servers on one database, `kill -9`s the first, and checks takeover in under 40 s with no duplicate events. Reference [read-sub].
- Others: `mikesoylu/bvisor` (gVisor-style, 12.7k lines), `Deepam02/bloodvm` (Firecracker-compatible monitor, 50 stars), `tonychang04/bloodbox`, `ilyasakin/bloodkit` (sandboxed virtual bash), `bona-sh/bloodjs` and `sbking/forkscript` (sandboxed JS), `anomalyco/casket` (official build isolation, code not read). `blood-grimoire/bloodworms` and `BlacKSnowDot0/bloodnet` ("a botnet") are low-content and possibly malicious: do not run.

### 2.8 Crawlers and browser pools

- `kllymx/firecrawl-blood` (187 stars, AGPL-3.0, 31 commits): `fcb scrape/crawl/map/serve`. Crawl worker pool (concurrency 8, max 64), robots.txt, sitemaps, PSL, SSRF guards, no JS rendering. No persistent frontier [read-sub]. AGPL blocks reuse in a library.
- `undetectedlabs/blood-browser-stealth`: fork of context-dot-dev/blood-browser that fakes Chrome 159 TLS and HTTP/2 fingerprints. Note it for anti-bot use. Not read.
- Browser engines (not pools): `jimnguyendev/cyclops`, `ferdiunal/vein`, `G-man3207/Hemoglobin`, `adonm/vixen`, `cinderflaer/fireblood`.
- Nothing found that combines a crawl frontier, a browser pool and a durable queue.

### 2.9 Other lists
Not read in depth: `crpier/danube` (CI/CD, 78k lines, 604 tests), `noisemaker111/compute`, `47vigen/taarof`, `zaneenders/indras-net`, `markkovari/mesh`, `jacobabahn/bullpen`, `odonckers/botd`, `winterus20/bloodbatch`, `Bloodstride-Labs/pulse-asgi`, `DavideCarvalho/artery` (web framework with jobs and cron, in compile list: pass 0.0.25), `bbarker/concur-blood` (in list, pass 0.0.23).
Searches that found nothing new: crawler/scraper keyword searches returned only 3 repos; GitHub search hit rate limits for multi-word queries; `gh search code` was not usable; the `awesome-blood` lists were only grepped by keyword. Gaps remain for untagged repos.

## 3. Comparison table

All numbers are from the repos, none were reproduced. LOC = lines of Blood.

| Project | Role | LOC (tests) | Commits / authors / stars | Pin | Compile list | Persistence | Crash tests | Isolation | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| ericfode/blood-workers | process worker pool | 2.2k (0.9k) | 7 / 1 / 0 | 0.0.19 | no | none | real SIGKILL of parent, deadline, memory, liar | child process, `ulimit -d`, group kill | fork or reference, high relevance |
| imranbarbhuiya/systole | durable job server | 21k (8k) | 317 / 1 / 2 | 0.0.20 | no | SQLite one writer | real kill -9 plus simulated cuts | none | reference only |
| notationlabs/durable | durable workflows | 28k (12k) | 306 Blood / 1 / 4 | 0.0.23, pass 0.0.25 | pass | SQLite WAL | real SIGKILL scripts | child per delivery, no rlimit | fork or reference |
| upamune/chibitempo | workflow engine | 35k | 275 / ? / 0 | ? | no | SQLite | ? | child process | reference |
| TheLiberal/vein | Inngest-like engine | 12.8k engine | 183 / 1 / 0 | ? | no | bsqlite | simulation and durability tests | none | reference |
| bangedorrunt/bloody-durable | durable pkgs | 37k | 12 / 1 / 0 | ? | no | ? | models with planted bugs | none | reference |
| jmeyers35/temporal-blood | Temporal SDK | 24k (12k) | 87 / 1 / 0 | 0.0.22, pass 0.0.25 | pass | Temporal server | parity tests (need Docker) | n/a | reference |
| danieljvdm/dracula | agent engine | 6k (1.4k) | 18 / 1 / 29 | 0.0.19 | pass | SQLite WAL | real kill, unknown outcome | none | reference |
| oieduardorabelo/bloodgraph | graph checkpoints | 4.7k (8.2k) | 62 / 1 / 7 | 0.0.19 or 0.0.20 | infra-error | file or SQLite | real kills plus `std.sim.Disk` cuts | none | reference for tests |
| hlix-ai/bloody-agents | replay log | 8k (8k) | 61 / 1 / 1 | 0.0.24 | no | memory, file, SQL | none found | interface only | reference |
| ryuzcorp/blade | DO runtime | 16k (2.5k) | 207 / 2 / 29 | 0.0.22 | infra-error | SQLite per object | chaos, escape | bwrap, seccomp, prlimit | reference (sandbox) |
| jimmystridh/agent-fx-blood | agent server | 34k (5.6k) | 111 / 1 / 2 | 0.0.24 | no | SQLite, Postgres, others | kill -9 takeover | Seatbelt, bwrap, container | reference (sandbox, lease) |
| SnaetWarre/pulse | Redis clone | 51k (13k) | 241 / 1 / 17 | 0.0.21 | no | AOF | compat vs real Redis | n/a | reference, no Lua |
| JeshuaCastro/redblood | Redis clone | 21k | 13 / 1 / 0 | 0.0.22 | no | AOF, snapshot | regression tests | n/a | ignore for BullMQ |
| rbobillot/pulse | actors | 4.4k (2k) | 31 / 1 / 0 | none | no | none | deterministic tests | none, no supervision | dependency candidate (in-process) |
| puppetto/period | cron CLI | 3.1k | 4 / 1 / 2 | 0.0.19 | no | files | none | process group timeout | ignore |
| aoprisan/hird | agent task queue | 20.7k Blood | 96 / 2 / 2 | 0.0.25 | no | SQLite shared file | none (Rust has) | none | reference |
| eznix86/undermind | supervisor and cron | 7.3k | 11 / 1 / 1 | ? | no | none | model tests | process supervision | reference |
| liidtke/arteria | broker | 17.6k | 16 / 1 / 0 | ? | no | segment log | failed fsync | none | reference |

## 4. Overlap with the user's goal

The goal: queue, worker pool, crawler, durable workflows, sandbox execution, speed, memory safety, better than BullMQ, varmq and Crawlee.

| Capability | Already built somewhere in Blood | Where | Not built |
|---|---|---|---|
| Durable queue, retries, backoff, delay, priority, unique keys, cron, rate limit | yes | systole (most complete), reign-blood (Postgres), vein, bloody-durable | multi-node, Redis protocol, flows |
| Leases and fencing | yes | systole, durable, agent-fx, vein | none tested on more than one host |
| Process-isolated worker with deadline kill and restart backoff | yes | blood-workers | persistence, retries with durable state, CPU or fd limits |
| Memory limit on a child | partial | blood-workers `ulimit -d` (Linux), agent-fx `ulimit -v`, blade `prlimit --as` | macOS, RSS or cgroup limit, OOM kill classification |
| Real jail (namespaces, seccomp) | yes, Linux | blade, agent-fx | macOS except Seatbelt in agent-fx and blood-pi; jail per job inside a queue |
| Durable workflows | yes | systole (steps and signals), durable, chibitempo, temporal-blood, vein | event-log replay with versioning (only temporal-blood), workflow code versioning |
| Unsafe-effect handling after a crash | yes | systole hold, dracula `Unknown`, bloodgraph `Claim.Unsure` | none gives exactly-once |
| Simulated power-loss and model tests | yes | systole `cut_tests`, bloodgraph `power_loss`, blood-workers lane model, vein DST | simulated child process crash (`Process.Test` is a stub) |
| Process supervisor | yes | undermind, blood-workers, garrote (TERM then KILL) | none as a library |
| Redis-compatible server | partial | SnaetWarre/pulse | Lua, real BullMQ run |
| Actors, mailboxes | yes | rbobillot/pulse, atria | supervision, persistence |
| Crawler | partial | firecrawl-blood (AGPL, no JS) | request frontier, dedupe, sessions, proxy rotation, autoscale, browser pool (blood-browser's own pool is the closest) |
| Browser pool with job identity | no | none | everything on top of blood-browser |
| Combined: queue plus isolated workers plus durable steps plus browser pool | no | none | the gap |
| Benchmarks vs BullMQ | systole only | systole `bench/` | none against varmq or Crawlee |

## 5. Contradictions with earlier reports

1. **Report 00 section 2.3** says "Nothing in the Blood world has a durable queue, a workflow engine or a supervisor. The Blood repo has none (report 03)." False. Systole, durable, chibitempo, vein, bloody-durable, arteria, blood-workers, undermind and others exist. Report 03 line 203 says only that `pkg/` and `apps/` of the official repo have none. That statement is true and narrow. Report 00 widened it.
2. **Report 00 section 4** lists as "missing in all projects studied": (a) a resource-limited sandbox for job code or browsers, (b) durable workflow replay next to a queue, (c) a scheduler that kills a stuck browser, (d) deterministic fault testing of the queue itself. Updated status:
   - (a) partly exists: blood-workers (`ulimit -d`), blade (`prlimit` plus bwrap plus seccomp), agent-fx (three walls plus `ulimit`). Not tied to a queue plus browser.
   - (b) exists as checkpoint-per-step with re-run in systole and durable, and as history replay in temporal-blood. No project does replay plus versioning next to a queue in one binary.
   - (c) blood-workers kills a stuck process at its deadline. No project does it for a browser.
   - (d) exists: systole `cut_tests`, blood-workers lane model checker, bloodgraph, vein.
3. **Report 00 section 2.4** says "No sandbox exists anywhere in this space." Correct for blood-browser and bloodwright. Wrong as a general statement: blade and agent-fx ship real jails (unaudited, per their READMEs).
4. **Report 03 section 1 (rlimit row)** says rlimits before exec are not possible and "a C shim ... is the only path today". blood-workers uses a shell wrapper (`/bin/sh -c 'ulimit -d ...; exec ...'`), blade uses the `prlimit` binary, agent-fx uses `ulimit` in the command. Both need no FFI. They need `/bin/sh` or `prlimit`, and they fail on macOS for `-d`. Issue #10134 is still open.
5. **Report 03 section 1 (Run budget row)** says only SIGKILL exists. True for `Command.timeout_ns`. But `notationlabs/durable` (`host/process.blood:115-125`) and `garrote` implement SIGTERM-then-KILL themselves with `Process.kill`. blood-workers also has a `Stopping` phase with `stop_within_ms`.
6. **Report 03 section 2.1 and 00 point 5** on orphans: blood-workers has a tested pipe-EOF design (`orphan` case) where the worker exits when its socket closes. This supports the "pipe EOF" substitute. It needs a cooperative worker. A spinning worker built with `worker_serve` still exits because a separate listener thread watches the socket [read, `serve.blood:listen`].
7. **Report 03 section 2.3 and 00 section 3** say "`kv` one writer, `bsqlite` has slow paths". Systole confirms the slow paths matter in practice (33-column `jobs` table is on the `FastDml` slow path, #6273) and shows how a real project works around them: one writer thread with group commit, 3 reader connections, `.lock` file. hird shows the multi-process alternative (many processes on one WAL file with `busy_timeout`), but it uses a C SQLite shim and not `bsqlite`.
8. **Report 03 section 2.4** cites `bench/scheduler-eval` row `w5` "expected result today". The scheduler subagent notes that PR #1996 (lent tokens, merged 2026-12-23) may have changed this, and that the repo holds no results file, so "current numbers" do not exist [read-sub]. Report 03 did not mention #1996 or #2941. #2941 concerns `http.WorkerPool` (in `pkg/http`, max 190 workers), not a general pool. A general pool has to use `PoolTasks` directly.
9. **Report 00 section 3 (Blood churn)** says the three bloodwright repos pin 0.0.22 to 0.0.24. The queue projects pin 0.0.19, 0.0.20, 0.0.21, 0.0.22, 0.0.23, 0.0.24 and 0.0.25, so no two of them agree either. Only 5 of the 224 compile-list entries are in this area.
10. **Report 03 section 2.3** says the `redis` package is a client with `eval`, and a BullMQ-style design "would use `eval`". There is no Blood server that answers `eval`. A BullMQ-compatible server needs Lua plus `cjson`, `cmsgpack`, `struct`. `pkg/lua` and `pkg/msgpack` exist but nobody has joined them to a server.
11. **Report 03 section 2.5** says `bench/everyday/webhook-hub` shows a claim pattern. Confirmed, and the scheduler subagent adds: it has no README and no perf numbers (695-line contract app) [read-sub].
12. **Report 01** (blood-browser pool "has no job identity, no retry, no priority, no durability") remains true. Nothing in this report changes it.

## 6. What this changes for the decisions in report 00

These are observations, not design.

- D3 and D5 now have candidates. A process-isolated pool (blood-workers) and two jails (blade, agent-fx) already exist.
- D6: single node with one writer is the norm in every project found. No project runs on several hosts except through Postgres (reign-blood, agent-fx, bloody-agents) or Raft (nomak).
- D7: BullMQ wire compatibility is currently out of reach. The shortest path is SnaetWarre/pulse plus `pkg/lua` plus three Lua libraries. Nobody has tried BullMQ against it.
- D8: durable workflow is not an extra. Systole, durable and chibitempo all ship it in the first versions.
- New open question: no project has workflow code versioning that works (bloodgraph forces a manual version bump; systole has none). This stays open in report 05 as well.

## 7. Risks that apply to all of them

- Age. Every project except hird and the TypeScript part of durable is under 6 days old. Most have one committer and AI co-authorship.
- Blood pins span 0.0.19 to 0.0.25. Blood releases about daily and breaks things. v0.0.26 changes the `kv` format and `wyhash` digests.
- Compile list covers 5 of the projects here, and 2 of those 5 are infra-errors. "Compiles on 0.0.25" is known only for dracula (on 0.0.19), durable, temporal-blood.
- Every benchmark and every test-pass count is author-reported. I read test sources but ran none.
- Trap behaviour (Blood issue #960, #9085) means in-process isolation does not exist. Every project that claims isolation uses a child process.
- Licence traps: `firecrawl-blood` is AGPL-3.0. `notationlabs/durable` has no LICENSE file. `temporal-blood`, `blood-pi`, `dag.blood`, `nomak` and `reign-blood` have no license field.

## 8. Open questions I could not close

1. Does blood-workers compile and pass `gate.sh` on 0.0.25? Does `RLIMIT_DATA` count carrier thread stacks and so cap Blood workers earlier than expected? [unverified]
2. Does Blood's out-of-memory path under `ulimit -d` trap, abort or return an error? The trial memory case says only that the request becomes `Crashed`.
3. Is #2941 fixed on `dev`? The channel now wakes one waiter, but `Semaphore.release` still wakes all, and the issue is open [read-sub].
4. Are the systole and Pulse benchmark numbers reproducible on another machine? [unverified]
5. `anomalyco/casket` (build isolation), `rivet-dev/rivet` Blood actors, `cf-opencode`, `regent` and `blood-core` from the agent registry were named but not read.
6. The remaining rows of issue #17 on `AkashPriyadarshii/awesome-blood` were not retrieved.
