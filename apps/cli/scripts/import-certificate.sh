#!/bin/sh
# Puts the Developer ID certificate that signs a release into a new keychain at
# the path $1, and that keychain into the search list, where sign-app.sh and
# codesign find it. The certificate is the base64 of a .p12 in
# APPLE_DEVELOPER_ID_CERT_P12, and its password is in
# APPLE_DEVELOPER_ID_CERT_PASSWORD. Delete the keychain after the signing with
# `security delete-keychain <path>`, which also takes it out of the search list.
#
# `security import -P` and `-p` show a password to every process on the machine,
# so openssl opens the .p12, and security reads the keychain's password from its
# standard input.
set -eu

keychain=$1
umask 077
work=$(mktemp -d)
imported=false
finish() {
  rm -rf "$work"
  if [ "$imported" = false ]; then
    security delete-keychain "$keychain" 2>/dev/null || true
  fi
}
trap finish EXIT

printf '%s' "$APPLE_DEVELOPER_ID_CERT_P12" | base64 -D > "$work/certificate.p12"
# The system's openssl opens what Keychain Access exports; OpenSSL 3 refuses its
# old ciphers.
/usr/bin/openssl pkcs12 -in "$work/certificate.p12" -nodes \
  -passin env:APPLE_DEVELOPER_ID_CERT_PASSWORD -out "$work/certificate.pem"
unset APPLE_DEVELOPER_ID_CERT_P12 APPLE_DEVELOPER_ID_CERT_PASSWORD

password=$(/usr/bin/openssl rand -hex 32)
security -i <<COMMANDS
create-keychain -p $password "$keychain"
set-keychain-settings "$keychain"
unlock-keychain -p $password "$keychain"
COMMANDS
security import "$work/certificate.pem" -k "$keychain" -f pemseq -t agg -T /usr/bin/codesign
# Without the partition list, codesign asks in a dialog for the use of the key.
security -i > /dev/null <<COMMANDS
set-key-partition-list -S apple-tool:,apple: -s -k $password "$keychain"
COMMANDS

set --
while IFS= read -r listed; do
  set -- "$@" "$listed"
done <<LISTED
$(security list-keychains -d user | sed 's/^ *"//; s/"$//')
LISTED
security list-keychains -d user -s "$keychain" "$@"

# security -i ends with 0 when a command of it fails, so this is the check.
if ! security find-identity -v -p codesigning "$keychain" | grep -F 'Developer ID Application: '; then
  printf '%s\n' 'The keychain holds no valid Developer ID Application certificate with its key.' >&2
  exit 1
fi
imported=true
