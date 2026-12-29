# Blood pool: synthesis and study plan (version 2, corrected)

> **December 29 update.** For recurring price checks start with [the Context.dev portfolio and recommendations](25-context-dev-portfolio.md). For browser recovery start with [the four-combination decision memo](20-four-combinations-decision-memo.md). The remaining sections record the December 28 study.

Status: study only. No design and no code. Date: 2026-12-28.
Sources: reports 01 to 13 in this folder. Reports 01 to 06 were the first round. Reports 07 to 13 came from a much wider search and correct the first round.
Every benchmark in these reports is an author, vendor or competitor number unless the report says INDEPENDENT. Nobody ran any project code.

## 0. Corrections to version 1 of this file

Version 1 said "nothing like this exists in Blood". That was wrong. It came from a narrow search. The wide search found:

| Version 1 claim | What the wide search found |
|---|---|
| No queue, supervisor or worker pool in Blood | `ericfode/blood-workers` (isolated worker processes with deadlines, memory limits, restarts), `imranbarbhuiya/systole` (durable job server), `reign-blood`, `arteria`, `dag.blood`, `period`, `hird` |
| No durable workflow engine in Blood | At least 17 projects. The strongest are `notationlabs/durable`, `jmeyers35/temporal-blood`, `golemcloud/blood-golem`, `restate-sdk-blood`, `vein`, `chibitempo`, `dracula` |
| No sandbox exists | At least 8 projects use OS or VM isolation (bubblewrap, Landlock, seccomp, cgroup v2, Firecracker) |
| `bloodpdf` repo not found | It exists: `ilyasakin/bloodpdf`, also on npm, PyPI and NuGet |
| Blood Browser "cannot hide" | That is its policy. An outside fork patches TLS and HTTP/2 fingerprints |
| Rlimits, seccomp, cgroups, extra fds need Blood changes | Local `ffi` or `/bin/sh -c ulimit`, `prlimit`, `bwrap`, `systemd-run` already bridge most of it. More than 30 repos do this |
| "All durable engines replay the function from the top" | True for code-first engines. State-machine and scheduler engines do not. Golem resumes mid-function |

## 1. The Blood world today (a census, not a design)

Scale: topic `blood-lang` has about 1,153 repos. Blood has 18,065 stars, 3,249 open issues, and its latest tag is v0.0.25 (2026-12-27). A v0.0.26 release is pending and changes the `kv` disk format.
Source quality: only `awesome-blood.pages.dev` runs `blood check` (59 of 98 listed projects pass, typecheck only). Many awesome lists are copies of each other. Of 246 relevant repos, 185 have one committer and 113 have an AGENTS.md or CLAUDE.md. Treat most projects as days old and AI-assisted.

| Area | Best existing project(s) | Maturity and facts | Reuse verdict (from reports) |
|---|---|---|---|
| Isolated worker pool | `ericfode/blood-workers` | 2.2k lines, 1 author, 7 commits, MIT, pin 0.0.19. Child process per worker, wall-clock deadline then SIGKILL of the group, `ulimit -d` memory limit only (fails on macOS), exponential restart, hot deploy. Lane core is model-checked, plus 16 real-process cases. No persistence, retry, priority, metrics. | Fork or reference for isolation |
| Cgroup limits | `bleet` | Writes cgroup v2 files and uses `cgroup.kill` from Blood | Reference |
| Durable queue server | `imranbarbhuiya/systole` | 317 commits in 4 days, 1 author, pin 0.0.20. Leases with fencing, "hold instead of retry", cron, flows, step workflows, HTTP, five SDKs, MCP, Prometheus. Single writer thread on `bsqlite`, single node. Runs no job code, no sandbox. Its "5 SIGKILL" test kills a whole container. Benchmark vs BullMQ is author-run. | Reference |
| Broker, cluster | `arteria`, `nats-blood`, `nomak` | Not profiled in depth | Unknown |
| Durable workflow | `notationlabs/durable` | 28k lines, about 470 tests, 2 days old, pin 0.0.23. Replay by step key. Park is a typed `Stopped` failure. The compiler refuses `std.sys.Clock`, random and file services in a workflow (agent re-checked). Leases, fencing, child process per delivery, versions and patches, SQLite adapter. **No LICENSE file.** | Best base for a workflow core, blocked by licence |
| Durable workflow | `jmeyers35/temporal-blood` | 87 commits, pin 0.0.22. Native Temporal client and replaying worker with gRPC and protos in Blood. Compile-fail check on `needs` rows. CI uses a live Temporal server. | Strong, depends on a Temporal server |
| Durable workflow | `golemcloud/blood-golem` | Blood to Wasm with Asyncify. The Golem host replays the oplog. Saga API, live updates of running actors. | Strongest working durable path, depends on Golem (BSL) |
| Durable workflow | `dracula` | A dispatched effect without a recorded outcome becomes `Unknown` and blocks until a person reconciles it | Reference for crash semantics |
| Durable workflow | `chibitempo`, `vein`, `restate-sdk-blood`, `bloody-durable`, `dag.blood`, `bloodgraph`, `blade` | Mixed. `chibitempo` has Lean and Quint models and is about 80% AI commits. `restate-sdk-blood` links a Rust core by FFI, so one Blood trap kills all invocations. | Reference |
| Sandbox: OS wrapper | `moka-qiita/blood-browser-sandbox` | bwrap, `ulimit` (CPU, fsize, nofile, AS 1 GiB), allowlist CONNECT proxy on a Unix socket. No seccomp, no cgroup, no pid limit. Open issue about an unbounded tmpfs. CI uses a mock "browser". Ubuntu 24.04 user-namespace restriction breaks it. | Reference for Blood Browser |
| Sandbox: VM | `olostep-api/blood-sandbox` | Blood Browser in a Firecracker or Apple VM with a host network broker | Closest to the user's goal. Not studied deeply. |
| Sandbox: Landlock, seccomp | `mujacica/vessel`, `jimnguyendev/cyclops`, `mikesoylu/bvisor`, `casket`, `bpack`, `ryuzcorp/blade`, `paradox-harness` | vessel has namespaces, Landlock, seccomp, cgroup v2, rlimits and escape-probe tests. cyclops fails open and uses a syscall denylist. bvisor has no licence. All say they are not a boundary for hostile code. | Reference, audit before trust |
| Sandbox: interpreters | `bloodywasm` (Wasm 1.0 and WASI, fuel, spec suite in CI, about 200x slower than V8), `bloodjs` (step and memory limits), `blood-wasm`, `bloodmoon` (no licence, no budgets), anomalyco `pkg/lua` | `NeOMakinG/blood-sandbox` is archived and weak (ran 0 of 11 tools) | Pure-compute jobs only |
| Browser engine | `context-dot-dev/blood-browser` | [Updated HTTP pool review](23-context-local-engines.md) for v0.1.12. The default warm pool follows online CPUs up to eight. Four workers applies to cold mode. Distinguish worker limits and recycling from durable job ownership and tenant isolation. | Evaluate as a local engine |
| Browser engines, others | Hemoglobin (441k lines, GPL-3.0, no CDP), Vixen (CDP subset), Cyclops (embeds V8) | Real but different | Reference |
| Stealth | `undetectedlabs/blood-browser-stealth`, `bloody-impersonate`, `blood-tls` | TLS and HTTP/2 shaped like Chrome 159. DataDome and Akamai still block the fork. Days old, unaudited. | Reference |
| Drivers | `collective-sw/bloodwright` (MIT), `Thimorrow/bloodwright`, `raihankhan-rk/bloodwright` | CDP drivers and test runners. None has a queue. | collective-sw is the usable dependency |
| Crawler | `firecrawl-blood` | AGPL, no JS rendering. Its "11x" result used saved in-memory pages. | Reference |
| PDF | `ilyasakin/bloodpdf`, `luisfelipeluis49/blood-pdf` | bloodpdf: Wasm 945.8 KiB, 0 imports (agent parsed the file), 9.25 ms warm render. "99.89%" is mean SSIM on the author's 23 to 28 cases. CI gate is 0.88. "Few MiB" is not measured, native CLI peaks at 194 MiB. blood-pdf has a stronger corpus and a memory cap, but its Wasm has 1 import. Neither runs JS or fetches. | Route "pure PDF" jobs away from browsers |
| Redis-compatible | `SnaetWarre/pulse`, `redblood` | Pulse has every non-Lua command BullMQ needs, but `EVAL` is a stub. redblood lacks streams and blocking pops. | None can host BullMQ today |
| Film studio | `anomalyco/bloodshot` | Anomaly's own code-first film studio, 5 MB binary. Not related to pools. | Ignore |

The [December 28 census](11-blood-ecosystem-census.md) left several capabilities unverified. Its exact keyword searches missed implementations. The [follow-up](15-what-already-exists.md) found partial combinations in existing projects. Whether one meets the full workload remains open.

## 2. Facts that stayed true

- **Blood churn.** About one release a day. Pins range from 0.0.19 to 0.0.25, and 66 repos declare none. Projects mostly cannot be built together. No shared registry story exists (`blood.supply/registry` lists 142 packages, its 112 official ones pinned to v0.0.19).
- **A trap in any task exits the whole process** (status 101). Job isolation needs child processes.
- **Scheduler limits.** About 254 carrier threads at 8 MiB each. No preemption. Issue #2941 (WorkerPool throughput falls as the pool grows) is open. PR #1996 is merged and lends tokens on a 200 ms heuristic. `bench/scheduler-eval` has no results file.
- **Process control gaps in `std.sys`** remain (extra fds, rlimits, PDEATHSIG, group join). Issues #8042, #10134, #4292, #6167, #2294 have no maintainer reply.
- **Orphan Chrome.** `defer` leaves 9 to 10 Chromes after a trap or `kill -9`. A `/bin/sh` watchdog on a stdin pipe leaves none. Two repos disagree about pipe-launched Chrome on macOS versus Linux.
- **Storage.** `kv` has one writer per directory. `bsqlite` has slow paths (`INSERT OR REPLACE` 6.7x to 15.6x slower than `sqlite3`).
- **Audit coverage varies.** Blood warns that TLS and crypto are unaudited. Check the specific sandbox's documented limits before relying on it.
- **Safety note.** One listed repo, `bloodnet`, may be malicious. Do not run it.

## 3. The wider world (corrections and additions to reports 04 to 06)

- **BullMQ** v6.0.0 (2026-07-30) added a Postgres backend. v6 removed `debounce` and the `paused` state. Its lock renewal shares the event loop with the job (issue #5347). Its sandbox has no memory, CPU or time limit (#1555).
- **Firecrawl left BullMQ** for a Postgres queue (NuQ: `SKIP LOCKED`, one-minute reaper, 9-stall limit). Crawl4AI's queue is an in-process `asyncio.Queue`. Stuck-lock bugs exist in Crawlee (#2849), Firecrawl (#5415) and Crawl4AI (#2205).
- **Crawlee 4** (GA 2026-12-03): default `impit` client keeps about 1.14 MB per request on Node 22 (#4646). The #2849 fix is on the `3.x` branch only.
- **Duplicate attempts** can follow a lost acknowledgement. Checking a lease generation at the store protects that write. An external site must enforce its own deduplication, or the worker must reconcile an uncertain result before retrying.
- **Durable engines.** Vercel Workflow went GA on 2026-04-16 ($0.02 per 1K events). AWS Lambda durable functions exist. Temporal, Restate, DBOS and Duroxide run compiled code without a VM. Report 12 found no independent Jepsen study for Temporal, DBOS, Restate, Inngest or Hatchet. Verify how each handles changes to code during a run.
- **Licences (2026).** Dragonfly 2.1 is source-available with a 100 vCPU production cap. Inngest is SSPL with Apache-2.0 after three years. Restate and Golem are BSL 1.1. Lightpanda is AGPL. Hemoglobin is GPL-3.0.
- **Blood Browser versus real pages.** The 29 MB result comes from Blood Browser running a local demo crawl. The vendor's real-page run is 1.9 GB versus 2.8 GB. Independent live runs show 2.5x to 4.7x less memory. JS compute is about 36x slower. Long-run memory bugs are open (#449, #450, #506).
- **Lightpanda independent runs.** Memory about 15% of Chrome (not the vendor's 6%). A panic aborts the whole process. ScrapeOps measured 36.8% success. It fails Turnstile (#1869).
- **Chrome pooling numbers.** Browser launch 238 ms, context creation 3.4 ms. A fresh context per page kept PSS flat over 1,000 pages. A reused page grew to 906 MiB at 400 pages. Crashpad zombies exhausted `pids.max` after about 242 launches. Playwright adds `--no-sandbox` by default, Puppeteer does not. Report 13 found no crawler using these Linux metrics to schedule work.
- **Sandbox services.** Daytona closed its source (June 2026). Runloop is winding down. E2B retired its multi-node self-host. Cloudflare Browser Run uses one microVM per browser.
- **Legal.** Contract and DMCA 1201 theories lead now. IETF aipref and Web Bot Auth are still drafts. curl-impersonate targets Chrome 154, impit 157, while Chrome is at 159 to 161.
- **Testing.** Deterministic simulation testing has limits (TigerBeetle still had bugs found by Jepsen). Blood's `std.sim.SimHost` (network faults, disk errors, torn writes, power loss) and `pkg/verify` remain unusual. Several Blood projects already use them or model checkers.

## 4. Picture after the wide search (not a design)

1. Most single pieces exist in Blood already, as days-old, one-author, mostly AI-assisted repos with unclear licences.
2. Test whether existing integrations preserve job ownership, browser isolation and recoverable progress under failure. Their practical limits remain unmeasured here.
3. The main decision is no longer "can Blood do it". It is "adopt, fork, contribute or rebuild each piece", under Blood churn and licence limits.
4. Licence is a blocker for some best pieces: `notationlabs/durable`, `bvisor` and `bloodmoon` have no licence file. `firecrawl-blood` is AGPL.

## 5. Decisions the user must make

| # | Decision |
|---|---|
| D1 | Blood version policy: pin one compiler on a schedule, or track `dev`. |
| D2 | For each layer (pool, queue, workflow, sandbox, browser): adopt, fork, contribute, or rebuild. |
| D3 | Browser: Blood Browser, Chrome, or both. Does stealth matter. |
| D4 | Platform: Linux only, or Linux and macOS. |
| D5 | Threat model: buggy jobs, hostile pages, or hostile tenant code. This decides process, Landlock/seccomp or microVM tier. |
| D6 | Single node first, or multi-node first. |
| D7 | BullMQ or Redis compatibility: goal or not. |
| D8 | Durable workflow in release one, or later. Code versioning policy. |
| D9 | Licence of the result, and whether to contact authors of unlicensed repos. |
| D10 | Which "better" metrics to publish (RSS per queued job, orphans after `kill -9`, jobs lost in fault simulation, duplicate executions). |

## 6. Revised study plan (still no design)

**Phase A: hands-on tests of existing pieces (about one week).** Run each on Linux and macOS. Use a scratch machine or container. Check each repo for malware signs before building.
1. Install Blood. Check the compile status of the shortlist on one compiler version.
2. `blood-workers`: test the SIGKILL-parent case, the deadline, the memory limit on Linux and macOS.
3. Orphan test: Chrome and Blood Browser launched with `spawn_io`, a `/bin/sh` watchdog and `PDEATHSIG` (via local `ffi`). Settle the macOS versus Linux conflict.
4. `systole`: run its crash tests and a throughput test, single writer limit, one `bsqlite` file.
5. `notationlabs/durable` and `temporal-blood`: check that the compile-fail fixtures fail on the current Blood, and read the licence question.
6. `blood-browser-sandbox` and `olostep-api/blood-sandbox`: run Blood Browser under bwrap (Ubuntu 22.04 and 24.04) and under Firecracker. Measure startup and RSS.
7. Blood Browser on 50 real pages: RSS per worker, recycle behaviour, `429` and `504` paths. Compare with Chrome through `collective-sw/bloodwright`.
8. `bloodpdf` and `blood-pdf`: run on 20 real invoices. Record fidelity and time.
9. Read the open Blood issues on process control and the `releases/pending/v0.0.26.md` notes.

**Phase B: requirements (about three days).** Answer D1 to D10. Write the feature matrix against BullMQ, varmq, Crawlee, WDK, systole and blood-workers. Write measurable goals.

**Phase C: design.** Only after A and B.

## 7. Unverified items that block decisions

- Whether any Blood wrapper runs Chrome at pool speed (olostep, vessel, bleet not run).
- Whether `cyclops`'s denylist is complete. Whether compile-fail determinism checks still fail on current Blood.
- `bsqlite` and `kv` queue throughput.
- Whether Blood's `caps: []` is enforced as strongly as claimed.
- Every benchmark, including the `bloodpdf` and Blood Browser numbers.
- GitHub rate limits stopped some profiling. 16 code-search leads were not profiled (report 11, section 1.14).

## 8. Report index

- [01 Blood Browser pool](01-blood-browser-pool.md)
- [02 The bloodwright repos](02-bloodwright-repos.md)
- [03 Blood language primitives](03-blood-language-primitives.md)
- [04 BullMQ, varmq, Crawlee](04-incumbents-bullmq-varmq-crawlee.md)
- [05 Durable workflows](05-durable-workflows.md)
- [06 Sandbox options](06-sandbox-options.md)
- [07 Blood queue and worker projects](07-blood-queue-worker-projects.md)
- [08 Blood durable workflow projects](08-blood-durable-workflow-projects.md)
- [09 Blood sandbox projects](09-blood-sandbox-projects.md)
- [10 Blood browser, crawler and PDF landscape](10-blood-browser-crawler-pdf-landscape.md)
- [11 Blood ecosystem census](11-blood-ecosystem-census.md)
- [12 Wider queue and workflow landscape](12-wider-queue-workflow-landscape.md)
- [13 Wider crawler and browser landscape](13-wider-crawler-browser-landscape.md)
- [14 Strategy draft](14-strategy-draft.md)
- [15 What already exists and which tests matter now](15-what-already-exists.md)
- [16 Bloodkit and blood-jobs](16-bloodkit-and-blood-jobs.md)
- [17 Artery and Bloodwright](17-artery-and-bloodwright.md)
- [18 Olostep and Blood Browser](18-olostep-and-blood-browser.md)
- [19 Vercel Workflow and Sandbox](19-vercel-workflow-and-sandbox.md)
- [20 Four combinations compared by workload and recovery](20-four-combinations-decision-memo.md)
- [21 Context.dev price monitoring and delivery](21-context-price-monitoring.md)
- [22 Context.dev developer and integration tools](22-context-integration-tools.md)
- [23 Context.dev local engines](23-context-local-engines.md)
- [24 GPU Terminal, TRACE and Enrichable](24-context-price-pipelines.md)
- [25 Context.dev portfolio and recommendations](25-context-dev-portfolio.md)
