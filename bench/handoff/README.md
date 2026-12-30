# Two ways to keep a tab alive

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
