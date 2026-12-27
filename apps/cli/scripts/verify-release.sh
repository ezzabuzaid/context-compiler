#!/bin/sh
# Puts the app out of the download of the tag $1 in the place of the built app,
# as a user gets it, and checks its signature, Gatekeeper's verdict and the
# stapled ticket. cli:verify-app then checks what the app does. Run it from the
# workspace root.
set -eu

tag=$1
app="apps/cli/out/macos/Context Compiler.app"

rm -rf "$app"
ditto -x -k "apps/cli/out/release/Context-Compiler-${tag#v}-arm64.zip" "$(dirname "$app")"

codesign --verify --deep --strict --verbose=1 "$app"
accepted=true
verdict=$(spctl --assess --type execute --verbose "$app" 2>&1) || accepted=false
printf '%s\n' "$verdict"
# Gatekeeper also accepts an app that a rule of this Mac allows, so the source
# of its verdict counts too.
if [ "$accepted" = false ] || ! printf '%s\n' "$verdict" | grep -Fqx 'source=Notarized Developer ID'; then
  printf '%s\n' 'Gatekeeper does not take the app for a notarized one.' >&2
  exit 1
fi
xcrun stapler validate "$app"
