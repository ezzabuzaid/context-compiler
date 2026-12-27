#!/bin/sh
# Has Apple notarize the app that cli:app built, and staples the ticket to it,
# so that a Mac opens a download of it, also without a network. The App Store
# Connect API key is the base64 of its .p8 in APPLE_API_KEY_P8, with
# APPLE_API_KEY_ID and APPLE_API_ISSUER_ID. Run it from the workspace root.
set -eu

app="apps/cli/out/macos/Context Compiler.app"

umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

printf '%s' "$APPLE_API_KEY_P8" | base64 -D > "$work/key.p8"
unset APPLE_API_KEY_P8

notarytool() {
  xcrun notarytool "$@" --key "$work/key.p8" \
    --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER_ID"
}

field() {
  plutil -extract "$1" raw -o - "$work/submission.json" 2>/dev/null
}

# notarytool can end with 0 for an app that Apple refuses, so the status of the
# submission decides. Apple's log names the files that it refuses and why, and
# it can hold warnings about an app that Apple accepts.
ditto -c -k --norsrc --noextattr --keepParent "$app" "$work/app.zip"
notarytool submit "$work/app.zip" --wait --timeout 30m --output-format json > "$work/submission.json" || true
if id=$(field id); then
  notarytool log "$id" >&2 || true
fi
if [ "$(field status)" != Accepted ]; then
  cat "$work/submission.json" >&2
  printf '\n%s\n' 'Apple did not notarize the app.' >&2
  exit 1
fi

xcrun stapler staple "$app"
