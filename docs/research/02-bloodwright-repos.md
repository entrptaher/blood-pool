# Research 02: the four "bloodwright" repositories

Scope: research only. No design, no product code. Date of research: 2026-12-28.
Evidence marks: `[read]` = read in a file or in a `gh api` answer. `[inferred]` = my conclusion from what I read. `[unverified]` = not checked, or cannot be checked from a read-only clone.

Clones (read-only, untrusted, no code was run):
`S=<research-cache>/repos`
Paths below are relative to `$S/<owner>_bloodwright/` unless they start with `gh api`.

"Four repos" in the task: three are bloodwright repos (`collective-sw`, `Thimorrow`, `raihankhan-rk`). The fourth is `context-dot-dev/blood-browser`. It is a separate project and is a browser, not a bloodwright. I only note how each bloodwright integrates with it. [read]

Short names used below: CSW = collective-sw, THI = Thimorrow, RKH = raihankhan-rk.

---

## 1. Comparison table

| Item | CSW `collective-sw/bloodwright` | THI `Thimorrow/bloodwright` | RKH `raihankhan-rk/bloodwright` |
|---|---|---|---|
| What it is | Native Blood library: Playwright-like API over CDP, plus a test runner (`bloodwright-test`) and a code recorder [read: README.md] | Native Blood driver + Blood test runner + MCP/agent server; Node hosts the TypeScript test bodies; Playwright compatibility client in JS [read: README.md, DECISIONS.md DEC-001] | JS/TS and Python adapters that launch a CDP browser and hand it to stock Playwright (or direct CDP). Blood part is a 171-line probe [read: README.md, driver/README.md] |
| Blood lines / files | 64,504 lines, 338 `.blood` files [read: `wc`] | 34,624 lines, 88 `.blood` files; plus 33,503 lines JS, 10,558 `.mjs`, 2,620 py, 2,511 ts [read: `wc`] | 171 lines, 2 `.blood` files; 2,910 JS, 1,602 `.mjs`, 1,439 py, 224 ts [read: `wc`] |
| Browsers | Chrome / chrome-headless-shell; Blood Browser as a "channel". Firefox and WebKit out of scope [read: README.md] | Chromium, Firefox (Juggler), WebKit (Inspector) [read: browser.blood:121-141] | Any CDP browser; Blood Browser preferred when installed; Firefox/WebKit use stock Playwright [read: README.md] |
| Transport | WebSocket on loopback to a Chrome port (`http.WsConn`) [read: bloodwright/wire.blood] | Private pipes (fd 3 in, fd 4 out), no port, for Chromium; stdio pipes for Firefox/WebKit; optional loopback WebSocket bridge in Node [read: browser.blood:119-141, AGENT-PROTOCOL.md, client/cdp-transport.mjs per its row in AGENT-PROTOCOL.md] | Chromium: `--remote-debugging-pipe` from Node. Other engines (Blood Browser): loopback port [read: launcher.js:238-244] |
| Blood pin | 0.0.23, `toolchain` in `workspace.blood` and `package.blood` of users. PLAN.md was written on 0.0.22 [read] | 0.0.24 in `package.blood`, `runner/package.blood`, `api/package.blood`. PORT.md says tests ran on 0.0.23 [read] | 0.0.23 in `driver/blood.toml` and driver README; no `toolchain` field in `driver/package.blood` [read] |
| Platforms | macOS arm64 and Linux x64. Windows not supported [read: README.md] | macOS arm64, Linux x64 (CI: Chromium only), Windows x64 "experimental" [read: README.md, ci.yml] | Driver: Linux x86-64, needs Clang 16+. SDKs: Node 22.4+, Python 3.10+ [read: driver/README.md, README.md] |
| License | MIT [read] | Apache-2.0 (+ Playwright NOTICE) [read] | Apache-2.0 [read] |
| Created / last push (GitHub) | 2026-12-25 / 2026-12-27 [read: gh api] | 2026-12-25 / 2026-12-27 [read: gh api] | 2026-12-26 / 2026-12-28 [read: gh api] |
| Commits, contributors | 196 commits, 1 contributor (`danielpang`) [read: gh api] | 87 commits, 1 contributor (`Thimorrow`) [read: gh api] | 22 commits, 1 contributor; a commit is co-authored by "Devin AI" [read: gh api, git log] |
| Stars / forks / open issues | 2 / 0 / 1 [read: gh api] | 74 / 1 / 42 [read: gh api] | 121 / 2 / 0 [read: gh api] |
| Releases | v0.1.0 (12-26), v0.1.1 (12-27) [read] | v0.1.2 (12-27), npm `bloodwright` [read] | 0.1.0-alpha.2, alpha.3 (12-28), npm `bloodwright-core`, PyPI `bloodwright` [read] |
| CI | Linux jobs: check/lint/unit, Chrome tests with `BLOOD_JOBS=2`, tool checks. Recent runs green [read: ci.yml, `gh run list`] | Linux job: gitleaks, check/lint/test of driver, runner, api, npm package. Last `main` run failed once (Windows release merge), next runs passed [read: ci.yml, `gh run list`] | CI is secret scan, link check, JS tests, Python tests, parity eval, benchmark smoke. It does not build or run the Blood driver [read: ci.yml job names] |
| Blood test count | 1,147 `test "..."` blocks [read: grep]. Older docs: 125 unit + 85 Chrome [read: VERIFY-PLAN.md section 2] | 134 `test "..."` blocks; PORT.md also claims 572 client tests and large conformance runs [read] | 2 `test "..."` blocks [read: grep] |
| Fork of another? | No. `fork:false`, no parent [read: gh api] | No [read: gh api] | No [read: gh api] |
| Blood Browser | First-class: `LaunchOptions{channel:"blood-browser"}`, own flag set, CI job; about 415 of 474 Chrome tests pass in it [read: docs/guides/blood-browser.md, launch.blood] | No integration found. Only a temp-dir prefix contains "blood-browser" [read: grep] | Preferred automatically, via loopback port; docs say workers are not a sandbox [read: README.md, SECURITY.md] |
| Reusable as a Blood dependency? | Yes: installable by Git tag `v0.1.1` with `path: "bloodwright"` [read: README.md] | No library package: the root package has `entry: "playwright.main"` and no workspace/lock file. [read: package.blood]. Whether another package can import its modules: [unverified] | No: the Blood driver is a CLI probe with `entry` and no public API [read: driver/package.blood] |

### Relationship between the four
- Independent projects with the same name. None is a GitHub fork. CSW and THI were created on the same day (2026-12-25). RKH one day later. [read: gh api] [inferred: parallel naming collision, not a fork chain]
- RKH docs warn about the collision: "the unscoped `bloodwright` package on npm is a different project" (use `bloodwright-core`). [read: docs/AGENTS.md]
- THI publishes npm `bloodwright` [read: tools/npm/pack.mjs:67]. [inferred: this is the package RKH warns about]
- CSW does not mention THI or RKH. THI does not mention the other two. [read: grep of the READMEs]
- RKH's author-written architecture says a future "native Blood driver" will replace stock Playwright. THI already is such a driver, but RKH does not mention it. [read: docs/ARCHITECTURE.md] [inferred: RKH is unaware of THI or does not use it]
- Development style: CSW has 196 commits in about 3 days from one author, with branch names such as `feat/project-thread-4jnhw0` [read: gh run list]. [inferred: heavy agent-assisted work]. RKH shows a Devin co-author [read]. This is a maturity signal about speed, not about stability.

---

## 2. Findings (evidence)

### 2.1 CSW: native library, WebSocket, watchdog

Architecture [read: PLAN.md section 4, bloodwright/wire.blood, browser.blood]
- Layers: `Wire` (raw text frames) -> `Browser` (command ids, event buffer, clock) -> typed CDP functions in `cdp_*.blood` -> `Page`/`Locator`.
- Only `launch.blood` names `std.sys.Process`. Only `wire.blood` names `http`. A script, `tools/check-cdp-strings.sh`, fails if a CDP method string appears outside `cdp*.blood`. [read]
- Handles are plain values; all mutable state is in the layers. [read: PLAN.md section 4]
- Design limit stated on purpose: "Left out on purpose: threads or a reactor, parallel commands, two browsers in one `provide`" [read: PLAN.md:438]. Risk 8: "Single thread. Events are read only during calls." [read: PLAN.md:546]. I found no use of `std.tasks`, `Tasks` or threads in `bloodwright/*.blood`. [read: grep]
- It depends on Blood's `http` package for the WebSocket, so users must grant `.Fs .Process .Scheduler` to `http` plus three extra `Grant` lines. [read: README.md, PLAN.md 2.6]
- WebSocket message cap raised to 256 MiB for screenshots. [read: wire.blood `MAX_MESSAGE_BYTES`]

Browser launch [read: bloodwright/launch.blood]
- Chrome flags include `--remote-debugging-address=127.0.0.1 --remote-debugging-port=0 --user-data-dir=<temp> --no-first-run --use-mock-keychain --password-store=basic --disable-background-networking --disable-component-update --no-startup-window --headless=new`. No `--no-sandbox` is added by the library. A user can pass it in `args`. [read: launch.blood:273-296; PLAN.md section 7]
- Chrome path: `LaunchOptions.executable`, then `$BLOODWRIGHT_CHROME`, then a list of names found through `/bin/sh`. It never downloads a browser. [read: launch.blood find_chrome]
- Maturity: leak check, soak, bench budgets, and a "CDP strings in one file" check exist as scripts. I did not run them. [read: tools/*; unverified: results]

### 2.2 THI: native driver over pipes, Node host for TS tests, worker pool

Architecture [read: ARCHITECTURE-style table in AGENT-PROTOCOL.md; README.md; runner/README.md (German)]
- "The executable built from main.blood owns one browser. The connection is a private pair of pipes. There is no public debug port." [read: AGENT-PROTOCOL.md "Architecture"]
- Layers: `pw` script -> Blood runner (discovery, attempts, timeout, reports) -> Node spec host (loads user TS) -> JS compatibility client -> Blood driver (stdio JSON) -> browser (CDP / Juggler / WebKit Inspector). [read]
- Agent interface: `./pw agent chromium` (JSON lines) and `./pw mcp chromium` (MCP over stdio). Batches of up to 32 ordered actions, delta observations, 1 MiB per line input limit. [read: AGENT-PROTOCOL.md]
- Documentation language is mixed: README and AGENT-PROTOCOL are English, `runner/README.md`, `PORT.md` and `README.de.md` are German. [read]
- Compatibility claims are partial and measured against a pinned Playwright commit; 549 upstream spec files discovered, 279 run in full; six unexpected results are open. [read: PORT.md; README.md]
- Open backlog is large: 42 open issues, including "CI parity in 0.1.2: invalid numeric values pass, fill times out at 3s, JSON drops spec errors" and "Restrict CLI exports to owner-only access". [read: gh api issues]

Browser launch [read: browser.blood:119-141]
- Chromium: `/bin/sh -c 'unset BLOOD_BROWSER_SETUP; exec "$@" 3<&0 4>&1 </dev/null >/dev/null' chromium <exe> --remote-debugging-pipe --headless ... --user-data-dir=<TempDir>`. The `exec` replaces the shell, so no watchdog process exists. [read]
- Firefox: `-juggler-pipe -headless -profile <dir>`. WebKit: `--inspector-pipe --headless`. [read]
- Big list of Chromium flags copied from Playwright 1.66.1 behavior. [read]

### 2.3 RKH: adapter, tiny Blood probe

- JS/TS and Python adapters. The README states the cost honestly: "If you already use stock Playwright with Chrome ... stick with stock Playwright"; the adapter is "6-26% slower" than stock Playwright on Chrome; direct CDP is faster. [read: README.md "Where Bloodwright loses"]
- The large "8.7x faster / 5.4x lower RAM" number comes from pairing with Blood Browser, not from Blood code in this repo. [read: README.md]
- The Blood driver is a `probe` command: find a browser, create a private profile (mode 0700), launch with `--remote-debugging-port=0`, read `DevToolsActivePort`, GET `/json/version`, abort the process group, delete the profile. [read: driver/src/main.blood] It "is not used by the JS/Python SDKs or the Phase 4 benchmarks". [read: driver/README.md]
- Extras: a stateful CLI/MCP daemon on a Unix socket with `daemon.json` metadata and a 15-minute idle timeout (in-process state, no durable store found). [read: daemon.js:97-120]
- Blood driver tests: 2. CI does not build it. [read]

### 2.4 Blood Browser integration (one line each)
- CSW: starts `blood-browser serve --cdp` with its own flag set and a loopback-only `--host` check; refuses `--token` and non-loopback `--host` in args. [read: launch.blood `blood_browser_flags`, `check_blood_browser`]
- THI: none. [read]
- RKH: auto-discovery order puts `blood-browser` first; connects by port. [read: driver main.blood discover(), launcher.js:100]

---

## 2.5 Process lifecycle: start and stop of browsers (question 2)

| Item | CSW | THI | RKH |
|---|---|---|---|
| Start | `/bin/sh` WATCHDOG script runs Chrome, holds our stdin pipe via fd 3, reads it with `cat <&3` [read: launch.blood:82-110] | `sh -c 'exec "$@" 3<&0 4>&1'` then Chromium; pipes are the only link [read: browser.blood:121] | Node `spawn(..., detached: true)` with `--remote-debugging-pipe` for Chromium; port for others [read: launcher.js:238-247] |
| Normal stop | `close_stdin`, wait up to 5 s, then `IoChild.abort` (kills process group) [read: launch.blood:158-165] | Sends `Browser.close`, waits 8 s, `defer process.abort()` as fallback, removes profile and downloads in `defer`s [read: browser.blood:222-246] | SIGTERM, wait 4 s, SIGKILL on the process group, wait 4 s, then `rm -rf` profile in `finally` [read: launcher.js:271-283] |
| Parent crash, trap, `kill -9` | Watchdog sees stdin close, `kill`s Chrome, after 3 s `kill -9`, deletes the profile with 5 retries [read: WATCHDOG]. A leak-check script covers `ok`, `fail`, `trap`, `kill -9` and counts processes and profiles [read: tools/leak-check.sh]. Not run by me [unverified] | No watchdog. Relies on Chromium exiting when the pipe closes [inferred]. I found no test that kills the driver with `kill -9` [read: grep of `kill -9`, `orphan`, `SIGKILL` in tests]. A comment says a driver killed before the 8 s wait "leaves [files] behind" [read: client/driver.js close()] | Test "managed Chromium exits when its parent process is killed": parent gets SIGKILL, test polls `/proc/<pid>/stat` until Chromium is gone; Linux only, skipped elsewhere [read: launcher.test.js:200-217]. That test deletes the profile itself in `t.after`, so a killed parent leaves the temp profile [read: same lines] [inferred] |
| Shared browser | `tools/start-browser.sh` uses plain `nohup chrome ... &`, no watchdog; the user must call `tools/stop-browser.sh` or use `trap` [read: start-browser.sh header] | Browser reuse is per worker host (see 2.6). Lifetime tied to the worker Node host [read: runner/warm.blood header] | Daemon keeps sessions in a Unix socket server; idle timeout stops it [read: daemon.js] |
| Zombie / crash handling | Per page: `Inspector.targetCrashed` becomes error "the page crashed". Lost connection becomes `Error.Closed` [read: cdp_events.blood:77, browser.blood:435, error enum]. Relaunch of a crashed browser: none found [unverified: absence by grep] | DEC-002: "A crashed worker must never silently pass a test" [read: DECISIONS.md]. A failed worker host is replaced [read: main.blood:782] | Not found [unverified] |
| Windows | Not supported | Uses a Node pipe adapter `client/windows-pipe.mjs` [read: browser.blood:106-111] | Detached/group logic is skipped on Windows [read: launcher.js:211] |

Key conflict between the repos [read both]:
- CSW PLAN.md 2.1: pipe transport "answered `Browser.getVersion` but Chrome outlived its parent and ignored SIGTERM [T]; cause not investigated". Tested on macOS with Chrome for Testing 158. [read]
- RKH launcher.js:237: "Chromium exits when this pipe closes, so it cannot outlive a killed or crashed parent", with a Linux-only test. [read]
- THI relies on the same pipe behavior with no dedicated test. [read]
- [inferred] The behavior may depend on OS (macOS vs Linux), Chrome build (full vs headless-shell), or how fd 3/4 are inherited. No repo proves it for all cases. [unverified]

Rule of thumb from the data: only CSW has a design that is independent of Chrome's own pipe behavior. It costs a `/bin/sh` process per browser and does not work on Windows. [read: PLAN.md risk 6, decision 3]

### 2.6 Concurrency, retries, shards, reuse (question 3)

CSW [read]
- `runner/queue.blood` header: "`blood test` runs what one call names side by side, and in an order of its own. So what must run in order goes into calls that follow one another." So the runner makes ordered rounds of `blood test` calls. [read: queue.blood:1-4]
- Parallelism is `BLOOD_JOBS=<workers>`, set in the environment of each `blood test` call. [read: run.blood:664]
- Retries: a failed test is placed in a later round; `Line.retry` counts attempts; "first tries go first". Serial groups, repeat-each, shard `N/M`, projects, `maxFailures`. [read: queue.blood, docs/guides/test-runner.md, args.blood]
- Browser reuse: `--shared-browser` / `sharedBrowser` starts one headless browser with `tools/start-browser.sh` and exports `BLOODWRIGHT_ENDPOINT`; each test makes a new context. Without it, each test starts its own browser (README: 175 browsers). [read: run.blood:284, 350-364; README.md:553]
- Isolation unit: browser context (own cookies/storage). [read: README.md]
- Worker discard on failure: none of its own. A failed test lives in a `blood test` child process that ends. [inferred from queue.blood design]
- Queue? No job queue. `queue.blood` is a test-ordering queue. No frontier, dedupe, priority, rate limit, proxy/session rotation, autoscale, persistence or resume. [read: grep for `queue`, `rate`, `rotation`, `resume` in README, docs, runner; only a static `proxy` option for browser launch exists]
- Within one process the library is single-threaded [read: PLAN.md:438, 546].

THI [read]
- In-process pool: `std.tasks.for_n_bounded(groups.len(), options.workers)`, provided by `std.tasks.PoolTasks`. [read: runner/main.blood:781, 1033-1036]
- Workers are Node "hosts" scoped "to one spec file, one engine and one lane". "Do not retry on a failed host. Its page or module state may be invalid after a failure." [read: runner/warm.blood:3-5]
- Slot bookkeeping: `std.sync.Mutex<Vec<u64>>` of free slots and `Atomic` counters (`next_worker`, `failures`); "A slot stays with its lane when a failed host is replaced." [read: main.blood:775-790]
- Worker count defaults to half of the logical CPUs, range 1 to 16; `--isolate-tests` gives a new process per attempt; "A failed worker is discarded before retrying." [read: README.md, CHANGELOG 0.1.2, runner/README.md]
- Browser reuse: browser and JS module live across tests of one worker; each test gets a new context. [read: README.md]
- Retries, `--shard N/M`, `maxFailures`, `--fail-fast`, `--last-failed` (state file `.blood-last-run.json`), project dependencies and teardown. [read: runner/README.md, main.blood:34, last_run.blood]
- Queue or crawler features: none. `.blood-last-run.json` is a file with the last test run, not a work queue. [read]
- Benchmarks (own claim): 6-test suite, 1 worker: 633 ms with browser reuse vs 1,134 ms Playwright; 2 workers: 629 vs 925 ms. [read: README.md] [unverified: reproduced]

RKH [read]
- No concurrency code in Blood. Playwright Test import swap (`bloodwright-core/test`) keeps the stock Playwright runner. [read: README.md "What's new"]
- Daemon holds named sessions in memory. No queue, retries (beyond Playwright's), or persistence found. [read: daemon.js, grep]

Summary for question 3: all three are test runners or drivers. None has a request frontier, dedupe, priorities, per-domain rate limits, proxy rotation (static launch proxy only), session pools, autoscaling, persistence/resume, or durable workflow state. [read: grep across all three for these terms found no implementation]

### 2.7 Testability: CSW `Wire` service with fake layer and virtual time (question 4)

Service and canned frames [read: bloodwright/wire.blood:10-36]

```blood
pub service Wire {
    fn send(frame: str) fails { Error }
    /// The next frame, or `None` once `deadline_ns` (on `std.sys.Clock.now`) has passed.
    fn recv(deadline_ns: u64) -> Option<str> fails { Error }
    fn owns_browser() -> bool { false }
    ...
}
pub struct Canned { pub method: str, pub events: Vec<str>, pub result: str }
pub service Wire.FakeControl { fn sent() -> Vec<str> }
```

Fake layer with state in a shared mutex cell and `defer` release [read: wire.blood:73-95]

```blood
pub layer Wire.Fake(move script: Vec<Canned>): Wire, Wire.FakeControl needs { std.sys.Clock } {
    let cell: std.sync.Shared<std.sync.Mutex<FakeWire>> = fake_wire(move script)
    defer free_fake_wire(move cell)
    fn send(frame: str) { std.sync.Shared.with_mutex(cell) { mut w => fake_send(mut w, frame) } }
    fn recv(deadline_ns: u64) -> Option<str> {
        let next = std.sync.Shared.with_mutex(cell) { mut w => fake_next(mut w) }
        if next.is_none() {
            let now = std.sys.Clock.now()
            if deadline_ns > now { std.sys.Clock.sleep(std.time.nanos(deadline_ns - now)) }
        }
        next
    }
    ...
}
```

Live layers have the same shape: `Wire.Launch`, `Wire.Connect`, `Wire.Auto`. Each starts with a `let cell = ...`, then `defer stop(move cell)`, then `fn send` / `fn recv` through `with_mutex`. [read: wire.blood:172-297]

Test using fake layer and virtual time [read: bloodwright/wire_tests.blood:1-13]

```blood
@tag("unit")
test "a canned answer gives its events, then the reply with the sent id" {
    let script: Vec<Canned> = [Canned { method: "Page.enable", events: ["e1", "e2"], result: r#"{"ok":true}"# }]
    provide { std.sys.Clock.Test, Wire.Fake(move script) } {
        Wire.send(r#"{"id":41,"method":"Page.enable","params":{}}"#)?
        assert Wire.recv(0)? == .Some("e1")
        ...
    }
}
```

How the idiom works [read + inferred]
- A `service` is an interface. A `layer` is an implementation. `provide { ... }` installs layers for a block. `needs { ... }` declares what a function or layer may use. [read: usage throughout wire.blood]
- Virtual time: `std.sys.Clock.Test` replaces the real clock. The fake `recv` sleeps the test clock to the deadline, "so under `std.sys.Clock.Test` a timeout takes no real time". [read: wire.blood doc comment] PLAN.md 2.4: a 2-second timeout test ran in 66 ms. [read]
- Rule: `std.sys.Clock.Fixed` never advances, so wait loops hang. Use `Clock.Test`. [read: PLAN.md 2.9]
- Test tags: `@tag("unit")` (no browser) vs `@tag("chrome")`; CI runs `--skip-tag chrome` on a job without Chrome. [read: ci.yml]
- Stacked layers for tests: `Browser.Live` needs `Wire` and `Clock`; `Browser.InTest` and `Browser.Nowhere` are other layers of `Browser`; `Wire.Usual` is a no-argument layer for bundles. [read: browser.blood:88, testing.blood:72,112,136]
- Other Blood services faked the same way in other repos: THI's runner tests define their own `layer ScriptHost: std.sys.Process` and use `provide { std.sys.Process.Test, std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Stdio.Capture, std.tasks.PoolTasks }`. [read: runner/main_tests.blood:5, 42] This shows standard test layers exist for `Process`, `Fs` (`MemFs`), `Stdio` and `Tasks`. [inferred: from names in that provide list]
- Blood facts that CSW found the hard way [read: PLAN.md 2.9]: one error type per function if `try f()` must give a `Result`; a layer `let` step must be one direct helper call; never hold the mutex across I/O (re-entry traps); never put `?` after `with_mutex` in a layer op.

### 2.8 Sandboxing and untrusted pages (question 5)

| Item | CSW | THI | RKH |
|---|---|---|---|
| Security document | None at repo root. Section 7 of PLAN.md [read: file list] | `SECURITY.md`, 7 lines [read] | `SECURITY.md` [read] |
| Position | Loopback only; no DNS or TLS run (dial inside `provide { TlsRoots.Empty, http.LiteralLookup }`); mock keychain; temp profile deleted by watchdog [read: PLAN.md section 7] | "Run only trusted test files. Discovery imports their code before filtering. The driver has the filesystem and process access of its caller. Use a separate OS user or container for untrusted workloads." [read: SECURITY.md] | "Pre-alpha ... Use trusted content and synthetic data only; do not ... run it against untrusted websites or in production." Blood Browser "worker processes provide crash containment, not a security sandbox" [read: SECURITY.md] |
| Chrome sandbox | Never adds `--no-sandbox`; user may add it. Benchmarks ran "with its sandbox on" [read: PLAN.md 7; README.md:510] | Not added. Attach and launch args reject `--no-sandbox`, `--disable-setuid-sandbox`, `--disable-web-security` [read: attach.blood:459-461; client/attachment.js:32 comment] | Default sandbox on. `chromiumSandbox:false` adds `--no-sandbox`. Native probe has `--no-sandbox` only as an explicit flag [read: launcher.js:182, driver main.blood] |
| Debug port exposure | Port on 127.0.0.1; any local process that knows the port and the random browser id controls the browser; only pipes remove that [read: PLAN.md section 7] | No port by default. `launch({args:['--remote-debugging-port=PORT']})` opens one. `connectOverCDP` loopback with explicit port only [read: AGENT-PROTOCOL.md, SECURITY.md] | Port on 127.0.0.1 for non-pipe engines; host/port of discovery must match [read: SECURITY.md] |
| Process isolation of tasks | None beyond OS process per browser | Blood-side capabilities are "not an OS sandbox"; MCP mode blocks file URLs and arbitrary JS evaluation [read: AGENT-PROTOCOL.md] | Driver README: capability declarations "are not an OS sandbox" [read] |
| Blood capabilities | `caps` list per package: `.Clock .Env .Fs .Net .Process .Random .Scheduler` [read: package.blood] | Driver caps wide: `Process, Env, Fs, Clock, Stdio, Tasks` [read: main.blood `demo` needs] | `.Fs .Env .Process .Net .Clock .Random .Stdio`; README says future layers should get narrow interfaces [read: driver/README.md] |

[inferred] None of the three sandboxes the code that handles scraped content. For an untrusted-page crawler, the answer is "container or separate OS user", which THI says explicitly. Chrome's own sandbox is on by default in all three. Chrome refuses to start as root without `--no-sandbox` in most container setups; no repo documents how it handles this. [unverified: container behavior]

### 2.9 Version skew (question 6)

Facts [read]
- Blood release cadence is about one per day: v0.0.19 (12-22), v0.0.20 and v0.0.21 (12-23), v0.0.22 (12-24), v0.0.23 (12-25), v0.0.24 (12-26), v0.0.25 (12-27). [read: gh api releases of `anomalyco/blood`]
- CSW: "Blood changes quickly, so Bloodwright is pinned to exactly this version [0.0.23]." Users must put `toolchain: "0.0.23"` in their `package.blood` or `workspace.blood`. [read: README.md:48,61]
- CSW lock file (`package.lock`) pins `html`, `http`, `image`, `regex`, `schedule`, `tls`, `tls.io`, `verify`, `zip` to commit `f3fc22cb...` of `anomalyco/blood`, tag `v0.0.23`. [read: package.lock]
- CSW 0.1.0 and 0.1.1 both say "pinned to Blood 0.0.23". PLAN.md was built on 0.0.22 and never updated in its header table. [read: CHANGELOG.md; PLAN.md header]
- THI is internally split: `toolchain: "0.0.24"` in all three package files, while `PORT.md` records test runs "with Blood 0.0.23". [read]
- THI has no `package.lock` and no `workspace.blood` in the repository root. [read: `ls`]
- RKH: driver pinned to 0.0.23 in `blood.toml`; no `toolchain` in `package.blood`. [read]
- Path dependencies: "In Blood 0.0.23 a package can depend on another one by path only when both are real folders inside the same workspace. A path that leads out of the workspace is refused, and so is a symbolic link." [read: CSW README.md:103]
- A Blood package fetched by Git tag needs the consumer to grant the same capabilities the package asks for. Blood refuses otherwise (`error: package.lock: http exceeds its package.blood edge`). [read: PLAN.md 2.6]
- Current Blood is v0.0.25, newer than all three pins. [read]

What this implies [inferred]
- A project that depends on two of these repos needs both to build on the same Blood toolchain. Today CSW is 0.0.23 and THI is 0.0.24. They do not meet. RKH's Blood part is 0.0.23.
- A project that depends on CSW must itself stay on 0.0.23 (or port CSW). The newest Blood is two versions ahead.
- Each Blood bump may break source. The repos' own release notes for 0.0.23 vs 0.0.24 are not in my clones. [unverified: breaking changes]
- Only CSW offers a stable consumption path: Git tag plus lock file plus `toolchain` pin. THI and RKH are consumed as binaries or npm packages, so they carry no Blood skew for the consumer. [inferred]

---

## 3. Verdict inputs (question 7; inputs only, no design)

Which one for a pool/crawler/workflow layer:

| Rank | Repo | Role | Why |
|---|---|---|---|
| 1 | CSW | Most reusable as a dependency (browser-control layer) | Only Blood-native library with a documented dependency path (Git tag, lock file, grants). Browser start/stop is built to survive `kill -9` (watchdog) and has a scripted leak check. `Wire`/`Browser` services plus fake layers give users a testable seam; the Blood idioms match the Blood standard (`service`, `layer`, `provide`, `Clock.Test`). Library is single-threaded per browser connection: it fits a model of one process per browser (or one `Browser.Live` per worker) [inferred] |
| 2 | THI | Reference only (worker pool patterns, agent protocol, multi-engine launch) | Best example of a Blood worker pool: `std.tasks.for_n_bounded`, mutex-guarded slot list, atomic failure counter, replace failed host, retry rules, shard, last-failed file. Also the only one with a pipe-based private transport, three engines, an MCP/agent interface with delta observations, and a security note. Not a library: root package is an executable with Node as a hard dependency for TS tests; pinned 0.0.24; 42 open issues; docs partly German |
| 3 | RKH | Irrelevant for Blood, except as a market signal and as the one with an automatic Blood Browser preference | Blood code is 171 lines. The product is a Node/Python wrapper over stock Playwright. Its only reusable Blood content is a small launch/probe example with `own_group:true` and `IoChild.abort`. 121 stars show demand for "Playwright API + Blood Browser" [inferred] |

No repo covers the features a "blood pool" would add: a request queue, dedupe, priority, rate limits, session and proxy rotation, autoscale, persistence/resume, durable workflow state. [read: section 2.6] CSW's `runner/queue.blood` is test ordering, not a job queue.

---

## 4. Gaps and unknowns

1. I did not run anything: no build, no tests, no `tools/leak-check.sh`, no benchmarks. All speed and leak claims are the authors' claims. [unverified]
2. Does a THI-style pipe transport leave an orphaned Chrome on macOS after `kill -9`? CSW says yes on macOS Chrome for Testing 158; RKH says no on Linux. Not tested for Chrome headless-shell 159 or on both OSes. [unverified]
3. Can another Blood package import THI's modules (`browser.blood`, `driver.blood`)? Root `package.blood` has `entry` only. [unverified]
4. Whether Blood 0.0.24 and 0.0.25 build CSW unchanged. No CI job tests newer toolchains in the repos I read. [unverified]
5. CSW `COVERAGE.md` and `docs/` hold per-feature gaps (20 library members "not built", 27 of 697 rows). I read only the summary table. [read: README.md; unverified: row-level detail]
6. Memory behavior over long runs: CSW's own gap list says "Longest run so far is 20 suites. No memory or file handle watch over thousands of pages." (VERIFY-PLAN known gap 9; may be stale after 0.1.1). [read]
7. Browser crash recovery (relaunch after the browser process dies mid-run) was not found in any repo. [unverified: absence by grep only]
8. How Blood's `std.tasks` scale with many blocking children (THI uses it for up to 16 workers). No data beyond 16. [unverified]
9. Maintainer continuity: all three have one human committer. [read]
10. Whether Blood has, or will have, an in-language persistence or journal primitive. No repo here touches that.

---

## 5. Risks

1. **Blood churn.** One release a day; every repo pins an older version than current v0.0.25. A dependency chain of two or more of these repos will not resolve to one toolchain today. [read, inferred]
2. **Bus factor and speed of change.** Each repo has one committer and is days old. CSW went from created to v0.1.1 in about 2 days. [read]
3. **Name collision.** Four projects say "bloodwright"; npm `bloodwright` (THI) vs `bloodwright-core` (RKH); PyPI `bloodwright` is RKH. Mixed-up documentation and package names are likely. [read]
4. **Orphan Chrome.** Only CSW has a design that does not depend on Chrome pipe behavior. The pipe approach is contested by evidence. A shared browser started by `start-browser.sh` has no watchdog. [read]
5. **Capability breadth.** CSW users must grant `.Fs .Process .Scheduler` to the `http` package and add `Grant` lines. [read]
6. **Single thread per connection (CSW).** Parallel work needs more processes or a different design; events are read only during calls. [read]
7. **Node dependency (THI).** TypeScript test bodies and the compatibility client run in Node 25.9+. A Blood-only product cannot use that path. [read]
8. **No sandbox for scraped content.** All three tell users to use a container or trusted content only. [read]
9. **Windows.** CSW unsupported; THI experimental; RKH driver Linux only. [read]
10. **Unaudited Blood TLS.** CSW avoids it for CDP (no TLS); RKH SECURITY says Blood Browser uses unaudited TLS. A crawler that fetches HTTPS pages through Blood code would depend on it. [read]

---

## 6. Open questions

1. Which Blood version will the "blood pool" project pin, and will it follow CSW (0.0.23), THI (0.0.24), or current (0.0.25)?
2. Is the target a Blood library for Blood users, or a binary with its own CLI like THI? This changes whether the CSW tag-and-lock path matters.
3. Does the user want to depend on CSW as a package, or only copy its patterns (watchdog script, `Wire`/`Browser` service split, fake layer, leak check)?
4. How should browser-orphan safety be handled on macOS and Linux? Candidates in the evidence: CSW watchdog, pipes plus a kill-parent test (RKH), or both. A test on both OSes and on headless-shell would settle the pipe question.
5. Should the first test be a reproduction of CSW's finding that pipe-launched Chrome survives parent death on macOS? (Research task, not design.)
6. Is a contact with the three maintainers useful (naming, shared Blood-version policy)?
7. Which `std.tasks` facilities does Blood 0.0.25 offer for supervised child processes? THI uses `for_n_bounded` and `PoolTasks`; CSW avoids tasks.
8. Where is the line between "this research" and the other agent's work on Blood Browser (`context-dot-dev/blood-browser`)? Only integration notes are included here (section 2.4).
