# Can we lose the primary VM without losing acknowledged browser state?

**Yes for the tested outputs.** [A secure WebSocket also survived browser VM loss across two sandboxes](online/). We killed the primary QEMU process on dev-2 and promoted a replica on dev-1. Chromium retained the acknowledged inputs in both the JavaScript heap and an unsaved form. It lost the input that had not passed the release gate.

This is a VM experiment, separate from the [SDK's application checkpoint failover](../../docs/node.md#browser-host-failover). The original guests had no network interface, database or writable disk. The [networked trials](online/) add an isolated Ethernet link to an independent HTTPS site. The controller and both outer Linux hosts remained up. No VM image or customer data is stored in Git.

## Checkpoint latency

The worker can ask QEMU for a checkpoint as soon as an input is applied. This avoids waiting for a timer when the link is fast. A request alone never authorizes a release. [The controller](gate.py) waits for a full new checkpoint, checks QEMU version, role and migration health, and refuses further use after a failed confirmation.

| Offline Chromium test | Periodic median | On-demand median | Slowest on demand | Recovered |
| --- | ---: | ---: | ---: | ---: |
| [Two sandboxes, encrypted shared files](results/latency-cross/events.jsonl) | 5,790 ms | 5,307 ms | 6,484 ms | 12/12 |
| [One sandbox, loopback mTLS](results/latency-tls/events.jsonl) | 2,746 ms | 59 ms | 86 ms | 12/12 |
| [Loopback repeat](results/latency-repeat/events.jsonl) | 2,738 ms | 36 ms | 54 ms | 12/12 |

Each row used the same running browser for both modes. We repeated periodic → requested → requested → periodic three times with a 3 s timer and one outstanding input. Each median uses six observations. The monotonic timer starts when the controller sees Chromium apply the input and ends after flushing the witness to disk. It excludes startup, input delivery, failure detection and promotion. In every run the thirteenth input was applied, withheld and absent after takeover. When we [killed the standby](results/latency-loss/events.jsonl), the next result stayed private through the 6 s deadline.

Compare modes **within a row**. The two sandboxes lacked a private direct route. Their shared volume remained slow and the worst on-demand wait exceeded the worst periodic wait (6,388 ms). The loopback runs change both topology and transport. They establish no inter-server latency target. We used the initial loopback launcher for the first run and standby failure, then repeated the positive test through the shared peer launcher.

The trigger reapplies the current interval through QMP, which [signals the checkpoint event in QEMU 11.1.4](https://github.com/qemu/qemu/blob/v11.1.4/migration/colo.c#L60-L80). This is version-specific. Preserve the dedicated local trace and QMP socket in a trusted directory. Treat a missing monitor, broken connection, inconsistent trace or expired deadline as a failed replication attempt. Stop publishing and fence before recovery. Rebuild a standby before resuming protected output.

## Cross-server transport

Two separate Instabox sandboxes exchanged 40 random payloads on December 31, 2026 UTC. The secondary was on dev-1, the primary on dev-2. The route ran through a controller over two authenticated SSH streams carrying the end-to-end TLS 1.3 connection. There was no private direct route. Both peers verified the other certificate and matched a transcript of SHA-256 acknowledgements. Each median covers five sequential sends, including receiver hashing and the reply. The first handshake is excluded.

| Payload | [Primary → secondary](results/stream/primary.json) | [Secondary → primary](results/stream/secondary.json) |
| --- | ---: | ---: |
| 4 KiB | 857 ms | 1,273 ms |
| 64 KiB | 2,017 ms | 1,711 ms |
| 1 MiB | 3,211 ms | 3,866 ms |
| 4 MiB | 3,721 ms | 6,233 ms |

The 4 MiB transfers delivered 1.075 and 0.642 MiB/s respectively. These measurements include relay and network overhead. The VM trial overlapped this run on the same hosts and used the separate shared-file transport. Neither trial measures direct private-network VM replication. This relay is too slow for interactive synchronous replication. Measure a private route between nearby peers before making a latency commitment.

To benchmark a route, generate one disposable pair with `bash "$lab/stream-certs.sh" "$unit" "$PWD/certs"` outside the repository. Transfer just the matching role directory to each peer over a trusted channel. Run the secondary first, then the primary within 120 seconds. Set `ip` to the secondary bind address there and to the target address on the primary. A preconfigured private tunnel can use loopback at each endpoint. Never expose a public listener.

```sh
node "$lab/stream-bench.mjs" "$role" "$ip" 36197 "$unit" "$PWD/certs/$role" >"$role.json"
# On the controller after bringing back the two reports
node "$lab/stream-bench.mjs" verify primary.json secondary.json
```

Destroy the test key directories after the run. The harness exercises the same TLS bridge as the VM, replacing QEMU with two local socket endpoints. It measures no Chromium operations.

## Check the evidence

From the repo root with Node 22+, run `npm run verify:replication`. No VM, Chromium or npm install is needed for this check. The runs used two distinct Instabox sandboxes on December 30–31, 2026 UTC. Physical host placement was unknown. The tests compare the committed logs with two independent reads after promotion and reject incomplete or tampered evidence. They cannot independently attest the physical machines or replay a deleted RAM image.

| Test | Released | Verified after promotion | What happened |
| --- | ---: | ---: | --- |
| [Primary-only inputs](results/challenge) | 3 | 3 | Two hosts. The fourth input reached the page but rolled back. |
| [Primary-only repeat](results/challenge2) | 3 | 3 | Same result with fresh inputs and a new guest. |
| [Continuous COLO](results/colo-remote) | 26 | 26 | Two hosts. Browser generated one random token per tick. |
| [Local COLO](results/colo-local), [repeat 1](results/repeat), [repeat 2](results/repeat2) | 64, 5, 5 | 64, 5, 5 | Paired VMs on one host. |
| [Paused checkpoint](results/cross) | 6 | 6 | Two hosts. 31 later speculative ticks rolled back. |
| [Standby killed](results/unavailable) | 3 | — | The next candidate was withheld. No promotion. |
| [Controller failure](results/aborted) | 5 | Unknown | A monitor greeting check failed during promotion. Excluded from success counts. |

### Strongest test

The [controller](challenge.py) generated four unpredictable 128-bit values **after** replication started. Only the primary had an input client on its second serial port. [Chromium](challenge.html) applied each input to an in-memory array and an unsaved field. The witness waited for a new freeze and a confirmed restart of the primary before it released each of the first three results. After the fourth input appeared in the primary's private console, the controller sent SIGKILL without requesting a final checkpoint.

| Input prefix | Applied on primary | Released | Standby JS and form | Wait from observed apply to release |
| --- | --- | --- | --- | ---: |
| `0ae4b0a3` | Yes | Yes | Both retained | 6.482 s |
| `8507d32f` | Yes | Yes | Both retained | 5.383 s |
| `6458b053` | Yes | Yes | Both retained | 6.336 s |
| `17ae9e37` | Yes | No | Both absent | — |

Compare the [source](results/challenge/source.log), [witness](results/challenge/released.log), [primary trace](results/challenge/primary.trace), [control events](results/challenge/events.jsonl) and [promoted browser](results/challenge/standby.log). A timer alone is insufficient evidence. The replicas can regenerate the same values from cloned random generator state. The primary-only input test distinguishes copied inputs from a matching clock or random sequence.

The [repeat](results/challenge2/events.jsonl) took 6.041, 4.717 and 6.134 seconds to acknowledge its three inputs. Both runs used a 3-second checkpoint delay and the private staging transport. These are wait times for the lab, not production latency estimates. All six released inputs survived. Both deliberately unreleased inputs were absent.

### What the gate proves

1. The synthetic client only sees the fsynced `released.log`. Console and event logs are private instrumentation. The controller captures an applied value and the current trace position.
2. It requires a subsequent primary run-to-stop transition and its paired stop-to-run transition, with COLO still active. In the [pinned QEMU implementation](https://github.com/qemu/qemu/blob/v11.1.4/migration/colo.c#L405-L499), the primary waits for the secondary's state-loaded message before that restart. The test uses this version-specific trace as its commit signal. It has no production-grade arbiter.
3. The lab kills only the primary VM, using a PID file descriptor, then waits for its death. Only after that does it request secondary takeover. The two-host challenge recorded a 4.525 s interval between fence confirmation and promotion. This includes management commands and depends on host clocks. It excludes detection time.
4. The promoted browser reports its history twice. The verifier checks the released prefix against those reads. Unacknowledged changes can disappear or survive. Expensive waiting is the cost of this result.

## What production would still need

- Route **all** externally visible output through a commit barrier. The offline witness gates synthetic records. The network trials gate guest output only during the protected portion of a connection. A third-party website can act on a request before the VM checkpoint. A trace line cannot roll that back. Use destination idempotency or reconciliation for writes.
- Independent failure detection, quorum and fencing must prevent two active copies. If replication fails, stop acknowledging. Require storage replication, network identity continuity, secure state transfer and a procedure for rebuilding redundancy after promotion.
- Failure tests must cover partitions, failed witnesses, repeated crashes, online sessions and actual service latency. The controlled WebSocket tests do not cover arbitrary Internet origins, malicious guests or a physical power outage. There is no zero-loss guarantee for arbitrary RAM mutations.

The [QEMU COLO guide](https://www.qemu.org/docs/master/system/qemu-colo.html) describes network comparison and external heartbeat requirements. [Remus](https://www.usenix.org/legacy/event/nsdi08/tech/full_papers/cully/cully_html/index.html) describes delaying externally visible output until a backup has the corresponding state.

## Reproduce on isolated Linux test hosts

We used Debian 13 x86-64, Chromium 154, 1,792 MiB and two TCG vCPUs per guest, no KVM. [QEMU 10.0.13](results/stalled) stalled during its first COLO checkpoint. We switched both peers to Debian backports QEMU 11.1.4. Use matching binaries, machine types, firmware, kernel and initramfs. Do not use production VM images. Keep QMP, RAM and migration sockets private. Run in a private scratch directory outside Git, never under this repository. These scripts intentionally terminate disposable processes.

Build the [offline guest](../handoff/make-guest.sh) from an empty private directory on a Debian host with static BusyBox, cpio, Chromium, DejaVu fonts and a suitable Linux kernel. Use absolute paths. The commands assume Bash, systemd user services, Python 3 with pidfds, Node 22 and QEMU with COLO and tracing enabled.

```sh
lab=/absolute/path/to/blood-pool/bench/replication
export QEMU=/absolute/path/to/qemu-system-x86_64
bash "$lab/../handoff/make-guest.sh" /path/to/vmlinuz /path/to/busybox "$lab/guest.html"
bash "$lab/run-local.sh"
node "$lab/verify-colo.mjs" evidence
```

Use a clean directory with the same boot files for each run. The first local timer run used an earlier version of the controller. We normalized its literal newline separators when saving the evidence. The two repeats used the corrected writer. Pass `--lose-backup` to run-local.sh for the negative control. Inspect `evidence/events.jsonl` for a withheld result. Never run these tests on a production service.

### Direct TLS stream

Use a new private directory with boot files built using `challenge.html`. On a single Linux test machine with OpenSSL 3, run the loopback test and check the evidence.

```sh
bash "$lab/run-stream.sh"
node "$lab/verify-colo.mjs" evidence
```

Repeat with fresh boot files and `bash "$lab/run-stream.sh" --lose-backup` to kill the standby before confirmation. Inspect the withheld input in `evidence/events.jsonl`. From the repo root, `npm run test:replication` checks the saved evidence, transport and gate without launching a VM. It needs Node 22+, Python 3, Unix sockets and OpenSSL 3.

On two privately routed test machines use a dedicated CA and a new numeric unit ID per pair. Keep the CA key offline. Each host needs a private certificate directory with `ca.pem`, its own `ROLE.pem` and mode 0600 `ROLE.key`. Use exactly one DNS SAN, `primary.bp-zl-123456789` with clientAuth or `secondary.bp-zl-123456789` with serverAuth for this example. Restrict the secondary port to the primary. Both commands use the secondary's explicit private IP. Never publish QMP or the migration socket.

```sh
unit=bp-zl-123456789
# On the secondary first
bash "$lab/start-peer.sh" secondary tls "$unit" challenge "$secondary_ip" 36197 "$cert_dir"
# On the primary
bash "$lab/start-peer.sh" primary tls "$unit" challenge "$secondary_ip" 36197 "$cert_dir"
python3 "$lab/challenge.py" inject "$unit-primary" --compare
```

Follow the trusted manual promotion and cleanup below. The [stream](stream.mjs) authenticates both ends with TLS 1.3 and checks the role, pair and ALPN before bridging. It accepts one connection, closes on failure and never reconnects or promotes. Stop the role and role-link user units after the trial. Use a fresh pair and full sync after a disconnect. The full VM stream ran over loopback. The separate cross-server transport measurement used a relay.

### Two-host challenge

Build with `challenge.html` instead of `guest.html`. Copy the **same** boot files to both private working directories. Put a fresh 32-byte random key in each directory as `key` using a private channel, mode 0600. The two files must match. The lab used an empty shared staging directory at the same absolute path on both hosts. [link.mjs](link.mjs) compresses and authenticates ordered frames with AES-GCM. It is a slow lab transport, not a recommended production network. Use a new key and staging directory per trial.

```sh
# On dev-1 first, then dev-2 with role=primary. Use the same unique unit prefix.
unit=bp-zl-123456789
role=secondary
bash "$lab/start-peer.sh" "$role" /private/shared/empty-directory "$unit" challenge

# On dev-2, after both peers have started
python3 "$lab/challenge.py" inject "$unit-primary" --compare
```

Verify the source VM has actually exited and cannot restart. Through a trusted control channel pass only the last `fenced` JSON record to `python3 "$lab/challenge.py" promote` on dev-1. This is an operator-controlled test. For the repeat run, a missing controller import was corrected before any challenges were injected. Never accept untrusted promotion input. Combine the two evidence directories, concatenating the event logs in primary then standby order. Run `node "$lab/verify-colo.mjs" evidence` on that combined directory. Stop remaining test units, remove RAM, key and transport files. For the timer workload, pass `ticks` to start-peer.sh and use `colo.py trial "$unit-primary" --split` and `colo.py promote`.

### Automatic process fencing

In the [supervised two-host trial](results/supervised/controller.jsonl), a third machine observed the suspended source and confirmed its death before promotion. It recorded 2.487 s from suspicion to verified fencing and 6.430 s from suspicion through two reads of the promoted browser. These intervals exclude initial detection. The [guest evidence](results/supervised/events.jsonl) shows all 12 released inputs survived in memory and the unsaved form. The thirteenth rolled back. The two management endpoints stayed reachable. The shared-file relay and the separate TLS benchmark ran concurrently. Neither the hosts nor the controller lost power.

Run [supervisor.py](supervisor.py) from a third trusted machine after `start-peer.sh` starts both challenge VMs. Use a fresh unit ID, a private work directory per peer at the same absolute path, and identical lab scripts. Let the supervisor own injection and promotion. Preserve the JSON lines from its standard output.

```sh
python3 bench/replication/supervisor.py dev-2 dev-1 "$work" "$lab" "$unit" --trial >controller.jsonl
```

SSH requires pinned host keys and noninteractive access. Add `--bx /path/to/instabox` to use the authenticated Instabox management channel. With `--trial`, the challenge releases twelve inputs, applies a thirteenth, then suspends the primary process. Omit the flag to monitor without injecting a fault. The supervisor samples at one-second intervals plus management latency. It requires two consistent stopped or exited observations, or 30 seconds without checkpoint progress. It checks again before acting.

The controller binds a random run ID to both boot IDs, service invocations and process identities. It uses a Linux PID file descriptor to terminate a stalled source and requires both process disappearance and an inactive or failed non-restarting service before requesting takeover. The standby consumes the matching proof once. Combine and verify the trial evidence as above.

The management channel and host accounts must remain trusted. This single controller handles a VM process failure while both hosts remain manageable. The default controller cannot power off a partitioned machine or elect a replacement controller. An [opt-in Redfish power fence](fencing.md) can power off a dedicated physical source over a separate management path. Its tests used an HTTPS emulator. If management fails or a run is interrupted, stop publishing, independently check both hosts and rebuild a fresh pair. Never clear a run marker to retry a promotion.

### Single checkpoint control

[checkpoint.py](checkpoint.py) automates a slower, single-checkpoint alternative. On both hosts create the same absolute path ending in `zl-<digits>`, stage this directory under `bench/replication`, and put matching boot files for guest.html, the private key and a QEMU executable named `qemu` in a private `vm/` subdirectory. Use an empty private shared staging directory. Run from a third controller with SSH or supply `--bx /path/to/instabox`.

```sh
python3 "$lab/checkpoint.py" dev-2 dev-1 /private/zl-123 /private/shared/empty-directory ./proof
node "$lab/verify.mjs" ./proof
```

We used QEMU 10.0.13 for this control. It paused at tick 6, copied RAM and then continued speculatively. The six results were released only after checking the remote SHA-256 and a completed, paused incoming VM. The 24.781 s recorded from snapshot completion to release excludes building the snapshot. Command timestamps here come from the controller. The final timestamp includes waiting for two resumed records. The source advanced to 37 and the standby resumed at 7.
