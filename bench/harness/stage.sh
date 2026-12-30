#!/usr/bin/env bash
# Stage the workload: download one real hour of GH Archive and split it into plain JSONL shards of
# 1000 events. Manifests are built from the shards with harness/mkmanifest.mjs.
#
# This is not part of a measured run. The shards are already staged on the reference host and a run
# never re-downloads them; this script is kept so the dataset can be rebuilt from scratch.
#
# Ported from /data/workspace/bp-bench/suite/stage.sh.
set -euo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/env.sh"

D="$BP_BENCH_DATA"
HOUR=2023-02-08-0
mkdir -p "$D/shards" "$D/dl"

F="$D/dl/$HOUR.json.gz"
if [ ! -s "$F" ]; then
  curl -sSL --retry 3 -o "$F" "https://data.gharchive.org/$HOUR.json.gz"
fi
(cd "$D/dl" && sha256sum "$HOUR.json.gz" | tee SHA256SUMS)

rm -f "$D"/shards/s*
gunzip -c "$F" | split -l 1000 -d -a 6 - "$D/shards/s"
echo "shards: $(ls "$D/shards" | wc -l)"
echo "bytes:  $(du -sh "$D/shards" | cut -f1)"
echo "manifests: node $BP_HARNESS/mkmanifest.mjs $D/shards $D 60 && node $BP_HARNESS/mkmanifest.mjs $D/shards $D 173"
