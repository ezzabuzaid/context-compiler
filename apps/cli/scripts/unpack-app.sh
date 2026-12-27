#!/bin/sh
# Unpacks the unsigned app of the archive $1 to where cli:app builds it, when it
# is an app of the release tag $2. Run it from the workspace root.
#
# macOS's tar writes no file outside the folder, but it does make a link that
# leads out, and sign-app.sh would sign or replace the file that the link names.
# So this refuses a link that leads out of the app, or to nothing. A refused app
# does not reach the place of the build.
set -eu

archive=$1
version=${2#v}
out=apps/cli/out/macos

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
app="$(realpath "$work")/Context Compiler.app"

/usr/bin/tar -xzf "$archive" -C "$work"

find "$app" -type l -exec sh -c '
  for link do
    case $(realpath "$link") in
      "$0"/*) ;;
      *)
        printf "%s\n" "This link leads out of the app, or to nothing: $link" >&2
        exit 1
        ;;
    esac
  done' "$app" {} +

built=$(head -n 1 "$app/Contents/Resources/version.txt")
if [ "$built" != "$version" ]; then
  printf '%s\n' "The app is version $built, and the tag asks for $version." >&2
  exit 1
fi

mkdir -p "$out"
rm -rf "$out/Context Compiler.app"
mv "$app" "$out/"
