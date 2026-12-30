# Security model

Blood Pool runs adapter code it does not have to trust. This document says what the sandbox isolates,
what it does not, and which parts the operator must handle. It describes `src/sandbox`,
`src/control` and `src/effects`. [adapters.md](adapters.md) covers the same interfaces from the
adapter author's side.

**Linux.** On the reference host, workers isolate host processes with a private PID namespace and an empty `/proc`. The kernel is shared and there is no syscall filter. Keep mutually hostile tenants on separately reviewed infrastructure.

**Olostep.** This opt-in mode uses a separate Linux guest for each reviewed offline command. It provides no host mounts, SDK sockets or network access. Its fixed guest configuration differs from cgroups. See [the offline contract](adapters.md#offline-vm-commands). Do not treat the upstream developer preview as a hostile-code service.

**Node SDK.** Handler files and their import graph are trusted deployment inputs. The worker bundles them on the host, then executes the bundle in the adapter sandbox. Chromium runs separately on the host with its own native sandbox. Browser sessions are per attempt. The adapter cgroup does not account for Chromium. Apply separate limits and outbound network controls to browser worker hosts. See [browser boundaries](node.md#browser-boundaries).

**Native Playwright.** Only enable `mode: 'playwright', trusted: true` on a dedicated queue for trusted job authors and controlled inputs. The Node handler stays inside bubblewrap. The browser runs outside it with the network and filesystem capabilities of the worker host. Treat its automation channel as privileged. The worker starts a loopback Playwright server and relays the connection over an attempt-specific Unix socket. Direct browser actions do not pass through the SDK egress proxy, effect engine or per-command lease checks. The worker closes the browser on detected lease loss and cleanup. Already issued actions can still finish. Apply independent firewall, credential and resource boundaries. The adapter cgroup does not limit the browser. See [native Playwright](node.md#native-playwright).

**Live Chromium sessions.** The optional [browser host](node.md#live-chromium-handoff) owns the browser beyond an attempt. The private socket and the host's loopback debugging endpoint are privileged. Use a dedicated trusted service account and a secure private tunnel. The database authorizes controller leases, not individual browser actions. Closing a connection cannot undo an already issued action or stop page timers. Isolate browser hosts from sensitive infrastructure and protect temporary browser profiles.

**Checkpoint failover.** Only opt in for replay-safe jobs. A fresh host can receive the next generation before the old machine is known to be powered off. Database fencing protects job state only. Application checkpoints are visible to database and operator API users. Keep credentials and session cookies out of job data and step outputs. For VM recovery fence the source independently before resuming a replica, and protect RAM copies as secrets.

## Who is trusted with what

| Party | Trusted to |
| --- | --- |
| Operator | Everything: manifests, destination drivers, the degraded-isolation opt-in, effect decisions |
| Runtime process | Hold the database connection and destination credentials, own the job, send effects, make HTTP requests for adapters |
| `trusted` adapter | Not be hostile. It gets the same sandbox, but may run where some boundaries are missing |
| `untrusted` adapter | Nothing beyond its own job. Its output, payload handling and requests may be malicious |
| Destination | Tell the truth about what it applied |

A manifest is configuration written by the operator. An untrusted party must not be able to supply or
change one: it chooses the program, the limits, the egress list and the trust level.

## What this host provides

The sandbox measures its boundaries by running trial sandboxes and a trial systemd scope. This is the
report from the reference host (kernel 6.18.60, systemd 257, bubblewrap 0.12.0, Node 22.23.5). After
`npm run build`:

```
node --input-type=module -e "const m = await import('./dist/sandbox/index.js'); console.log(JSON.stringify(await m.createSandbox().probe(), null, 2))"
```

```json
{
  "filesystem": true,
  "pid": true,
  "network": true,
  "egress_allowlist": true,
  "cgroup_cpu": true,
  "cgroup_memory": true,
  "cgroup_pids": true,
  "detail": {
    "filesystem": "read-only root, private /tmp, writable /work only",
    "pid": "private pid namespace with empty read-only /proc (fresh procfs unavailable)",
    "procfs": "empty",
    "network": "private network namespace; host TCP port unreachable",
    "egress_allowlist": "egress proxy reachable over a unix socket and denies unlisted hosts",
    "cgroup_cpu": "CPUQuota applied in a systemd user scope",
    "cgroup_memory": "MemoryMax and MemorySwapMax=0 applied in a systemd user scope",
    "cgroup_pids": "TasksMax applied in a systemd user scope",
    "pid_namespace": "available"
  }
}
```

The Linux probe checks whether a process in the private PID namespace can see or signal the host process. It also checks the filesystem mounted at `/proc`. A host where a fresh mount is denied can satisfy the PID boundary with an empty directory. A missing PID namespace still fails the strict check. The internal diagnostics inspect the host mount table only in fixed probe programs.

## What trust requires

| Boundary | `trusted` | `untrusted` |
| --- | --- | --- |
| `filesystem` | required | required |
| `cgroup_memory` | required | required |
| `network` | | required |
| `egress_allowlist` | | required |
| `cgroup_pids` | | required |
| `pid` | | required, unless `allowDegradedIsolation` is set |
| `cgroup_cpu` | | |

If a required boundary is missing, `launch` rejects with `IsolationUnavailableError`, whose `missing`
array names it, and the adapter does not start. The launcher also reads the limits back from the
kernel before it lets the adapter run, and refuses if they were not applied.

There is no need to waive a boundary on hosts where the empty procfs mode passes the probe. Keep `BP_ALLOW_DEGRADED_ISOLATION` off. On a host without PID isolation this legacy override explicitly accepts weaker protection.

Boundaries that are not required are applied when the host has them and **skipped without an error
when it does not**:

- A `trusted` adapter on a host without `network` runs in the host's network and can connect anywhere,
  whatever its `egress` list says.
- On a host without `cgroup_cpu`, no adapter has a CPU limit, trusted or not.

## What is isolated

| Resource | Protection |
| --- | --- |
| Files | The adapter sees `/usr`, `/bin`, `/sbin`, `/lib`, `/lib64`, `/etc`, `/dev`, `/proc`, its bound code and its sockets. All of these except `/dev` are mounted read-only. `/dev` is a private one created by bubblewrap, which the launcher does not make read-only. The adapter can write to `/work` and to a private `/tmp`. |
| Network | A private namespace with only a loopback interface. A direct connection to a host port gets `ECONNREFUSED`, and to an internet address `ENETUNREACH`. |
| Host signals | Host process ids do not resolve in the pid namespace. |
| Environment | Cleared. The runtime's variables, including `DATABASE_URL`, are not passed on. |
| Privileges | No capabilities and `no_new_privs`. The adapter sees itself as uid 65534. |
| Memory | `MemoryMax` with swap disabled. |
| Processes and threads | `TasksMax`. |
| CPU | `CPUQuota`. |
| Lifetime | The runtime enforces the timeout. When the main process exits, anything left in the scope is killed; when the launcher dies, the whole scope is killed. |

## What is not isolated

### Process visibility

The launcher never mounts host procfs into a job. On platforms without a private PID namespace the legacy degraded mode can still expose host process IDs to system calls. Never rely on process IDs as authorization. Keep secrets out of arguments, even with PID isolation.

### The kernel is shared

There is no seccomp filter, and an adapter can create its own user namespaces. A kernel vulnerability
is therefore reachable from the sandbox. If you run code from parties who may attack each other, put
each in its own virtual machine or host.

### Other gaps

- **`/etc` is readable.** The adapter runs with the host identity of the user running Blood Pool, so
  it can read any file in `/etc` that this user can. Do not keep that user's secrets there.
- **Disk space is not limited.** An adapter can fill the filesystem holding its work directory,
  including through stdout and stderr. `/tmp` is in memory and counts towards the memory limit.
- **The work directory is hostile output.** It can contain symbolic links, misleading file names and
  forged log files. The launcher refuses to open an output file through a link; your own tools must be
  equally careful.
- **Isolation between attempts depends on the caller.** The sandbox uses the work directory it is
  given. Reusing one exposes an earlier attempt's files.

## Manifest fields that carry security

| Field | Why it matters |
| --- | --- |
| `trust` | Decides which boundaries are mandatory. Marking unknown code `trusted` lets it run without network isolation on a host that lacks it. |
| `egress` | The complete list of hosts the adapter can reach. Data can be sent to any of them. |
| `command` | Runs exactly as written. Everything in it is visible to other processes. |
| `resources.memory_bytes`, `pids`, `cpu_ms` | Limit what one adapter can take from the host. The defaults are 512 MiB, 256 tasks and one core. |
| `resources.timeout_ms`, `stop` | Limit how long it runs, and how long it may ignore `SIGTERM`. |
| `destinations` | **Not a security control in these packages.** See [Effects](#effects). |

Unknown manifest fields are ignored rather than rejected, so check the spelling of optional limits.

The sandbox's `readOnlyBinds` option matters as much as the manifest: everything listed there is
readable by the adapter.

## The egress proxy

An isolated adapter's only network path is a unix socket to a proxy in the runtime. By default
`launch` starts one proxy per adapter from the manifest's `egress` list. For each request, the proxy:

1. Accepts only `http` and `https`, without credentials in the URL.
2. Denies a host that is not on the list.
3. Resolves the name and denies the request if **any** address is private, loopback, link-local or
   otherwise not public, unless that address has its own IP or range entry. This covers cloud metadata
   addresses such as `169.254.169.254`.
4. Connects to the address it checked, so a second DNS answer cannot redirect it.
5. Returns redirects without following them. Following one is a new request with a new check.
6. Limits the response to 10 MiB, the request to 4 MiB and the time to 30 seconds by default.

**A denial is a typed error, never a silent failure.** The adapter gets
`{ "ok": false, "error": { "code": "denied", "message": … } }`, which the SDK throws as an
`EgressError` with `code: 'denied'`.

Every request, allowed or not, is passed to the `onEgressRequest` hook with its method, host, address,
outcome, status and size. The URL is reported without its query string, which often holds secrets. The
proxy stores nothing itself: **without a hook there is no record.** If the hook fails, the adapter gets
`internal`, although the request may already have been sent.

The proxy does not restrict:

- **Ports and paths.** An allowed host is allowed on every port and path.
- **Methods.** `POST`, `PUT` and `DELETE` are forwarded, so an allowlisted host can be changed as well
  as read.
- **Content.** Bodies and headers are not inspected, so any allowlisted host is a way to send data out.
- **Concurrency per adapter.** The limit of 16 requests applies to each connection to the proxy, and
  an adapter can open many connections.

Keep the list short, prefer exact names to wildcards, and use `[]` when an adapter only needs effects.
The egress list does not apply to destination drivers, which run in the runtime.

## The control socket

The control socket belongs to one attempt. Requests carry no job id or generation: whoever creates the
server binds it to a claim, and ownership is checked in the database on every write.

| The adapter can | The adapter cannot |
| --- | --- |
| Start and complete steps of its own job | Name, read or change another job through a request |
| Request an effect | Complete, fail, release or cancel the job |
| Record an artifact reference | Resolve a held effect or read stored credentials |
| Send progress and log messages | Extend its lease or change its limits |

There is no other method; an unknown one gets `bad_request`. An attempt that has lost its job gets
`fenced_out` and its writes are rejected. The SDK then blocks its own further calls, but this is only a
convenience: a hostile adapter can ignore the SDK, and the database check is what protects the job.

Limits to know about:

- **Access to the socket is the only authentication.** Any process that can open it acts as that
  attempt. Create it in a directory only the runtime's user can enter.
- **A request line may not exceed 1 MiB.** A longer line is answered with `bad_request` under id `0`
  and the connection is closed, so an adapter cannot grow the runtime's buffer without bound. It
  must not rely on the error text; the connection ends either way.
- **Error messages reach the adapter.** For an unexpected error, the text of the exception is sent with
  the code `internal`, so it must not contain secrets.
- **Everything received is untrusted.** Escape log messages, step outputs and artifact URIs before
  displaying them. An artifact's digest and size are the adapter's claim, not a verified fact.

## Effects

**An adapter never performs an effect itself.** It names a destination and a request; the runtime
records the intent, sends it with a driver and returns the outcome. This has two security benefits: the
adapter never needs the destination's credentials, and a crash or a replay cannot silently repeat the
effect.

The sandbox enforces this only as far as the network does. An adapter with a writable service on its
`egress` list can change that service directly, with no record of intent and no protection against
duplicates. With `egress: []` in a network-isolated sandbox, the control socket is the only way out.

The worker makes both checks the effect engine does not:

- **Destinations are checked against the manifest.** A destination the adapter's `destinations` does
  not list is refused with `bad_request` before the engine sees it.
- **Keys are checked against the job.** Every effect key must begin with the attempt's own job id, so
  an adapter that reads another job's id from the process table cannot declare that job's key first.
  `effectKey(jobId, stepOrdinal, name)` from the SDK already produces such keys.

The engine itself accepts any key and returns `failed` with `effect key belongs to another job or
destination` when a row for that key belongs to another job. Any other caller of the engine has to
enforce the same two rules.

When an outcome is unknown, the job is held for an operator instead of being retried. `confirm` states
that the effect happened, and later attempts rely on it, so check with the destination first.

## Operator checklist

1. Run the probe on each host and keep the result.
2. Mark an adapter `trusted` only if you would run its code without a sandbox.
3. Leave degraded isolation off and check [process visibility](#process-visibility).
4. Set `memory_bytes`, `pids`, `cpu_ms` and `timeout_ms` for every untrusted adapter.
5. Keep `egress` as short as possible, and record requests with `onEgressRequest`.
6. Keep each adapter's `destinations` list to what it needs. The worker refuses any other destination
   and any effect key that does not begin with the job's own id.
7. Put work directories on a filesystem with a quota, and use a new one for each attempt.
8. Run Blood Pool as a dedicated user that owns no unrelated secrets.
9. Separate mutually hostile tenants with virtual machines or hosts.
