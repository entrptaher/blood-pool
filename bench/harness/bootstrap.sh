#!/usr/bin/env bash
# Prepare the adapter directories for a run: make them executable, give the Node adapters the
# competitor packages, create each adapter's state directory and compile the adapters that are
# built from source.
#
# usage: bootstrap.sh [adapter...]
#
# Nothing is installed and nothing outside bench/ and $BP_BENCH_STATE is written. An adapter that
# cannot be prepared is reported as `unavailable` with the reason, so the runner can report it as
# `unsupported` instead of producing a cell that measures a broken build. A directory that holds no
# `adapter` executable is reported as `slot-empty`, which is not a failure: it is the documented
# slot for an adapter that has not been written yet.
set -uo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/env.sh"

ADAPTERS=("$@")
[ "$#" -gt 0 ] || ADAPTERS=("${BP_BENCH_ADAPTERS[@]}")

mkdir -p "$BP_BENCH_RESULTS" "$BP_BENCH_STATE"
STATUS="${BP_BOOTSTRAP_STATUS:-$BP_BENCH_RESULTS/bootstrap.tsv}"
printf 'adapter\tstatus\tdetail\n' > "$STATUS"

LOG=""
note() {
  printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$STATUS"
  printf 'bootstrap: %-16s %-12s %s\n' "$1" "$2" "$3"
}

# link_node_modules <dir> <adapter>: the competitor packages are already on the host. Prefer the
# merged tree the reference host provides, fall back to the reference adapter's own node_modules.
# Never install.
link_node_modules() {
  local dir="$1" name="$2"
  if [ ! -e "$dir/node_modules" ]; then
    if [ -d "$BP_BENCH_NODE_MODULES" ]; then
      ln -s "$BP_BENCH_NODE_MODULES" "$dir/node_modules"
    elif [ -d "$BP_BENCH_SUITE/adapters/$name/node_modules" ]; then
      ln -s "$BP_BENCH_SUITE/adapters/$name/node_modules" "$dir/node_modules"
    fi
  fi
  [ -e "$dir/node_modules" ] || {
    echo "no node_modules to link ($BP_BENCH_NODE_MODULES)"
    return 1
  }
}

# build_go <dir> [ENV=VALUE...]: compile a Go adapter in place.
build_go() {
  local dir="$1"
  shift
  command -v go >/dev/null 2>&1 || {
    echo "go is not on PATH"
    return 1
  }
  (cd "$dir" && env "$@" go build -o adapter-bin .) > "$LOG" 2>&1 || {
    echo "go build failed, see $(basename "$LOG")"
    return 1
  }
}

# build_blood <dir>: compile a Blood adapter in place.
build_blood() {
  local dir="$1"
  if ! command -v blood >/dev/null 2>&1 && [ ! -x "$BP_BLOOD_HOME/blood" ]; then
    echo "no blood compiler at $BP_BLOOD_HOME"
    return 1
  fi
  (
    export PATH="$BP_BLOOD_HOME:$PATH"
    export BLOOD_TOOLCHAIN="$BP_BLOOD_TOOLCHAIN"
    cd "$dir/src" && blood build --release "$(basename "$dir").main" -o "$dir/src/bin/adapter-bin"
  ) > "$LOG" 2>&1 || {
    echo "blood build failed, see $(basename "$LOG")"
    return 1
  }
}

# check_python <interpreter> <module>
check_python() {
  [ -x "$1" ] || {
    echo "no python at $1"
    return 1
  }
  "$1" -c "import $2" > "$LOG" 2>&1 || {
    echo "$2 is not importable, see $(basename "$LOG")"
    return 1
  }
}

for name in "${ADAPTERS[@]}"; do
  dir="$BP_BENCH_ROOT/adapters/$name"
  LOG="$BP_BENCH_RESULTS/bootstrap-$name.log"
  reason=""

  if [ ! -d "$dir" ]; then
    note "$name" unavailable "no adapter directory"
    continue
  fi
  if [ ! -f "$dir/adapter" ]; then
    note "$name" slot-empty "documented slot, no adapter executable yet"
    continue
  fi
  chmod +x "$dir/adapter" 2>/dev/null || {
    note "$name" unavailable "cannot make the adapter executable"
    continue
  }
  mkdir -p "$(bench_store "$name")"

  case "$name" in
    pgboss | pgboss_intent | bullmq | bpmin)
      reason="$(link_node_modules "$dir" "$name")" || true
      ;;
    river)
      reason="$(build_go "$dir")" || true
      ;;
    varmq)
      reason="$(build_go "$dir" GOTOOLCHAIN=local)" || true
      ;;
    bloodjobs)
      reason="$(build_blood "$dir")" || true
      ;;
    dbos)
      reason="$(check_python "$BP_DBOS_PYTHON" dbos)" || true
      ;;
    fsq | naive) ;;
    bp)
      # The Blood Pool slot may be written in any language the harness already supports; detect it
      # from the files in the slot, so filling the slot in never means editing this script.
      if [ -f "$dir/package.json" ]; then
        reason="$(link_node_modules "$dir" "$name")" || true
      elif [ -f "$dir/go.mod" ]; then
        reason="$(build_go "$dir")" || true
      elif [ -f "$dir/src/package.blood" ]; then
        reason="$(build_blood "$dir")" || true
      fi
      ;;
    *)
      note "$name" unavailable "no bootstrap rule for this adapter"
      continue
      ;;
  esac

  if [ -n "$reason" ]; then
    note "$name" unavailable "$reason"
  else
    note "$name" ready "$(bench_version "$name")"
  fi
done
