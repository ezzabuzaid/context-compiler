#!/bin/sh
# Starts $ELECTRON_APP with the given arguments, hidden: LaunchServices opens
# it (open -j), so it puts no window on screen and takes no focus. Playwright
# runs this as its Electron executable: the app's stderr, where Electron names
# its debugging endpoints, comes through a pipe, and this ends when the app does.
pipe=$(mktemp -u)
mkfifo "$pipe" || exit 1
trap 'rm -f "$pipe"' EXIT
cat "$pipe" >&2 &
/usr/bin/open -j -n -W -a "$ELECTRON_APP" --stderr "$pipe" --args "$@" || {
  kill $!
  exit 1
}
wait
