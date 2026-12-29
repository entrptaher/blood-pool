# Strategy draft: how to be better, faster and more complete

> **December 29 revision.** Start with [the second crawl](20-four-combinations-decision-memo.md#the-first-win-worth-proving), a proposed test of accuracy, recovery and cost on a recurring job. The [ecosystem review](15-what-already-exists.md) identifies existing implementations. The proposals below are conditional on measured gaps.

Status: draft direction, not a design. Date: 2026-12-28. Built on reports 00 to 13.
Rule: "better" is a claim per axis. Each claim needs a public, repeatable test. No claim without a test.

## 1. Where to win (evidence of weak incumbents + a Blood advantage)

| # | Axis | Why incumbents are weak (report) | Blood advantage | Proof to publish |
|---|---|---|---|---|
| 1 | Recover jobs and reject stale writes | Workers can repeat work after a lost acknowledgement. Artery, Systole and blood-jobs already check ownership. | Compare their behavior using simulated faults and controlled worker deaths. | Count lost accepted jobs, stale commits, repeated attempts and repeated external effects separately. |
| 2 | Process cleanup | Two Bloodwright projects now test different cleanup paths (15). | Compare graceful shutdown, stalled launch and abrupt parent death, with and without a restart. | Track active descendants, zombies and profiles left after 1,000 trials on Linux and macOS. |
| 3 | Resource-aware scheduling | Memory use changed with concurrency and tab reuse in the published logs (15). | Compare fresh contexts, tab reuse and recycling with the same workload and resource budget. | Record completion rates, latency and aggregate memory across the process tree. |
| 4 | Isolation with enforced limits | Blood Browser explicitly separates worker fault isolation from tenant security. Olostep already runs a browser in a VM. | Compare the same workload with the required network, CPU, memory, process and time limits. | Verify which limits are enforced on each platform and state the workloads each boundary supports. |
| 5 | Cheapest engine that returns correct content | Crawlee Adaptive and Hybrid Browser already select between HTTP and rendering. | Compare plain HTTP, Lightpanda, Blood Browser and Chrome on the same allowed pages. | Validate expected content and count all attempts. Respect access refusals. Measure cost per correct page. |
| 6 | Crawl as a durable workflow | Olostep resumes crawl records. Browserless and Temporal demonstrate session reuse. | Test how pending URLs, login state and uncertain actions recover independently. | Kill the worker and the browser separately. Validate output and remote action counts at the destination. |
| 7 | Small and fast | BullMQ offers Redis and PostgreSQL. Systole, Bloodkit and blood-jobs have SQLite options. | Measure how much a deployment actually needs for the same durability and isolation. | Compare memory per 100k queued jobs, claim latency, startup time and successful pages per unit of cost. |

## 2. Where not to compete first (be honest)

- Dashboard and SDK breadth (BullMQ, Temporal). Give an HTTP API, a few SDKs and MCP. Systole already shows this pattern.
- Anti-bot against DataDome and Akamai. No project has independent proof (13). Offer an option to use the stealth fork or Chrome. Do not promise.
- JS compute speed against Chrome.
- Multi-node scale at launch. Keep the store behind a layer so a Postgres store can come later.
- Windows.
- Redis wire compatibility. No Blood Redis server runs Lua yet (07). Skip until demand is clear.

## 3. "Complete": the must-match list

Take the union, mark each row "must match", "must beat" or "skip" in Phase B.
- From BullMQ: delay, priority, retry with backoff, rate limit, dedupe, repeat and cron, parent-child flows, groups (Pro only in BullMQ), events, dashboard.
- From Crawlee: request queue with unique key, sessions, proxy rotation, autoscaling, dataset, robots.txt, sitemaps, per-domain politeness (rivals skip these, 13).
- From Vercel Workflow: steps, sleep, hooks, locks, rate limits as events, streams, run versioning.
- From varmq: typed handlers and low overhead in-process mode.

## 4. How to move fast: reuse, do not rebuild

| Layer | Start from | Note |
|---|---|---|
| Worker isolation | Compare `blood-workers` and Bloodkit's process pool | Measure limits and cleanup before considering changes. |
| Queue semantics | Compare `blood-jobs`, Artery, Bloodkit and Systole | Test ownership loss, transactional writes and holding uncertain actions. |
| Workflow core | Compare Artery with Temporal and Workflow SDK | Check the behavior of steps that outlive a lease. |
| Sandbox | `vessel`, `blood-browser-sandbox`, `olostep blood-sandbox` | Run their escape tests ourselves |
| Browser tier | Compare Blood Browser, Lightpanda and Chrome. Revisit the collective-sw, Thimorrow and raihankhan-rk Bloodwright projects. | Check the actual browser and driver versions used by each test. |
| PDF tier | `bloodpdf`, `blood-pdf` | Pure jobs only |
| Upstream | Blood issues #8042, #10134, #4292, #6167, #2294 | A fix helps every project |

## 5. Direction (principles, not a design)

1. Test whether existing queue and workflow records can preserve the required ownership and recovery guarantees before proposing a shared event log.
2. The supervisor stays tiny. A trap kills the whole Blood process, so all job code runs in child processes.
3. Every outside effect is a Blood service with a test layer: store, clock, random, process, sandbox, engine. Tests swap them and run in virtual time.
4. Engines and sandbox tiers are plug-in layers. Jobs ask for a capability, the router picks the cheapest tier that satisfies it.
5. A step that cannot repeat safely gets an `Unknown` outcome and waits for a decision (the `dracula` idea) or a hold (the `systole` idea).

## 6. Proof plan: the scoreboard

Publish a harness anyone can run. Use real pages, not demo pages. Show where we lose. Use independent runs when possible.

| Metric | Target to set in Phase B |
|---|---|
| Orphans after `kill -9` | 0 in 1,000 trials |
| Lost accepted jobs and stale commits under simulated power loss | Target zero in 10,000 seeds. Record repeat attempts separately. |
| Recovery time after crash | seconds, measured |
| RSS per 100k queued jobs | compare with BullMQ + Redis, systole |
| Claim latency p50 and p99, 1 client and 64 clients | compare with BullMQ, systole |
| Crawl of 1,000 real pages: RSS, time, success rate, cost | compare with Crawlee + Chrome, Blood Browser, Lightpanda |
| Sandbox escape probes passed | list per tier |
| Remote effects after 100 kills | Target zero duplicates with destination deduplication. Otherwise require reconciliation before retrying uncertain actions. |

## 7. Order of study

1. Establish the isolation policy and expected page contents. Compare the existing crawl implementations under that same policy.
2. Interrupt a read-only crawl, a logged-in workflow and a controlled submission as specified in [the decision test](15-what-already-exists.md#the-decision-test).
3. Identify which failures are in storage, browser lifetime, network policy or remote actions. Prefer a working existing stack. Decide what to build only after measuring a gap.

## 8. Risks

- Blood changes daily. Pin one compiler. Run a nightly build against `dev`.
- Dependencies have one author each. Fork what we need. Check licences first (`durable`, `bvisor`, `bloodmoon` have none).
- Much code in the ecosystem is AI-written and untested in production. Test more, and trust less.
- Sandbox guarantees vary. Record each provider's threat model and distinguish surviving a worker crash from isolating hostile code.
- Vendor numbers shrink on real pages. Measure ourselves.
- Scope. Prove one end-to-end workload before committing to a new core.
