#!/usr/bin/env bash
# Disposable, single-run test certificates. Only copy the corresponding
# role directory to each peer, over a separate protected control channel.
set -euo pipefail
umask 077
pair=${1:?pair name}
dir=${2:?new private directory outside the repository}
[[ $pair =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]
mkdir -- "$dir"
cd -- "$dir"
trap 'rm -f ca.key ca.srl ca.pem leaf.csr leaf.ext' EXIT
opts=(-newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes)
openssl req -x509 -new "${opts[@]}" -days 1 -keyout ca.key -out ca.pem \
  -subj "/CN=$pair" -addext 'basicConstraints=critical,CA:TRUE'
for role in primary secondary; do
  mkdir "$role"
  cp ca.pem "$role/"
  purpose=clientAuth
  if [[ $role == secondary ]]; then purpose=serverAuth; fi
  printf 'basicConstraints=critical,CA:FALSE\nsubjectAltName=DNS:%s.%s\nextendedKeyUsage=%s\n' \
    "$role" "$pair" "$purpose" >leaf.ext
  openssl req -new "${opts[@]}" -subj "/CN=$role.$pair" -keyout "$role/$role.key" -out leaf.csr
  openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 1 \
    -extfile leaf.ext -out "$role/$role.pem"
done
