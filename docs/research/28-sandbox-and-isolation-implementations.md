# 28 · Sandboxed execution and isolation, verified in source

Research snapshot · 30 December 2026 · Subsystem: sandboxed execution and isolation for untrusted or semi-trusted jobs on one self-hosted Linux box

**Scope.** This report goes one level below [06 · Sandbox options](06-sandbox-options.md) and [09 · Isolation in Blood](09-blood-sandbox-projects.md). Those two map the option space and the Blood-world projects. Here I read the shipped source, man pages and kernel documentation of each candidate and of the three vendors that already run per-job sandboxes, and I answer two questions: which combination gives enforceable limits with the least operational burden, and what a benchmark on a 16-vCPU / 32 GB Linux box would have to measure.

**Nothing was installed, built or run.** No benchmark was executed. All work was read-only: `gh api` / `gh search code` against GitHub, and web fetches of vendor and man-page documents. The only file written is this one.

## How to read the evidence

Every non-obvious claim carries one of three labels:

- `[read-in-source]` — I read it in the project's own source, man page, kernel documentation or API schema at the cited tag or commit.
- `[vendor-claim]` — the project or vendor states it in a document, blog or README, and I could not check it against a mechanism.
- `[my-inference]` — my reasoning from what I read. Not a fact.

A claim with no label is either a direct quotation of the cited text or a trivial restatement of it.

## 0. What this corrects or adds to earlier reports

| Earlier statement | What the source says now |
|---|---|
| [06 §1.3](06-sandbox-options.md): Landlock ABI numbers have no kernel mapping, "from memory" | Mapping verified from the UAPI header at release tags: ABI 2 → 5.19, 3 → 6.2, 4 → 6.7, 5 → 6.10, 6 → 6.12, 7 → 6.15, 8 → 7.0, 9 → 7.1, 10 → 7.2, 11 → 7.3, 12 → 7.4. See [§1.8](#18-landlock-and-seccomp). `[read-in-source]` + `[my-inference]` for the join |
| [06 §3](06-sandbox-options.md) cites `e2b-dev/infra` | The repository is now [`e2b-dev/runtime`](https://github.com/e2b-dev/runtime) (GitHub reports `full_name: e2b-dev/runtime`); the old path redirects. `[read-in-source]` |
| [06 §3](06-sandbox-options.md): gVisor "no number in text" | Still true for the performance guide, and the guide's own method still uses the **ptrace** platform on Debian 9, a platform gVisor has not supported since mid-2023. New numbers exist elsewhere: rootless and no-root-container guides, [§1.2](#12-gvisor). `[read-in-source]` |
| [06 §1.1](06-sandbox-options.md) and [09 §9.3](09-blood-sandbox-projects.md) describe Olostep's launcher in summary | The launcher uses the real Firecracker **jailer**, disables the Firecracker API socket, verifies UID / seccomp mode / cgroup membership before handing over one vsock, and locks eight UID slots with `flock`. In-guest hardening is `CLONE_NEWPID` + `close_range` + five rlimits + `no_new_privs` + uid 1000, with **no seccomp filter on the workload**. [§1.11](#111-how-olostep-does-it). `[read-in-source]` |
| Nothing in the archive covers Deno | `deno_core` was merged into `denoland/deno` and archived in February 2026; Deno Sandbox (Firecracker microVMs) closed to new customers in November 2026; the Deno runtime gets one more year of maintenance. [§1.4](#14-deno-isolates). `[read-in-source]` / `[vendor-claim]` |
| [19](19-vercel-workflow-and-sandbox.md) describes Vercel Sandbox isolation in summary | Vercel documents an SNI-based egress firewall with TLS termination only for transform / forward / direct-response rules, a per-sandbox proxy CA, credential brokering, explicit domain-fronting and DNS-exfiltration caveats, and **filesystem-only snapshots**. Memory is fixed at 2048 MB per vCPU. [§1.10](#110-how-vercel-sandbox-does-it). `[read-in-source]` |

---

## 1. Candidates, read in source

### 1.1 Firecracker

**Version read:** tag [`v1.19.0`](https://github.com/firecracker-microvm/firecracker/releases/tag/v1.19.0), released 2026-12-17; `main` at `4c4355622379786165d92128ee3c452cc8362fd1`. 38,809 stars, last push 2026-12-28. `[read-in-source]`

**License.** Apache-2.0 (GitHub API `license.spdx_id: Apache-2.0`). `[read-in-source]`

**Boundary it enforces.** A KVM microVM with its own guest kernel; the VMM is a normal host process that can additionally be jailed. The VMM's own host syscall surface is cut by per-thread seccomp filters loaded on the VMM main thread (before guest code), the API thread (before the HTTP server) and each vCPU thread (before guest code); filters are compiled into the binary at build time, and `--seccomp-filter` overrides them while `--no-seccomp` disables them, which the doc marks "Do not use in production". Debug builds ship no filters. ([docs/seccomp.md](https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/docs/seccomp.md)) `[read-in-source]`

**Limits, and who enforces them.**

| Limit | Mechanism | Enforced by |
|---|---|---|
| CPU count | `vcpu_count` (schema: minimum 1, "either 1 or an even number"); `smt` x86-only, default false | Guest CPU topology; the VMM cannot use more vCPU threads than that |
| Memory | `mem_size_mib`; `huge_pages` = `None` / `Transparent` / `2M`; balloon and virtio-mem reclamation; 1.19 adds reclamation for shared-memfd memory | VMM allocation; guest kernel |
| Host-side CPU / memory / pids for the VMM process | jailer `--cgroup <file>=<value>`, `--cgroup-version` 1 or 2, `--parent-cgroup` | Kernel cgroups, written by the jailer before exec |
| VMM file descriptors and file size | jailer `--resource-limit no-file` (default 2048) and `fsize`, via `setrlimit` | Kernel rlimits on the VMM |
| Network and disk bandwidth, IOPS | `rx_rate_limiter` / `tx_rate_limiter` on network interfaces, rate limiters on block, vsock and serial devices; token buckets with `size`, `one_time_burst`, `refill_time`, separate `bandwidth` and `ops` buckets | Firecracker's own device emulation |
| Guest-side process limits | none by Firecracker; the guest kernel or the in-guest agent must do it | Guest |

Sources: [swagger `firecracker.yaml`](https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/src/firecracker/swagger/firecracker.yaml), [docs/jailer.md](https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/docs/jailer.md), [CHANGELOG 1.19.0](https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/CHANGELOG.md). `[read-in-source]`

**Startup latency and overhead as published.** From [SPECIFICATION.md](https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/SPECIFICATION.md), measured on M5D.metal (hyperthreading off) and M6G.metal, and "enforced by integration tests":

- VMM start to API socket availability: `8 CPU ms`; wall clock 6–60 ms, typically about 12 ms.
- `InstanceStart` to guest `/sbin/init`: `<= 125 ms`, with serial console disabled and a minimal kernel and rootfs.
- VMM thread memory for a 1-vCPU, 128 MiB guest: `<= 5 MiB`, dependent on workload (vsock connections can exceed it) and excluding MMDS data.
- Compute-only guest CPU performance `> 95%` of bare metal — marked *integration test pending*.
- I/O figures (14.5 Gbps at ≤80 % of one host core, 25 Gbps at 100 %, 0.06 ms added latency, 1 GiB/s storage at ≤70 % of a core) are all marked *integration test pending*. `[read-in-source]` for the text, `[vendor-claim]` for the numbers as an assurance.

The jailer adds its own cost: jail creation is about 2× slower with 10 jails created in parallel on a host with no mount points and about 10× slower with 500 mount points, so the doc recommends keeping the mount count low. `[read-in-source]`

**Snapshot and restore of running state.** Yes, and it is a first-class feature.

- Pause (`PATCH /vm {"state":"Paused"}`) stops all vCPU threads and device polling; API requests are still served. `PUT /snapshot/create` writes a VM state file plus a memory file (full) or a sparse diff (developer preview) against a base; the block-device backing files are drained and `fsync`ed, and snapshot files are `fsync`ed by default.
- Load uses a `MAP_PRIVATE` mapping of the memory file, so pages are faulted in on demand and the file must stay for the VM's lifetime. A **userfaultfd** handler can take over those faults; the handler is a separate process the user has to write, it talks to Firecracker over a Unix socket, and with the jailer the handler, socket and memory file must all live inside the jail.
- Snapshot files are **trusted**: the threat-containment model treats host, API and snapshot files as trusted, integrity is only a 64-bit CRC, and the doc requires users to add authentication and encryption when moving snapshots across a trust boundary.
- Resuming the same snapshot more than once is called insecure unless uniqueness is restored. VMGenID is always enabled and the guest kernel reseeds its PRNG on resume (Linux ≥ 5.18 with ACPI, ≥ 6.10 with DeviceTree), but user-space identifiers, cached random numbers and tokens are still duplicated and need de-duplication by the operator.
- Stated limitations: restrained network connectivity across processes (network and vsock packet loss; open vsock connections are closed, listeners survive), `MSR_IA32_TSX_CTRL` not preserved without a CPU template, snapshotting during early guest boot may crash on resume, arm64 snapshots cannot cross GIC versions, and **high restore latency on cgroups v1** — the doc strongly recommends cgroups v2 hosts for snapshots.
- 1.19 adds `drive_overrides` and `pmem_overrides` on `PUT /snapshot/load`, and a `SharedMemfd` memory backend (developer preview) that hands guest memory to an external process over the same handshake a UFFD handler uses.
- Dirty-page tracking must be enabled on the machine config to produce diff snapshots. `[read-in-source]` (all of the above from [snapshot-support.md](https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/docs/snapshotting/snapshot-support.md), [handling-page-faults-on-snapshot-resume.md](https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/docs/snapshotting/handling-page-faults-on-snapshot-resume.md) and the CHANGELOG)

**Privileges required.** Firecracker needs read/write access to `/dev/kvm`, which exists only when the kernel has KVM and the CPU exposes virtualization extensions; on EC2 that means a `.metal` instance or one with nested virtualization. The jailer "runs as the root user; it actually requires a more restricted set of capabilities, but that's to be determined as features stabilize". It creates the jail with `mknod` for `/dev/net/tun`, `/dev/kvm` and (when present) `/dev/nitro_enclaves`, `chown`s them to the target uid:gid, then drops to that uid before exec. UFFD-based restore additionally needs kernel-fault trapping: `CAP_SYS_PTRACE`, or `vm.unprivileged_userfaultfd=1` (default 0), or access to `/dev/userfaultfd`, which the jailer exposes inside the jail when the host has it. ([getting-started.md](https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/docs/getting-started.md), [jailer.md](https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/docs/jailer.md), [kernel userfaultfd doc](https://github.com/torvalds/linux/blob/v7.4/Documentation/admin-guide/mm/userfaultfd.rst)) `[read-in-source]`

**What breaks for browser or long-running workloads.**

- A snapshot resume in another Firecracker process loses in-flight network and vsock connections, so a browser's CDP socket must be re-established rather than assumed to survive. `[read-in-source]`
- Firecracker does no guest-side process or memory accounting. A browser that leaks must be bounded by the guest (cgroup v2 inside the VM, as E2B's envd does) or not at all. `[my-inference]`
- The VMM's own seccomp filter is per thread category; a custom filter must include new categories such as `blk_worker` when virtio-blk multiqueue is enabled, so custom filters drift with releases. `[read-in-source]`
- Clone-from-template restores duplicate guest-side secrets and identifiers; only the kernel PRNG is reseeded. `[read-in-source]`

**Maturity signals.** Weekly-to-monthly releases with a changelog (v1.19.0 in December 2026), specifications enforced in CI, in-tree fuzzing and formal-verification documents, a security disclosure policy, and a tested-platform matrix that now spans Intel Cascade Lake through Granite Rapids and Graviton 2–5 (8th-gen Intel requires a 6.1 or 6.18 host kernel). It is also the substrate for AWS Lambda-style workloads and for three of the four vendor stacks in this report. `[read-in-source]` for the artefacts, `[vendor-claim]` for the assurance.

### 1.2 gVisor

**Version read:** tag `release-20261230.0`, `master` at `842241f20781112e2f73a58c350e7791514ff33e` (pushed 2026-12-30). 20,466 stars, 1,474 open issues. `[read-in-source]`

**License.** Apache-2.0 (`LICENSE` in the repository root). `[read-in-source]`

**Boundary it enforces.** A user-space kernel (the Sentry, pure Go, no cgo, unsafe code confined to `*_unsafe.go`) that reimplements the Linux system API. Applications never issue host syscalls: the platform intercepts them, the Sentry answers. The Sentry's own host surface is deliberately small — a socket to the gofer for the filesystem, fd duplication/close, sync, timers and signals, and packets to a virtual ethernet device; no new host sockets (unless host networking) and no host file opens (unless directfs). gVisor states it "relies on the host resource mechanisms (cgroups) for defense against resource exhaustion and denial of service attacks" and that network policy must be applied at the container level. It does not defend against hardware side channels. ([security.md](https://github.com/google/gvisor/blob/release-20261230.0/g3doc/architecture_guide/security.md)) `[read-in-source]`

**Platform.** `systrap` (seccomp `SECCOMP_RET_TRAP`) is the default and replaced `ptrace` in mid-2023; `ptrace` is no longer supported and is expected to be removed. KVM is best on bare metal; inside a VM or without virtualization, systrap is the better choice. The `runsc` flag default confirms `--platform=systrap`. ([platforms.md](https://github.com/google/gvisor/blob/release-20261230.0/g3doc/architecture_guide/platforms.md), [`runsc/config/flags.go`](https://github.com/google/gvisor/blob/release-20261230.0/runsc/config/flags.go)) `[read-in-source]`

**Limits, and who enforces them.**

- CPU and memory: **the host cgroups**, not the Sentry. There is no fixed vCPU count; the sandbox's shape follows the workload, and one memfd backs all application memory. `--ignore-cgroups` skips host cgroup setup "including device rules".
- Devices: `--device-cgroup=enforce` (default, abort if the filter cannot be installed), `best-effort` (start without it, "weakens isolation because the sandbox and gofer may be able to access more host devices"), `skip`.
- cgroup plumbing: `--systemd-cgroup` is marked EXPERIMENTAL; the in-sandbox cgroup layout defaults to v1 (`--in-sandbox-cgroup`).
- Network: `--network=sandbox|host|none`; raw sockets are off by default (`--net-raw=false` removes `CAP_NET_RAW`), `AF_PACKET` writes are refused unless `--allow-packet-socket-write`; `--gofer-network-namespace` controls the gofer's namespace; `--pause-external-networking` starts a sandbox with external networking disabled.
- Character devices on gofer mounts default to `--character-device-policy=emulated-only`.
- Save semantics: `--net-disconnect-ok` defaults to true (open connections and Unix sockets are disconnected on save) and `--allow-connected-on-save` defaults to false. `[read-in-source]` (flags.go, [resources.md](https://github.com/google/gvisor/blob/release-20261230.0/g3doc/architecture_guide/resources.md))

**Startup latency and overhead as published.**

- The performance guide has **no numbers in its text**; it renders external CSV graphs, and its stated method is `n1-standard-4`, Debian 9, and "Except where specified, all tests below are conducted with the `ptrace` platform", which the platform guide says is unsupported. It separates *structural* costs (the Sentry exists, syscalls traverse it, Go rather than C) from *implementation* costs (subsystems that are less optimized than Linux, notably the network stack). `[read-in-source]`
- The no-root-container guide publishes relative numbers measured with systrap on one host: 33 % fewer host processes (9 → 6), about 4 % less host memory per pod, sandbox start 16 % faster for one pod, 29–36 % faster when 32–64 pods start simultaneously, restore 10–17 % faster, p99 improving by similar amounts. That mode needs root and an OCI bundle per container. ([no_root_container.md](https://github.com/google/gvisor/blob/release-20261230.0/g3doc/user_guide/no_root_container.md)) `[read-in-source]` for the text, `[vendor-claim]` for the numbers.
- Rootless mode is the practical path for an unprivileged pool, and it is the most constrained. `[read-in-source]` / `[my-inference]`

**Snapshot and restore of running state.** Yes: `runsc checkpoint --image-path` (optionally `--leave-running`) and `runsc restore --image-path`, plus `docker checkpoint create` / `docker start --checkpoint`.

- Optimizations: `--compression none|flate-best-speed` (none is faster and required by the other optimizations), `--exclude-committed-zero-pages` (on by default), `--direct-io` on restore, and **background restore**, which lets the application start as soon as kernel state is loaded and pulls memory and file data asynchronously — "can dramatically reduce the Time to First Instruction", but keeps an open fd on the snapshot files, so the pages file may not free space, may not be deletable, and its mount cannot be unmounted until `runsc wait --restore` reports completion.
- Docker cannot restore into a *new* container and does not support `--checkpoint-dir`, so Docker-integrated restore is same-container only.
- Networking: host sockets are not saved. TCP listeners are re-created (backlog lost, bind failure tolerated), sockets connected at checkpoint time return `ECONNRESET` and `epoll_wait` on them returns `EPOLLERR|EPOLLHUP`; applications must reconnect.
- Clocks behave like suspend/resume: `CLOCK_MONOTONIC` does not count checkpointed time, `CLOCK_BOOTTIME` and `CLOCK_REALTIME` jump forward.
- Restore verifies that the target host has every CPU feature the source had; the `dev.gvisor.internal.cpufeatures` annotation pins an allowed feature set to make cross-machine restore possible.
- GPU checkpoint/restore works through `cuda-checkpoint`, not on arm64. ([checkpoint_restore.md](https://github.com/google/gvisor/blob/release-20261230.0/g3doc/user_guide/checkpoint_restore.md)) `[read-in-source]`

**Privileges required.** Rootful is the simple path. Rootless has three variants, and the built-in one is narrow: `runsc --rootless` re-executes itself in a user namespace with a single-UID mapping; `create` is not supported, **save/restore is not supported**, sandbox networking (netstack) requires `passt` (`/usr/bin/passt` or `--passt-binary`, version `2024_07_26` or newer — the Ubuntu 24.04 package is older), and `runsc do` "has no cgroup-path flag and targets `/<id>` under the host cgroup root, even with a delegated user subtree", so without write access there you must pass `--ignore-cgroups`, which "skips all host cgroup setup for the sandbox and its containers—both resource limits and device rules—regardless of `--device-cgroup`". With passt the sandbox gets outbound IPv4 only (no inbound, no IPv6); netgofer blocks host, loopback, link-local, multicast and broadcast addresses, but not addresses added after the sandbox starts nor addresses that exist only as local routes. Without passt, `runsc --rootless do` warns and falls back to `--network=host`. Strictly unprivileged single-UID setups also cannot extract images with multiple file owners without `ignore_chown_errors`. ([rootless.md](https://github.com/google/gvisor/blob/release-20261230.0/g3doc/user_guide/rootless.md)) `[read-in-source]`

**What breaks for browser or long-running workloads.**

- Syscall-heavy and network-heavy loads pay implementation cost; the guide says so without quantifying it for systrap. `[read-in-source]` + `[my-inference]`
- Rootless + netstack + no cgroups means no *enforced* per-job CPU, memory or process limits — the exact combination a hostile job needs. `[read-in-source]`
- Restore resets connected sockets, so a long-running browser session must be re-attached after any checkpoint. `[read-in-source]`
- Compatibility is by design incomplete: "Only common, universal functionality is implemented"; specialised filesystem, network and ioctl paths are not passed through. `[read-in-source]`

**Maturity signals.** Daily dated releases (`release-20261230.0`), continuous Sentry fuzzing, a published security-disclosure process, a documented production guide and containerd/CRI-O integration, and large-scale users (Modal's claim of 40M+ gVisor containers a day, from [06 §3.1](06-sandbox-options.md)). 1,474 open issues is a real counterweight. `[read-in-source]` / `[vendor-claim]`

### 1.3 Wasmtime and WASI

**Version read:** tag [`v52.0.1`](https://github.com/bytecodealliance/wasmtime/releases/tag/v52.0.1), released 2026-12-22; `main` at `85de7f208d80ddbce37ae7457bd836ed88af250c`. 19,065 stars. Workspace `rust-version = 1.98.0`. `[read-in-source]`

**License.** The repository `LICENSE` file is Apache-2.0; `Cargo.toml` declares `license = "Apache-2.0 WITH LLVM-exception"`. Treat it as Apache-2.0 with the LLVM exception. `[read-in-source]`

**Boundary it enforces.** In-process only. The guest is WebAssembly: the call stack is unreachable to the guest, pointers are offsets into linear memory with bounds checks, every control transfer is to a type-checked destination, all outside interaction goes through imports, and there is no undefined behaviour. There is no OS boundary at all — a bug in Wasmtime or in a host function is an in-process compromise, so the runtime and every host function are part of the trusted base. ([docs/security.md](https://github.com/bytecodealliance/wasmtime/blob/v52.0.1/docs/security.md)) `[read-in-source]`

Defence in depth inside that boundary: linear memories are preceded by a 2 GB guard region, native stacks have guard pages, memories/tables/instance state are zeroed after use, the safe Rust API is designed so embedders cannot segfault, and control-flow-integrity work is in progress. Spectre coverage is partial: `call_indirect` and `br_table` are mitigated, but with Wasmtime's default "static" memories there are no bounds-check instructions to mitigate (out-of-bounds is caught by page faults), and only "dynamic" memories get speculation mitigations on those checks; on aarch64 the `csdb` mitigation is off by default. Filesystem access follows the WASI capability model. Wasmtime also filters ANSI escape sequences when guest output goes to a terminal. `[read-in-source]`

**Limits, and who enforces them.**

- CPU: fuel (`Config::consume_fuel`, deterministic, "imposing more overhead") or epochs (`Config::epoch_interruption`, wall-time based, "measured at around a 10% slowdown"). Either can end in a trap (not resumable) or an async yield (host decides when to resume). ([docs/examples-interrupting-wasm.md](https://github.com/bytecodealliance/wasmtime/blob/v52.0.1/docs/examples-interrupting-wasm.md)) `[read-in-source]`
- Memory: `ResourceLimiter` / `StoreLimits` bound linear-memory growth, table elements, and the count of instances, tables and memories (defaults 10,000 each). The trait documentation is explicit that it "does not limit 100% of memory allocated via a `Store`" — Wasmtime's own bookkeeping and embedder allocations are outside it — and that CPU must be limited with fuel or epochs. ([`runtime/limits.rs`](https://github.com/bytecodealliance/wasmtime/blob/v52.0.1/crates/wasmtime/src/runtime/limits.rs)) `[read-in-source]`
- Concurrency and density: `PoolingAllocationConfig` pre-reserves slots (defaults: 100 unused warm slots, 1 decommit per batch, 2 MiB async stacks, 0 bytes of linear memory and table kept resident, memory-protection keys off, `max_memory_protection_keys = 16`, `pagemap_scan` off). `max_wasm_stack` defaults to 512 KiB. Execution strategy is Cranelift, Winch or the Pulley interpreter; Pulley exists for portability (it is the default on architectures Cranelift does not support) rather than for limits. ([`config.rs`](https://github.com/bytecodealliance/wasmtime/blob/v52.0.1/crates/wasmtime/src/config.rs), [docs/examples-pulley.md](https://github.com/bytecodealliance/wasmtime/blob/v52.0.1/docs/examples-pulley.md)) `[read-in-source]`
- Network: nothing, unless the host links a WASI socket implementation. Guest visibility is exactly the imports it was linked with. `[read-in-source]`

**Startup latency and overhead as published.** I found no published startup figure in the docs I read. The repository ships guides for fast instantiation, pre-compiling and minimal `.cwasm`, which is the intended answer to startup cost (compile once, instantiate many), but I did not find numbers in them. Epoch-based interruption is the one quantified overhead: about 10 %. `[read-in-source]` for the absence and the epoch number; `[my-inference]` that precompiled modules are the startup lever.

**Snapshot and restore of running state.** Not in upstream Wasmtime as far as I read: the interruption mechanisms can *pause* a guest and yield to the host (async yield), and there is a build-time snapshot path (`create_snapshot`, used to produce startup snapshots and by tools such as Wizer), but I found no API to serialise a mid-execution guest and restore it later. The docs list core dumps for post-mortem debugging, which is not restore. `[my-inference]` from the absence of any checkpoint/restore API in the docs and the limits/config/JS-runtime sources I read.

**Privileges required.** None. No kernel features, no namespaces, no capabilities. It runs inside whatever process embeds it, on any OS the runtime supports. `[read-in-source]`

**What breaks for browser or long-running workloads.** It cannot run a browser or any native binary at all; only code compiled to WebAssembly and only through the imports the host grants. Long-running guests are fine as long as the host supplies an event loop and a clock, and fuel is not used as the interruption mechanism for wall-clock deadlines. Memory accounting does not cover host-side allocations, so a hostile module that makes the *embedder* allocate is outside the limiter. `[read-in-source]` + `[my-inference]`

**Maturity signals.** Monthly-ish releases at v52, a published security-disclosure process and vulnerability runbook, continuous fuzzing, and a stability-tier document. Widely embedded (Cloudflare Workers, Fastly, Shopify and others, per public statements). `[read-in-source]` / `[vendor-claim]`

### 1.4 Deno isolates

**Version read:** tag [`v2.9.10`](https://github.com/denoland/deno/releases/tag/v2.9.10), released 2026-12-22; `main` at `5dc81de6790f4e801eb44cc78f2a313ed11b31f7`. 109,132 stars. `[read-in-source]`

**License.** MIT (`LICENSE.md`; every source file I read carries "Copyright 2018-2026 the Deno authors. MIT license."). `[read-in-source]`

**What "Deno isolates" means today.** There are two different products and one is gone:

1. **Deno CLI's permission model** — a runtime-level capability system on top of V8, enforced in Rust at the op boundary. Self-hosted, MIT, real.
2. **Deno Sandbox** — hosted Firecracker microVMs, launched February 2026 and closed to new customers in November 2026. Not a candidate for a self-hosted box, but worth recording because it is the vendor's own answer to "run untrusted code".
3. `deno_core`, the embeddable engine, was **merged into `denoland/deno` and archived** (its README now says only "This repository has been merged into denoland/deno"); the engine lives in `libs/core` and `libs/deno_v8` in v2.9.10. `[read-in-source]`

**Boundary the CLI enforces.** Process-level V8 isolate plus a per-operation permission check in the Rust runtime. It is not an OS boundary: `--allow-ffi` (marked unstable) loads native libraries, `--allow-run` spawns processes, and anything the runtime itself gets wrong is inside the trusted base. `[read-in-source]` + `[my-inference]`

**Limits, and who enforces them.**

Permissions, per [`libs/cli_parser/src/permission_help.rs`](https://github.com/denoland/deno/blob/v2.9.10/libs/cli_parser/src/permission_help.rs) at v2.9.10: `-A/--allow-all`, `--allow-read`, `--allow-write`, `--allow-net`, `--allow-env`, `--allow-sys`, `--allow-run`, `--allow-ffi` (unstable), `--allow-import`, `--allow-hrtime`, each with a matching `--deny-*`, plus `--ignore-read` / `--ignore-env` (fail soft instead of throwing), `-P/--permission-set[=NAME]` (load a permission set from config), and `--no-prompt`. Notable details that matter for a job pool:

- `--allow-net` accepts host:port lists **and** `unix:<absolute-path>` to scope a Unix domain socket — the difference between "it can talk to the host proxy" and "it can talk to `docker.sock`".
- `--allow-import` has a *default* allowlist (`deno.land:443`, `jsr.io:443`, `esm.sh:443`, `raw.esm.sh:443`, `cdn.jsdelivr.net:443`, `raw.githubusercontent.com:443`, `gist.githubusercontent.com:443`) — remote code is reachable by default unless you deny it.
- `DENO_AUDIT_PERMISSIONS` writes every permission access as JSONL or as OpenTelemetry log events; `DENO_TRACE_PERMISSIONS=1` adds stack traces to prompts. This is the audit trail a pool would need.
- Permission prompts can be answered out of process by a **permission broker** over an IPC pipe (`runtime/permissions/broker.rs`, schemas in `cli/schemas/permission-broker-{request,response}.v1.json`); its failure exit code is a hard-coded `87` with a `TODO` to document it. `[read-in-source]`

CPU and memory: **no first-class limits**. `--v8-flags` passes flags through to V8 (also `DENO_V8_FLAGS`), which is where a heap cap would come from; the engine exposes `v8::CreateParams` to an embedder (`maybe_create_params` in `libs/core/runtime/setup.rs`) and a V8 near-heap-limit callback hook (`near_heap_limit_callback_data` in `libs/core/runtime/jsruntime.rs`). A pool that wants enforced memory and CPU must wrap the process in cgroups. `[read-in-source]` for the hooks, `[my-inference]` for the conclusion.

**Startup latency and overhead as published.** I found no per-run startup figure for the CLI in the sources I read. Prebuilt V8 startup snapshots are the documented lever (`cli/snapshot`, `libs/core/examples/snapshot`, `create_snapshot`). `[read-in-source]`

**Snapshot and restore of running state.** Startup snapshots only: `prepare_for_snapshot` / `create_snapshot` capture an isolate for fast boot. There is no checkpoint/restore of a running script's state in what I read (contrast `bona-sh/bloodjs`, which serialises a paused script — [09 §5](09-blood-sandbox-projects.md)). `[read-in-source]` for the snapshot API, `[my-inference]` for the absence of runtime checkpointing.

**Privileges required.** None; a normal user process. `[read-in-source]`

**What breaks for browser or long-running workloads.** The CLI cannot run a browser (no Chrome, no CDP transport in Deno itself — automation goes through npm packages or a separate binary). An isolate shares one process, so a V8 bug reaches every isolate in it; Deno's own answer to that was the microVM product. Long-running scripts are fine. `[my-inference]`

**Deno Sandbox (hosted, closed).** Per Deno's own pages (read through search excerpts, so `[vendor-claim]`): each sandbox is a Firecracker microVM with its own filesystem, network stack and process tree; memory 768–4096 MB (1.2 GB default), 2 vCPU, 10 GB disk, lifetime up to 30 minutes, 5 concurrent per organisation during pre-release; "boot in under a second" and "under 200ms" in the FAQ; outbound control through an allowlist proxy that also substitutes secrets at the network layer so the sandbox only ever sees a placeholder. **Two Deno pages disagree about the default network policy** — the security page says outbound access is unrestricted by default, the create page says a sandbox is created with "no outbound network access" — and I could not resolve which is current. ([docs.deno.com/sandbox](https://docs.deno.com/sandbox/), [docs.deno.com/sandbox/security](https://docs.deno.com/sandbox/security/), [docs.deno.com/sandbox/create](https://docs.deno.com/sandbox/create/)) `[vendor-claim]` + `[my-inference]`

**Maturity signals — and a hard deadline.** The launch post carries an update dated November 2026: "Deno Sandbox is no longer included in Deno Deploy plans and is not available to new customers." The [Deno is joining Cloudflare](https://deno.com/blog/cloudflare) post (9 October 2026) says the runtime gets "another year with monthly releases containing bug fixes and security updates" after which Deno ends its own development (the project stays open source), Deno Deploy "will continue operating for six months before shutting down", JSR continues with infrastructure moving to Cloudflare, and `rusty_v8` keeps being supported toward integration into `workerd`. Third-party trackers report an April 2027 Deploy sunset banner. For a planning decision: Deno's permission model is MIT and stable, but the maintainer is winding down; treat it as a language-level sandbox to *embed*, not as a platform to depend on. `[vendor-claim]` (Deno's own posts) + `[my-inference]` (the dependency conclusion).

### 1.5 nsjail

**Version read:** tag `3.6` = `f78475530b46d0186111a9096b30725f816b55fe`, committed 2026-03-18; `master` at `d86985bdfbf28669d56418ca09d99d994df70885`, pushed 2026-12-09. 4,257 stars, 139 open issues. `[read-in-source]`

**License.** Apache-2.0. `[read-in-source]`

**Boundary it enforces.** One process does it all: namespaces (UTS, MOUNT, PID, IPC, NET, USER, CGROUPS, TIME), `chroot`/`pivot_root` with read-only and tmpfs mounts, Kafel seccomp-bpf policies, rlimits, cgroup v1/v2 controllers, and macvlan / userland networking. It is a *process* boundary on the shared host kernel, not a kernel boundary. ([README](https://github.com/google/nsjail/blob/3.6/README.md), [`config.proto`](https://github.com/google/nsjail/blob/3.6/config.proto)) `[read-in-source]`

**Limits, and who enforces them.** All of them are declared in `config.proto` at 3.6, which is the most complete single-file limit surface of any process sandbox here:

- Wall clock: `time_limit`, default 600 s. CPU: `max_cpus` (0 = unlimited), `rlimit_cpu` default 600 s, `cgroup_cpu_ms_per_sec` (cgroup v1/v2 CPU bandwidth), `nice_level` default 19, `disable_tsc` (with the caveat that you must also block `prctl(PR_SET_TSC, …)` in seccomp).
- Memory: `rlimit_as` default **4096 MiB** (a per-process address-space cap, which is what breaks Chrome), `cgroup_mem_max`, `cgroup_mem_memsw_max`, `cgroup_mem_swap_max`.
- Processes: `rlimit_nproc` (default type `SOFT`, with the comment "RLIMIT_NPROC is system-wide - tricky to use"), `cgroup_pids_max`.
- Files and descriptors: `rlimit_fsize` default 1 MiB, `rlimit_nofile` default 32, `rlimit_core` 0, `rlimit_stack`, `rlimit_memlock`, `rlimit_msgqueue`, plus `disable_rl` to inherit the parent's.
- Kernel: seccomp via `seccomp_policy_file` or inline `seccomp_string` in Kafel syntax, `seccomp_log` to audit to dmesg; `keep_caps` false by default with an explicit `cap` allowlist; `no_new_privs` on unless `disable_no_new_privs`; `clone_newcgroup` and `clone_newtime` toggles; `mount_proc` default false.
- cgroup v2: `cgroupv2_mount` (default `/sys/fs/cgroup`), `use_cgroupv2`, `detect_cgroupv2`.
- Network: `clone_newnet` on by default; `iface_no_lo`, `iface_own`, `macvlan_iface` (+ IP/mask/gateway/mode) and a built-in userland network stack (`user_net`) with `tcp_ports` / `udp_ports` filters (both default `"none"`), DNS forwarding, and per-protocol toggles. `[read-in-source]`

**Startup latency and overhead as published.** None. The README and config file contain no timing or overhead numbers, and I found no benchmark in the repository. `[read-in-source]` for the absence.

**Snapshot and restore of running state.** None. There is no checkpoint, snapshot or restore option in `config.proto` or the README; nsjail's model is "run it again" (`RERUN` mode exists precisely for that). `[read-in-source]` + `[my-inference]`

**Privileges required.** The Docker example runs `--privileged`. The README's own guidance: `CLONE_NEWUSER` is required unless you run with `--disable_clone_newuser` (which needs root), and unprivileged user namespaces must be enabled (`sysctl kernel.unprivileged_userns_clone`); disable namespaces the kernel does not support (e.g. `--disable_clone_newcgroup` below 4.6). Using the cgroup controllers requires a writable parent directory under the cgroup mount (`cgroup_mem_parent` etc. default to `NSJAIL`). Pasta-based userland networking works without root. `[read-in-source]`

**What breaks for browser or long-running workloads.**

- `rlimit_as` at its default 4096 MiB counts virtual address space; Chrome and V8 reserve large virtual ranges, so it must be raised or replaced with `cgroup_mem_max` before a browser will start. `[my-inference]`, consistent with [06 §1.1](06-sandbox-options.md).
- Seccomp policies are written by the operator; a browser needs a wide list plus the ability to install *its own* seccomp filter and read its own policy files.
- No snapshotting means every attempt is a cold process start; browser warm-up cannot be amortised across jobs. `[read-in-source]`

**Maturity signals.** Slow but live: releases 3.2 → 3.6 in 2026, last push December 2026, 139 open issues, no published threat model, no audit, and no performance documentation. Its value is that it is a single binary that already composes namespaces + rlimits + cgroups + seccomp + egress filtering. `[read-in-source]` / `[my-inference]`

### 1.6 bubblewrap

**Version read:** tag [`v0.13.1`](https://github.com/containers/bubblewrap/releases/tag/v0.13.1) = `362936aea0d5c6e70f7af75d2d44b5a914cb4ba2`, 2026-10-14; `main` at `10041dc38b56305317862a0f69d61f8f2113f774`. 10,158 stars. `[read-in-source]`

**License.** LGPL-2.1 — both `LICENSE` and `COPYING` in the repository begin "GNU LESSER GENERAL PUBLIC LICENSE Version 2.1". GitHub reports `NOASSERTION`, so state the licence from the files, not from the API. `[read-in-source]`

**Boundary it enforces.** Namespaces and a filesystem layout, nothing more. It always creates a new mount namespace whose root is a tmpfs invisible from the host; the caller chooses what to bind in. User, IPC, PID, NET, UTS and (optionally) cgroup namespaces are available; a trivial PID 1 is started inside to reap children unless `--as-pid-1` is given. `--unshare-all` is defined as `--unshare-user-try --unshare-ipc --unshare-pid --unshare-net --unshare-uts --unshare-cgroup-try` — note **no time namespace**, and `user-try`/`cgroup-try` are best-effort. `--unshare-net` leaves only a loopback device. ([README](https://github.com/containers/bubblewrap/blob/v0.13.1/README.md), [`bwrap.xml`](https://github.com/containers/bubblewrap/blob/v0.13.1/bwrap.xml)) `[read-in-source]`

**Limits, and who enforces them.** Bubblewrap enforces **no resource limits at all** — no cgroup, no rlimit, no pids cap, no memory cap. The only sizes it offers are tmpfs sizes (`--size BYTES` before `--tmpfs`). Two *control* mechanisms are worth having:

- `--seccomp FD` loads one pre-compiled cBPF program from a file descriptor (the format `seccomp_export_bpf` produces); `--add-seccomp-fd` stacks several, with documented ordering (the kernel evaluates them in reverse, and all but the last must still allow `PR_SET_SECCOMP`). Bubblewrap does not help you write the filter.
- `--die-with-parent` "Kills (SIGKILL) all bwrap sandbox processes in sequence from parent to child including COMMAND process when bwrap or bwrap's parent dies" — stronger than a bare `PR_SET_PDEATHSIG`, which is what [06 §5](06-sandbox-options.md) recorded.
- Supervision plumbing: `--info-fd` and `--json-status-fd` write JSON lines with the child's pid *and namespace IDs*, and an `exit-code` object (shell encoding, `128+n` for signals) when the child exits — a ready-made handshake for a job supervisor. `[read-in-source]`

**Startup latency and overhead as published.** None in the repository. `[read-in-source]`

**Snapshot and restore of running state.** None. `[read-in-source]`

**Privileges required.** No root and no setuid helper: the setuid mode "has been removed". It requires unprivileged user namespaces, which Ubuntu 23.10+/24.04 restrict by AppArmor (`kernel.apparmor_restrict_unprivileged_userns`) — see [06 §1.4](06-sandbox-options.md). `--cap-add` / `--cap-drop` only matter when running privileged; by default no capabilities remain in the sandbox. `[read-in-source]`

**What breaks for browser or long-running workloads.**

- Its own limitations section says browsers can be *broken* by it: "some web browsers which configure their child processes via seccomp to not have access to the filesystem. If you limit the syscalls and don't allow the seccomp syscall, a browser cannot apply these restrictions… if these rules were compiled into a file that is not available in the sandbox, the browser cannot load these rules". A browser pool must therefore allow `seccomp` and ship Chrome's policy files inside the sandbox. `[read-in-source]`
- "Everything mounted into the sandbox can potentially be used to escalate privileges. For example, if you bind a D-Bus socket into the sandbox, it can be used to execute commands via systemd."
- Without `--new-session` (or a seccomp filter that blocks `TIOCSTI`) the sandbox can inject input into the caller's terminal (CVE-2017-5226).
- No limits means a fork bomb or memory bomb inside a PID namespace still hits the host; a PID namespace prevents *escaping* the process tree, not exhausting it. `[my-inference]`
- `--not-a-security-boundary` exists for callers that only want a filesystem layout; it makes some setup failures non-fatal. Do not pass it in a job pool. `[read-in-source]`

**Maturity signals.** Used by Flatpak at scale, releases through 2026, a `SECURITY.md`, and an explicit, unusually honest threat statement: "bubblewrap is not a complete, ready-made sandbox with a specific security policy… the level of protection… is entirely determined by the arguments passed to bubblewrap", plus "It may increase the ability of a logged in user to perform denial of service attacks". `[read-in-source]`

### 1.7 systemd-run with cgroups v2

**Versions read:** systemd tag [`v263`](https://github.com/systemd/systemd/releases/tag/v263), `main` at `f14b34c3e19fa246daf85915629fc0affc8898f3`; kernel tag [`v7.4`](https://github.com/torvalds/linux/releases/tag/v7.4) for the cgroup and seccomp documentation; `systemd-run(1)` man page rendered from systemd 263~rc3 on 2026-12-13. `[read-in-source]`

**License.** systemd ships `LICENSE.GPL2` and `LICENSE.LGPL2.1` (GPL-2.0-or-later overall, LGPL-2.1-or-later for libraries and man pages). `[read-in-source]`

**Boundary it enforces.** None by itself — systemd is the *resource and lifecycle* authority, and it should be paired with namespaces, seccomp and a filesystem policy from another tool. What it does give uniquely is a kernel-enforced limit set plus a manager that owns the process tree. `[read-in-source]` + `[my-inference]`

**Units matter: service, not scope.** This is the single most consequential detail for a job pool.

- `systemd-run --scope` executes the command **as systemd-run's own child**, inheriting the caller's environment, synchronously; the scope unit "manages externally created processes", has no main process, and its lifecycle is bound to "the existence of at least one process in the scope". So if your supervisor dies, the scope's processes are not killed by anything — they keep running until something stops the unit. ([systemd-run(1)](https://man7.org/linux/man-pages/man1/systemd-run.1.html), [systemd.scope(5)](https://github.com/systemd/systemd/blob/v263/man/systemd.scope.xml)) `[read-in-source]`
- A transient **service** unit is started and managed by the service manager, "in a clean and detached execution environment, with the service manager as its parent process", and on stop "any processes remaining for it are terminated according to the `KillMode=` setting". `KillMode=` defaults to `control-group`: all remaining processes in the unit's cgroup are killed on stop, `SIGTERM` first, then `SIGKILL` after `TimeoutStopSec` (`SendSIGKILL=` defaults to yes). This is the cleanup guarantee a pool wants, and it survives the supervisor being `kill -9`ed because systemd, not the supervisor, owns the cgroup. ([systemd.kill(5)](https://github.com/systemd/systemd/blob/v263/man/systemd.kill.xml), [systemd.service(5)](https://github.com/systemd/systemd/blob/v263/man/systemd.service.xml)) `[read-in-source]`
- Both unit types support `RuntimeMaxSec=` (v229 in services, v244 in scopes; terminates the unit and puts it in a failure state; `Type=oneshot` is exempt) and `RuntimeRandomizedExtraSec=`. Services additionally get `OOMPolicy=` `continue|stop|kill`, where `kill` makes systemd set `memory.oom.group=1` so one OOM kill takes the whole unit. `[read-in-source]`

**Limits, and who enforces them.** All kernel-side, all on the unit's cgroup v2 subtree ([systemd.resource-control(5)](https://github.com/systemd/systemd/blob/v263/man/systemd.resource-control.xml)):

| Property | Writes | Notes |
|---|---|---|
| `MemoryMax=` | `memory.max` | "main mechanism"; OOM killer runs in the cgroup; usage can exceed temporarily; some allocations do not invoke the OOM killer |
| `MemorySwapMax=`, `MemoryZSwapMax=` | `memory.swap.max`, `memory.zswap.max` | |
| `MemoryHigh=` | `memory.high` | throttle and reclaim before OOM |
| `TasksMax=` | `pids.max` (pids controller) | hard limit; `fork`/`clone` return `-EAGAIN` past it |
| `CPUQuota=` | `cpu.max` | percentage of one CPU; `CPUQuotaPeriodSec=` default 100 ms, clamped to [1 ms, 1000 ms] |
| `CPUWeight=`, `AllowedCPUs=`, `CPUSetPartition=` | `cpu.weight`, `cpuset.cpus` | |
| `IPAddressAllow=` / `IPAddressDeny=` | cgroup-bpf | documented pattern: `IPAddressDeny=any` on an upper slice, per-unit allow lines |
| `IPEgressFilterPath=` / `IPIngressFilterPath=` (v243) | custom cgroup-bpf programs | "might not be supported on some systems… will have no effect in that case" — a silent-weakness trap you must detect |
| `SocketBindAllow=` / `SocketBindDeny=` | `cgroup/bind4`, `cgroup/bind6` | up to 128 rules each; "applies to any `bind(2)` invocation… regardless in which network namespace they are placed" |
| `RestrictNetworkInterfaces=`, `BindNetworkInterface=`, `NFTSet=`, `BPFProgram=` | cgroup-bpf / nftables | |
| `DeviceAllow=`, `PrivateDevices=` | device controller | |
| `Delegate=`, `DisableControllers=` | subtree control | delegatee may enable controllers for children |
| Accounting: `MemoryAccounting=`, `CPUAccounting=`, `TasksAccounting=`, `IOAccounting=`, `IPAccounting=`, `*PressureWatch=` | counters and PSI | `systemd-run --wait` prints CPU, memory, IO and IP accounting on exit |

Enabling a controller on a unit enables it for parents and siblings, so limits propagate in both directions. Kernel semantics that bound what these limits can promise, from [cgroup-v2.rst](https://github.com/torvalds/linux/blob/v7.4/Documentation/admin-guide/cgroup-v2.rst) at v7.4: `memory.max` may be exceeded temporarily and may be bypassed by allocations that never invoke the OOM killer; opening `memory.max` with `O_NONBLOCK` bypasses synchronous reclaim and OOM-kill entirely (a supervisor that adjusts limits this way must expect delayed enforcement); `memory.oom.group=1` kills all tasks in the cgroup or none, exempting tasks with `oom_score_adj = -1000`, and an OOM in a cgroup never kills tasks outside it; `pids.max` cannot be violated by `fork`/`clone`, but `pids.current` can exceed it by attaching processes or lowering the limit; `cgroup.kill` (write `1`) kills the whole subtree with `SIGKILL`, "deal[s] with concurrent forks appropriately and is protected against migrations", and fails with `EOPNOTSUPP` in a threaded cgroup; `memory.peak` and `pids.peak` are readable (and `memory.peak` resettable per fd); `cgroup.pressure` can disable PSI accounting per cgroup. `[read-in-source]`

**Startup latency and overhead as published.** None. systemd documents no unit-start cost. `[read-in-source]` for the absence; `[my-inference]` that a transient unit costs one D-Bus round trip plus cgroup directory creation.

**Snapshot and restore of running state.** None. `[read-in-source]`

**Privileges required.** System mode needs root (or a polkit-granted call to the system manager). `--user` talks to the user manager, where the delegated controllers are typically only `memory` and `pids` unless a system-wide drop-in delegates more ([06 §1.2](06-sandbox-options.md)). `[read-in-source]` + `[my-inference]`

**What breaks for browser or long-running workloads.** Nothing breaks, but systemd supplies no filesystem or syscall policy, so a browser still needs bwrap/nsjail plus a seccomp filter; and `MemoryMax=` is a total for the unit, which is exactly what you want for a browser tree and exactly what an unrelated leak in a shared process would blow. `[my-inference]`

**Maturity signals.** The most widely deployed init and service manager in the space, three-week release cadence, and documentation that states its own failure modes (delayed enforcement, `O_NONBLOCK`, silent no-effect settings). `[read-in-source]`

### 1.8 Landlock and seccomp

**Version read:** kernel tag [`v7.4`](https://github.com/torvalds/linux/releases/tag/v7.4) for `include/uapi/linux/landlock.h`, `Documentation/userspace-api/landlock.rst`, `Documentation/userspace-api/seccomp_filter.rst`. `[read-in-source]`

**License.** Kernel, GPL-2.0-with-Linux-syscall-note for the UAPI header (so user space can include it). `[read-in-source]`

**Boundary Landlock enforces.** Self-applied, unprivileged restriction of *access rights*: filesystem actions, TCP bind/connect, UDP bind/send, abstract-Unix-socket and signal scoping, and — new at ABI 12 — which capabilities and which namespace types a process may use. The header at v7.4 exposes exactly these rights and no others: `LANDLOCK_ACCESS_FS_*` (including `IOCTL_DEV`, `REFER`, `TRUNCATE`, and `RESOLVE_UNIX` for pathname Unix sockets), `LANDLOCK_ACCESS_NET_BIND_TCP`, `_CONNECT_TCP`, `_BIND_UDP`, `_CONNECT_SEND_UDP`, `LANDLOCK_SCOPE_ABSTRACT_UNIX_SOCKET`, `LANDLOCK_SCOPE_SIGNAL`, `LANDLOCK_PERMISSION_CAPABILITY_USE`, `LANDLOCK_PERMISSION_NAMESPACE_USE`, plus `LANDLOCK_CREATE_RULESET_ERRATA` (a query for "a bitmask of fixed issues for the current Landlock ABI version"), `LANDLOCK_ADD_RULE_QUIET`, and the `LANDLOCK_RESTRICT_SELF_LOG_*` audit flags. **`[read-in-source]`** — and because the handled-rights list contains nothing about CPU, memory or process count, Landlock cannot limit any of them; that is why it must sit next to cgroups. `[my-inference]` from the identifier list.

**ABI to kernel mapping (verified, not remembered).** Method: for each feature I checked whether its UAPI identifier is present in `include/uapi/linux/landlock.h` at successive release tags; the first tag containing it is the kernel that introduced it. ABI numbers come from the header's own doc comments ("Support added in Landlock ABI version 4/6/10/12").

| ABI | Feature (marker identifier) | First kernel tag containing it |
|---|---|---|
| 1 | base filesystem rights | v5.13 (header exists) |
| 2 | reparenting, `LANDLOCK_ACCESS_FS_REFER` | v5.19 |
| 3 | truncation, `LANDLOCK_ACCESS_FS_TRUNCATE` | v6.2 |
| 4 | TCP bind/connect, `LANDLOCK_ACCESS_NET_CONNECT_TCP` | v6.7 |
| 5 | device ioctls, `LANDLOCK_ACCESS_FS_IOCTL_DEV` | v6.10 |
| 6 | scoping, `LANDLOCK_SCOPE_SIGNAL` | v6.12 |
| 7 | audit flags, `LANDLOCK_RESTRICT_SELF_LOG_NEW_EXEC_ON` (and `LANDLOCK_CREATE_RULESET_ERRATA`) | v6.15 |
| 8 | thread sync, `LANDLOCK_RESTRICT_SELF_TSYNC` | v7.0 |
| 9 | pathname Unix sockets, `LANDLOCK_ACCESS_FS_RESOLVE_UNIX` | v7.1 |
| 10 | UDP, `LANDLOCK_ACCESS_NET_BIND_UDP` | v7.2 |
| 11 | `LANDLOCK_RESTRICT_SELF_NO_NEW_PRIVS` | v7.3 |
| 12 | capability and namespace permissions, `LANDLOCK_PERMISSION_CAPABILITY_USE` | v7.4 |

`[read-in-source]` for presence at each tag; `[my-inference]` for the ABI-number join and for "first tag containing it = introduced there". Practical consequence: a stock Ubuntu 24.04 (kernel 6.8) gives you **ABI 4** — filesystem plus TCP, no UDP, no capability or namespace restriction, no TSYNC. If your policy depends on UDP or capability restriction, the box must run a 7.x kernel, and the pool must probe `LANDLOCK_CREATE_RULESET_VERSION` at start and refuse the placement when the ABI is too low. `[my-inference]`

**Boundary seccomp enforces.** A per-thread syscall filter, applied with `no_new_privs` (or `CAP_SYS_ADMIN`). The kernel documentation is blunt about the two traps: "BPF programs may not dereference pointers which constrains all filters to solely evaluating the system call arguments", and you must always check the architecture value, because a filter that only checks the syscall number "may be abused" on architectures with multiple invocation conventions. `SECCOMP_RET_USER_NOTIF` lets a supervisor decide individual calls, and the notification payload carries syscall arguments "but does not contain pointers to memory". `[read-in-source]`

**Limits.** Neither Landlock nor seccomp limits CPU, memory, process count, bandwidth or disk. `[read-in-source]` (absence of any such right or filter action) + `[my-inference]`

**Startup latency and overhead as published.** Neither has published figures; both are "a few syscalls" in mechanism. `[my-inference]`

**Snapshot and restore of running state.** Neither provides it. `[read-in-source]`

**Privileges required.** Neither needs root; both need `no_new_privs` (Landlock ABI 11 adds a flag that sets it itself), and both are features you must probe for — Landlock needs `CONFIG_SECURITY_LANDLOCK` and `landlock` in the active LSM list, seccomp needs `CONFIG_SECCOMP_FILTER`. `[read-in-source]` (ABI 11 flag, header) + [06 §1.3](06-sandbox-options.md) for the LSM conditions.

**What breaks for browser or long-running workloads.** Chrome installs its own seccomp filters, so a wrapper filter must permit `seccomp`/`prctl` and the reads Chrome's policy needs; a denylist (as `jimnguyendev/cyclops` uses, [09 §9.1](09-blood-sandbox-projects.md)) silently allows any new dangerous call. Landlock cannot restrict `chdir`, `stat`, or pipes and sockets already reachable through `/proc/<pid>/fd` ([06 §1.3](06-sandbox-options.md)). A filter that returns `ENOSYS` for `io_uring` and `clone3` makes callers fall back to filterable calls — a pattern worth copying, not a limitation.

**Maturity signals.** Landlock is 13 kernel releases old and still gaining rights every release (four in 2026 alone). Seccomp is much older and stable. Neither has a "product"; the maturity signal is that an increasing number of projects ship it as a *self-applied* fence with runtime probing. `[read-in-source]` + `[my-inference]`

---

### 1.9 How E2B does it

**Source read:** [`e2b-dev/runtime`](https://github.com/e2b-dev/runtime) at `main` `70b7188b61e5d25df7e27eeeee8b17af9a90200b` (pushed 2026-12-30; 2,002 stars; Apache-2.0; formerly `e2b-dev/infra`). This is E2B's own backend, not a wrapper around a hosted API, which is why it is worth reading. `[read-in-source]`

**The core idea, in their words:** "A sandbox is a resumed snapshot." Templates are pre-booted VM snapshots (memory + disk + VM state) in object storage; creating a sandbox is a snapshot *resume*, with memory pages served lazily through a **userfaultfd** handler and the root filesystem as a copy-on-write overlay, so only touched data is fetched. A template can also be filesystem-only (rootfs, no memfile), in which case sandboxes cold-boot. ([docs/ARCHITECTURE.md](https://github.com/e2b-dev/runtime/blob/main/docs/ARCHITECTURE.md)) `[read-in-source]`

**Boundary.** One [Firecracker](https://github.com/e2b-dev/runtime) process per sandbox, each in its own cgroup and network namespace, configured over Firecracker's Unix-socket HTTP API; guest metadata (sandbox ID, envd access-token *hash*) is passed through MMDS. The orchestrator is a single Go binary that "run[s] on every sandbox node (as root)". A code search of the repository for `jailer` returned no matches, while searches for `memory.max` and `seccomp` did return matches — so I treat "E2B does not use the Firecracker jailer" as an inference, not a fact. `[read-in-source]` + `[my-inference]`

**Limits, and who enforces them — three layers.**

1. *VM sizing, via the API schema* ([`spec/openapi.yml`](https://github.com/e2b-dev/runtime/blob/main/spec/openapi.yml)): `CPUCount` minimum 1; `MemoryMB` minimum 128 and adjusted "in steps of 128 MiB above memoryMB"; `DiskSizeMB` minimum 0; default `timeout` **15 seconds**; `autoPause`, `autoPauseMemory`, `autoResume`. Memory give-back on a snapshot resume is "best effort and can keep more than asked for, never less". `[read-in-source]`
2. *Host cgroup on the VMM:* a sandbox may use fewer CPUs than its VM has, so the VM is created with `max_vcpus`, `maxcpus=<vcpu>` goes on the kernel command line, and the `fc_vcpu` threads are held to `vcpu` CPUs by a **`cpu.max` quota in a threaded `vcpu` child of the sandbox cgroup**, so the VMM's own threads stay outside the quota. The quota is in place before the guest executes an instruction; the guest's `/init` receives `cpuCount` and envd onlines or offlines guest CPUs to match. `[read-in-source]`
3. *In-guest cgroup, by the agent:* envd writes `memory.high` **then** `memory.max` for the user and PTY cgroups, "so that lowering it reclaims under memory.high before memory.max can OOM-kill" ([`packages/envd/internal/services/cgroups/cgroup2.go`](https://github.com/e2b-dev/runtime/blob/main/packages/envd/internal/services/cgroups/cgroup2.go)). Workload cgroups are **frozen** for a pause, and "the freeze waits for in-flight starts, so a pause does not capture a child stopped before exec in a frozen cgroup". `[read-in-source]`

**Network.** Each sandbox gets a pooled "slot": a network namespace with a veth pair and a tap device, a unique host-side IP from a `/16`, NAT, and a **per-slot nftables egress firewall with an SNI/Host-inspecting TCP firewall for domain allow/deny lists**. Slots are reused (32 prepared, up to 100 kept), and startup reclaim tears down leftovers. An egress **proxy** participates in guest bootstrap — it "chooses the CA bundle each `/init` carries" — which is TLS interception. Inbound traffic goes through a sandbox proxy on port 5007 that enforces per-sandbox traffic access tokens and strips the validated header before forwarding. `[read-in-source]`

**Snapshot and restore.** Pause = pause the VM, snapshot, diff memory (dirty-page tracking) and rootfs (COW cache), cache locally, upload to object storage asynchronously, with an 80-second detached budget and a 95-second Redis transition TTL; a pause disk-headroom check (off by default, enabled in E2B Embed) refuses a capture the filesystem cannot hold. `autoPauseMemory: false` produces a **filesystem-only** snapshot whose next resume is a cold boot; the fallback is explicit and "never silently downgraded". Disk has **crash-recovery semantics: unflushed pre-pause writes are lost**. Checkpoints can be read from a paused guest's live memory and flushed NBD overlay, which is how migrations move a sandbox between nodes; fork inherits policy settings but gets new IDs and tokens, and fork/checkpoint records have no automatic expiry — cleanup is the operator's problem. `[read-in-source]`

**Privileges and operational burden.** The orchestrator runs as root on every sandbox node and touches netns, nftables, NBD via netlink, cgroup hierarchy, MMDS and object storage. Guest kernels are vendored (`firecracker/fc-kernels` 6.1.102 and 6.1.158, x86 and arm64). `[read-in-source]`

**Maturity signals.** Daily pushes, a very detailed architecture document that documents its own race conditions (admission seals, teardown waits, drain ordering, flags with fallbacks to environment variables), and a large number of rollout flags — which is simultaneously evidence of scale and of a system whose behaviour depends on flag state. `[read-in-source]` + `[my-inference]`

### 1.10 How Vercel Sandbox does it

**Sources read:** [`vercel/sandbox`](https://github.com/vercel/sandbox) at `main` `89b884dd887927062db4876b8165564ce9d027e7` (Apache-2.0, 250 stars), plus Vercel's own docs pages: [security](https://vercel.com/docs/sandbox/concepts/security) (last updated 2026-11-19), [firewall](https://vercel.com/docs/sandbox/concepts/firewall) (2026-12-02), [snapshots](https://vercel.com/docs/sandbox/concepts/snapshots) (2026-12-04). The isolation itself is server-side; the SDK only shows the contract. `[read-in-source]`

**Boundary.** "Each sandbox runs in its own Firecracker microVM with a dedicated kernel, so you can run processes that require system-level privileges. Run them with `sudo`." The doc lists Docker, VPN clients and FUSE mounts as supported, and states the boundary "keeps them isolated to your sandbox: they can't access other sandboxes or the host", while saying plainly that sandboxes on the same host share physical hardware and that hardware side channels remain "a known property of shared physical infrastructure" (Vercel also runs a public "$1 million security research challenge"). Every sandbox has "a dedicated private filesystem", "network namespace isolation", "kernel-level process isolation", "strict CPU, memory, and disk limits" and "automatic timeouts". `[read-in-source]` (Vercel's statements) = `[vendor-claim]` as assurance.

**Limits, from the SDK contract** ([`packages/vercel-sandbox/src/sandbox.ts`](https://github.com/vercel/sandbox/blob/main/packages/vercel-sandbox/src/sandbox.ts)): `resources: { vcpus: number }` with "Your sandbox will get the amount of vCPUs you specify here and **2048 MB of memory per vCPU**" — memory is not independently configurable; `timeout` in ms; up to 15 exposed ports; region default `iad1` with optional failover regions; drives as mounts; `persistent` toggle; managed `credentials`; `snapshotExpiration`; `expiryNotificationLeadTime` (1 minute–1 hour, API default 1 minute); `keepLastSnapshots { count: 1–10, expiration, deleteEvicted }`; an `onResume` hook; default image `vercel/sandbox/universal:latest`. `[read-in-source]`

**Network — the most useful part of the whole vendor read.** Vercel's firewall page is the most precise public description of an egress policy I found:

- Three policies: `allow-all` (default), `deny-all` ("blocks outbound network traffic, **including DNS**"), and user-defined, which is deny-by-default. An **empty** user-defined policy behaves as `deny-all`; a policy with only `subnets.deny` blocks everything.
- Domain rules match on the **TLS SNI**. Plain HTTP cannot be domain-filtered and must be allowed by CIDR. Domain matching "reads the hostname from the SNI extension… forwards the connection without terminating TLS, so it never decrypts the request and never inspects the HTTP `Host` header".
- **Domain fronting is explicitly not prevented**: "a client inside the sandbox can send an allowlisted hostname as the SNI while sending a different hostname in the HTTP `Host` header… the firewall does not prevent the mismatch by default". A `transform` rule that pins the `Host` header closes it, at the cost of TLS termination.
- `subnets.allow` "bypasses SNI filtering, credentials brokering, and requests proxying", and "a policy with allowed address ranges and no allowed domains can resolve any hostname… code can use those lookups to send data over DNS".
- TLS is terminated **only** for domains with transformation, forwarding or direct-response rules, using "a certificate signed by a certificate authority (CA) unique to your sandbox", which is added to the system trust store and exposed through the usual `*_CA_BUNDLE` / `NODE_EXTRA_CA_CERTS` environment variables and two mounted paths. Containers inside the sandbox do not inherit it.
- Credentials brokering injects secrets into egressing traffic so "the secrets never enter the sandbox". `forwardURL` sends matching requests to your proxy with `vercel-sandbox-oidc-token` (team, project, sandbox claims); `defineSandboxProxy` validates it and, since SDK 5.0.0, checks that the calling sandbox belongs to the proxy's own project by default.
- Postgres gets a special case: domain filtering works because the firewall handles the post-TCP TLS handshake explicitly, but TLS is required, GSSAPI is not supported, and transformation rules are ignored.
- Live policy updates are not atomic, never resume a stopped sandbox, and policy readback is "sanitized and incomplete". `[read-in-source]`

**Snapshot and restore.** Snapshots are **filesystem only**: "Snapshots carry filesystem changes between sessions. Running processes end when the session stops"; calling `snapshot()` "captures its current filesystem before stopping the session"; forks "exclude unsaved changes from a running session and don't inherit drive mounts"; snapshots are region-locked (`snapshot_region_mismatch`), expire 30 days after last use by default, survive sandbox deletion, and are "encrypted at rest". The sandbox filesystem is 64 GB. `[read-in-source]`

**What that means for a durable runtime.** Vercel's boundary is a hardware VM, but its *durability* is a filesystem checkpoint. Anything in memory — a browser tab, a JS heap, a CDP connection, a half-issued request — dies at session stop, and the workflow layer above must not assume otherwise. This is the same conclusion [19](19-vercel-workflow-and-sandbox.md) reached from the SDK side; the snapshots page states it directly. `[read-in-source]`

**Maturity signals.** The docs are dated weekly and are unusually candid about failure modes (fronting, DNS exfiltration, non-atomic updates, hidden CA trust requirements). The public SDK is young (repo created January 2026, 250 stars). `[read-in-source]`

### 1.11 How Olostep does it

**Source read:** [`olostep-api/blood-sandbox`](https://github.com/olostep-api/blood-sandbox) at `c5e548a9d8a1360311cfdb97c26764b11fa5f4df` (MIT, 13 stars, created 2026-12-27). [18](18-olostep-and-blood-browser.md) and [09 §9.3](09-blood-sandbox-projects.md) summarise this project; below are the concrete mechanisms. `[read-in-source]`

**Boundary.** A Firecracker microVM per render batch, started through the real Firecracker **jailer**, with **no guest network interface** and no shared host directories.

- [`pkg/firecracker/launch.py`](https://github.com/olostep-api/blood-sandbox/blob/c5e548a9d8a1360311cfdb97c26764b11fa5f4df/pkg/firecracker/launch.py) is a root-owned adapter. It picks one of eight unprivileged VMM identities (`uid` 60000–60007) under a `flock` on a slot file, then runs `jailer --id … --exec-file … --uid … --gid … --chroot-base-dir … --cgroup-version 2 --parent-cgroup blood-sandbox --cgroup memory.max=<(guestMiB+256)<<20> --cgroup pids.max=64 --cgroup cpu.max=<cpus*100000> 100000 -- --no-api --config-file /config.json`.
- Firecracker runs with **`--no-api`** — no API socket for anyone to reach.
- Before handing the guest channel to the unprivileged supervisor, `verify_process` reads `/proc/<pid>/status` and asserts three things: the `Uid:` line matches the slot uid (privilege drop happened), `Seccomp: 2` (a filter is active), and the pid appears in the dedicated `cgroup.procs`. Their own SECURITY.md notes the limit of that check: "Verifying seccomp mode does not validate every filter rule."
- The only thing that crosses the privilege boundary is one connected vsock (guest CID 3, port 4050) passed over an abstract Unix socket with `SCM_RIGHTS`, after both sides check `SO_PEERCRED` (the receiver must be `SUDO_UID`).
- Guest config: 1 vCPU / 512 MiB for the browser-only pack, 2 vCPU / 3072 MiB when the `blood` compiler pack is selected; drives are read-only squashfs images with `is_root_device: false`; the kernel command line is a hardened minimal set (`reboot=k panic=1 pci=off rdinit=/init quiet 8250.nr_uarts=0 …`). There is no `network-interfaces` entry at all.
- Teardown kills the VMM, waits 3 s, retries `rmdir` on the cgroup 50×10 ms and raises "VMM cgroup not released" if it survives, then removes the jail directory. The unprivileged supervisor waits on stdin with a 3700 s timeout; their design doc states the gap plainly: "The supervisor holds a pipe; EOF triggers VMM termination, wait, cgroup removal and jail deletion. **The pipe does not protect against loss of the privileged helper itself.**" `[read-in-source]`

**In-guest limits**, from [`pkg/guest/linux.c`](https://github.com/olostep-api/blood-sandbox/blob/c5e548a9d8a1360311cfdb97c26764b11fa5f4df/pkg/guest/linux.c):

- each command is started with `clone(CLONE_NEWPID | SIGCHLD)` — a fresh PID namespace per command, so descendants cannot outlive it;
- `close_range(3, ~0U, 0)` before exec, so the workload cannot inherit the agent's vsock channel (`SOCK_CLOEXEC` plus an explicit comment that the descriptor "is never inherited by the workload");
- rlimits: `RLIMIT_CORE 0`, **`RLIMIT_CPU 8` seconds**, `RLIMIT_FSIZE 96 MiB`, `RLIMIT_NOFILE 512`, `RLIMIT_NPROC 64`;
- `PR_SET_NO_NEW_PRIVS`, `setgroups(0, NULL)`, `setgid(1000)`, `setuid(1000)`, `chdir("/work")`;
- a fixed environment (`PATH=/bin:/usr/bin`, `BLOOD_OFFLINE=1`, `BLOOD_TOOLCHAIN_AUTO=0`, `HOME=/tmp`, `XDG_CACHE_HOME=/tmp/cache`, `TMPDIR=/tmp`, `LANG=C`);
- bounded protocol: at most 64 arguments in a 16 KiB NUL-separated blob, one outstanding ≤4096-byte input block, and staged files opened `O_EXCL | O_NOFOLLOW`.
- **No seccomp filter on the workload.** A repository-wide code search for `seccomp` matches only the launcher's verification string and the SECURITY.md caveat. `[read-in-source]` + `[my-inference]`

**Network.** Host-mediated HTTPS only: the broker validates a public ASCII DNS name, every returned IPv4 address, port 443, the certificate against the original name, and at most three redirects; it builds fresh GETs for eligible CSS/JS/image/font URLs and never forwards guest headers, cookies, bodies or fetch/XHR. A compromised guest can still "label any permitted GET as an asset", which is their stated exfiltration channel. `[read-in-source]` (SECURITY.md)

**Snapshot and restore.** None. Every rotation is a cold boot, which is why the project measures batches of up to 100 records per VM. `[read-in-source]` + `[my-inference]`

**Privileges and burden.** "The Linux lab assumes a dedicated disposable machine and a trusted operator with passwordless sudo. Do not grant general sudo or install the lab helper on a shared machine… A hard failure of the privileged helper can require administrative cleanup; retire the lab if any VMM, jail or cgroup remains. The lab is not a production installer or multi-user privilege model." Stated threat model: developer preview, "not independently assessed for hostile-code containment". `[read-in-source]`

**Maturity signals.** One day old at the pinned commit, single-digit contributors, self-reviewed, no audit, and a security policy that says so. Its value for us is not as a dependency; it is as the closest existing *composition* of Firecracker jailer + cgroup v2 + one supervised vsock + a host-side network broker. `[read-in-source]` + `[my-inference]`

---

## 2. Side-by-side

Columns: **Boundary** = what the attacker does *not* share with us; **Limits** = per-job CPU / memory / process count / network, and who enforces; **Snap** = can running process state be saved and restored; **Priv** = privileges needed; **Published cost** = startup or steady-state numbers the project itself publishes.

| Candidate (version read) | License | Boundary | Limits | Snap | Priv | Published cost | Breaks for browsers / long jobs |
|---|---|---|---|---|---|---|---|
| Firecracker v1.19.0 | Apache-2.0 | Hardware VM, own guest kernel; VMM behind seccomp + optional jail | vCPU count and guest RAM by VMM; VMM CPU/mem/pids by cgroups via jailer; bandwidth by token-bucket rate limiters | Yes: pause + full/diff snapshot, lazy `MAP_PRIVATE` or userfaultfd restore; files trusted, CRC only | `/dev/kvm`; jailer as root; uffd needs `CAP_SYS_PTRACE`, `vm.unprivileged_userfaultfd=1` or `/dev/userfaultfd` | ≤125 ms to guest init; ≤5 MiB VMM for 1 vCPU/128 MiB; 6–60 ms API ready; >95 % CPU (tests pending); jail setup 2–10× under parallel load | No guest-side accounting; network/vsock state lost across processes; clone-from-snapshot duplicates user-space secrets |
| gVisor `release-20261230.0` | Apache-2.0 | User-space kernel; apps never issue host syscalls | Host cgroups only (`--ignore-cgroups` skips them and device rules); `--device-cgroup` enforce/best-effort/skip; raw sockets and `AF_PACKET` writes off by default | Yes: `runsc checkpoint/restore`, background restore, zero-page exclusion; host sockets not saved; Docker restore is same-container only | Root, or rootless via userns (+passt for netstack, which then has no cgroup path) | No absolute numbers; performance guide still uses the unsupported ptrace platform; no-root-container mode: 9→6 processes, ~4 % less RAM, start 16 % (1 pod) to 29–36 % (32–64 pods) faster | Rootless + netstack + no cgroups = no enforced limits; sockets reset on restore; specialised syscalls/fs/ioctls not implemented |
| Wasmtime v52.0.1 | Apache-2.0 WITH LLVM-exception (`LICENSE` file is Apache-2.0) | In-process WebAssembly; runtime and host functions are trusted | Memory/tables/instances via `ResourceLimiter`/`StoreLimits` (10,000 defaults, and explicitly not all host memory); CPU via fuel or epochs | No runtime checkpoint found; build-time and startup snapshots only | None | Epoch interruption ~10 % slowdown; no startup figure published | Cannot run a browser or native code; limiter does not cover embedder allocations |
| Deno v2.9.10 | MIT | V8 isolate inside a process + Rust permission checks per operation | Permissions (read/write/net/env/sys/run/ffi/import/hrtime, with deny and ignore variants, Unix-socket scoping, audit log); **no CPU or memory limits** — `--v8-flags`, V8 `CreateParams` and a near-heap-limit hook only | Startup snapshots only | None | None read | Cannot run a browser; isolates share a process; maintainer winding down (see §1.4) |
| nsjail 3.6 | Apache-2.0 | Namespaces + seccomp on the shared kernel | Wall time, rlimits (AS default 4096 MiB, CPU 600 s, fsize 1 MiB, nofile 32, nproc soft), cgroup v1/v2 memory/pids/CPU, Kafel seccomp, macvlan or userland networking with TCP/UDP port filters — all in one config | No | Root for cgroups or `--disable_clone_newuser`; otherwise unprivileged user namespaces | None | `RLIMIT_AS` default breaks Chrome; operator must write the seccomp policy; no warm starts |
| bubblewrap v0.13.1 | LGPL-2.1 (per `LICENSE` and `COPYING`; GitHub says NOASSERTION) | Namespaces + filesystem layout on the shared kernel | **None** — no cgroup, no rlimit, no pid cap; only tmpfs `--size` and caller-supplied cBPF seccomp programs | No | Unprivileged user namespaces; setuid mode removed | None | Its own README warns a seccomp policy or missing policy files can break a browser's self-sandbox; every mount is an escalation surface; no limits at all |
| systemd-run + cgroups v2 (systemd v263, kernel v7.4) | GPL-2.0-or-later / LGPL-2.1-or-later | None by itself; supplies limits and lifecycle | `MemoryMax`/`MemoryHigh`/`MemorySwapMax`, `TasksMax`, `CPUQuota`, `OOMPolicy=kill` (sets `memory.oom.group=1`), `RuntimeMaxSec`, `IPAddressAllow/Deny`, `IPEgressFilterPath`, `SocketBindAllow/Deny`, device rules, accounting — all kernel-enforced | No | Root for system mode; `--user` with delegated controllers for unprivileged | None | Supplies no filesystem or syscall policy; `IPEgressFilterPath` may silently have no effect; `memory.max` can be exceeded temporarily |
| Landlock + seccomp (kernel v7.4) | GPL-2.0 with syscall-note (UAPI) | Reduced kernel surface, self-applied | Filesystem, TCP (ABI 4), UDP (10), scoping (6), capability/namespace use (12) for Landlock; syscall filtering for seccomp. **No CPU, memory or process limits** | No | Unprivileged with `no_new_privs`; needs kernel support and, for Landlock, the LSM | None | A wrapper filter must let Chrome install its own; denylists miss new calls; Landlock cannot restrict `chdir`/`stat` or already-reachable fds |
| E2B (`e2b-dev/runtime`) | Apache-2.0 | Firecracker microVM | API-set vCPU/memory (min 128 MiB)/disk/timeout (default 15 s); `cpu.max` quota on the vCPU threads' cgroup; in-guest `memory.high` then `memory.max` by envd; cgroup freeze on pause | Yes, and it is the core design: resume-from-template, dirty-page + rootfs diffs, filesystem-only snapshots, migration checkpoints | Orchestrator as root; netns, nftables, NBD, MMDS, object storage | Not published in the architecture doc | Pause loses unflushed disk writes; fork records never expire; behaviour depends on many rollout flags |
| Vercel Sandbox | Apache-2.0 (SDK) | Firecracker microVM with dedicated kernel | `resources.vcpus` only — **2048 MB memory per vCPU**; timeouts; firewall policies; 64 GB filesystem; 15 exposed ports | Filesystem-only snapshots; processes end at session stop | Hosted; not self-hostable | Not published | Domain fronting and DNS exfiltration are documented residual risks; `subnets.allow` bypasses SNI policy and brokering |
| Olostep blood-sandbox | MIT | Firecracker microVM via the jailer, `--no-api`, no guest NIC | Jailer `--cgroup`: `memory.max` = guest MiB + 256, `pids.max=64`, `cpu.max` = vCPUs; in-guest: `CLONE_NEWPID`, five rlimits (CPU 8 s), `no_new_privs`, uid 1000 | No — cold boot per rotation | Root-owned privileged helper (+ passwordless sudo on a dedicated machine) | Not published | No seccomp on the workload; privileged-helper loss needs manual cleanup |

---

## 3. Question 1 — which combination, and the minimum viable stack

### 3.1 The test a candidate has to pass

A limit only counts here if (a) a kernel mechanism enforces it, (b) it applies to the whole process tree rather than one process, (c) exceeding it produces an observable event, and (d) the pool refuses to run the job when the mechanism is missing. By that test:

- **cgroups v2 is the only mechanism here that limits CPU, memory and process count for a tree.** Landlock, seccomp, bubblewrap and Wasmtime limit none of them; rlimits limit one process at a time; Firecracker limits the VMM and sizes the guest, not the guest's processes.
- **Namespaces are a view, not a limit.** A PID namespace stops an escape from the process tree; it does not stop a fork bomb.
- **Snapshots are not isolation, and isolation is not durability.** Vercel snapshots files; E2B snapshots memory too; gVisor and Firecracker can checkpoint processes. Only E2B's model preserves a running process across a stop, and it does so with a documented loss of unflushed disk writes and open connections.

### 3.2 Least operational burden for real enforcement

| Option | Enforcement strength | Operational burden | Verdict |
|---|---|---|---|
| systemd transient **service** + cgroup v2 limits | Kernel, tree-wide, loud (`memory.events`, `pids.events`, `cpu.stat`), cleanup owned by systemd rather than the supervisor | One dependency already on the box; one D-Bus call per attempt | **Keep.** It is the load-bearing piece |
| bubblewrap (or nsjail) for namespaces, filesystem and seccomp | Strong filesystem/process view; seccomp as good as the policy you write | bwrap: one binary, but you write the seccomp program and get no limits. nsjail: one binary *and* limits + Kafel seccomp + egress port filters, at the cost of slower releases and root for cgroup paths | **Keep one of them**, chosen by whether you want to own the seccomp compiler |
| Landlock (kernel permitting) | Adds filesystem/TCP/UDP/capability restrictions that survive a mistake in the mount table | Probe at start, refuse below the required ABI; on a 6.8 kernel you get ABI 4 only | **Keep as a second fence**, never as the only one |
| Host-side egress proxy over one Unix socket | Real policy at a chokepoint; what Vercel, E2B and Deno all converge on | Build a small proxy; must decide about DNS and SNI/Host mismatch explicitly | **Keep.** It is the only network control with usable semantics |
| gVisor `runsc` (rootful, with cgroups) | Cuts the host syscall surface to a small set; limits still come from cgroups | A second runtime to operate; rootless mode loses cgroup limits and save/restore | **Strong tier** for mutually untrusted native code |
| Firecracker + jailer | Hardware boundary | Jailer as root, per-VM uid slots, cgroup plumbing, kernel+rootfs image pipeline, your own uffd handler, snapshot lifecycle and its duplicate-state hazards | **Only** when a hardware boundary is a requirement and the box has `/dev/kvm` |
| Wasmtime / Deno isolates | Excellent for the code they can run; nothing for native code or browsers | Low | **Different tier** — a job *type*, not a job boundary |

### 3.3 The minimum viable stack I would actually build

Per attempt, from the outside in:

1. **One transient systemd service unit per attempt — never `--scope`.** `Type=exec`, `RuntimeMaxSec=<deadline>`, `OOMPolicy=kill` (which sets `memory.oom.group=1`), `TimeoutStopSec` short, `KillMode=control-group` (the default). The service manager is the parent, so a `kill -9` of my supervisor does not orphan the job, and whatever is left in the cgroup is `SIGTERM`ed then `SIGKILL`ed on stop. `[read-in-source]`
2. **cgroup v2 limits on that unit:** `MemoryMax`, `MemorySwapMax`, `MemoryHigh` (so reclaim happens before OOM), `TasksMax`, `CPUQuota` (+ `AllowedCPUs` if jobs must not migrate). Read back `memory.events`, `pids.events`, `cpu.stat` and `memory.peak` into the job record. `[read-in-source]`
3. **Namespaces and filesystem** via bwrap (or nsjail): `user` (unprivileged), `pid`, `ipc`, `uts`, `cgroup`, `net`; a read-only bind of a pinned toolchain rootfs; one per-job writable directory; no host home, no D-Bus socket, no `/proc` holes; `--new-session` (or a `TIOCSTI` block); `--die-with-parent` as a second line behind systemd; `--json-status-fd` for the pid/namespace handshake. `[read-in-source]`
4. **seccomp allowlist per job class**, compiled to cBPF and passed as a file descriptor; return `ENOSYS` for `io_uring` and `clone3` so callers fall back to filterable calls; keep `seccomp`/`prctl` allowed so Chrome can install its own filter. Never a denylist. `[read-in-source]`
5. **Landlock** as a belt over the mount table (and over TCP/UDP/capabilities where the ABI allows), with a start-up probe that refuses the placement when the required ABI is absent. `[read-in-source]` + `[my-inference]`
6. **Network:** no route inside the box; exactly one Unix socket to a host-side proxy that owns the allowlist, resolves names itself, validates addresses, and — like Vercel's — injects credentials at the network layer so secrets never enter the job. Set `IPAddressDeny=any` on the unit's slice as a second layer and `SocketBindDeny` for bind rules that must hold regardless of namespace. Decide explicitly about DNS: Vercel blocks it under `deny-all` and leaves it open under a CIDR-only policy, and calls the resulting exfiltration path out. `[read-in-source]`
7. **Cleanup and a ledger:** systemd stop (or `cgroup.kill`) plus a pipe-EOF watchdog and a start-up janitor for leftover directories, cgroups, sockets, netns and uid slots. Record which limits and which kernel features applied. [design.md](../design.md) already states the rule: "If a required boundary is unavailable, decline that placement. A job must never silently receive weaker isolation."

**Tiering by trust**, which is what makes this affordable:

- trusted code → a supervised process, no isolation;
- trusted-but-crashing code → layers 1–2 only;
- semi-trusted code from one customer → layers 1–7 (this is the minimum viable sandbox);
- mutually untrusted native code → layers 1–7 inside a gVisor sandbox, or a Firecracker VM;
- untrusted *user code in a language we control* → Wasmtime or a V8 isolate as the job type inside layer 1, which is cheaper than a VM and cannot run a browser.

**Reuse versus build.** Reuse systemd, bwrap or nsjail, cgroups, a proxy, and (for the strong tier) gVisor or Firecracker. Build only: the composer that turns a job's declared policy into a systemd unit plus a bwrap/nsjail command line, the seccomp policy files per job class, the kernel-feature probe and refuse-to-place logic, the ledger of applied limits, and the janitor. Do not build a VMM, a userspace kernel, a filesystem, a network stack or a WebAssembly engine — the Olostep project's own experience is that even a small Firecracker composition needs a root-owned helper, uid slots, cgroup cleanup and a manual recovery story.

**What this stack does not claim.** It shares the host kernel with the job. Landlock and seccomp shrink the reachable kernel surface; they do not make a kernel bug unreachable. Memory safety, memory limits and tenant isolation remain three separate claims, exactly as [design.md](../design.md) and [20](20-four-combinations-decision-memo.md) insist. `[my-inference]`

---

## 4. Question 2 — what a 16-vCPU / 32 GB Linux box can measure

### 4.1 What is benchmarkable there

| Candidate | Benchmarkable on that box? | Precondition |
|---|---|---|
| bubblewrap, nsjail, systemd-run + cgroups v2, Landlock + seccomp | Yes | Modern kernel with unified cgroup v2, unprivileged user namespaces enabled, a writable delegated subtree for `--user` mode |
| Wasmtime, Deno | Yes | Nothing beyond a build |
| gVisor `runsc` | Yes | systrap works anywhere seccomp works; the KVM platform additionally needs `/dev/kvm`; rootless mode needs userns + `passt` and then has no cgroup limits |
| Firecracker + jailer | Yes **if** `/dev/kvm` is present | Bare metal is fine; on a cloud VM only with nested virtualization; snapshot restore with uffd needs `CAP_SYS_PTRACE`, `vm.unprivileged_userfaultfd=1` or `/dev/userfaultfd`; cgroups v2 is recommended for restore latency |
| Olostep blood-sandbox | In principle | It expects a dedicated disposable machine with passwordless sudo, and it is a one-day-old preview; treat it as a *readable reference implementation*, not a benchmark contender |
| E2B orchestrator | Technically self-hostable, practically a project of its own | Root on every sandbox node, netns/nftables/NBD, object storage, Postgres/Redis/ClickHouse |
| Vercel Sandbox, Deno Sandbox | No | Hosted; their control planes are not published, and Deno Sandbox is closed to new customers |

**Blockers to check on the box before any run** (none of which I could check from here, and none of which may be checked on the user's Mac):

1. `ls -l /dev/kvm` and group membership — decides Firecracker and gVisor-KVM. `[read-in-source]` (Firecracker getting-started)
2. Kernel version and Landlock ABI (`LANDLOCK_CREATE_RULESET_VERSION`), `landlock` in the LSM list, `CONFIG_SECCOMP_FILTER`. A 6.8 kernel gives Landlock ABI 4; UDP, TSYNC and capability restrictions need 7.x. `[read-in-source]` + `[my-inference]`
3. cgroup v2 unified hierarchy, which controllers are delegated to the user manager, and whether `systemd-run --user -p MemoryMax=…` actually enforces (open question 1 in [06 §10](06-sandbox-options.md)).
4. Unprivileged user namespaces: Ubuntu 23.10+/24.04 AppArmor restriction; `kernel.unprivileged_userns_clone` on Debian-family kernels. `[read-in-source]` (nsjail README, [06 §1.4](06-sandbox-options.md))
5. `vm.unprivileged_userfaultfd` or access to `/dev/userfaultfd` for Firecracker restore. `[read-in-source]`
6. Number of mount points on the host, because the jailer's own doc warns that parallel jail creation slows from ~2× to ~10× between 0 and 500 mounts. `[read-in-source]`
7. Whether `IPEgressFilterPath` / `IPAddressDeny` actually attach (cgroup-bpf), since systemd documents that they can silently have no effect. `[read-in-source]`

### 4.2 What to measure, precisely

Everything below is a measurement of *the sandbox plus the same fixed workload*, against a native baseline, on an otherwise idle box. Per [evaluation.md](../evaluation.md): pin versions and flags, keep cold and warm runs separate, report sample sizes and the full spread, and publish failures.

**A. Startup cost.**
- Time from the spawn call to the first write on the control channel (first guest instruction), and separately to `true` exiting. For Firecracker, split jailer setup, `InstanceStart`→guest init, and first user process; for systemd, the unit-start D-Bus round trip.
- p50/p95/p99 over at least 300 runs, cold and warm page cache, at concurrency 1, 8 and 32. This is where the jailer's 2×/10× parallelism claim and gVisor's no-root-container concurrency claim (16 % for one pod, 29–36 % at 32–64) get tested, not quoted.
- For browsers: time to CDP port open and time to first navigation, not time to process start.

**B. Steady-state overhead.**
- Fixed workloads: a pure-CPU loop with a fixed instruction count; a syscall-heavy loop (`getpid`, `stat`, small `read`/`write`); file I/O; loopback HTTP; a Node cold import set; a Chrome page load against a local fixture.
- Report CPU time (user+sys) and wall clock against the native baseline, and memory as host RSS plus cgroup `memory.current`/`memory.peak`, with guest `mem_size_mib` reported separately for VMs. Sum-of-RSS over a Chrome tree double counts shared pages; the cgroup total does not ([06 §7.1](06-sandbox-options.md)).

**C. Limit enforcement under a hostile job.** Each of these must be *observed*, with the counter that proves it:
- fork bomb → `pids.events:max` increments, `fork` gets `-EAGAIN`;
- memory bomb → `memory.events` `oom`/`oom_kill`, and with `memory.oom.group=1` (or `OOMPolicy=kill`) the whole tree dies;
- CPU hog → `cpu.stat` `nr_throttled`/`throttled_usec`;
- disk fill → tmpfs `--size`, `RLIMIT_FSIZE`, or a host-directory quota, and check what is *not* bounded;
- descriptor exhaustion → `RLIMIT_NOFILE` / `LimitNOFILE`;
- network, from inside a job that should have no egress: an allowed host through the proxy, a disallowed host, a raw IP literal, a DNS-tunnelling attempt, and an SNI/`Host` mismatch against an allowlisted name. Expect the last two to succeed unless the design specifically closes them — Vercel's docs say as much, and a benchmark should confirm it rather than assume otherwise;
- escape probes: read `/etc/shadow`, write outside the work directory, `ptrace`, `unshare`, `mount`, `io_uring`, abstract Unix sockets, signalling another pid, reading another job's `/proc`; and confirm the supervisor survives every one.

**D. Cleanup of orphaned processes and state.** For each of *normal exit*, `SIGTERM` to the supervisor, and `kill -9` of the supervisor while children are in `sleep`, and again with a job that calls `setsid` and double-forks:
- count surviving processes (target 0), leftover cgroups, leftover jail directories, sockets, tap devices and network namespaces, and leftover uid slots;
- measure `cgroup.kill` latency and time until a slot can be reused;
- run a start-up janitor in a second pass and count what it had to remove.
This is the measurement that separates a transient **service** unit from a **scope** unit, and it is the single most valuable test in the plan.

**E. Fairness.** One hostile job plus seven honest ones; report p95 latency of the honest jobs.

**F. Snapshot and restore** (Firecracker, gVisor): time to first instruction after load with and without a userfaultfd handler / background restore; memory give-back; and a checklist of what is lost — open TCP connections, vsock connections, unflushed disk writes, duplicated user-space identifiers.

**G. Long runs.** A two-hour browser job with hourly RSS/PSS and process counts; a 24-hour start/stop soak looking for fd, cgroup and netns leaks.

---

## 5. What I did not verify

1. **Deno Sandbox's default network policy** is stated two ways on Deno's own pages (unrestricted by default vs "no outbound network access"); I read both through search excerpts and could not resolve it.
2. **Whether E2B uses the Firecracker jailer**: a code search for `jailer` in `e2b-dev/runtime` returned nothing while other searches did, so I report the absence, not the fact.
3. **Whether upstream Wasmtime has any runtime checkpoint/restore**: my conclusion rests on not finding such an API in the docs and the sources I read.
4. **Whether Olostep's guest workload ever gets a seccomp filter**: repository search found seccomp only in the launcher's verification and in SECURITY.md.
5. **The Landlock ABI-to-kernel join** is an inference from first appearance of each identifier at a release tag; the ABI numbers come from the header's comments.
6. **No absolute gVisor performance numbers exist** for the supported systrap platform; the published guide still uses ptrace on Debian 9.
7. **Firecracker's ">95 % of bare metal" and all I/O specifications** are marked *integration test pending* in its own specification.
8. **No published startup or overhead figures** for nsjail, bubblewrap, or systemd transient units.
9. **Chrome compatibility under gVisor and under bwrap with a strict seccomp policy** remains unmeasured, as it was in [06 §10](06-sandbox-options.md).
10. **Nothing about the target 16-vCPU / 32 GB box** (kernel version, `/dev/kvm`, userns policy, cgroup delegation) could be checked from here.

---

## 6. Sources

**Firecracker** — `v1.19.0` (2026-12-17), `main` `4c43556`
- https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/SPECIFICATION.md
- https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/docs/jailer.md
- https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/docs/seccomp.md
- https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/docs/snapshotting/snapshot-support.md
- https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/docs/snapshotting/handling-page-faults-on-snapshot-resume.md
- https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/docs/getting-started.md
- https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/README.md
- https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/CHANGELOG.md
- https://github.com/firecracker-microvm/firecracker/blob/v1.19.0/src/firecracker/swagger/firecracker.yaml

**gVisor** — `release-20261230.0`, `master` `842241f`
- https://github.com/google/gvisor/blob/release-20261230.0/g3doc/architecture_guide/security.md
- https://github.com/google/gvisor/blob/release-20261230.0/g3doc/architecture_guide/platforms.md
- https://github.com/google/gvisor/blob/release-20261230.0/g3doc/architecture_guide/performance.md
- https://github.com/google/gvisor/blob/release-20261230.0/g3doc/architecture_guide/resources.md
- https://github.com/google/gvisor/blob/release-20261230.0/g3doc/user_guide/checkpoint_restore.md
- https://github.com/google/gvisor/blob/release-20261230.0/g3doc/user_guide/rootless.md
- https://github.com/google/gvisor/blob/release-20261230.0/g3doc/user_guide/no_root_container.md
- https://github.com/google/gvisor/blob/release-20261230.0/runsc/config/flags.go

**Wasmtime** — `v52.0.1` (2026-12-22), `main` `85de7f2`
- https://github.com/bytecodealliance/wasmtime/blob/v52.0.1/docs/security.md
- https://github.com/bytecodealliance/wasmtime/blob/v52.0.1/docs/examples-interrupting-wasm.md
- https://github.com/bytecodealliance/wasmtime/blob/v52.0.1/docs/examples-pulley.md
- https://github.com/bytecodealliance/wasmtime/blob/v52.0.1/crates/wasmtime/src/runtime/limits.rs
- https://github.com/bytecodealliance/wasmtime/blob/v52.0.1/crates/wasmtime/src/config.rs
- https://github.com/bytecodealliance/wasmtime/blob/v52.0.1/Cargo.toml

**Deno** — `v2.9.10` (2026-12-22), `main` `5dc81de`
- https://github.com/denoland/deno/blob/v2.9.10/libs/cli_parser/src/permission_help.rs
- https://github.com/denoland/deno/blob/v2.9.10/libs/cli_parser/src/defs.rs
- https://github.com/denoland/deno/blob/v2.9.10/runtime/permissions/broker.rs
- https://github.com/denoland/deno/blob/v2.9.10/libs/core/runtime/jsruntime.rs
- https://github.com/denoland/deno/blob/v2.9.10/libs/core/runtime/setup.rs
- https://github.com/denoland/deno_core (archived; README points at `denoland/deno`)
- https://docs.deno.com/sandbox/ · https://docs.deno.com/sandbox/security/ · https://docs.deno.com/sandbox/create/ (vendor pages, read via search excerpts)
- https://deno.com/blog/introducing-deno-sandbox (November 2026 update) · https://deno.com/blog/cloudflare (9 October 2026)

**nsjail** — `3.6` = `f784755` (2026-03-18), `master` `d86985b`
- https://github.com/google/nsjail/blob/3.6/config.proto
- https://github.com/google/nsjail/blob/3.6/README.md

**bubblewrap** — `v0.13.1` = `362936a` (2026-10-14), `main` `10041dc`
- https://github.com/containers/bubblewrap/blob/v0.13.1/README.md
- https://github.com/containers/bubblewrap/blob/v0.13.1/bwrap.xml
- https://github.com/containers/bubblewrap/blob/v0.13.1/LICENSE

**systemd** — `v263`, `main` `f14b34c`
- https://man7.org/linux/man-pages/man1/systemd-run.1.html (systemd 263~rc3, rendered 2026-12-13)
- https://github.com/systemd/systemd/blob/v263/man/systemd.scope.xml
- https://github.com/systemd/systemd/blob/v263/man/systemd.kill.xml
- https://github.com/systemd/systemd/blob/v263/man/systemd.service.xml
- https://github.com/systemd/systemd/blob/v263/man/systemd.resource-control.xml

**Linux kernel** — `v7.4`
- https://github.com/torvalds/linux/blob/v7.4/Documentation/admin-guide/cgroup-v2.rst
- https://github.com/torvalds/linux/blob/v7.4/Documentation/userspace-api/seccomp_filter.rst
- https://github.com/torvalds/linux/blob/v7.4/Documentation/userspace-api/landlock.rst
- https://github.com/torvalds/linux/blob/v7.4/include/uapi/linux/landlock.h (and the same path at v5.13, v5.19, v6.2, v6.7, v6.10, v6.12, v6.15, v7.0, v7.1, v7.2, v7.3 for the ABI mapping)
- https://github.com/torvalds/linux/blob/v7.4/Documentation/admin-guide/mm/userfaultfd.rst

**Vendors**
- E2B: https://github.com/e2b-dev/runtime/blob/main/docs/ARCHITECTURE.md · https://github.com/e2b-dev/runtime/blob/main/spec/openapi.yml · https://github.com/e2b-dev/runtime/blob/main/packages/envd/internal/services/cgroups/cgroup2.go (`main` `70b7188`)
- Vercel: https://vercel.com/docs/sandbox/concepts/security · https://vercel.com/docs/sandbox/concepts/firewall · https://vercel.com/docs/sandbox/concepts/snapshots · https://github.com/vercel/sandbox/blob/main/packages/vercel-sandbox/src/sandbox.ts (`main` `89b884d`)
- Olostep: https://github.com/olostep-api/blood-sandbox/blob/c5e548a9d8a1360311cfdb97c26764b11fa5f4df/pkg/firecracker/launch.py · `…/pkg/guest/linux.c` · `…/SECURITY.md` · `…/docs/design.md`



