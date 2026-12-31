# Live Chromium over a secure WebSocket

This Linux experiment moves a running browser between two QEMU processes. An independent HTTPS site accepts exactly one page load and one authenticated TLS 1.3 WebSocket upgrade. Its cookie is Secure and HttpOnly. It sends four fresh random challenges. For each reply the site checks the full JavaScript message history, page identifier and unsaved input. There is no reload or reconnect code.

| Experiment | Failure | Observed recovery |
| --- | --- | --- |
| [One sandbox](../results/wss/) | Kill the primary after the second response. Send the next challenge during takeover. | 341 ms |
| [One sandbox with packet loss](../results/wss-cut/) | Withhold guest output on the third challenge. Kill the primary and deliberately wait three seconds. | 3,123 ms |
| [Two sandboxes with packet loss](../results/wss-remote/) | The standby runs on dev-1. Kill the primary QEMU on dev-2 while withholding its reply, then wait three seconds before takeover. | 7,768 ms |
| [Two sandboxes, repeat](../results/wss-remote-repeat/) | Same failure with inbound batching enabled. | 8,980 ms |

Each time is a **single observation** from confirmed VM process exit until the site received the third response. It excludes detection. Successful takeover preserves the connection, with a visible pause. The site issues the final challenge only after receiving the previous reply. The trial fails on a second page, second upgrade, missing response, wrong history or changed draft. Run `npm run verify:replication` from the repository root to recheck the saved traces.

The two-host trial used a private shared-volume relay for both migration and network traffic. The HTTPS service and Ethernet switch stayed on dev-2. The third nonce appeared in the primary browser console before the harness discarded the outgoing encrypted payload. Then the harness killed and reaped the VM. The standby received the exit message over a second authenticated channel and took over the same TCP connection. The fourth challenge completed on the standby with the original draft and full message history.

The initial cross-host attempt timed out waiting for the second reply. With one checkpoint per outbound frame the slow shared volume allowed TCP retransmissions to accumulate. It was stopped before takeover and excluded from successful runs. The next run grouped outbound frames and allowed 100 seconds for a protected exchange. The first two round trips took 9.744 and 28.402 seconds. Draining queued inbound packets before each freeze yielded 10.950 and 4.850 seconds on the repeat. That reduced the second exchange but increased the time to the first post-crash reply. Two runs cannot establish typical latency. The installed SDK demo ran concurrently on the standby host during part of the first successful run. **This transport is too slow for interactive production use.**

## Boundaries

The site and the Ethernet switch live outside the guests in a disposable network namespace. No default route, Internet service or real account is involved. Both VMs have the same network identity. Only the active VM can exchange frames with the site. The site, switch and both host operating systems survive. The trial does not demonstrate physical host or gateway survival, compatibility with any specific external site, or recovery from repeated failures.

The test establishes the session before replication. During the first two challenges it buffers guest Ethernet output until a later full COLO checkpoint confirms that state on the standby. The original single-host trials checked individual frames. The current relay groups up to 128 already captured frames over 15 ms before requesting a checkpoint. It never includes a frame collected after the observation. A failed checkpoint stops the test. After the primary child is killed and reaped, the harness permits takeover. Output after promotion is unreplicated, so the trial ends after two more replies. Never use this test relay for live customer sessions.

This fixture is independent of the [SDK's browser hosts](../../../docs/node.md#browser-host-failover) and [physical fencing](../fencing.md). A session that requires the exact browser must remain in strict mode. Keep irreversible writes behind destination idempotency or receipt checks.

## Reproduce

Use Debian 13 x86-64, Node 22+, Python 3, QEMU 11.1.4 with COLO and tracing, Chromium, DejaVu fonts, cpio, static BusyBox, OpenSSL, libnss3-tools, xz, iproute2, user namespaces and /dev/net/tun. Extract the matching Debian cloud kernel and module tree. The guest needs built-in virtio PCI support and compressed failover, net_failover and virtio_net modules. Reserve at least 4 GiB for two VMs. Use a private, empty working directory outside Git. Nothing should run as host root.

```sh
lab=/absolute/path/to/blood-pool/bench/replication/online
export QEMU=/absolute/path/to/qemu-system-x86_64
npm ci --prefix "$lab" --ignore-scripts
umask 077
bash "$lab/make-online.sh" /path/to/vmlinuz /path/to/busybox /path/to/extracted-linux
set -o pipefail
unshare -Urn python3 -B "$lab/trial.py" --cut-in-flight | tee events.jsonl
```

Omit `--cut-in-flight` for the first scenario. Use a new directory per run. The build creates a one-day test certificate with a private CA trusted only by the guest. It deletes the CA signing key. Do not distribute the site's private key. The switch needs a new network namespace containing only loopback. It creates a private TAP device inside it. The guest uses 192.0.2.2 and the test site uses 192.0.2.1.

### Separate hosts

On the primary, build as above. Copy only the identical kernel and initrd to a fresh directory on the standby. Use the same QEMU binary and firmware. Create an empty private shared directory at the same absolute path on both hosts with two empty subdirectories named `memory` and `network`. On **each** host create two additional local directories with the same names under the private work directory. Generate separate fresh 32-byte random keys for them on one host and transfer each to the matching peer's local `key` file using a protected control channel. Never put keys on the shared volume. Paths and keys are single-use.

```sh
# On the standby first
unshare -Urn python3 -B "$lab/trial.py" --standby "$shared" | tee standby.jsonl
# On the primary
unshare -Urn python3 -B "$lab/trial.py" --primary "$shared" --cut-in-flight | tee events.jsonl
```

The shared-volume link carries authenticated encrypted memory frames and a separate, single-use encrypted network stream. The standby waits for an authenticated exit notice from the trusted test parent before switching. The absence of that notice blocks promotion. This assumes the parent is alive and controls both keys. Keep the working directories private. If a run is interrupted, stop both test processes, verify both guest processes are gone, then remove the trial keys, images and shared files. Retain only the site and controller JSON lines, standby log and primary trace for evidence.
