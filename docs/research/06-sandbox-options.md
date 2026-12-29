# 06 - Sandbox and isolation options for a Blood job/browser pool

Status: research only. No design, no code. This file maps the option space and its facts.

Evidence tags on every claim:

- `[read-source]` I read project source code or a project README in a repository.
- `[read-docs]` I read official documentation or a man page (kernel docs, man7.org, vendor docs, local macOS man pages and SDK headers).
- `[blog]` Vendor blog, forum post, or third-party article. Weaker evidence.
- `[unverified]` From memory or from a search summary I did not confirm in a primary source.

Local copies of the fetched sources are in the session scratchpad (`.../scratchpad/src`, `.../scratchpad/txt`). They are untrusted input and are not kept in the repository.

Scope notes from the brief (given, not re-checked here): Blood Browser says worker processes are not a sandbox. Blood has compile-time capabilities, but `allow_ffi` native code "is not a sandbox", and the ownership checker has known gaps. Targets: Linux x86-64/arm64, macOS arm64, Windows experimental.

## 0. What Blood can and cannot do today (relevant facts)

- `std.sys.SpawnOptions` has `own_group` (new process group) and `detached` (new session, `POSIX_SPAWN_SETSID`). `std.sys.Command` has `program`, `args`, `cwd`, `env`, `stdout`, `stderr`, `timeout_ns`. I found no field for rlimits, uid/gid, namespaces, seccomp, or a pre-exec hook. `[read-source]` (std_sys.blood in the scratchpad `dl/` folder).
- `std.sys.Process.kill(pid, sig)` exists. A pid of 0 is refused. Kill of a whole group is described in docs as `kill(-pid)` for `abort()` on POSIX. `[read-source]`
- Consequence for any design: kernel limits must come from a wrapper program (`prlimit`, `bwrap`, `nsjail`, `systemd-run`, `/bin/sh`), from local `ffi` to libc (which needs `allow_ffi`), or from the container. This is an inference from the API surface. `[unverified]`
- Blood on `wasm32-wasip1`: one thread (`Tasks.width() == 1`), "WASI: `std.sys.Stdio` only". `[read-docs]` (`blood guide ffi`). So Blood code compiled to WASM cannot spawn a browser. It can only run pure compute with stdio.
- Blood `pkg/lua` is "sandboxed" with bounded execution steps, call depth, table count, and tracked memory via `Limits`. `ErrorKind.Limit` cannot be caught by `pcall`. `caps: []`. Early package. `[read-source]` (r_pkg_lua_README.md).
- `collective-sw/bloodwright` measured that `defer IoChild.abort` leaves Chrome running after a trap (9 left) or `kill -9` (10 left). A `/bin/sh` watchdog that holds the stdin pipe leaves 0 after trap and `kill -9`, and removes the profile. A CDP-over-pipes launch left 1 Chrome after trap and `kill -9`, and Chrome ignored SIGTERM (cause not investigated). `[read-source]` (PLAN.md section 2.1). Its runner `guard.blood` runs each long-lived program under a shell in its own process group, with a pipe-EOF watchdog. `[read-source]`
- Bloodwright variants: `raihankhan-rk/bloodwright` makes the Chrome sandbox on by default and adds `--no-sandbox` only on an explicit flag. `collective-sw/bloodwright` never adds `--no-sandbox`, and lists "Linux CI sandbox: allow the runner setting that re-enables user namespaces" as an open decision. `[read-source]`
- BullMQ "sandboxed processors" are a separate Node child process (default `spawn`) or a worker thread (`useWorkerThreads`, since v3.13.0). The docs state the purpose: keep CPU-heavy work from blocking the event loop and stalling job locks. The docs make no claim of security isolation. `[read-docs]` (docs.bullmq.io, sandboxed-processors).

## 1. Linux per-job primitives

### 1.1 Primitive table

| Primitive | What it limits | Needs root? | Key limits and caveats | Tag |
|---|---|---|---|---|
| `setrlimit` (`RLIMIT_CPU`, `RLIMIT_AS`, `RLIMIT_NOFILE`, `RLIMIT_NPROC`, `RLIMIT_FSIZE`, `RLIMIT_CORE`) | Per process (CPU, address space, fds, file size). `RLIMIT_NPROC` is per user id, not per job. | No (can only lower hard limits) | Per process, not per tree. A job that forks N Chromes gets N times the memory. `RLIMIT_AS` counts virtual address space; Chrome and V8 reserve large virtual ranges, so it breaks Chrome. `RLIMIT_NPROC` is counted per real uid, so it is shared by every job of the same user. | `[read-docs]` (getrlimit(2)); the Chrome interaction is `[unverified]` |
| cgroups v2 `memory.max`, `memory.high`, `memory.swap.max`, `memory.oom.group`, `memory.events`, `memory.peak`, `pids.max`, `cpu.max` | Memory, process count, CPU bandwidth for a whole tree | Needs a delegated subtree (see 1.2) | `memory.max`: OOM killer runs in the cgroup when usage cannot be reduced. Some allocations do not invoke the OOM killer; usage can pass the limit temporarily. `memory.oom.group=1` kills the whole group together. `pids.max` is a hard limit on process count. `cpu.max` is `$MAX $PERIOD` bandwidth. All limits are hierarchical: nothing below can escape a parent limit. | `[read-docs]` (kernel cgroup-v2 doc) |
| `cgroup.kill` | Kills every process in a cgroup subtree with SIGKILL, handles concurrent forks, protected against migration | Same delegation | Write-only file. Fails with `EOPNOTSUPP` in a threaded cgroup. Introduced in Linux 5.14. | `[read-docs]` (cgroup-v2); 5.14 from lore.kernel.org patch series, `[blog]` |
| `CLONE_INTO_CGROUP` (`clone3`) | Starts a child directly in a target cgroup, no race window | Same delegation | Since Linux 5.7. Only for `clone3`. | `[read-docs]` (clone(2)) |
| Namespaces: user, pid, mount, net, ipc, uts, cgroup, time | Hide and separate view of ids, processes, files, network | User namespace: no root (since Linux 3.8). Others: root or a user namespace | User namespace creation by unprivileged users can be disabled by sysctl or by an LSM (see 1.4). A namespace is a view, not a resource limit and not a syscall filter. | `[read-docs]` (user_namespaces(7)) |
| seccomp-bpf | Filter syscalls (and some argument values) | No, with `no_new_privs` | Filter sees raw register values, not pointer contents. Needs an exact syscall list; Chrome says this is hard without tests that run under the sandbox. `SECCOMP_RET_USER_NOTIF` (5.0) lets a supervisor decide. Cannot limit memory or CPU. | `[read-docs]` (seccomp(2), Chromium linux sandbox doc) |
| Landlock | Filesystem access, TCP bind/connect (ABI 4), abstract unix sockets and signals scoping (ABI 6), UDP (ABI 10), capability/namespace use (ABI 12) | No, with `no_new_privs` (ABI 11 adds a flag that sets it) | See 1.3. | `[read-docs]` (kernel Landlock doc) |
| `PR_SET_PDEATHSIG` | Signal to child when its parent thread dies | No | See section 5. | `[read-docs]` |
| `PR_SET_CHILD_SUBREAPER` | Orphans reparent to the subreaper, not to init | No | Not inherited by fork/clone. Preserved across execve. Linux 3.4. Subreaper still has to wait() and kill. | `[read-docs]` |
| `pidfd_open` / `CLONE_PIDFD` | Race-free handle for a process | No | `pidfd_open` since 5.3, `PIDFD_NONBLOCK` 5.10, `PIDFD_THREAD` 6.9, `CLONE_PIDFD` 5.2. A pidfd handles one process, not a tree. | `[read-docs]` |
| Process groups / sessions | `kill(-pgid)` reaches the group | No | A child can call `setsid` or `setpgid` and leave the group. Does not limit resources. | `[unverified]` (general POSIX); Blood exposes `own_group` and `detached` `[read-source]` |

### 1.2 cgroup v2 delegation (rootless)

- A cgroup is delegated by giving write access to the directory and to `cgroup.procs`, `cgroup.threads`, `cgroup.subtree_control`. The delegatee must not write the resource-control files of the delegated root. Processes cannot be moved in or out of the delegated subtree by the delegatee. Limits of the parent still apply. `[read-docs]` (cgroup-v2 doc, Delegation).
- systemd: `Delegate=` works on scope and service units only, not on slice units. systemd then leaves the subtree alone. It makes controllers available but does not enable them; the program must write `+memory` to `cgroup.subtree_control` itself. `[read-docs]` (systemd.io CGROUP_DELEGATION).
- "No internal processes" rule: a delegated cgroup that has child cgroups with controllers enabled cannot hold processes itself, so a supervisor must move itself into a sibling cgroup (the systemd doc suggests `supervisor/` plus `payload-xyz/`). `[read-docs]`
- By default only `memory` and `pids` are delegated to the user manager on common setups; `cpu` and `io` need a system-wide drop-in `Delegate=cpu cpuset io memory pids` in `user@.service.d`, which needs root. `[blog]` (runc `docs/cgroup-v2.md` as found by search; I did not open it directly).
- `systemd-run --scope` runs the command under a transient scope; `--user` runs it in the user manager. `--property=` sets limits such as `MemoryMax`. `[read-docs]` (systemd-run(1)). I did not confirm in a test that `MemoryMax` is enforced for `systemd-run --user --scope` on a default desktop install. `[unverified]`
- Docker rootless needs `newuidmap` and `newgidmap` on the host and runs the daemon under `systemd --user`. `[read-docs]` (docs.docker.com rootless).
- Kubernetes: the kubelet sets `memory.oom.group` on each container cgroup on cgroup v2 (`singleProcessOOMKill` default false), so an OOM kills the container's whole process group. `[read-docs]` (kubernetes.io blog on cgroups v2). Inside a pod, a process has no write access to the cgroup tree unless the runtime delegates it; I did not find a primary source for "pod can create child cgroups by default". `[unverified]`

### 1.3 Landlock

- First in Linux 5.13. Needs `CONFIG_SECURITY_LANDLOCK=y` and `landlock` in the active LSM list. ABI version is read at runtime with `LANDLOCK_CREATE_RULESET_VERSION`. `[read-docs]`
- The current kernel doc lists ABI 1 to 12 with features (REFER 2, TRUNCATE 3, TCP 4, IOCTL_DEV 5, scope abstract unix and signal 6, audit flags 7, TSYNC 8, pathname unix sockets 9, UDP 10, no_new_privs flag 11, capability and namespace permissions 12). The doc has no table that maps ABI number to kernel version. `[read-docs]`
- Mapping ABI to kernel version from memory: 2 = 5.19, 3 = 6.2, 4 = 6.7, 5 = 6.10, 6 = 6.12. `[unverified]` Check with a runtime ABI probe on the target.
- Limits: cannot restrict `chdir`, `stat`, `flock`, `chmod`, `chown`, `setxattr`, `utime`, `fcntl`, `access`. `chroot` is not denied. Cannot restrict pipes and sockets already reachable through `/proc/<pid>/fd`. A thread stacks at most 16 rulesets. `[read-docs]`
- Landlock does not limit memory, CPU, or process count. It does not filter syscalls. `[read-docs]` (by omission; the feature list has no resource control)
- Chromium says it does not use Landlock yet and tracks an assessment. `[read-docs]` (Chromium `docs/linux/sandboxing`; the file I fetched was `sandbox/linux/README.md`)
- Docker's default seccomp profile allows the three Landlock syscalls, per Go source snapshots of moby and containerd found by search. I did not confirm which Docker release added them. `[blog]` / `[unverified]`

### 1.4 What works where

| Environment | User namespaces | seccomp filter | cgroup v2 write | Landlock | Notes and evidence |
|---|---|---|---|---|---|
| Bare Linux, normal user | Yes, unless sysctl or LSM blocks | Yes | Only through systemd delegation | Kernel 5.13+ and LSM enabled | `[read-docs]` |
| Ubuntu 23.10+ / 24.04 | Restricted by AppArmor `kernel.apparmor_restrict_unprivileged_userns`; apps need an AppArmor profile with `userns`; bubblewrap and unprofiled Chrome fail | Yes | as above | as above | `[read-docs]` (Chromium `apparmor-userns-restrictions.md`), `[blog]` (Launchpad bugs, VS Code issue). Chromium doc says the setuid `chrome-sandbox` helper works without changing the Ubuntu setting. |
| Docker default container | `clone(CLONE_NEWUSER)` and `unshare --user` are allowed by the default seccomp profile (exception to the `CAP_SYS_ADMIN` gate); other `CLONE_NEW*` flags need `CAP_SYS_ADMIN` | Default profile applies; nested filters stack | Usually no (cgroup mount is normally read-only; `[unverified]`) | Allowed (see 1.3) | `[read-docs]` (docs.docker.com seccomp). A Docker labs README claims `unshare --map-root-user --user` fails with the default profile; this conflicts with the docs and may be an old version. `[blog]` |
| Docker rootless | Yes | Yes | Rootless runtime may set memory and CPU limits but may lack permission to install a device filter (gVisor doc) | Yes | `[read-docs]` (docker rootless, gVisor rootless) |
| Kubernetes pod | Pod user namespaces (`hostUsers: false`) need Linux 6.3 for tmpfs idmap mounts; runtimes: runc 1.2+, crun 1.9+, containerd 2.0+, CRI-O 1.25+; GA in v1.36 | `RuntimeDefault` profile if set | The kubelet owns the container cgroup | Depends on node | `[read-docs]` for 6.3 and runtime versions; GA claim from the v1.36 release blog found by search `[blog]` |
| CI (hosted runners) | Not verified. Ubuntu AppArmor restriction may apply to runner images. | Yes | Usually no | Unknown | `[unverified]`. Bloodwright's own plan lists this as a risk and an open decision `[read-source]`. |
| Chrome inside a container | Needs user namespaces allowed, or `--cap-add=SYS_ADMIN`, or a custom seccomp profile (Playwright), else `No usable sandbox!` | | | | `[read-docs]` (Puppeteer troubleshooting, Playwright docker docs) |

## 2. macOS

What the local man pages and SDK headers on this machine (macOS 27.2.1 build 26B131) say. `[read-docs]` unless noted.

- `sandbox-exec(1)`: "The sandbox-exec command is DEPRECATED. Developers who wish to sandbox an app should instead adopt the App Sandbox feature." Man page date March 9, 2017.
- `sandbox_init(3)`: "DEPRECATED". Profiles listed include `kSBXProfileNoInternet` and `kSBXProfileNoNetwork`, both also marked DEPRECATED.
- `sandbox(7)`: processes "voluntarily restrict" access. New processes inherit the sandbox of the parent. Restrictions are "generally enforced upon acquisition of operating system resources only": an already open writable file descriptor stays usable. "It is not a replacement for other operating system access controls."
- SDK `sandbox.h`: "This header is deprecated and may be removed in a future release." Two functions are `API_DEPRECATED("No longer supported", macos(10.5, 10.8) ...)`.
- Apple engineer on the developer forum (thread 777509, FB16964888): sandbox-exec and `sandbox_init_with_parameters` are deprecated, and the Sandbox Profile Language (SBPL) is not documented for third parties and "not considered API". I could not fetch the thread (HTTP 429); this is from a search summary. `[blog]`
- Chromium macOS design doc: "there is no official OS-provided documentation for the SBPL". Chromium still builds its renderer sandbox on the Seatbelt/SBPL mechanism. `[read-source]` (`sandbox/mac/seatbelt_sandbox_design.md`)
- Anthropic `sandbox-runtime` (srt) uses `sandbox-exec` with generated Seatbelt profiles on macOS and bubblewrap on Linux. Its README lists macOS-specific weakening options (`enableWeakerNetworkIsolation` opens `com.apple.trustd.agent`, which is a possible exfiltration channel; `allowAppleEvents`). Unix socket path allowlisting works on macOS but is ignored on Linux (seccomp cannot filter by path). `[read-source]` (srt README) Claude Code docs: "Bash sandboxing isn't a security boundary" against someone who can choose the commands. `[read-docs]`
- Resource limits on macOS: `getrlimit(2)` man page lists `RLIMIT_CORE, CPU, DATA, FSIZE, MEMLOCK, NOFILE, NPROC, RSS, STACK`. There is no `RLIMIT_AS` entry in the man page; the SDK header defines `RLIMIT_AS` as 5 with the comment "address space (resident set size)" and `RLIMIT_RSS` as an alias. `[read-docs]`. Enforcement: Chromium issue 853873 (via search) says macOS did not respect `RLIMIT_DATA` or `RLIMIT_AS` as of mid-2018. Apple forum posts: `RLIMIT_RSS` set fails with `EINVAL` below a large value on Apple silicon; no public API for a hard physical-memory limit or an aggregate process-tree memory ceiling (reply "No."). `[blog]` Treat memory rlimits on macOS as unreliable. `[unverified]` for current OS.
- `launchd.plist(5)` offers `HardResourceLimits`/`SoftResourceLimits` (including `ResidentSetSize`, `NumberOfProcesses`), and `AbandonProcessGroup`: by default, when a job dies launchd kills remaining processes in the same process group. `[read-docs]` This applies to launchd jobs only, not to a plain parent process.
- No cgroups, no namespaces, no seccomp, no Landlock. No `PR_SET_PDEATHSIG`. Process death notice: `kqueue` `EVFILT_PROC` with `NOTE_EXIT` exists. `[read-docs]` (SDK `sys/event.h`)
- Spawning: `posix_spawn` supports `POSIX_SPAWN_SETPGROUP` and `POSIX_SPAWN_CLOEXEC_DEFAULT`. `[read-docs]` (SDK `sys/spawn.h`). Jetsam memory-limit spawn attributes are not in the public SDK headers I checked (only private `kcdata.h`, `sys/proc.h`, `kdebug.h` mention jetsam). `[read-docs]`
- Accounting that exists: `proc_pid_rusage` fields `ri_phys_footprint`, `ri_lifetime_max_phys_footprint`, `ri_interval_max_phys_footprint` in `sys/resource.h`; the `footprint(1)` and `memory_pressure(1)` tools; `DISPATCH_SOURCE_TYPE_MEMORYPRESSURE`. `[read-docs]` (SDK headers and man pages)
- App Sandbox (entitlements) is for signed apps with an entitlements file; Apple says to use it instead of `sandbox-exec`. Whether a CLI worker pool can adopt it without app bundle signing is not verified. `[unverified]`

What can really be enforced on macOS, in order of confidence: process-group or session kill, `RLIMIT_CPU`, `RLIMIT_NOFILE`, `RLIMIT_NPROC` (per uid), file-system and network deny rules through Seatbelt profiles (deprecated, undocumented, still shipping), polling-based memory limits through `ri_phys_footprint`. What cannot be enforced by a public mechanism: a hard memory ceiling for a process tree, CPU quotas, pid count per job.

## 3. Ready-made wrappers and runtimes

Numbers are those published by the project or vendor. "n/p" means I found none.

| Tool | Isolation mechanism | Strength / stated threat model | Startup | Memory overhead | Rootless? | Evidence |
|---|---|---|---|---|---|---|
| bubblewrap (`bwrap`) | User + mount + pid + net + ipc namespaces, `no_new_privs`; setuid mode removed | "Not a complete, ready-made sandbox"; protection "entirely determined by the arguments"; "may increase the ability of a logged in user to perform denial of service attacks". Shared kernel. No resource limits. | n/p | n/p | Yes (needs user namespaces) | `[read-docs]` (README) |
| nsjail | Namespaces (UTS, mount, pid, ipc, net, user, cgroup, time), rlimits, cgroup v1/v2 memory/pids/cpu, seccomp-bpf via Kafel | Google tool; README gives no formal threat model. Docker example uses `--privileged`. | n/p | n/p | Yes if user namespaces work; cgroup control needs access | `[read-docs]` (README) |
| firejail | Namespaces, seccomp, caps, AppArmor; "SUID sandbox program" | Setuid-root launcher. History of local root bugs: CVE-2022-31214 (`--join`, fixed 0.9.70), CVE-2017-5207, CVE-2016-10123. | n/p | "overhead is low" (no number) | No, setuid root | `[read-docs]` (README), `[blog]` (Debian/Ubuntu/NVD trackers via search) |
| minijail | Namespaces, seccomp, caps, rlimits; used in ChromeOS and Android | README: "intended for sandboxing known binaries... not designed for safely running malicious code, including attacker-controlled binaries or... shared object libraries" | n/p | n/p | Partly (library) | `[read-docs]` (README) |
| Landlock tools (own code or wrappers) | Landlock LSM only | Filesystem and some network control. No resource limits, no syscall filter. | ~none (a few syscalls) | ~none | Yes | `[read-docs]` |
| `systemd-run --scope` | cgroup limits via transient unit; also sandboxing properties of systemd units | Resource control and cleanup, not isolation by itself | n/p | n/p | `--user` on delegated controllers (often `memory`, `pids` only) | `[read-docs]`, `[blog]` |
| gVisor (`runsc`) | User-space kernel ("Sentry") reimplements Linux syscalls in memory-safe Go; Sentry itself runs under seccomp with a small host syscall set; platforms systrap (default since mid-2023), KVM, ptrace | Stronger than runc against kernel bugs. Does not defend against hardware-level attacks. Syscall-heavy loads cost more. | Docker start benchmark published as a chart; docs note most overhead is Docker, not runsc. No number in text. | "small, mostly fixed amount"; no number in text | Yes: `runsc --rootless` with passt networking; may need `--device-cgroup=best-effort`, which weakens device isolation | `[read-docs]` (gvisor.dev security, platforms, performance, rootless) |
| Firecracker | KVM microVM; VMM process in the `jailer` (chroot, namespaces, cgroups, seccomp per thread) | Hardware virtualization boundary with own guest kernel | `<= 125 ms` from `InstanceStart` to guest `init` (spec target, M5D.metal, minimal rootfs); VMM API ready in `8 CPU ms`, wall 6-60 ms | VMM threads `<= 5 MiB` for 1 vCPU, 128 MiB guest (spec) | Needs `/dev/kvm`; jailer started as root | `[read-docs]` (SPECIFICATION.md) |
| Kata Containers | OCI runtime that starts a VM per pod (QEMU, Cloud Hypervisor, Firecracker) | VM boundary per pod | One run on a nested host: about 4 s extra start vs runc. Vendor material says 150-300 ms. Edera paper: 1.9 s (Kata) and 2.4 s (Firecracker) for full container start. | One run: about 180 MiB idle Kata pod vs about 5 MiB runc | Needs KVM | `[blog]` (all numbers are from secondary sources) |
| Wasmtime / WASI | WebAssembly sandbox in process: linear memory bounds checks, no raw syscalls, imports only | See section 6 | Not measured here | Linear memory has a 2 GB guard region by default; 4 GiB virtual reservation for 32-bit memories | Yes, no kernel features needed | `[read-docs]` |

### 3.1 How hosted platforms isolate

| Platform | Mechanism (as stated by the vendor) | Numbers | Evidence |
|---|---|---|---|
| Anthropic (Claude Code `srt`) | bubblewrap on Linux (net namespace removed, traffic through host proxies, optional seccomp for unix sockets), `sandbox-exec` on macOS | n/p. Says "enableWeakerNestedSandbox" for Docker "considerably weakens security". | `[read-source]` (srt README), `[read-docs]` (code.claude.com sandboxing) |
| Vercel Sandbox | One Firecracker microVM per sandbox with its own kernel | "milliseconds" startup (vendor claim, no figure); default timeout 5 min; plan limits differ between sources | `[read-docs]` (vercel.com concepts), `[blog]` (limits) |
| E2B | Firecracker microVM per sandbox; templates are pre-booted VM snapshots (memory, disk, VM state) resumed on start | n/p from E2B. A third-party post reports about 28 ms restore and 1.1 s cold boot on a dev machine. | `[read-source]` (e2b-dev/infra docs, via search summary), `[blog]` |
| Modal | gVisor sandboxes, or microVM sandboxes (own kernel, KVM) "for untrusted code that needs the strongest isolation" | Modal blog: "upwards of 40 million gVisor containers a day" | `[read-docs]` (Modal security doc), `[blog]` |
| Cloudflare Browser Run (Browser Rendering) | Runs on Cloudflare Containers; "Browsers are not shared resources", each browser is exclusively assigned to one request. The post names no VM or container boundary per session. Sandbox SDK docs say each sandbox runs in its own VM. | 60 browsers per minute via binding, up to 120 concurrent browsers | `[read-docs]` (blog.cloudflare.com/browser-run-containers read through a summarizer, Sandbox architecture doc via search) |
| Browserbase | Own VM per browser session on its own subnet, destroyed after the session; docs argue "Chrome in a sandbox" fails in production on compute, security, identity, observability | n/p. | `[read-docs]` (browserbase.com blog, products page via search) |
| Browser Use (not in the brief, comparison) | One Firecracker VM per browser session on regular EC2 (nested virtualization), resumed from a snapshot | VM cold start under 400 ms; browser create 825 ms p50 and 1.35 s p99 in a 10,000-session test; Chromium start after resume about 545 ms p50; resume from 9.8 s to 3.1 s after 2 MB pages and `userfaultfd` handler | `[blog]` (browser-use.com post, 2026-06-15) |
| Browserless | Docker image; Chrome run non-root with a seccomp profile for the sandbox, or `--no-sandbox` for trusted pages. The project does not bundle the seccomp profile. | n/p. Default 30 s session timeout; health checks reject new sessions when CPU or memory is high. | `[blog]` (Browserless blog and a GitHub discussion, via search) |
| Steel | Self-host: Docker image, API on top of Chrome. Isolation between sessions is "inside your own Docker environment". Managed cloud isolation not documented publicly. | n/p | `[blog]` (comparison article via search). I did not read the Steel repo. |

## 4. Chrome and Chromium

### 4.1 Chrome's own sandbox on Linux

- Layers: setuid sandbox, user/pid/net namespaces where supported, seccomp-bpf where supported. It used to use SELinux and AppArmor and no longer does. It does not use Landlock yet. `[read-docs]` (Chromium Linux sandbox doc)
- The setuid helper (`chrome-sandbox`): enters new PID and net namespaces, `chroot`s to an empty read-only directory, marks the process non-dumpable, drops all capabilities. "The strength of the setuid sandbox is variable" by kernel version. `[read-docs]`
- Puppeteer says the Linux SUID sandbox "is almost but not completely removed" and that sandbox-less runs are "strongly discouraged". Chrome fails with `No usable sandbox!` when neither mechanism works. `[read-docs]` (Puppeteer troubleshooting)
- Why `--no-sandbox` appears in containers: Chrome refuses to run its sandbox as root; Docker's default seccomp profile and AppArmor/LSM rules may block the user-namespace path; the setuid helper needs a setuid root file. Playwright's image runs browsers as root by default, which disables the Chromium sandbox, and says "not recommended to use this Docker image to visit untrusted websites". For untrusted sites it recommends a non-root user plus a seccomp profile that adds user-namespace cloning; it also recommends `--init` (zombies) and `--ipc=host` (Chromium can run out of memory in the default `/dev/shm`). `[read-docs]` (Playwright Docker docs)
- Puppeteer's Docker sample uses `--init`, `dumb-init` as alternatives, and `--cap-add=SYS_ADMIN` for the sandbox. `[read-docs]`
- Browserbase says that with "sandbox in a sandbox", container boundaries share the host kernel, so a kernel escape can collapse both Chromium's sandbox and the outer one; a microVM adds a hardware boundary at the cost of an orchestration layer. `[read-docs]` (vendor argument, interested party)

### 4.2 Browser per job vs context per job

| Property | Browser (process tree) per job | BrowserContext per job in a shared browser |
|---|---|---|
| Cookie, storage, cache separation | Full (separate profile dir) | Yes. Playwright: each context has its own local storage, session storage, cookies; non-persistent contexts write nothing to disk. `[read-docs]` |
| Browser-process crash blast radius | One job | All jobs on that browser (shared browser process). The Chromium process-model doc: renderer crashes are contained; browser process crash is not. `[read-docs]` (process_model_and_site_isolation.md) |
| Renderer exploit | Renderer in Chromium sandbox; Site Isolation locks renderers to one site. Attacker must also escape the sandbox to reach other jobs. | Same, but a successful escape lands in a browser process that holds all other jobs' contexts. `[unverified]` (reasoned from the process model, not stated by a source) |
| Resource limit by cgroup | Possible: one cgroup per job | Not per job. All jobs share one cgroup unless the browser process tree is the unit. |
| Start cost | A full launch. One blog says 500-2000 ms, another about 169-266 ms to open the CDP port; Browser Use measured 545 ms p50 for Chromium start after VM resume. | A context takes "1-5 ms" per an unsourced blog claim. `[blog]`, `[unverified]` for exact values |
| Memory | Baseline per browser. Blog rules of thumb: 100-300 MB baseline plus 50-150 MB per page. PyBA measured about 60 MB idle (low-memory flags) to 180 MB (no flags), 940 MB peak. One benchmark: 25 workers, 50 pages, about 2,483 MB PSS. | Contexts add a little; pages and renderers still add their own cost. |
| Leaks over time | Browser dies with the job. | Pages, extensions, renderers "can all leak"; needs recycling. Crawlee `retireBrowserAfterPageCount` retires a browser after N pages; one user reported a new browser about every 30 pages broke login cookies. `[blog]` |

- Crawlee BrowserPool: `useIncognitoPages` default false (one context per browser for all pages); true makes one context per page. `retireBrowserAfterPageCount` exists (example value 100). `[read-docs]` (crawlee.dev browser-pool API)
- Site Isolation costs memory: the Chromium site isolation page gives about 10-13% on desktop (Chrome 67) when isolating all sites with many tabs, 3-5% on Android (Chrome 77). Data is old. `[blog]` (via search of chromium.org)
- Measuring Chrome memory: RSS summed over processes double counts shared memory (a 2008 Chromium blog says 30-40% extra with many processes). PSS divides shared pages by the number of sharers. Chromium's `key_concepts` doc says PSS is additive but context dependent. A cgroup total (`memory.current`) avoids the sum. `[blog]`, `[read-docs]` (via search results; I did not open the key_concepts file)
- Chrome 136+ ignores the debugging switches on the default profile, so jobs need their own `--user-data-dir`. `[read-source]` (bloodwright PLAN.md)

## 5. Orphan and leak prevention

| Pattern | How it works | Works when parent is `kill -9`? | Caveats | Evidence |
|---|---|---|---|---|
| `defer` / destructor / `atexit` | Runs cleanup on normal exit | No | Bloodwright measured: trap leaves 9 Chrome processes, `kill -9` leaves 10 | `[read-source]` |
| Pipe-EOF watchdog (`/bin/sh` or small binary holding the read end of a pipe) | When all write ends close (parent died for any reason), the watchdog kills the child group and removes the profile | Yes (measured: 0 left after trap and `kill -9`, profile removed) | The pipe end must not leak into Chrome or other children, or EOF never comes (the bloodwright guard closes fds `3<&-` `5>&-` for children). `/bin/sh` must exist (not on Windows). The watchdog itself can be killed by `kill -9` of the whole group. | `[read-source]` (PLAN.md, `guard.blood`) |
| `PR_SET_PDEATHSIG` | Kernel signals the child when its parent dies | Yes, if parent thread dies | "Parent" is the thread that created the child; the signal fires when that thread exits, not when the process exits. Cleared on fork of the child, on exec of set-uid/set-gid or file-capability binaries, and when credentials change. If the parent already died before the call, no signal. Linux only. Blood has no call for it without `ffi`/wrapper. | `[read-docs]` (man7) |
| Subreaper (`PR_SET_CHILD_SUBREAPER`) | Orphans reparent to the supervisor, which can wait and kill | Only while the supervisor lives | Not a cleanup if the supervisor dies. Not inherited by fork. Linux 3.4. Not on macOS. | `[read-docs]` |
| `pidfd` | Stable handle; `pidfd_send_signal` avoids PID reuse races; pollable for exit | Handle is lost if holder dies | One process, not a tree | `[read-docs]` |
| cgroup `cgroup.kill` | Kernel kills the whole tree, handles concurrent forks | The cgroup must be killed by something alive. With systemd, a transient scope stops when its last process exits; the stop of a service kills the cgroup. | Needs delegation. Linux 5.14. Does not exist on macOS. | `[read-docs]`, `[blog]` for 5.14 |
| systemd scope/service (`KillMode`, `systemd-run --scope`) | systemd owns the cgroup and kills it on stop | Yes if systemd supervises a service; a `--scope` is started by the caller, so the caller's death does not necessarily stop it | `--scope` runs the command in the foreground; I did not test what happens when the `systemd-run` client is killed. | `[read-docs]` (systemd-run(1) says scope units are not forked off by systemd, the caller's command runs directly); behavior on caller death `[unverified]` |
| Process group kill (`kill(-pgid)`) | Signals the group | Needs a live killer | Children that call `setsid` or `setpgid` escape. launchd kills the group on job death by default (`AbandonProcessGroup` off). | `[read-docs]` (launchd.plist), `[unverified]` (escape cases) |
| Container init (`docker run --init`, tini, dumb-init) | PID 1 reaps zombies | n/a | Puppeteer and Playwright docs recommend it for zombie Chrome processes. | `[read-docs]` |
| Profile-dir cleanup | Remove `--user-data-dir` after the job | Needs a live cleaner or a startup janitor | A janitor that deletes `bloodwright-*` dirs older than the owner pid is a pattern I did not find documented. | `[unverified]` |

Observation: no single mechanism covers Linux and macOS and "supervisor killed by SIGKILL". The pipe-EOF watchdog is the one measured pattern that does, with the stated caveats. `[read-source]`

## 6. Language-level and interpreter sandboxes for user job code

- WebAssembly core properties (Wasmtime security doc): call stack inaccessible, pointers are offsets into linear memory with bounds checks, control transfers are type-checked, all outside access through imports, no undefined behavior. Defense in depth: 2 GB guard region before linear memories, guard pages on native stacks, zeroing memory after use, safe Rust API. `[read-docs]`
- Wasmtime limits: `Config::consume_fuel` (deterministic, "instrumenting generated code"; the same program with the same fuel stops at the same point); `Config::epoch_interruption` (cheaper, non-deterministic, driven by `Engine::increment_epoch()` from another thread; measured "around a 10% slowdown"); `Config::max_wasm_stack`; `ResourceLimiter` (`memory_growing`, `table_growing`, caps on instances, tables, memories, default 10,000 each). CPU must be limited by fuel or epoch; `ResourceLimiter` does not cover internal bookkeeping or embedder allocations. Fuel accounting is imprecise when code traps. Pooling allocator (`PoolingAllocationConfig`) bounds the count of memories, instances, stacks. `[read-docs]`
- WASI: guest sees only what the host links (preopened directories, stdio, etc.). The detailed WASI capability model of `wasm32-wasip1` was not read here; the Blood doc says only `std.sys.Stdio` is exposed to Blood programs. `[read-docs]` (Blood guide) / `[unverified]` (Wasmtime WASI config)
- Limits of WASM as a sandbox: the host (Wasmtime, written in Rust) and any host function are the trusted base. Wasmtime says it "implements what's necessary for the WebAssembly specification, for example memory isolation between instances" and that different sandboxing techniques have different tradeoffs. It runs in the host process, so a runtime bug is an in-process escape unless an OS sandbox surrounds it. `[read-docs]`
- Spectre: Cloudflare says there is no known complete defense against Spectre for isolates, processes, containers or VMs; its production answer is "Dynamic Process Isolation" for suspicious scripts. `[blog]` (Cloudflare blog via search)
- V8 isolates (Cloudflare Workers): isolates are the main boundary inside a process, with a second layer of Linux namespaces and seccomp configured after process start and before isolates load, prohibiting filesystem and network access; memory protection keys and the V8 sandbox are added layers. Cloudflare says that "if V8 is working as intended, this should be enough" but uses overlapping layers. `[blog]` (Cloudflare security-model doc and "Safe in the sandbox" post, via search)
- Embedded interpreters with step limits (Blood `pkg/lua`): bounded steps, call depth, table count, tracked memory; no capabilities (`caps: []`); `Limit` errors are uncatchable by script code. The trusted base is the interpreter written in Blood, so its safety depends on Blood's ownership checker (known gaps, per brief) and on the interpreter's own logic. Tracked memory covers allocations the interpreter accounts for, not host process RSS. `[read-source]` (README). The package is marked early.
- Comparison with OS sandboxes:
  - WASM and interpreters bound CPU steps and memory growth deterministically and cheaply, in-process, on all three OSes including macOS, with no kernel features.
  - They cannot run a browser or arbitrary native binaries. They cannot isolate a third-party native library.
  - They sit inside the trusted process: an engine bug is an in-process compromise.
  - OS sandboxes (namespaces, seccomp, cgroups, VMs) isolate native code but vary by OS and by environment (section 1.4, section 2).

## 7. Resource accounting for autoscaling and OOM protection

### 7.1 Signals

| Signal | Where | Notes | Evidence |
|---|---|---|---|
| Per-process RSS | `/proc/<pid>/status` `VmRSS`, `ps -o rss` | Double counts shared pages across Chrome processes | `[blog]` (Chromium blog on double counting) |
| Per-process PSS | `/proc/<pid>/smaps_rollup` | Additive across processes; costs more to read; context dependent | `[read-docs]` via Chromium key_concepts search result; file path `[unverified]` |
| cgroup `memory.current`, `memory.peak`, `memory.events` (`low`, `high`, `max`, `oom`, `oom_kill`), `memory.stat` | cgroup v2 | Includes page cache and shmem charged to the cgroup. `memory.events` counts OOM kills. | `[read-docs]` (cgroup-v2 doc) |
| Working set | `memory.current` minus `inactive_file` | What kubelet (cAdvisor) uses for eviction: it "excludes inactive_file ... as it assumes that memory is reclaimable under pressure" | `[read-docs]` (kubernetes node-pressure eviction), `[blog]` (Azure doc) |
| PSI | `/proc/pressure/{cpu,memory,io}` and per-cgroup `memory.pressure`; `some` and `full`; `poll()` triggers on stall time over a window | Needs `CONFIG_PSI=y`, not booted with `psi=0`; Linux 4.20+. Kubelet exposes PSI at node, pod and container level; PSI feature stable and locked on in the cited Kubernetes release. | `[read-docs]` (kernel psi doc, kubernetes.io cgroups-v2 blog) |
| `pids.current`, `pids.peak`, `pids.events` | cgroup v2 | Fork-bomb signal | `[read-docs]` |
| `cpu.stat` (`usage_usec`, throttled) and `cpu.max` | cgroup v2 | Throttling time shows CPU limit pressure | `[read-docs]`; `cpu.stat` use by Crawlee `[read-source]` |
| macOS: `proc_pid_rusage` `ri_phys_footprint`, interval and lifetime max; `footprint(1)`; memory-pressure dispatch source | libproc and GCD | No per-tree or per-cgroup aggregate. Aggregation has to be done by walking the process tree. | `[read-docs]` (SDK headers, man pages) |

### 7.2 What Crawlee does (source read)

- Crawlee's autoscaling runs a `Snapshotter` that owns four load signals: memory, event loop, CPU, and storage backend. A `ConcurrencySystem` decides whether the machine is overloaded; any overloaded signal makes it overloaded. Custom signals are possible. `[read-source]` (`packages/basic-crawler/src/internals/autoscaling/snapshotter.ts`)
- Memory signal: `maxUsedRatio` default 0.9 of the memory limit; `overloadedRatio` default 0.2 (maximum share of overloaded snapshots in a sample window). A configured memory limit comes from an option or an `availableMemoryRatio`. `[read-source]` (`memory-load-signal.ts`)
- `getMemoryInfo` reads the process tree RSS by spawning `ps -A -o ppid,pid,stat,rss,comm` (main process and children are summed separately). It warns that the function "spawns a new process" and should not be called more than once per second. System and container totals come from `os.totalmem()/freemem()`, or from cgroup `memory.max` and `memory.current` minus `inactive_file` (V2) or `total_inactive_file` (V1), walking the cgroup chain for the tightest limit. dirty and writeback pages stay counted. Lambda uses `/proc/meminfo`. gVisor has no `memory.stat`, so no cache credit. `[read-source]` (`memory-info.ts`, `ps-tree.ts`, `cgroup.ts`)
- CPU: reads cgroup `cpu.stat` `usage_usec` and `cpu.max` (V2) or `cpuacct.usage` and `cpu.cfs_quota_us` (V1), falls back to `/proc/stat`. `[read-source]` (`cpu-info.ts`)
- I found no PSI use in the Crawlee files I read. `[read-source]` (grep for `pressure` in the five files returned nothing)
- Consequence of the design: Crawlee's accounting is advisory (it throttles concurrency). It does not enforce limits per job, and it sums RSS over the whole tree. `[read-source]`

### 7.3 What Kubernetes does

- Kubelet computes `memory.available` from cgroup values and excludes `inactive_file`. A page-cache heavy workload can make the kubelet report pressure and evict pods (doc warning on the page). `[read-docs]`
- On cgroup v2 the kubelet sets `memory.oom.group` per container so an OOM kill takes the whole container. `[read-docs]`
- Kubelet reports PSI per node, pod and container. `[read-docs]`

## 8. Comparison table of the option space

Columns: kernel boundary = what the attacker shares with the host kernel; resource caps = per-job memory, CPU, pids; cleanup = kill the whole tree on supervisor death; macOS = works on macOS.

| Option | Boundary | Resource caps | Tree cleanup | Rootless | macOS | Startup cost (published) | Fit notes |
|---|---|---|---|---|---|---|---|
| Plain child process (BullMQ sandboxed, bloodwright today) | None (same user, same kernel) | None | `defer` fails on `kill -9`; watchdog works | Yes | Yes | process spawn | Isolates a crash from the supervisor only |
| rlimits only | None | Per process only | No | Yes | Partly (unreliable memory limits) | ~0 | Cannot cap a tree |
| cgroup v2 only | None | Strong (memory, pids, cpu) | `cgroup.kill` | Needs delegation | No | ~0 | Linux only; no filesystem or network control |
| Landlock + seccomp + `no_new_privs` (self-applied) | Shared kernel, reduced surface | None | n/a | Yes | No | ~0 | Kernel feature checks; Chrome needs wide syscall list |
| bubblewrap / nsjail / minijail | Shared kernel, namespaces + seccomp | nsjail has rlimits and cgroups; bwrap none | Pid namespace kills all when init exits | Yes, if user namespaces allowed | No | n/p | Minijail and bwrap state they are not for malicious binaries (minijail) or have no fixed policy (bwrap) |
| firejail | Shared kernel, setuid launcher | Limited | n/p | No | No | n/p | Local-root history |
| gVisor `runsc` | User-space kernel; much smaller host surface | cgroups via runtime | Container lifecycle | Yes with caveats | No | no figure in text | Syscall-heavy loads slower; Chrome compatibility not verified `[unverified]` |
| Firecracker / Kata microVM | Hardware (KVM), own guest kernel | VM size | Kill the VM | No (needs `/dev/kvm` access) | No (macOS arm64 has no KVM) | `<= 125 ms` boot spec; Browser Use 400 ms VM + 545 ms Chromium | Strongest boundary; most infrastructure |
| WASM (Wasmtime) | In-process, runtime is trusted | Fuel, epochs, `ResourceLimiter`, pooling | In-process | Yes | Yes | not measured | Cannot run a browser; Blood wasm is 1 thread, stdio only |
| Embedded interpreter (Blood Lua) | In-process, interpreter is trusted | Steps, depth, tables, tracked memory | In-process | Yes | Yes | n/a | Early package; accounting is interpreter-level |
| V8 isolate | In-process plus OS layer in Cloudflare's design | Memory limits per isolate (vendor) | In-process | n/a | n/a | n/a | Not a Blood component |

## 9. Threat model

Legend: Y = layer addresses the threat (when correctly configured). P = partial. N = does not address. "-" = not applicable. Cells are my assessment from the evidence above; they are not quotes. `[unverified]` unless the row notes a source.

Threats: (a) buggy job code, (b) crashing Chrome, (c) runaway CPU, (d) memory bomb, (e) malicious page exploiting the browser, (f) malicious tenant code (native), (g) supply chain (dependency or package).

| Layer | a bug | b crash | c CPU | d memory | e page exploit | f tenant code | g supply chain |
|---|---|---|---|---|---|---|---|
| Separate process per job | Y (supervisor survives) | Y if Chrome is a child of the job | P (timeout kill) | N (OOM can hit supervisor and host) | N | N | N |
| Process timeout + group kill | Y | Y | Y (wall clock) | N | N | N | N |
| rlimits | P | P | P (`RLIMIT_CPU` per process) | P (per process; `RLIMIT_AS` hurts Chrome) | N | N | N |
| cgroup v2 limits + `cgroup.kill` (Linux) | - | Y (tree killed on OOM with `oom.group`) | Y (`cpu.max`) | Y (`memory.max`, `memory.oom.group`) | N | N (no isolation) | N |
| Pipe-EOF watchdog / PDEATHSIG / subreaper | - | Y (no orphans) | - | - | N | N | N |
| Chrome sandbox (user ns / setuid + seccomp) | - | P | N | N | Y: renderer confined (Chromium doc) | N | N |
| Browser per job (vs shared browser) | - | Y | - | P | P: an exploit that escapes lands in a browser that has no other jobs | N | N |
| Namespaces (pid, mount, net, user) | - | - | N | N | P: extra layer around the browser | P (hides files, network, processes) | P (limits what a bad dependency can read) |
| seccomp-bpf | - | - | N | N | P (reduces kernel surface; Chrome has its own) | P (needs strict list) | P |
| Landlock | - | - | N | N | P (file and port restrictions) | P (FS and network only; Landlock is not memory or CPU control) | P |
| gVisor | - | - | P (via cgroups) | P (via cgroups) | Y for kernel bugs, N for browser-internal bugs | Y for kernel-bug escapes (still host hardware attacks) | P |
| microVM (Firecracker, Kata) | - | Y | Y (vCPU limit) | Y (VM memory) | Y (second boundary) | Y (hardware boundary; VMM bugs still possible) | P (isolates the damage, does not stop theft of data given to the VM) |
| WASM / interpreter for job code | Y | - | Y (fuel or epoch; steps) | Y (limiter; tracked memory) | N (does not wrap the browser) | Y for the code it runs; N for native code or ffi | P (a package cannot do what its imports do not allow) |
| Blood capabilities (`needs`/`provide`/`caps`) | P (compile-time) | - | N | N | N | P (guards Blood code only; native code via `allow_ffi` is outside; ownership checker has known gaps) | Y for pure Blood packages with `caps: []`; N with `allow_ffi` |
| Network egress policy (proxy, netns) | - | - | - | - | P (limits exfiltration; domain fronting can bypass per srt README) | P | P |

Known gaps stated by the sources:

- Anthropic: bash sandboxing "isn't a security boundary" against a user who chooses the commands; allowing broad domains can allow exfiltration; domain fronting can bypass domain filters; `allowUnixSockets` to `docker.sock` gives host access. `[read-docs]`, `[read-source]`
- Minijail: not for malicious binaries or attacker-controlled shared libraries. `[read-docs]`
- Bubblewrap: no policy of its own. `[read-docs]`
- Playwright Docker image: not for untrusted sites without non-root user and seccomp profile. `[read-docs]`
- Spectre: no complete defense on any layer (Cloudflare). `[blog]`

## 10. Open questions and things I did not verify

1. Whether `MemoryMax` is enforced for `systemd-run --user --scope` on stock Ubuntu, Fedora, Debian. Not tested. `[unverified]`
2. Whether a Kubernetes pod or a hosted CI runner can create child cgroups, and which controllers are present. No primary source found.
3. Landlock ABI to kernel version numbers in section 1.3 are from memory.
4. Chrome under gVisor and under `bwrap` with the seccomp filter: compatibility and RSS overhead not found in a primary source.
5. Cost of a context vs a browser: the numbers I found are blogs of mixed quality. A measurement on the target would be needed.
6. macOS: whether a hard memory limit exists through a public API for a non-app process tree. Forum answers say no. Not confirmed in Apple docs.
7. Behavior of `systemd-run --scope` when the calling client is killed.
8. Whether Blood's `ffi` can call `setrlimit`, `prctl`, `landlock_*`, `seccomp` safely from a pre-exec step. Blood's `Command` has no pre-exec hook. `blood guide ffi` was read only for WASM details.
9. The Apple forum quote on SBPL not being API came from a search summary (HTTP 429 on fetch).
10. Vercel, E2B, Cloudflare and Browserbase internal details beyond their public pages are unknown to me.

## 11. Source list (URLs)

Kernel and man pages
- https://docs.kernel.org/userspace-api/landlock.html
- https://docs.kernel.org/admin-guide/cgroup-v2.html
- https://docs.kernel.org/accounting/psi.html
- https://man7.org/linux/man-pages/man2/PR_SET_PDEATHSIG.2const.html
- https://man7.org/linux/man-pages/man2/PR_SET_CHILD_SUBREAPER.2const.html
- https://man7.org/linux/man-pages/man2/pidfd_open.2.html
- https://man7.org/linux/man-pages/man2/clone.2.html
- https://man7.org/linux/man-pages/man2/seccomp.2.html
- https://man7.org/linux/man-pages/man7/user_namespaces.7.html
- https://man7.org/linux/man-pages/man2/getrlimit.2.html
- https://man7.org/linux/man-pages/man1/systemd-run.1.html
- https://man7.org/linux/man-pages/man5/systemd.resource-control.5.html
- https://systemd.io/CGROUP_DELEGATION/
- https://lore.kernel.org/all/20210429120113.2238065-1-brauner@kernel.org/T/ (cgroup.kill series)
- macOS local pages: `man sandbox-exec`, `man 3 sandbox_init`, `man 7 sandbox`, `man 2 setrlimit`, `man launchd.plist`, SDK headers `sandbox.h`, `sys/resource.h`, `sys/spawn.h`, `sys/event.h`

Chromium and browser tools
- https://chromium.googlesource.com/chromium/src/+/main/sandbox/linux/README.md
- https://chromium.googlesource.com/chromium/src/+/main/docs/design/sandbox.md
- https://chromium.googlesource.com/chromium/src/+/main/docs/process_model_and_site_isolation.md
- https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md
- https://chromium.googlesource.com/chromium/src/+/HEAD/sandbox/mac/seatbelt_sandbox_design.md
- https://raw.githubusercontent.com/puppeteer/puppeteer/main/docs/troubleshooting.md
- https://playwright.dev/docs/docker
- https://playwright.dev/docs/browser-contexts
- https://crawlee.dev/js/api/browser-pool.md
- https://www.browserless.io/blog/run-puppeteer-in-docker
- https://www.chromium.org/developers/memory-usage-backgrounder/

Wrappers and runtimes
- https://raw.githubusercontent.com/containers/bubblewrap/main/README.md
- https://raw.githubusercontent.com/google/nsjail/master/README.md
- https://raw.githubusercontent.com/netblue30/firejail/master/README.md
- https://raw.githubusercontent.com/google/minijail/main/README.md
- https://gvisor.dev/docs/architecture_guide/security/
- https://gvisor.dev/docs/architecture_guide/performance/
- https://gvisor.dev/docs/architecture_guide/platforms/
- https://gvisor.dev/docs/user_guide/rootless/
- https://raw.githubusercontent.com/firecracker-microvm/firecracker/main/SPECIFICATION.md
- https://raw.githubusercontent.com/firecracker-microvm/firecracker/main/docs/jailer.md
- https://raw.githubusercontent.com/kata-containers/kata-containers/main/README.md
- https://docs.docker.com/engine/security/seccomp.md
- https://docs.docker.com/engine/security/rootless.md
- https://docs.wasmtime.dev/examples-interrupting-wasm.html
- https://docs.rs/wasmtime/latest/wasmtime/struct.Config.html
- https://docs.rs/wasmtime/latest/wasmtime/trait.ResourceLimiter.html
- https://raw.githubusercontent.com/bytecodealliance/wasmtime/main/docs/security.md

Platforms
- https://github.com/anthropic-experimental/sandbox-runtime (README)
- https://code.claude.com/docs/en/sandboxing.md
- https://vercel.com/docs/vercel-sandbox/concepts.md
- https://raw.githubusercontent.com/e2b-dev/infra/main/docs/ARCHITECTURE.md
- https://modal.com/docs/guide/sandbox-security-and-isolation.md
- https://blog.cloudflare.com/browser-run-containers
- https://www.browserbase.com/blog/why-you-can-t-just-run-chromium-in-a-sandbox.md
- https://www.browserbase.com/blog/what-is-firecracker.md
- https://browser-use.com/posts/firecracker-browser-infra
- https://blog.cloudflare.com/safe-in-the-sandbox-security-hardening-for-cloudflare-workers/
- https://docs.bullmq.io/guide/workers/sandboxed-processors.md

Autoscaling and accounting
- https://raw.githubusercontent.com/apify/crawlee/master/packages/basic-crawler/src/internals/autoscaling/snapshotter.ts
- https://raw.githubusercontent.com/apify/crawlee/master/packages/basic-crawler/src/internals/autoscaling/memory-load-signal.ts
- https://raw.githubusercontent.com/apify/crawlee/master/packages/core/src/system-info/memory-info.ts
- https://raw.githubusercontent.com/apify/crawlee/master/packages/core/src/system-info/cpu-info.ts
- https://raw.githubusercontent.com/apify/crawlee/master/packages/core/src/system-info/cgroup.ts
- https://raw.githubusercontent.com/apify/crawlee/master/packages/core/src/system-info/ps-tree.ts
- https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/
- https://kubernetes.io/blog/2026/10/06/kubernetes-cgroups-v2-shift/

Blood and bloodwright (local copies in the scratchpad `repos/` and `dl/`)
- https://github.com/collective-sw/bloodwright (PLAN.md, VERIFY-PLAN.md, `runner/guard.blood`)
- https://github.com/raihankhan-rk/bloodwright
- https://github.com/context-dot-dev/blood-browser
- https://github.com/anomalyco/blood (std `sys`, `blood guide ffi`, `pkg/lua`)
