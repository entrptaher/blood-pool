#!/usr/bin/env bash
# Shared configuration for the Blood Pool correctness harness. Source this, never execute it.
#
# Every root is an environment override, so the same scripts run inside the reference bench tree
# on the reference host and in any other checkout. Nothing in this file writes anything.
#
# Ported from /data/workspace/bp-bench/suite, where these paths were hardcoded to
# /data/workspace/bp-bench.

BP_BENCH_ROOT="${BP_BENCH_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
BP_HARNESS="${BP_HARNESS:-$BP_BENCH_ROOT/harness}"

# Where measured results go. bprun wipes the synced tree ($REMOTE/bench) on every sync, so a run
# driven by bprun passes BP_BENCH_RESULTS pointing outside it.
BP_BENCH_RESULTS="${BP_BENCH_RESULTS:-$BP_BENCH_ROOT/results}"

# Workload input: the GH Archive shards and the manifests built from them.
BP_BENCH_DATA="${BP_BENCH_DATA:-/data/workspace/bp-bench/data}"
BP_BENCH_MANIFEST="${BP_BENCH_MANIFEST:-$BP_BENCH_DATA/manifest-60.json}"

# Per-adapter durable state (filesystem queues, sqlite stores). Deliberately not the reference
# suite's own stores: a port run must never clobber the published artefacts.
BP_BENCH_STATE="${BP_BENCH_STATE:-/data/workspace/bp-bench/port/state}"

# The reference suite on the host, read only: the competitor node_modules, the dbos virtualenv and
# the blood toolchain live there.
BP_BENCH_SUITE="${BP_BENCH_SUITE:-/data/workspace/bp-bench/suite}"
BP_BENCH_NODE_MODULES="${BP_BENCH_NODE_MODULES:-/data/workspace/bp-bench/node_modules}"
BP_BLOOD_HOME="${BP_BLOOD_HOME:-/data/workspace/bp-bench/blood}"
BP_BLOOD_TOOLCHAIN="${BP_BLOOD_TOOLCHAIN:-0.0.26}"
BP_DBOS_PYTHON="${BP_DBOS_PYTHON:-$BP_BENCH_SUITE/adapters/dbos/.venv/bin/python}"

# Adapters in the order the runner measures them. The position fixes the receiver port, so two
# adapters can never be given the same one.
BP_BENCH_ADAPTERS=(fsq naive pgboss pgboss_intent bullmq river dbos bpmin bloodjobs varmq bp)

# bench_port <adapter> <base> -> a receiver port no other adapter in the list uses
bench_port() {
  local adapter="$1" base="$2" i=0 a
  for a in "${BP_BENCH_ADAPTERS[@]}"; do
    if [ "$a" = "$adapter" ]; then
      echo $(( base + i ))
      return 0
    fi
    i=$(( i + 1 ))
  done
  echo $(( base + $(printf '%s' "$adapter" | cksum | cut -d' ' -f1) % 400 ))
}

# bench_store <adapter> -> that adapter's own state directory
bench_store() { echo "$BP_BENCH_STATE/$1"; }

# bench_version <adapter> -> the recorded version of what was measured
bench_version() {
  local file="$BP_BENCH_ROOT/adapters/$1/VERSION"
  if [ -f "$file" ]; then head -1 "$file"; else echo unknown; fi
}
