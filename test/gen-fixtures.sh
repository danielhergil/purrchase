#!/usr/bin/env bash
# Builds a fake Apple-like P-256 chain for tests: root -> intermediate -> leaf.
# Real production pins Apple Root CA G3 instead of fixtures/root.pem.
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p fixtures; cd fixtures; [ -f root.pem ] && exit 0
export MSYS_NO_PATHCONV=1

cat > ext.cnf <<'EOF'
[root]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
[inter]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
1.2.840.113635.100.6.2.1 = ASN1:NULL
[leaf]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
1.2.840.113635.100.6.11.1 = ASN1:NULL
[leaf_nooid]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
EOF

key() { openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$1.key"; }
selfsigned() { openssl req -x509 -new -key "$1.key" -subj "/CN=$1" -days 3650 -sha256 -extensions root -config ext.cnf -out "$1.pem"; }
issue() { # name issuer section days|dates
  openssl req -new -key "$1.key" -subj "/CN=$1" -out "$1.csr"
  openssl x509 -req -in "$1.csr" -CA "$2.pem" -CAkey "$2.key" -CAcreateserial -sha256 \
    -extfile ext.cnf -extensions "$3" $4 -out "$1.pem"
  rm "$1.csr"
}

for n in root foreign_root inter leaf leaf_nooid; do key $n; done
selfsigned root
selfsigned foreign_root
issue inter root inter "-days 3650"
issue leaf inter leaf "-days 3650"
issue leaf_nooid inter leaf_nooid "-days 3650"
rm -f *.srl ext.cnf
echo ok
