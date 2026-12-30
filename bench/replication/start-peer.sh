#!/usr/bin/env bash
# Start secondary first, then primary on a different test host.
# Use an isolated working directory per run with kernel, initrd and key.
set -euo pipefail
umask 077
role=${1:?primary or secondary}
channel=${2:?fresh shared directory or tls}
unit=${3:?bp-zl-<numeric id>}
fixture=${4:-challenge}
[[ "$unit" =~ ^bp-zl-[0-9]+$ ]]
[[ "$role" == primary || "$role" == secondary ]]
[[ -s kernel && -s initrd && ! -e colo11.sock && ! -e evidence ]]
uri=unix:../colo11.sock
if [[ $channel == tls ]]; then
  [[ $# == 7 && $7 == /* && -d $7 ]]
  peer=$5 port=$6 cert=$7
  uri=unix:colo11.sock
else
  [[ "$channel" == /* && -d "$channel" && -s key ]]
fi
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
  if [[ $channel == tls ]]; then
    systemd-run --user --collect --property=UMask=0077 --unit="$unit-$role-link" --working-directory="$PWD/$role" \
      node "$lab/stream.mjs" "$role" "$peer" "$port" "$unit" "$cert"
    if [[ $role == primary ]]; then
      for _ in {1..100}; do [[ -S primary/colo11.sock ]] && break; sleep .1; done
      [[ -S primary/colo11.sock ]]
    fi
    return
  fi
  systemd-run --user --collect --property=UMask=0077 --unit="$unit-link" --working-directory="$PWD" \
    node "$lab/link.mjs" "$role" "$channel"
}
mkdir "$role"
ln -s ../kernel ../initrd "$role/"
if [[ $role == primary ]]; then start_link; else args+=(-incoming defer); fi
systemd-run --user --collect --property=UMask=0077 --unit="$unit-$role" --working-directory="$PWD/$role" \
  --setenv=QEMU="$QEMU" bash "$lab/launch.sh" "${args[@]}"
(
  cd "$role"
  for _ in {1..120}; do [[ -S mon ]] && break; sleep 0.25; done
  python3 "$lab/qmp.py" '{"execute":"migrate-set-capabilities","arguments":{"capabilities":[{"capability":"return-path","state":true},{"capability":"x-colo","state":true}]}}'
  if [[ $role == secondary ]]; then
    python3 "$lab/qmp.py" '{"execute":"migrate-incoming","arguments":{"uri":"'"$uri"'"}}'
  else
    for _ in {1..90}; do grep -qa "$ready" serial && break; sleep 1; done
    grep -qa "$ready" serial
    python3 "$lab/qmp.py" '{"execute":"migrate-set-parameters","arguments":{"x-checkpoint-delay":'"${delay}"',"max-bandwidth":536870912,"downtime-limit":1000}}' \
      '{"execute":"migrate","arguments":{"uri":"'"$uri"'"}}'
  fi
)
if [[ $role == secondary ]]; then start_link; fi
