# How a job survives an interruption

> **Archive.** This document describes the pre-implementation proposal; it does not describe the shipped runtime, which is documented in [architecture.md](architecture.md).

[Blood Pool](../README.md) / Design proposal · 29 December 2026

**Decision so far.** The runtime serves general-purpose work. Browsers, PDF renderers, AI tools and media processors are optional executors. Each workload owns its inputs, output validation and rules for repeating an external action.

**Proposal for review.** Make one promise easy to understand. After a crash an operator can see which work finished, what may still be running and which actions need evidence before they can safely repeat. The rest of this document proposes how to express and test that promise.

## A job, an attempt and an effect

A job is a request for a result. An attempt is one worker's temporary permission to produce it. An effect is an action that could change another system. A job can have several attempts. Retrying an attempt must preserve the identity of the same intended effect.

| Identity | Lifetime | Example |
| --- | --- | --- |
| Submission key | One caller intent, scoped to the customer and a declared retention period | A repeated request for the same monthly export |
| Job ID | Through terminal state and the documented history period | The export and its progress |
| Attempt ID and ownership generation | A single claim | Worker B resumes after worker A disappears |
| Step ID and version | One occurrence within a run, stable through retry | Render the report using the chosen template revision |
| Effect key | One intended change at the destination | Notify one customer about this revision |
| Receipt | Evidence from the destination or the system of record | The receiver's delivery identifier |

A deliberate resend or a corrected export is a new intent. Deduplicating by payload alone could silently discard it. A submission key reused with different inputs should surface a conflict.

## Proposed responsibilities

```mermaid
flowchart TD
    C["Client or schedule"] --> A["Check identity and admission limits"]
    A --> J["Record job and progress"]
    J --> S["Choose eligible work within budget"]
    S --> W["Grant an attempt to a worker"]
    W --> X["Run the workload under its policy"]
    X --> R{"What can we verify?"}
    R -->|Result| F["Check ownership and commit"]
    R -->|Safe to repeat| B["Persist a delayed retry"]
    R -->|Effect uncertain| H["Wait for a receipt or review"]
    B --> J
    H -->|Reconciled| J
    F -->|Next step| J
    F -->|Done| D["Return result and history"]
```

The diagram describes responsibilities. They can share one process for trusted work or span a controller and isolated workers. It does not prescribe a network service, queue library or database schema.

### Worker pool

Admit only work that fits the current CPU, memory, process and concurrency budgets. Keep limits per customer and per downstream service visible. A busy customer must not consume every slot indefinitely. When a job cannot fit on any eligible worker, show the reason. Queue wait time and execution time need separate measurements.

An embedded pool is a candidate for small trusted tasks. Its caller should know whether accepted work can disappear on process exit. A durable mode must acknowledge submission only after the chosen store has recorded the job to the promised durability level.

### Durable queue

In durable mode, grant a time-limited claim with a new generation. Use the store's authority for time and ownership. Check active state, generation and expiry when renewing, retrying or committing. Where supported, commit the job result and the next unit of work in one transaction. Otherwise identify the handoff that needs recovery.

A heartbeat shows that something is alive. It cannot establish that a task is making progress. Independently bound the duration of an attempt. On expiry, reject stale writes and decide whether the work is safe to reassign. An old process can still act on another system after losing its claim.

### Workflow

A completed step records a validated result or a reference to it. Persist the input version, code version and the identity of the step. A timer or approval releases the worker. A later worker checks that the saved state is still usable before continuing. If the previous code revision is unavailable, surface the mismatch and require an explicit migration or recovery choice.

The first comparison should include both a stored state machine and replay of recorded steps. Measure what a worker must read to resume step 1,000. Decide whether either model needs a dedicated engine only after comparing existing options.

### Execution and isolation

Keep ordinary jobs independent of browser sessions, model providers and document formats. An executor must describe its input, progress signal, stop behavior, artifacts and evidence of completion. The scheduler can use those facts without understanding the workload's business meaning.

| Trust assumption | Candidate boundary | Evidence required before advertising it |
| --- | --- | --- |
| Trusted code in the caller | Local task pool | Scheduling fairness, cancellation behavior and impact of process failure |
| Trusted code that may crash or exhaust memory | Supervised process with enforced limits | Deadline, descendant cleanup, memory pressure and preserved coordinator progress |
| Mutually untrusted customers or arbitrary code | Separately reviewed isolation boundary | Explicit network, file, secret and resource policy, platform-specific verification and independent review |

If a required boundary is unavailable, decline that placement. A job must never silently receive weaker isolation. Memory safety, measured memory consumption and tenant isolation require separate evidence.

## Walkthrough · a report and its webhook

Suppose the PDF is already stored and verified. Worker A sends the notification and then loses its connection. Worker B receives the next claim.

| Evidence available to B | Proposed behavior |
| --- | --- |
| The report was never published | Recreate or verify it before starting delivery. |
| A matching report exists and delivery has not begun | Reuse the report and start the delivery step. |
| The receiver confirms acceptance | Save the receipt and finish without another send. |
| The receiver honors the same effect key for the entire retry window | Retry with that key and save the authoritative response. |
| A send may have happened and the receiver offers neither lookup nor deduplication | Hold the action as `unknown`. Show the original request identity, time and evidence needed to reconcile it. |
| A reports success after B has taken ownership | Reject A's stale state change. Preserve any useful receipt for reconciliation. |

The worker must record intent before dispatching an external action. A crash after recording intent but before sending can also leave an uncertain outcome. Reporting uncertainty is preferable to declaring success or charging twice.

Cancellation prevents further scheduling and requests termination of the active attempt. Report termination separately from any effect that might already have occurred. A cancelled run can still have an unresolved delivery.

## What the operator should see

A single job history should answer who submitted the work, which version ran, why it waited, what resources it used, who owns it now and why a repeat is safe or blocked. Link to results and receipts under the same access policy as the job. Keep credentials and raw customer payloads out of routine logs.

Recovery choices should say exactly what they repeat. Rechecking a saved document, reissuing a paid request and resending a webhook have different consequences. Record the operator's choice and evidence.

## Decisions still open

- Which users experience the most expensive recovery failures today?
- Where does a library stop being sufficient and a durable service become useful?
- Should Blood be the implementation language, an optional worker language or both? How would existing programs participate?
- Which guarantees can an existing store, workflow engine and supervisor already provide together?
- Which operating systems and trust boundaries can we support with evidence?

The [evaluation plan](evaluation.md) makes these questions testable. The [roadmap](../ROADMAP.md) links them to the issue tracker. Nothing here commits the project to an implementation.

### Research that informed this proposal

- [Blood's runtime and effects](research/03-blood-language-primitives.md) and [the embedded integration study](research/16-bloodkit-and-blood-jobs.md) explain why the handler interface matters.
- [Artery and Bloodwright](research/17-artery-and-bloodwright.md) illustrate ownership, lease duration and growing history.
- [Vercel Workflow and Sandbox](research/19-vercel-workflow-and-sandbox.md) distinguish controller state from a live execution environment.
- [GPU Terminal, TRACE and Enrichable](research/24-context-price-pipelines.md) distinguish retrieval, saved results and uncertain spend.
