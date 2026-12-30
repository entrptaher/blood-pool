# Blood Pool benchmark harness — adapter contract (v1)

Workload `gharchive-enrich`: real GH Archive events (2023-02-08, hour 0), split into plain
JSONL shards of 1000 events. No compression, so every language can read a shard.

## Job envelope (`manifest.json`, a JSON array)

`{ job_id, workload, input_uri, input_sha256, effect_key, submit_ts_ns, attempt_hint }`

## What a worker must do for one job, in this order

1. **claim** the job durably, so that exactly one live worker owns it
2. **read** `input_uri` and verify `sha256(file) == input_sha256`; on mismatch the job's state is
   `failed_permanent`
3. **compute** `canonical`: `total=<lines>;` then for every distinct `type` value in ascending byte
   order `<type>=<count>;`. Lines without a `type` field are skipped from the counts but still
   counted in `total`.
4. **perform the external effect**: `POST $BP_RECEIVER_URL/effect` with body
   `{"effect_key","job_id","canonical"}`. A dropped connection or a 5xx is an **unknown** outcome —
   never success, never failure.
   The destination can be queried: `GET $BP_RECEIVER_URL/effect?key=<effect_key>` answers
   `{"found":true|false}`. On an unknown outcome a correct worker **queries before deciding**:
   found → continue to step 5 without resending; not found → the effect never landed, so resending
   produces exactly one effect. A worker that resends without querying, or that treats the unknown
   as success or as failure, is wrong — the checker catches all three.
5. **store the output row** (`job_id`, `digest` from the receiver response, `state`)
6. **acknowledge** the job as `completed`

## Adapter CLI — an executable named `adapter` in the adapter directory

| command | behaviour |
| --- | --- |
| `adapter reset` | clear this adapter's own store, so a cell starts clean |
| `adapter submit <manifest>` | enqueue every job; append one line per job to `$BP_OUT/submissions.jsonl` |
| `adapter worker` | drain the queue; append one line per attempt to `$BP_OUT/attempts.jsonl` |
| `adapter dump` | print `outputs.jsonl` to stdout: `{"job_id","state","digest"}` per job |

States: `completed` | `held` | `failed_permanent` | `pending` | `running`.
`held` means the effect outcome is unknown and the job must not be resent blindly.

## Environment

`BP_OUT`, `BP_RECEIVER_URL` (default `http://127.0.0.1:8099`), `BP_PG_URL`, `BP_REDIS_URL`,
`BP_FAULT`, `BP_FAULT_AFTER`.

`BP_FAULT` is one of `after_claim`, `mid_work`, `after_effect_before_ack`,
`after_output_before_ack`. On the `BP_FAULT_AFTER`-th job that reaches that point (default 1) the
process must SIGKILL itself.

## Rules

- Every ledger append must be an unbuffered write: it has to survive SIGKILL.
- A worker that has lost ownership must not be able to write. Fence every write with the claim
  token, or make the write conditional on still owning the row.
- **Use the queue library's own retry, acknowledgement and durability semantics.** Do not wrap the
  effect in your own outbox, intent log or dedupe layer — that would hide the behaviour being
  measured. The `fsq` adapter is the hand-written reference implementation that does it correctly;
  every other adapter is a thin wrapper around its library.
- Report what happens, including data loss and duplicated effects. A failing verdict is a result.

---

Everything above is the reference contract from `/data/workspace/bp-bench/suite/CONTRACT.md`,
reproduced unchanged. The sections below record what this port adds or narrows.

## Scope of the "do not wrap the effect" rule

That rule applies to the **competitor** adapters only. It exists so the harness measures the queue
library rather than the adapter author's own retry logic.

`bench/adapters/bp/` is the Blood Pool slot, and for Blood Pool the intent layer is the thing being
measured: the adapter must use the product's own claim, effect engine and sandbox. See
`bench/adapters/bp/README.md` for the full slot contract.

## Environment additions in this port

| variable | set by | meaning |
| --- | --- | --- |
| `BP_STORE` | `run_cell.sh`, `run_takeover.sh` | this adapter's own state directory, already created. The port keeps per-adapter state under `/data/workspace/bp-bench/port/state/<adapter>` so the reference suite's stores are never touched. An adapter that defaults `BP_STORE` itself still works. |
| `BP_LEASE_MS` | `run_takeover.sh` | lease/visibility timeout in milliseconds for the split-brain cells (default 2000). |

`BP_PG_URL` and `BP_REDIS_URL` are **not** set by the runner: the adapters carry the reference
host's database and Redis defaults, so the existing competitor databases and the Redis container
are reused and never recreated.

## Ledger fields the harness reads

The checker and the takeover harness read more than the contract's prose requires, and the port
depends on it:

- `submissions.jsonl` lines must carry `effect_key`. The takeover harness resolves the effect key
  the receiver is holding back to a job through this file.
- `attempts.jsonl` lines must carry a `phase`; a claim must produce a row whose `phase` matches
  `/claim/i`. The takeover harness counts those rows to decide whether a second worker really took
  the job over, and marks the cell `invalid` when it did not.
- `outputs.jsonl` is produced by `adapter dump` on stdout; the runner writes the file.
- `accepted.jsonl` and `receiver-attempts.jsonl` belong to the receiver. An adapter must never
  write them.

## Process shape

`adapter worker` must be a single process tree that exits when the queue is drained. The
split-brain harness starts it under `setsid` and freezes the whole process group with `SIGSTOP`, so
a daemonising or self-restarting adapter cannot be frozen and its takeover cells come back
`invalid`.

## The `bench/adapters/bp/` slot

`harness/env.sh` already lists `bp`, and `harness/bootstrap.sh` prepares the directory from what it
finds there, so filling the slot never means editing the harness.

| path | required | what it is |
| --- | --- | --- |
| `adapter` | yes | executable implementing the CLI above; without it the slot is reported `slot-empty` and skipped, which is not a failure |
| `VERSION` | yes | first line is the version measured; it appears in the summary |
| `package.json` | if Node | bootstrap links the host's `node_modules` into the directory |
| `go.mod` | if Go | bootstrap runs `go build -o adapter-bin .` |
| `src/package.blood` | if Blood | the entry point must be `bp.main`; bootstrap runs `blood build --release bp.main -o src/bin/adapter-bin` |

Bootstrap detects the language in that order; a script adapter that needs no build and no packages
is fine.

Everything else the runner expects is already stated above: the four commands, `BP_OUT`,
`BP_RECEIVER_URL`, `BP_STORE`, `BP_LEASE_MS`, `BP_FAULT` / `BP_FAULT_AFTER`, the ledger fields
(`effect_key` in `submissions.jsonl`, a `phase` containing `claim` in `attempts.jsonl`, never writing
the receiver's ledgers or `outputs.jsonl`), and the single-process-tree requirement.

The invariants the cells exercise, from `docs/architecture.md` §3:

* **Intent is recorded before dispatch** (4) — the crash cells kill the process in exactly that
  window.
* **Unknown is not failure** (5) — a timeout, a dropped connection or a 5xx is `unknown`, the job
  goes `held`, and a `held` job is never claimed again. The `before` takeover cells against a
  non-deduplicating destination are unwinnable by construction: the correct result is `held`, not a
  second effect.
* **A retry is a second effect** (7) — no path may resend an effect whose outcome is unknown unless
  the destination was asked first and answered "not applied".
* **Effect keys come from stable inputs** (8) — use the manifest's `effect_key`; never derive it
  from the attempt, the generation, the worker or the clock.
* **No statement holds a lock across the body of a job** (3) — a worker that is alive but frozen
  must not block its own takeover. `bpmin` fails this and all four of its takeover cells come back
  `invalid`.
* **A fenced-out adapter stops** (9) — it must not retry the effect and must not report success.

