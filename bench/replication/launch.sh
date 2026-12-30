#!/usr/bin/env bash
# Run from a private directory containing kernel and initrd. No NIC or disk.
set -euo pipefail
exec "${QEMU:-qemu-system-x86_64}" -machine pc -accel tcg -cpu max -m 1792 -smp 2 \
  -nodefaults -display none -serial file:serial -qmp unix:mon,server=on,wait=off \
  -nic none -no-reboot -kernel kernel -initrd initrd \
  -append 'console=ttyS0 quiet panic=-1 random.trust_cpu=on' "$@"
