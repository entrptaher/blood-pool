# 01 - Blood Browser: pool, process model and lifecycle

Research only. No design, no product code. Source: shallow clone of `github.com/context-dot-dev/blood-browser` (HEAD `5d4a9ed`, "...#505", package version `0.1.1`, docs dated 25-26 December 2026). The clone was read only. No code or script from it was run.

Tags: **[read]** = I read it in source or docs. **[inferred]** = my reasoning from what I read. **[unverified]** = not checked, or only claimed by the project.

Path shorthand: `BB/` = the repository root. Line numbers are from the clone at the commit above.

---

## 0. Orientation: there are three different "pools"

The project does not have one pool. It has three process-management paths. Their rules differ, so every answer below says which path it applies to.

| Path | Entry | Job shape | Pool code |
|---|---|---|---|
| A. HTTP render service | `blood-browser serve` | One stateless job per HTTP request | `BB/pkg/app/pool.blood`, `serve.blood` |
| B. Browser control (CDP, WebDriver, BiDi, MCP) | `serve --cdp`, `--webdriver`, `mcp` | Long-lived page/tab, driven by a client | `BB/pkg/app/cdp_pool.blood`, `cdp_cycle.blood`, `cdp_launcher.blood`, `cdp_front.blood` |
| C. CLI batch | `blood-browser text -j N URL...` | Sliding window of URLs | `BB/pkg/app/cli_many.blood`, reuses path A's `Pool` |

Path A and path C share the `Pool` type [read: `cli_many.blood:25-28` builds `Pool.new(PoolConfig{size: width})`]. Path B has its own spare list and a stricter reuse protocol.

---

## 1. Findings: how the pool is built

### 1.1 Path A (HTTP service) - `Pool` in `pool.blood`

**Size limits and config** [read]
- `PoolConfig` defaults: `size 4`, `max_output 128 MiB`, `memory 1 GiB`, `max_pages 200` (`pool.blood:6-16`).
- The CLI maps these to service flags: `--workers` (default = online CPUs, max 8, warm mode), `--in-flight` (burst limit), `--queue 64`, `--connections 512`, `--max-pages 200`, `--memory-mb 1024`, `--max-body 1 MiB`, `--max-output 32 MiB`, `--timeout 30000 ms` (queue plus render), `--io-timeout 10000 ms` (`serve_config.blood:12-31`, `:55-70`).
- Hard ceilings in the parser: workers 1-64, in-flight up to 64, queue 0-4096, connections 1-4096 (`serve_config.blood:55-70`).
- Elastic growth: only when `--workers` is not given, mode is warm, and the OS is Linux. In-flight then defaults to `3 x resident` (`serve_config.blood:58-59`). An explicit `--workers` or `-j` is a hard limit (comment at `serve_config.blood:56-57`).
- Growth rule: add burst slots only while jobs are queued, network jobs are in flight, and a sampled worker looks CPU-stalled (process CPU time less than 1/8 of wall time over a 6 ms sample). Shrink after a burst slot is idle 5 s (`serve_pressure.blood:9,29-36,42-61`; `serve.blood:458-480`). The stall sampler works on Linux only. macOS grants burst slots up to the in-flight limit without sampling (`serve_pressure.blood:47-51`).

**Worker states** [read]
- `Empty, Starting, Idle, Busy, Dying` (`pool.blood:27`). Each slot has a `gen` counter. Poll tokens encode `(gen, slot)` so a late event from a dead process is ignored (`pool.blood:33-34,105,264`).
- `Starting -> Idle`: the worker writes an empty frame when it is up (`worker.blood:148`, `pool.blood:313-319`). A worker silent for 10 s is killed (`pool.blood:427-430`).

**Assignment** [read]
- `Pool.idle()` picks the idle worker with the fewest pages, so all workers warm evenly (`pool.blood:197-205`).
- `dispatch` takes the front of the FIFO, rejects it with 504 if it already expired in the queue, and gives it to an idle worker (`serve.blood:155-176`).
- Sticky routing exists in warm mode: a request with a `session` name prefers the idle worker that served that session's previous job, to reuse its network connection (`serve.blood:162-166`; `serve_session.blood:37-39`).
- Wire format: a 4-byte length plus an encoded `Job` over a Unix socket pair that is file descriptor 0 in the child (`pool.blood:208-217`; `worker.blood:149-160`). Large raw bodies go through memfd/pipe/splice relay on Linux so the supervisor heap does not hold them (`pool.blood:268-302`; `worker.blood:11-58`).

**Reuse rules** [read]
- A worker serves many jobs in sequence. It is replaced after `max_pages` (200) pages, or when its RSS after a job is above `min(memory/2, js.PAGE_LIMIT/4)` (`pool.blood:22-24,349-354`).
- `js.PAGE_LIMIT` is 805,306,368 bytes = 768 MiB (`pkg/engine/js/call.blood:210`). With defaults the recycle RSS threshold is therefore `min(512 MiB, 192 MiB)` = 192 MiB [inferred from arithmetic].
- The code comment says why: "Pages leave garbage behind however careful we are: start over before it adds up" (`pool.blood:350`).
- Between jobs in one process, the heap, DOM and page objects are dropped. Network "task" state, font cache and UA stylesheet cache survive in warm mode (`render.blood:117-140`; `worker.blood:169-200`). Cookie jars and HTTP cache are held by the supervisor per session name, not by the worker (`serve_session.blood:3-11`).
- Session limits: 64 named sessions, 15 minutes idle expiry, 256 KiB cookie snapshot, one request at a time per session (409 otherwise) (`serve_session.blood:22-34`; `serve.blood:182-184`; `apps/web/content/docs/guides/sessions.mdx:57-61`).

**Retirement** [read]
- Path A has no ticket protocol. Retirement is `kill(pid, 9)` plus later `waitpid` (`pool.blood:181-195`).
- Triggers: timeout, memory, crash, protocol violation, too-large output, caller cancel, page-count or RSS recycle.

**Cleanup checks** [read]
- Bytes from an idle worker end it (`pool.blood:320-321`; unit test `pool_tests.blood:3-23`).
- Extra bytes after the declared frame size mark the job `Crashed("it broke the protocol")` (`pool.blood:325`).
- A job that finishes after its deadline is still counted as `TimedOut` (`pool.blood:326-331`).
- RSS is re-read at completion; over `memory` is `Memory(rss)` and the worker is killed (`pool.blood:332-337`).
- There is no descriptor, thread or heap baseline check in path A. Those checks exist only in path B (section 1.2).

**Max pages / RSS limits** [read]
- Supervisor RSS sample every 50 ms for busy workers; kill when above `memory` (`pool.blood:424-444`). Linux reads `/proc/PID/statm`; macOS uses `proc_pidinfo(PROC_PIDTASKINFO)` (`pool.blood:405-418`).
- The project says RSS checks "are sampled, not an exact ceiling" (`apps/web/content/docs/limits.mdx:28-29`).
- Linux backstop inside the worker: `RLIMIT_DATA = memory*4 + 2 GiB` (6 GiB at defaults) (`pool.blood:115`; `worker.blood:213-215`). This is not emulated on macOS (`packaging/PORTABILITY.md:19-20`).
- In-engine limits: a JS heap limit and a script deadline, both checked at loop back-edges, calls and polls. They end the script "with an error no script can catch" (`docs/ARCHITECTURE.md:203`; `pkg/engine/js/call.blood:176-195`). These are cooperative checks, so native work that does not poll is not bounded by them [inferred]. The supervisor kill is the hard stop.

**Queueing when the pool is full** [read]
- Single in-memory FIFO as an intrusive linked list (`serve.blood:66-84`). No priority field exists on the client or job structs.
- Admission: a new request is rejected with `429 busy` + `Retry-After: 1` only when `queued >= --queue` AND (all in-flight slots are taken OR no idle worker) (`serve.blood:231-234,135`).
- Each queued request carries a deadline = now + `min(service --timeout, job timeout_ms)`; expiry returns `504 timeout "expired in queue"` (`serve.blood:161,239,245,406`). Queue time counts against the job budget (`limits.mdx:26-27`).
- Buffered request/response bytes across all clients are capped at 256 MiB; over that returns `503 busy` or drops the client (`serve.blood:48,185-195,244,308`).
- Readiness: `/ready` is 200 when not stopping and (some worker idle OR some worker busy and queue below limit) (`serve.blood:213-217`).
- Nothing is persisted. Restarting discards the queue and sessions (`apps/web/content/docs/server.mdx:127`) [read].

**What happens on each failure** [read unless marked]
| Event | Behavior | Evidence |
|---|---|---|
| Trap / crash / signal | Socket closes, slot goes `Dying`, supervisor waits up to 1 s for exit status, reports `Crashed("it was ended by SIGSEGV")`, job answered with a 500-class error, slot refilled | `pool.blood:358-367,369-402`; `serve.blood:178-204` |
| Job auto-retried? | No. No re-enqueue code exists. The caller gets the error | `serve.blood:178-204`; `serve_config`/`pool.blood` contain no requeue [inferred from absence] |
| Runaway script | Engine deadline first; supervisor deadline kill (`TimedOut`, 504) if the worker does not answer | `pool.blood:432-436`; `call.blood:186-189` |
| Memory blow-up (OOM) | Engine heap limit; supervisor RSS kill (`Memory`); Linux `RLIMIT_DATA` backstop makes allocation fail | `pool.blood:437-444`; `worker.blood:215` |
| Hung worker | Same deadline kill: a `Busy` worker past its deadline is killed at the next `tick` | `pool.blood:421-436` |
| Worker will not start | Exponential backoff 50 ms << flops (max 5 s); a log line only the first 3 failures then every 32nd; CLI batch gives up after 3 | `pool.blood:172-178`; `cli_many.blood:19-20` |
| Client disconnects mid-job | The worker is killed. Code comment: "rendering can't be interrupted" | `serve.blood:105-111`; `pool.blood:243-252` |
| Over-large output | `TooLarge` (502) | `pool.blood:279-282,322` |

**Counters** [read]: `started, crashed, timed_out, memory, cancelled, recycled, spawn_failed` (`pool.blood:62-66`), exported on `/metrics` (`serve_docs.blood:20-45`).

### 1.2 Path B (CDP/WebDriver/MCP) - `cdp_pool.blood`, `cdp_cycle.blood`

**Model** [read]
- One page process holds one live "browsing context group" (a page plus its reachable popups). Two live groups never share a process (`docs/ARCHITECTURE.md:9,58`; `docs/CDP.md:32`). A context (cookies, storage) is not a worker (`ARCHITECTURE.md:58`).
- Popups with an opener share the opener's process, max 20 windows per process (`ARCHITECTURE.md:36,40`). Frames, including cross-origin frames, are not separate processes (`ARCHITECTURE.md:42-49`; `CDP.md:127`).

**Size limits** [read]
- The reuse pool ("spares") holds at most 2 workers, including those still cleaning up (`cdp_pool.blood:8`; `CDP.md:34`).
- Live page processes are NOT capped by the pool. Caps I found elsewhere: client connections `max_clients = 256`; WebDriver `max_sessions = 16` default and 32 windows per sole driver; MCP tool mode 16 tabs per context and 128 live total (`cdp_front.blood:108,127`; `cdp_target.blood:47,51`; `docs/MCP.md:101-103`). So a plain CDP client can open pages without a process-count limit [inferred from absence of another cap].

**Reuse and retirement ticket protocol** [read]
- On last-window close, the front sends a private retirement ticket (frame type `0xF1` + ticket) and accepts nothing from that process except a matching `0xF2` READY marker (`cdp_pool.blood:44-66,68-86`; `cdp_cycle.blood:112-113,348-355`).
- The page process must first destroy the page, popups, workers, heaps, network state and both reader threads, and then acknowledge (`cdp_cycle.blood:236-277`; `ARCHITECTURE.md:62-66`).
- Cleanup deadline 200 ms (`CLEANUP_NS`); parked-spare lifetime 10 s (`PARK_NS`) (`cdp_pool.blood:9-10`).
- If cleanup is slow, a new target waits up to 8 ms in a queue, then gets a fresh process (`cdp_front.blood:577-581`; `CDP.md:42-44`).
- Unexpected, extra or non-matching bytes from a retiring process mean discard (`cdp_pool.blood:68-91`).

**Cleanup checks ("clean baseline")** [read] (`cdp_cycle.blood:279-295`)
- Internal channels empty.
- Peak RSS at most 96 MiB, current RSS at most 48 MiB (`:115-116`).
- Open descriptor list equals the list recorded at process start.
- Plus: max 64 pages per process (`PAGE_TURNS`, `:114,324-327`).
- Failing any check ends the process, with no READY marker.

**Discard rules (from docs)** [read] (`CDP.md:48-51`): missed 200 ms cleanup, crash, unexpected bytes, failed command or request, hit script limit, failed baseline, after 64 pages, above 48 MiB idle RSS, above 96 MiB peak RSS. Unused spares expire after 10 s.

**Opt-out** [read]: `--process-per-page` disables reuse and the fork launcher (`CDP.md:28-32`; `cdp_pool.blood:47`). Tool-policy (MCP) workers are never pooled (`ARCHITECTURE.md:66`; `cdp_pool.blood:47`).

**Max pages / RSS** [read]: As above. CDP page processes have no supervisor RSS kill. The in-engine page limit is `memory_limit = js.PAGE_LIMIT` (768 MiB) (`cdp_front.blood:155`; `cdp_page.blood:282`). A trusted local override may raise it to 1.5 GiB (`call.blood:213`). `worker_limits(0)` is used for CDP pages, so no `RLIMIT_DATA` there (`cdp_cycle.blood:298`; `cdp_launcher.blood:63,94`).

**Queueing when full** [read]: There is no job queue. A new target gets a spare, or waits at most 8 ms for one, or gets a fresh `exec`. Admission control is absent for CDP, except the caps listed above [inferred].

**Trap / OOM / hang** [read unless marked]
- A page that traps is reported to clients as `Inspector.targetCrashed` then detach. The target stays until the client closes it. Commands fail with `Target crashed` (`cdp_target.blood:156-187`; `CDP.md:24,113`).
- `CDP.md:24` says "An unresponsive process is killed, not reused". The only code-level watchdogs I found are the WebDriver per-command deadline, which marks the process discarded and closes its targets (`webdriver.blood:256-273`), and the 10 s hello timeout for new peers (`cdp_front.blood:754`). I found no front-level watchdog for a hung page under plain CDP. The in-engine per-task deadline (settle_ms, job deadline, guest-frame share) bounds page scripts (`pkg/engine/web/page_runtime.blood:97-118`). A hang outside the engine's cooperative checks would need the client to close the target [inferred].
- A held `Fetch` request is released if a page waits more than 500 ms, "so interception can't deadlock a page" (`CDP.md:22,97`).

### 1.3 Experimental fork launcher (path B, Linux)

[read] `BB/pkg/app/cdp_launcher.blood`, `docs/ARCHITECTURE.md:68-72`.
- Off by default. Needs env `BLOOD_BROWSER_PAGE_FORK=1`, no token, no private clients, no process-per-page, no tool policy, and WebDriver only as single-session standalone (`cdp_front.blood:924-925`).
- A separate "launcher" executable builds the pristine JS runtime/window in one thread, verifies via `/proc/self/task` that only one thread exists, then forks pages on request (`cdp_launcher.blood:74-79,90`).
- Control channel carries only fixed-size 8-byte start/stop tickets. Each page gets its own abstract Unix socket. Both ends verify `SO_PEERCRED` PID (`:24-30,81-89`).
- Child re-arms `PDEATHSIG` after fork and checks `getppid() == launcher` (`:92-96`).
- Only the launcher kills and reaps its children (`:51-60,84,104`). If the launcher dies, its pages die and later pages use fresh `exec` (`ARCHITECTURE.md:72`).
- Costs: extra resident process, children share an address-space layout (so ASLR is weaker between them). The doc says this is why it is not the default (`ARCHITECTURE.md:68`).

---

## 2. Findings: process lifecycle

**Spawn path** [read]
- Default: `posix_spawn` of `/proc/self/exe` on Linux (so a replaced binary on disk does not matter) or `Process.self_path()` on macOS. Descriptor 0 is the child's end of an `unix_pair` socket; stdout and stderr are `/dev/null` ("a renderer trap ... must not put page data in server logs") (`pool.blood:114-151`).
- Environment: inherited, minus a four-entry deny list (`BLOOD_BROWSER_TOKEN=`, `CREDENTIALS_DIRECTORY=`, `NOTIFY_SOCKET=`, `INVOCATION_ID=`) (`pool.blood:87-88`; same list for CDP `cdp_front.blood:888-893`). It is a deny list, not an allow list. In MCP tool mode the environment is not copied at all (`cdp_front.blood:892`; `docs/TOOLS.md:16-17`).
- Warm option: workers keep a persistent I/O thread across jobs (`worker.blood:141-146,169-200`).
- Startup claim: "Starting one takes a few milliseconds" (`ARCHITECTURE.md:9`) [unverified by me]. Benchmark: launch to PNG 20 ms on a small page (`BENCHMARKS.md:74`).

**Parent-death handling** [read]
- Linux: worker calls `prctl(PR_SET_PDEATHSIG, SIGKILL)` at startup, so it "dies with the service even while a script runs" (`worker.blood:208-212`). The fork launcher re-arms it in the child (`cdp_launcher.blood:92-96`).
- Linux race: path A's worker arms `PDEATHSIG` after startup and I found no `getppid()` check after it. A parent that dies in that window leaves an orphan until its socket read sees EOF [inferred]. The launcher path does check (`cdp_launcher.blood:96`).
- macOS: no `PDEATHSIG`. Comment: "a closed socket ends the worker between jobs" (`worker.blood:204-205`; `PORTABILITY.md:18-20`). A worker in the middle of a script is not ended by EOF. The only bound is the job's own deadline [inferred].
- `PDEATHSIG` is tied to the parent thread on Linux. Both services use a single poller thread for spawning [inferred], so this is probably safe. I did not verify the thread of the spawn call.

**Zombie and orphan prevention** [read]
- No `SIGCHLD` handler: "Signals has no SIGCHLD" (`cdp_front.blood:790`). Reaping is polling: `waitpid(WNOHANG)` on a `dead` list and on `Dying` slots from `Pool.tick`; the loop wakes every 5 ms while `dead` is non-empty (`pool.blood:380-402,421-424,450`; `cdp_front.blood:778-785`).
- `Pool.stop`: kill every worker and then a blocking `wait` on every dead pid (`pool.blood:469-477`).
- Service stop: SIGTERM/SIGINT stop accepting, drain up to 10 s, then drop clients and `Pool.stop` via `defer` (`serve.blood:392-394,410-411,445-449`; `server.mdx:126`).
- PID reuse guard: when a pid has been reaped the slot pid is set to 0 before `end_worker` kills it (`pool.blood:394`).
- No `setsid`/`setpgid` anywhere in `pkg/app` (grep returned nothing) [read]. Children share the supervisor's process group. A signal sent to a group reaches all of them.

**Kill/reap logic** [read]
- Single mechanism: `kill(pid, 9)` (SIGKILL) then add to `dead` list (`pool.blood:189-191`, `cdp_pool.blood:21-27`, `cdp_front.blood:743-747`). No SIGTERM grace step. No process-group kill. Worker children (the fork launcher's children) are killed by the launcher.
- Crash classification: `status_text` maps wait status to SIGSEGV/SIGBUS/SIGABRT/etc. (`pool.blood:369-377`).

**Timeouts summary** [read]
| Timeout | Value | Evidence |
|---|---|---|
| Job (queue + render) | 30 s default, max 3,600 s | `serve_config.blood:69` |
| Worker start | 10 s | `pool.blood:427` |
| Client I/O | 10 s default | `serve_config.blood:69` |
| Drain on SIGTERM | 10 s | `serve.blood:393` |
| CDP cleanup / spare park / queue wait | 200 ms / 10 s / 8 ms | `cdp_pool.blood:9,10`; `cdp_front.blood:579` |
| WebGL draw | 1.2 s, then 350 ms | `SUPPORT.md:29` |
| MCP call | 30 s default, 60 s cap | `MCP.md:99-101` |

**Robustness evidence** [read]
- Unit tests for the protocol edge (`pool_tests.blood`, `serve_queue_tests.blood`, `serve_http_tests.blood`).
- Linux test tooling: `tests/robust/` runs hostile jobs against the real `__worker` process, with a 64-job batch, kill on trap / over 2 s / over 1,000 MB, soak and endurance runs that track zombies, fds, threads and RSS per child (`tests/robust/README.md:19-24,57-61`; `endurance.py:11,288-331`; `soak.py:94,156-158`). `tests/cdp/reuse.mjs` stresses the reuse protocol with 256 contexts and a fuzz seed (`CDP.md:55-58`).
- The project states it is "pre-alpha" (`SUPPORT.md:28`).

**What can still leak or fail** [inferred unless marked]
1. Allocator-retained memory in reused workers. The docs say so: "the allocator may keep freed memory resident", "This is ownership isolation, not secure erasure" (`ARCHITECTURE.md:66`) [read]. In path A the same worker serves up to 200 jobs from different callers with no erase step [read: `pool.blood:15`].
2. RSS sampling gap: a worker can exceed `memory` for up to 50 ms before the kill, and a worker that allocates fast can hit `RLIMIT_DATA` (Linux) or nothing (macOS). The project says RSS is not an exact ceiling (`limits.mdx:28-29`) [read].
3. Path B has no supervisor memory or wall-clock kill for ordinary CDP pages. The page's own engine limits are the main bound.
4. Mac: parent death during a script (see above).
5. `Pool.stop` and the launcher's `finish_child` use blocking `wait` after SIGKILL. A child stuck in uninterruptible I/O would block shutdown. Unlikely, not tested by me [unverified].
6. Spawn-failure storm: the supervisor backs off but keeps retrying forever in service mode; no circuit breaker beyond the log rate limit (`pool.blood:172-178`).
7. Per-request JSON log lines go to supervisor stderr (`serve.blood:93-100`); worker stderr is dropped (`pool.blood:139`). A crash only reaches the caller as a short text such as "it was ended by SIGSEGV". There is no stack, no core (core limit 0) and no stored trace (`worker.blood:207`).
8. Environment leakage to children is only filtered by a four-item deny list. Pages cannot read the environment (no capability, see section 3), so this is defense in depth only.

---

## 3. Findings: isolation

**Layer 1: language capabilities (compile-time)** [read]
- Each package declares `caps: [...]`. The `engine` package (JS, DOM, CSS, layout, paint, web APIs) has `caps: []` (`BB/pkg/engine/package.blood:1-5`), as do `net`, `css`, `dom`, `html`, `layout`, `paint`, `raster`, `fonts`, `extract`, `webgl`, `webcrypto`, `vp8` and others (`grep` of `pkg/*/package.blood`).
- Only `netio` (I/O thread) holds `Clock, Fs, Net, Process, Env, Random, Scheduler` (`pkg/netio/package.blood:6`).
- `docs/ARCHITECTURE.md:7`: "the compiler guarantees that page code can't open a file or a socket". The page talks to the I/O thread through message channels and the thread applies policy (proxies, private networks, size/time limits).
- Caveat: `pkg/app` has an FFI list with raw libc names including `fork, kill, waitpid, prctl, setrlimit, socket, bind, connect, memfd_create, splice` (`pkg/app/package.blood:7`). The supervisor and workers use this escape hatch. The package that declares it is the CLI/service layer, not the engine. The guarantee is only as strong as the compiler's enforcement [unverified: I did not test the Blood compiler's capability checking].
- Memory safety: "a bad index is a trap rather than memory corruption" (arena + `u32` indexes) (`ARCHITECTURE.md:8`) [read as claim]. The program says it is compiled without JIT: "The program writes no executable memory (no JIT)" (`packaging/MAC.md:29`) [read].

**Layer 2: process** [read]
- One page per process (plus popups). Separate address space per live group.
- Env filtered by deny list. Core dumps disabled (`RLIMIT_CORE 0`) (`worker.blood:207`).
- Linux only: `PR_SET_NO_NEW_PRIVS`, `PR_SET_PDEATHSIG`, `RLIMIT_DATA` (`worker.blood:208-215`). `PR_SET_DUMPABLE` is defined but I found no call (`worker.blood:71`) [read].

**Layer 3: OS-level hardening provided by packaging, not by the program** [read]
- systemd unit: `DynamicUser`, `CapabilityBoundingSet=` (empty), `NoNewPrivileges`, `PrivateTmp`, `PrivateDevices`, `ProtectSystem=strict`, `ProtectHome`, `ProtectProc=invisible`, `RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6`, `RestrictNamespaces`, `MemoryDenyWriteExecute`, `SystemCallArchitectures=native`, `MemoryMax=5G`, `TasksMax=256`, `LimitCORE=0` (`packaging/blood-browser.service:5-37`).
- Compose file: non-root, read-only rootfs, tmpfs `/tmp`, `cap_drop: ALL`, `no-new-privileges`, memory limit 4 GB (`compose.yaml`). The Dockerfile runs as user 65534 (`Dockerfile`, `USER 65534:65534`).
- Docs: the container "never needs `--privileged`, a larger `/dev/shm` or a seccomp profile" (`apps/web/content/docs/server.mdx:52-54`).

**What does not exist** [read by grep over `pkg`, `apps`, `packaging`, `docs`, `README.md`]
- No seccomp filter, no `unshare`/`CLONE_NEW*`, no Landlock, no `chroot`, no `setns`, no per-worker cgroup, no per-worker uid. (The only grep hit was a name in an HTML entity table.) No `pledge`/`unveil`/Seatbelt on macOS.
- The pooled worker keeps the supervisor's uid, filesystem view and network namespace. A memory-corruption bug in the worker would give the attacker that process's access. The I/O thread inside the same process holds sockets, files and TLS (`ARCHITECTURE.md:23-26`). The page thread and the I/O thread share one address space [read].

**SECURITY.md, quoted** (`BB/SECURITY.md:14-26`) [read]
> "**There has been no security audit.** The HTML, CSS, JavaScript, image, font and network code is new and hasn't been reviewed by an outside party."
>
> "**Worker processes are not a sandbox.** Pages run in separate processes so that one page's crash or memory doesn't take others down. That separation is not a security boundary between users. Don't run pages for tenants you don't trust in the same service, and don't run it on a machine with secrets you can't afford to lose."
>
> "**The control ports are trusted.** Anyone who can reach the CDP, WebDriver, HTTP or MCP port can drive the browser, read its pages and cookies, and make it fetch any address it can reach. Keep them on `127.0.0.1`, set a token (`BLOOD_BROWSER_TOKEN`), and never expose them to the internet."

Also: "Blood is pre-alpha and its TLS code hasn't been audited, so don't rely on it for secrets" (`SUPPORT.md:28`); "Even literal HTML can run scripts and request resources" (`security.mdx:53-54`); reuse is "not secure erasure or protection against a compromised native process" (`ARCHITECTURE.md:66`).

**Network policy (in the I/O thread)** [read]
- Loopback listener by default; non-loopback needs a bearer token (`serve_config.blood:44-46`; `ARCHITECTURE.md:235`). Token compare uses constant-time `ct_eq` (`serve_config.blood:73-78`).
- With a token, private destinations and per-job proxies are blocked unless `--allow-private-networks`. Without a token, private addresses are allowed (`serve_config.blood:49-51,98-105`; `security.mdx:50-52`). `file:` is never allowed over HTTP.
- Unauthenticated listener rejects browsers (`Origin`, `Sec-Fetch-Site`) and non-loopback `Host` (DNS rebinding) (`serve.blood:260-263`; `CDP.md:12`).
- MCP: `--allow-origin` restricts every request the browser makes to exact origins (`MCP.md:69-72`).
- Response header on every reply: `Content-Security-Policy: sandbox; default-src 'none'` (`serve.blood:131`).

---

## 4. Findings: public control surface

**HTTP API (path A)** [read] (`apps/web/content/docs/http-api.mdx:11-30`; `serve.blood:207-249`)
- `GET /`, `/health`, `/ready`, `/metrics`, `/openapi.json`.
- `GET|POST /v1/render, screenshot, markdown, html, text, links, metadata, tables, extract, evaluate, pdf`.
- One page per request. `render` can return up to 5 outputs from one load (`screenshot, markdown, html, text, data`).
- Request fields: `url` or `html`, `actions` (click, type, press, select, hover, scroll, wait_for, delay, evaluate), `cookies`, `headers`, `proxy`, `no_proxy`, `block`, `block_hosts`, `session`, `timeout_ms`, `wait_until`, `wait_selector`, `wait_function`, `viewport`, `clock_ms`, `seed`, `timezone`, and more (`http-api.mdx:40-99`; `job.blood:35-120`).
- Errors: JSON `{error:{code,message}, request_id}` with `X-Request-Id`. Codes include `busy` 429/503, `session_busy` 409, `session_limit` 429, `timeout` 504 (`errors.mdx:25-56`).

**Metrics** [read] (`serve_docs.blood:20-45`): `requests_total, failures_total, request_duration_seconds` (summary sum/count only, no histogram), `queue`, `connections`, `workers{state}`, `worker_starts/crashes/timeouts/memory_kills/cancellations/recycles_total`, `memory_bytes{role}`. Request logging: one JSON line per request on stderr.

**CDP** [read] (`docs/CDP.md`): enough for unmodified Puppeteer and Playwright. Connection by WebSocket, discovery, pipe, or launch with `executablePath`. Target, context, cookie, storage, Fetch interception, downloads, tracing, coverage, screencast, virtual time. Custom `Blood.*` commands (`checkpoint`, `restore`, `begin`, `evaluate`, `end`, `drain`) for in-memory page snapshot and an action/mutation log (`CDP.md:149-198`).

**WebDriver and BiDi** [read] (`docs/WEBDRIVER.md`, `cdp_front.blood:108,957-960`): Selenium over WebDriver classic, BiDi for Selenium and Puppeteer. `--max-sessions` default 16.

**MCP** [read] (`docs/MCP.md`): stdio or Streamable HTTP at `/mcp`. Tools capability only (no resources, prompts, tasks, sampling). Tool list: `goto, tree, elements, click, fill, wait, markdown, html, links, structured_data, extract, evaluate, search` and others (`apps/web/content/docs/mcp-tools.mdx`). 64 browser contexts on HTTP with 15 min idle expiry, 256 tool calls per second, 16 page processes per context, 128 total (`MCP.md:98-103`). Secrets by name with exact-origin grants (`MCP.md:78-97`).

**Other** [read]: CLI (`html, markdown, links, extract, eval, screenshot, pdf`), `-j N` batch with ordered output, `agent` (local LLM via llama.cpp/Ollama), saved scripts (`docs/AGENT.md`, `apps/web/content/docs/saved-scripts.mdx`).

**Job/queue/retry/priority/backpressure/session/proxy-rotation concepts** [read]
| Concept | Present? | Evidence |
|---|---|---|
| Job object | Yes, as a one-shot render request. No job id besides `X-Request-Id`. No job status endpoint, no result store, no webhook | `job.blood:35-120`; `http-api.mdx` |
| Queue | In-memory FIFO per service process only. Not durable. No fairness between callers | `serve.blood:66-84` |
| Priority | No | `Client`/`Job` have no priority field |
| Retry / backoff for jobs | No. Only worker-spawn backoff and a one-shot shorter retry in the agent for a context-size refusal | `pool.blood:172-178`; `docs/AGENT.md:185` |
| Backpressure | Yes, admission only: `429 + Retry-After: 1`, `503` on buffer exhaustion, `/ready` 503. Client must retry | `serve.blood:135,231-234`; `limits.mdx:24-25` |
| Session | Cookie jar + HTTP cache by caller-chosen name, 64 max, 15 min. DOM is never kept. One request at a time | `serve_session.blood`; `sessions.mdx` |
| Browser contexts and tabs | Via CDP/WebDriver/MCP, per-client | `CDP.md:20-21` |
| Proxy | Per-job `proxy` (`http/https/socks5/socks5h`) and `no_proxy`. No proxy pool, no rotation, no health check | `proxies.mdx:19-41`; `job.blood:113-117` |
| Crawl-level API (frontier, dedupe, depth, robots, sitemap, per-domain rate limit) | No. `links` returns URLs with an `internal` flag; following them is the caller's job. The "crawl" in the benchmark is a client script run one URL at a time | `scraping.mdx` (links section); `BENCHMARKS.md:16-31`; grep for `robots/sitemap/rate/priority` found no feature |
| Cancel | Client disconnect cancels the job and kills the worker | `serve.blood:105-111` |
| Idempotency, dedupe | No | none found |
| Scheduling, cron | No | none found |
| Multi-node | No. The one cluster-like script, `tools/fleet`, shards the project's own conformance tests over SSH hosts. It is not a job fleet | `BB/tools/fleet:1-4,38-60` |

---

## 5. Findings: memory and speed claims

**What the project claims** [read] (`README.md:76-88`; `docs/BENCHMARKS.md`)
- Memory to crawl 933 pages: 29 MB vs 1,011 MB (README) / 27.9 MiB PSS vs 964 MiB (`BENCHMARKS.md:31`).
- Crawl time: 3.8 s vs 14.5 s, CPU 1.3 s vs 21.2 s.
- 100 Puppeteer runs: 0.58 s vs 4.4 s.
- Launch to picture, small page: 20 ms vs 144 ms; 16.5 MiB vs 187 MiB PSS.
- Warm: 501 pictures/s vs 55 (16 at once); 1,506 markdown/s vs 66.
- Real pages: "about twice as fast" (HTML 8.6 vs 4.67 pages/s; markdown scripts-on 22.9 vs 10.7). Scripts off: 334 vs 35.7 pages/s (9.4x).
- Peak memory on real pages, 8 at a time: 1.9 GB vs 2.8 GB (scripts on, markdown) and 2.1 GB vs 2.7 GB (HTML). That is 1.2-1.5x, not 30x.
- Generated corpus: median cold peak 6-11 MiB vs shell 91 MiB. Blood at most 127.9 MiB peak (`bench/memory/README.md`, "Generated baseline").
- README caveat: "The gap is biggest on light pages. On heavy sites it shrinks, and Chrome wins some" (`README.md:88`).

**What is measured, and how** [read]
- Baseline is `chrome-headless-shell` 151.0.7922.108, not full Chrome, not Chromium with a GPU.
- Linux x86-64, AMD EPYC, 8 or 16 cores. Isolated transient systemd unit, cgroup v2, `memory.peak` reset per cell. PSS/RSS from `smaps_rollup` walks at about 5 ms. Runs with more than 1% steal or non-benchmark load are rejected and repeated (`BENCHMARKS.md:12-14,102-137`).
- The crawl and the Puppeteer script are the public Lightpanda demo, "unchanged"; the crawl is "one at a time" (`BENCHMARKS.md:19-29`).
- Warm tests: one Blood service with 8 workers against one Chrome process with a new context per request (`BENCHMARKS.md:181-191`).
- Real-page tables use 240 recorded live pages replayed offline, 8 at a time. The recordings are not in the repo, so those two tables cannot be reproduced from it (`BENCHMARKS.md:40-42`) [read].
- 8 of the 40 own-lab pages are excluded because Blood's picture at `load` differs from Chrome's; "six framework apps and a page that fetches data draw a moment later in ours" (`BENCHMARKS.md:84-88`).
- Markdown comparison is not like for like: Blood makes Markdown natively; Chromium only hands over HTML plus an in-page Turndown conversion (`BENCHMARKS.md:46-47,89`).
- No JIT. JS is a bytecode register-machine interpreter (`ARCHITECTURE.md:198`; `MAC.md:29`). Speed on script-heavy sites is therefore limited, and the tables show the lead falling to about 2x when scripts run [inferred from the tables].
- Benchmarks were produced by the project's own scripts (`bench/*`). I did not re-run them. All numbers are [read, unverified by me].

**Where Blood Browser loses or is incomplete** [read]
- `SUPPORT.md:22-29` ("Not yet"): not exactly like Chrome in layout or detail; not all WebDriver; hosted model providers tested with local responses only; traces and function-level (not block) coverage; no audio or video decode; **"Stealth. Pages that block automated browsers will block this one."**; no audit; long WebGL draws limited to 1.2 s then 350 ms and reported as `OUT_OF_MEMORY`.
- Conformance (26 Dec 2026, `CONFORMANCE.md:10-15`): WPT testharness 71.0%, WPT reftests 66.6%, WPT crash 100%, test262 99.4%. Automation: Playwright page 99.8%, Playwright library over CDP 96.9%, Puppeteer over CDP 97.8%, Puppeteer over own BiDi 90.2%, Selenium 97.5%, chromedp 93.3% (`CONFORMANCE.md:47-63`). Denominator is the tests Chrome passes.
- Not supported: WebRTC, WebTransport, prerendering, installed web apps, DevTools windows, cross-site frame targets (`CDP.md:127`); vision deficiencies, sensors, idle state (`CDP.md:126`).

**Fidelity gaps that matter for scraping** [read unless marked]
1. User agent says `Chrome/151.0.0.0 ... blood-browser/0.1`; client hints name only Blood; no `window.chrome` ("We don't imitate Chrome beyond that") (`ARCHITECTURE.md:192`). `Browser.getVersion` over CDP says `Chrome/151` (`CDP.md:128`).
2. `navigator.webdriver` is true when a program controls the page (`pkg/engine/web/win_global.blood:139-140`).
3. TLS stack is Blood's own (`tls`, `tls12`, own HTTP including HTTP/2), unaudited (`netio/package.blood`; `SUPPORT.md:28`). I found no JA3/JA4 matching or TLS impersonation code or docs [read by grep]. The TLS fingerprint is therefore expected to differ from Chrome's [inferred].
4. Canvas, WebGL (software renderer, time-limited), fonts (system font files, no CoreText on macOS, default grayscale text AA) (`SUPPORT.md:29`; `PORTABILITY.md:40-46`; `job.blood:64`). Pixel or font fingerprints will differ from Chrome [inferred].
5. Locale is deterministic (`en-US`, UTC) not sampled from the host (`PORTABILITY.md:35-37`); named time zones need host zoneinfo (`http-api.mdx:89`).
6. No audio or video decode ("`canPlayType` answers as Chrome does ... `play()` is rejected") (`SUPPORT.md:33`). Sites that probe media will see a stub.
7. JS coverage: test262 99.4%, but with 632 failures, mostly Atomics (238), Temporal (176+112) (`CONFORMANCE.md:36`). Web platform: 71% of selected WPT testharness files (`CONFORMANCE.md:12`).
8. Many framework SPAs draw slightly later than Chrome (BENCHMARKS exclusions above). Wait strategy defaults to `settled` (`http-api.mdx:98`).
9. Captcha and login flows: agent docs say "No real accounts, one-time codes or CAPTCHAs" were tested (`AGENT.md:23`).

---

## 6. Findings: platform limits

[read] unless marked.
- **Linux**: x64 with AVX2, or Arm64 with Armv8.2 dot-product; glibc 2.28+ (Ubuntu 20.04, Debian 10, RHEL 8, AL2023) (`README.md:64`). Full feature set. Only Linux has: `PDEATHSIG`, `NO_NEW_PRIVS`, `RLIMIT_DATA` backstop, memfd/splice response relay, CPU-stall sampling for elastic growth, and the fork launcher (`worker.blood:208-215`; `pool.blood:274`; `serve_pressure.blood:13-21,47`; `cdp_launcher.blood:1,118`).
- **macOS**: Apple silicon, macOS 15+. No Intel Mac program (use Docker) (`packaging/MAC.md:3`). Pool works, with RSS from `proc_pidinfo`. No parent-death kill, no `RLIMIT_DATA`, no CPU-stall sampling, no fork launcher. Ad-hoc signed only, no notarization yet (`MAC.md:16-30`). A large `send` on a Unix socket can block on macOS despite `MSG_DONTWAIT`, so the parent socket is set non-blocking (`pool.blood:129-133`).
- **Windows x64**: Experimental CLI only. AVX2 / x86-64-v3 required. "Multiple URLs run sequentially. Each invocation shares a process, so a crash ends the batch. Only open trusted pages. The service, agent, saved scripts, MCP, CDP and WebDriver still need Unix worker support." Use WSL or Docker for servers. Uses the system DNS resolver, and a slow lookup can block the I/O thread (`docs/WINDOWS.md:15,37`). Windows frame/`native_depth` is smaller (92 vs 640) (`render.blood:146`).
- **Unix-only pool**: yes. Pool code uses `posix_spawn`, `unix_pair`, `waitpid`, `kill`, `epoll`/`kqueue` (`package.blood:7`).
- **Build**: pinned Blood toolchain 0.0.21 (`CONFORMANCE.md:96`); Docker source build needs about 20 GB RAM (`server.mdx:59-60`). Release binary 26.4-26.9 MB (`BENCHMARKS.md:95-98`).
- **Container**: needs 1 GB memory or more; compose default limit 4 GB (`server.mdx:54-55`).
- **Concurrency defaults**: `min(8, CPUs)` workers. Each worker is a full process, and each has main plus I/O threads (`ARCHITECTURE.md:22-26`).

---

## 7. What a layer above could reuse, and what it would have to work around (facts only)

**Reusable as is** [read]
- A stateless render endpoint with deterministic knobs: `POST /v1/render` with `clock_ms`, `seed`, `timezone`, `viewport`, `actions`, `cookies`, `headers`, `proxy`, `block`, `wait_*` (`http-api.mdx:40-99`). One request equals one job. Output is bytes plus a JSON envelope.
- Failure taxonomy with stable error codes and HTTP mapping, including worker-level kinds (`timeout`, `too_large`, `internal`, `blocked`) (`errors.mdx:25-56`).
- Admission signals: `429 + Retry-After: 1`, `/ready`, queue and worker gauges on `/metrics`.
- Per-job process-level kill guarantees on timeout, memory and cancel (client disconnect).
- Session affinity key (`session`) for cookies and connection reuse, with single-flight (409).
- CDP/WebDriver/MCP front end for stateful multi-step work, with own cleanup protocol.
- `--process-per-page` (CDP) and `--max-pages 1` (service) as opt-ins for fresh process per job [read for CDP flag; the `--max-pages 1` effect is [inferred] from `recycle`: `pages >= max_pages` after the first job].
- The `Pool` code is generic over a `Job`/`Output` frame protocol: spawn, deadline, memory sample, reap, backoff (`pool.blood`). It is not packaged as a library. It lives in the `app` package with the `Job` type [read].
- Operational hardening files to copy as a reference: systemd unit, compose file (`packaging/`, `compose.yaml`).
- Test tooling for worker robustness (`tests/robust/`) as a pattern.

**What it would have to work around** [read or inferred as marked]
- No durability. The queue, sessions and in-flight state are in service memory. Restart or crash loses them. SIGTERM drains for 10 s only (`server.mdx:126-127`).
- No job identity beyond the per-request `X-Request-Id`. No result storage, no polling, no callback. The HTTP connection must stay open for the whole job (queue + render), up to 3,600 s max, 30 s default.
- No retry, no priority, no per-tenant fairness, no rate limit per target host, no dedupe. A crashed worker gives the caller a 500; a layer above must decide whether the failure is safe to retry [inferred: the service does not tell the caller whether a side effect (form submit via `actions`) happened].
- Side-effecting actions: `actions` can click and submit forms. A killed or timed-out job gives no record of which action ran (`job.blood:21-33`) [inferred].
- Cancel = disconnect. There is no cancel by id.
- One service process is one failure domain and one machine. No sharding, no leader, no cluster membership. Capacity discovery is `/metrics` gauges only.
- Sessions hold cookies and HTTP cache only, not DOM. A multi-step flow either uses `actions` in one job or CDP with a held tab. CDP pages are not durable either: a crashed target stays dead (`CDP.md:113`). `Blood.checkpoint` is in-memory, single document, not persisted (`CDP.md:186-198`).
- Isolation is process-level only. A multi-tenant layer must add its own boundary (container, VM, user, network namespace) per tenant or trust domain, because SECURITY.md says workers are not a sandbox and the same worker process serves up to 200 jobs (path A) or up to 64 groups (path B) in sequence.
- Proxy handling is per job and static. Rotation, health and ban detection are not in the browser. With a token set, per-job proxies are refused unless `--allow-private-networks` is set (`serve_config.blood:98-105`; `proxies.mdx:41`). So a gateway that rotates proxies needs the server in the "private networks allowed" mode or needs the operator to put a proxy in front [read; consequence is inferred].
- Memory limits are enforced by sampling. A burst (for example, a huge screenshot) can use more than `--memory-mb` for tens of milliseconds [inferred; `limits.mdx:28-29`].
- Observability: stderr JSON line per request, no trace IDs inside the worker, no histogram, no per-worker labels in metrics.
- CDP mode has no queue and no memory supervision. A gateway that wants admission control for CDP sessions has to count targets and processes itself.
- Platform gaps: pool and service are Unix only. A Windows host would need WSL or a container.
- Anti-bot: the project states it does not offer stealth. A layer above cannot add fingerprint fidelity from outside the browser, except via headers, UA, proxy and cookies.
- API stability: the project is pre-alpha, 0.1.1, "Only the latest release gets fixes" (`SECURITY.md:28`), and the development repository is not public (`BENCHMARKS.md:6-7`; the public history I have is one shallow commit).

---

## Gaps and unknowns

- I did not run anything. All benchmark, conformance and robustness numbers are the project's claims. [unverified]
- I did not read the Blood compiler or standard library. I cannot confirm that the `caps: []` declaration prevents a package from using `Sys` FFI or raw syscalls. The `app` package uses an FFI symbol list, which suggests FFI is gated by the package manifest, but I did not confirm that [unverified].
- I did not read `pkg/netio` (the I/O thread) beyond its manifest. DNS, TLS, redirect, private-address and proxy policy enforcement is claimed in docs but not verified by me.
- I did not read the full `tests/` tree. I read only the README of `tests/robust` and spot-checked `soak.py`/`endurance.py` for zombie checks.
- I did not trace how the CDP front's `Target.createTarget` is bounded. I only found the explicit caps listed in section 1.2. There may be other limits.
- I did not check what happens if the CDP front or the HTTP supervisor itself traps (Blood panic): whether `defer` blocks run and whether children are reaped. On Linux, `PDEATHSIG` should cover children [inferred].
- I did not read `docs/WEBDRIVER.md` (366 lines) in detail, or `docs/actions.md`, `docs/AGENT.md`, `docs/unicode.md`.
- Whether `blood-lang.org` (linked in the README) is the same project as `github.com/anomalyco/blood` was not checked in this task. The README names Blood 0.0.21 as the pinned toolchain.
- The doc `ARCHITECTURE.md:9` says "Starting one takes a few milliseconds". I found a 20 ms end-to-end number but no isolated process-spawn timing.
- Idle behavior of macOS workers when the supervisor is SIGKILLed during a script was not tested.

## Risks (for anyone building on this)

1. **Isolation risk.** The vendor says workers are not a sandbox and gives no seccomp, namespace or Landlock profile. A page or font or image parser bug (the code is new and unaudited) would run with the service's rights. The page thread and the I/O thread (sockets, files, TLS keys material) share one process [read].
2. **Cross-job residue.** The pooled worker serves up to 200 jobs (HTTP) or 64 groups (CDP) with no process-level erase, and the allocator may keep old memory resident [read].
3. **Pre-alpha maturity.** Version 0.1.1; only the latest release gets fixes; private development repo; public history is squashed. API and flag churn is likely.
4. **No durability or exactly-once.** All state is in memory, a crash during a side-effecting action leaves an unknown outcome.
5. **Fingerprint and anti-bot weakness.** Stated openly. A scraping product aimed at protected sites cannot rely on this engine alone.
6. **Speed claims narrow in practice.** The big ratios come from small or static pages and replayed offline recordings. Real script-heavy pages show about 2x speed and 1.2-1.5x memory. There is no JIT.
7. **Platform split.** Several safety features are Linux only (parent-death kill, data rlimit, stall-based growth, fork launcher). macOS has weaker guarantees. Windows has no service.
8. **Monitoring gaps.** Crash causes reach callers only as short strings. No stored crash dumps (core is off by design).
9. **Reaping by polling.** No `SIGCHLD`. Under heavy churn the supervisor depends on its own loop cadence (5 ms when dead pids are pending) for reaping [read].
10. **Unbounded process count in CDP.** Except in MCP and WebDriver modes, a client can open targets without a process cap [inferred].

## Open questions

1. How strong is the compiler-enforced capability model in practice? Can a package with `caps: []` call FFI, `unsafe` or inline assembly? Does the manifest FFI list in `pkg/app` mean only that package can call libc?
2. Does the project plan seccomp, namespaces or Landlock for page processes, or does it intend to leave this to the container? (`ROADMAP.md` does not mention it.)
3. Why does path A allow 200 pages per worker while path B allows 64 with a strict baseline check? Is there an upstream measurement of residue between jobs?
4. What is the outcome of a hang inside native code (for example, huge layout, image decode, regex) under plain CDP, where no supervisor deadline applies?
5. What is the cost of `exec` per page on Linux and macOS in isolation, and what would the numbers be with `--process-per-page` and `--max-pages 1`? The headline 20 ms is for a one-shot CLI.
6. Can the `Pool` and the `Job`/`Output` frame protocol be used as a library by another Blood program, or only through the HTTP/CDP/MCP surface?
7. How does the service behave under many concurrent sessions with the same `session` name from different callers (409 only)? Is there any per-caller identity besides the one bearer token?
8. What happens to in-flight `actions` that submit a form when the supervisor kills the worker at the deadline? Is there any idempotency token concept at the browser layer?
9. How do the project's `-j` batch (path C) and the service differ in recycle and failure policy for a crawl that must survive a crash mid-batch? (Path C aborts the batch after 3 failed spawns, `cli_many.blood:19-20`.)
10. Is the private development repository's pool code the same as the public snapshot? The benchmark file says revisions in raw data are from a non-public repo (`BENCHMARKS.md:6-7`).
