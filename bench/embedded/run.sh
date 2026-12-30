#!/usr/bin/env bash
# Requires a disposable, dedicated Postgres instance. Each pg trial uses
# a fresh schema. Put disk databases on the workspace filesystem, not /tmp.
set -euo pipefail
: "${BP_BENCH_MANIFEST:?}" "${BP_POSTGRES_CGROUP:?}" "${DATABASE_URL:?}"
export BP_APP_CGROUP=self BP_REDIS_CGROUP=off BP_GROUPS=1
pg_group=$BP_POSTGRES_CGROUP
root=$(mktemp -d "$PWD/.bp-embedded.XXXXXXXX")
trap 'rm -rf -- "$root"' EXIT
backends=(postgres memory disk)
for task in ${TASKS:-queue http archive}; do
  case "$task" in queue) size=240;; http) size=120;; archive) size=60;; *) exit 2;; esac
  for ((round=1; round<=${ROUNDS:-3}; round++)); do
    for kind in bp-stock bp-batch; do
      for ((i=0; i<3; i++)); do
        backend=${backends[(i+round-1)%3]}
        export BP_POSTGRES_CGROUP=off
        if [[ $backend == postgres ]]; then export BP_POSTGRES_CGROUP=$pg_group; fi
        export BP_BENCH_DISK="$root/cluster"
        systemd-run --user --scope --quiet timeout 120s node bench/matched/trial.mjs \
          "$kind" "$task" 8 "${SMOKE_SIZE:-$size}" "$round" "$backend"
        if [[ $backend == disk ]]; then rm -rf -- "$BP_BENCH_DISK"; fi
      done
    done
  done
done
