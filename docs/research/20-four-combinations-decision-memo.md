# Which browser workloads can the four candidates recover?

29 December 2026 · Decision memo for Blood Pool · Research only

**Start with the failure that matters.** Olostep is the closest existing tool for continuing a public documentation crawl. Artery with a SQL workflow worker is the most promising self-hosted candidate for a task that pauses for approval. Vercel is the managed reference for that same task with isolated execution. Bloodkit and blood-jobs make the most sense when the application already owns a SQL transaction. I would defer building a new queue or workflow engine.

These are choices for evaluation. No head-to-head run has established a performance winner. Two of the proposed pairs have no verified integration. The managed example works in two separate parts. Only the Olostep CLI already joins a browser with a resumable crawl in the path studied.

## The first win worth proving

The [Context.dev review](25-context-dev-portfolio.md#how-this-changes-the-cost-challenge) adds two hosted comparisons for the same job. Require equivalent coverage from each before choosing the cost baseline.

**Give a customer an accurate change report after a crash, at half the cost of their best existing setup.** This is a proposed stretch goal. The recurring workload below is a way to test the idea before choosing a foundation. No results exist yet.

Imagine a team monitoring ten public catalogs. Their customers need to know what changed since yesterday. A crawler can appear fast by returning yesterday's cache. It can also flood customers with false removal alerts when a site times out. The customer pays for both mistakes.

### The second crawl

1. **Establish the starting point.** Use ten controlled catalogs with 100 products each. Give each contender the same starting URLs, access rules, pacing, resource budget and isolation requirements. Check all 1,000 initial records against a separate answer key. Charge for the initial crawl and keep each contender's normal saved state.
2. **Change the catalogs.** Update 50 products, remove 10 others and add 10 new ones reachable only through changed listings. For 20 of the 50 updates, change the data loaded by JavaScript while leaving the initial HTML unchanged. Keep the answer key hidden from the systems under test.
3. **Interrupt the second pass.** Make one unchanged listing temporarily unavailable. Stop a worker after it discovers new links and before it confirms completion. In a separate trial let an old worker return after another takes over. The catalogs remain stable through recovery. Count repeated requests and attempts, including work abandoned during restart.
4. **Check what the customer received.** Expect exactly 50 updates, 10 additions, 10 removals and 940 unchanged products. Verify the final 1,000 rows and the 70 distinct notifications in an independent test inbox. A duplicate notification still counts as an error even when the final database is correct. An unavailable page stays unresolved until its state is verified. Report incomplete runs separately.

### How to judge the result

Compare against the strongest existing end-to-end setup that completes the same assignment. Include Crawlee Adaptive with persistent storage and a full browser refresh as controls. Score Olostep separately on the subset its network policy supports. Keep the amount of custom integration work visible for every contender.

- **Correctness comes first.** A missed change, false removal, duplicate alert, cross-customer data leak or stale result accepted after takeover disqualifies that run. An unresolved run misses the completion target. Publish all failures.
- **Compare total cost at the same deadline.** Divide the cost of all trials, including failed attempts, by the number of fully correct reports delivered on time. Count both passes, storage, network, browser startup, recovery and cleanup. Use common unit rates for self-hosted contenders and show managed bills separately. If nobody finishes correctly, report the failure and leave the cost comparison open.
- **Show where the savings came from.** Compare full refresh with selective reuse, then force the same browser for all rendered pages. Report browser launches, CPU time, peak memory across the whole deployment, recovery time and manual interventions. Repeat on unseen catalog layouts and publish the spread. Keep cold and repeat results separate.

If savings come mainly from avoiding unnecessary rendering, prioritize content validation and reuse. If failures cluster around interruption, prioritize recovery of discovered work and delivered notifications. A queue rewrite earns consideration only if swapping the queue while holding browser work constant materially changes the result.

The test inbox makes read-only monitoring measurable. A separate controlled submission trial below is still necessary before trusting a workflow to act on an external account.

## Read the four studies

| Study | Existing evidence | What limits its use |
|---|---|---|
| [16 · Bloodkit and blood-jobs](16-bloodkit-and-blood-jobs.md) | Transactional job creation and completion. Separate crawler with a cache and a warm browser. | The stock job handler cannot directly request the host services the crawler needs. Pending URLs live in memory. The crawler can mark incomplete content successful. |
| [17 · Artery and three Bloodwright drivers](17-artery-and-bloodwright.md) | SQL workflow history, signals and remote workers. Browser drivers exist independently. | A slow step can outlast the lease. An approval survives longer than a browser session. No joint crash test was located. |
| [18 · Olostep Blood Sandbox](18-olostep-and-blood-browser.md) | Live read-only crawl, VM rotation, local checkpoints and a tested interruption between batches. | The host recreates selected GETs. The crawl path cannot carry a normal login, arbitrary API fetch or form POST. Failed child pages can remain in the recovered output. |
| [19 · Vercel Workflow and Sandbox](19-vercel-workflow-and-sandbox.md) | First-class durable sandbox operations and a separate live Blood Browser capture example. | VM snapshots preserve files. A running tab and its pending request disappear on stop. No verified combined crawler or destination-level deduplication. |

## Follow one interruption through all four options

Imagine a site with 100 expected records. Page 42 reveals three more URLs. The worker loses contact just after extraction, before it acknowledges completion. After recovery the operator sees a green job. How much does that establish?

- **Bloodkit and blood-jobs.** The queue can reject an old completion. It has no record of the three URLs in the [crawler's in-memory list](https://github.com/henriquemeireles7/bloodkit/blob/9cd9894c4823f47b78a197935a58777de218ef35/packages/crawl/src/spider.blood#L245-L295). A retry of the whole crawl starts from the seed. The [renderer fallback](https://github.com/henriquemeireles7/bloodkit/blob/9cd9894c4823f47b78a197935a58777de218ef35/packages/crawl/src/lib.blood#L293-L327) can cache the original HTML when the required JavaScript result is missing. A completed job can still be missing records.
- **Artery and Bloodwright.** If the step result was committed, replay can reuse it. If it existed only in the browser or worker, the visit can run again. A [lost response to a committed report](https://github.com/DavideCarvalho/artery/blob/f53deecd683a3f7723eb0c5134a4299909ec4a90/packages/artery-durable-sql/remote.blood#L93-L138) differs from a lost report. Only a recorded result that includes the discovered work, or a separately saved record of it, can recover the three URLs.
- **Olostep.** The [checkpoint](https://github.com/olostep-api/blood-sandbox/blob/c5e548a9d8a1360311cfdb97c26764b11fa5f4df/pkg/cli/crawl.py#L72-L148) pairs the page record with links added to pending work. A recorded page replays locally. An unfinished page can be fetched again. A recorded error can replay too. Even when the restored file is identical, verify the expected fields and missing URLs.
- **Vercel.** A completed workflow step can return its recorded result. The [actual browser playground](https://github.com/vercel-labs/blood-browser-playground/blob/fd07cfeb45e3c5609631e2e1d83003af267a3bda/lib/sandbox.ts#L21-L58) instead reads a single capture from a temporary VM and deletes it. The demo never records pending URLs in a workflow. Composing the two examples remains an untested proposition.

Now suppose page 42 submits a request. **An approval proves permission. The ownership check governs which result the store accepts. A receipt proves what the destination accepted.** These answer different questions. In two of the reviewed crawl paths, the operation is outside the supported request set. In the other two, a remote site may already have acted before a worker loses its reply. If the destination cannot enforce a stable key or reveal a conclusive receipt, the safe outcome is unresolved pending review. This is consistent with [Workflow's retry guidance](https://workflow-sdk.dev/docs/foundations/idempotency) and [Artery's fleet contract](https://github.com/DavideCarvalho/artery/blob/f53deecd683a3f7723eb0c5134a4299909ec4a90/packages/artery-durable-fleet/README.md#L59-L70).

## What changes our earlier strategy

1. **Validate results before counting speed.** Even a successful HTTP response or identical replay can preserve a page shell. [Bloodkit's launch flags](https://github.com/henriquemeireles7/bloodkit/blob/9cd9894c4823f47b78a197935a58777de218ef35/packages/browser/src/cdp_fence.blood#L21-L30) appear incompatible with the [Blood Browser 0.1.12 service parser](https://github.com/context-dot-dev/blood-browser/blob/v0.1.12/pkg/app/cdp_cli.blood#L34-L112). Olostep can render bundled scripts while missing records loaded through an API. Both cases need a known expected result.
2. **Select the driver and execution mode together.** For trusted self-hosted work, first compare Artery's SQL workflow path on PostgreSQL with Thimorrow's separately versioned agent process. Compare collective-sw when explicit browser storage export matters, or raihankhan-rk for existing JS or Python automation. [Artery's default remote lease](https://github.com/DavideCarvalho/artery/blob/f53deecd683a3f7723eb0c5134a4299909ec4a90/packages/artery-durable-fleet/worker.blood#L15-L29) allows 30 seconds for the step and its report. A [single navigation](https://github.com/collective-sw/bloodwright/blob/3828c3560b66d4ec1d7a7defe04cd3269fa04bde/bloodwright/context.blood#L65-L75) can already consume that budget. Start with a short controlled operation. Independent process versions reduce compiler coupling while leaving isolation and session recovery to verify.
3. **Measure the whole job.** Olostep's [4.47-second result](https://github.com/olostep-api/blood-sandbox/blob/c5e548a9d8a1360311cfdb97c26764b11fa5f4df/bench/README.md#L1-L15) uses generated pages without live network waits or pacing. Its adapter RSS excludes the VM. A queue microbenchmark excludes rendering. Vercel [bills provisioned memory](https://vercel.com/docs/sandbox/pricing) even when a browser uses less. Preserve startup, retries, omitted content, host and guest memory, cleanup and billed duration in any comparison.
4. **Separate memory safety, memory limits and isolation.** [Blood documents gaps in its ownership checker](https://github.com/anomalyco/blood). [Blood Browser warns that worker processes do not isolate tenants](https://github.com/context-dot-dev/blood-browser/blob/main/SECURITY.md). The [Olostep preview](https://github.com/olostep-api/blood-sandbox/blob/c5e548a9d8a1360311cfdb97c26764b11fa5f4df/SECURITY.md#L3-L10) assumes reviewed workloads. [Vercel documents a per-sandbox VM](https://vercel.com/docs/sandbox/concepts/security) with outbound access open by default. No runtime audit or hostile-tenant assurance follows from this review.

## Which evidence would change the decision?

| Proposed comparison | What must be held constant | Evidence that matters |
|---|---|---|
| Olostep vs [Crawlee Adaptive](https://crawlee.dev/js/api/playwright-crawler/class/AdaptivePlaywrightCrawler) and plain HTTP on public pages | Same permitted domains, page set, expected content and pacing. Split server-rendered, bundled-script and API-dependent pages. | Count correct unique records against all expected records, missed URLs, failures reused after restart and repeat fetches. Compare speed only at equivalent coverage. |
| Artery SQL vs Vercel Workflow after human approval | Same controlled account, browser version where possible, action and required isolation. Wait past the session deadline and switch workers. | Verify the approval, current account, changed page contents, surviving processes and time to resume correct work. Treat unsupported login as a capability gap. |
| Blood-jobs vs Bloodkit's own queue for local SQL work | Same storage medium, durability settings, job size and fault timing. | Separate accepted jobs lost, stale results committed, redeliveries and duplicate business rows. Check the compiler and browser launch constraints first. |
| Remote action with a lost reply | Controlled destination with its own audit log. Repeat with and without destination deduplication. | Count actual accepted submissions, duplicate attempts, correctly held cases and false success reports. Unexpected repeat submissions disqualify automatic retry. |

Use elapsed time, CPU time, total peak memory under the same accounting method and total cost per correct unique result. Report coverage next to each rate so dropping hard pages cannot improve the ranking. Only narrow the product scope after a candidate falls short on a workload we need. These are proposed comparisons, with no software installation, implementation or test execution in this study.
