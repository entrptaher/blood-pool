#!/usr/bin/env bash
# Deliberately separate from the networkless guest. Build in an empty directory.
set -euo pipefail
lab=$(cd "$(dirname "$0")/.." && pwd)
bash "$lab/../handoff/make-guest.sh" "${1:?kernel}" "${2:?static busybox}"
umask 077
mods=${3:?matching extracted kernel module tree}
# A disposable trust store inside the guest, never on the host.
mkdir tls
trap 'rm -f tls/ca.key' EXIT
opts=(-newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes)
openssl req -x509 -new "${opts[@]}" -days 1 -keyout tls/ca.key -out tls/ca.crt \
  -subj /CN=Fixture -addext basicConstraints=critical,CA:TRUE
openssl req -new "${opts[@]}" -keyout tls/site.key -out tls/site.csr -subj /CN=192.0.2.1
printf 'basicConstraints=critical,CA:FALSE\nsubjectAltName=IP:192.0.2.1\nextendedKeyUsage=serverAuth\n' > tls/site.ext
openssl x509 -req -in tls/site.csr -CA tls/ca.crt -CAkey tls/ca.key -CAcreateserial \
  -days 1 -extfile tls/site.ext -out tls/site.crt
mkdir -p guest/home/.pki/nssdb guest/home/.local/share/pki/nssdb
for db in guest/home/{.pki,.local/share/pki}/nssdb; do
  certutil -N --empty-password -d "sql:$db"
  certutil -A -d "sql:$db" -n fixture -t 'C,,' -i tls/ca.crt
done
umask 022
dpkg -L libnss3 | grep -E '\.(so|chk)$' | xargs cp --parents -t guest/
cp -L --parents /lib/x86_64-linux-gnu/libsqlite3.so.0 guest/
sed -i 's@sql:guest/home/@sql:/home/@g' guest/home/{.pki,.local/share/pki}/nssdb/pkcs11.txt
for module in failover net_failover virtio_net; do
  file=$(find "$mods" -name "$module.ko.xz" -print -quit)
  xz -dc "$file" > "guest/$module.ko"
done
sed -i "/^echo 'Guest booted'/i\\
insmod /failover.ko || exit 1\\ninsmod /net_failover.ko || exit 1\\ninsmod /virtio_net.ko || exit 1\\nip link set eth0 up || exit 1\\nip addr add 192.0.2.2/24 dev eth0 || exit 1" guest/init
sed -i 's/chown 1000:1000 \/home/chown -R 1000:1000 \/home/;s|file:///proof.html|https://192.0.2.1:8181/|' guest/init
(cd guest && find . -print0 | LC_ALL=C sort -z | cpio -o -0 -H newc -R 0:0 --reproducible > ../initrd)
