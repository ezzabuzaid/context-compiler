#!/bin/sh
# Starts $ELECTRON_APP with the given arguments, hidden: LaunchServices opens
# it (open -j), so it puts no window on screen and takes no focus. The app's
# stderr, where Electron names its debugging endpoints, comes through a pipe,
# and the app and this process end together. Playwright runs it as its
# Electron executable, and desktop:start:hidden as its command.
pipe=$(mktemp -u)
mkfifo "$pipe" || exit 1

# The app is a child of launchd (R1), so a stop of this process tree misses it.
# Of the processes with this pipe as their stderr, it is the only such child.
stop() {
  lsof -a -d 2 -F pRn |
    awk -v pipe="$pipe" '/^p/ { pid = substr($0, 2) } /^R/ { parent = $0 }
      /^n/ && index($0, pipe) && parent == "R1" { print pid }' |
    xargs kill
}
trap 'stop; rm -f "$pipe"' EXIT

cat "$pipe" >&2 &
/usr/bin/open -j -n -W -a "$ELECTRON_APP" --stderr "$pipe" --args "$@" || {
  kill $!
  exit 1
}
wait
