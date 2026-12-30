#!/usr/bin/env bash
# Disposable loopback fixture only. Never deploy this ephemeral CA.
set -euo pipefail
umask 077
lab=$(cd "$(dirname "$0")" && pwd)
id="bp-zl-$(date +%s%N)"
export QEMU="${QEMU:-$(command -v qemu-system-x86_64)}"
[[ -x "$QEMU" && -s kernel && -s initrd && ! -e evidence ]]
port=${PORT:-36197}
[[ $# == 0 || ( $# == 1 && $1 == --lose-backup ) ]]
mkdir cert
cleanup() {
  for role in primary secondary; do
    systemctl --user stop "$id-$role" "$id-$role-link" 2>/dev/null || :
  done
  rm -f cert/*.key
}
trap cleanup EXIT
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 \
  -keyout cert/ca.key -out cert/ca.pem -subj "/CN=$id" -addext basicConstraints=critical,CA:TRUE
for role in secondary primary; do
  purpose=serverAuth; [[ $role == secondary ]] || purpose=clientAuth
  printf 'basicConstraints=critical,CA:FALSE\nsubjectAltName=DNS:%s.%s\nextendedKeyUsage=%s\n' "$role" "$id" "$purpose" > "cert/$role.ext"
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=$role.$id" \
    -keyout "cert/$role.key" -out "cert/$role.csr"
  openssl x509 -req -in "cert/$role.csr" -CA cert/ca.pem -CAkey cert/ca.key \
    -CAcreateserial -days 1 -extfile "cert/$role.ext" -out "cert/$role.pem"
done
for role in secondary primary; do
  bash "$lab/start-peer.sh" "$role" tls "$id" challenge 127.0.0.1 "$port" "$PWD/cert"
done
if [[ ${1:-} == --lose-backup ]]; then
  python3 "$lab/challenge.py" inject "$id-primary" --lose-backup
  exit
fi
python3 "$lab/challenge.py" inject "$id-primary" --compare | tee controller.log
# Only the trusted local controller can create this private run directory.
tail -1 controller.log | python3 "$lab/challenge.py" local-promote
