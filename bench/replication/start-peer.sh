#!/usr/bin/env bash
# Start secondary first, then primary on a different test host.
# Use an isolated working directory per run with kernel, initrd and key.
set -euo pipefail
umask 077
role=${1:?primary or secondary}
channel=${2:?fresh shared directory}
unit=${3:?bp-zl-<numeric id>}
fixture=${4:-challenge}
[[ "$unit" =~ ^bp-zl-[0-9]+$ && "$channel" == /* && -d "$channel" ]]
[[ "$role" == primary || "$role" == secondary ]]
[[ -s kernel && -s initrd && -s key && ! -e colo11.sock && ! -e evidence ]]
lab=$(cd "$(dirname "$0")" && pwd)
export QEMU="${QEMU:-$(command -v qemu-system-x86_64)}"
args=(-trace enable=colo_vm_state_change,file=trace)
if [[ "$fixture" == challenge ]]; then
  args+=(-chardev socket,id=inputs,path=input,server=on,wait=off -serial chardev:inputs)
  ready='PROOF '
  delay=3000
elif [[ "$fixture" == ticks ]]; then
  ready='ACTIVE id'
  delay=2000
else
  exit 2
fi
start_link() {
  systemd-run --user --collect --unit="$unit-link" --working-directory="$PWD" \
    node "$lab/link.mjs" "$role" "$channel"
}
mkdir "$role"
ln -s ../kernel ../initrd "$role/"
if [[ $role == primary ]]; then start_link; else args+=(-incoming defer); fi
systemd-run --user --collect --unit="$unit-$role" --working-directory="$PWD/$role" \
  --setenv=QEMU="$QEMU" bash "$lab/launch.sh" "${args[@]}"
(
  cd "$role"
  for _ in {1..120}; do [[ -S mon ]] && break; sleep 0.25; done
  python3 "$lab/qmp.py" '{"execute":"migrate-set-capabilities","arguments":{"capabilities":[{"capability":"return-path","state":true},{"capability":"x-colo","state":true}]}}'
  if [[ $role == secondary ]]; then
    python3 "$lab/qmp.py" '{"execute":"migrate-incoming","arguments":{"uri":"unix:../colo11.sock"}}'
  else
    for _ in {1..90}; do grep -qa "$ready" serial && break; sleep 1; done
    grep -qa "$ready" serial
    python3 "$lab/qmp.py" '{"execute":"migrate-set-parameters","arguments":{"x-checkpoint-delay":'"${delay}"',"max-bandwidth":536870912,"downtime-limit":1000}}' \
      '{"execute":"migrate","arguments":{"uri":"unix:../colo11.sock"}}'
  fi
)
if [[ $role == secondary ]]; then start_link; fi
