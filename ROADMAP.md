# Blood Pool roadmap

> **Archive.** This document describes the pre-implementation proposal; it does not describe the shipped runtime, which is documented in [README.md](README.md).

[Overview](README.md) / [Tracking issue #1](https://github.com/entrptaher/blood-pool/issues/1) / [Scope and design milestone](https://github.com/entrptaher/blood-pool/milestone/1)

**The next decision is whose work to make easier.** Start with [#2](https://github.com/entrptaher/blood-pool/issues/2). A convincing incident report should explain what failed, how the team recovered, what it cost and why an existing fix was insufficient.

## Decisions and open questions

| Status | Direction | Why |
| --- | --- | --- |
| Agreed · Dec 29, 2026 | General-purpose job execution | Backend, data, AI, media, platform and automation teams should be able to bring their own workloads. |
| Agreed · Dec 29, 2026 | Browser work is optional | A crawler exercises process cleanup, network policy and recovery. It should have no influence on what a webhook worker needs to install. |
| Proposed | Use an interrupted export and delivery as the first example | It tests both repeatable computation and an external action with an uncertain outcome. A real user incident should confirm or replace it. |
| Open | Library, standalone worker service or both | Decide from integration effort, operational requirements and which guarantees users need. |
| Open | Blood implementation and worker languages | Investigate toolchain maturity and compatibility with existing programs before committing. |
| Open | Queue, storage, workflow engine and isolation boundary | Compare reuse and replacement under equivalent guarantees. No dependency or target platform has been selected. |

## Milestone 01 · Scope and design

The [parent issue](https://github.com/entrptaher/blood-pool/issues/1) tracks the decision. Each child has its own completion criteria. Follow the links for live status.

| Order | Issue | Deliverable |
| --- | --- | --- |
| Discover | [#2 · Users and failures](https://github.com/entrptaher/blood-pool/issues/2) | First audience, costly incident and switching criteria |
| Discover | [#3 · Existing alternatives](https://github.com/entrptaher/blood-pool/issues/3) | Shortlist with versions, operating costs and gaps |
| Specify | [#4 · Ownership and retries](https://github.com/entrptaher/blood-pool/issues/4) | Outcomes after a lost acknowledgement, cancellation or takeover |
| Specify | [#5 · Resources and trust](https://github.com/entrptaher/blood-pool/issues/5) | Enforceable limits and excluded workloads per environment |
| Specify | [#6 · Durable execution](https://github.com/entrptaher/blood-pool/issues/6) | Wait, replay and version-change behavior |
| Choose | [#7 · Interface and deployment](https://github.com/entrptaher/blood-pool/issues/7) | Smallest way to run an existing handler under those guarantees |
| Evaluate | [#8 · Criteria for a credible win](https://github.com/entrptaher/blood-pool/issues/8) | Reproducible comparison plan and a result that would change the decision |

## Comparison backlog

The [archive](docs/research/README.md) covers queues, durable workflows and browser automation in the most depth. These are candidates for comparison. Inclusion here does not imply that each project has been reviewed or that all are direct competitors.

| Question | Examples to examine |
| --- | --- |
| What does a developer gain over a local pool? | varmq, Piscina, Rayon, Tokio |
| When is a persistent job queue enough? | BullMQ, Sidekiq, Celery, River, Oban, Systole, blood-jobs |
| When does a job need durable steps and signals? | Artery, Temporal, Restate, DBOS, Vercel Workflow |
| Which workloads need stronger isolation? | Wasmtime, Deno, E2B, Firecracker, Vercel Sandbox |
| When does work belong on another machine? | Ray, Dask, Nomad, Modal |
| What should survive a failed worker? | Erlang/OTP, Akka, Orleans |
| Which problems belong in a workload adapter? | Crawlee, Bloodwright, Blood Browser, Olostep, Context.dev |

## When to move beyond research

Record the first audience, one primary non-browser workload, a credible existing alternative, required guarantees and a measurable adoption threshold. Compare the [proposal](docs/design.md) against the [evaluation plan](docs/evaluation.md).

- **Adopt** an existing runtime when it meets the need with acceptable operating effort.
- **Extend** an existing component when a small, testable change closes the gap.
- **Build** a missing capability when there is evidence that the alternatives fail a required guarantee or cost target.
- **Defer** the decision if the evidence cannot distinguish those outcomes.

Capture the conclusion, alternatives considered, evidence, trade-offs and a reason to revisit in the repository. The issues carry discussion. The repository should still tell the story if read offline.
