#!/bin/sh
# Puts the app out of the download of the tag $1 in the place of the built app,
# as a user gets it, and checks that the team signed it, Gatekeeper's verdict and
# the stapled ticket. cli:verify-app then checks what the app does. Run it from
# the workspace root.
set -eu

tag=$1
app="apps/cli/out/macos/Context Compiler.app"

rm -rf "$app"
ditto -x -k "apps/cli/out/release/Context-Compiler-${tag#v}-arm64.zip" "$(dirname "$app")"

# The designated requirement of the app: Apple notarizes the apps of every team,
# so Gatekeeper's verdict does not tell whose app it is.
codesign --verify --deep --strict --verbose=1 \
  -R='identifier "com.ezzabuzaid.context-compiler" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = WM5KTF36L4' \
  "$app"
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
