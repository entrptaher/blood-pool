#!/usr/bin/env bash
# Follow-up experiment. The total number of active jobs stays at eight.
set -euo pipefail
export BP_APP_CGROUP=self
widths=(1 2 4)
for round in 1 2 3 4 5 6; do
  for i in 0 1 2; do
    groups=${widths[(i+round-1)%3]}
    BP_GROUPS=$groups systemd-run --user --scope --quiet timeout 120s \
      node bench/matched/trial.mjs bp-batch http 8 360 "$round" | jq -c --argjson groups "$groups" '. + {groups:$groups}'
  done
done
