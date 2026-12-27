#!/bin/sh
# Makes the download of a release in apps/cli/out/release: the arm64 zip of the
# notarized app and its SHA-256 file. It then checks the app out of that zip, as
# a user gets it: its signature, Gatekeeper's verdict and the stapled ticket.
# Run it from the workspace root.
set -eu

app="apps/cli/out/macos/Context Compiler.app"
release=apps/cli/out/release
zip="Context-Compiler-$(head -n 1 "$app/Contents/Resources/version.txt")-arm64.zip"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

rm -rf "$release"
mkdir -p "$release"
# macOS marks each file that it makes with an extended attribute. unzip would
# leave these as ._ files in the app, which break its signature.
ditto -c -k --norsrc --noextattr --keepParent "$app" "$release/$zip"
(cd "$release" && shasum -a 256 "$zip" > "$zip.sha256")

ditto -x -k "$release/$zip" "$work"
unpacked="$work/$(basename "$app")"
codesign --verify --deep --strict --verbose=1 "$unpacked"
accepted=true
verdict=$(spctl --assess --type execute --verbose "$unpacked" 2>&1) || accepted=false
printf '%s\n' "$verdict"
# Gatekeeper also accepts an app that a rule of this Mac allows, so the source
# of its verdict counts too.
if [ "$accepted" = false ] || ! printf '%s\n' "$verdict" | grep -Fqx 'source=Notarized Developer ID'; then
  printf '%s\n' 'Gatekeeper does not take the app for a notarized one.' >&2
  exit 1
fi
xcrun stapler validate "$unpacked"
