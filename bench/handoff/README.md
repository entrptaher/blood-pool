# Two ways to keep a tab alive

For the follow-up experiment with continuous memory replication, see [COLO and output acknowledgements](../replication/README.md).

We tested two different failures on December 30, 2026. The first test moved a Blood Pool job to another worker. The second moved Chromium itself during a planned VM migration. The experiments were independent.

## Worker failure · Blood Pool

A separate browser host retained Chromium 154. PostgreSQL 17 recorded leases and completed steps. Both Linux workers ran Node 22.23.5. They used private connections over SSH. The test killed the first worker after a checkpoint, leaving the browser and database running on dev-2.

| Observation | dev-2, first attempt | dev-1, second attempt |
| --- | --- | --- |
| Database outcome | Lease expired | Completed |
| JavaScript value | 0.5751470133157461 | 0.5751470133157461 |
| Timer ticks | 2 | 487 |
| Unsaved input | `unsaved-bf436d08-3696-4721-a437-19580fe9e622` | Same string |

The checkpoint recorded the random number and timer count. The second attempt read the live DOM and JavaScript heap without recreating them. The first attempt began at 17:04:32 UTC. The second claimed at 17:04:45 and finished at 17:05:03. This was a functional test over a high-latency link. An earlier run hit a two-second locator timeout and exhausted retries on the single-use test tunnel. The successful run read all three fields in one evaluation.

A second two-server run on the final code also passed. Job `ce0d17f8-01ac-4cd5-9b55-fe87412fee20` retained its unsaved input and JavaScript value `0.1186570102676543` from tick 0 to 464.

A third run used a local HTTP server sending a continuous [EventSource](https://developer.mozilla.org/en-US/docs/Web/API/EventSource) stream every 100 ms. The first worker observed message 3. After SIGKILL, the second observed message 252 with the same JavaScript value (0.8410917921247324) and the same unsaved text. The server logged one connection, which closed at message 313 on cleanup. The browser host stayed on dev-2 for the entire test. This was a worker failure, not a browser machine failure.

Run `npm run demo:handoff` on a Linux sandbox host for a local retry. The [automated SIGKILL test](../../src/node/__tests__/sessions.test.ts) uses separate worker processes and the same protocol. [Configure separate servers](../../docs/node.md#live-chromium-handoff).

## Planned browser-host migration · QEMU experiment

A separate networkless Linux guest ran headless Chromium under QEMU 10.0.13 on two x86-64 VMs. The page generated two random identifiers in the guest. It put one in a JavaScript variable and the other in an unsaved input, then logged both with a counter every second. Neither identifier was supplied to the destination browser.

The source entered QEMU's `postmigrate` state. The destination entered `running`. These are the adjacent guest console records, with log prefixes removed.

```text
dev-2  ACTIVE id=186752b9-bfda-4b59-9cab-01df765ded5b value=draft-2e8b0855-35e7-40ca-9367-833045726be9 tick=162
dev-1  ACTIVE id=186752b9-bfda-4b59-9cab-01df765ded5b value=draft-2e8b0855-35e7-40ca-9367-833045726be9 tick=163
```

We observed tick 198 on dev-1 before shutdown. Source QMP reported 13,245 ms migration time, 640 ms source downtime and 1,128,577,477 bytes transferred before transport compression. These counters exclude buffering and destination startup. On the hosts, the last source record appeared around 17:08:45 UTC and the destination was producing records by 17:09:13. **Do not interpret the consecutive ticks as uninterrupted wall-clock time.**

### Reproduce the VM experiment

1. Use disposable, compatible Linux x86-64 hosts. In an empty directory on Debian with Chromium, GNU cpio, DejaVu fonts and static BusyBox, run the [guest builder](make-guest.sh) with the kernel and static BusyBox binary as arguments. We used Debian 6.12.122, BusyBox 1.37 and a RAM-only initramfs. Copy the same kernel and initrd to the destination. Keep the QMP socket and RAM stream private.
2. Use matching QEMU, firmware and CPU models. Start the source with the command below. Start the destination with the same command plus `-incoming unix:incoming` and use a private authenticated Unix socket forward between the hosts.

```sh
qemu-system-x86_64 -machine pc -accel tcg -cpu max -m 1792 -smp 2 -nodefaults \
  -display none -serial file:serial -qmp unix:mon,server=on,wait=off -nic none \
  -no-reboot -kernel kernel -initrd initrd -append 'console=ttyS0 quiet panic=-1 random.trust_cpu=on'
```

3. Wait for `ACTIVE` in the source serial log. From a QMP client on the source, negotiate `qmp_capabilities`, then send `{"execute":"migrate","arguments":{"uri":"unix:forwarded"}}` where `forwarded` reaches the destination's incoming socket. Inspect `query-migrate` and both `query-status` replies. Compare the last source and first destination records. Keep only one guest active.
4. Our first SSH stream was too slow and we cancelled it while the source kept running. For the recorded run, we used gzip and authenticated encrypted chunks on temporary shared storage. The destination used a separately built initramfs resized to the same size as the source. For a repeat test, reuse the exact same files.

This VM experiment exercises [QEMU live migration](https://www.qemu.org/docs/master/devel/migration/main.html). It is outside the SDK. A real deployment also needs compatible storage and network continuity. We did not test active TCP, WebSocket or third-party website sessions during relocation. A sudden loss of the only VM before its memory transfers cannot be recovered this way.

## Sudden browser-host failure

Two more experiments on December 30, 2026 tested loss of the browser service itself. In both, we killed only dedicated test processes, leaving the shared servers and independent database running. Neither test simulated a datacenter outage.

### SDK recovery · fresh Chromium

The primary Chromium service ran on dev-1, with the worker, standby and PostgreSQL 17 on dev-2. The worker connected over private SSH streams. Chromium created a random value inside a form. A completed step saved the draft, then the test harness sent SIGKILL to the primary systemd scope containing the browser host and its Chromium processes. There was no pre-shutdown save.

PostgreSQL recorded these events for job `0ddaf6f7-4d2d-4b1b-8ef8-0b094a048000`. Times are UTC.

| Event | Time | Observation |
| --- | --- | --- |
| First grant | 17:34:54.026645 | Generation 1, primary browser |
| First attempt failed | 17:35:18.746082 | Processor lost the browser |
| Retry claimed | 17:35:18.748810 | Generation 2 |
| Standby grant | 17:35:22.074734 | New identity, `replaced: true` |
| Completed | 17:35:22.576738 | Saved draft restored in the new page |

The replacement reported `runtime: 0.671497762871178` and `restored: "draft-0.5771982373404083"`, matching the first browser's saved draft. **3.831 seconds** elapsed from the recorded attempt failure to completion in this run. Detection time depends on the connection, timeouts and lease. This is one functional measurement. Earlier setup attempts encountered a disconnected database tunnel and an overlong Chromium socket path before fault injection. We kept the single-connection test transport alive and shortened the temporary path.

Use [the SDK guide](../../docs/node.md#browser-host-failover) or run `npm run demo:failover` on a Linux sandbox host. The [SIGKILL test](../../src/node/__tests__/failover.test.ts) also checks that two hosts racing for the same generation cannot both receive a grant.

### VM standby · browser memory with rollback

This separate infrastructure experiment used the [offline guest](make-guest.sh), QEMU 10.0.13 with TCG, and Chromium 154. The host kernel rejected QEMU's background snapshot option. Instead, we took an ordinary migration stream to a file and resumed the source immediately. We copied the compressed image off-host with authenticated encryption, verified its SHA-256 on both machines and preloaded the destination in paused mode. The active VM continued executing after the checkpoint. No new state was transferred at failure time.

| Event | UTC | Guest timer |
| --- | --- | ---: |
| Source resumed after checkpoint | 17:29:17 | 38 |
| Standby confirmed paused, incoming completed | 17:29:58 | — |
| Source VM killed with SIGKILL | 17:30:09.479 | 90 |
| Source process confirmed gone | 17:30:09.547 | — |
| Destination resumed | 17:30:14.049 | — |
| First destination output observed | 17:30:14.289 | 39 |

```text
dev-2  ACTIVE id=7dfc128f-f8fd-4535-b5ef-9cecb9079acc value=draft-95b1bbea-8e7b-4c17-8824-ff9ed6e15587 tick=90
dev-1  ACTIVE id=7dfc128f-f8fd-4535-b5ef-9cecb9079acc value=draft-95b1bbea-8e7b-4c17-8824-ff9ed6e15587 tick=39
```

The same JavaScript identity and unsaved draft survived. **The guest repeated approximately 52 seconds of history.** First output was observed about 4.8 seconds after the kill, including the cross-host test controller. The snapshot took 13.5 seconds to generate, with 1.003 seconds of reported source downtime. The gzip file was 275,710,986 bytes. We measured one checkpoint, not continuous replication.

### Repeating the offline standby test

Use the two compatible QEMU hosts described above, a RAM-only guest and private scratch directories. Never use these steps on a live production service.

1. Boot only the source and verify the unique page ID. Through its QMP monitor, negotiate `qmp_capabilities` and request `{"execute":"migrate","arguments":{"uri":"exec:gzip -1 > replica.gz"}}`.
2. Wait for `query-migrate` to report completed. Resume only the original using `{"execute":"cont"}`. Verify `gzip -t replica.gz`, transfer over a secure channel and verify the checksum independently on the destination.
3. Start the destination with the same command as the source plus `-S -incoming "exec:gzip -dc replica.gz"`. Verify incoming migration completed and `query-status` reports paused. Confirm the source counter continues advancing.
4. Kill the dedicated source VM process without requesting a final snapshot. Verify the specific source PID is gone and cannot automatically restart. Only then send `cont` to the standby. Compare both console logs and delete private RAM files when done.

An offline RAM image is **not a safe commit point for a live website**. A restored VM can issue an action again, and external connections may already be invalid. Production HA needs fencing, independent storage and an output-commit strategy. See [QEMU COLO](https://www.qemu.org/docs/master/system/qemu-colo.html) and [Remus](https://www.usenix.org/legacy/event/nsdi08/tech/full_papers/cully/cully_html/index.html). The SDK does not manage hypervisor snapshots or automatically promote VMs.

## Silent host latency

How long does a retry wait if the preferred host accepts a socket and never replies? On dev-2, the median fell from **35.767 s to 1.777 s**. The old worker waited 5 s for the old tab, then 30 s for a new one on the same silent host. The new worker gives it one first-response deadline (default 1 s), skips it on the second pass and launches Chromium on the responsive host.

| SDK | Trial 1 | Trial 2 | Trial 3 | Silent host probes per attempt |
| --- | ---: | ---: | ---: | ---: |
| [bf530e3](attach/baseline.jsonl) | 35.972 s | 35.506 s | 35.767 s | 2 |
| [Bounded probes](attach/current.jsonl) | 1.998 s | 1.708 s | 1.777 s | 1 |

Run [attach.mjs](attach.mjs) with `npm ci && npm run build && node bench/handoff/attach.mjs` on Linux. For the baseline, copy the same script into a clean checkout of bf530e3. We used Node 22.23.5, PGlite, Chromium 154 and local Unix sockets, baseline first. Each generation-two job had no previous browser binding. Each received exactly one new binding on the standby. The harness times the broker request through the local listening socket, including cold Chromium launch. It excludes lease expiry, queue delay, Playwright connection, network transit and page restoration. Other sandbox checks ran during part of the baseline. This small test describes one specific timeout path. See [configuration and limits](../../docs/node.md#browser-host-failover).
