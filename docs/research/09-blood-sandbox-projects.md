# 09 - Sandbox projects in the Blood world

Status: study only. No design, no product code. Date: 2026-12-28.
Scope: verify the Blood sandbox projects that a wider search found. Correct reports 00 and 06 where they are wrong.

## 0. How to read this file

Evidence tags on every claim:

- `[read]` I read the code, a test, a config file, a manifest or a doc in a cloned repository, or I parsed a downloaded artifact with my own script.
- `[inferred]` My reasoning from things I read. I did not see it stated.
- `[unverified]` A claim by the author, or a search result. I did not confirm it.

Method and limits:

- I cloned each repository with `--depth 1` into its own folder under `scratchpad/repos4/`. I did not build or run any of their code. I used `gh api` for metadata (read-only).
- For two npm packages I downloaded the tarball and parsed the `.wasm` section headers with my own Python script (`python3 -I`). That is static analysis of bytes. Nothing from the packages ran.
- The GitHub search quota ran out (30 per minute, shared with other agents). I could not list the 1,153 repositories under topic `blood-lang`. My coverage comes from: the awesome lists (`ExtraBinoss/awesome-blood`, `neiii/awesome-blood`, `hashgraph-online/awesome-blood`), `awesome-blood.pages.dev`, `madewithblood.com`, `buildwithblood.com`, the Blood issue tracker and targeted searches. Other sandbox projects may exist. [inferred]
- The web search tool returned almost nothing for Blood projects. The GitHub API and the awesome lists worked far better.
- Nearly every project here is 2 to 7 days old, and most state that AI tools wrote or reviewed them. No project states an independent audit. Star counts are low and mean little.
- Blood itself says its ownership checker "still accepts some unsafe programs" and that `allow_ffi` native code "is not a sandbox". [read] (`anomalyco/blood/.github/SECURITY.md`). Every Blood-code sandbox below inherits this.
- Blood v0.0.25 is the latest release (2026-12-27). Projects pin v0.0.19 to v0.0.25. [read]

## 1. Summary table

Maturity words: "prototype" = days old, self-tested, no audit. "claims strong" = the README claims more than I could confirm.

| # | Project | Tier | What it really is | Stars | Age | License | Pin | Verdict |
|---|---|---|---|---|---|---|---|---|
| 1 | `moka-qiita/blood-browser-sandbox` | OS wrapper | Python wrapper. `bwrap` + Unix-socket allowlist CONNECT proxy around Blood Browser | 0 | 2 days | MIT | n/a (Python 3.13+) | Best fit for "Blood Browser, Linux, now". Reference, not dependency |
| 2 | `NeOMakinG/blood-sandbox` | Wasm interpreter | Integer-only Wasm interpreter. **Archived.** README warns "do not run untrusted code" | 0 | 4 days | MIT | 0.0.22 | Ignore. Plan documents are not code |
| 3 | `0xZKnw/blood-wasm` | Wasm interpreter | Wasm 1.0 subset interpreter with fuel, 2 host imports, self-audit | 0 | 5 days | MIT | 0.0.19 | Reference for limits list. Superseded by item 6 |
| 4 | `bona-sh/bloodjs` (was `julionav/bloodjs`) | Interpreter | JS VM with step and memory limits, async host calls, snapshot and resume | 27 | 5 days | MIT | 0.0.25 | Strong candidate for untrusted JS jobs. Snapshot/resume matters for durable workflow |
| 5 | `selvan/bloodmoon` (was `blood_moon`) | Interpreter | Lua 5.5 VM with a bytecode name scanner (`caps`) | 2 | 2 days | **none** | not pinned | Ignore for sandboxing. No CPU or memory budget |
| 6 | `ilyasakin/bloodywasm` | Wasm interpreter | Wasm 1.0 + WASI p1 runtime, fuel, virtual FS, spec suite in CI | 1 | 2 days | MIT | 0.0.23 | Best Blood-written Wasm host. About 200x slower than V8 |
| 6 | `ilyasakin/bloodywasm-optimizer` | tooling | Wasm optimizer in Blood | 1 | 1 day | MIT | 0.0.23 | Not a sandbox. Ignore |
| 6 | `yvescomputer/v8-blood` | engine | V8 ported to Blood. README: "don't give it code you don't trust" | 28 | 3 days | BSD-3 | 0.0.22 | Not a sandbox. Ignore |
| 6 | `build-on-blood/blood-playground` | Wasm host (JS) | WASI host in JS that grants `fd_write` and `proc_exit` only | 0 | 2 days | MIT | 0.0.25 | Pattern only |
| 7 | `ilyasakin/bloodpdf` | Wasm, zero import | HTML/CSS to PDF. 968,550 byte Wasm, 0 imports (verified) | 2 | 1 day | MIT | 0.0.23 | Good "no-browser job" example. Claims partly unverified |
| 7 | `luisfelipeluis49/blood-pdf` | Wasm, 1 import | Same job, more CSS, memory cap option, fuzzer | 13 | 6 days | MIT | 0.0.23 | More complete than `bloodpdf`. 1 host import, not 0 |
| 7 | `tedin7/blood-pdf-write` | library | Small PDF writer, `caps: []` | 0 | 3 days | MIT | n/a | Ignore |
| 7 | `ikurotime/blood-pdf` | library | PDF reader and rasterizer | 2 | 5 days | unclear | 0.0.19 | Candidate "untrusted file parse" job. No sandbox |
| 8 | `jimnguyendev/cyclops` | **self-applied OS fence** | Headless browser (V8 + own DOM). Landlock + seccomp on Linux, Seatbelt on macOS | 4 | 4 days | MIT | 0.0.24 | **Most relevant to a browser pool.** Has escape-probe tests |
| 8 | `mikesoylu/bvisor` | **userspace supervisor** | gVisor-style runtime (`runb`). seccomp, Landlock, userns, cgroups required | 1 | 3 days | **none** | 0.0.25 | Largest sandbox in Blood. Linux x86-64 only. No license |
| 8 | `olostep-api/blood-sandbox` | **microVM** | Blood Browser inside Firecracker or Apple VM, host-mediated HTTPS | 10 | 1 day | MIT | 0.0.23 | Closest to the user goal. Preview. Not for hostile code |
| 8 | `Deepam02/bloodvm` | **VMM in Blood** | Firecracker-compatible VMM. KVM and Hypervisor.framework | 51 | 2 days | MIT | n/a | Honest status table. Unaudited |
| 8 | `tonychang04/bloodbox` | microVM server | Firecracker sandbox server. Two builds: Rust and Blood | 0 | 2 days | MIT | n/a | Reference for control plane |
| 8 | `s1mply-parad0x1cal/paradox-harness` | OS wrapper (self) | Agent harness. userns + seccomp allowlist + rlimit + PDEATHSIG in Blood via FFI | 2 | 3 days | MIT | 0.0.25 | Best proof that FFI plus `unshare`/`prctl` works from Blood |
| 8 | `anomalyco/casket` | OS wrapper | First-party build launcher. Linux userns, macOS Seatbelt, Windows AppContainer | 15 | 14 days | **none** | 0.0.23 | Only cross-OS launcher. "Not a security boundary for hostile programs" |
| 8 | `adonm/vixen` | process split | Browser. One process per origin with `caps: [.Stdio]`. Has an unused sandbox policy builder | 5 | 6 days | Apache-2.0 | 0.0.25 | Interesting. The "kernel sandbox" is never applied in the repo |
| 8 | others | various | `clot` (daemonless containers), `bpack` (OCI builds), `bring` (bwrap per agent turn), `smol-blood` (client for smol VMs), `bloodkit` (virtual bash), `CageMCP` (MCP rule filter), `blood-scanner`, `undermind` (Procfile supervisor, PID 1 reaper) | | | | | See section 9 |

## 2. Project 1: `moka-qiita/blood-browser-sandbox`

Priority item. I read all of `blood_fetch.py` (630 lines), the README, SECURITY.md, the CI file and the test file layout.

### 2.1 Facts

- What it is: one Python file. It validates a URL and options, starts an allowlist CONNECT proxy in a thread on a Unix socket, then runs `bwrap` around the `blood-browser` binary. [read]
- Author: `moka-qiita`. GitHub user since 2026-11-22, 11 public repos, 1 follower. [read] Created 2026-12-27. 14 commits in 2 days. 0 stars. [read]
- Commit messages mention "adversarial review" and "review findings". Style suggests AI-assisted review loops. [inferred]
- License: MIT. Python 3.13+ required. Blood version: not applicable. It targets Blood Browser v0.1.12. [read]
- Size: 630 lines of code, 1,367 lines of tests. [read]
- Issues: 5. 4 closed (all opened by the author). 1 open: #5 "Sandbox root / is a writable tmpfs without a size limit". [read]

### 2.2 Exact bwrap flags [read] (`build_bwrap_cmd`)

```
bwrap --unshare-all --die-with-parent --new-session --clearenv
  --setenv HOME /home/sandbox --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8
  --ro-bind /usr /usr  --symlink usr/lib /lib  --symlink usr/lib64 /lib64  --symlink usr/bin /bin
  --ro-bind /etc/ssl/certs /etc/ssl/certs
  --size 4096 --tmpfs /proc --remount-ro /proc          (an EMPTY tmpfs, not procfs)
  --dev /dev
  --size 67108864 --tmpfs /tmp
  --dir /work  --ro-bind <binary> /work/blood-browser
  --bind <run>/out /work/out  --bind <run>/home /home/sandbox  --ro-bind <run>/proxy /proxy
  --chdir /work/out
  /bin/sh -c '<socat listener + ulimit subshell + exec blood-browser ...>'
```

Inside the box the shell script does this [read]:

- starts `socat TCP-LISTEN:18099,bind=127.0.0.1,fork,max-children=16 UNIX-CONNECT:/proxy/proxy.sock` in the background;
- waits up to 3 seconds for the listener;
- runs `ulimit -c 0 -f <64MiB/512> -t <timeout> -n 256 -v 1048576` in a subshell, then `exec blood-browser <mode> <url> -o <file> --proxy http://127.0.0.1:18099 --settle-ms N -j 1`.

### 2.3 What it enforces

| Control | Mechanism | Tag |
|---|---|---|
| No host files | Read-only `/usr` and CA certs only. Fresh `HOME`. `--clearenv`. | [read] |
| No network except one socket | `--unshare-all` (includes the net namespace). Only egress is a Unix socket to the host proxy. | [read] flags; [inferred] that `--unshare-all` includes `net` (bwrap doc, report 06) |
| Host allowlist | Proxy accepts only `CONNECT host:443`. Host must be in the allowlist. Default: the target host only. `--allow` adds hosts. | [read] |
| SSRF in direct mode | Proxy resolves names itself. It refuses non-public IPs. It rejects CGNAT, NAT64 and IPv4-mapped IPv6. It connects to the checked address (no second lookup). | [read] |
| Credentials | Upstream `https_proxy` credentials stay in the host proxy. `https://` upstream is refused. | [read] |
| Binary pin | `--sha256` of the extracted binary is checked before each run. | [read] |
| Args | Only `--full-page --no-js --width --height --viewport --scale --selector --format --quality` pass through. Values must not start with `-`. | [read] |
| Output | Symlink-safe copy with `O_NOFOLLOW`, 64 MiB cap, atomic rename. | [read] |
| Wall time | `subprocess.run(timeout=45)`. Then bwrap dies. `--die-with-parent` uses `PR_SET_PDEATHSIG`. | [read] flags; [inferred] behavior |
| CPU, file size, fds, address space | `ulimit -t -f -n -v` on the browser only (not on `socat`). | [read] |
| Proxy DoS | 16 concurrent connections, 10 s header timeout, 16 KiB header cap, bounded log. | [read] |

### 2.4 What it leaves open (gap list for this project)

- **No seccomp.** No `--seccomp` flag. The whole host syscall surface stays reachable from inside the user namespace. [read]
- **No pid limit, no cgroup.** `ulimit -u` and `RLIMIT_NPROC` are absent. A fork bomb is limited only by the pid namespace and the host. Memory is limited per process (`ulimit -v 1 GiB`), not per tree. [read]
- **`RLIMIT_AS` would break Chrome.** The 1 GiB limit works for Blood Browser (author verified on v0.1.6 [read]) but 06 already notes Chrome reserves large virtual ranges. [read] (06 section 1.1)
- **Writable host disk.** `out/` and `home/` are host directories (bind mounts). Only `ulimit -f` bounds each file. Many files are not bounded. [read]
- **Writable root tmpfs without size limit.** The author's own open issue #5. [read]
- **Exfiltration to allowed hosts.** The README says so. TLS inside the tunnel is not inspected. Domain fronting is not discussed. [read] README; [inferred] on fronting
- **With an upstream proxy, the SSRF check is skipped.** The outside proxy hands the name to the upstream proxy. [read] (`_connect_upstream_with_leftover`)
- **TLS in Blood Browser is unaudited.** The README says so. [read]
- **Linux only.** Needs `bwrap`, `socat`, user namespaces. Ubuntu 24.04 restricts unprivileged user namespaces by default. Then `bwrap` fails. [read] (06 section 1.4)
- **Kernels tested: not stated.** CI uses `ubuntu-24.04` runners with Python 3.13, 3.14, 3.15. The end-to-end tests run a **mock shell script** as the "browser". They skip if `bwrap` is not usable. Real Blood Browser never runs in CI. [read]
- **Rootless: yes** in design (no sudo anywhere). [read] It depends on the user namespace sysctl and AppArmor. [inferred]
- **Not a crawler design.** The author measured +0.4 s to +1.1 s over a shared-network sandbox, and 1.16 s to 3.84 s end to end through a proxy. [read] README.
- **Hidden text still reaches the agent.** The README measures channels. White-on-white and `opacity:0` text reach Markdown. This is a prompt-injection fact, not a sandbox fact. [read]

### 2.5 Relevance to a job or browser pool

- It is the only project here that wraps **Blood Browser** (the browser the earlier reports study) with a real OS boundary today. [read]
- Per-run cost is process startup, proxy startup and a hash check. A pool should start one box per worker, not per page. [inferred]
- Reuse: **reference**. Copy the flag set, the "no route, one Unix socket" network design, the proxy checks and the output-copy rules. Do not depend on it (Python, one author, 2 days old).
- Risk: it is a design with no seccomp and no cgroup. Add those and it becomes close to Anthropic's `srt` Linux design (report 06 section 3.1). [inferred]

## 3. Project 2: `NeOMakinG/blood-sandbox`

- Author: `NeOMakinG`. GitHub user since 2015, 105 repos, 52 followers. 7 commits on one day. [read]
- State: **archived**. GitHub description: "Archived experiment ... It ran 0 of 11 real tools that existing runtimes handle". [read]
- The README warning is real. It says: "this sandbox does not run the 11 WASI test programs yet", and "WARNING: early development. Do not use this to run untrusted code yet. Validation is incomplete (no floats, SIMD or reference types, no capability grants, final reviews pending)". [read]
- Measured: wasmtime, wasm3 and wazero run all 11 test programs. This engine runs 0. Cause: no bulk memory, no `fd_read`, no floats, no `trunc_sat`, padded-LEB `call_indirect` index. [read] (`bench/corpus/RESULTS.md`)
- Spec suite: 3,419 pass, 0 fail, **6.5% coverage** (3,419 of 52,377 assertions). Fuzz: differential against V8, integer subset. [read]
- **The brief's list of features (capability grants, deterministic replay, CLI with `--allow-read`, C ABI, MCP) is the goal list in `docs/adr/0001-scope.md`. None of it exists in code.** The actual CLI is `bsandbox <file.wasm> [fuel]`. No arguments, no grants, no replay, no C ABI, no MCP. [read] (`src/main.blood`, `bench/corpus/RESULTS.md` line "actual CLI is ...")
- The author's own ADR notes say that wasm3 and Wasmtime already have fuel and memory limits, and that most of the plan "could be a thin layer over wasm3 or Wasmtime". [read]
- Verdict: **ignore**. Valuable as an honest negative result: a Wasm sandbox in Blood must pass real toolchain output before it is useful.

## 4. Project 3: `0xZKnw/blood-wasm`

- Author `0xZKnw`: GitHub user since 2021, 74 repos. One commit. Created 2026-12-23. [read]
- What it is: a Wasm 1.0 subset interpreter in pure Blood 0.0.19 (2,967 lines). Host imports: `env.log` and `env.notify` only. No WASI. [read]
- Limits (all enforced in code per SECURITY.md): module 4 MiB, memory 256 pages (16 MiB), fuel 2,000,000 per call, call depth 256, operand stack 65,536, labels 8,192, log buffers 64 KiB. [read]
- SECURITY.md is an **audit by the author** (and an AI tool, probably). It lists F1 to F7 findings: two host traps (Blood runtime traps that would kill the host process, F1 and F2), three resource-exhaustion bugs (F3 loader limits, F4 runtime stacks, F5 unbounded log output), one fuel mismatch (F6) and one defensive guard (F7). It states fixes and 17 adversarial tests (134 assertions) plus deterministic fuzz (2,000 random, 800 mutations, 166 truncations). [read]
- **The key property it audits is "never trap the host".** In Blood a trap exits the whole process with status 101 (report 03; also Blood issue #10136 item 1). So any in-process sandbox must prove it never traps. [read]
- Gaps it states: no full type validator ("ill-typed modules may load"), 16 MiB per instance, fuel is CPU work not wall time, no side-channel claims. [read]
- Performance: only "tests run in about 1 s". No benchmark. [read]
- Verdict: **reference** for the resource-limit checklist. Item 6 (`bloodywasm`) replaces it for real use.

## 5. Project 4: `bona-sh/bloodjs` (was `julionav/bloodjs`)

- Repo moved. `julionav/bloodjs` redirects to `bona-sh/bloodjs`. 27 stars, 2 forks. Created 2026-12-23. About 564 commits by one account in 5 days (GitHub contributor count). Releases v0.2.0 to v0.5.1. [read]
- Size: about 103,000 lines of Blood in the root package, plus 633 conformance files, a JIT package and 5 npm packages. [read]
- License MIT. Pins Blood 0.0.25. [read]
- Core claim: "runs untrusted JavaScript with no ambient access: no filesystem, network, process, or timers. Scripts can only call the functions you hand them." [read]
- The core package `package.blood` has no `ffi` and no `allow_ffi`. The JIT package (`jit/`) and the native CLI use `ffi` and one C file for executable memory. The README says "Use the portable VM for untrusted code" and warns that explicit kernel code and AOT code "has no VM step or memory limit". [read]
- Limits: `maxSteps`, `maxMemoryBytes`, call depth, `timeoutMs` (in a Worker on Node and Bun). It says the step count "bounds the work, not the time" and "always keep `maxSteps` finite". [read]
- Known limit: "The memory limit doesn't count the syntax tree that exists while a script is compiled." The host must limit source length. [read] (README, Limits)
- **Snapshot and resume**: a script waiting on a host call can be saved as `BJSS` bytes (about 6 KB), checksummed, loaded in another process. The README says the checksum catches corruption, not tampering. [read] This is the same idea WDK uses with a QuickJS heap snapshot (report 05). [inferred]
- Tests (claims in README, confirmed as files or CI jobs where noted):
  - Test262 native CLI: 35,633 of 50,572 files (70.5%). QuickJS-NG gets 80.8% in the same table. [read] README; run is [unverified]
  - 3,084 snippets compared to Node, 99.4% pass. [read] README
  - Fuzzing parser, compiler, RegExp, snapshot loaders with `blood test --fuzz`. Model checking with `pkg/verify`. "Mutation testing: a deliberately broken sandbox mutant must be caught". [read] README; I did not find the mutant test file by name. [unverified]
  - CI: Linux x64, Linux arm64, macOS arm64. [read] (`ci.yml`)
- Performance (author numbers): 3.4x faster than QuickJS-NG on 19 game workloads, 1.6x on 28 ordinary programs, 1.2x on a big program. Sandbox creation 0.20 ms on Node. Native binary 4.9 MB. Wasm 2.78 MB. [read] README; not reproduced. The author lists corrections to earlier published numbers in `benchmarks/`. [read]
- It supports ES5.1 and ES2015 to ES2020 only. No `Proxy`, `eval`, `import`, `setTimeout`. [read]
- Open issues: 1 (an "integration proposal" about Wasm validation). [read] No security reports.
- What it can sandbox: pure compute JS, plus the host functions you register. Not browsers. Not native code. [read]
- Relevance: job code written in JS by a tenant ("user-supplied transform"), with a step budget and a durable pause. Also a candidate engine for the workflow-function tier in report 05. [inferred]
- Risks: one author, 5 days, 100k lines of AI-written code, unaudited. Pre-alpha compiler beneath it. The snapshot format changes per release ("paused scripts from 0.4.0 don't load in 0.5.0"). [read]
- Reuse: **dependency candidate** for the JS tier (MIT, pinned to Blood 0.0.25). Needs its own adversarial test pass first.

## 6. Project 5: `selvan/bloodmoon` (was `blood_moon`)

- Author `selvan`: GitHub user since 2010, 99 repos, 48 followers. 4 commits in 2 days. 2 stars. [read]
- **No license file.** GitHub shows no license. Do not reuse. [read]
- Package: no `caps`, no `deps`. `ffi` symbols `lua_eval`, `lua_disasm` (Wasm exports). 13,272 lines. [read]
- The "caps" feature is **a name scan over bytecode**. `inspect_capabilities` and `verify_capabilities` walk `OP_GETTABUP`, `OP_SELF` and `OP_GETFIELD` with constant keys. They flag a short list of names (`print`, `mem`, `setmetatable`, `load`, `_G`, `_ENV`, `compute_spawn`, `loadlib`). [read] (`src/isa/verify.blood`)
- This is **not** Blood compile-time `caps`. It is a lint. A script that builds a name at run time is only caught by the `_G`/`_ENV`/`load` flag. [inferred]
- The real boundary is `StdlibConfig.sandbox()`: libraries are not registered, so `os`, `io`, `debug`, `load` do not exist. [read] README
- **No instruction budget, no memory limit, no deadline.** `grep` for `fuel`, `step_budget`, `max_mem`, `deadline` finds only a GC tracer setting. An infinite loop in a plugin hangs the host. [read]
- `compute_spawn` workers are "fresh sandboxed worker Vm" objects in the same process. Marshal only nil, boolean, number, string. [read] (`src/vm/task.blood`)
- Tests: 30 Blood tests (counted by `test "` lines) and a 77-check Lua script. No adversarial tests. No CI file in repo. [read]
- Performance: README says "~4.3x-5.5x of official C Lua 5.5.0". `PERFORMANCE.md` shows ratio Blood/C of 4.26 to 5.45. **It is 4 to 5 times slower**, not faster. [read]
- Compare with first-party `pkg/lua` in `anomalyco/blood`: Lua 5.1, `caps: []`, zero FFI, zero `unsafe`, `Limits { max_steps, call depth, table count, tracked memory }`, `ErrorKind.Limit` cannot be caught by `pcall`, per-phase compile and run budgets, SipHash key option. [read] (`pkg/lua/README.md`) `pkg/lua` is the better sandbox. `bloodmoon` is the better Lua dialect. [read]
- Verdict: **ignore** for sandboxing. Use `pkg/lua` if Lua is needed.

## 7. Project 6: Wasm runtimes and engines

### 7.1 `ilyasakin/bloodywasm` (important)

- Same author as `bloodpdf`: `ilyasakin` (GitHub user since 2016, 103 repos, 42 followers). Created 2026-12-26. 30+ commits. 1 star. MIT. Blood 0.0.23. [read]
- `HANDOFF.md` is a "swarm handoff" prompt for AI agents. The project was built by an AI swarm under human direction. [read]
- What it is: Wasm 1.0 + bulk memory + v128 SIMD interpreter in pure Blood (`core/` and `wasm/` are `caps: []`), a virtual WASI preview 1 host (virtual file system, deterministic clock and random, stdio capture), a native CLI (`caps: [.Stdio, .Env, .Fs]`), a C ABI, and a zero-import Wasm build that can run Wasm inside Wasm. [read]
- Limits: `--fuel` or `maxSteps`, memory pages capped at `min(declared max, MAX_HOST_PAGES)`. [read] (`vm.blood`, `memory.blood`)
- Conformance claim: 18,367 of 18,367 assertions of `WebAssembly/spec` (w3c-1.0) pass. 492 text-format (WAT) cases skipped. CI runs `node parity/spec_runner.mjs --strict-wasm1 --parity --fail-on-error`. [read] (`ci.yml`, `spec_runner.mjs` exists) Not re-run by me.
- It also runs two large guests (a bash VM and a DOOM renderer) with byte-exact output against V8. [read] README; not re-run.
- Performance (author, Apple M3 Pro): `fib(28)`: V8 1.4 ms, wasmtime CLI 20.7 ms, bloodywasm native 278 ms, Wasm-in-Wasm 584 ms. So it is about **200x slower than V8** and 13x slower than wasmtime (which includes compile and start). [read] README table
- Security text: SECURITY.md says it is a sandbox with fuel and bounds checks and tells readers to "review upstream Blood security notes before deploying untrusted workloads in production". No threat model, no audit, no escape tests beyond the spec suite. [read]
- Relevance: the only Blood Wasm host that appears usable. It would let a pool run third-party Wasm plugins with a fuel budget. [inferred] It cannot run a browser. [read]
- Reuse: **dependency candidate** for the Wasm tier, only for small plugins. The speed rules out heavy compute.

`bloodywasm-optimizer`: a Wasm optimizer (claims 30.8x faster than Binaryen `wasm-opt -Oz`). Not a sandbox. Ignore. [read]

### 7.2 `yvescomputer/v8-blood`

V8 ported to Blood. 28 stars. README: "This is an experiment... It hasn't had a security review, so don't give it code you don't trust." About 157,000 lines. Claude wrote it in "about a day and a half" per the README. Needs x64 Linux. [read] Not a sandbox. Ignore.

### 7.3 `build-on-blood/blood-playground`

A JS WASI host that grants only `fd_write` and `proc_exit`. Every example module imports exactly those two. A verify script checks imports and output. [read] A small, clear example of "capability = list of imports". Pattern only.

## 8. Project 7: the PDF family

### 8.1 What each repository is

| Repo | Role | Evidence |
|---|---|---|
| `ilyasakin/bloodpdf` | HTML+CSS to PDF 1.7. Core `caps: []`. Wasm export-only. CLI with `.Stdio .Env .Fs .Clock` | [read] |
| `luisfelipeluis49/blood-pdf` | Same job. npm `@pdfs/blood-pdf` 0.2.13. More CSS. Memory cap. Fuzzer | [read] |
| `tedin7/blood-pdf-write` | Small PDF writer, `caps: []`. 14 files | [read] |
| `ikurotime/blood-pdf` | PDF **reader** and rasterizer for "PDF arena". Not HTML to PDF | [read] |

### 8.2 `ilyasakin/bloodpdf` v1.0.0

Release notes (full text, read via `gh api`): "0.9989 Mean SSIM (0.09 Mean MAE) across 28 real-world documents @ 150 DPI vs Headless Chrome 159 (80-130x faster)"; "100% Byte-for-Byte Determinism"; npm, NuGet, PyPI and a macOS ARM64 CLI. [read]

**The packages exist.** npm `bloodpdf` 1.0.0, PyPI `bloodpdf`, NuGet `BloodPdf` 1.0.0 all resolve. npm has 2 versions (`0.0.0-stage` stub and `1.0.0`), both published 2026-12-28. [read] (registry JSON) This **contradicts report 00**, which said no repository or package page was found.

**Zero-import claim: holds for the built npm artifact.** I parsed `bloodpdf.wasm` from the npm tarball: 968,550 bytes (matches README 968,550 B), **no import section**, 20 exports, 1 memory with **min 65 pages (4.06 MiB) and no maximum**. [read]
Build gate: `scripts/build.sh` runs `WebAssembly.Module.imports(mod).length === 0` and fails otherwise. CI repeats it. [read]
The caps check in CI is a regex on `package.blood` for `caps: []` and a regex for `unsafe`. [read] Wasm `ffi: Ffi { symbols }` lists exports, not imports. [read]
Caveat: "no imports" removes I/O. It does not limit CPU or memory. The memory has no declared maximum. Growth is limited only by the host. [read]

**How the 0.9989 SSIM was measured** [read] (`scripts/chrome-parity.mjs`, 2,441 lines):

- Chrome side: `Page.printToPDF` through CDP, `printBackground: true`, `preferCSSPageSize: true`.
- Both PDFs are rasterized with `pdftoppm` at 150 DPI.
- Metric: **windowed 8x8 SSIM on luminance**, averaged. Also MAE, RMSE and a pixel diff percentage.
- Corpus per script header: 23 cases (6 presets, 4 QA fixtures, 3 rich QA reports, 10 micro CSS tests). The 4 fixtures and 3 reports load from the author's local folder (`~/.gemini/.../scratch/...`) "when present". They are **not in the repository**. So the 28-case number cannot be reproduced from the repo. [read]
- The CI gate is loose: fail only if any case is below SSIM 0.75 or the mean is below 0.88. [read] (`--ci` branch)
- CI does **not** run the Chrome parity script. It runs `sdk/js/test.mjs` and `scripts/test-e2e.mjs`. [read]
- The cases are the author's own invoices and reports, tuned during development. SSIM on luminance over mostly white pages is high even for visible differences. [inferred]
- Conclusion: 0.9989 is a real measurement by the author on a non-public corpus. It is a **visual similarity score, not a conformance or word-position score**. "99.89% Chrome match" in the user's screenshot is a loose reading. [read]/[inferred]

**Other numbers:**

- "9 ms": README table, warm Wasm in Node on M3 Pro: invoice 14.1 ms, 4-page report 9.25 ms, 51-page stress test 163 ms. So 9 ms is the best row. [read]
- "A few MiB of RAM": the README says "In-process (~few MiB)" with no measurement. The same table shows **193.9 MiB peak RSS** for the native CLI. [read] Wasm initial memory is 4.06 MiB. Peak memory for large inputs is not given. [read]
- "80 to 130x faster than Chrome": not derivable from the README table. The table shows warm speedup 4.7x to 10.2x. Cold Chrome (830 ms) vs warm Wasm (14 ms) is about 59x to 90x. [read] Treat 80 to 130x as [unverified].
- "SSRF-impossible": true for the Wasm module as built (no imports). It does not stop CPU and memory abuse. There is no render budget in the engine. Python and .NET SDKs host the same Wasm in Wasmtime. A grep for `fuel`, `epoch`, `limit`, `Store` limits finds none. [read] So a hostile HTML document can loop or allocate until the host stops it. [inferred]
- What CSS it supports: HTML5 parser, cascade with `var()`, `calc()`, `@media print`, `@page` with margin boxes, flexbox, grid, tables with repeating `<thead>`, multicol, float, gradients, shadows, transforms, inline SVG, PNG, JPEG (data URI), TTF subsetting. No JS. No network. [read] README feature matrix
- Tests: Blood unit tests in `core/src/*_test.blood` (about 14,000 lines of test code), SDK and E2E scripts. I found no SSRF test (`169.254.169.254`, `file:///`) and no adversarial CPU or memory test in `test-e2e.mjs`. [read]
- Multi-language SDK design: **one Wasm artifact**. The npm SDK instantiates it with the platform WebAssembly. The PyPI and NuGet packages bundle the same `.wasm` and run it in **Wasmtime** (`wasmtime.Store`, no limits configured). Homebrew ships a native build. The README claims identical SHA-256 output in every target. A script compares CLI and Wasm hashes. Python and .NET parity is [unverified]. [read]
- Age: created 2026-12-28 00:48 UTC. v1.0.0 was published 31 seconds after the repository was created (the first push and the release are minutes apart). 12 commits. [read] "v1.0.0" is a label, not maturity.

### 8.3 `luisfelipeluis49/blood-pdf` (0.2.13)

- Author: GitHub user since 2018, 69 repos. Created 2026-12-23. 24 releases in 5 days. 13 stars. MIT. A DEV article describes a Rust to Blood rewrite. [read]
- The README says "The engine imports nothing". **The 0.2.13 npm Wasm has exactly 1 import: `env.bp_shape`.** Memory min 17 pages, no maximum. 401,868 bytes. Exports: `bp_render`, `mem_limit`, `mem_need`, `blood_alloc`, `blood_free`, `memory`. [read] (parsed from the npm tarball). The import is a shaping callback for the optional `harfbuzz` mode. It does no I/O. [inferred]
- Safety features: `maxMemoryBytes` option (default 96 MiB on Cloudflare Workers, unlimited elsewhere). On a trap or a limit hit, the instance is thrown away. A fuzzer (`test/fuzz.mjs`) renders random and damaged documents, images and fonts in worker threads. [read]
- Layout claim: "98% of words agree with Chromium on 46 real pages; 24 pages fully". [read] README; not re-run.
- A DEV post by the author says a hostile style sheet with 4,000 rules took **2,975 ms** in 0.1.0 and 55 ms in 0.2.0. So algorithmic DoS was real. [read] (DEV article) This is evidence that a PDF job needs a wall-clock kill, not only a memory cap.
- `net()` helper: loads URLs in host JS. The README warns it "can't see where a host name points", so name trusted hosts. This is the SSRF surface that moves to the host. [read]
- Verdict: **more complete than `bloodpdf`** on CSS and limits. Choose after a real comparison on your own documents. Report 00 should name both.

### 8.4 Tier meaning for a pool

A PDF job that needs no browser should not use a browser pool. [inferred] Both engines are good examples of tier "Wasm with zero or one pure import". The host owns CPU time, wall time and memory. Neither engine enforces CPU time itself. [read]

## 9. Project 8: other sandbox work in the Blood world

### 9.1 `jimnguyendev/cyclops` (most relevant to a browser pool)

- Author `jimnguyendev`: GitHub user since 2019, 5 repos, 1 follower. Created 2026-12-24. 13 releases (v0.10.0 on 2026-12-28). 4 stars. MIT. Blood 0.0.24. About 46,000 lines. [read]
- What it is: a headless browser for agents. Own HTML, CSS, layout, paint, HTTP, CDP, MCP. **V8 runs the scripts** (C++ library linked through a C shim). Up to v0.6.0 it had its own JS engine. [read] This means it is **not** a pure Blood engine any more. V8 and the C code are not covered by Blood's checks. [read] (docs/security.md)
- README warning: "a few days old, and nobody has audited it. Do not use it for accounts you care about." [read]
- **Self-applied OS fence** (`src/v8/fence.c`, 510 lines of C called from Blood through FFI) [read]:
  - Linux: `PR_SET_NO_NEW_PRIVS`; drop capabilities except two file overrides; **Landlock** ruleset (ABI 1 minimum, adds rights by ABI up to 6, including signal and abstract-socket scoping); **seccomp** filter with `TSYNC`: checks architecture, denies a list of calls (`execve`, `ptrace`, `mount`, `unshare`, `bpf`, `perf_event_open`, `userfaultfd`, `fork`, `socketpair`, SysV IPC, `kill` of other pids, ...), restricts `socket` families and `ioctl`, limits `openat` write flags; returns `ENOSYS` for `io_uring`, `clone3`, `openat2` so callers fall back to filterable calls.
  - macOS: Seatbelt profile.
  - Network stays open (a browser needs it). Optional `--block-private-networks` blocks LAN, localhost and cloud metadata even through a proxy.
  - Home dot-folders, `~/Library`, `/run/secrets`, `/etc/shadow` stay closed. `--files DIR` narrows reads to named folders.
- **Escape-probe tests exist** (`tools/sandbox.mjs`, 87 lines, in the CI list): the binary command `cyclops try` raises the fence and then tries about a dozen actions (read, write, start a program, talk to a socket file, empty or truncate a file, chmod, mark a file, signal another pid, fork, shared memory). The test asserts all fail. It also checks that **every thread** has `NoNewPrivs:1` and `Seccomp:2` in `/proc/<pid>/task/*/status`. [read] These are policy probes. They are not exploit code. [inferred] A second script `tools/hostile.mjs` loads pages that try to crash the browser (200,000 deep nesting and similar) and requires an answer or an error, never a crash or a hang. [read] The CI file lists both. [read] (`build.yml`) I did not see a run result.
- **Fails open.** "On Linux the part about files needs kernel 5.13 or newer with Landlock. Cyclops says so when a part is missing, and goes on." The C code returns a bitmask of what was applied. [read] A pool would need to refuse to start without the full fence. Blood issues #4292 and #9810 both ask for exactly that typed failure. [read]
- **Denylist, not allowlist** for syscalls. A new dangerous call that the author did not list is allowed. [read]
- Gaps stated by the author: all tabs share one process; a hole in V8 reaches every tab and the profile; nobody audited TLS; whoever reaches the DevTools port drives the browser; "A page can take 2 GB for its objects and 2 GB for its buffers"; after 32 tab crashes the process exits with 101. [read] There is **no cgroup, no rlimit and no per-page memory cap** beyond those internal caps. [read]
- Performance (author): "prints a small page in 23 ms where Chrome's headless shell takes 206". [read] README; not reproduced.
- Relevance: a self-contained **single-process** browser with an OS fence. It is a possible alternative to Blood Browser. A pool would still need one process per job for isolation, plus cgroup limits from outside. [inferred]
- Needs the C shim and `std.Unsafe` in `main`. It also applies Landlock "while there is one thread". That is a hard ordering rule for any Blood program that wants a self fence. [read] (`fence.c` comment)
- Reuse: **reference** for the fence design and the probe test. The C file could be a base for a local FFI package. Check the code for the exact seccomp list before copying. MIT.

### 9.2 `mikesoylu/bvisor`

- Author handle `mikesoylu` (GitHub user since 2013, 23 repos, 38 followers). Created 2026-12-25. About 108 commits in 3 days (from the API page count). 934 files, 606 Blood files. Pre-releases and `main` builds published within hours. 1 star. Blood 0.0.25. [read]
- **No LICENSE file.** GitHub shows no license. [read] Do not reuse until the author adds one.
- What it is: `runb`, an OCI-style runtime for Linux x86-64, "based on gVisor with a focus on performance". It is **not** a full userspace kernel. COMPATIBILITY.md says: "Isolation differs substantially from gVisor. Guest applications issue most operations directly to Linux." [read]
- Mechanisms (SECURITY.md, 774 lines) [read]:
  - user, mount, PID, net, IPC, UTS namespaces; `pivot_root` into a private root; read-only tmpfs for supervisor state;
  - Landlock (**ABI 5 or newer required, setup failure aborts launch**);
  - seccomp filters (explicit allowlist with selected argument checks) for the guest and separate filters for each helper worker;
  - a supervisor with `SYS_PTRACE` that stops and answers selected syscalls (the "systrap" backend, no KVM);
  - **cgroup v2 CPU, memory and PID controllers are required**. "Missing required controllers fail launch." Group OOM kill by default. Defaults: 4,096 tasks, three quarters of host memory;
  - network: private namespace, prohibit-routes for cloud metadata IPs, on Docker also private ranges, optional TUN relay in Blood;
  - a `bwrap` command subset (it can be called as `bwrap`).
- Host needs: Linux 6.11+, x86-64-v3 CPU, Landlock ABI 5+, unprivileged user namespaces, cgroup v2 delegation. Rootless is a design goal (systemd user manager). [read]
- Claims it is faster than gVisor `runsc` and runc for startup: 20.9 ms vs 51.4 and 47.8 for `/bin/true`; slower than runc on file and HTTP workloads. Medians of 30 runs on one host. [read] README; not reproduced.
- Honest limits in its own text: "shares the host kernel... experimental and unaudited. Use trusted bundles and keep hostile workloads behind a separate isolation boundary." Resource budgets "do not limit disk consumption, bandwidth, all kernel allocations". [read]
- Tests: 317 files in `tests/` (mostly Python integration tests), filter bytecode tests in `src/inspect.blood`. SECURITY.md: "A passing test or speed comparison cannot certify a security boundary." CI: one release workflow only. [read]
- Relevance: **the only project that combines userns, mount, Landlock, seccomp, cgroups and an egress policy in one rootless Linux runtime written in Blood.** A pool could spawn `runb do <cmd>` per job. [inferred] It says nothing about Chrome or any browser. `grep` for chrome, playwright, puppeteer, browser finds only "Chrome trace" profiling output. [read] It does not run on macOS. [read]
- Risks: no license, three days old, huge surface (55,000+ lines), one author.

### 9.3 `olostep-api/blood-sandbox`

- Author organisation: Olostep (a commercial scraping API). Created 2026-12-27. 10 stars. MIT. Blood 0.0.23. [read]
- What it is: `blood-sandbox` CLI. Each `run` boots a fresh Linux microVM with no network adapter and no shared host folders. Linux uses **Firecracker + jailer** with cgroup v2 CPU, memory and PID limits and separate unprivileged VMM user ids. macOS uses Apple Virtualization.framework (macOS 12+). [read]
- **Blood Browser runs inside the VM.** The host mediates HTTPS: it validates the DNS name, public IPv4, port 443, pins the validated IP, checks TLS against the name, limits redirects to 3, rejects headers and cookies from the guest, builds new GET requests for allowed CSS, JS, image and font URLs, and caps 160 assets, 4 MiB per asset, 20 MiB per page, 12 s per document. [read] (SECURITY.md)
- Crawl: up to 1,000 pages "across rotating VMs with up to eight tabs at once". "Tabs are not isolation boundaries. Treat the whole crawl as one trust domain." [read]
- Performance (author): "1,000 JavaScript-rendered pages in 4.47 s" on an M5 Pro with local fixtures and pacing off. "10 screenshots in 439 ms" with VM reuse. [read] README; not reproduced.
- Honest limits: "developer preview", "has not been independently assessed for hostile-code containment", "Do not run malware, arbitrary submissions from strangers or workloads from different tenants on a shared service". Scripts can leak data through allowed asset URLs ("A compromised guest could label any permitted GET as an asset"). The Linux lab needs "a dedicated disposable machine" and passwordless sudo. [read]
- Relevance: the closest match to the user's goal of "sandbox execution" for Blood Browser: **VM per worker, host-side network broker, no guest credentials**. The numbers show the VM cost is small for rotating workers. [inferred]
- Reuse: **reference** for the broker policy and VM rotation. Not a library.

### 9.4 `Deepam02/bloodvm`

- A virtual machine monitor in Blood. Reads Firecracker's API and config. Runs Linux guests on KVM (x86-64, arm64) and on macOS Apple silicon (Hypervisor.framework). Virtio block, net, vsock, entropy, balloon, pmem, memory hotplug. Full and diff snapshots, userfaultfd restore. Seccomp filters on by default and a jailer. [read]
- 51 stars, 2 days old, MIT. [read]
- `docs/status.md` gives "verified / built / missing" per row. Verified hosts: macOS Apple silicon; Linux arm64 KVM nested; Linux x86-64 AMD KVM in a VM. Not tested: bare metal, Intel. Missing: PCI, CPU templates, vhost-user, async block I/O. 17 of 312 API test requests differ from Firecracker. [read]
- README: "has not had a security audit. Don't run untrusted guests on it yet." CI runs on x86-64 KVM for every commit. [read]
- Relevance: a Blood-native microVM layer exists and runs on both Linux and macOS. It is not needed if Firecracker is used directly. [inferred]

### 9.5 `tonychang04/bloodbox`

- A server of "real Linux microVM" sandboxes with pause, resume, copy, allow-host lists and secret injection. Two implementations in one repo: `rust/` and `blood/`. Backends: Firecracker, and a Docker backend "only for code you trust". [read]
- Table of numbers is the same for Rust and Blood builds, except the **server's own memory: 15 to 20 MB (Rust) vs 85 to 100 MB (Blood)**, and idle sandbox memory 61 to 63 MB vs 68 to 69 MB. [read] README. That is a direct data point on Blood runtime overhead (author numbers).
- SECURITY.md: "AI tools reviewed it. No person has done a security review yet." [read]
- Reuse: reference for control plane features (snapshots, allowlists).

### 9.6 `s1mply-parad0x1cal/paradox-harness` (`pdxh`)

- A coding-agent harness. 2 stars, 24 commits, created 2026-12-25, MIT, Blood 0.0.25. [read]
- Every `shell_exec` runs in a fresh `pdxh __sandbox_init` process: user, mount, PID, net, IPC, UTS namespaces, `pivot_root`, read-only `/usr`, OverlayFS or `memfd` fallback, masks over `.git`, `.env*`, `.ssh`, `close_range(3, ~0U, 0)`, `PR_SET_PDEATHSIG(SIGKILL)`, monotonic `pidfd` deadline, `rlimit` profiles (`build` default, `strict`), and an **x86-64 seccomp allowlist** that blocks sockets, mount, namespace calls, `ptrace`, `ioctl`. [read] (README, SECURITY.md)
- It is done **from Blood through a local `ffi` declaration**: `package.blood` lists `unshare`, `fork`, `pidfd_open`, `pidfd_send_signal`, `setrlimit`, `prctl`, `mount`, `umount2`; `src/ffi/posix.blood` declares `setrlimit` and a syscall allowlist. [read]
- Threat model file exists (trusted: kernel, operator; untrusted: model output, repo contents). Honest note on Ubuntu 24.04 AppArmor user namespace restriction. `pdxh doctor` probes kernel support in under 50 ms. [read]
- Tests: `sandbox profiles enforce build vs strict rlimits` and others in `gate12_tests.blood`. I did not find adversarial escape programs. [read]
- Relevance: proof that **local FFI to `setrlimit`, `prctl`, `unshare`, `mount`, `pidfd_*` works from Blood** and that `PDEATHSIG` + `pidfd` deadlines are used for orphans. This resolves open question 8 in report 06. [read]

### 9.7 `anomalyco/casket` (first party)

- Blood org repo. 15 stars. Created 2026-12-14, last push 2026-12-26. 21 commits. **No license** shown by GitHub. Blood 0.0.23. [read]
- A "build action" launcher: read-only inputs, copy-on-start workspaces, named outputs moved out only on success, `network: off|host`. Linux: user, mount, net, UTS, IPC and PID namespaces with a dedicated PID 1. macOS: Apple's private sandbox profile API (`sandbox_init_with_parameters` through FFI). Windows: per-run AppContainer, staged copies and a kill-on-close Job Object. [read]
- README: "This is a prototype for isolating build dependencies, not a security boundary for hostile programs." "No ... CPU/time virtualization". "Child lifetime on macOS is cooperative ... A process that leaves the group may outlive the run." [read]
- No seccomp, no rlimit, no cgroup in the source (`grep` finds only the Darwin sandbox call). [read]
- Relevance: the only cross-OS launcher in Blood, from the Blood authors. It states the macOS orphan gap. [read]

### 9.8 `adonm/vixen`

- A browser written in Blood. 5 stars, created 2026-12-22, 88 commits (API page count), Apache-2.0, Blood 0.0.25. [read]
- Architecture: three binaries. `vixen-net` (only one with network). `vixen-tab` (one process per origin, **`caps: [.Stdio]` only**). `vixen` (UI and supervisor). JSON IPC over pipes. [read]
- Claim: "the compiler proves untrusted web content cannot open sockets, read files, spawn processes". That is the Blood `caps` check applied to `vixen-tab`. It is only as strong as Blood's checker and `std`. [read]/[inferred]
- Its `pkg/browser_ipc/sandbox.blood` (922 lines, `caps: []`) is "Kernel-Sealed Per-Document Process Sandbox Policy": Landlock access bit masks and a **seccomp-BPF program builder**. It is a **policy builder only**. I grepped the repository for `restrict_self`, `PR_SET_SECCOMP`, `SYS_seccomp`, `landlock_restrict` and found **no call site outside tests**. The README counts "Kernel Sandbox & SHM IPC" inside its 433/433 conformance score. So that score measures builder unit tests, not an applied sandbox. [read]
- Relevance: a different way to get "process per origin": caps at compile time, OS fence still to add. [inferred]

### 9.9 Smaller items

| Project | What it is | Note |
|---|---|---|
| `KAIA-SYSTEMS/clot` | Daemonless Docker/Podman replacement. userns + cgroups v2 + `pasta`. Needs `newuidmap` | "Unaudited, made purely for fun and tests." 9.4 ms `run --rm alpine true` vs Docker 192 ms (author). [read] |
| `anomalyco/bpack` | OCI image builder with namespaces for `RUN`. `lib/oci` is `caps: []` | "Use a single-threaded, fork-capable Linux host." [read] Evidence that fork-based Blood code has a threading limit |
| `blood-stack/bring` | Agent orchestrator. Each turn in `bwrap`, append-only event log | Shows `bwrap`-per-job in Blood. Event log = durable state. [read] README |
| `smol-machines/smol-blood` | Client for smol machines (cloud API or local engine over FFI) | A control-plane client only. [read] |
| `ilyasakin/bloodkit` | Virtual bash and in-memory VFS, `caps: []`, zero-import Wasm | "371/371 GNU parity" claim. Same author as `bloodpdf`. [read] README |
| `arm00pv/cagemcp` | MCP rule filter and secret redactor | A rules engine. Not an OS boundary. [read] |
| `hashgraph-online/blood-scanner` | Scanner for Blood projects. Finds committed secrets, native code, `allow_ffi` | Useful for checking dependencies of a pool. Apache-2.0, 73 stars. [read] |
| `lestercrafton/blood-preflight` | `package.blood` capability auditor | Not examined in depth. [unverified] |
| `eznix86/undermind` | Procfile and cron runner. Forwards signals, reaps zombies as PID 1 | A supervisor in Blood. [read] README |
| `maria-rcks/bsys` | Init system that reads systemd units, supervises services | [read] list entry only; code not examined |
| `undetectedlabs/blood-browser-stealth` | Fork of Blood Browser with a Chrome 159 identity | Anti-bot work. README claims 69.0 vs 34.2 on its own benchmark. Not examined. [read] README lead |
| `blood-grimoire/grimoire` | Registry of capability-limited tools for XRPL agents | Status "CAST, not qualified". Not examined further. [read] |

## 10. First-party issue tracker: what changed

Report 03 listed #8042, #10134, #4292, #6167, #2294. State on 2026-12-28:

| Issue | Opened | State | Comments | What changed |
|---|---|---|---|---|
| #2294 group signal without `.Ffi` | 2026-12-23 | open | 1 (a user adds a "detach then stop later" case, asks for `Process.kill_group`) | One more user case. No maintainer reply |
| #8042 extra fds, join process group | 2026-12-26 | open | 0 | Referenced by a PR **#10049 titled "Withdrawn"**, closed 2026-12-28. Referenced by #10136 and #10564 |
| #4292 spawn-time OS sandbox policy | 2026-12-24 | open | 0 | Referenced by #9810 and by #10136 |
| #6167 Linux primitives (PDEATHSIG etc.) | 2026-12-25 | open | 0 | Referenced by #10134, #10136, #10563, #10564 |
| #10134 rlimits before exec | 2026-12-28 | open | 0 | Referenced by #10136, #10564 |

New related issues since report 03:

- **#9810** (2026-12-27, open, 0 comments): "Enforce a program's caps with an OS sandbox on its own process, covering native code". It asks for `blood build --enforce-caps` with Landlock and seccomp on Linux, a sandbox profile on macOS, and a typed failure if a restriction cannot apply. [read] This describes what Cyclops does by hand.
- **#10136** (2026-12-28, open): "Gaps in running a long-lived server entirely in Blood". Item 4: sandbox child processes with control over resources, descriptors and process groups (#10134 #4292 #2294 #8042 #6167). Item 1: "integer overflow in a `fork` exits the process with status 101, taking unrelated requests down". Item 8: host Wasm modules (#2907 #2909 #10132). [read]
- **#10564** (2026-12-28): `setuid`, `setgid`, `chroot`, `umask` primitives. #2907, #2909, #10132 (host Wasm, WASI p1, components): all open, 0 comments. #3253 "Embeddable Blood for scripting": open. [read]
- **No maintainer has commented on any of these.** The tracker shows demand from many users, not a plan. [read]
- Blood's `std` still has no first-party Wasm host and no spawn-time sandbox. Every project in section 9 works around it with a local C file or FFI declaration. [read]

## 11. (a) Sandbox tiers observed in the Blood world

| Tier | Mechanism | Best existing example | What it can sandbox | What it cannot | Maturity |
|---|---|---|---|---|---|
| T0 Compile-time caps | `caps: []`, no `unsafe`, no `allow_ffi` | `bloodpdf`, `pkg/lua`, `vixen-tab` | Pure Blood code. Removes I/O from that package | Native code. CPU and memory. Checker bugs. Blood says it "still accepts some unsafe programs" | Language feature. Checker has known gaps. CI proofs are regex on `package.blood` |
| T1 In-process interpreter with budgets | Steps, memory, depth in the VM | JS: `bloodjs`. Lua: `pkg/lua` (first party). Wasm: `bloodywasm` | Pure compute written in JS, Lua or Wasm. Host calls you register | Native code, browsers. Wall time (steps are not time). A bug that traps the process kills the host (#10136) | Days old. Unaudited. `bloodjs` has the most tests. `pkg/lua` is the only first-party one |
| T2 Wasm module compiled from Blood, run by another host | Zero or few imports. Host (V8, Wasmtime, Workers) bounds memory and time | `bloodpdf`, `blood-pdf`, `bloodkit` | One job type each (PDF, bash VFS). SSRF and file access impossible by construction | CPU abuse (no engine budget). Needs a host runtime with limits. Not a browser | Packages published. Imports verified by me for two artifacts. Memory has no max in both |
| T3 OS wrapper around a native binary | namespaces, bwrap or own `unshare`, seccomp, Landlock, rlimit | Wrapper: `blood-browser-sandbox`. Self fence: `cyclops`, `pdxh` | Browsers, scripts, arbitrary Linux binaries (shared kernel) | Kernel exploits. macOS (only `casket`, `cyclops` Seatbelt). Memory per tree (no cgroup in most) | Prototype. `cyclops` has the best probe tests. All unaudited |
| T4 Supervisor with syscall interception | seccomp + ptrace or user notify, Landlock, cgroups required | `bvisor` | Docker images and Linux workloads, with egress policy | macOS. Hostile tenants (shares host kernel). Unlicensed | Prototype. Large (55,000+ lines). 3 days old |
| T5 MicroVM and VMM | Firecracker, KVM, Hypervisor.framework | `olostep-api/blood-sandbox` (browser in VM). `bloodvm` (VMM). `bloodbox` (server) | Anything including a browser. Own kernel per job | Cost. Needs KVM or macOS VM entitlement. The host network broker is the new attack surface | Developer preview. All say "not for hostile code" or "not audited" |
| T6 Process split by caps | One process per origin, caps `[.Stdio]` | `vixen` | Untrusted renderers | The OS fence is not applied (policy builder unused) | Prototype |

Observation: nobody has combined T3 or T4 with T5 on one control plane, and nobody has a pool around any tier. [inferred]

## 12. (b) Threat-model gap list

These gaps are true for **all or most** of the projects above.

1. **No independent audit anywhere.** Every README states this, or avoids a security claim. [read]
2. **Blood checker and `std` are the base of tiers T0 to T2.** Blood says the ownership checker accepts some unsafe programs. A Blood-written sandbox is only as safe as that checker. [read]
3. **A trap kills the process.** Integer overflow in a `fork` exits with 101 (#10136 item 1). `blood-wasm` audits for this ("never trap the host") and found two such bugs in its own code. `cyclops` ends the browser after 32 tab crashes with exit 101. [read] No project isolates traps per job without a child process. [inferred]
4. **Steps are not time.** `bloodjs` says so. `blood-wasm` says fuel is not wall time. No tier-1 or tier-2 project has preemption. Single-threaded Wasm cannot be stopped by a timer. [read]
5. **Memory limits are partial.** `bloodjs` does not count the parse tree. Both PDF Wasm modules have no memory maximum. `bloodpdf` has no cap in its SDKs. `bloodmoon` has none. [read]
6. **Native binary tiers lack per-tree memory and pid limits** unless they use cgroups. `blood-browser-sandbox`, `cyclops`, `casket`, `pdxh` (rlimit per process only) have none. Only `bvisor` (required) and `olostep` (VM and cgroup) enforce a tree limit. [read]
7. **`RLIMIT_AS` conflicts with Chrome.** The wrapper uses it because Blood Browser tolerates it. A Chrome pool needs cgroups. [read]/[inferred]
8. **Fail-open versus fail-closed differs.** `cyclops` continues without Landlock or seccomp (says so on stderr). `bvisor` aborts. `casket` says "no fallback to a host process". `blood-browser-sandbox` fails if `bwrap` fails. A pool needs fail-closed plus a typed report of what was applied (#9810 and #4292 ask for this). [read]
9. **Syscall filters: denylist versus allowlist.** `cyclops` uses a denylist. `pdxh`, `bvisor` use allowlists. `blood-browser-sandbox` uses none. [read]
10. **Egress control is by proxy or host broker only.** Allowed hosts can still carry stolen data. Domain fronting and SNI are not addressed. `olostep` admits "a compromised guest could label any permitted GET as an asset". [read]
11. **TLS inside the browser is unaudited** in Blood Browser, Cyclops and Vixen. [read]
12. **macOS is thin.** Only `casket` (Seatbelt, cooperative child lifetime), `cyclops` (Seatbelt) and VM tiers (Virtualization.framework, Hypervisor.framework) cover it. No cgroup equivalent. [read]
13. **Ubuntu 24.04 AppArmor blocks unprivileged user namespaces.** `bwrap`, `pdxh` and `bvisor` need a profile or a sysctl. [read] (06 section 1.4; `pdxh` README)
14. **Orphans after `kill -9` are handled only by `--die-with-parent` (`PDEATHSIG`) in `blood-browser-sandbox`, `PDEATHSIG` plus pidfd deadline in `pdxh`, and VM/cgroup teardown in the VM and `bvisor` tiers.** `casket` says macOS is cooperative. [read] Not tested by me.
15. **No project records per-job resource use** (RSS, PSS, cgroup peak) for a scheduler. `bvisor` exports metrics. [read]
16. **Adversarial testing is policy probes, not exploits.** `cyclops try`, `pdxh` profile tests and the `blood-browser-sandbox` mock-binary test show the policy is installed. None runs a real sandbox-escape exploit or a real CVE reproduction. [read]
17. **Side channels and Spectre are out of scope everywhere.** [read]
18. **Supply chain.** Every project is AI-assisted and young. `blood-scanner` exists. Blood packages are tied to a compiler tag, so a pool would pin one. [read]
19. **Licenses.** No license: `bvisor`, `casket`, `bloodmoon`. [read] Treat as not reusable.
20. **Fork inside a multi-threaded Blood process.** `cyclops` applies Landlock only while single-threaded. `bpack` says to use "a single-threaded, fork-capable Linux host". [read] This answers an open question in report 03 section "Unverified": fork from Blood is constrained, and projects handle it by re-exec of themselves (`pdxh __sandbox_init`, `casket` helper, `bpack` worker). [read]

## 13. (c) Contradictions with earlier reports

Each item names the earlier claim and what I found.

| # | Earlier claim | Where | What I found |
|---|---|---|---|
| 1 | "No sandbox exists anywhere in this space." "Blood Browser, all three bloodwright repos, BullMQ and Crawlee state or show no real isolation." | 00 section 2 item 4 | **False for the Blood world.** At least 8 projects apply OS or VM isolation: `blood-browser-sandbox`, `cyclops`, `bvisor`, `pdxh`, `casket`, `olostep/blood-sandbox`, `bloodvm`, `bloodbox`. Blood Browser itself still says workers are not a sandbox. That part holds. |
| 2 | "A wider search found nothing" / "No sandbox exists in the Blood world" (as given in the task) | 00, 06 | Same as item 1. Several are days old and unaudited. "Exists" is true, "mature" is false. |
| 3 | "`std.sys` gaps: no extra fds, no rlimits at spawn, no `PDEATHSIG`, no seccomp, no cgroup writes. Open Blood issues ask for them" | 00 section 3; 03 | Still true for `std.sys`. But **local `ffi` declarations work**: `pdxh` lists `setrlimit`, `prctl`, `unshare`, `mount`, `pidfd_*`; `bvisor` lists `syscall`, `prctl`, `setns`, `unshare`, `mount`, `setrlimit`, `process_vm_*`; `cyclops` uses a C file for Landlock and seccomp; `casket` calls `sandbox_init_with_parameters`. Open question "Whether `ProcSys` works with a local `ffi` declaration" and "FFI test" (00 section 7, 06 item 8) is answered by existence proofs. I did not run any of them. |
| 4 | "WASM is no route to a browser pool" | 00 section 3 | Still true for a browser compiled to Wasm. But Wasm is a real route for **non-browser jobs** (PDF, JS plugins, Wasm plugins, bash VFS), and a Blood-written Wasm host now exists (`bloodywasm`). Report 00 and 06 treat Wasm only as a tier for pure compute, which is correct. The nuance is that two usable job engines exist. |
| 5 | "`bloodpdf` ... No repository or package page was found by web search. Treat every number as an unchecked claim." | 00 section 2 | Repository, npm, PyPI, NuGet and Homebrew tap exist. I verified the Wasm size (968,550 bytes) and 0 imports from the npm artifact. 9 ms, 99.89% and "few MiB RAM" are **partly supported, partly not** (section 8.2). A second, larger engine (`luisfelipeluis49/blood-pdf`) exists. |
| 6 | "Blood's compiler gives one real boundary: `caps: []`." | 00 section 2 item 6 | Still true, but more projects rely on it: `bloodpdf`, `vixen-tab`, `bloodywasm`, `pkg/lua`. All inherit the checker gaps. Blood SECURITY.md adds a new fact: downloaded packages cannot use `std.Unsafe` even with `allow_ffi`. [read] |
| 7 | "Nothing in the Blood world has a durable queue, a workflow engine or a supervisor." | 00 section 2 item 3; 03 | **Contradicted** by repositories listed in the awesome lists: `temporal-blood`, `restate-sdk-blood`, `chibitempo` (durable TypeScript workflows), `Vein` (Inngest-compatible workflow engine), `agent-fx-blood`, `bloody-agents`, `bloodgraph`, `dracula`, `notationlabs/durable`, `BLADE` (Durable Objects runtime), `undermind` (supervisor, PID 1 reaper), `bsys` (init system). I did not read any of them. [unverified] Report 05 and 03 need a follow-up review. |
| 8 | "`bubblewrap`... no data on Chrome or Blood Browser under bwrap" | 06 open question 4 | Blood Browser under bwrap now has a worked example (`blood-browser-sandbox`) with one author's timing (1.16 s to 3.84 s end to end). Chrome under bwrap: still no data found. |
| 9 | "`defer` leaves 9 to 10 Chromes after trap or `kill -9`. The `/bin/sh` pipe-EOF watchdog leaves 0." | 00 section 2 item 5 | Not contradicted. New mechanisms exist in Blood code: `bwrap --die-with-parent`, `PDEATHSIG` + `pidfd` deadline in `pdxh`, VM or cgroup teardown. None was tested by me. |
| 10 | "Blood Browser applies only `NO_NEW_PRIVS`, core-dump off and `RLIMIT_DATA`." | 00 section 2 item 4 | Not contradicted. Current Blood Browser SECURITY.md is unchanged in meaning. Its repository mentions no Landlock or seccomp. [read] `blood-browser-stealth` is a fork with identity changes. |
| 11 | "Issue #4292 asks for a spawn-time sandbox policy. Open, no comments." | 03 | Still open. New: #9810 asks for the same for the program's own process. #10136 and #10049 ("Withdrawn") link them. Still no maintainer reply. |
| 12 | "`pkg/pty` is the only package that forks and execs with its own C file." | 03 | No longer true. `cyclops` (C fence and C helpers), `bvisor` (direct `fork`/`execve` FFI), `pdxh`, `bpack` and `casket` also do. [read] |
| 13 | "Blood Lua is early and the interpreter in Blood is the only interpreter sandbox." | 06 section 6 | Also `bloodjs` (JS, 27 stars), `bloodmoon` (Lua 5.5, no budgets), `bloodywasm`, `blood-wasm`. |
| 14 | In the brief for this task: NeOMakinG project has "capability grants, fuel limits, deterministic replay, CLI, C ABI, MCP". | task brief | **Not in code.** Planned in an ADR. Fuel, memory and output limits exist in code. The repo is archived. Section 3. |
| 15 | In the brief: `julionav/bloodjs`. | task brief | Repository is `bona-sh/bloodjs`. The old name redirects. |
| 16 | In the brief: `selvan/blood_moon`. | task brief | Renamed `selvan/bloodmoon`. No license. |

## 14. Relevance and reuse summary for a future pool

This list is not a design. It records what each project could offer.

| Need | Best existing material | Reuse type |
|---|---|---|
| Run Blood Browser (or Chrome) behind an OS boundary on Linux today | `blood-browser-sandbox` flag set and proxy rules; `cyclops` fence C code; `pdxh` FFI and seccomp builder | reference, copy ideas |
| Per-job resource tree limits on Linux | `bvisor` cgroup code (required controllers, group OOM); `olostep` cgroup + jailer use | reference |
| Strongest boundary, Linux and macOS | `olostep-api/blood-sandbox` (VM, host broker); `bloodvm` | reference or run Firecracker directly |
| Run tenant JS with a budget and durable pause | `bloodjs` | dependency candidate after own tests |
| Run Wasm plugins with fuel | `bloodywasm` | dependency candidate for small plugins |
| Pure-compute jobs that need no browser (PDF) | `luisfelipeluis49/blood-pdf`, `ilyasakin/bloodpdf` | job type, host sets limits |
| Detect orphans and kill trees | `pdxh` (PDEATHSIG + pidfd), `bwrap --die-with-parent` | reference |
| Cross-OS spawn with a profile | `casket` (no license) | reference only |
| Audit dependencies of the pool | `blood-scanner` | tool |

Items that remain **unknown** after this study (carry them into the study plan):

- Whether any of the OS wrappers can run Chrome or Blood Browser at pool speed. I did not run them.
- Whether `cyclops`'s seccomp denylist is complete. I read the list. I did not test it.
- Whether `bvisor` runs Chrome. The docs never mention it.
- Whether `blood-browser-sandbox` works on the user's kernel. Needs a test.
- Whether the "durable workflow" repositories in section 13 item 7 meet the user's need.
- Real performance of any tier. All numbers here are author numbers.

## 15. Sources

Repositories read (clones in `scratchpad/repos4/`): `moka-qiita/blood-browser-sandbox`, `NeOMakinG/blood-sandbox`, `0xZKnw/blood-wasm`, `bona-sh/bloodjs`, `selvan/bloodmoon`, `ilyasakin/bloodpdf`, `ilyasakin/bloodywasm`, `ilyasakin/bloodywasm-optimizer`, `ilyasakin/bloodkit`, `luisfelipeluis49/blood-pdf`, `tedin7/blood-pdf-write`, `ikurotime/blood-pdf`, `yvescomputer/v8-blood`, `build-on-blood/blood-playground`, `jimnguyendev/cyclops`, `mikesoylu/bvisor`, `olostep-api/blood-sandbox`, `Deepam02/bloodvm`, `tonychang04/bloodbox`, `s1mply-parad0x1cal/paradox-harness`, `anomalyco/casket`, `anomalyco/bpack`, `adonm/vixen`, `arm00pv/cagemcp`, `hashgraph-online/blood-scanner`, `smol-machines/smol-blood`, `blood-stack/bring`, `KAIA-SYSTEMS/clot`, `lestercrafton/blood-preflight`, `context-dot-dev/blood-browser`, `undetectedlabs/blood-browser-stealth`, `eznix86/undermind`, `blood-grimoire/grimoire`.

Other:

- Blood issues #8042, #10134, #4292, #6167, #2294, #9810, #10136, #10564, #2907, #2909, #10132, #3253 and PR #10049 (not readable): `https://github.com/anomalyco/blood/issues/<n>`
- `https://github.com/anomalyco/blood/blob/dev/.github/SECURITY.md` and `pkg/lua/README.md`
- npm: `https://registry.npmjs.org/bloodpdf`, `https://registry.npmjs.org/@pdfs%2fblood-pdf`; PyPI `bloodpdf`; NuGet `bloodpdf`
- `https://dev.to/luisfelipeluis49/two-thirds-of-my-rust-pdf-library-was-c-so-i-started-over-in-blood-79m`
- Release notes: `https://github.com/ilyasakin/bloodpdf/releases/tag/v1.0.0`
- Directories: `https://awesome-blood.pages.dev/`, `https://madewithblood.com`, `https://buildwithblood.com`, `hashgraph-online/awesome-blood`, `neiii/awesome-blood`, `ExtraBinoss/awesome-blood`, `yanstd888/awesome-blood-agents`
