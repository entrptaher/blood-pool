#!/usr/bin/env bash
# Build a throwaway, offline guest on a Debian x86-64 test host.
# Usage: bash make-guest.sh /path/to/vmlinuz /path/to/static-busybox [offline-fixture.html]
set -euo pipefail
# cpio assigns all guest files to root. The unprivileged guest browser
# must be able to traverse /bin and execute the shell under a private host umask.
umask 022
: "${1:?kernel file required}" "${2:?static busybox required}"
[[ ! -e guest && ! -e initrd && ! -e kernel ]] || { echo "Use an empty directory" >&2; exit 1; }
mkdir -p guest/{bin,proc,sys,tmp,dev,etc,run,home,usr/lib,usr/share}
cp "$2" guest/bin/busybox
ln -sf busybox guest/bin/sh
cp -a /usr/lib/chromium guest/usr/lib/
cp -a /etc/fonts guest/etc/
cp --parents /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf guest/
ldd /usr/lib/chromium/chromium |awk '{for(i=1;i<=NF;i++)if($i ~ "^/") print $i}' |xargs -r cp -L --parents -t guest/
printf 'root:x:0:0:root:/root:/bin/sh\nbrowser:x:1000:1000:Browser:/home:/bin/sh\n' > guest/etc/passwd
printf 'root:x:0:\nbrowser:x:1000:\n' > guest/etc/group
printf '127.0.0.1 localhost guest\n' >guest/etc/hosts
cat >guest/proof.html <<'EOF'
<!doctype html><input id="draft"><script>
const id=crypto.randomUUID();
const input=document.querySelector('input');
input.value='draft-'+crypto.randomUUID();
let n=0;
function report(){ console.log("ACTIVE id="+id+" value="+input.value+" tick="+(++n)); }
report();
setInterval(report,1000);
</script>
EOF
if [[ -n "${3:-}" ]]; then cp "$3" guest/proof.html; fi
cat >guest/init <<'EOF'
#!/bin/sh
/bin/busybox --install -s /bin
export PATH=/bin HOME=/home TMPDIR=/tmp
mount -t devtmpfs devtmpfs /dev
exec </dev/console >/dev/console 2>&1
mount -t proc proc /proc
mount -t sysfs sysfs /sys
mkdir -p /dev/shm
mount -t tmpfs tmpfs /dev/shm
chmod 1777 /tmp /dev/shm
chown 1000:1000 /home
if [ -c /dev/ttyS1 ]; then
  # Optional replication lab input. Accept only a 128-bit hex value.
  touch /inbox.js
  stty -F /dev/ttyS1 raw -echo
  (while IFS= read -r value; do
    case "$value" in *[!0-9a-f]*) continue;; esac
    [ "${#value}" = 32 ] || continue
    printf "accept('%s');" "$value" > /inbox.tmp
    mv /inbox.tmp /inbox.js
  done < /dev/ttyS1) &
fi
echo 'Guest booted'
su browser -c 'exec /usr/lib/chromium/chromium --no-first-run --no-default-browser-check --disable-background-networking --disable-gpu --disable-software-rasterizer --disable-dev-shm-usage --headless --enable-logging=stderr --user-data-dir=/home/profile file:///proof.html'
echo 'Browser stopped'
sleep 600
EOF
chmod 755 guest/init
cp "$1" kernel
(cd guest && find . -print0|LC_ALL=C sort -z|cpio -o -0 -H newc -R 0:0 --reproducible > ../initrd)
