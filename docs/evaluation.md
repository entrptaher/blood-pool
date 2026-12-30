# How Blood Pool would earn a performance claim

> **Archive.** This document describes the pre-implementation proposal; it does not describe the shipped runtime. The measured results are in [the benchmark results](../bench/results/bp/README.md).

[Blood Pool](../README.md) / Evaluation plan · Proposed experiments, no results yet

The first question is whether anyone has a costly problem that the tools they already use leave unsolved. A faster queue matters only when queue time changes the outcome they care about.

## Start with a real incident

For each candidate audience, capture one failure from a public incident, issue or an authorized conversation. Preserve the source and date. Separate the report from any later fix. Record the current stack, workarounds, frequency, time spent recovering, consequences of repeating the work and what would justify switching. If the latest release fixes it, retire that example or narrow the claim.

Choose a first audience by the cost of the problem, the strength of the evidence and the cost of migrating. A compelling result could be a small extension to an existing project.

## Compare complete jobs

These are proposed reference workloads. Use controlled inputs before real traffic. Choose at least one workload that requires no browser. Report an unsupported capability separately from a measured failure.

| Workload | Failure or pressure to introduce | Independent evidence of success | Starting comparison |
| --- | --- | --- | --- |
| Deliver a webhook | The receiver accepts the request and the reply is lost. Redeliver an old attempt after takeover. | The receiver's ledger records each intended effect. Repeat with a receiver that cannot deduplicate. The second case should surface uncertainty. | BullMQ or Systole plus the same receiver |
| Import a file | Stop after a batch is written, before the cursor advances. Restart with a changed source version. | Compare row IDs, values and input revisions against a manifest. Verify that missing and repeated rows are visible. | Existing SQL queue and the same importer |
| Convert media | One large job hits its memory limit while small jobs continue. Terminate a parent during cleanup. | Validate output metadata and content, count surviving processes and measure small-job latency. | A bounded subprocess pool running the same converter |
| Execute an AI tool | A paid read completes before its result is saved. Grading fails on the next attempt. | Compare a controlled provider's request log, receipts and charges. Regrade saved evidence without another charged read. | A workflow engine using the same provider fixture |
| Wait for approval | Suspend, change code version and resume on a different worker. Cancel during execution. | Verify the exact input approved, the version used, conflicting decisions, actual running work and remote effects. | Artery SQL and Vercel Workflow under comparable policies |
| Monitor a catalog | A page changes behind identical HTML. A source goes offline. Restart after discovering links. | Check the final records and the recipient's inbox against the [second crawl](research/20-four-combinations-decision-memo.md#the-second-crawl). | Crawlee Adaptive, Olostep where applicable and [hosted extraction](research/25-context-dev-portfolio.md#how-this-changes-the-cost-challenge) |

Also compare a pure in-memory workload with a small native worker pool or varmq. Keep it in a separate table from durable and isolated execution. A local function call and a committed job carry different guarantees.

## What counts as a win

1. **Correctness.** Account for every accepted job at the deadline. Distinguish completed, terminally failed, cancelled, unresolved and still pending. Record attempts, lost jobs, duplicate outputs, duplicate remote effects and accepted stale writes independently.
2. **Safety and recovery.** Set the required isolation policy before running the comparison. Count incorrect placements, resource-limit failures and live descendants after cleanup. Report time from interruption to restored progress. A held action is safer than an unsafe repeat, but still counts as unresolved work.
3. **Efficiency at the same service level.** Measure end-to-end latency, queue wait, useful results per second, CPU time and aggregate peak memory. Include preparation, storage, retries and teardown. Separate warm and cold runs. For managed services, include metered components, allowances and the region.
4. **Operator effort.** Count manual interventions, time spent diagnosing an incomplete job, required services and the changes needed to move an existing handler. Include the cost of resolving an ambiguous delivery.
5. **Bound the claim.** Report coverage and failures beside cost. Divide total cost across all trials by the number of correct results delivered within the deadline. With zero qualifying results, show no unit cost. Publish losses as well as wins.

## Rules for a fair comparison

- Use the same inputs, output checks, trust boundary and durability level. Document differences that cannot be removed. Never trade a weaker guarantee for a better headline.
- Pin the compiler, dependency revisions, operating system and settings. Record default behavior and tuned behavior separately. Keep host memory, guest limits, process RSS and billed memory distinct.
- Compare clean runs with controlled failures at specific boundaries. Keep read-only retries separate from writes and paid calls. Never use real customers or payments for fault experiments.
- Keep some inputs unseen while tuning. Alternate contender order. Record sample sizes, seeds, the full spread and why any trial was excluded. A small sample with no observed failure cannot establish a universal guarantee.
- For a promising gain, change one variable at a time. For example, use the same handler and store with a different scheduler, or the same scheduler and handler with a different store.

## Record for each future decision

| Field | Record |
| --- | --- |
| Question | Whose problem is being measured and which choice the answer would change |
| Comparison | Versions, configuration, cost basis and the best existing alternative |
| Evidence | Public source or authorized fixture, expected results and actual observations |
| Outcome | Correct, missing, duplicate, late and ambiguous results with counts |
| Trade-offs | Migration effort, operating burden and limits of generalization |
| Decision | Adopt, extend, build, defer or stop, with a reason to revisit |

The [roadmap](../ROADMAP.md) tracks this work. No benchmark target in the older research is a published result for Blood Pool.
