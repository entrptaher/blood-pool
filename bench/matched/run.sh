#!/usr/bin/env bash
# Requires dedicated, disposable PostgreSQL and Redis services. Each queue has a unique name.
set -euo pipefail
: "${BP_BENCH_MANIFEST:?}" "${BP_POSTGRES_CGROUP:?}" "${BP_REDIS_CGROUP:?}"
export BP_APP_CGROUP=self
for task in ${TASKS:-queue http archive}; do
  case "$task" in queue) size=600;; http) size=360;; archive) size=60;; *) exit 2;; esac
  for lanes in ${LANES:-1 8}; do
    engines=(bp-stock bullmq bp pgboss)
    if ((lanes > 1)); then engines+=(bp-batch); fi
    count=${#engines[@]}
    for ((round=1; round<=${ROUNDS:-$count}; round++)); do
      for ((i=0; i<count; i++)); do
        kind=${engines[(i+round-1)%count]}
        systemd-run --user --scope --quiet timeout 120s node bench/matched/trial.mjs \
          "$kind" "$task" "$lanes" "${SMOKE_SIZE:-$size}" "$round"
      done
    done
  done
done
