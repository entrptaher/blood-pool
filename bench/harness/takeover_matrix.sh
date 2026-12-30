#!/usr/bin/env bash
# Split-brain matrix for one adapter: the withheld-acknowledgement takeover and the in-flight
# request takeover, in both receiver modes. 4 cells.
#
# usage: takeover_matrix.sh <adapter-dir> <name> [manifest] [lease-ms]
#
# Ported from /data/workspace/bp-bench/suite/takeover_matrix.sh, with the same additive changes as
# matrix.sh.
set -uo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/env.sh"

ADAPTER_DIR="$(cd "$1" && pwd)"
NAME="$2"
MANIFEST="${3:-$BP_BENCH_MANIFEST}"
MANIFEST="$(cd "$(dirname "$MANIFEST")" && pwd)/$(basename "$MANIFEST")"
LEASE="${4:-2000}"
SUMMARY="$BP_BENCH_RESULTS/summary-takeover-$NAME.tsv"
mkdir -p "$BP_BENCH_RESULTS"

if [ -z "${BP_RECEIVER_PORT:-}" ]; then
  BP_RECEIVER_PORT="$(bench_port "$NAME" 8500)"
fi
export BP_RECEIVER_PORT
echo "adapter=$NAME version=$(bench_version "$NAME") port=$BP_RECEIVER_PORT lease=$LEASE manifest=$MANIFEST"

printf 'adapter\tcell\ttag\tmode\twhen\tstatus\ttakeover\tverdict\tjobs\tcompleted\theld\tdup_keys\taccepted\tqueries\tviolations\n' > "$SUMMARY"

run() {
  local when="$1" mode="$2"
  local tag="takeover-$when"
  local cell="$NAME-$tag-$mode"
  bash "$BP_HARNESS/run_takeover.sh" "$ADAPTER_DIR" "$cell" "$mode" "$when" "$LEASE" "$MANIFEST" \
    > "$BP_BENCH_RESULTS/$cell.out" 2>&1
  local rc=$?
  node -e '
    const fs = require("fs");
    const [dir, adapter, cell, tag, mode, when] = process.argv.slice(1);
    const base = [adapter, cell, tag, mode, when];
    const check = dir + "/check.json";
    const take = dir + "/takeover.json";
    if (!fs.existsSync(check) || !fs.existsSync(take)) {
      console.log([...base, "ERROR", "-", "ERROR", "-", "-", "-", "-", "-", "-", "no check.json or takeover.json"].join("\t"));
      process.exit(0);
    }
    const r = JSON.parse(fs.readFileSync(check, "utf8"));
    const t = JSON.parse(fs.readFileSync(take, "utf8"));
    console.log([
      adapter, cell, tag, r.mode, when, t.status, t.takeover_observed ? "yes" : "no", r.verdict,
      r.jobs, r.states.completed || 0, r.held, r.duplicate_effect_keys, r.accepted_effects,
      (r.receiver.query_found || 0) + (r.receiver.query_missing || 0),
      r.violations.map((v) => v.code).join("|") || "-",
    ].join("\t"));
  ' "$BP_BENCH_RESULTS/$cell" "$NAME" "$cell" "$tag" "$mode" "$when" >> "$SUMMARY"
  echo "$cell rc=$rc $(tail -1 "$SUMMARY")"
}

for when in after before; do
  for mode in no-dedupe dedupe; do
    run "$when" "$mode"
  done
done

echo "--- $SUMMARY"
cat "$SUMMARY"
