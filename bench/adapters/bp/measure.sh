#!/usr/bin/env bash
# Run from the package root on the reference host via bprun.sh.
set -euo pipefail
export BP_BENCH_RESULTS=/data/workspace/bp-bench/bp-results
export BP_BENCH_STATE=/data/workspace/bp-bench/bp-state
unset BP_RECEIVER_PORT
node_modules/.bin/tsc -p bench/adapters/bp/tsconfig.json
mkdir -p "$BP_BENCH_RESULTS"
files=(bench/README.md bench/CONTRACT.md bench/run.sh bench/harness/*)
stat -c $'%Y\t%n' "${files[@]}" > "$BP_BENCH_RESULTS/harness-mtimes.tsv"
sha256sum "${files[@]}" bench/adapters/bp/{adapter,database.mjs,package.json,VERSION,tsconfig.json,measure.sh} \
  src/{contract,ports}.ts src/core/{store,sql,errors,json}.ts src/db/{migrate.ts,pool.ts,schema.sql} \
  src/effects/{index,engine,drivers/http}.ts /data/workspace/bp-bench/data/manifest-60.json \
  > "$BP_BENCH_RESULTS/inputs.sha256"
bash bench/run.sh --adapters bp --jobs 1 --results "$BP_BENCH_RESULTS"
cat "$BP_BENCH_RESULTS/summary.tsv"
