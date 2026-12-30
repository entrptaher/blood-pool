#!/usr/bin/env bash
# Run the correctness matrix for one adapter: clean, four crash points and lost acknowledgements,
# each in both receiver modes. 12 cells.
#
# usage: matrix.sh <adapter-dir> <name> [manifest]
#
# Ported from /data/workspace/bp-bench/suite/matrix.sh. Two differences, both additive: the summary
# carries the adapter, cell and tag columns so several adapters can share one table, and a cell
# that produced no check.json is written as an ERROR row instead of silently disappearing.
set -uo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/env.sh"

ADAPTER_DIR="$(cd "$1" && pwd)"
NAME="$2"
MANIFEST="${3:-$BP_BENCH_MANIFEST}"
MANIFEST="$(cd "$(dirname "$MANIFEST")" && pwd)/$(basename "$MANIFEST")"
SUMMARY="$BP_BENCH_RESULTS/summary-$NAME.tsv"
mkdir -p "$BP_BENCH_RESULTS"

# one receiver port per adapter, so several matrices can run side by side
if [ -z "${BP_RECEIVER_PORT:-}" ]; then
  BP_RECEIVER_PORT="$(bench_port "$NAME" 8100)"
fi
export BP_RECEIVER_PORT
echo "adapter=$NAME version=$(bench_version "$NAME") port=$BP_RECEIVER_PORT manifest=$MANIFEST"

printf 'adapter\tcell\ttag\tmode\tfault\tverdict\tjobs\tcompleted\theld\tdup_keys\taccepted\tqueries\tviolations\n' > "$SUMMARY"

run() {
  local tag="$1" mode="$2" fault="$3" after="$4" lose="$5" sleeps="$6"
  local cell="$NAME-$tag-$mode"
  LOSE_ACK_EVERY="$lose" BP_RECOVER_SLEEPS="$sleeps" \
    bash "$BP_HARNESS/run_cell.sh" "$ADAPTER_DIR" "$cell" "$mode" "$fault" "$after" "$MANIFEST" \
    > "$BP_BENCH_RESULTS/$cell.out" 2>&1
  local rc=$?
  node -e '
    const fs = require("fs");
    const [file, adapter, cell, tag, mode, fault] = process.argv.slice(1);
    const base = [adapter, cell, tag, mode, fault];
    if (!fs.existsSync(file)) {
      console.log([...base, "ERROR", "-", "-", "-", "-", "-", "-", "no check.json"].join("\t"));
      process.exit(0);
    }
    const r = JSON.parse(fs.readFileSync(file, "utf8"));
    console.log([
      ...base, r.verdict, r.jobs, r.states.completed || 0, r.held, r.duplicate_effect_keys,
      r.accepted_effects, (r.receiver.query_found || 0) + (r.receiver.query_missing || 0),
      r.violations.map((v) => v.code).join("|") || "-",
    ].join("\t"));
  ' "$BP_BENCH_RESULTS/$cell/check.json" "$NAME" "$cell" "$tag" "$mode" "$fault" >> "$SUMMARY"
  echo "$cell rc=$rc $(tail -1 "$SUMMARY")"
}

for mode in dedupe no-dedupe; do
  run "clean" "$mode" none 1 0 "1"
  for f in after_claim mid_work after_effect_before_ack after_output_before_ack; do
    run "$f" "$mode" "$f" 1 0 "5 15 30"
  done
  run "lostack" "$mode" none 1 7 "1"
done

echo "--- $SUMMARY"
cat "$SUMMARY"
