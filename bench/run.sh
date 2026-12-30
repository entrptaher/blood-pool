#!/usr/bin/env bash
# Run every cell for every adapter and write bench/results/*.tsv plus a summary.
#
#   bench/run.sh [--adapters a,b] [--jobs N] [--phase crash|takeover|all]
#                [--results DIR] [--lease-ms N] [--no-bootstrap]
#
# Defaults: every adapter in harness/env.sh, 4 adapters at a time, both matrices, results in
# bench/results. The run is idempotent: each cell clears its own ledgers and the adapter's own
# store before it starts.
#
# Under bprun the synced tree is wiped on every sync, so pass --results pointing outside it, e.g.
#   BP_REMOTE_DIR=/data/workspace/bp-bench/port BP_SKIP_NODE_MODULES=1 BP_SKIP_SHARED=1 \
#     /tmp/bp-suite/bprun.sh bench bench -- @/abs/path/to/script.sh
set -uo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/harness/env.sh"

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

ADAPTERS_CSV=""
JOBS=4
PHASE=all
RESULTS=""
LEASE=2000
BOOTSTRAP=1

while [ "$#" -gt 0 ]; do
  case "$1" in
    --adapters) ADAPTERS_CSV="$2"; shift 2 ;;
    --jobs | -j) JOBS="$2"; shift 2 ;;
    --phase) PHASE="$2"; shift 2 ;;
    --results) RESULTS="$2"; shift 2 ;;
    --lease-ms) LEASE="$2"; shift 2 ;;
    --no-bootstrap) BOOTSTRAP=0; shift ;;
    -h | --help) usage; exit 0 ;;
    *) echo "run.sh: unknown argument: $1" >&2; exit 2 ;;
  esac
done

case "$PHASE" in
  all | crash | takeover) ;;
  *) echo "run.sh: --phase must be all, crash or takeover" >&2; exit 2 ;;
esac

[ -n "$RESULTS" ] && export BP_BENCH_RESULTS="$RESULTS"
mkdir -p "$BP_BENCH_RESULTS"

if [ -n "$ADAPTERS_CSV" ]; then
  IFS=',' read -r -a ADAPTERS <<< "$ADAPTERS_CSV"
else
  ADAPTERS=("${BP_BENCH_ADAPTERS[@]}")
fi

STARTED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "run: started $STARTED"
echo "run: results $BP_BENCH_RESULTS"
echo "run: adapters ${ADAPTERS[*]}"
echo "run: phase $PHASE, $JOBS at a time, lease ${LEASE}ms, manifest $BP_BENCH_MANIFEST"

if [ "$BOOTSTRAP" = 1 ]; then
  bash "$BP_HARNESS/bootstrap.sh" "${ADAPTERS[@]}"
else
  echo "run: bootstrap skipped, reusing $BP_BENCH_RESULTS/bootstrap.tsv"
fi

READY=()
while IFS=$'\t' read -r name status detail; do
  [ "$name" = "adapter" ] && continue
  [ -z "$name" ] && continue
  if [ "$status" = "ready" ]; then
    READY+=("$name")
  else
    echo "run: skipping $name ($status: $detail)"
  fi
done < "$BP_BENCH_RESULTS/bootstrap.tsv"

run_adapter() {
  local name="$1"
  local dir="$BP_BENCH_ROOT/adapters/$name"
  local rc=0
  {
    echo "=== $name $(bench_version "$name") $(date -u +%FT%TZ)"
    if [ "$PHASE" = all ] || [ "$PHASE" = crash ]; then
      bash "$BP_HARNESS/matrix.sh" "$dir" "$name" "$BP_BENCH_MANIFEST" || rc=$?
    fi
    if [ "$PHASE" = all ] || [ "$PHASE" = takeover ]; then
      bash "$BP_HARNESS/takeover_matrix.sh" "$dir" "$name" "$BP_BENCH_MANIFEST" "$LEASE" || rc=$?
    fi
    echo "=== $name finished rc=$rc $(date -u +%FT%TZ)"
  } > "$BP_BENCH_RESULTS/run-$name.log" 2>&1
  echo "run: $name finished rc=$rc (log: run-$name.log)"
  return $rc
}

i=0
for name in "${READY[@]}"; do
  run_adapter "$name" &
  i=$(( i + 1 ))
  if [ "$i" -ge "$JOBS" ]; then
    wait
    i=0
  fi
done
wait

FINISHED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
node -e '
const fs = require("fs");
const [out, started, finished, results, phase, jobs, lease, manifest, ...adapters] = process.argv.slice(1);
fs.writeFileSync(out, JSON.stringify({
  started, finished, results, phase,
  jobs_in_parallel: Number(jobs),
  takeover_lease_ms: Number(lease),
  manifest,
  adapters,
  node: process.version,
}, null, 2) + "\n");
' "$BP_BENCH_RESULTS/run.json" "$STARTED" "$FINISHED" "$BP_BENCH_RESULTS" "$PHASE" "$JOBS" "$LEASE" \
  "$BP_BENCH_MANIFEST" "${ADAPTERS[@]}"

node "$BP_HARNESS/summarize.mjs" "$BP_BENCH_RESULTS" "$(IFS=,; echo "${ADAPTERS[*]}")"
rc=$?
echo "run: finished $FINISHED rc=$rc"
exit $rc
