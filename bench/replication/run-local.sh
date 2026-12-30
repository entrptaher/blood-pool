#!/usr/bin/env bash
# With two disposable VMs on one Linux host. Run from a clean directory
# containing kernel and initrd built using guest.html.
set -euo pipefail
umask 077
lab=$(cd "$(dirname "$0")" && pwd)
id="bp-zl-$(date +%s%N)"
export QEMU="${QEMU:-$(command -v qemu-system-x86_64)}"
[[ -x "$QEMU" && -s kernel && -s initrd && ! -e evidence && ! -e colo11.sock ]]
case "${1:-}" in ''|--lose-backup) ;; *) exit 2 ;; esac
cleanup() {
  for role in primary secondary; do
    systemctl --user stop "$id-$role" 2>/dev/null || :
  done
}
trap cleanup EXIT
mkdir primary secondary
for role in secondary primary; do
  ln -s ../kernel ../initrd "$role/"
  args=()
  if [[ $role == secondary ]]; then args=(-incoming defer); fi
  systemd-run --user --collect --unit="$id-$role" --working-directory="$PWD/$role" \
    --setenv=QEMU="$QEMU" bash "$lab/launch.sh" "${args[@]}" -trace enable=colo_vm_state_change,file=trace
done
python3 "$lab/colo.py" start
python3 "$lab/colo.py" trial "$id-primary" "$@"
