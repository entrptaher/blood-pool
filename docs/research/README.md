# Research archive

[Blood Pool](../../README.md) / Research

These 26 reports capture the study on December 28–29, 2026. The early work concentrated on browser jobs. The project subsequently broadened to **general-purpose job execution**. The [design proposal](../design.md) and [roadmap](../../ROADMAP.md) carry that decision forward.

## Reading the evidence

- Start with reports **03**, **07**, **12** and **16** for the runtime. Read **17** and **19** for examples of work outliving its owner.
- Prefer later version-specific evidence when reports disagree. Report **15** revisits the census. **16–19** check actual integration boundaries. **23** corrects early assumptions about Blood Browser's worker defaults.
- Treat roadmap targets, estimates and vendor measurements as separate from locally reproduced results. The archive includes source reviews and analysis of published measurements. No Blood Pool runtime has been benchmarked.
- Version pins and links point to upstream material. Code excerpts and command examples describe what was studied. `<research-cache>` denotes a temporary source directory. No third-party checkout, private transcript or credential is required to read these notes.

## Language and execution

| Report | What to look for |
| --- | --- |
| [03 · Blood primitives](03-blood-language-primitives.md) | Effects, scheduling, traps, storage and process control. |
| [07 · Queues and workers](07-blood-queue-worker-projects.md) | Blood-native job servers, pools and supervisors. |
| [08 · Durable execution in Blood](08-blood-durable-workflow-projects.md) | Replay, durable waits, leases and workflow implementations. |
| [09 · Isolation in Blood](09-blood-sandbox-projects.md) | Process, kernel and VM boundaries and their limitations. |
| [11 · Ecosystem census](11-blood-ecosystem-census.md) | Discovery method, compiler skew, maturity signals and unprofiled leads. |
| [16 · Bloodkit and blood-jobs](16-bloodkit-and-blood-jobs.md) | Concrete limits of composing a handler with effectful work. |

## Alternatives and comparisons

| Report | What to look for |
| --- | --- |
| [04 · BullMQ, varmq and Crawlee](04-incumbents-bullmq-varmq-crawlee.md) | Job semantics, scheduling and worker behavior. |
| [05 · Durable workflow engines](05-durable-workflows.md) | History, version changes, queues, timers and replay. |
| [06 · Sandbox options](06-sandbox-options.md) | Threat models and platform constraints. |
| [12 · Wider execution landscape](12-wider-queue-workflow-landscape.md) | Queue failure modes and other runtimes to compare. |
| [17 · Artery and Bloodwright](17-artery-and-bloodwright.md) | SQL jobs, workflow ownership, fleet reports and driver compatibility. |
| [19 · Vercel Workflow and Sandbox](19-vercel-workflow-and-sandbox.md) | What persists across retries, cancellations and VM restarts. |

## Example workload · browsers and recurring data

| Report | What to look for |
| --- | --- |
| [01 · Blood Browser internals](01-blood-browser-pool.md) | Worker lifetime, process model and pool limits. |
| [02 · Bloodwright projects](02-bloodwright-repos.md) | Four drivers and their process cleanup strategies. |
| [10 · Browser, crawler and PDF landscape](10-blood-browser-crawler-pdf-landscape.md) | Engine scope, benchmark claims and pure-compute alternatives. |
| [13 · Wider browser landscape](13-wider-crawler-browser-landscape.md) | Crawlers, automation services, browser economics and operating constraints. |
| [18 · Olostep with Blood Browser](18-olostep-and-blood-browser.md) | What local checkpoints restore and what cannot be fetched. |
| [20 · Four combinations](20-four-combinations-decision-memo.md) | Which failures each combination can recover. Includes the second-crawl challenge. |
| [21 · Context.dev monitoring](21-context-price-monitoring.md) | Webdog, observable changes, alert delivery and credit assumptions. |
| [22 · Integration tools](22-context-integration-tools.md) | Clients, connectors and restart behavior. |
| [23 · Local engines](23-context-local-engines.md) | What can run locally, what can silently return partial output and updated browser defaults. |
| [24 · Price pipelines](24-context-price-pipelines.md) | GPU Terminal, TRACE and Enrichable on scheduling and paid work. |
| [25 · Context.dev portfolio](25-context-dev-portfolio.md) | Inventory of 33 public repositories and lessons for recurring jobs. |

## How the direction evolved

| Report | What to look for |
| --- | --- |
| [00 · Original synthesis and study plan](00-synthesis-and-study-plan.md) | Initial questions, decision list and corrections to the first survey. |
| [14 · Strategy draft](14-strategy-draft.md) | Early competitive goals and proposed tests. |
| [15 · Ecosystem update](15-what-already-exists.md) | New projects and corrections to earlier gap claims. |
