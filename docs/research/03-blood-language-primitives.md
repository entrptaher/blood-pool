# 03 - Blood language primitives for "blood pool"

Scope: research only. No design. No product code.

## Method and evidence base

- Source: shallow clone of `github.com/anomalyco/blood`, branch `dev`, commit `4745fa1` (2026-12-28). Clone path (untrusted, read-only): `<research-cache>/blood-clone/src`.
- All file paths below are relative to that clone.
- The Blood compiler is not installed (`which blood` found nothing). No Blood code was compiled or run. Every claim about behavior comes from reading source, docs, release notes and GitHub issues.
- GitHub issue data came from the public API on 2026-12-28. Issue counts change daily.
- Tags: `[read]` = the claim is in a file or issue I read. `[inferred]` = my conclusion from what I read. `[unverified]` = not checked, or cannot be checked without running code.
- The clone is ahead of the version the user named. Releases exist for v0.0.19 to v0.0.25 (`gh api repos/anomalyco/blood/releases`), and `releases/pending/v0.0.26.md` exists. [read]

## 1. Capability table

| Need | Blood today | Evidence | Gap |
|---|---|---|---|
| Spawn child, capture stdout and stderr | Yes. `Process.run`, `run_bytes`, `spawn_io` (full duplex, non-blocking pipes). [read] | `std/sys/process.blood:477`, `std/sys/process/spawn.blood:70`, `std/sys/process/capture.blood:412` | None for plain pipes. |
| Bound captured output | `run_bytes(cmd, limit)`: child is killed at the limit, result has `truncated = true`. Default cap 128 MiB per stream. [read] | `std/sys/process/spawn.blood:48-70`, `std/sys/process.blood:125` | `spawn_io` has no documented cap on its internal stream buffers. [unverified] |
| Explicit environment | Yes. `Command.env = Some(["K=V", ...])` replaces the whole environment. Bad entries fail `IoKind.Invalid`. `RawCommand.env` keeps raw bytes. [read] | `std/sys.blood:300-312`, `std/sys.blood:355-362` | None. |
| Working directory | Yes. `Command.cwd`. Old glibc (below 2.29) uses a fork fallback. [read] | `std/sys.blood:300`, `std/sys/process/linux_chdir.blood:1-12` | None. |
| Run budget (timeout) | Yes. `Command.timeout_ns`. The child gets SIGKILL. `Output.timed_out` and `elapsed_ms` report it. [read] | `std/sys.blood:312`, `std/sys.blood:430-437`, `std/sys/process.blood:438` (`RunBudget`) | SIGKILL only. No SIGTERM-then-SIGKILL grace step. [read] |
| Non-blocking wait with timeout | Yes. `IoChild.try_wait`, `wait_within`. Uses `pidfd_open` on Linux and `kqueue` `NOTE_EXIT` on macOS. [read] | `std/sys/process/capture.blood:591-634`, `std/sys/process/capture/exit_wait.blood:1-10` | `PipeChild` has no `try_wait` (issue #8587). [read] |
| Own process group | `SpawnOptions.own_group` makes a new group. `detached` makes a new session (`POSIX_SPAWN_SETSID`). `spawn_io` default sets `own_group = true`. [read] | `std/sys.blood:271-292`, `std/sys/process/capture.blood:386-397` | Cannot join a given group (issue #8042). [read] |
| Kill whole tree | `IoChild.abort` sends SIGKILL to `-pgid` when the child led a group. It also signals `-pgid` after the leader is reaped if members remain. [read] | `std/sys/process/capture.blood:735-760`, `std/sys/process/spawn.blood:872-878` | SIGKILL only. It consumes the handle. `Process.kill` rejects pid `0` and pids above `INT_MAX`, so it cannot signal a group. `kill(-pgid, sig)` needs `ProcSys` and the `.Ffi` capability (issue #2294). [read] |
| Extra file descriptors (Chrome fd 3 and 4) | No. `SpawnOptions` has `stdin`, `stdout`, `stderr`, `own_group`, `reset_sigpipe`, `detached` only. The compiler rejects an `fds:` field with `extra_struct_field`. [read] | `std/sys.blood:271-292`; issue #8042 (open, reproduction) | Gap. `ProcSys.actions_dup` (posix `adddup2`) is a public `extern service` op, but using it needs `.Ffi`. [read] Not tested. [unverified] |
| Resource limits before exec (rlimit) | No. Issue #10134 asks for it. `std.os` has `getrlimit` and a private `setrlimit` for the current process only (`RLIMIT_STACK`). [read] | `std/os/fd.blood:44-45`, `std/os/fd/limits.blood:35-59`; issue #10134 | Gap. A C shim with `fork`+`setrlimit`+`exec` is the only path today. [inferred] |
| Die with parent (`PR_SET_PDEATHSIG`) | No. Issue #6167 lists `PR_SET_PDEATHSIG`, `PR_SET_DUMPABLE`, `close_range`, `memfd_create`, `eventfd`, `signalfd` as absent. Linux only; macOS has no equivalent. [read] | issue #6167 | Gap. Pipe EOF in the child is a portable substitute. [inferred] |
| OS sandbox (seccomp, landlock, unshare, `sandbox_init`) | No. `rg` of `std/` finds no use of them. Issue #4292 asks for a spawn-time sandbox policy. Open, no comments. [read] | `rg -i "seccomp|landlock|unshare|sandbox_init" std` (only comments about Android seccomp in `std/sys/poll/backend.blood`); issue #4292 | Gap. |
| cgroup control | Read side only. `std.sys.HostTelemetry` parses cgroup v2 `cpu.max`, `cpu.stat`, `pids.max`, `pids.current` and PSI. No write side. [read] | `std/sys/telemetry.blood:1-60`, `:187-300` | Writing cgroup files would be plain `std.sys.Fs` writes. [inferred] No code does it. [read] |
| Memory stats (RSS, cgroup memory) | No RSS. No `getrusage`, `proc_pidinfo` or `mach_task_info` in `std/` or `pkg/` outside `pkg/ui`, `pkg/binfmt` and `pkg/pty`. Process CPU time exists (`std.rt.proc_cpu_ns`). Memory pressure is one `bool` (`mem_pressure_high`, PSI `some avg10` at or above 10%). [read] | `std/rt/sys.blood:82`, `std/sys/telemetry.blood:57-60`; `rg "getrusage|mach_task|proc_pidinfo" std pkg` | Gap for per-child RSS. The bench suite reports `rss_kib` from `/proc` by its own code. [read] (`bench/concurrency-arena/README.md:3`) |
| Local libc call from a user package | Yes, with `ffi: Ffi { symbols: [...] }` and optional `c_sources`. `pkg/pty` is a working precedent. [read] | `docs/guide/ffi.md:3-9`, `pkg/pty/package.blood`, `pkg/pty/pty.c` | Fetched packages need the consumer to grant `allow_ffi: true`. See section 2. [read] |
| Unix domain sockets, peer credentials | Yes. `unix_listen`, `unix_connect`, `unix_pair`, `unix_peer`, `current_euid`. [read] | `std/os/unix.blood:1-12` | No `SOCK_SEQPACKET`. [read] (issue #6167) |
| Shared memory between processes | `std.SharedRwPin` (bounds-checked atomic access to an mmap file). Built for the SQLite `-shm` file. [read] | `std/sys/shared_rw_map.blood:1-12` | No `memfd_create`. [read] (issue #6167) |
| Process simulation | `std.sys.Process.Test` is a stub. Every command exits 0 with empty output. `kill` returns `ESRCH`. `pid()` is 1. `spawn_io` fails `Denied` because only `SystemProcess` returns the native spawn token. [read] | `std/sys/process.blood:550-590`, `std/sys.blood:520-540` | No simulated child, crash or signal. |

## 2. Findings

### 2.1 Process control (task 1)

- `std.sys.Process` is a `shareable service` with six operations: `run_status`, `self_path`, `pid`, `kill(pid: u64, sig: i32)`, `ignore_sigpipe`, `exit`. [read] (`std/sys.blood:503-540`)
- The streaming API is a set of free functions over `needs { std.sys.Process }`: `spawn_io`, `spawn_stdin`, `spawn_stdin_raw`, `spawn_stdout_raw`, `run_raw_inherit`, `run_bytes`, `run_batch`. They fail `IoKind.Denied` unless the active layer is `SystemProcess`. [read] (`std/sys/process/capture.blood:412-420`, `std/sys.blood:520-540`)
- `IoChild` is a linear struct. The compiler forces the caller to consume it with `close`, `close_exit`, `wait`, `abort` or `detach`. This gives "zero leaked descriptors and zero zombies except by `detach`". [read] (`std/sys/process/capture.blood:355-367`)
- `detach` on POSIX does not reap. The exited child stays a zombie until the parent exits. [read] (`std/sys/process/capture.blood:770-782`)
- Child exit is `Exit.Code {code}`, `Exit.Signal {number}` or `Exit.Unknown`. An OOM kill by the kernel stays `Signal 9` with `timed_out = false`. [read] (`std/sys.blood:395-405`, `std/sys/process.blood:445-450`)
- Chrome `--remote-debugging-pipe` needs fd 3 and fd 4 in the child. Blood cannot map them today. Two workarounds are visible: use `--remote-debugging-port=0` and talk WebSocket on loopback, or write a C shim as `pkg/pty` does. [inferred]
- Issue #8042 is from a different developer who builds "a process sandbox supervisor on macOS" and hit the same three gaps: fd map, join process group, new session on any spawn. [read] Open, 0 comments, label `bug`.
- Issue #10134 (2026-12-28, open) asks for rlimits and Linux no-new-privileges before exec, with a typed error when a restriction cannot be applied. [read]
- Issue #2294 shows `provide { std.sys.ProcSys }` is refused in a package without `.Ffi`: "cannot provide `std.sys.ProcSys`: package does not declare capability `.Ffi`". [read] So `ProcSys` extern calls are not "free" for user code.
- `std.sys.Signals.Live` needs the `.Process` capability (issue #8348). A least-privilege daemon cannot watch SIGTERM without being allowed to spawn. [read]
- `Signals.open` must run before any `PoolTasks` worker exists on Linux. If not, SIGTERM kills the process and nothing warns (issue #8909). [read]

### 2.2 FFI and the "not a sandbox" rule (task 2)

- A user package can import libc symbols with `extern service S { fn op(...) = "c_symbol" }`. The manifest must list the symbol in `ffi: Ffi { symbols: [...] }` (exact name or trailing `*`). [read] (`docs/guide/ffi.md:3`)
- A package can also compile its own C: `Ffi.{common,macos,linux,windows}` `Link` with `c_sources`, `c_flags`, `libs`, `frameworks`, `ld_flags`. [read] (`docs/guide/ffi.md:5`)
- Precedent: `pkg/pty`. `caps: []`, `ffi.symbols: ["blood_pty_*", ...]`, `c_sources: ["pty.c"]`. The C file does `fork`, `setsid`, `TIOCSCTTY`, `dup2`, `chdir`, `execve`, with only async-signal-safe calls after fork. [read] (`pkg/pty/package.blood`, `pkg/pty/pty.c:786-815`, header comment lines 1-5)
- So `setrlimit`, `prctl(PR_SET_PDEATHSIG)`, `seccomp`, `landlock_*` (via `syscall`), `unshare` and cgroup file writes are all reachable from a local package through `extern service` plus `ffi.symbols`. [inferred] None of them is tested here. [unverified]
- Mach APIs (`task_info`, `mach_task_self`) are reachable the same way on macOS. [inferred] `rg` found no Blood wrapper. [read]
- `std.Unsafe`, raw `Ptr`/`MutPtr` reads, and `@indirect` calls need a local package with `ffi`. [read] (`docs/guide/ffi.md:11-14`)
- Fetched packages cannot use `std.Unsafe`, even with `allow_ffi`. [read] (`.github/SECURITY.md:27`)
- A fetched package that ships C needs `Dep { allow_ffi: true }` (or a root `Grant`) in each consumer. Each `@export` callback needs a name in `allow_callbacks`. [read] (`docs/blood-defaults.md:100-125`)
- Official wording: "`allow_ffi: true` ... runs trusted native code with all of your program's rights. It isn't a sandbox." [read] (`docs/blood-defaults.md:112-114`) and "It is not a sandbox. Running native code or registering callbacks without permission is a vulnerability." [read] (`.github/SECURITY.md:29`)
- Blood's own sandbox is language-level and compile-time: `caps` on a package, `needs {}` effects, zero-capability dependencies. `pkg/lua` is a "sandboxed" interpreter by `caps: []`, step budget and depth cap. [read] (`pkg/README.md:133`, `pkg/lua/README.md:91`)
- `SECURITY.md:27` says memory safety "also depends on the compiler, the runtime, `std`, LLVM and any native code you link". [read]
- Memory-safety claim risk: issue #2314 asks the project to close "known ownership-checker soundness gaps noted in SECURITY.md". Open compiler soundness issues exist (for example #2432, #1955, #3996, #1770). [read] (issue titles only)

### 2.3 Storage candidates (task 3)

| Package | Marked early? | What it is | Concurrency and durability | Limits and risks |
|---|---|---|---|---|
| `bsqlite` | No. [read] (`pkg/README.md:39`) | Pure-Blood SQLite 3 reader, transaction engine and WAL writer. Same file format as `sqlite3`. | POSIX: WAL writers share the DB, join the live `-shm`, take the WAL write lock per transaction. Many readers. Rollback mode has one exclusive writer. Locks are `fcntl` open-file-description locks. `Busy`/"database is locked" means retry. WAL commit flushes every commit by default. `synchronous=NORMAL` "can lose recent commits on power failure". [read] | Unsupported: `WITH RECURSIVE`, `RIGHT/FULL/NATURAL` joins, `ATTACH` (#1648), `PRAGMA query_only` (#9084), expression indexes (#1646). WAL commit fails at 262,144 frames until checkpoint. Default constructors use an all-zero hash key. Perf: `INSERT OR REPLACE` 6.7x-15.6x slower than `sqlite3` (#7388), bulk `DELETE` up to 123x slower (#7387). [read] |
| `kv` | No. [read] | LSM store: WAL, memtable, SST, blobs, MVCC snapshots, ordered scans. | `open` takes an exclusive `LOCK`: one writer per directory. Durability modes `Async`, `Ordered`, `Stable` (default, `fsync`/`F_FULLFSYNC`). Crash-safe `MANIFEST`/`CURRENT`. A failed commit sets `Error.Poisoned`. No range delete, no savepoint, no cross-handle transaction. Keys up to 65,535 bytes. [read] | Multi-process access is not possible (single lock). [inferred] Release v0.0.26 bumps the SST format 3 to 4 and v3 files fail `Corrupt`. [read] (`releases/migrations/to-0.0.26.blood:520`) Open: staged writes missing from `WriteTx` scans (#9934), no reverse scan (#9935). |
| `sql`, `sql.sqlite`, `sql.pg` | No. (`sql.pg` inherits the TLS warning.) [read] | One typed interface. `tx`, `tx_write`, `tx_retry`, forward-only `migrate`. | SQLite: one writer slot with a bounded wait (`busy_ms`), many readers. `sql.pg` has a connection pool. [read] (`pkg/sql/sqlite/README.md:36-44`, `pkg/sql/README.md:87-203`) | Only SQLite and PostgreSQL adapters. Nested transactions need `provide { sql.InTx(tx.id()) }`. PgBouncer pooling needs `stmt_cache: Off`. [read] |
| `pg` | Not marked, but "Blood's cryptography and TLS are early pre-alpha and unaudited". [read] (`pkg/pg/README.md:3-8`) | PostgreSQL v3 wire client. SCRAM-SHA-256. Pipelining, `COPY`, `LISTEN/NOTIFY`, bounded notification queue. | Linear `Conn`. A framing error marks the connection closed. [read] | Dials IPv4 only. TLS 1.3 only, unaudited. `SKIP LOCKED` and advisory locks are plain SQL, so they pass through. [inferred] Not tested. [unverified] |
| `redis` | Yes (early). [read] (`pkg/README.md:42`) | RESP2/RESP3 client, pipelines, `multi/exec/watch`, `eval`, `subscribe`. | Single synchronous connection. No pool, Sentinel or Cluster routing. [read] (`pkg/redis/README.md` "Limitations") | Typed `lpush`/`rpush`/`lpop`/`rpop` exist; no typed `BLPOP` or `XADD`, but the generic `cmd` exists. [read] A BullMQ-style Lua queue would use `eval`. [inferred] |
| `pkg/pool` | No. | A pool of resources (connections). Not a worker pool. [read] (`pkg/pool/README.md:1-3`) | n/a | Do not confuse it with a job pool. |
| `pkg/schedule` | No. | Retry, backoff, jitter, 5-field cron. Not a job scheduler. [read] (`pkg/README.md:81`) | n/a | |

- Benchmarks: `bench/bsqlite/` compares `libbsqlite.so` to system `libsqlite3` over 23 workload families. `bench/concurrency-arena/` reports Blood-only receipts. No ready numbers for queue workloads. [read] (`bench/bsqlite/README.md:1-8`, `bench/concurrency-arena/README.md:1-5`) I did not run them. [unverified]
- Crash tests exist for both engines: `pkg/bsqlite/dst_cut_tests.blood` and `pkg/kv/crash_tests.blood` use simulated power cuts. [read] (file names; contents not read in detail) [unverified]
- The repo has a sample idempotent claim pattern: `bench/everyday/webhook-hub/main.blood` uses a `UNIQUE` event id in SQLite, a bounded channel to workers, retries, `Retry-After`, a circuit breaker and an audit table. [read] (first 40 lines)

### 2.4 Concurrency model (task 4)

Facts only.

- Tasks are scoped. `scope { fork { ... } }` joins on exit. `fork` returns a linear `Task<T,E>`. [read] (`docs/guide/concurrency.md:11-14`)
- `scope(max_concurrency = N)` takes an integer literal. `std.tasks.for_n_bounded(n, max_concurrency, f)` and `for_n_unordered` take a runtime value. [read] (`docs/guide/concurrency.md:11`, `std/tasks.blood:3401`, `:3527`)
- `PoolTasks` runs on OS threads. `width()` defaults to the CPU count (`BLOOD_THREADS` overrides it). `carrier_limit()` is 254 slots on 1 to 16 CPUs and 510 on 32 CPUs, up to 4096. Each carrier reserves an 8 MiB stack. A task that parks (channel, `Mutex`, `Poll.wait`, `Signals.wait`) lends its token to another carrier. [read] (`std/tasks.blood:540-566`, `:2030-2042`)
- A fork queue holds up to 16,384 slots. After that, a fork can run inline on the producer. [read] (`std/tasks.blood:2030-2042`)
- Issue #8788 asks to raise the 254 limit. Issue #2905 reports a LeakSanitizer leak (147,456 bytes) from `PoolTasks` + `run_workers` under `--asan` on 0.0.20. Both open. [read]
- `bench/scheduler-eval` row `w5` (server shards plus a client) times out under `PoolTasks` when the shard count equals `Tasks.width()`. The README says this is "the expected result today". [read] (`bench/scheduler-eval/README.md`, `w5` note)
- `std.sync.Channel<T>` is linear MPMC. `T: ?Discard + std.Portable`. `new(cap)`; `0` means unbounded. `try_send`, `try_recv`, `send`, `recv`, `close`, `Sink`. [read] (`docs/guide/concurrency.md:30-36`)
- Cancel wakes `sleep`, `CancelToken.wait`, `Channel.recv/send` and network waits. It does not wake `Semaphore.acquire`, `Latch.wait` or `Barrier.wait`. [read] (`docs/guide/concurrency.md:16`)
- Queued tasks of a cancelled bounded scope still start and run their bodies (issue #8114, open). [read]
- A runtime trap in any task ends the whole process with status 101. `defer` does not run. The HTTP README says this for handlers, even on a `WorkerPool`. [read] (`docs/guide/traps.md` "Runtime traps", `pkg/http/README.md:170`, issue #960)
- Integer overflow, bounds and division by zero trap by default. [read] (`docs/guide/traps.md`)
- Type-system limits: "No `dyn`, associated types or generic trait methods. Use an `enum`, `<T: Trait>`, or a `service` with a `layer` per case." [read] (`docs/guide/traps.md:41`)
- "Second-class closures cannot name failures. Pass literals directly." [read] (`docs/guide/traps.md:44`) "A stored closure (`fn(T) -> R`) can't capture." [read] (`docs/guide/language.md:44`) "only functions and other closures can be stored, as `fn(T) -> R`". [read] (`docs/guide/ownership.md:32`)
- A custom `Tasks` layer needs `std.Unsafe` and a local `ffi` package since 0.0.24. [read] (`releases/v0.0.24.md:36`)
- Implications for a generic `Job<T>` handler registry: [inferred]
  - A compile-time registry fits generics `<T: Trait>`, an `enum` of job kinds, or a `service` with one `layer` per kind.
  - A run-time registry keyed by a string name needs stored `fn(...)` values with an erased payload such as `str` or `Bytes` (for example JSON via `@derive(std.Json)`). It cannot capture state and cannot name a `fails` type. A `Result`-like return value is the visible workaround.
  - Not tested. [unverified]

### 2.5 Determinism and testing (task 5)

- `blood test --engine vm` runs `std.tasks.Tasks.Deterministic` on cooperative fibers. `std.tasks.sleep` waits in virtual time. `std.tasks.SimClock` moves `std.sys.Clock` with it. One seed gives one interleaving (`fiber_seed`). [read] (`docs/guide/concurrency.md:5`, `std/tasks.blood:1996-2011`)
- Natively, `Tasks.Deterministic` forks run inline. "The first `race` arm can beat a shorter sleep." `SimClock` stays at zero. [read] (`docs/guide/concurrency.md:5`)
- Real services or `PoolTasks` forks make a test native. `--engine vm` then refuses it. [read] (`docs/guide/concurrency.md:5`)
- `std.sim.SimHost` bundles simulated `Clock`, `Random`, `Fs`, `Net`, `Poll`, `Env`, `Stdio.Null` and `Process.Test`. One `std.Tape` drives all choices and replays from one recorded draw list. [read] (`std/sim/env.blood:1-6`, `:572-584`)
- Simulated faults:
  - Net: partitions (one-way and two-way, heal), `short_io`, `eagain_one_in`, `reset_one_in`, base delay and jitter, UDP drop, `connect_timeout_one_in`. [read] (`std/sim/net.blood:38-65`, `std/sim/env.blood:688-725`)
  - Disk: `EIO` at the n-th op, `ENOSPC` at a byte cap, `EINTR` mask, read and metadata `EIO`, short writes, dirty pages dropped when `fsync` fails, volatile write-order barriers, 512-byte sector tears, and `disk_crash` (power loss with torn files and unlanded renames). [read] (`std/sim/fs.blood:10-35`, `:2337-2362`, `:2549-2575`)
  - Crash sweep: `std.sim.sim_fs_cut_sweep()` cuts at every mutating edge and checks a recovery invariant. [read] (`std/sim/fs.blood:2587-2642`)
- Not simulated: real child processes (the `Process.Test` stub), signals, memory pressure, TLS, CPU limits. [inferred from the file lists] [unverified]
- `pkg/verify` (`caps: []`): property tests with shrinking (`verify.property`, `compare`), explicit-state model checking (`explore`), liveness under fairness, conformance and refinement against an implementation, linearizability (Wing-Gong), `campaign`, `sweep`, `simulate`, `ReachTracker` (Antithesis-style sometimes/always) and a "mutation gate" (`breaks`). Proof results are `Proved`, `Bounded`, `Sampled`, `Violated`, `Unknown`. [read] (`pkg/verify/README.md:1-176`)
- Blood already models its own scheduler with it: `pkg/verify/pool_protocol_tests.blood` and `conc_models_tests.blood`. The test header says "A proof here covers the model, not the runtime". [read] (file headers)
- What breaks determinism: `PoolTasks` (concurrent `TapeCtrl` calls serialize, but "draw order follows OS scheduling"), real services, native runs of `Tasks.Deterministic`. [read] (`std/sim/env.blood:30-60`, `docs/guide/concurrency.md:5`)
- Test layers: `MemFs`, `Clock.Test`/`Clock.Fixed`, `Env.Test`, `Stdio.Capture`, `Random.Fixed`. `Stdio.Capture` docs mention fault injection by wrapping a layer. [read] (`docs/guide/testing.md`, `std/test/layers.blood:264-270`)

### 2.6 Observability (task 6)

- `std.Log` plus `pkg/log` sinks: `Ring`, `Stderr`, `File` (JSONL with rotation), `Filter`, `With`. Span tracker with a 1024-span cap. [read] (`pkg/log/README.md`)
- `pkg/metrics` (early): lock-free counters, gauges, histograms, labeled families, Prometheus and OpenMetrics text. `caps: []`. [read] (`pkg/README.md:134`, `pkg/metrics/README.md`)
- `pkg/otel` (early): spans, W3C trace context, samplers, batch processor, OTLP codecs. `otel.http` and `otel.grpc` export. In v0.0.26 the OTLP/HTTP exporter moves from `log.otlp` to `otel.http`, a breaking change. [read] (`pkg/otel/README.md`, `releases/migrations/to-0.0.26.blood:1-20`)
- Host stats for scaling: `std.sys.HostTelemetry.sample()` returns a `TelemetrySnapshot` with CPU count, cgroup `cpu.max` quota and throttling, `pids.max/current`, PSI CPU `avg10`, steal, process CPU ns, and one `mem_pressure_high` flag. The runtime already uses it to size its own carrier pool (`std.rt.WidthController`, `ClotmonObs.mem_pressure_bp`). [read] (`std/sys/telemetry.blood:33-72`, `std/rt/clotmon.blood:55-70`)
- Missing: RSS or cgroup `memory.current` per child, per-child CPU, fd counts. [read] (no symbol found)

### 2.7 Network readiness (task 7)

- `pkg/http` (not early): HTTP/1.1 and HTTP/2 clients and servers, HPACK, routing, SSE, WebSocket. TLS is the unaudited Blood TLS. [read] (`pkg/README.md:48`, `pkg/http/README.md:4-8`)
- HTTP/2 server: `H2Socket.accept(fd, config)` for cleartext; `http.accept_tls` with ALPN `h2`. Push, h2c upgrade and CONNECT are not supported. [read] (`pkg/http/README.md:185-202`)
- WebSocket client: sans-I/O `http.WsClient` plus a live shell `WsConn` over `http.Socket` for `ws://` and `wss://`. Defaults: frame 1 MiB, message 4 MiB, header 16 KiB, auto-pong. Limits are configurable (`WsClientConfig`). [read] (`pkg/http/client/ws_client.blood:1-6`, `:130-142`, `:1274-1330`) Large CDP replies (screenshots) need a larger `max_message_bytes`. [inferred]
- WebSocket server: handshake helper `websocket_accept_key` and `ws_decode_frame`/`ws_encode_frame_into`, used in `bench/concurrency-arena`. `Outcome.Upgrade` hands a linear `Duplex` to the app. Upgrade from a `WorkerHandler` answers 501. [read] (`pkg/http/server/exchange.blood:13-19`, `:221-235`, `bench/concurrency-arena/README.md` suite 2)
- Scale evidence from the repo's own bench: 100,000 WebSocket connections and 100,000 HTTP connections on one host, loopback, 8 shards. Client RSS about 87 MiB for WebSocket. Blood 0.0.14. [read] (`bench/concurrency-arena/README.md` reference table)
- `jsonrpc` (early): transport-independent JSON-RPC 2.0, strict validation, `caps: []`. `mcp` and `mcp.stdio` (early): sans-I/O MCP server core, dual era `2025-06-18`, `2025-11-25`, `2026-07-28`. [read] (`pkg/README.md:51-53`, `pkg/mcp/README.md:1-25`, `pkg/jsonrpc/README.md:1-25`)
- `grpc` (not early): gRPC over `H2Socket`, h2c opt-in or TLS 1.3, `Channel`, `ServerConnection`, generated services via `bproto --grpc`. The application owns sockets and the accept loop. `proto`: Protobuf codec and generator. [read] (`pkg/grpc/README.md:1-20`, `pkg/README.md:20`)
- Chrome CDP over `--remote-debugging-pipe` uses NUL-terminated JSON on two fds. No Blood helper exists. [inferred] (no hit for "CDP" or "debugging" in `pkg/`)

### 2.8 Maturity and change rate (task 8)

Packages marked `(early)` in `pkg/README.md` that touch this domain: `redis`, `jsonrpc`, `mcp`, `mcp.stdio`, `jwt`, `quic`, `http.h3`, `tls.openssl`, `cache`, `ratelimit`, `metrics`, `otel`, `otel.grpc`, `otel.http`, `lua`, `git`, `bitmap`, `sketch`, `crypto`. [read] (`pkg/README.md` grep for "(early)", 44 lines)

Not marked early: `bsqlite`, `kv`, `pg`, `sql`, `http`, `grpc`, `proto`, `pool`, `schedule`, `log`, `verify`, `pty`, `watch`, `walk`, `tar`, `zip`. [read] The `pg`, `http` and `grpc` READMEs still warn that Blood TLS and crypto are "early pre-alpha and unaudited. Do not use them in production." [read] (`pkg/README.md:5`)

Release cadence (GitHub releases API): [read]

| Release | Published (UTC) |
|---|---|
| v0.0.19 | 2026-12-22 20:38 |
| v0.0.20 | 2026-12-23 16:02 |
| v0.0.21 | 2026-12-23 22:05 |
| v0.0.22 | 2026-12-24 05:33 |
| v0.0.23 | 2026-12-25 08:48 |
| v0.0.24 | 2026-12-26 19:17 |
| v0.0.25 | 2026-12-27 06:47 |
| v0.0.26 | pending in `releases/pending/` on 2026-12-28 |

- That is seven releases in five days. The user's "every few days" is too slow: it is about one per day. [read]
- Every release says: "Early pre-alpha; no backward compatibility before 1.0." [read] (`releases/v0.0.2*.md`)
- Last five releases, breaking content: [read]
  - v0.0.21: removed `Mutex.with_try`; changed `std.meta`; removed 10 public items.
  - v0.0.22: cross-package `priv` field reads rejected (`sealed_field_read`); `bsqlite.ShmMap` sealed; `Stat.nlink` added and custom `Fs` layers must report it, else `kv` and `bsqlite` mutable opens fail; cache format bump.
  - v0.0.23: workspace cache moved; minimum checkout pin raised from 0.0.20 to 0.0.23; non-place `mut` arguments refused; `http.SafeHtml` removed.
  - v0.0.24: 135 migration rules (57 renames, 78 notes) in `releases/migrations/to-0.0.24.blood`; `IoKind.NotPermitted` added (exhaustive `match` breaks); raw `Tasks` ops need local `ffi`. Known regression `view_escapes` (#8021) fixed in 0.0.25.
  - v0.0.25: patch release, "No new breaking changes".
  - v0.0.26 (pending): 585 migration lines; silent pattern change `{ CONST }`; `kv` SST format 3 to 4; `wyhash` digests change; `blood daemon` dropped; `bytes.Writer` dropped; `log.otlp` replaced by `otel.http`; `Compression.None` renamed to `Identity`.
- `blood rewrite --to X --from Y` applies mechanical migrations. Rules are `.Rename` and `.Note`. Many breaks need manual edits. [read] (`releases/v0.0.24.md:8-20`, `releases/pending/v0.0.26.md:8-16`)
- Toolchain targets: macOS arm64, Linux x86-64, Linux arm64; Windows x86-64 "experimental in 0.x". [read] (`releases/v0.0.21.md` asset list)
- Repository: 18,005 stars, 3,591 open issues, created 2026-12-12 per the API. [read] (`gh api repos/anomalyco/blood`) The age and the scale of the issue list suggest heavy automated or bulk filing. [inferred] I did not check issue authorship.

Open issues that touch a pool (all open, all checked 2026-12-28): [read]

| Issue | Topic |
|---|---|
| #8042 | Spawn cannot pass extra fds or join a process group. |
| #10134 | Child resource limits before exec. |
| #4292 | OS-enforced sandbox policy for child processes. |
| #6167 | Missing Linux primitives: `PR_SET_PDEATHSIG`, `close_range`, `memfd_create`, `eventfd`, `signalfd`, `SOCK_SEQPACKET`. |
| #2294 | No group signal without `ProcSys` and `.Ffi`. |
| #3224 | Interactive streaming pipes and process-tree teardown (partly done by `spawn_io`; issue still open). |
| #8587 | `PipeChild.try_wait` and zombie-aware `is_alive`. |
| #10251 | `Process.exit` uses `_exit` and skips C stdio flush. |
| #8348 | `.Signals` needs `.Process` capability. |
| #8909 | `Signals.open` after `PoolTasks` start does nothing on Linux. |
| #8114 | Queued tasks run after a bounded scope is cancelled. |
| #8113 | `Channel.recv` in `defer` differs between VM fibers and native `PoolTasks` on cancel. |
| #8788 | Request to raise the carrier limit of 254. |
| #2905 | `PoolTasks` triggers LeakSanitizer. |
| #960 | A trap in one HTTP handler exits the whole server. |
| #950 | Each trap caught at a `--cdylib` export leaks live `Vec`s. |
| #3265 | Compiler RSS of 16 to 49 GiB on large packages. |
| #7387, #7388 | `bsqlite` bulk `DELETE` and `INSERT OR REPLACE` far slower than `sqlite3`. |
| #9934, #9935 | `kv` scan gaps. |
| #2314 | A security-focused adopter lists "ownership-checker soundness" and capability-scoped `Fs` as blockers. |

### 2.9 What already exists in the Blood repo (task 9)

Search: `rg -l -i "supervisor|workflow|journal|lease|job queue|task queue|work queue|dead.letter|actor"` over `apps`, `examples`, `pkg`, `bench`. [read]

- No job queue, durable workflow engine, actor system or process supervisor package exists in `pkg/` or `apps/`. [read] (no matching package; `pkg/README.md` has none)
- `bench/concurrency-arena/src/workflow_arena.blood`: 10,000 multi-step workflows (SQLite insert, sleep, HTTP with a 503 retry, branch, mutex commit, `UPDATE ... state='done'`). Two implementations: a single-thread state machine over `std.sys.TimerHeap` + `std.sys.Poll` (1.72 s, 25.5 MiB delta) and bounded `PoolTasks` with a `bsqlite` actor task over a `Channel` (3.86 s, 102.6 MiB delta). It also tests cancel and cleanup. It uses an in-memory DB. It is not durable. [read] (`bench/concurrency-arena/README.md`, suite 3 and reference table)
- `bench/everyday/webhook-hub/main.blood`: webhook ingest and outbound dispatcher with idempotent claim, bounded handoff, retry, breaker. [read]
- `bench/scheduler-eval`: eight workloads, Blood `PoolTasks` against Go, Rust (Rayon, Tokio, std) and C pthreads, with an optional cgroup v2 runner. [read] (`bench/scheduler-eval/README.md`) I did not read the results.
- `examples/llm-gateway`, `examples/easyracer` (racing scenarios) exist. Not read in detail. [unverified]
- `std.sys.TimerHeap` exists (`std/sys/timer_heap.blood`). [read] (file list; usage in the arena bench)
- `pkg/pty` is the only package that forks and execs with its own C file. [read]
- `pkg/sql/migrate.blood` and `pkg/sql/pg/pool.blood` match "lease"/"journal"-style words in a SQL context only. [inferred] (filenames only)

## 3. Gaps and unknowns

Gaps, by need:

1. Sandboxed child launch: no rlimits, no extra fds, no join group, no PDEATHSIG, no seccomp or landlock, no cgroup write helper. Three of these have open issues (#8042, #10134, #4292). All need a local C shim today. [read]
2. Process isolation of faulty jobs: a trap in any task kills the whole supervisor. Job isolation therefore means a child process per job or per small group of jobs. [inferred from `traps.md` and #960]
3. Memory accounting per child: no RSS. [read]
4. Chrome pipe transport: no fd 3 and 4. Loopback WebSocket works via `WsConn`. [inferred]
5. Simulation of children: `Process.Test` is a stub. A deterministic test of crash and restart of workers cannot use real or simulated children. [read]
6. Multi-process durable queue: `kv` allows one writer per directory. `bsqlite` WAL allows several writer processes with `Busy` retry, and keeps file compatibility with `sqlite3`. [read] No `LISTEN/NOTIFY`-like wake-up for SQLite. [inferred]
7. Long-lived detached tasks: `fork` is scoped and linear. A supervisor lives in one `scope`. [read] (`docs/guide/concurrency.md:11-14`)

Unknowns (not verifiable without running code):

- Real cost of `spawn_io` per child on Linux and macOS (latency, memory).
- Whether a C shim with `fork` is safe in a multi-threaded Blood runtime beyond what `pkg/pty` already does. `pty.c` says post-fork code is async-signal-safe. [read] Not run. [unverified]
- Whether `provide { std.sys.ProcSys }` works in a local package that declares `ffi: Ffi { symbols: ["posix_spawnp", ...] }`. Issue #2294 shows the failure without `.Ffi`; the success path is not shown. [unverified]
- `bsqlite` throughput as a queue (claim with `UPDATE ... RETURNING`), under several writer processes. No benchmark found. [unverified]
- Stability of `kv` and `bsqlite` file formats across releases. `kv` already broke its format once (v0.0.26). `bsqlite` follows the SQLite format, which is stable by definition. [read, inferred]
- Whether `--engine vm` can run code that links a C shim. The docs say real services make a test native. [read] FFI shim probably makes a test native. [inferred]
- Issue authorship and quality (many issues filed 2026-12-23 to 28).

## 4. Risks

1. Churn: about one release per day, no backward compatibility, silent semantic changes (v0.0.26 pattern binding, `wyhash`, `kv` SST). A pinned toolchain per release is mandatory. [read]
2. Trap equals process exit: one overflow in a handler stops the supervisor and loses in-flight state. [read]
3. Memory-safety claim has conditions: the claim depends on the compiler, runtime, LLVM and any linked native code (`SECURITY.md:27`). Soundness bugs are open. A C shim for sandboxing removes the "no `unsafe`" claim for that package. [read]
4. FFI distribution: a published pool package with C code needs `allow_ffi: true` from every consumer and cannot use `std.Unsafe` when fetched. [read]
5. Sandbox claim: Blood says FFI is not a sandbox. A product claim of "sandboxed execution" would rest on OS features reached through a shim (seccomp, landlock, rlimits, namespaces, `sandbox_init`), not on Blood itself. [inferred]
6. Portability: macOS has no PDEATHSIG, seccomp or cgroups. Linux and macOS need different shims. Windows is experimental. [read, inferred]
7. Scheduler limits: 254 carrier threads, 8 MiB stack each, a supervisor parked in the pool can starve shards (`w5`). [read]
8. Storage risk: `kv` format breaks per release; `bsqlite` has known slow write paths and gaps; `pg` and `redis` depend on unaudited TLS for remote use. [read]
9. Ecosystem: no browser automation, no Chrome DevTools client, no job queue prior art in the repo. All are new work. [read]
10. Competitor claims ("faster than BullMQ, Crawlee"): the repo has no cross-language queue benchmark. The only cross-language suite is the scheduler suite. [read]

## 5. Open questions

1. Should the first spike use Chrome over loopback WebSocket (`WsConn`, no fd mapping) or over a pipe with a C shim?
2. Is one child process per job acceptable for cost, or does a job-per-task model with a trap-free subset suffice? (A trap ends the process.)
3. Which OS features define "sandboxed" for the product: rlimits only, or seccomp/landlock on Linux and `sandbox_init` on macOS? Who accepts `allow_ffi: true`?
4. Is a single-host queue enough? `bsqlite` WAL is the only candidate with multi-process writers. `pg` or `redis` are needed for several hosts.
5. Will Blood maintainers take patches for #8042, #10134, #4292 and #6167? The issues have 0 comments. Who owns `std/sys` review? [unverified]
6. Can the spike pin one release (for example 0.0.25) and skip 0.0.26 until its `kv` and pattern changes are understood?
7. Can `blood guide` and `blood map` be run on a real toolchain to confirm the signatures read here? (Compiler not installed in this environment.)
8. Does the team want to benchmark `bsqlite` queue claims, `spawn_io` start-up cost and WebSocket CDP round trips before any design? These need a Blood toolchain.
