#!/bin/sh
# Replaces ~/Applications/Context Compiler.app with the app that cli:app built,
# and links its CLI into ~/.local/bin. The app and the background watch run
# from the bundle, so both end before it is replaced and start again after it:
# a pass that read half a bundle failed (#9726). The new bundle is copied
# beside the old one first, so they are down for a rename, not for a copy. Nx
# runs this from the workspace root.
set -eu

built="apps/cli/out/macos/Context Compiler.app"
app="$HOME/Applications/Context Compiler.app"
staged="$HOME/Applications/.Context Compiler.new.app"
cli="$HOME/.local/bin/context-compiler"

watches() {
  launchctl list | grep -c 'com\.ezzabuzaid\.context-compiler\.sync-watch\.' || true
}

mkdir -p "$HOME/Applications" "$(dirname "$cli")"
rm -rf "$staged"
ditto "$built" "$staged"

# stop ends the watch of the default store alone, and succeeds when there is
# none: it ran when there is one watch less.
watched=false
if [ -x "$cli" ]; then
  before=$(watches)
  "$cli" sync watch stop
  if [ "$(watches)" -lt "$before" ]; then
    watched=true
    # A deploy that fails from here on leaves the watch running.
    trap '"$cli" sync watch start' EXIT
  fi
fi

pid=$(lsappinfo info -only pid "$(lsappinfo find bundlepath="$app")" | sed -n 's/.*pid = \([0-9]*\).*/\1/p')
if [ -n "$pid" ]; then
  kill -TERM "$pid"
  i=0
  while kill -0 "$pid" 2>/dev/null; do
    i=$((i + 1))
    if [ "$i" -gt 300 ]; then
      printf '%s\n' "Context Compiler ($pid) did not quit within 30 s." >&2
      exit 1
    fi
    sleep 0.1
  done
fi

rm -rf "$app"
mv "$staged" "$app"
ln -sf "$app/Contents/MacOS/context-compiler" "$cli"

# start, not restart: it also puts a changed job in place of the old one.
if [ "$watched" = true ]; then
  trap - EXIT
  "$cli" sync watch start
fi
open -g "$app"
