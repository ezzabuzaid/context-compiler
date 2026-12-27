#!/bin/sh
# Starts the built app under a name, hidden, with a folder of its own, so
# several sessions can each look at their own app. out-of-reach.ts keeps it from
# the person at the Mac, the page comes from desktop:dev, which they share, and
# the CLI is the stand-in of states/cli.ts.
# desktop:hidden runs it. In /tmp/context-compiler-hidden/<name>:
#   state, lines   what the stand-in plays
#   app            the copy of the build that runs, which a new build leaves as it is
#   profile        with DevToolsActivePort, the port to attach to, and logs/main.log
#   app.log        the app's stderr
set -eu

name=${1:-}
case $name in
'' | *[!a-z0-9-]*)
  echo "Give your app a name of a-z, 0-9 and -: npx nx run desktop:hidden --name=<name>" >&2
  exit 1
  ;;
esac
desktop=$(cd "$(dirname "$0")/.." && pwd)
folder=/tmp/context-compiler-hidden/$name
mkdir -p "$folder"

# A second start in the same profile would hand off to the first, which then
# comes to the front.
exec 9>"$folder/lock"
/usr/bin/lockf -s -t 0 9 || {
  echo "An app named $name runs already: stop it first, or take another name." >&2
  exit 1
}

rm -rf "$folder/app" "$folder/profile"
mkdir -p "$folder/app/dist"
cp "$desktop/package.json" "$folder/app/"
cp -R "$desktop/dist/main" "$desktop/dist/preload" "$folder/app/dist/"
printf all-good >"$folder/state"

export ELECTRON_APP="$desktop/../../node_modules/electron/dist/Electron.app"
export ELECTRON_RENDERER_URL=http://localhost:5737
export CONTEXT_COMPILER_CLI="[\"node\",\"$desktop/states/cli.ts\",\"--folder\",\"$folder\"]"
exec "$desktop/scripts/hidden-electron.sh" \
  --require "$desktop/scripts/out-of-reach.ts" "$folder/app" \
  --user-data-dir="$folder/profile" --remote-debugging-port=0 2>"$folder/app.log"
