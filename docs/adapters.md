# Writing an adapter

An adapter is a program that does the work of one job. The [Node SDK](node.md) builds one from a processor automatically. The runtime starts it in a sandbox, hands it
the job on stdin and serves it a control socket. The adapter reports steps, asks for external effects
and exits. It never sends an effect itself.

This document describes the adapter SDK (`src/sdk`), the control server (`src/control`), the effect
engine (`src/effects`) and the sandbox launcher (`src/sandbox`). [security.md](security.md) covers
what the sandbox does and does not isolate.

- [A complete minimal adapter](#a-complete-minimal-adapter)
- [What the adapter receives](#what-the-adapter-receives)
- [Steps and resumption](#steps-and-resumption)
- [Effects](#effects)
- [Network access: `bp.fetch`](#network-access-bpfetch)
- [Exit codes](#exit-codes)
- [The manifest](#the-manifest)
- [The control socket protocol](#the-control-socket-protocol)
- [The conformance suite](#the-conformance-suite)

## A complete minimal adapter

This adapter downloads a document (step 0) and sends its size to a destination (step 1). It is an
example, not part of the repository: to try it, create the two files under `adapters/digest/`.

`adapters/digest/adapter.mjs`:

```js
import { readInvocation, connect, effectKey, FencedOutError } from '../../dist/sdk/index.js';

async function main() {
  const inv = await readInvocation();
  const bp = await connect(inv);
  try {
    // Outputs of the steps an earlier attempt finished.
    const done = new Map(inv.steps.map((s) => [s.ordinal, s.output]));

    if (inv.resume_step <= 0) {
      await bp.stepStart({ ordinal: 0, name: 'measure' });
      const res = await bp.fetch(inv.payload.url);
      if (res.status !== 200) throw new Error(`source answered HTTP ${res.status}`);
      const output = { bytes: res.body.length };
      await bp.stepComplete({ ordinal: 0, output });
      done.set(0, output);
    }

    if (inv.resume_step <= 1) {
      await bp.stepStart({ ordinal: 1, name: 'deliver' });
      const outcome = await bp.effect({
        effect_key: effectKey(inv.job_id, 1, 'deliver'),
        destination: 'inbox',
        request: { url: inv.payload.url, bytes: done.get(0).bytes },
        step_ordinal: 1,
      });
      if (outcome.status === 'unknown') {
        console.error(`digest: effect outcome unknown: ${outcome.reason}`);
        return 2; // the job is already held; make no further call
      }
      if (outcome.status === 'failed') {
        console.error(`digest: effect failed: ${outcome.reason}`);
        return 1;
      }
      await bp.stepComplete({ ordinal: 1, output: { receipt: outcome.receipt } });
    }
    return 0;
  } catch (err) {
    if (err instanceof FencedOutError) return 9; // another attempt owns the job
    console.error(`digest: ${err.name}: ${err.message}`);
    return 1;
  } finally {
    await bp.close().catch(() => {});
  }
}

process.exitCode = await main();
```

`adapters/digest/manifest.json`:

```json
{
  "name": "digest",
  "version": "1.0.0",
  "command": ["node", "adapters/digest/adapter.mjs"],
  "trust": "untrusted",
  "resources": { "timeout_ms": 30000, "memory_bytes": 134217728, "pids": 32 },
  "egress": ["example.com"],
  "destinations": { "inbox": {} },
  "stop": { "signal": "SIGTERM", "grace_ms": 2000 }
}
```

The repository's two reference adapters are `adapters/echo/` (two steps, one effect) and
`adapters/report/` (three steps, one effect, one artifact). Both declare an empty `egress` list.

### Where the code must live

The sandbox shows an adapter only the system directories, its work directory and what is explicitly
bound. When the resolved command points into this package's `adapters/` directory, `launch` binds
`adapters/`, `dist/sdk` and `package.json` read-only by itself. An adapter anywhere else needs its
code, and the SDK it imports, listed in the sandbox's `readOnlyBinds` option.

## What the adapter receives

### Invocation on stdin

The runtime writes one JSON object on one line to stdin and then closes it. `readInvocation()` reads
and checks it.

```json
{"job_id":"5f0c…","tenant":"default","adapter":"digest","payload":{"url":"https://example.com/"},"attempt":2,"generation":7,"resume_step":1,"steps":[{"ordinal":0,"name":"measure","output":{"bytes":1256}}],"work_dir":"/work","control_socket":"/run/bp/control.sock"}
```

| Field | Meaning |
| --- | --- |
| `job_id` | Stable for the life of the job. The base of every effect key. |
| `tenant`, `adapter` | Who submitted the job, and which adapter it names. |
| `payload` | The submitted payload, any JSON value. Validate it yourself. |
| `attempt` | Counts the attempts charged to the job. Never put it in an effect key. |
| `generation` | The ownership generation of this attempt. The runtime uses it to fence writes; the adapter does not send it back. |
| `resume_step` | The first step ordinal to run. |
| `steps` | Steps already completed: `{ ordinal, name, output }`. |
| `work_dir` | Always `/work` in the sandbox, whatever path the caller supplied. |
| `control_socket` | The path of the control socket inside the sandbox. |

`readInvocation()` rejects when the line is not JSON, or when any of `job_id`, `tenant`, `adapter`,
`attempt`, `generation`, `resume_step`, `steps` and `control_socket` is missing or has the wrong type.
It does not check `payload` or `work_dir`.

### Environment

The environment is cleared. An adapter sees only these variables, plus any its own interpreter or
shell adds:

| Variable | Value |
| --- | --- |
| `PATH` | `/usr/local/bin:/usr/bin:/bin` |
| `HOME` | `/work` |
| `TMPDIR` | `/tmp` |
| `BP_CONTROL_SOCKET` | same path as `control_socket` |
| `BP_EGRESS_SOCKET` | `/run/bp/egress.sock` |
| `BP_JOB_ID`, `BP_TENANT`, `BP_ATTEMPT`, `BP_GENERATION` | as in the invocation |
| `BP_WORK_DIR` | `/work` |

The adapter starts in `/work`. Its stdout and stderr are written to `stdout.log` and `stderr.log` in
the work directory unless the runtime sets `outputFiles`.

### The SDK

`dist/sdk/index.js` exports:

| Export | Purpose |
| --- | --- |
| `readInvocation(stream?)` | Reads the invocation, from stdin by default. |
| `connect(invocation, { egressSocket? })` | Opens the control socket and returns `bp`. |
| `effectKey(jobId, stepOrdinal, name)` | Builds a stable effect key. |
| `FencedOutError`, `ControlError`, `EgressError` | Typed errors; each has a `code`. |
| `ControlClient`, `egressFetch` | The lower-level clients behind `bp`. |

`bp` has the six standard control methods (`stepStart`, `stepComplete`, `effect`, `artifact`, `progress`,
`log`), plus `fetch`, `close` and the boolean `fenced`. Browser-enabled SDK workers also expose a restricted `browser` command over this socket.

## Steps and resumption

A step is the unit of resumption. Declare it with `stepStart`, do the work, then store its output with
`stepComplete`. If the attempt dies, the next one receives the stored outputs and starts at
`resume_step`.

`resume_step` is computed when a job is claimed:

- the lowest recorded ordinal that is not `completed`, or that was recorded under a different
  `code_version` than the job has now;
- otherwise, the highest recorded ordinal plus one;
- `0` when no step is recorded.

This has several consequences:

- **Number steps 0, 1, 2… and run them in order.** Only recorded steps are examined. If an adapter
  records 0 and 2 but never declares 1, the next attempt resumes at 3 and step 1 is never run.
- **A step can run more than once.** A crash after the work but before `stepComplete` repeats it.
  Only effects sent through `bp.effect` are protected against that.
- **A new `code_version` invalidates old output.** `code_version` belongs to the job and is set at
  submission. The runtime resumes at the first step recorded under another version. It is not the
  manifest's `version`; the packages described here do not connect the two.
- **A running attempt keeps the version it was granted.** If the job's `code_version` changes
  meanwhile, that attempt's steps are recorded under the old version and replayed later.

`stepStart` is idempotent, with these cases:

| Situation | Result |
| --- | --- |
| New ordinal | Recorded as `running`. |
| Same ordinal, name and versions | The existing record is returned unchanged, including a completed step's `output`. |
| Same name, different `input_version` | The step restarts and its old output is cleared. Omitting `input_version` keeps the recorded one. |
| Different `code_version` | The step restarts and may have a new name. |
| Different name, same `code_version` | Refused with `bad_request`; the recorded step is untouched. |

`input_version` is not part of `resume_step`: a completed step whose input changed is restarted only
if the adapter declares it again.

`stepComplete` needs an `output`; pass `null` when there is none. `undefined` disappears in JSON and is
answered with `bad_request`. Completing a step that was never started is `not_found`. Await
`stepStart` before you send `stepComplete`: pipelined requests are handled concurrently.

## Effects

An effect is any change outside the job: a payment, a message, a write to another system. Declare it
with `bp.effect({ effect_key, destination, request, step_ordinal })`. The runtime records the intent,
sends the request through a destination driver and returns the outcome:

| `status` | Meaning | What the adapter does |
| --- | --- | --- |
| `confirmed` | The destination accepted it. `receipt` is its answer; `attempts` counts recorded dispatch outcomes. | Complete the step. |
| `failed` | The destination refused it, or an operator abandoned it. `reason` says which. | Exit `1`, or handle the refusal. |
| `unknown` | It may or may not have happened. The job is now `held` for an operator. | Exit `2` and make no further call. |

A held job no longer belongs to the attempt, so any control call that writes job state after `unknown`
is fenced out.

### Effect keys

The key is how the runtime recognizes an effect it has already recorded. Always build it with the SDK:

```js
effectKey(inv.job_id, 1, 'deliver') // "<job_id>:1:deliver"
```

A key must be derived **only** from the job id, the step ordinal and a logical name. A replay must
produce the same key as the attempt that crashed. If the key contains the attempt, the generation, a
timestamp, a random value or a worker name, the replay looks like a new effect and is sent a second
time. The runtime cannot detect this.

A key must also begin with the job's own id, as `effectKey` makes it. Any other key is refused with
`bad_request` before anything is recorded, so an adapter cannot occupy another job's key. A
destination the manifest does not list is refused the same way.

When one step has several effects, give each its own name. Use something stable from the payload, such
as an invoice id, rather than an index into a list that may be reordered.

The key alone identifies the effect:

- **A confirmed effect is never resent.** A replay gets the stored receipt.
- **A failed effect is never resent either.** Declaring the same key again returns the same failure.
- **The first request wins.** Declaring a recorded key with a different `request` does not send or
  store the new one, even after a `code_version` change. A genuinely different effect needs a
  different name.

### When the runtime resends

If the key is already recorded but unresolved, the engine asks the destination first, provided its
driver supports queries. "Found" confirms the effect; a failed query is `unknown`.

A lookup miss can occur while an older POST is in flight. The receiver must deduplicate on the key or an operator must explicitly authorize one resend after investigating. The store consumes that approval before lookup. If the worker crashes, its successor must not infer permission from past attempts. With no query support, the job goes back to review.

Declare each effect once per attempt. A second concurrent declaration of the same key is treated as
an unresolved replay, so without a query endpoint it holds the job.

### The HTTP driver

Drivers run in the runtime, not in the adapter. `createHttpDriver({ id, url, queryUrl?, dedupe? })`
is the reference driver:

- **Send:** one `POST` with the JSON request and an `Idempotency-Key` header holding the effect key.
  It never retries or follows a redirect.
- **Accepted:** any 2xx. A JSON response is parsed as the receipt; any other body is kept as text.
- **Refused:** a fixed set of 4xx statuses that mean nothing was applied, such as 400, 401, 404, 422.
- **Unknown:** everything else, including 408, 409, 425, 429, 3xx, 5xx, timeouts and dropped
  connections.
- **Query:** `GET <queryUrl>?key=<effect_key>`. A 404 or `{ "found": false }` means not found;
  `{ "found": true, "receipt": … }` means found; anything else is a failed query.

The engine's default timeout is 30 seconds for each send or query call.

## Network access: `bp.fetch`

The sandbox has no network route. `bp.fetch` sends the request over a unix socket to a proxy in the
runtime, which checks it against the manifest's `egress` list.

```js
const res = await bp.fetch('https://example.com/data', {
  method: 'POST',                              // default GET
  headers: { 'content-type': 'text/plain' },   // values must be strings
  body: 'hello',                               // string, Uint8Array or null
});
res.status;   // number
res.headers;  // object with lower-case names
res.body;     // Uint8Array
res.text();   // body decoded as UTF-8
```

This is not the standard `fetch`: there is no streaming, `json()` or `signal`, and redirects are
returned, not followed. An HTTP error status is a normal response. Every other failure throws an
`EgressError`, including a denial, which never appears as an empty response:

| `code` | Causes |
| --- | --- |
| `denied` | The host is not in `egress`; the host resolves to a private or loopback address that is not explicitly listed; the response exceeds the size limit. |
| `bad_request` | Invalid URL, method or header; credentials in the URL; a body on `GET` or `HEAD`; the request exceeds the size limit. |
| `unavailable` | DNS failure, connection failure, timeout, proxy unreachable, or too many concurrent requests. |
| `internal` | The runtime could not record the request, or the proxy's answer was malformed. The HTTP request may already have been sent. |

| Default limit | Value |
| --- | --- |
| Response body | 10 MiB |
| Request line, including JSON and base64 overhead | 4 MiB |
| Time per request | 30 s |
| Concurrent requests **per proxy connection** | 16 |

The SDK opens one connection per call, so the concurrency limit does not restrict `bp.fetch`.

The proxy allows GET, HEAD, POST, PUT, PATCH, DELETE and OPTIONS. It sets `Host` and
`Content-Length` itself and drops `Connection`, `Transfer-Encoding`, `Proxy-Authorization` and similar
headers.

**Do not use `bp.fetch` for an effect.** The proxy will forward a `POST` to an allowlisted host, but
nothing records intent or prevents a duplicate on replay. Use it to read; use `bp.effect` to change
things.

### The wire format

`BP_EGRESS_SOCKET` uses newline-delimited JSON:

```
-> {"id":1,"method":"fetch","params":{"url":"https://example.com/","method":"GET","headers":{},"body":null}}
<- {"id":1,"ok":true,"result":{"status":200,"headers":{},"body":"…","body_encoding":"utf8"}}
<- {"id":1,"ok":false,"error":{"code":"denied","message":"host not in manifest egress allowlist"}}
```

`body_encoding` is `utf8` or `base64` in both directions, and `utf8` when a request omits it. The proxy
answers in base64 when a body is not valid UTF-8 or contains a NUL byte. A request too broken to have
an id is answered with `id: null`.

## Exit codes

The reference adapters use these codes:

| Code | Meaning |
| --- | --- |
| `0` | Success. |
| `1` | Failure, including a `failed` effect and any unexpected error. |
| `2` | An effect outcome is unknown. The engine has already moved the job to `held`. |
| `9` | Fenced out. The adapter stopped and reported nothing. |

**Being fenced out** means the attempt no longer owns the job: its lease expired, another attempt took
over, or the job left the `running` state. The first `fenced_out` answer rejects with `FencedOutError`
and sets `bp.fenced`. Every later control call then rejects locally without reaching the socket. Stop,
do not retry the effect, do not print success, and exit `9`. `fenced_out` is the only control error
that must always end the attempt.

`bp.fetch` uses a different socket and is not blocked after fencing. Do not call it either.

## The manifest

`manifest.json` declares what the adapter is and what it may use. `validateManifest` checks it and
throws a `ManifestError` whose `problems` array lists every problem found.

| Field | Meaning | Failure mode |
| --- | --- | --- |
| `name` | Adapter name, a non-empty string. | Empty: rejected. |
| `version` | Adapter version, a non-empty string. Informational here; it does not invalidate steps. | Empty: rejected. |
| `command` | Program and arguments. No shell is involved, so `$HOME` stays literal. | A relative `command[0]` is rejected; see [below](#resolving-the-command). A wrong script path is not detected until the program fails to start. |
| `trust` | `trusted` or `untrusted`. Selects the boundaries the host must provide; see [security.md](security.md#what-trust-requires). | Other values: rejected. Missing boundary: `launch` rejects with `IsolationUnavailableError` and nothing runs. |
| `resources.timeout_ms` | Wall-clock limit, 1 to 2,147,483,647. Required. | On expiry the adapter receives `stop.signal`, and the exit reports `timedOut: true`, even if the adapter then exits `0`. |
| `resources.cpu_ms` | CPU budget over `timeout_ms`, 1 to 2,147,483,647. It becomes a rate: `cpu_ms / timeout_ms`, limited to between 1 % and all cores. Default: 100 %, one core. | The adapter is throttled, never killed, so too low a value shows up as a timeout. |
| `resources.memory_bytes` | Memory limit, 8 MiB to 1 TiB, with swap disabled. Default: 512 MiB. Files in `/tmp` count towards it. | The kernel kills the process; the exit reports `signal: 'SIGKILL'` and `oom: true`. |
| `resources.pids` | Limit on processes **and threads**, 4 to 65,536. Default: 256. The supervisor and bubblewrap use about four. | Forks and thread creation fail with `EAGAIN`. See the note below. |
| `egress` | Hosts `bp.fetch` may reach. `[]` means none. | Invalid entry: rejected. Unlisted host: `EgressError` with code `denied`. |
| `destinations` | Object whose keys are the destination ids the adapter uses. | Not an object: rejected. The packages described here check nothing else about it; see the note below. |
| `stop.signal` | Signal sent on timeout: `SIGTERM` or `SIGKILL`. | Other values: rejected. |
| `stop.grace_ms` | Time between `SIGTERM` and `SIGKILL`, 0 to 2,147,483,647. Unused when the signal is `SIGKILL`. | Too short: the adapter is killed during its cleanup. |

- **Every field is required except `cpu_ms`, `memory_bytes` and `pids`.** Unknown fields are ignored,
  so a misspelled `memory_byte` silently gives you the default.
- **Do not set `pids` close to the minimum.** On the reference host, a trivial Node 22 adapter could
  not start at 4, hung until its timeout at 8 and ran at 12. The reference adapters use 32.
- **The worker checks `destinations`** before handing an effect to the engine. Every declared destination must have a driver at startup.

### Egress entries

| Entry | Matches |
| --- | --- |
| `api.example.com` | That exact hostname. |
| `*.example.com` | Any subdomain, but not `example.com` itself. |
| `10.1.2.3`, `::1` | One address, even if it is private or loopback. |
| `10.0.0.0/8` | A range, even if it is private or loopback. |

Entries have no scheme, port or path; an allowed host is allowed on every port. `*` alone is invalid.
A hostname entry never permits a private or loopback address by itself, so `localhost` alone is
denied: the address needs its own entry as well.

### Resolving the command

The reference manifests use a bare program name and a relative script path. Both must be made absolute
**before** validation, relative to the directory that contains `adapters/` and `dist/`:

```js
import { resolveCommand, validateManifest } from './dist/sandbox/index.js';

const manifest = validateManifest(resolveCommand(raw, packageRoot));
// ["node", "adapters/echo/adapter.mjs"]
//   -> ["/usr/local/bin/node", "<packageRoot>/adapters/echo/adapter.mjs"]
```

`validateManifest(raw)` throws on these manifests, and `launch` does not resolve commands.
`resolveCommand` looks for the program on the sandbox `PATH` and rewrites only arguments that name an
existing file under the base directory. Anything it cannot resolve is left as it was.

## The control socket protocol

Use this section to write an adapter in another language. The transport is the unix socket at
`BP_CONTROL_SOCKET`, carrying UTF-8 JSON with one object per line in each direction.

```
-> {"id":1,"method":"stepStart","params":{"ordinal":0,"name":"measure"}}
<- {"id":1,"ok":true,"result":{"job_id":"…","ordinal":0,"name":"measure","state":"running", …}}
-> {"id":2,"method":"stepComplete","params":{"ordinal":7,"output":null}}
<- {"id":2,"ok":false,"error":{"code":"not_found","message":"step 7 was never started"}}
```

| Method | Required `params` | Optional | `result` |
| --- | --- | --- | --- |
| `stepStart` | `ordinal`, `name` | `input_version` | The step record |
| `stepComplete` | `ordinal`, `output` | | The step record |
| `effect` | `effect_key`, `destination`, `request` | `step_ordinal` | The outcome; see [Effects](#effects) |
| `artifact` | `uri` | `digest`, `bytes`, `step_ordinal` | `{ "artifact_id": number }` |
| `progress` | `message` | `percent` | `null` |
| `log` | `level` (`debug`, `info`, `warn`, `error`), `message` | | `null` |

Ordinals are integers from 0. A step record has `job_id`, `ordinal`, `name`, `state`,
`input_version`, `code_version`, `output`, `started_at` and `completed_at`. `artifact` records a
reference only; it does not upload or check the file.

**Matching answers.** `id` must be a finite number; use a new one, starting at 1, for each request. You
may send several requests without waiting. Each is handled independently, so **answers can arrive in
any order**: match them by `id`, and wait for an answer before sending a request that depends on it.

| Error code | Meaning |
| --- | --- |
| `fenced_out` | The attempt lost the job. Stop. |
| `bad_request` | Malformed line, unknown method, or invalid parameters. |
| `not_found` | The object does not exist, for example a step that was never started. |
| `unavailable` | The runtime cannot serve the call now. The SDK also raises it when the socket is closed or unreachable. |
| `internal` | Anything else, including a destination with no driver. |

A line that is not JSON, or has no numeric `id`, is answered with `bad_request` and `id: 0`. That is
why `0` should not be used as a request id. The connection stays open.

A line longer than 1 MiB is answered with `bad_request` and `id: 0` as well, and then **the connection
is closed**: the runtime stops reading it. Keep every request under that limit, and split large step
outputs into artifacts instead.

### Implementing the other side

`startControlServer(api, socketPath)` serves any object that implements `ControlApi`. Its methods
return plain values. An error thrown with a `code` from the table above, or with the name
`FencedOutError`, keeps that code on the wire; any other error becomes `internal`.

The job store and the effect engine report a lost claim as the value
`{ ok: false, reason: 'fenced_out' }`. The implementer must turn it into a thrown error, or the adapter
never learns that it was fenced:

```js
throw Object.assign(new Error('fenced_out'), { code: 'fenced_out' });
```

## The conformance suite

```
npm run build
node --test dist/sdk/__tests__/conformance.test.js
```

Run both from the repository root. The suite needs no database and no sandbox: it starts the reference
adapters as child processes against the real control server, with the runtime's state in memory. It
covers:

1. `echo` completes two steps and one effect.
2. `report` resumes at `resume_step` and skips completed steps.
3. Effect keys are identical when a job is replayed with another attempt and generation.
4. A fenced-out adapter exits `9` and does not report success.
5. The client rejects every call after `fenced_out` without using the socket.
6. `echo` opens no TCP or UDP connection of its own.
7. The server accepts pipelined requests, answers out of order, and rejects malformed lines, unknown
   methods and invalid parameters.
8. `bp.fetch` handles text, binary and denied responses, the last as a typed `EgressError`.

The suite does not accept an adapter as an argument; `echo` and `report` are named in
`src/sdk/__tests__/conformance.test.ts`. To cover your own adapter, add tests there for at least a
resume, a replay with a new generation that yields the same effect keys, and a fenced effect. Because
the suite runs outside the sandbox, it does not test the manifest, the mounts or the resource limits.

## Offline VM commands

Select a dedicated worker with `BP_OLOSTEP_BIN` or pass `olostepBinary` to `createRuntime`. Use the same setting on the API to expose the corresponding capability probe. The [example](../examples/offline/size/manifest.json) requires a reviewed, operator-owned manifest with `runtime: "olostep"`, `trust: "trusted"`, no destinations and no egress. A worker refuses a directory containing an incompatible manifest. Keep adapter names distinct across workers sharing a queue.

Each attempt launches a fresh [Olostep base shell](https://github.com/olostep-api/blood-sandbox/blob/c5e548a9d8a1360311cfdb97c26764b11fa5f4df/docs/cli.md#linux-shell). The guest executes fixed absolute argv. Stdin is the JSON payload followed by one newline. The input including command framing must fit 1 MiB. Write one UTF-8 JSON value to stdout. Combined stdout and stderr are bounded at 1 MiB. No database credentials, control socket or host directories enter the guest. The host records the output as step zero. Recovery uses a matching completed checkpoint or repeats the offline computation.

The base guest has fixed 512 MiB memory and upstream CPU and process limits. Omit custom CPU and PID limits. Set a wall timeout of at most one hour. The host enforces milliseconds including startup and sets the guest TTL in whole seconds rounded up. A failed probe or unavailable CLI prevents execution. There is no unsandboxed retry.

Verified with Olostep v0.1.11 on Apple Silicon. The [upstream security policy](https://github.com/olostep-api/blood-sandbox/blob/c5e548a9d8a1360311cfdb97c26764b11fa5f4df/SECURITY.md) limits the preview to reviewed workloads. This mode does not support SDK steps, network requests or paid effects from the guest.
