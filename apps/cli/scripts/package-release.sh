#!/bin/sh
# Packs the notarized app into the download of a release, an arm64 zip in
# apps/cli/out/release. verify-release.sh checks the app out of it. Run it from
# the workspace root.
set -eu

app="apps/cli/out/macos/Context Compiler.app"
release=apps/cli/out/release
version=$(head -n 1 "$app/Contents/Resources/version.txt")

rm -rf "$release"
mkdir -p "$release"
# macOS marks each file that it makes with an extended attribute. unzip would
# leave these as ._ files in the app, which break its signature.
ditto -c -k --norsrc --noextattr --keepParent "$app" "$release/Context-Compiler-$version-arm64.zip"
