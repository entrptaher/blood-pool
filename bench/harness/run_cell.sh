#!/usr/bin/env bash
# Run one correctness cell: start the receiver, submit, run a worker with an injected fault, then
# recover, then verify the four ledgers.
#
# usage: run_cell.sh <adapter-dir> <cell-name> [mode] [fault] [fault-after] [manifest]
#
# Ported from /data/workspace/bp-bench/suite/run_cell.sh. Behaviour is unchanged; the roots come
# from harness/env.sh and the adapter's own state directory is exported as BP_STORE.
set -uo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/env.sh"

ADAPTER_DIR="$(cd "$1" && pwd)"
ADAPTER_NAME="$(basename "$ADAPTER_DIR")"
CELL="$2"
MODE="${3:-dedupe}"
FAULT="${4:-none}"
FAULT_AFTER="${5:-1}"
MANIFEST="${6:-$BP_BENCH_MANIFEST}"
MANIFEST="$(cd "$(dirname "$MANIFEST")" && pwd)/$(basename "$MANIFEST")"
LOSE="${LOSE_ACK_EVERY:-0}"
SLEEPS="${BP_RECOVER_SLEEPS:-5 15 30}"
PORT="${BP_RECEIVER_PORT:-8099}"
[ "$FAULT" = "none" ] && FAULT=""

OUT="$BP_BENCH_RESULTS/$CELL"
mkdir -p "$OUT"
: > "$OUT/worker.log"
rm -f "$OUT"/submissions.jsonl "$OUT"/attempts.jsonl "$OUT"/outputs.jsonl \
      "$OUT"/accepted.jsonl "$OUT"/receiver-attempts.jsonl "$OUT"/check.json "$OUT"/timing.json

if [ ! -x "$ADAPTER_DIR/adapter" ]; then
  echo "no executable adapter in $ADAPTER_DIR" | tee -a "$OUT/worker.log" >&2
  exit 3
fi

# only ever touch the receiver this cell owns, so cells can run side by side
if [ -f "$OUT/receiver.pid" ]; then
  kill "$(cat "$OUT/receiver.pid")" 2>/dev/null
  rm -f "$OUT/receiver.pid"
fi
BP_OUT="$OUT" BP_RECEIVER_PORT="$PORT" BP_RECEIVER_MODE="$MODE" BP_LOSE_ACK_EVERY="$LOSE" \
  nohup node "$BP_HARNESS/receiver.mjs" > "$OUT/receiver.log" 2>&1 &
RECEIVER_PID=$!
echo "$RECEIVER_PID" > "$OUT/receiver.pid"
for _ in $(seq 1 40); do
  curl -sf "http://127.0.0.1:$PORT/stats" >/dev/null && break
  sleep 0.25
done

export BP_OUT="$OUT" BP_RECEIVER_URL="http://127.0.0.1:$PORT"
export BP_STORE="$(bench_store "$ADAPTER_NAME")"
mkdir -p "$BP_STORE"
cd "$ADAPTER_DIR" || exit 2

t0=$(date +%s.%N)
./adapter reset >> "$OUT/worker.log" 2>&1
./adapter submit "$MANIFEST" >> "$OUT/worker.log" 2>&1
t1=$(date +%s.%N)

BP_FAULT="$FAULT" BP_FAULT_AFTER="$FAULT_AFTER" ./adapter worker >> "$OUT/worker.log" 2>&1
echo "worker fault='${FAULT}' exit=$?" >> "$OUT/worker.log"

for s in $SLEEPS; do
  sleep "$s"
  ./adapter worker >> "$OUT/worker.log" 2>&1
  echo "recover pass after ${s}s exit=$?" >> "$OUT/worker.log"
done
t2=$(date +%s.%N)

./adapter dump > "$OUT/outputs.jsonl" 2>> "$OUT/worker.log"

node -e '
const [out, t0, t1, t2] = process.argv.slice(1).map((v, i) => (i === 0 ? v : Number(v)));
require("fs").writeFileSync(out, JSON.stringify({
  submit_s: Math.round((t1 - t0) * 1000) / 1000,
  drain_s: Math.round((t2 - t1) * 1000) / 1000,
}, null, 2) + "\n");
' "$OUT/timing.json" "$t0" "$t1" "$t2"

node "$BP_HARNESS/checker.mjs" --cell "$OUT" --manifest "$MANIFEST" --mode "$MODE"
rc=$?
kill "$RECEIVER_PID" 2>/dev/null
rm -f "$OUT/receiver.pid"
exit $rc
