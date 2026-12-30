#!/usr/bin/env bash
# Run from the package root on the reference host via bprun.sh.
set -euo pipefail
export BP_BENCH_RESULTS=/data/workspace/bp-bench/bp-results
export BP_BENCH_STATE=/data/workspace/bp-bench/bp-state
unset BP_RECEIVER_PORT
out="$BP_BENCH_STATE/throughput"
mkdir -p "$out"
node_modules/.bin/tsc -p bench/throughput/tsconfig.json
sha256sum bench/throughput/{measure.sh,run.mjs,attempt.mjs,tsconfig.json} bench/adapters/bp/database.mjs \
  src/{index,worker,contract,ports}.ts src/{control,core,effects,effects/drivers,sandbox,sdk,db}/*.ts \
  src/db/schema.sql > "$out/inputs.sha256"
setsid --wait node bench/throughput/run.mjs "$out" > "$out/worker.log" 2>&1 || {
  rc=$?
  tail -n 25 "$out/worker.log" >&2
  exit "$rc"
}
cat "$out/results.json"
