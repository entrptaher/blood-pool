# 11 - Blood ecosystem census (infrastructure view)

Status: research only. No design. No product code. Date: 2026-12-28.
Scope: find every Blood project that is relevant to a "blood pool" (queue, workers, scheduler, workflow, sandbox, browser, crawler, runtime, broker, store, observability, deployment). Rate the sources.
Blood means `github.com/anomalyco/blood`. It does not mean `jkindrix/blood`.

## 0. Method, tags, limits

Tags used on claims:

- `[read]` I read it in a `gh api` answer, a downloaded JSON file or a fetched page.
- `[read-sub]` A subagent read the repository files through `gh api`. I did not re-read them.
- `[inferred]` My conclusion from the data.
- `[blog]` A claim in a blog, news page or forum post.
- `[unverified]` A claim that nobody checked, or a search result that I could not confirm.

What I did:

1. I downloaded `buildwithblood.com`, `madewithblood.com`, `awesome-blood.pages.dev` (with its `compat.json` and `projects.json`), `blood-lang.org` (home and changelog), `blood.supply` (with its registry JSON), `bloodpkgs.org` and `hol.org/blood-lang`. [read]
2. I ran GitHub repository search for the topics `blood-lang`, `bloodlang`, `blood-language` and `blood`. I split the queries by creation date to pass the 1,000-result cap. I merged 1,215 topic-tagged repositories. [read]
3. I downloaded 17 awesome lists and parsed three of them into entries (ExtraBinoss 3,669 entries, `monikalnbo` index 3,898 entries, 4,226 unique repositories in total). [read]
4. I ran GitHub code search on `.blood` files for 25 infrastructure terms. This finds projects that no list or topic mentions. [read]
5. I took 248 candidate repositories and read their metadata through the REST API: commits, first and last commit, committers, tree, tests, CI, manifest pin. [read]
6. Two subagents read the READMEs and key files of about 75 of the candidates (`[read-sub]`). Sibling reports `07` to `10` and `13` in this folder go deeper on queues, workflows, sandboxes and browsers. This report does not repeat them.

Limits:

- No code was built or run. All benchmark numbers are author claims. [unverified]
- "Tests" in the catalogue is the count of file paths that look like tests (`_test.blood`, `tests/`, `spec`). It is an upper bound. It does not count test functions.
- "First" and "Last" are author dates of the first and last commit on the default branch. A squashed or imported history hides the true age.
- Code search covers only part of GitHub. A zero count is evidence of absence, not proof.
- Three repositories 404 or were wrong guesses: `pathei-kosmos/marrow` (a Redis-protocol KV store listed by ExtraBinoss, now gone) and `timfewi/sanguine-engine` (the real name is `sanguis-engine`).

## 0.1 Key numbers

| Fact | Value | Tag |
|---|---|---|
| Blood stars | 18,065 (the site header still says 15,515) | [read] |
| Blood latest tag | `v0.0.25`, 2026-12-27T06:47Z. `v0.0.26` notes are in `releases/pending/` | [read] |
| Blood open issues | 3,249 | [read] |
| Topic `blood-lang` | 1,153 repositories | [read] |
| Union of 17 list READMEs | 3,740 repository links. 4,226 unique repositories after I parsed the monika YAML and the ExtraBinoss sub-files | [read] |
| Compile-verified repositories | 224 verdicts, 98 on `0.0.25` (59 pass, 36 fail, 1 skip, 2 infra) | [read] |
| Package registry `blood.supply` | 142 packages: 112 official (all at `v0.0.19`), 30 community from 17 repositories | [read] |
| HOL registry | 129 entries, 56 scanned (source scan, not compile) | [read] |
| Repos in my 246-row catalogue that appear in the Verified list | 19 (7.7%) | [read] |

## 1. Catalogue

How to read it:

- Rows are grouped by the function that matters to a blood pool. A repository has one row. Cross-category repositories appear under the main function.
- "Blood pin" is the `toolchain:` value in `workspace.blood` or `package.blood`, or the tag in `package.lock`. `-` means the repository declares no pin. `README x` means only the README states the version.
- "Verified" is the last verdict in `awesome-blood.pages.dev/data/compat.json`. It is `blood check` on Linux x86_64 only. `not listed` means no verdict exists.
- "Quality": `high`, `medium`, `low` or `unknown`. A rating with `(auto)` is a heuristic only (commits, `.blood` files, test files). I did not read the code. "High-end of medium" in notes means a subagent rated it medium-high.
- A star count is a weak signal. See section 2.
- Notes tagged `Sub read` come from the subagents. `[AGENTS/CLAUDE.md]` means the tree has an agent instruction file, which is a sign of AI authorship.

### 1.1 Queues, jobs, schedulers, cron (22)

| Name | Purpose (my summary) | First | Last | Stars | Commits/committers | Blood pin | Verified | Tests (path count)/CI | License | Quality | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [47vigen/taarof](https://github.com/47vigen/taarof) | Scheduler so several coding agents share one Mac | 2026-12-27 | 2026-12-27 | 3 | 4/1 | 0.0.25 | not listed | t16/ci | Apache-2.0 | low (auto) | heuristic only: not read |
| [Angroys/croniter-blood](https://github.com/Angroys/croniter-blood) | croniter port (cron next/prev) | 2026-12-25 | 2026-12-26 | 0 | 5/1 | - | not listed | t0/ci | MIT | low (auto) | heuristic only: not read |
| [Angroys/cronsim-blood](https://github.com/Angroys/cronsim-blood) | cronsim port | 2026-12-26 | 2026-12-26 | 0 | 1/1 | - | not listed | t0/ci | BSD-3-Clause | low (auto) | heuristic only: not read |
| [aoprisan/hird](https://github.com/aoprisan/hird) | Cross-harness agent work queue plus shared assertion memory (SQLite) | 2026-07-25 | 2026-12-28 | 2 | 96/2 | 0.0.25 (blood/ subdir, sub read) | not listed | t21/ci | MIT | medium | Agent work queue. Product is Rust (82 .rs); Blood is an experimental parallel port in blood/ (84 files, pin 0.0.25). Claude merges are 34 of 100 commits. Sub read. [AGENTS/CLAUDE.md] |
| [coreyhaines31/blood-cron](https://github.com/coreyhaines31/blood-cron) | Cron expression parser | 2026-12-27 | 2026-12-27 | 0 | 11/1 | 0.0.24 | not listed | t5/ci | MIT | medium (auto) | heuristic only: not read |
| [crpier/danube](https://github.com/crpier/danube) | Self-hosted CI/CD with Blood pipelines, Linux workers, retry | 2026-12-27 | 2026-12-28 | 0 | 61/1 | - | not listed | t71/no-ci | MIT | medium | CI server where pipelines are Blood programs; local and SSH workers, retry. 61 commits in 2 days. Sub read. |
| [eaxmmt/studio-queue](https://github.com/eaxmmt/studio-queue) | Queue playtests for agents sharing Roblox Studio | 2026-12-12 | 2026-12-27 | 0 | 43/1 | - | not listed | t7/ci | MIT | low (auto) | heuristic only: not read |
| [GabeDuarteM/chonk](https://github.com/GabeDuarteM/chonk) | Schedule work on Linux by available system capacity | 2026-12-24 | 2026-12-25 | 0 | 17/1 | 0.0.23 | not listed | t14/no-ci | MIT | medium (auto) | heuristic only: not read |
| [gakawarstone/gkbroker](https://github.com/gakawarstone/gkbroker) | In-memory task queue over HTTP | 2025-07-16 | 2026-12-26 | 0 | 15/1 | 0.0.23 | not listed | t2/no-ci | - | low | In-memory HTTP task broker. No durability or retry. Python original from 2025. Sub read. |
| [henriquemeireles7/clot](https://github.com/henriquemeireles7/clot) | Local checks and merge queue for agent changes | 2026-12-26 | 2026-12-28 | 0 | 170/1 | 0.0.23 | not listed | t103/no-ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [imranbarbhuiya/systole](https://github.com/imranbarbhuiya/systole) | Queue, schedule and retry background jobs over HTTP (SQLite) | 2026-12-23 | 2026-12-26 | 2 | 317/1 | 0.0.20 | not listed | t100/ci | MIT | high | Real Blood server (97 .blood files) + TS/Rust/Python/Go/Blood SDKs. Queue, priority, delay, retry, rate limit, group limits, cron, flows, step workflows, webhooks, dashboard, MCP. Single node. Power-cut and kill -9 tests named; bench harness in repo. NOT the game engine gensprite-org/systole. Sub read. [AGENTS/CLAUDE.md] |
| [jesses-code-adventures/reign-blood](https://github.com/jesses-code-adventures/reign-blood) | Enqueue jobs inside PostgreSQL transactions, workers in-process | 2026-12-23 | 2026-12-28 | 0 | 5/1 | 0.0.25 | not listed | t1/no-ci | - | medium | River-like Postgres job queue: enqueue inside caller tx, unique_key, max_attempts. 12 files, 1 test file. Sub read. [AGENTS/CLAUDE.md] |
| [juanpujol/turn](https://github.com/juanpujol/turn) | Queue long builds/tests when several agents share a machine | 2026-12-25 | 2026-12-27 | 0 | 37/1 | 0.0.25 | not listed | t8/no-ci | MIT | medium (auto) | heuristic only: not read |
| [JustinasLa/lb-blood](https://github.com/JustinasLa/lb-blood) | loadbearer: jobs over SSH to machines with capacity | 2026-12-26 | 2026-12-27 | 0 | 10/1 | 0.0.24 | not listed | t34/ci | - | medium (auto) | heuristic only: not read |
| [maria-rcks/bleet](https://github.com/maria-rcks/bleet) | Run jobs on whichever machine has room, one dashboard | 2026-12-23 | 2026-12-28 | 2 | 144/1 | 0.0.22 | not listed | t5/no-ci | MIT | medium (auto) | heuristic only: not read |
| [MRX-72/blood-cron](https://github.com/MRX-72/blood-cron) | Five-field cron parser, UTC | 2026-12-26 | 2026-12-26 | 0 | 2/1 | 0.0.23 | not listed | t2/no-ci | NOASSERTION | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [puppetto/period](https://github.com/puppetto/period) | Cron scheduler daemon with live reload, optional Cloudflare storage | 2026-12-23 | 2026-12-23 | 2 | 4/1 | 0.0.19 | not listed | t13/no-ci | MIT | low | Per-user cron CLI. Benchmark claim only on a web page, no bench source found. Sub read. |
| [QuillDev/nanode](https://github.com/QuillDev/nanode) | Queue render jobs for GPU tools on paired PCs | 2026-12-24 | 2026-12-27 | 0 | 46/1 | 0.0.22 | not listed | t4/no-ci | - | low (auto) | heuristic only: not read |
| [R3DIANCE/blood-cron](https://github.com/R3DIANCE/blood-cron) | Cron expressions plus a job queue | 2026-12-25 | 2026-12-26 | 0 | 3/1 | 0.0.23 | not listed | t2/ci | MIT | medium | Cron parser plus in-memory job queue library. No retry or persistence. Sub read. |
| [vilmerfrost/bmerge](https://github.com/vilmerfrost/bmerge) | Speculative batch merge-train and poison-branch bisector | 2026-12-26 | 2026-12-28 | 1 | 15/1 | - | not listed | t3/no-ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [Winterus20/bloodbatch](https://github.com/Winterus20/bloodbatch) | Dedup/chunk/worker-sizing helpers for batch jobs | 2026-12-24 | 2026-12-24 | 0 | 1/1 | 0.0.22 | not listed | t1/ci | NOASSERTION | low (auto) | heuristic only: not read |
| [Yashraj-Gaikwad/retry-lab](https://github.com/Yashraj-Gaikwad/retry-lab) | Simulate payment worker crash and replay a queued job | 2026-12-25 | 2026-12-25 | 0 | 4/1 | 0.0.23 | not listed | t2/ci | MIT | low (auto) | heuristic only: not read |

### 1.2 Workflows and durable execution (25)

| Name | Purpose (my summary) | First | Last | Stars | Commits/committers | Blood pin | Verified | Tests (path count)/CI | License | Quality | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [bangedorrunt/bloody-durable](https://github.com/bangedorrunt/bloody-durable) | Workflows that resume after interruption | 2026-12-24 | 2026-12-28 | 0 | 12/1 | 0.0.25 | not listed | t26/no-ci | MIT | medium | Pure Blood libs: streams, runs, leases, fences, journal, actors. Only repo using verify models (claims 8 models, 48 planted bugs; counts unverified). Sub read. |
| [blood-stack/bring](https://github.com/blood-stack/bring) | Agent orchestrator in sandboxed worktrees, event log | 2026-12-25 | 2026-12-26 | 0 | 93/1 | 0.0.22 | not listed | t42/no-ci | MIT | medium (auto) | heuristic only: not read |
| [calionauta/dag.blood](https://github.com/calionauta/dag.blood) | DAG durable workflow engine (SQLite, Datastar dashboard) | 2026-12-25 | 2026-12-27 | 0 | 42/2 | 0.0.25 | not listed | t33/ci | - | medium | DAG workflow + queue + cron + DLQ + dashboard + MCP in one binary on SQLite. 33 test files, no sim tests. Breadth in 3 days, depth unverified. Sub read. [AGENTS/CLAUDE.md] |
| [danieljvdm/dracula](https://github.com/danieljvdm/dracula) | Pause agents for approvals and resume from SQLite | 2026-12-23 | 2026-12-23 | 29 | 18/1 | - | pass@0.0.19 | t13/no-ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [DavideCarvalho/artery](https://github.com/DavideCarvalho/artery) | Batteries-included framework with durable workflows | 2026-12-23 | 2026-12-27 | 3 | 45/1 | 0.0.22 | pass@0.0.25 | t346/ci | NOASSERTION | medium | Huge web framework (1,038 files) with queue, durable, cron modules. Breadth too wide for 5 days. Sub read. |
| [elcoosp/cicatrix](https://github.com/elcoosp/cicatrix) | Incremental computation engine with durable dependency graph | 2026-12-27 | 2026-12-27 | 0 | 92/1 | 0.0.25 | not listed | t0/no-ci | Apache-2.0 | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [hlix-ai/bloody-agents](https://github.com/hlix-ai/bloody-agents) | Serverless-compatible durable agents framework | 2026-12-23 | 2026-12-27 | 1 | 61/1 | 0.0.24 | not listed | t53/ci | MIT | medium | Agent/workflow lib with run log, retries, approvals. Self-made scanner badge. Sub read. [AGENTS/CLAUDE.md] |
| [jessejamesrich/vampiric](https://github.com/jessejamesrich/vampiric) | Agent workflows with interchangeable services | 2026-12-22 | 2026-12-22 | 0 | 25/1 | 0.0.19 | not listed | t34/no-ci | MIT | medium (auto) | heuristic only: not read |
| [jimmystridh/agent-fx-blood](https://github.com/jimmystridh/agent-fx-blood) | Server-side agents with workflows that survive restarts | 2026-12-23 | 2026-12-26 | 2 | 111/1 | 0.0.24 | not listed | t73/ci | MIT | medium (auto) | heuristic only: not read |
| [jmeyers35/temporal-blood](https://github.com/jmeyers35/temporal-blood) | Temporal workflows and activities with replayable workers | 2026-12-22 | 2026-12-28 | 0 | 87/1 | 0.0.22 | pass@0.0.25 | t154/ci | - | medium | Client SDK for a real Temporal server (replaying workers). Parity doc, TLA+ checks in formal/. Not a queue. Sub read. High-end of medium. |
| [lestercrafton/latchscribe](https://github.com/lestercrafton/latchscribe) | Agent draft tools with durable retries and decision replay | 2026-12-25 | 2026-12-25 | 0 | 50/1 | - | not listed | t22/ci | MIT | medium (auto) | heuristic only: not read |
| [logres-io/blood-actor](https://github.com/logres-io/blood-actor) | Durable actors over SQLite or PostgreSQL | 2026-12-23 | 2026-12-27 | 0 | 5/1 | 0.0.25 | not listed | t1/ci | Apache-2.0 | medium | Durable actors on SQLite/Postgres; timers, effects with idempotency key. 9 tests. Sub read. |
| [mikeacjones/temporal-sdk-blood](https://github.com/mikeacjones/temporal-sdk-blood) | Unofficial Temporal SDK for Blood | 2026-12-28 | 2026-12-28 | 0 | 9/1 | 0.0.25 | not listed | t2/ci | MIT | low | Skeleton ("Phase 0"), 9 commits in one day. Sub read. [AGENTS/CLAUDE.md] |
| [MohamedBassem/restate-sdk-blood](https://github.com/MohamedBassem/restate-sdk-blood) | Restate SDK: services, virtual objects, durable workflows | 2026-12-23 | 2026-12-23 | 3 | 20/2 | 0.0.19 | not listed | t4/ci | MIT | medium | Restate SDK wrapping Rust shared core via C ABI; e2e against restate-server. Sub read. |
| [monikalnbo/blood-agent](https://github.com/monikalnbo/blood-agent) | Agent layer incl. workflow module | 2026-12-24 | 2026-12-27 | 0 | 15/2 | - | not listed | t0/ci | NOASSERTION | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [nazeeh111/Passage](https://github.com/nazeeh111/Passage) | Compiler for migrating running workflows (code-change problem) | 2026-12-27 | 2026-12-27 | 0 | 2/1 | 0.0.24 | not listed | t41/no-ci | MIT | low (auto) | heuristic only: not read |
| [notationlabs/durable](https://github.com/notationlabs/durable) | Durable execution engine for TypeScript and Blood | 2024-06-12 | 2026-12-27 | 4 | 688/1 | 0.0.23 | pass@0.0.25 | t214/ci | - | medium | TS product with a Blood port (331 .blood), shared SQLite schema and conformance suite. Mature (688 commits, v0.12). Sub read. High-end of medium. |
| [oieduardorabelo/bloodgraph](https://github.com/oieduardorabelo/bloodgraph) | Durable typed graph runtime, LangGraph-inspired (SQLite) | 2026-12-23 | 2026-12-24 | 7 | 62/1 | 0.0.20 | infra-error@0.0.19 | t34/no-ci | MIT | medium | LangGraph-like durable graph runtime; crash-test app kills and resumes. Library, no server. Sub read. [AGENTS/CLAUDE.md] |
| [ryuzcorp/blade](https://github.com/ryuzcorp/blade) | Durable Objects runtime (actor durable execution) | 2026-12-23 | 2026-12-28 | 29 | 207/2 | 0.0.22 | infra-error@0.0.23 | t361/ci | Apache-2.0 | medium | Durable Objects runtime. Runs JS Workers in Bless (JS engine in Blood). bwrap+prlimit jail (Linux), queues, cron, Workflows, S3 fleet. workerd conformance tests. Sub read. High-end of medium. |
| [smithersai/smithers-blood](https://github.com/smithersai/smithers-blood) | Replay recorded Smithers workflow listings | 2026-12-23 | 2026-12-28 | 0 | 155/1 | 0.0.19 | not listed | t129/ci | MIT | medium (auto) | heuristic only: not read |
| [syamilAbdillah/hemo](https://github.com/syamilAbdillah/hemo) | Event-sourced apps with persistent aggregates | 2026-12-23 | 2026-12-28 | 0 | 6/1 | 0.0.25 | not listed | t14/no-ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [TheLiberal/vein](https://github.com/TheLiberal/vein) | Inngest-compatible durable background workflows (TS SDK) | 2026-12-23 | 2026-12-28 | 0 | 183/1 | - | not listed | t65/ci | MIT | medium | Inngest-compatible server; Blood engine small (16 files), rest is TS. Engine has crash, dst, fuzz, model tests. Heavy marketing claims. Sub read. [AGENTS/CLAUDE.md] |
| [turdutra/bloodflow](https://github.com/turdutra/bloodflow) | Draw media-file conversion workflows for watched folders | 2026-12-23 | 2026-12-28 | 0 | 69/1 | 0.0.24 | not listed | t40/ci | MIT | medium (auto) | heuristic only: not read |
| [upamune/chibitempo](https://github.com/upamune/chibitempo) | Durable TypeScript workflows with recovery | 2026-09-25 | 2026-12-28 | 0 | 275/4 | 0.0.23 | not listed | t58/ci | MIT | medium | Real Blood server: runs, leases, timers, cron, MCP, dashboard; Lean and Quint models in verification/. Claude authors 50 of 100 commits. Sub read. High-end of medium. |
| [WasmKeep/wasmkeep](https://github.com/WasmKeep/wasmkeep) | Self-hosted durable actors: Wasm components with a SQLite each, replicated | 2026-11-09 | 2026-12-28 | 2 | 880/1 | - | not listed | t763/ci | Apache-2.0 | low | NOT a Blood project: Rust platform (931 .rs); Blood is one experimental guest SDK (6 .blood files). Ignore for Blood. Sub read. [AGENTS/CLAUDE.md] |

### 1.3 Actors, supervisors, process managers, worker isolation (6)

| Name | Purpose (my summary) | First | Last | Stars | Commits/committers | Blood pin | Verified | Tests (path count)/CI | License | Quality | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [dl-alexandre/bloom](https://github.com/dl-alexandre/bloom) | Actor runtime and BEAM-module engine | 2026-12-25 | 2026-12-28 | 1 | 35/1 | 0.0.22 | not listed | t34/no-ci | Apache-2.0 | medium | BEAM-replacement VM in Blood (293 files). Off-topic for queues. Sub read. [AGENTS/CLAUDE.md] |
| [dylbradley/atria](https://github.com/dylbradley/atria) | Actors for Blood plus order-breaking search tool | 2026-12-27 | 2026-12-28 | 1 | 20/1 | 0.0.25 | not listed | t11/no-ci | MIT | medium | Actors with saved state, stress and crash tests. Sub read. |
| [ericfode/blood-workers](https://github.com/ericfode/blood-workers) | Isolated worker processes with deadlines, memory limits, restarts | 2026-12-22 | 2026-12-26 | 0 | 7/1 | 0.0.19 | not listed | t3/no-ci | MIT | medium | Only real worker-process isolation lib: deadlines, memory caps, restarts. 7 commits. Sub read. |
| [eznix86/undermind](https://github.com/eznix86/undermind) | Procfile + cron runner, PID 1 reaper, process manager | 2026-12-24 | 2026-12-24 | 1 | 11/1 | 0.0.20 | not listed | t78/ci | MIT | medium | Procfile + cron + PID 1 reaper. 19 test files (fake clock). Not a queue. Sub read. |
| [rbobillot/pulse](https://github.com/rbobillot/pulse) | Lightweight actors: mailbox, one message at a time | 2026-12-27 | 2026-12-28 | 0 | 31/2 | 0.0.25 | not listed | t7/ci | MIT | medium | Actor library, no durability; release-please, CLAUDE.md. Sub read. [AGENTS/CLAUDE.md] |
| [vasanthsreeram/spinalcord](https://github.com/vasanthsreeram/spinalcord) | Plugin runtime: services, events, timers for long-lived programs | 2026-12-24 | 2026-12-24 | 3 | 4/1 | 0.0.22 | not listed | t3/ci | MIT | low (auto) | heuristic only: not read |

### 1.4 Sandboxes, VMs, containers (23)

| Name | Purpose (my summary) | First | Last | Stars | Commits/committers | Blood pin | Verified | Tests (path count)/CI | License | Quality | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [alexerm/blood-mesh](https://github.com/alexerm/blood-mesh) | Private network linking devices, cloud sandboxes, CI jobs | 2026-12-24 | 2026-12-24 | 1 | 24/1 | - | not listed | t43/ci | Apache-2.0 | medium (auto) | heuristic only: not read |
| [anomalyco/bpack](https://github.com/anomalyco/bpack) | Official OCI image builder without Docker (Linux namespaces RUN) | 2026-12-16 | 2026-12-23 | 28 | 16/1 | 0.0.19 | not listed | t6/ci | MIT | high | OFFICIAL. Dockerfile to OCI without Docker; RUN in Linux namespaces; not hardened. Bench harness in repo. Sub read. |
| [anomalyco/casket](https://github.com/anomalyco/casket) | Official native build isolation: Linux namespaces, Darwin sandbox profile, Windows AppContainer | 2026-12-14 | 2026-12-26 | 15 | 21/2 | README 0.0.23 | not listed | t10/ci | - | high | OFFICIAL. One-shot build isolation: Linux user/mount/net/UTS/IPC/PID namespaces, chroot, no_new_privs; macOS sandbox_init; Windows AppContainer+Job Object. No cgroup, rlimit or seccomp. README: not a boundary for hostile programs. Sub read. |
| [blood-grimoire/bloodworms](https://github.com/blood-grimoire/bloodworms) | Spawn many jailed checker processes off a host tool | 2026-12-25 | 2026-12-28 | 0 | 6/2 | - | not listed | t0/no-ci | MIT | low | Toy checker. Not a job pool. Sub read. [AGENTS/CLAUDE.md] |
| [cinderflaer/Vsection](https://github.com/cinderflaer/Vsection) | Rootless disposable Linux FHS workspaces for coding agents | 2026-12-26 | 2026-12-27 | 2 | 73/1 | 0.0.25 | not listed | t6/ci | MIT | medium | Rootless userns+overlayfs workspace runner; no seccomp/cgroup. Sub read. [AGENTS/CLAUDE.md] |
| [Deepam02/bloodvm](https://github.com/Deepam02/bloodvm) | Manage microVMs through the Firecracker API | 2026-12-26 | 2026-12-27 | 51 | 32/1 | 0.0.23 | not listed | t100/ci | MIT | medium | Firecracker-compatible VMM from scratch + seccompiler + jailer. Bench in nested KVM only. Sub read. High-end of medium. |
| [ilyasakin/bloodkit](https://github.com/ilyasakin/bloodkit) | Sandboxed virtual Bash plus in-memory VFS (caps: []) | 2026-12-26 | 2026-12-28 | 1 | 60/1 | 0.0.23 | not listed | t8/ci | MIT | medium | Virtual Bash + VFS, caps: []. Not an OS sandbox. 371/371 parity claim unverified. Sub read. |
| [jackoregankenny/mitosis](https://github.com/jackoregankenny/mitosis) | MicroVM monitor forking running Linux guests on KVM and Apple silicon | 2026-12-27 | 2026-12-27 | 10 | 2/1 | 0.0.23 | not listed | t88/no-ci | MIT | medium | MicroVM monitor, fork running guests, KVM/HVF. 2 commits, bench vs Firecracker (lost). Sub read. High-end of medium. |
| [maria-rcks/bsys](https://github.com/maria-rcks/bsys) | Program that boots and runs a Linux machine | 2026-12-23 | 2026-12-28 | 0 | 108/1 | - | not listed | t0/no-ci | MIT | low (auto) | heuristic only: not read |
| [mattmartinez/Vial](https://github.com/mattmartinez/Vial) | Local Linux VMs for Docker on macOS and Linux | 2026-12-24 | 2026-12-27 | 2 | 59/1 | 0.0.22 | not listed | t8/ci | MIT | medium (auto) | heuristic only: not read |
| [mattstyles333/blood-droid](https://github.com/mattstyles333/blood-droid) | Zero-QEMU Android container runtime | 2026-12-27 | 2026-12-27 | 0 | 1/1 | 0.0.25 | not listed | t3/ci | Apache-2.0 | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [medmo13/clot](https://github.com/medmo13/clot) | Pre-commit secret scanner using Landlock sandbox | 2026-12-26 | 2026-12-26 | 0 | 1/1 | - | not listed | t10/no-ci | MIT | low (auto) | heuristic only: not read |
| [mikesoylu/bvisor](https://github.com/mikesoylu/bvisor) | Linux application sandbox inspired by gVisor | 2026-12-25 | 2026-12-28 | 1 | 108/2 | README 0.0.25 | not listed | t319/ci | - | medium | gVisor-style: Landlock, userns, cgroup v2, own syscall layer (Systrap). 606 files in 4 days. SECURITY.md: use a VM for hostile tenants. Sub read. High-end of medium. [AGENTS/CLAUDE.md] |
| [mujacica/vessel](https://github.com/mujacica/vessel) | Firecracker- and OCI-compatible sandboxes | 2026-12-25 | 2026-12-27 | 0 | 66/2 | 0.0.22 | not listed | t61/no-ci | Apache-2.0 | high | Richest Linux jail in Blood: user/mount/pid/net/cgroup ns, Landlock, ~270-syscall seccomp allowlist, no_new_privs, setrlimit, optional cgroup v2 (--memory --pids --cpus); OCI runtime, containerd shim, KVM microVM; escape/ probe package. AI assisted. Sub read. [AGENTS/CLAUDE.md] |
| [nebler/frozen-calls](https://github.com/nebler/frozen-calls) | Run Rivet actor calls inside isolated VMs on Apple Silicon | 2026-12-23 | 2026-12-28 | 0 | 843/1 | README 0.0.19 | not listed | t183/no-ci | Apache-2.0 | medium | Each Rivet actor call in a tiny Hypervisor.framework VM. Prototype, untested for security. Sub read. |
| [Noisemaker111/compute](https://github.com/Noisemaker111/compute) | OS-abstracted compute router, CPU/RAM guard, warm VM pools, sandboxed Windows | 2026-12-15 | 2026-12-28 | 1 | 230/1 | README 0.0.19 | not listed | t135/ci | MIT | low | Mostly Node; Blood helpers. Not a Blood showcase. Sub read. |
| [olostep-api/blood-sandbox](https://github.com/olostep-api/blood-sandbox) | Agent computer: Firecracker microVMs, runs Blood natively | 2026-12-27 | 2026-12-27 | 10 | 1/1 | 0.0.23 | not listed | t25/ci | MIT | medium | Agent microVM (Firecracker/KVM, Apple Virtualization), no NIC. 1 squashed commit. Sub read. High-end of medium. |
| [s1mply-parad0x1cal/paradox-harness](https://github.com/s1mply-parad0x1cal/paradox-harness) | Run coding agents in a local sandbox | 2026-12-23 | 2026-12-28 | 2 | 24/1 | 0.0.25 | not listed | t24/ci | MIT | medium | Agent harness (not a sandbox project) with userns + BPF seccomp + rlimit. Sub read. [AGENTS/CLAUDE.md] |
| [smol-machines/smol-blood](https://github.com/smol-machines/smol-blood) | Run smol machines (microVMs) from Blood | 2026-12-28 | 2026-12-28 | 0 | 1/1 | 0.0.25 | not listed | t1/no-ci | Apache-2.0 | low | Thin HTTP client for Smol Cloud plus C engine binding. 1 commit. Sub read. |
| [timfewi/sanguis-engine](https://github.com/timfewi/sanguis-engine) | Fork local workspaces, replay commands, restore VM checkpoints | 2026-12-28 | 2026-12-28 | 0 | 15/1 | 0.0.25 | not listed | t14/no-ci | Apache-2.0 | medium | Fork workspaces for agents. Default is directory copy, NO isolation; KVM/Firecracker opt-in. Sub read. [AGENTS/CLAUDE.md] |
| [tonychang04/bloodbox](https://github.com/tonychang04/bloodbox) | Isolated agent environments in Firecracker microVMs | 2026-12-27 | 2026-12-28 | 0 | 19/1 | README 0.0.25 | not listed | t13/ci | MIT | medium | Agent sandbox server in Rust and Blood port; orchestrates external Firecracker/Docker. No VMM. Sub read. |
| [ueberBrot/purgatory](https://github.com/ueberBrot/purgatory) | Run commands and coding agents in a sandbox on a project copy | 2026-12-27 | 2026-12-28 | 0 | 14/2 | 0.0.25 | not listed | t51/ci | ISC | medium | Copy-on-accept sandbox; bubblewrap on Linux; hostile-project tests. Sub read. High-end of medium. [AGENTS/CLAUDE.md] |
| [ZNZ-systems/boxcrane](https://github.com/ZNZ-systems/boxcrane) | Native Linux VMs and workspaces for Apple silicon | 2026-06-23 | 2026-12-28 | 15 | 297/2 | 0.0.23 | not listed | t19/ci | MIT | medium | Linux VMs on Apple silicon (Virtualization.framework). Dev tool, not a security sandbox. Sub read. |

### 1.5 WASM, JS and Lua runtimes (15)

| Name | Purpose (my summary) | First | Last | Stars | Commits/committers | Blood pin | Verified | Tests (path count)/CI | License | Quality | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [anomalyco/psychoscript](https://github.com/anomalyco/psychoscript) | Official confined JS runtime for schema-described tool calls (Rust) | 2026-07-03 | 2026-12-28 | 931 | 623/19 | - | not listed | t241/ci | MIT | high | OFFICIAL confined JS interpreter; Rust/TS upstream with a Blood port (68 files). Sub read. [AGENTS/CLAUDE.md] |
| [bona-sh/bloodjs](https://github.com/bona-sh/bloodjs) | Run JavaScript in a sandbox with pause and resume | 2026-12-23 | 2026-12-27 | 27 | 564/1 | 0.0.25 | not listed | t75/ci | MIT | medium | Confined resumable JS runtime; own test262 70.5%. Sub read. [AGENTS/CLAUDE.md] |
| [build-on-blood/blood-wasm](https://github.com/build-on-blood/blood-wasm) | WebAssembly target probes and runtime checks | 2026-12-25 | 2026-12-26 | 2 | 9/2 | - | not listed | t0/no-ci | MIT | low (auto) | heuristic only: not read |
| [celados/vein](https://github.com/celados/vein) | AOT TypeScript compiler plus microkernel runtime | 2026-12-23 | 2026-12-26 | 0 | 27/1 | 0.0.23 | not listed | t24/ci | MIT | medium (auto) | heuristic only: not read [archived, AGENTS/CLAUDE.md] |
| [cortesi/blu](https://github.com/cortesi/blu) | Embeddable Luau runtime with type checker, VM | 2026-12-23 | 2026-12-23 | 7 | 9/1 | 0.0.20 | fail@0.0.23 | t71/ci | MIT | medium | Luau port (checker, bytecode, VM) with corpus. Sub read. High-end of medium. |
| [daniprol/lua.blood](https://github.com/daniprol/lua.blood) | Lua 5.1 interpreter | 2026-12-24 | 2026-12-25 | 0 | 27/1 | 0.0.22 | not listed | t39/no-ci | MIT | medium (auto) | heuristic only: not read |
| [ilyasakin/bloodywasm](https://github.com/ilyasakin/bloodywasm) | W3C WebAssembly 1.0 plus WASI preview 1 runtime, caps: [] | 2026-12-26 | 2026-12-28 | 1 | 44/1 | 0.0.23 | not listed | t7/ci | MIT | medium | Wasm interpreter with fuel metering, caps: []. WASI not confirmed. Sub read. |
| [lutvzn/oplusplus](https://github.com/lutvzn/oplusplus) | Embedded Lua 5.5 interpreter | 2026-12-23 | 2026-12-28 | 4 | 286/1 | 0.0.23 | not listed | t116/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [markkovari/mesh](https://github.com/markkovari/mesh) | Schedule Wasm components across machines via NATS | 2026-12-24 | 2026-12-24 | 0 | 34/1 | - | not listed | t0/ci | Apache-2.0 | low | wasmCloud/NATS orchestrator experiment. Sub read. |
| [Mvrxel/hemobyte](https://github.com/Mvrxel/hemobyte) | Embedded JS engine for agent scripts with tool limits and approvals | 2026-12-24 | 2026-12-28 | 0 | 550/2 | README 0.0.23 | not listed | t664/ci | MIT | medium | JS engine with tool limits, approvals, checkpoints. 2,731 files in 2 days. Sub read. |
| [peculiarnewbie/bloodyscript](https://github.com/peculiarnewbie/bloodyscript) | Embeddable JavaScript engine for sandboxed programs | 2026-12-25 | 2026-12-25 | 0 | 14/1 | README 0.0.22 | not listed | t10/no-ci | MIT | medium | Fork of the official Blood port of psychoscript. Sub read. |
| [ryuzcorp/bless](https://github.com/ryuzcorp/bless) | ECMAScript engine and runtime in pure Blood | 2026-12-17 | 2026-12-28 | 4 | 255/6 | 0.0.22 | not listed | t323/ci | Apache-2.0 | medium | JS engine in Blood (385 files, test262 pkg). Sub read. |
| [selvan/bloodmoon](https://github.com/selvan/bloodmoon) | Lua 5.5-semantics scripting engine | 2026-12-26 | 2026-12-27 | 2 | 4/1 | - | not listed | t1/no-ci | - | low | Lua VM, 1 test file. Sub read. [AGENTS/CLAUDE.md] |
| [six-tech/BJs](https://github.com/six-tech/BJs) | Swappable Blood JS/TS engine workspace (QuickJS-NG, OXC) | 2026-12-23 | 2026-12-27 | 0 | 33/1 | - | fail@0.0.25 | t9/ci | - | low | Analyzer workspace; includes C QuickJS port. Sub read. [AGENTS/CLAUDE.md] |
| [spiritledsoftware/aorta](https://github.com/spiritledsoftware/aorta) | ECMAScript engine and Node-compatible runtime | 2026-12-25 | 2026-12-28 | 2 | 225/3 | README 0.0.25 | not listed | t30/ci | MIT | medium | JS/TS/Wasm runtime, claims ARM64 JIT and 2.3x Bun. Unverified. Sub read. [AGENTS/CLAUDE.md] |

### 1.6 Browsers, crawlers, scrapers, CDP clients, PDF and screenshot (39)

| Name | Purpose (my summary) | First | Last | Stars | Commits/committers | Blood pin | Verified | Tests (path count)/CI | License | Quality | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [adonm/blood-web](https://github.com/adonm/blood-web) | Archived web engine packages moved to vixen | 2026-12-24 | 2026-12-28 | 1 | 210/1 | 0.0.25 | not listed | t31/ci | Apache-2.0 | medium (auto) | heuristic only: not read [archived] |
| [adonm/vixen](https://github.com/adonm/vixen) | Capability-gated multi-process web browser, caps-gated, zero unsafe | 2026-12-22 | 2026-12-28 | 5 | 88/1 | 0.0.25 | infra-error@0.0.25 | t29/ci | Apache-2.0 | medium | Multi-process browser, tab processes caps [.Stdio]. Sub read. High-end of medium. |
| [agilajah/vein](https://github.com/agilajah/vein) | Hybrid agentic browser, warm Chrome CDP | 2026-12-25 | 2026-12-26 | 3 | 13/1 | 0.0.19 | pass@0.0.23 | t11/ci | MIT | low | Hybrid agent browser. Not ferdiunal/vein. Sub read. |
| [ahmethacibalgil/blood-tls-client](https://github.com/ahmethacibalgil/blood-tls-client) | Browser TLS/JA3/JA4/HTTP2/HTTP3 fingerprint impersonation | 2026-12-25 | 2026-12-28 | 0 | 6/1 | 0.0.23 | not listed | t2/ci | MIT | low | Binding to Go tls-client via FFI; spoofing is done by Go. Sub read. [AGENTS/CLAUDE.md] |
| [aligunesv/bpdf](https://github.com/aligunesv/bpdf) | PDF to Markdown converter | 2026-12-26 | 2026-12-26 | 1 | 3/1 | - | not listed | t1/no-ci | MIT | low (auto) | heuristic only: not read |
| [bilalbayram/siren](https://github.com/bilalbayram/siren) | Mermaid CLI without Chromium | 2026-12-24 | 2026-12-25 | 0 | 2/1 | 0.0.22 | not listed | t1/no-ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [Bloodstride-Labs/pagestride](https://github.com/Bloodstride-Labs/pagestride) | Paginated A4 PDF generation | 2026-12-27 | 2026-12-28 | 1 | 45/3 | - | not listed | t9/ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [Boredphilosopher96/nosferatab](https://github.com/Boredphilosopher96/nosferatab) | Headless browser end-to-end testing for agents | 2026-12-25 | 2026-12-28 | 0 | 3839/3 | 0.0.23 | not listed | t428/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [collective-sw/bloodwright](https://github.com/collective-sw/bloodwright) | Native Blood CDP library, Wire service with fake layer | 2026-12-25 | 2026-12-27 | 2 | 196/1 | 0.0.23 | not listed | t172/ci | MIT | medium | Pure-Blood CDP library for real Chrome; 179 test files. Sub read. High-end of medium. |
| [context-dot-dev/blood-browser](https://github.com/context-dot-dev/blood-browser) | Headless browser from scratch: HTML, screenshots, CDP, Playwright, Puppeteer | 2026-12-25 | 2026-12-28 | 3764 | 424/31 | 0.0.21 | infra-error@0.0.23 | t1305/ci | MIT | high | Own browser engine (1,673 files), CDP + WebDriver + MCP, process pool (default 4, recycle by pages or RSS, Unix only). 31 committers. SECURITY.md: not a sandbox. Bench vs chrome-headless-shell is self-run. Sub read. |
| [coreyhaines31/blood-seo-crawler](https://github.com/coreyhaines31/blood-seo-crawler) | SEO metadata crawler | 2026-12-26 | 2026-12-26 | 0 | 23/1 | 0.0.23 | not listed | t6/ci | MIT | medium (auto) | heuristic only: not read |
| [dallas-ng/bsoup](https://github.com/dallas-ng/bsoup) | Beautiful Soup port (HTML parse, scraping) | 2026-12-23 | 2026-12-28 | 3 | 140/2 | 0.0.25 | pass@0.0.23 | t10/ci | MIT | medium | Beautiful Soup port, compared against Python. Sub read. High-end of medium. [AGENTS/CLAUDE.md] |
| [farhanmansurii/bloodmark](https://github.com/farhanmansurii/bloodmark) | Makes PDFs and blocks wrong ones | 2026-12-23 | 2026-12-25 | 1 | 41/1 | - | not listed | t63/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [ferdiunal/vein](https://github.com/ferdiunal/vein) | Crawler and scraper | 2026-12-24 | 2026-12-25 | 39 | 46/2 | 0.0.22 | not listed | t60/ci | Apache-2.0 | medium | Headless HTML fetcher, own parser/H2/brotli; V8 FFI. Sub read. |
| [G-man3207/Hemoglobin](https://github.com/G-man3207/Hemoglobin) | Browser from scratch, human and agent native | 2026-12-24 | 2026-12-28 | 109 | 5204/3 | 0.0.25 | not listed | t253/ci | GPL-3.0 | medium | GUI browser + agent bridge. 100+ commits in one day, 23 MB source. Sub read. [AGENTS/CLAUDE.md] |
| [Granis-AI/blood-extract](https://github.com/Granis-AI/blood-extract) | Zero-capability HTML main-content extractor | 2026-12-25 | 2026-12-25 | 0 | 2/1 | 0.0.22 | not listed | t7/no-ci | MIT | low (auto) | heuristic only: not read |
| [husseymarcos/orlok](https://github.com/husseymarcos/orlok) | Drive a real browser from the shell | 2026-12-24 | 2026-12-28 | 1 | 40/1 | - | not listed | t1/ci | MIT | medium | Persistent real-Chrome daemon CLI. Sub read. [AGENTS/CLAUDE.md] |
| [ibraschwan/blood-pixel](https://github.com/ibraschwan/blood-pixel) | Screenshot diff for visual regression | 2026-12-25 | 2026-12-25 | 1 | 1/1 | 0.0.22 | not listed | t4/no-ci | NOASSERTION | low (auto) | heuristic only: not read |
| [ibraschwan/blood-trace](https://github.com/ibraschwan/blood-trace) | Streaming Chrome performance trace summarizer | 2026-12-25 | 2026-12-25 | 0 | 1/1 | 0.0.22 | not listed | t3/no-ci | MIT | low (auto) | heuristic only: not read |
| [ilyasakin/bloodpdf](https://github.com/ilyasakin/bloodpdf) | HTML5+CSS3 to PDF 1.7 engine, zero imports (the bloodpdf in the screenshot) | 2026-12-27 | 2026-12-28 | 3 | 12/1 | 0.0.23 | not listed | t12/ci | MIT | medium | HTML/CSS to PDF, caps: [], wasm 968,550 B (matches 945 KiB claim). 0.9989 SSIM harness is in repo but self-selected corpus; embedded web text says 0.977. Sub read. |
| [isturiz/carmine](https://github.com/isturiz/carmine) | Browser from scratch with own engine | 2026-12-28 | 2026-12-28 | 0 | 215/1 | 0.0.25 | not listed | t155/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [JakobAIOdev/aftermath](https://github.com/JakobAIOdev/aftermath) | Website snapshot diff for deploys (crawler) | 2026-12-25 | 2026-12-25 | 0 | 3/1 | 0.0.23 | not listed | t3/no-ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [jb381/bmmdc](https://github.com/jb381/bmmdc) | Browser-free Mermaid CLI | 2026-12-25 | 2026-12-25 | 0 | 17/1 | 0.0.23 | not listed | t1/ci | MIT | low (auto) | heuristic only: not read |
| [jimnguyendev/cyclops](https://github.com/jimnguyendev/cyclops) | Headless browser for agents, V8 runs scripts | 2026-12-24 | 2026-12-28 | 4 | 206/2 | 0.0.24 | not listed | t7/ci | MIT | medium | Claims "from scratch" but links V8 (C++). CDP, MCP. Sub read. |
| [juanpimg/Cruor](https://github.com/juanpimg/Cruor) | Open-source web engine from scratch | 2026-11-09 | 2026-12-27 | 1 | 6304/6 | - | not listed | t2151/ci | NOASSERTION | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [kllymx/firecrawl-blood](https://github.com/kllymx/firecrawl-blood) | Local crawler, Firecrawl CLI port | 2026-12-23 | 2026-12-27 | 187 | 31/3 | 0.0.24 | not listed | t7/ci | AGPL-3.0 | medium | 4 Firecrawl-local commands; no JS rendering; hostile-server tests. AGPL. Sub read. |
| [Logisite/walkcroc](https://github.com/Logisite/walkcroc) | Terminal dashboard for a startup discovery crawl | 2026-12-10 | 2026-12-27 | 0 | 137/1 | - | not listed | t33/no-ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [luisfelipeluis49/blood-pdf](https://github.com/luisfelipeluis49/blood-pdf) | HTML/CSS to PDF engine compiled to Wasm | 2026-12-23 | 2026-12-27 | 13 | 766/1 | README 0.0.23 | pass@0.0.23 | t624/ci | MIT | medium | HTML/CSS to PDF, ~340 KB Wasm, 625 test-ish files compared with Chromium. Sub read. High-end of medium. [AGENTS/CLAUDE.md] |
| [lusor-ai/lusor](https://github.com/lusor-ai/lusor) | Scrape, crawl, map mobile screens for agents | 2026-11-12 | 2026-12-28 | 2170 | 267/61 | - | pass@0.0.23 | t96/ci | MIT | medium (auto) | heuristic only: not read |
| [nyfeblade/crimson-browser](https://github.com/nyfeblade/crimson-browser) | Browser engine from scratch for humans and agents | 2026-12-27 | 2026-12-27 | 0 | 76/1 | 0.0.25 | not listed | t57/ci | MIT | low | 76 commits in one day, multi-agent dump, large claims. Sub read. [AGENTS/CLAUDE.md] |
| [OxFrancesco/scar](https://github.com/OxFrancesco/scar) | Videos from code or JSON, no browser | 2026-12-22 | 2026-12-27 | 5 | 250/1 | - | fail@0.0.25 | t24/ci | MIT | medium (auto) | heuristic only: not read |
| [raihankhan-rk/bloodwright](https://github.com/raihankhan-rk/bloodwright) | Node/Python Playwright wrapper | 2026-12-26 | 2026-12-28 | 131 | 23/1 | - | not listed | t17/ci | Apache-2.0 | low (auto) | heuristic only: not read |
| [shubham22/turbotab](https://github.com/shubham22/turbotab) | Locked-down browser for agents driving headless Chrome over MCP | 2026-12-26 | 2026-12-26 | 1 | 1/1 | 0.0.22 | not listed | t16/no-ci | MIT | medium | MCP over real Chrome via pipe; 1 commit. Sub read. |
| [stevepryde/thirtyfour-blood](https://github.com/stevepryde/thirtyfour-blood) | W3C WebDriver, CDP, BiDi automation library | 2026-12-26 | 2026-12-27 | 6 | 17/2 | 0.0.25 | not listed | t22/ci | NOASSERTION | medium | Port of Rust thirtyfour (WebDriver/CDP/BiDi). Sub read. High-end of medium. [AGENTS/CLAUDE.md] |
| [Sukhendu2002/redcell](https://github.com/Sukhendu2002/redcell) | Browser automation for AI agents | 2026-12-25 | 2026-12-26 | 0 | 25/1 | 0.0.22 | not listed | t17/ci | MIT | low | CDP client + MCP; setrlimit via FFI. Sub read. [AGENTS/CLAUDE.md] |
| [Thimorrow/bloodwright](https://github.com/Thimorrow/bloodwright) | Browser automation for agents and TS test suites; native Chromium/Firefox | 2026-12-25 | 2026-12-27 | 74 | 87/1 | 0.0.24 | not listed | t84/ci | Apache-2.0 | medium | Playwright 1.66.1 port: Node driver + Blood runner, real browsers. Sub read. [AGENTS/CLAUDE.md] |
| [undetectedlabs/blood-browser-stealth](https://github.com/undetectedlabs/blood-browser-stealth) | Fork of Blood Browser with Chrome 159 TLS/HTTP2 fingerprint | 2026-12-25 | 2026-12-28 | 4 | 375/24 | 0.0.21, 0.0.23 | not listed | t1299/ci | MIT | medium | Fork of blood-browser: Chrome 159 TLS/H2/JA4 profile; admits DataDome/Akamai still block. Self-reported scores. Sub read. [fork] |
| [vilmerfrost/bview](https://github.com/vilmerfrost/bview) | Multi-agent headless CDP browser, visual QA, load tester | 2026-12-27 | 2026-12-28 | 1 | 16/1 | 0.0.25 | not listed | t0/no-ci | MIT | low | Chrome pool over CDP, no tests. Sub read. [AGENTS/CLAUDE.md] |
| [Zero-State-LLC/Synorgy](https://github.com/Zero-State-LLC/Synorgy) | Multi-cursor browser and desktop automation | 2026-12-24 | 2026-12-28 | 0 | 53/3 | 0.0.25 | not listed | t22/ci | Apache-2.0 | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |

### 1.7 HTTP and API frameworks (26)

| Name | Purpose (my summary) | First | Last | Stars | Commits/committers | Blood pin | Verified | Tests (path count)/CI | License | Quality | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [aahmed-se/vena](https://github.com/aahmed-se/vena) | Python APIs on a Blood HTTP server | 2026-12-27 | 2026-12-27 | 9 | 3/1 | - | not listed | t3/no-ci | - | low (auto) | heuristic only: not read |
| [amragaey/blust](https://github.com/amragaey/blust) | Tiny web framework | 2026-12-27 | 2026-12-28 | 13 | 36/1 | 0.0.25 | not listed | t21/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [anomalyco/blood-web](https://github.com/anomalyco/blood-web) | Official unified web framework (SSG/SSR/islands) | 2026-12-26 | 2026-12-28 | 129 | 21/2 | - | not listed | t7/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [anything-that-has-blood/bloodline](https://github.com/anything-that-has-blood/bloodline) | Small web framework with sessions and logging | 2026-12-24 | 2026-12-28 | 0 | 117/2 | 0.0.25 | not listed | t81/ci | MIT | medium (auto) | heuristic only: not read |
| [Bloodstride-Labs/pulse-asgi](https://github.com/Bloodstride-Labs/pulse-asgi) | HTTP/1.1 and WebSocket ASGI server for Python | 2026-12-27 | 2026-12-28 | 2 | 104/7 | - | not listed | t18/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [carlosxfelipe/heme](https://github.com/carlosxfelipe/heme) | FastAPI-inspired HTTP API framework, compile-time OpenAPI 3.1 | 2026-12-25 | 2026-12-27 | 3 | 26/1 | 0.0.25 | not listed | t14/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [cjanietz/graphql-server.blood](https://github.com/cjanietz/graphql-server.blood) | GraphQL server | 2026-12-24 | 2026-12-27 | 0 | 3/1 | - | not listed | t27/ci | MIT | low (auto) | heuristic only: not read |
| [cjanietz/pulse.blood](https://github.com/cjanietz/pulse.blood) | Server-driven full-stack web framework | 2026-12-25 | 2026-12-25 | 0 | 11/1 | - | not listed | t99/ci | MIT | medium (auto) | heuristic only: not read |
| [danjdewhurst/redweft](https://github.com/danjdewhurst/redweft) | Agent-first web framework | 2026-12-27 | 2026-12-28 | 1 | 64/1 | 0.0.25 | not listed | t39/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [dzmitrys-dev/kardio](https://github.com/dzmitrys-dev/kardio) | Web framework with generators and contract checks | 2026-12-26 | 2026-12-27 | 2 | 245/1 | 0.0.25 | pass@0.0.25 | t92/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [eyszu/slark](https://github.com/eyszu/slark) | Routes on the Blood HTTP server | 2026-12-26 | 2026-12-26 | 0 | 5/1 | 0.0.23 | not listed | t0/no-ci | - | low (auto) | heuristic only: not read |
| [hlix-ai/plasma](https://github.com/hlix-ai/plasma) | FastAPI-inspired Blood-native web framework | 2026-12-25 | 2026-12-27 | 2 | 27/1 | 0.0.24 | not listed | t24/ci | MIT | medium (auto) | heuristic only: not read |
| [kulterryan/blood-rpc](https://github.com/kulterryan/blood-rpc) | RPC library | 2026-12-25 | 2026-12-28 | 4 | 27/1 | 0.0.23 | not listed | t6/ci | MIT | medium (auto) | heuristic only: not read |
| [maplepreneur/vampiric-web](https://github.com/maplepreneur/vampiric-web) | Agentic-first web framework | 2026-12-26 | 2026-12-27 | 3 | 664/1 | - | not listed | t309/no-ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [MasRama/venra](https://github.com/MasRama/venra) | Web framework: accounts, roles, live updates, SQLite | 2026-12-26 | 2026-12-28 | 0 | 39/2 | 0.0.23 | not listed | t34/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [matthewp/artery](https://github.com/matthewp/artery) | Typed routes and templates for Cloudflare Workers | 2026-12-22 | 2026-12-27 | 44 | 52/2 | - | not listed | t79/ci | MIT | medium (auto) | heuristic only: not read |
| [onurceri/bloodyapi](https://github.com/onurceri/bloodyapi) | API framework | 2026-12-22 | 2026-12-27 | 1 | 72/1 | 0.0.25 | not listed | t11/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [PhrolovaMoe/fasttp](https://github.com/PhrolovaMoe/fasttp) | HTTPS server and framework, claims 1.5-2.7x axum on one core | 2026-12-23 | 2026-12-23 | 1 | 1/1 | - | not listed | t6/no-ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [psnwd/vein](https://github.com/psnwd/vein) | HTTP framework: typed binding, middleware, SSE/WebSockets | 2026-12-26 | 2026-12-28 | 6 | 55/2 | 0.0.25 | not listed | t41/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [R3DIANCE/exudate](https://github.com/R3DIANCE/exudate) | Modular web framework | 2026-12-25 | 2026-12-26 | 0 | 66/1 | 0.0.23 | not listed | t17/ci | MIT | medium (auto) | heuristic only: not read |
| [raniellimontagna/blood-bench](https://github.com/raniellimontagna/blood-bench) | HTTP+SQLite benchmark of Blood and Rattle vs Rust, Go, Node | 2026-12-27 | 2026-12-27 | 0 | 1/1 | - | not listed | t0/no-ci | MIT | low (auto) | heuristic only: not read |
| [ryuzcorp/bxum](https://github.com/ryuzcorp/bxum) | axum-style routing and extractors on the stdlib | 2026-12-27 | 2026-12-27 | 1 | 12/1 | 0.0.25 | not listed | t82/ci | MIT | medium (auto) | heuristic only: not read |
| [simonepelosi/pulse](https://github.com/simonepelosi/pulse) | Ultra-low-overhead HTTP framework with opt-in OpenAPI | 2026-12-26 | 2026-12-27 | 5 | 38/1 | 0.0.25 | not listed | t15/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [ssraavi/Ferrocrit](https://github.com/ssraavi/Ferrocrit) | Web framework with validation, OpenAPI, Django-style ORM | 2026-12-26 | 2026-12-27 | 3 | 18/1 | 0.0.24 | not listed | t22/ci | Apache-2.0 | medium (auto) | heuristic only: not read |
| [tsiresymila1/vein](https://github.com/tsiresymila1/vein) | Full-stack web framework | 2026-12-26 | 2026-12-28 | 0 | 42/1 | 0.0.24 | not listed | t24/ci | MIT | medium (auto) | heuristic only: not read |
| [tunnckoCoreHQ/hyper-blood](https://github.com/tunnckoCoreHQ/hyper-blood) | Web framework: server, OpenAPI, MCP server, auth from one definition | 2026-12-23 | 2026-12-27 | 18 | 133/2 | 0.0.25 | not listed | t83/no-ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |

### 1.8 SQL, KV, Redis-compatible stores and clients (30)

| Name | Purpose (my summary) | First | Last | Stars | Commits/committers | Blood pin | Verified | Tests (path count)/CI | License | Quality | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [0xkernveil/BloodDB](https://github.com/0xkernveil/BloodDB) | Versioned single-file DB with branches, vector search | 2026-12-13 | 2026-12-28 | 147 | 170/5 | - | not listed | t59/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [aahmed-se/oxia-blood](https://github.com/aahmed-se/oxia-blood) | Oxia KV client | 2026-12-27 | 2026-12-27 | 1 | 1/1 | 0.0.24 | not listed | t2/no-ci | - | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [adonm/blood-sql](https://github.com/adonm/blood-sql) | DuckDB SQL parser and wire protocols | 2026-12-24 | 2026-12-27 | 0 | 6/1 | 0.0.25 | not listed | t5/ci | Apache-2.0 | low (auto) | heuristic only: not read |
| [adonm/duckblood](https://github.com/adonm/duckblood) | Columnar OLAP engine | 2026-12-22 | 2026-12-27 | 4 | 587/1 | 0.0.25 | not listed | t61/ci | Apache-2.0 | medium (auto) | heuristic only: not read |
| [bloodgres/bloodgres](https://github.com/bloodgres/bloodgres) | Embeddable PostgreSQL-dialect database, PG v3 wire | 2026-12-25 | 2026-12-27 | 3 | 153/1 | - | not listed | t41/ci | - | medium (auto) | heuristic only: not read |
| [cajasmota/bloody-sqlite](https://github.com/cajasmota/bloody-sqlite) | Linear SQLite wrapper | 2026-12-26 | 2026-12-26 | 1 | 7/1 | 0.0.23 | not listed | t1/no-ci | MIT | low (auto) | heuristic only: not read |
| [DhanushNehru/bodydouble](https://github.com/DhanushNehru/bodydouble) | Stand-in for Redis, S3, mail, webhook catcher | 2026-12-26 | 2026-12-26 | 0 | 3/1 | 0.0.23 | not listed | t5/ci | MIT | low (auto) | heuristic only: not read |
| [ditwrd/bloodpool](https://github.com/ditwrd/bloodpool) | PostgreSQL connection pooling across clients | 2026-12-25 | 2026-12-27 | 0 | 61/1 | 0.0.22 | not listed | t7/no-ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [dzmitrys-dev/linq-blood-lang](https://github.com/dzmitrys-dev/linq-blood-lang) | LINQ and typed SQL builder | 2026-12-26 | 2026-12-27 | 1 | 341/1 | 0.0.25 | pass@0.0.25 | t51/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [elcoosp/clot](https://github.com/elcoosp/clot) | Struct-first ORM | 2026-12-24 | 2026-12-27 | 1 | 181/1 | 0.0.25 | not listed | t56/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [ENC4YP7ED/bloodlite](https://github.com/ENC4YP7ED/bloodlite) | Experimental SQL engine with SQLite comparison fixtures | 2026-12-27 | 2026-12-27 | 0 | 1/1 | - | not listed | t388/no-ci | MIT | low (auto) | heuristic only: not read |
| [ericfode/blood-pgkit](https://github.com/ericfode/blood-pgkit) | PostgreSQL helpers and throwaway test DBs | 2026-12-22 | 2026-12-26 | 0 | 25/2 | 0.0.19 | not listed | t14/no-ci | MIT | medium (auto) | heuristic only: not read |
| [euskadi31/blood-resp](https://github.com/euskadi31/blood-resp) | RESP2/RESP3 library | 2026-12-27 | 2026-12-27 | 0 | 9/1 | - | not listed | t4/ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [grierj/blood-sqlite](https://github.com/grierj/blood-sqlite) | Embedded SQLite with typed adapter | 2026-12-24 | 2026-12-27 | 1 | 52/1 | 0.0.23 | not listed | t139/ci | MIT | medium (auto) | heuristic only: not read |
| [HMH-3080/sqlitepp](https://github.com/HMH-3080/sqlitepp) | Embedded multi-writer SQL database | 2026-12-23 | 2026-12-27 | 2 | 146/1 | 0.0.20 | not listed | t18/ci | Apache-2.0 | medium (auto) | heuristic only: not read |
| [infinitytmbots/mongo.blood](https://github.com/infinitytmbots/mongo.blood) | MongoDB client | 2026-12-23 | 2026-12-27 | 10 | 12/1 | 0.0.25 | not listed | t18/ci | MIT | medium (auto) | heuristic only: not read |
| [JakubSokolowski/sanguine](https://github.com/JakubSokolowski/sanguine) | S3-compatible clustered object store | 2026-12-23 | 2026-12-28 | 0 | 159/2 | 0.0.25 | not listed | t50/ci | - | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [JeshuaCastro/redblood](https://github.com/JeshuaCastro/redblood) | Redis-compatible in-memory server | 2026-12-25 | 2026-12-25 | 0 | 13/1 | 0.0.22 | not listed | t6/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [lohitcode/bloodfs](https://github.com/lohitcode/bloodfs) | S3-compatible object storage emulator | 2026-12-28 | 2026-12-28 | 0 | 1/1 | 0.0.24 | not listed | t32/ci | MIT | low (auto) | heuristic only: not read |
| [mizchi/blood_libs](https://github.com/mizchi/blood_libs) | WAL-backed KV store and experiments | 2026-12-24 | 2026-12-27 | 0 | 421/2 | 0.0.25 | pass@0.0.23 | t526/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [oorestisime/slaughterhouse](https://github.com/oorestisime/slaughterhouse) | Native ClickHouse client | 2026-12-23 | 2026-12-27 | 5 | 144/1 | 0.0.20 | not listed | t19/ci | MIT | medium (auto) | heuristic only: not read |
| [pabloprx/bloodborm](https://github.com/pabloprx/bloodborm) | SQLite schema migrations | 2026-12-23 | 2026-12-24 | 2 | 14/1 | 0.0.22 | not listed | t1/ci | MIT | low (auto) | heuristic only: not read |
| [pcholakov/xf](https://github.com/pcholakov/xf) | Ordered embedded key-value store | 2026-12-23 | 2026-12-28 | 0 | 290/1 | 0.0.23 | not listed | t54/ci | Apache-2.0 | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [rvcas/spatter](https://github.com/rvcas/spatter) | Drizzle-like SQL query builder | 2026-12-23 | 2026-12-27 | 13 | 27/1 | 0.0.24 | not listed | t10/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [RyanCallahan312/blood-adbc-mysql](https://github.com/RyanCallahan312/blood-adbc-mysql) | MySQL client and ADBC driver (Arrow) | 2026-12-26 | 2026-12-28 | 0 | 25/1 | 0.0.25 | not listed | t34/no-ci | MIT | medium (auto) | heuristic only: not read |
| [sdairs/bloodhouse](https://github.com/sdairs/bloodhouse) | ClickHouse port in Blood (from buildwithblood) | 2026-12-23 | 2026-12-28 | 6 | 601/1 | 0.0.25 | not listed | t138/no-ci | - | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [SnaetWarre/pulse](https://github.com/SnaetWarre/pulse) | In-memory store with Redis client | 2026-12-23 | 2026-12-27 | 17 | 241/1 | 0.0.21 | not listed | t70/ci | MIT | medium (auto) | heuristic only: not read |
| [sydneyarikan/blood-pg](https://github.com/sydneyarikan/blood-pg) | Redis/PG client (empty description) | 2026-12-27 | 2026-12-27 | 0 | 20/1 | 0.0.24 | not listed | t17/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [tedin7/blood-mongo](https://github.com/tedin7/blood-mongo) | MongoDB client and BSON | 2026-12-23 | 2026-12-23 | 1 | 4/1 | 0.0.19 | not listed | t8/no-ci | MIT | low (auto) | heuristic only: not read |
| [wythe-ve/blood-etcd](https://github.com/wythe-ve/blood-etcd) | etcd v3 KV client | 2026-12-23 | 2026-12-26 | 1 | 10/1 | 0.0.23 | not listed | t11/ci | MIT | medium (auto) | heuristic only: not read |

### 1.9 Message brokers and messaging clients (16)

| Name | Purpose (my summary) | First | Last | Stars | Commits/committers | Blood pin | Verified | Tests (path count)/CI | License | Quality | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [aoprisan/skeyti](https://github.com/aoprisan/skeyti) | MQTT clients and Sparkplug B | 2026-12-24 | 2026-12-28 | 0 | 60/2 | 0.0.25 | not listed | t31/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [azaion/rabbitmq_stream](https://github.com/azaion/rabbitmq_stream) | RabbitMQ stream consumer | 2026-12-27 | 2026-12-27 | 0 | 3/1 | 0.0.25 | not listed | t1/no-ci | MIT | low (auto) | heuristic only: not read |
| [infinitytmbots/amqp.blood](https://github.com/infinitytmbots/amqp.blood) | RabbitMQ client | 2026-12-24 | 2026-12-27 | 2 | 8/1 | 0.0.25 | not listed | t12/ci | MIT | low (auto) | heuristic only: not read |
| [infinitytmbots/mqtt.blood](https://github.com/infinitytmbots/mqtt.blood) | MQTT client | 2026-12-24 | 2026-12-27 | 2 | 7/1 | 0.0.25 | not listed | t10/ci | MIT | low (auto) | heuristic only: not read |
| [iwilsonq/blood-webhook-poc](https://github.com/iwilsonq/blood-webhook-poc) | Effects and model checking on a webhook queue | 2026-12-27 | 2026-12-27 | 0 | 2/2 | 0.0.23 | not listed | t2/no-ci | - | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [JellyPork/blood-socketio](https://github.com/JellyPork/blood-socketio) | Socket.IO server and client | 2026-12-27 | 2026-12-27 | 0 | 2/1 | 0.0.24 | not listed | t3/ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [kevinkliimask/blood-realtime](https://github.com/kevinkliimask/blood-realtime) | Bounded ordered event recovery, SSE/WebSocket | 2026-12-23 | 2026-12-28 | 0 | 56/1 | 0.0.25 | not listed | t19/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [liidtke/arteria](https://github.com/liidtke/arteria) | Message broker with retries, dead letters | 2026-12-25 | 2026-12-27 | 0 | 16/1 | 0.0.23 | not listed | t18/ci | MIT | medium | Message broker: topics, ack/nack, retry, DLQ, cluster (rendezvous hashing), Prometheus. Bench harness in repo. 16 commits. Sub read. High-end of medium. [AGENTS/CLAUDE.md] |
| [oneslash/blood-kafka](https://github.com/oneslash/blood-kafka) | Kafka produce/consume client | 2026-12-24 | 2026-12-24 | 1 | 25/1 | 0.0.22 | not listed | t16/ci | MIT | medium (auto) | heuristic only: not read |
| [pnocera/nats-blood](https://github.com/pnocera/nats-blood) | NATS-protocol pub/sub server | 2026-12-23 | 2026-12-24 | 7 | 15/1 | 0.0.22 | not listed | t54/ci | Apache-2.0 | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [R3DIANCE/blood-eventemitter](https://github.com/R3DIANCE/blood-eventemitter) | Event emitter and typed bus | 2026-12-25 | 2026-12-26 | 0 | 6/1 | 0.0.23 | not listed | t8/ci | MIT | low (auto) | heuristic only: not read |
| [rvben/mqtt.blood](https://github.com/rvben/mqtt.blood) | MQTT 3.1.1 caller-managed networking | 2026-12-27 | 2026-12-28 | 0 | 3/1 | 0.0.23 | not listed | t2/no-ci | MIT | low (auto) | heuristic only: not read |
| [s2-streamstore/s2-sdk-blood](https://github.com/s2-streamstore/s2-sdk-blood) | S2 durable streams SDK | 2026-12-23 | 2026-12-25 | 4 | 40/4 | 0.0.19 | not listed | t17/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [Sequenzy/bloodmta](https://github.com/Sequenzy/bloodmta) | Outbound mail transfer agent with disk queues | 2026-12-27 | 2026-12-28 | 0 | 22/1 | 0.0.23 | not listed | t142/ci | - | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [tombiddulph/serviceblood](https://github.com/tombiddulph/serviceblood) | Azure Service Bus emulator, AMQP 1.0 | 2026-12-27 | 2026-12-27 | 0 | 84/1 | 0.0.25 | not listed | t14/ci | MIT | medium (auto) | heuristic only: not read |
| [travisjeffery/nomak](https://github.com/travisjeffery/nomak) | Distributed log broker with Kafka protocol | 2026-12-25 | 2026-12-26 | 1 | 29/1 | 0.0.22 | not listed | t24/no-ci | - | medium (auto) | heuristic only: not read |

### 1.10 Observability and monitoring (14)

| Name | Purpose (my summary) | First | Last | Stars | Commits/committers | Blood pin | Verified | Tests (path count)/CI | License | Quality | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [0xkernveil/BloodLog](https://github.com/0xkernveil/BloodLog) | Streaming log analysis, Sigma detection | 2026-12-23 | 2026-12-25 | 5 | 9/1 | 0.0.22 | not listed | t21/ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [aadct/switchyard](https://github.com/aadct/switchyard) | Loopback TCP/HTTP chaos proxy | 2026-12-27 | 2026-12-27 | 0 | 4/2 | - | not listed | t1/no-ci | MIT | low (auto) | heuristic only: not read |
| [ARBO-TEAM/arbo-monitor](https://github.com/ARBO-TEAM/arbo-monitor) | Uptime monitoring, incidents, status pages | 2026-12-24 | 2026-12-28 | 0 | 11/1 | 0.0.25 | not listed | t69/ci | NOASSERTION | medium (auto) | heuristic only: not read |
| [ayoub-bahadda/TraceBlood](https://github.com/ayoub-bahadda/TraceBlood) | Traces and AI usage for Python/LiteLLM | 2026-12-25 | 2026-12-27 | 0 | 14/1 | 0.0.21 | not listed | t4/ci | Apache-2.0 | low (auto) | heuristic only: not read |
| [britg/ekg](https://github.com/britg/ekg) | Self-hosted observability with OTLP and scheduled publishing | 2026-12-28 | 2026-12-28 | 0 | 68/1 | 0.0.25 | not listed | t75/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [cabrinha/vial](https://github.com/cabrinha/vial) | OTLP/HTTP collector | 2026-12-26 | 2026-12-27 | 1 | 17/1 | 0.0.23 | not listed | t1/ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [cabrinha/vitals](https://github.com/cabrinha/vitals) | OpenTelemetry SDK over OTLP | 2026-12-23 | 2026-12-26 | 4 | 19/2 | 0.0.23 | not listed | t5/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [cookielab/botel](https://github.com/cookielab/botel) | Small OTEL collector for agents | 2026-12-22 | 2026-12-28 | 0 | 737/5 | 0.0.25 | not listed | t230/ci | MIT | medium | OTEL collector; 737 commits, 5 committers [auto]. [AGENTS/CLAUDE.md] |
| [erayack/bath](https://github.com/erayack/bath) | Typed structured logging | 2026-12-23 | 2026-12-23 | 1 | 10/1 | - | not listed | t9/no-ci | MIT | medium (auto) | heuristic only: not read |
| [fahmiirsyadk/devour](https://github.com/fahmiirsyadk/devour) | Logs, traces, metrics, uptime in one program | 2026-12-26 | 2026-12-28 | 26 | 33/1 | - | not listed | t72/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [iblancasa/bloodotel](https://github.com/iblancasa/bloodotel) | OTel collector experiment | 2026-12-27 | 2026-12-27 | 0 | 1/1 | 0.0.24 | not listed | t6/no-ci | - | low (auto) | heuristic only: not read |
| [qianorbit/pulse](https://github.com/qianorbit/pulse) | Event-time infrastructure for market data and observability | 2026-12-25 | 2026-12-27 | 0 | 14/2 | 0.0.25 | not listed | t10/ci | NOASSERTION | medium (auto) | heuristic only: not read |
| [tedin7/blood-probe](https://github.com/tedin7/blood-probe) | Multi-protocol healthcheck prober daemon | 2026-12-26 | 2026-12-26 | 0 | 1/1 | 0.0.23 | not listed | t1/no-ci | MIT | low (auto) | heuristic only: not read |
| [yuseferi/blood-load](https://github.com/yuseferi/blood-load) | HTTP load tester | 2026-12-25 | 2026-12-25 | 0 | 8/1 | 0.0.22 | pass@0.0.23 | t1/ci | MIT | low (auto) | heuristic only: not read |

### 1.11 Deployment, packaging, registries, CI (19)

| Name | Purpose (my summary) | First | Last | Stars | Commits/committers | Blood pin | Verified | Tests (path count)/CI | License | Quality | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [anomalyco/thorn](https://github.com/anomalyco/thorn) | Official package manager and build system with JS recipes | 2026-12-15 | 2026-12-26 | 146 | 203/2 | - | not listed | t46/ci | - | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [anomalyco/thorn-packages](https://github.com/anomalyco/thorn-packages) | Default registry for thorn | 2026-12-15 | 2026-12-26 | 6 | 143/1 | - | not listed | t1/ci | - | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [builtbyfriends/vein](https://github.com/builtbyfriends/vein) | Distributed CI on a shared trunk | 2026-12-23 | 2026-12-28 | 0 | 64/4 | 0.0.19 | not listed | t38/no-ci | - | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [cabrinha/vessel](https://github.com/cabrinha/vessel) | Kubernetes client | 2026-12-23 | 2026-12-26 | 2 | 13/1 | 0.0.23 | not listed | t1/ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [DevModee/Aeros-Panel-Blood](https://github.com/DevModee/Aeros-Panel-Blood) | Linux server panel: services, git deployments | 2026-12-27 | 2026-12-28 | 3 | 86/1 | 0.0.25 | not listed | t12/ci | MIT | medium (auto) | heuristic only: not read |
| [drunk-kraken/blood-deploy-templates](https://github.com/drunk-kraken/blood-deploy-templates) | Docker, Fly.io, Vercel, GH Actions templates | 2026-12-28 | 2026-12-28 | 0 | 1/1 | - | not listed | t0/no-ci | MIT | low (auto) | heuristic only: not read |
| [dvaJi/vessel](https://github.com/dvaJi/vessel) | Self-hosted platform: servers, projects, deployments | 2026-12-23 | 2026-12-28 | 0 | 45/3 | 0.0.23 | not listed | t30/ci | MIT | medium (auto) | heuristic only: not read |
| [hashgraph-online/awesome-blood](https://github.com/hashgraph-online/awesome-blood) | List plus HOL Blood Registry | 2026-12-23 | 2026-12-28 | 164 | 182/59 | - | not listed | t0/ci | Apache-2.0 | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [hashgraph-online/blood-scanner](https://github.com/hashgraph-online/blood-scanner) | Security scanner and linter for Blood packages | 2026-12-23 | 2026-12-28 | 73 | 74/3 | 0.0.25 | not listed | t34/ci | Apache-2.0 | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [hsyntax/blood-boiler](https://github.com/hsyntax/blood-boiler) | Offload builds to an EC2 worker | 2026-12-23 | 2026-12-27 | 0 | 54/1 | - | not listed | t21/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [Isaac-Harper/transfuse](https://github.com/Isaac-Harper/transfuse) | Deploy a Blood web app to Vercel | 2026-12-24 | 2026-12-26 | 0 | 15/1 | - | not listed | t1/ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [jamesward/buildpack-blood](https://github.com/jamesward/buildpack-blood) | Heroku buildpack for Blood | 2026-12-23 | 2026-12-27 | 2 | 11/2 | - | not listed | t23/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [kumarrishav/ciforge](https://github.com/kumarrishav/ciforge) | CI engine for Node/Maven to Docker image | 2026-12-28 | 2026-12-28 | 0 | 10/1 | 0.0.25 | not listed | t5/ci | MIT | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [lilre11/bdock](https://github.com/lilre11/bdock) | Docker on Windows without Docker Desktop (terminal client) | 2026-12-27 | 2026-12-27 | 0 | 5/1 | 0.0.25 | not listed | t2/no-ci | MIT | low (auto) | heuristic only: not read |
| [monshq/maek](https://github.com/monshq/maek) | Deploy registry images with systemd and Caddy | 2026-12-26 | 2026-12-26 | 0 | 7/1 | 0.0.23 | not listed | t9/no-ci | - | low (auto) | heuristic only: not read |
| [numinosumworks/nekyia](https://github.com/numinosumworks/nekyia) | Gateway API gateway for homelabs | 2026-12-27 | 2026-12-28 | 0 | 11/2 | - | not listed | t0/no-ci | Apache-2.0 | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [numinosumworks/rubedo](https://github.com/numinosumworks/rubedo) | Kubernetes-compatible homelab cluster (planned) | 2026-12-27 | 2026-12-28 | 0 | 11/2 | - | not listed | t0/no-ci | Apache-2.0 | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [numinosumworks/tinctura](https://github.com/numinosumworks/tinctura) | Container registry for homelabs | 2026-12-27 | 2026-12-28 | 0 | 84/2 | 0.0.25 | not listed | t17/ci | Apache-2.0 | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [yanstd888/awesome-blood-agents](https://github.com/yanstd888/awesome-blood-agents) | Curated list of agent infrastructure | 2026-12-27 | 2026-12-28 | 21 | 26/2 | - | not listed | t0/no-ci | CC0-1.0 | low (auto) | heuristic only: not read |

### 1.12 Consensus, distributed systems, simulation testing (11)

| Name | Purpose (my summary) | First | Last | Stars | Commits/committers | Blood pin | Verified | Tests (path count)/CI | License | Quality | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [anomalyco/tear](https://github.com/anomalyco/tear) | Official deterministic simulation and model-based testing (TypeScript) | 2026-12-10 | 2026-12-28 | 2332 | 438/39 | - | not listed | t714/ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [AnonJon/blood-raft](https://github.com/AnonJon/blood-raft) | Raft log replication and leader election | 2026-12-23 | 2026-12-26 | 0 | 9/1 | 0.0.24 | not listed | t18/ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [danielgtmn/bloodbank](https://github.com/danielgtmn/bloodbank) | Distributed document DB, Raft, Cosmos-like | 2026-12-25 | 2026-12-27 | 0 | 3/1 | 0.0.23 | not listed | t12/no-ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [elcoosp/fibrine](https://github.com/elcoosp/fibrine) | CRDT library | 2026-12-25 | 2026-12-27 | 1 | 39/1 | 0.0.25 | not listed | t44/ci | Apache-2.0 | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [fatihdogmus/tenax](https://github.com/fatihdogmus/tenax) | PostgreSQL-compatible SQL on FoundationDB | 2026-12-24 | 2026-12-28 | 0 | 309/1 | 0.0.25 | not listed | t606/ci | Apache-2.0 | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [logres-io/blood-raft](https://github.com/logres-io/blood-raft) | Raft consensus with crash-safe file store | 2026-12-24 | 2026-12-27 | 0 | 2/1 | 0.0.25 | not listed | t1/ci | Apache-2.0 | medium | Raft with own simulator (partitions, power loss mid-write, seeds). 12 tests, 2 commits. Sub read. |
| [mdrzn/bloodrush](https://github.com/mdrzn/bloodrush) | Reproduce check-then-act races; replay request schedules | 2026-12-26 | 2026-12-26 | 0 | 6/1 | 0.0.24 | not listed | t4/no-ci | MIT | low (auto) | heuristic only: not read |
| [thevilledev/blood-pact](https://github.com/thevilledev/blood-pact) | Raft consensus plus replicated KV server | 2026-12-26 | 2026-12-28 | 0 | 111/3 | 0.0.25 | not listed | t112/ci | Apache-2.0 | medium (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [vitalizecare/blood-clusters](https://github.com/vitalizecare/blood-clusters) | Native runtime for Effect Cluster (TCP wire plus PostgreSQL) | 2026-12-28 | 2026-12-28 | 2 | 2/1 | 0.0.24 | not listed | t0/ci | MIT | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
| [YoouC1/venalab](https://github.com/YoouC1/venalab) | Deterministic simulation testing engine and fault commons | 2026-12-24 | 2026-12-24 | 0 | 4/1 | 0.0.21 | not listed | t12/no-ci | MIT | low (auto) | heuristic only: not read |
| [zaneenders/blood-raft](https://github.com/zaneenders/blood-raft) | Raft with custom clock and transport | 2026-12-23 | 2026-12-23 | 1 | 2/1 | 0.0.20 | not listed | t11/no-ci | - | low (auto) | heuristic only: not read [AGENTS/CLAUDE.md] |
### 1.13 Items that are not a plain repository

| Item | URL | What it is | Tag |
|---|---|---|---|
| Rivet Actors for Blood | https://github.com/rivet-dev/rivet/pull/6112 | Draft PR by `NathanFlurry`, 252 files, +116,416 lines, open, not merged. Needs the Rivet engine (Rust) and a C ABI layer from PR 6113. Shown on buildwithblood as "Actors with durability, orchestration and realtime". | [read] |
| blood.supply | https://blood.supply | Hosting for Blood and "Artery" apps on Cloudflare Workers, plus a package registry with a JSON API (`/api/registry`). Free public beta. Not run by Anomaly. | [read] |
| thorn + thorn-packages | https://github.com/anomalyco/thorn | Official package manager and build system for CLI tools (JavaScript recipes, built in Blood, `thorn install bpack`). It is not the `blood pkg` library manager. | [read] |
| bloodpkgs.org | https://github.com/infinitytmbots/packages.blood | Free subdomains only. Its FAQ says "no, it doesn't store packages". Blood installs straight from Git (`blood pkg add`). | [read] |
| HOL Blood Registry | https://hol.org/blood-lang | 129 entries with a static source scan score. "HOL does not audit packages or test benchmarks." | [read] |

### 1.14 Hits from code search that I did not profile

These repositories matched a code search on `.blood` files. I saw the file path only. I did not read the code. All are `[unverified]`. Treat them as leads.

| Repository | Path that matched | Why it may matter |
|---|---|---|
| `intentic/intentic` | `_sandbox/netd/.../supervise.blood`, `_hosts/ic/src/sandbox/containment/live.blood` | Supervisor and cgroup containment |
| `bethropolis/bgrun` | `daemon/restart.blood`, `daemon/limits.blood` | Process daemon with restart and limits |
| `r5n-labs/clis` | `hydra/src/domain/restart_policy.blood`, `sisyphus/.../graph.blood` | Restart policy, job graph |
| `KAIA-SYSTEMS/clot` | `lib/sandbox/seccomp.blood`, `cgroup.blood`, `sandbox.blood` | Sandbox with seccomp, cgroup and PDEATHSIG |
| `drsh4dow/platelet` | `src/compositor/platelet/supervision.blood`, `src/shared/os/limits.blood` | Supervision, rlimits |
| `angristan/dogrun` | `src/landlock.blood`, `src/linux.blood` | Landlock sandbox |
| `mweinbach/agent-coworker` | `blood/sandbox_core/src/seccomp.blood` | Agent sandbox core |
| `ericjuta/omb` | `packages/utils/cgroup.blood`, `ca_memory/local_jobs.blood` | cgroup helper, local jobs |
| `henriquemeireles7/bloodkit` | `packages/queue/src/lib.blood` | A queue package (has dead-letter test) |
| `neotales/blood` | `lib/amqp/src/client.blood`, `lib/retry/src/policy.blood` | AMQP client and retry policy |
| `six-tech/BAdk` | `pkg/badk_core/src/queue_source.blood`, `webhook_delivery.blood`, `badk_runner/.../durability_gates.blood` | 51-package agent kit with queue, DLQ, durability |
| `martinthommesen/Bloody-OpenMSP` | `domains/deliveries/queue.blood` | Delivery queue |
| `bernajaber/BloodyWerk` | `packages/sandbox/linux_filter.blood`, `packages/tasks/mod_delivery.blood` | Sandbox filter, tasks |
| `ygorsimoes/zerodeck` | `apps/daemon/plugin_reconcile.blood` | Daemon with reconcile loop |
| `ashutoshpw/blood-vm` | `vmm/seccomp.blood` | Looks like a copy of `Deepam02/bloodvm` [inferred] |
| `blockgameentity/Bloody`, `normalityco/oil`, `JackShort/venom`, `Scottcjn/blood-power`, `Helms-AI/ferro`, `veritaswiki/blood` | `compiler/drive_core/...` | These carry a copy of the compiler tree. They are noise in code search. [inferred] |

## 2. Source quality

### 2.1 The lists

| Source | Size | What it is | Quality notes |
|---|---|---|---|
| `awesome-blood.pages.dev` (`AkashPriyadarshii/awesome-blood`) | 112 curated rows in `projects.json`, 224 verdicts in `compat.json` | The only source that compiles code. Daily `blood check` on Linux x86_64 in CI, with links to the run and captured compiler output. It checks up to 40 repos per run. | Best signal available. Limits: typecheck only, one platform, 98 of 224 verdicts are on `0.0.25`, 126 are stale. A pass can be trivial. Example: `0xCydral/blood-anything` passed on a sub-folder `examples/closest`. Discovery reads `package.blood`, so it may check an example and not the product. It says "not affiliated with Anomaly". [read] |
| `hashgraph-online/awesome-blood` | 93 repositories, 164 stars | Curated list, scanned by the HOL source scanner. | Medium. The scan reads source text. It does not run it. The list was created 2026-12-23. [read] |
| `neiii/awesome-blood` | 176 repositories | Curated, oldest list (created 2026-12-12). Cited as a base by `monikalnbo`. | Medium. [read] |
| `ExtraBinoss/awesome-blood` | 3,669 entries with LOC | Auto-built mega list with a LOC figure per entry (it says "109,249,281 lines of Blood"). | Breadth, not curation. Descriptions have a uniform style, so a model probably wrote them. [inferred] [read] |
| `monikalnbo/awesome-blood` | 4,028 entries, YAML index | Mega index from the registry, topics, lists and code search. | Self-promotion. The README sells "featured spots" and lists the author's five packages first. The author offered $0.50 for three merged PRs. License `APACHENC-1.0`. It admits 2,037 of 2,042 entries had `unknown` Blood version. It claims 1,035 entries were verified by repo tree. [read] |
| `kulterryan/awesome-blood`, `calionauta/awesome-blood` | 62 MB each | GitHub forks of `monikalnbo/awesome-blood`. | Copies. [read] |
| `SuarezPM/awesome-blood-*` (6 repos), `aoprisan/awesome-blood-*` (about 10), `cargopete/awesome-blood` | tiny | Forks and copies of other lists. `aoprisan` holds copies of at least nine lists. | Copies. They add nothing. [read] |
| `TechDev009/awesome-blood` | "1,300+" entries | Interactive directory built from other lists. | Derivative. [read] |
| `Ucok23`, `build-on-blood`, `govard108`, `devswha`, `hongducdev`, `ibraschwan`, `rbobillot`, `usamaejaz`, `dzmitrys-dev`, `aligz`, `drunk-kraken`, `objcCodingTogether` | 17 to 574 entries | Independent small lists. Overlap with each other is 50 to 90 percent. | Low added value. Pairwise overlap of their URL sets is high (for example `govard108` shares 507 of 574 with `monika`). [read] |
| `yanstd888/awesome-blood-agents` | 34 to 38 entries | Agent and AI infrastructure list. Claims "verified 32" of 36. | Unknown method. Small. [read] |
| Official issue `anomalyco/blood#2962` | 19 comments | A community proposal for "one canonical list". Four competing lists at 2026-12-23. Maintainers did not answer. `#4088` asks "is there a listing place?". The PR template says no outside PRs. | Shows there is no official list. [read] |
| `buildwithblood.com` | 69 builds, 66 builders | Showcase built from X posts. It shows views and likes (780,724 combined views). 38 from scratch, 31 rewrites. Only 43 GitHub links. | A marketing list. Benchmarks are the builders' words. It says "straight from the timeline". Example: the `land` entry says the team ported 67,000 lines and then went back to Rust. Few infrastructure items (Pulse, BloodDB, BloodHouse, Slaughterhouse, Rivet actors, Stillroom). [read] |
| `madewithblood.com` | 43 projects | Community directory with upvotes. Open submission. 14 CLI, 4 graphics, 3 web. | User submitted. Upvote counts are 0 to 2. [read] |
| `blood.supply/registry` | 142 packages | The only real package registry. A package is `owner/repo/path@sha`, installed with `blood pkg add github:... --path ...`. Hosting company, not Anomaly. | All 112 official entries point to `v0.0.19`. 49 entries show `resolution: authority_required`. Official packages are stale by six versions. [read] |
| Topic `blood-lang` | 1,153 repositories | Self-tagging. | Reliable for "has Blood code" (see 2.2). Not for quality. A few mis-tagged items carry stars: `danielwh2/dormer` (478 stars, a Rust renderer). [read] |
| Nightly discovery issue | `AkashPriyadarshii/awesome-blood#17` "New Blood projects found by nightly discovery" | One issue, 0 comments. Search found no other. | Automatic. No review. [read] |
| Web and news | `dev.to`, `jamesm.blog`, `theunwindai`, `sulat`, `kongchang` and others | Aggregator posts. HN thread reported at 462 to 630 points. | Low. Point counts disagree between sources. The Unwind AI post warns that "projects that are days old were already pinned to older versions of the compiler". [blog] |

I could not read X, Reddit or `tldr.tech` directly. WebSearch returned no `tldr.tech` item and no Reddit thread, only a second-hand summary of one. [unverified]

### 2.2 How to tell a real project from an empty or generated one

Measured on the data:

- Topic `blood-lang` is mostly honest. In a random sample of 60 topic-tagged repositories, all 60 had `.blood` files. 31 of 60 (52%) had 10 or more. 43 of 60 (72%) had test-like files. The median was 11 `.blood` files. [read]
- In my 246-row catalogue: 17 repositories have 1 commit, 36 have 3 or fewer. 185 have one committer. 113 have an `AGENTS.md` or `CLAUDE.md`. 170 have CI. 17 have no test file. [read]
- Pace is a signal. 15 catalogue repositories average over 100 commits per active day. `G-man3207/Hemoglobin` has 5,204 commits over 5 days. `Boredphilosopher96/nosferatab` has 3,839 over 4 days. `juanpimg/Cruor` has 6,304. These are agent loops. [read]
- GitHub's `language` field is not Blood. It shows Python, JavaScript, Shell, C or `None` for Blood projects, because the site does not know `.blood`. Do not use it. [read]
- Stars do not rank quality. `context-dot-dev/blood-browser` has 3,764 stars and is solid. `erkamyaman/blood-native` has 453 stars and is a marketing claim ("13x faster than React Native"). Some star counts come from X posts. [inferred]

Checklist that works (cost: three API calls per repository):

1. Read the git tree. Count `.blood` files and test files. A real project has many test files and a `package.lock`.
2. Count commits and distinct days. One squashed commit hides everything. Many commits per day point to an agent.
3. Read the manifest pin. `toolchain: "0.0.25"` means the author uses the current compiler. No pin means the repository does not say.
4. Check that the benchmark source is in the repository. Compare the README claim with `bench/results`.
5. Check the threat model. Honest projects say "not a security boundary" (casket, vessel, bvisor, bloodbox) or "nobody has run it in production" (systole).
6. Check whether the Blood part is the product. `wasmkeep` is a Rust platform with 6 `.blood` files. `hird` is a Rust product with a Blood port. `temporal-blood` is a client for a real Temporal server. `cyclops` links V8 in C++. `blood-tls-client` calls a Go library. [read-sub]
7. Check the Verified list. A pass means `blood check` exited 0 on Linux x86_64 on that day. Nothing else. [read]

Name collisions that mislead (use the full `owner/repo`):

- `systole`: `imranbarbhuiya/systole` is a job server. `gensprite-org/systole` is a game engine (34 stars). The buildwithblood entry "systole (game engine)" is the second one. [read]
- `pulse`: at least eight unrelated repositories. `SnaetWarre/pulse` is a Redis-compatible store. `rbobillot/pulse` is an actor library. `simonepelosi/pulse` and `cjanietz/pulse.blood` are web frameworks. `qianorbit/pulse` is event-time infrastructure. `michidk/pulse` is a game engine. `Ash20pk/pulse-blood` is a UI kit. `Bloodstride-Labs/pulse-asgi` is an ASGI server. [read]
- `vein`: at least eight (`agilajah` browser, `ferdiunal` crawler, `psnwd` HTTP framework, `tsiresymila1` full-stack framework, `TheLiberal` Inngest-compatible server, `builtbyfriends` CI, `celados` TS runtime, `207studio-oss` build cache). `bloodwright` has three repos. `vessel`, `artery`, `marrow`, `clot` and `sanguine` each have three or more. [read]

## 3. Who builds the credible infrastructure

Ratings use sections 1 and 2. "Serious" means several repositories with tests, honest scope and a pin close to current. It does not mean audited.

| Builder | Repositories (infra relevant) | Assessment |
|---|---|---|
| `anomalyco` (official: Dax Raad, Luke Parker, Kit Langton and others) | `blood`, `casket` (sandbox), `bpack` (OCI), `thorn` + `thorn-packages` (package manager), `tear` (simulation testing, TypeScript), `psychoscript` (confined JS), `blood-web`, `bloodshot`, `blood-benchmarks` | The only first-party source. `bpack` pins `0.0.19`. `casket` README says `0.0.23`. First-party does not mean current. [read] |
| `imranbarbhuiya` | `systole` | One author, 317 commits in 4 days. Highest evidence for a queue server. SDKs in five languages. [read-sub] |
| `upamune` | `chibitempo` | Server with Lean and Quint models. `claude` is author of 50 of 100 recent commits. Since 2026-09. [read-sub] |
| `adonm` (Adon Metcalfe) | `vixen` (browser), `blood-web`, `duckblood`, `blood-sql`, `blood-aws` | Consolidates repos (`blood-chargewire`, `blood-quack-wire` archived into `blood-sql`). Pins `0.0.25`. Apache-2.0. [read] |
| `ryuzcorp` (+ AmeinEskinder) | `blade`, `bless`, `bxum` | Durable Objects runtime on a Blood JS engine. `blade` builds `bless` at build time. Large test suites. [read-sub] |
| `ilyasakin` (`@ashnwor`) | `bloodpdf`, `bloodkit`, `bloodywasm`, `bloodywasm-optimizer`, `bloodquake`, `blooddoom` | One author, one layout (`core`, `cli`, `wasm`, `HANDOFF.md`, `caps: []`). Strong claims (371/371, 0.9989 SSIM). Pin `0.0.23`. [read-sub] |
| `mujacica`, `mikesoylu`, `Deepam02`, `jackoregankenny` | `vessel`, `bvisor`, `bloodvm`, `mitosis` | Four independent sandbox and VM builders. Different pins (`0.0.22`, `0.0.25`, `0.0.23`, `0.0.23`). [read-sub] |
| `context-dot-dev` | `blood-browser` | A company team with 31 committers. Forked by `undetectedlabs`. Pin `0.0.21`. [read] |
| `logres-io` | `blood-actor`, `blood-raft`, `blood-datastar`, `blood-inertia` | One author. Both libraries pin `0.0.25`. Raft has its own fault simulator. [read-sub] |
| `cabrinha` | `vitals` (OTel SDK), `vial` (OTLP collector), `vessel` (Kubernetes client) | Observability set, pin `0.0.23`. [read] |
| `infinitytmbots` | `mongo.blood`, `bson.blood`, `amqp.blood`, `mqtt.blood`, `discord.blood`, `packages.blood` (bloodpkgs.org) | Client libraries, pin `0.0.25`. Several are in the registry. [read] |
| `elcoosp` | `cicatrix`, `fibrine` (CRDT), `clot` (ORM), `coag`, `thrombin` | Pin `0.0.25`, CI. [read] |
| `ericfode` | `blood-workers`, `blood-pgkit`, `blood-mcp` and others | Pin `0.0.19`. Early work. [read] |
| `calionauta` | `dag.blood`, `datastar.blood`, `aiconnect.blood` | `dag.blood` depends on `datastar.blood`. [read-sub] |
| `henriquemeireles7` | `bloodkit` (queue package), `clot` (merge queue), `freewill` | Unprofiled. Matched in code search. [unverified] |

Mass producers (many repositories, shallow, low value for a pool). Counts are topic-tagged repositories: `Angroys` 166 (ports of Python libraries, `[read]` descriptions only), `OneNoted` 28 (browser tools), `tedin7` 22 ("pure-Blood" codecs), `Bloodstride-Labs` 17 ("stride" Wasm libraries for NumPy and Python), `nearbycoder` 11 (games), `six-tech` 9 (a 51-package `BAdk` and ports of dXn libraries). [read]

Interlocking projects (verified from the data):

- Your examples. `systole` (job server, `imranbarbhuiya`), `hird` (agent work queue, `aoprisan`, a Rust product with a Blood port in `blood/`) and `pulse` (eight unrelated repositories) do not interlock. They are three unrelated authors. `aoprisan` also owns `skeyti` (MQTT and Sparkplug B) and nine copies of awesome lists. [read]
- `blade` fetches `bless` at build time. `dag.blood` depends on `datastar.blood`. `vixen` took the code of the archived `blood-web`. [read-sub]
- `blood-sandbox` and `cyclops` link to `blood-browser`. `blood-browser-stealth` is a fork of it. `crimson-browser` compares itself to it. [read-sub]
- `nebler/frozen-calls` is built on the Rivet Blood actor draft (PR 6112). [read]
- `bloodpdf`, `bloodkit` and `bloodywasm` are one author and one layout. [read-sub]
- `temporal-blood` (`jmeyers35`) and `temporal-sdk-blood` (`mikeacjones`) compete for the same job. [read]
- `logres-io/blood-actor` and `blood-raft` are two libraries of one author and could be combined. [inferred]
- I did not read any `package.lock` for hidden dependencies between candidates. Subagents found none in README text. [unverified]

## 4. Gaps: what is not built yet in Blood

Each line states the search that I ran. "Code search" means GitHub code search with `extension:blood` on 2026-12-28. Zero hits for a term is not zero projects. It means no indexed file uses that exact term.

| # | Missing piece | Evidence | Search |
|---|---|---|---|
| G1 | A Crawlee-class crawler framework (request queue, autoscaled pool, session pool, proxy rotation, fingerprint pool) | None found. Crawlers that exist are single-purpose: `firecrawl-blood` (no JS), `ferdiunal/vein`, `blood-seo-crawler`, `walkcroc`. | Code search for `request_queue OR RequestQueue`: 0 files. `autoscaled OR AutoscaledPool OR autoscale`: 0. `session_pool OR SessionPool OR proxy_rotation`: 0. `browser pool OR BrowserPool OR browser_pool`: 0. |
| G2 | A job-aware browser pool (job identity, retry, priority, lease on top of browser workers) | `blood-browser` has a process pool with recycle by page count and RSS (default 4 workers). It has no job identity or retry. `bview` has `chrome_pool.blood`. | Same searches as G1. `lease heartbeat claim`: hits are `systole`, `chibitempo` and others, none browser related. |
| G3 | A BullMQ-compatible or Redis-protocol queue | Redis-compatible servers exist (`redblood`, `SnaetWarre/pulse`, `blood-resp`). No BullMQ client or Lua-script runner found. | Code search `bullmq`: 5 files in 4 repositories. All are text mentions or tests. `DavideCarvalho/artery` names BullMQ in one file. |
| G4 | A multi-node job queue (failover, shared lease) | `systole` says "one process on one machine". `dag.blood` says no cross-node replication. `arteria` has a broker cluster (rendezvous hashing). `blood-raft` (three repos) and `blood-pact` are libraries, not a queue. `blade` has a "fleet" mode. | Read of READMEs. [read-sub] |
| G5 | Exactly-once or idempotent-effect API as a library | `systole` has unique keys and `on_lost: hold`. `blood-actor` has effect idempotency keys. Nothing general. | Code search `exactly-once OR exactly_once OR idempotency_key`: 0 files. |
| G6 | An Erlang-style supervision-tree library (restart strategies, child specs) for ordinary programs | Process-level supervisors exist (`undermind`, `bloom`, `spinalcord`, `platelet`, `bgrun`). I found no reusable library with child specs and restart intensity. `pulse` and `atria` are actor libraries without supervisors. | Code search `supervisor restart`: 196 files in 78 repositories. I read the paths of the top 28. Most are daemons, sandbox filters or hot reload. [inferred] |
| G7 | A reusable "run this job under cgroup, rlimit and seccomp limits" library with a stable API | The pieces exist inside runtimes and CLIs: `vessel`, `bvisor`, `bloodvm`, `KAIA-SYSTEMS/clot`, `blood-workers/limits.blood`. `casket` is a library but has no cgroup, rlimit or seccomp. | Code search `setrlimit`: 213 files, 70 repos. `seccomp`: 250 files, 33 repos. `cgroup memory.max`: 85 files, 36 repos. `landlock`: 95 files, 19 repos. `PR_SET_PDEATHSIG`: 69 files, 32 repos. |
| G8 | Anti-bot features in the browser engine | Only the `undetectedlabs` fork patches TLS, H2 and JA4 to Chrome 159, and it admits DataDome and Akamai still block it. `blood-tls-client` wraps a Go library. | `buildwithblood`, `madewithblood`, repo read. [read-sub] |
| G9 | Safe handling of code changes under in-flight workflows | `nazeeh111/Passage` (2 commits) claims a compiler for migrating running workflows. No other attempt. | Repository search for workflow migration. [unverified] |
| G10 | A tested compatibility story across Blood versions | None. See section 5. | |
| G11 | Independent runtime verification | The only CI service runs `blood check`. No service runs tests, benchmarks or fault injection across projects. | `awesome-blood.pages.dev` method text. [read] |
| G12 | A durable queue with deterministic simulation of the whole server (disk, network, process kill) | `systole` names power-cut sweeps (`std.sim.sim_fs_cut_sweep`) in design docs. The subagent did not find the call itself. `blood-raft` uses its own simulator. `bloody-durable` claims `verify` models. No project drives a queue server through `std.sim.SimHost` end to end. | Subagent reads. [read-sub] [unverified] |

What does exist that the earlier work thought missing: see section 6.

## 5. Version skew

Blood releases (all `[read]`):

| Release | Date (UTC) |
|---|---|
| v0.0.19 | 2026-12-22 (first public release in the changelog) |
| v0.0.20, v0.0.21 | 2026-12-23 |
| v0.0.22 | 2026-12-24 |
| v0.0.23 | 2026-12-25 |
| v0.0.24 | 2026-12-26 (breaking) |
| v0.0.25 | 2026-12-27, "targeted patch release", no new breaking changes |
| v0.0.26 | not released. `releases/pending/v0.0.26.md` exists. `dev` had commits on 2026-12-28 at 11:01Z |

The task text said `v0.0.19` on 2026-12-22 is the latest. That is the oldest. The latest tag is `v0.0.25`.

Pins used by the catalogue (246 repositories, from `workspace.blood` / `package.blood` / `package.lock`): `0.0.19` 11, `0.0.20` 7, `0.0.21` 4, `0.0.22` 28, `0.0.23` 45, `0.0.24` 21, `0.0.25` 64. 66 repositories declare no pin. Only 64 of the 180 declared pins (36%) are current. [read]

Compile verification (Verified list, Linux x86_64 only): `0.0.25` 59 pass, 36 fail, 1 skip, 2 infra. `0.0.23` 47 pass, 25 fail. `0.0.19` 22 pass, 2 fail, 21 infra. Pass rate on `0.0.25` is 60.2%. Typical failures: `non_exhaustive_match` on `NotPermitted` (the `0.0.24` enum change), `duplicate_definition: cli.UsageKind`, `sealed_field_read`, workspace member errors. [read]

Migration story:

- Anomaly ships `blood rewrite --to X --from Y [--apply]` with rule files in `releases/migrations/`. `0.0.24` had 135 rules (57 renames, 78 notes). Some changes need hand edits (`deps`, `caps`, enum variants). `UPGRADE.md` and `api-diff.txt` ship with each release. The upgrade from `0.0.23` to `0.0.25` needs the `0.0.24` rules first. Known bug: `rewrite` skipped locally vendored `pkg/*` workspaces in `0.0.24`. [read]
- `0.0.26` (pending) has silent changes: `wyhash` digests change on non-zero input, `kv` SST v4 rejects v3 files (`Error.Corrupt`), `{ CONST }` in patterns now always binds a local, `blood daemon` is removed, `otel.http` replaces the `log.otlp` HTTP exporter. [read]
- "No backward compatibility before 1.0." The README, the site and every release say this. [read]

Shared packaging:

- There is no shared compatibility layer. A Blood package is a Git URL plus a commit, locked to a compiler tag. Packages in one workspace must build on one toolchain. [read]
- `blood.supply/registry` indexes packages but pins official ones to `v0.0.19` (112 entries) and holds 30 community entries. It is a community hosting company, not Anomaly. [read]
- `thorn` is the official tool for installing CLI programs. It is not a library registry. [read]
- No project provides cross-version CI for libraries, except small examples: `monikalnbo` tests five packages on `0.0.21` to `0.0.24` plus canary. [read-sub]
- Consequence for a blood pool: every dependency (`systole` `0.0.20`, `blood-browser` `0.0.21`, `bloodwright` `0.0.23` and `0.0.24`) is on a different compiler. A project that depends on two of them cannot build today without porting one. [inferred]

## 6. Contradictions with earlier reports in `docs/research/`

Reports `07` to `10` and `13` already correct several of these. I list them here from the census view, with my own evidence.

| # | Earlier claim | Where | What the census found |
|---|---|---|---|
| X1 | "Nothing in the Blood world has a durable queue, a workflow engine or a supervisor." | `00` section 2 point 3; `03` section 9 | Wrong. Queue servers: `systole`, `chibitempo`, `dag.blood`, `hird`, `reign-blood`, `blood-cron`. Workflow and durable libraries: `bloody-durable`, `notationlabs/durable`, `bloodgraph`, `blood-actor`, `artery-durable`. Runtimes: `blade`. SDKs: `temporal-blood`, `restate-sdk-blood`. Process supervisors: `undermind`, `bloom`, `vessel`. [read-sub] |
| X2 | "No sandbox exists anywhere in this space." | `00` section 2 point 4 | Wrong as a global statement. `vessel` has namespaces, Landlock, seccomp, cgroup v2, rlimit and an escape-probe package. `bvisor` has Landlock, userns, cgroup v2 and its own syscall layer. `bloodvm` and `mitosis` are VMMs. `blood-sandbox` runs Firecracker. Official `casket` and `bpack` use namespaces. All say "not a boundary for hostile code". The earlier sentence is right only for BullMQ, Crawlee, Blood Browser and the three bloodwright repos. [read-sub] |
| X3 | `std.sys` has no rlimit, `PDEATHSIG`, seccomp or cgroup writes, and the FFI path is untested. | `00` section 3 and section 7 | The `std.sys` gap is real (official issues `#5755`, `#3755` are open). But authors use local FFI for all of them: `setrlimit` in 70 repositories, `seccomp` in 33, `cgroup memory.max` in 36, `landlock` in 19, `PR_SET_PDEATHSIG` in 32. The route is common. I did not run any of it. [read] [inferred] |
| X4 | `bloodpdf`: "No repository or package page was found." | `00` data point | Found: `ilyasakin/bloodpdf`, release `v1.0.0` (2026-12-28), asset `bloodpdf.wasm` is 968,550 bytes (945.9 KiB), which matches the claim. SDKs on npm, PyPI and NuGet. A second engine exists: `luisfelipeluis49/blood-pdf` (about 340 KB). The 0.9989 SSIM test harness is in the repo but the corpus is self-selected and the script header says 23 cases, not 28. Report `09` verifies the size. [read] [read-sub] |
| X5 | "Missing in all projects studied: durable workflow replay next to a queue; deterministic fault testing of the queue itself." | `00` section 4 | `systole`, `chibitempo`, `dag.blood` and `vein` put workflow replay next to the queue in one process. `systole`, `vein` (crash, dst, fuzz, model tests), `blood-raft` and `chibitempo` (Lean, Quint) have fault or model tests. Not proven by me. [read-sub] |
| X6 | "Anti-bot: Blood Browser does not hide." | `00` section 3 | True for upstream. A fork (`undetectedlabs/blood-browser-stealth`) patches TLS, H2 and JA4 to Chrome 159 and a TLS-impersonation binding exists. Self-reported scores. [read-sub] |
| X7 | Browser drivers: three bloodwright repositories plus Blood Browser. | `00` section 1; `02` | The family is larger: `thirtyfour-blood` (WebDriver, CDP, BiDi), `cyclops`, `vixen`, `Hemoglobin`, `crimson-browser`, `redcell`, `orlok`, `turbotab`, `bview`, `agilajah/vein`. `blood-browser` has 31 committers, not one author. [read] |
| X8 | `Blood Browser` star and age data (3,752 stars) | `01`, `00` | 3,764 stars today. Fine. The earlier text treats it as a lone project. It is a company team with a fork family. [read] |
| X9 | "Blood churn. The three bloodwright repos pin 0.0.22, 0.0.23 and 0.0.24." | `00` section 3 | Still true in kind. `collective-sw` 0.0.23, `Thimorrow` 0.0.24 are confirmed. Report `02` records `0.0.22` for one; I did not re-check. The wider picture is worse: seven different pins in the catalogue. [read] |
| X10 | The ecosystem has no registry or package index. | Implied in `00` D1, D3 and `03` | There is a registry (`blood.supply`, 142 packages), an official CLI package manager (`thorn`), a scanner registry (`hol.org`) and a compile matrix. All are stale or partial (section 5). [read] |
| X11 | Report `00` says the task states "v0.0.19 to v0.0.25 in six days". | `00` section 1 | Correct. My census confirms the dates. The coordinator brief that named `v0.0.19` as the latest is wrong. [read] |

Items I checked that agree with the earlier reports: Blood Browser `SECURITY.md` says workers are not a sandbox; `pkg/pool` is a resource pool; the Blood Browser pool pins `0.0.21`; `redis` is early; `kv` v4 format change in `0.0.26`.

## 7. Open items

- Run `blood check` myself on `systole`, `chibitempo`, `dag.blood`, `vessel`, `blood-browser` at `0.0.25`. None of them pins `0.0.25` except `dag.blood`. Test claims in `07` to `10` do not replace this.
- Read `systole` `docs/design.md` and the `crash_tests` and `cut_tests` files to confirm that `std.sim.sim_fs_cut_sweep` is called. The subagent did not see the call.
- Profile the 16 unprofiled code-search hits in section 1.14.
- Check `package.lock` files for hidden links between candidate repositories.
- Decide what to do about the 2,150 repositories that appear only in lists. I filtered 215 by keyword (see the lead list in `repos6/list_only_infra.json`). I profiled the interesting ones. A full pass is not done.
- X, Reddit and `tldr.tech` content is not read. [unverified]
