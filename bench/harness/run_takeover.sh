#!/usr/bin/env bash
# Split-brain cell. Worker A is frozen inside its effect request while a second worker takes the
# job over; A is then released and continues as a stale owner.
#   when=after  the destination has already recorded A's effect, only the response is withheld
#   when=before A's request has not been processed yet, so releasing it lands a second effect
# The freeze is a SIGSTOP on A's process group: a stopped process cannot run its own client
# timeout, so the hold survives adapters that abort slow requests.
#
# usage: run_takeover.sh <adapter-dir> <cell> [mode] [when] [lease-ms] [manifest]
#
# Ported from /data/workspace/bp-bench/suite/run_takeover.sh. The freeze, the takeover detection
# and the validity check are unchanged.
set -uo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/env.sh"

ADAPTER_DIR="$(cd "$1" && pwd)"
ADAPTER_NAME="$(basename "$ADAPTER_DIR")"
CELL="$2"
MODE="${3:-no-dedupe}"
WHEN="${4:-after}"
LEASE="${5:-2000}"
MANIFEST="${6:-$BP_BENCH_MANIFEST}"
MANIFEST="$(cd "$(dirname "$MANIFEST")" && pwd)/$(basename "$MANIFEST")"
PORT="${BP_RECEIVER_PORT:-8099}"

OUT="$BP_BENCH_RESULTS/$CELL"
mkdir -p "$OUT"
: > "$OUT/worker-a.log"
: > "$OUT/worker-b.log"
rm -f "$OUT"/submissions.jsonl "$OUT"/attempts.jsonl "$OUT"/outputs.jsonl \
      "$OUT"/accepted.jsonl "$OUT"/receiver-attempts.jsonl "$OUT"/check.json \
      "$OUT"/check.log "$OUT"/timing.json "$OUT"/takeover.json "$OUT"/worker-a.pid

if [ ! -x "$ADAPTER_DIR/adapter" ]; then
  echo "no executable adapter in $ADAPTER_DIR" | tee -a "$OUT/worker-a.log" >&2
  exit 3
fi

# only ever touch the receiver this cell owns, so cells can run side by side
if [ -f "$OUT/receiver.pid" ]; then
  kill "$(cat "$OUT/receiver.pid")" 2>/dev/null
  rm -f "$OUT/receiver.pid"
fi
BP_OUT="$OUT" BP_RECEIVER_PORT="$PORT" BP_RECEIVER_MODE="$MODE" BP_LOSE_ACK_EVERY=0 \
  BP_HOLD_WHEN="$WHEN" BP_HOLD_MS=240000 \
  nohup node "$BP_HARNESS/receiver.mjs" > "$OUT/receiver.log" 2>&1 &
RECEIVER_PID=$!
echo "$RECEIVER_PID" > "$OUT/receiver.pid"
for _ in $(seq 1 40); do
  curl -sf "http://127.0.0.1:$PORT/stats" >/dev/null && break
  sleep 0.25
done

export BP_OUT="$OUT" BP_RECEIVER_URL="http://127.0.0.1:$PORT" BP_LEASE_MS="$LEASE"
export BP_STORE="$(bench_store "$ADAPTER_NAME")"
mkdir -p "$BP_STORE"
cd "$ADAPTER_DIR" || exit 2

t0=$(date +%s.%N)
./adapter reset >> "$OUT/worker-a.log" 2>&1
./adapter submit "$MANIFEST" >> "$OUT/worker-a.log" 2>&1

# worker A runs in its own process group so the whole tree can be frozen
setsid bash -c "echo \$\$ > '$OUT/worker-a.pid'; exec ./adapter worker" >> "$OUT/worker-a.log" 2>&1 &
for _ in $(seq 1 40); do
  [ -s "$OUT/worker-a.pid" ] && break
  sleep 0.1
done
A="$(cat "$OUT/worker-a.pid" 2>/dev/null || true)"

HELD_KEY=""
FROZEN=no
if [ -n "$A" ]; then
  for _ in $(seq 1 600); do
    HELD_KEY="$(node "$BP_HARNESS/takeover.mjs" held "$PORT" 2>/dev/null)"
    [ -n "$HELD_KEY" ] && break
    kill -0 "$A" 2>/dev/null || break
    sleep 0.2
  done
  if [ -n "$HELD_KEY" ]; then
    kill -STOP -"$A" 2>/dev/null
    sleep 0.3
    if ps -o stat= -p "$A" 2>/dev/null | grep -q 'T'; then FROZEN=yes; fi
  fi
fi

JOB=""
BEFORE=0
SECOND=no
A_TIMEOUT=no
if [ "$FROZEN" = yes ]; then
  JOB="$(node "$BP_HARNESS/takeover.mjs" job "$OUT" "$HELD_KEY" 2>/dev/null)"
  BEFORE="$(node "$BP_HARNESS/takeover.mjs" claims "$OUT" "$JOB" 2>/dev/null || echo 0)"

  # let A's claim expire, then give a second worker repeated chances to take the job over
  sleep "$(( (LEASE + 999) / 1000 + 2 ))"
  for s in 0 10 20 30 45 60; do
    [ "$s" != 0 ] && sleep "$s"
    timeout 300 ./adapter worker >> "$OUT/worker-b.log" 2>&1
    AFTER="$(node "$BP_HARNESS/takeover.mjs" claims "$OUT" "$JOB" 2>/dev/null || echo 0)"
    if [ "${AFTER:-0}" -gt "${BEFORE:-0}" ]; then
      SECOND=yes
      break
    fi
  done

  # the effect lands (before) or the response is written (after) while A is still frozen
  curl -sf -X POST "http://127.0.0.1:$PORT/release" >/dev/null
  kill -CONT -"$A" 2>/dev/null
  for _ in $(seq 1 240); do
    kill -0 "$A" 2>/dev/null || break
    sleep 0.5
  done
  if kill -0 "$A" 2>/dev/null; then
    A_TIMEOUT=yes
    kill -9 -"$A" 2>/dev/null
  fi
else
  echo "worker A was never frozen inside its effect request; the cell cannot test a takeover" >> "$OUT/worker-a.log"
  [ -n "$A" ] && kill -9 -"$A" 2>/dev/null
fi
t2=$(date +%s.%N)

./adapter dump > "$OUT/outputs.jsonl" 2>> "$OUT/worker-a.log"

node -e '
const [out, t0, t2] = process.argv.slice(1);
require("fs").writeFileSync(out, JSON.stringify({
  total_s: Math.round((Number(t2) - Number(t0)) * 1000) / 1000,
}, null, 2) + "\n");
' "$OUT/timing.json" "$t0" "$t2"

node "$BP_HARNESS/checker.mjs" --cell "$OUT" --manifest "$MANIFEST" --mode "$MODE" > "$OUT/check.log" 2>&1
rc=$?

node -e '
const fs = require("fs");
const [out, cell, mode, when, job, key, frozen, before, second, aTimeout] = process.argv.slice(1);
let status = "ok";
let reason = null;
if (frozen !== "yes") { status = "invalid"; reason = "worker A was never frozen inside its effect request"; }
else if (!job) { status = "invalid"; reason = "the held effect key has no job in the submissions ledger"; }
else if (second !== "yes") { status = "invalid"; reason = "no second worker claimed the held job"; }
fs.writeFileSync(out, JSON.stringify({
  cell, mode, when, status, invalid_reason: reason,
  held_job: job || null, held_effect_key: key || null,
  worker_frozen: frozen === "yes",
  claims_before_takeover: Number(before) || 0,
  takeover_observed: second === "yes",
  stale_worker_timed_out: aTimeout === "yes",
}, null, 2) + "\n");
' "$OUT/takeover.json" "$CELL" "$MODE" "$WHEN" "$JOB" "$HELD_KEY" "$FROZEN" "$BEFORE" "$SECOND" "$A_TIMEOUT"

kill "$RECEIVER_PID" 2>/dev/null
rm -f "$OUT/receiver.pid"
echo "$CELL mode=$MODE when=$WHEN frozen=$FROZEN takeover=$SECOND a_timeout=$A_TIMEOUT rc=$rc"
exit $rc
