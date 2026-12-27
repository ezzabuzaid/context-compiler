#!/bin/sh
# Installs the published release of the tag $1, or the newest one, in place of
# ~/Applications/Context Compiler.app. The download is checked before
# install-app.sh touches the installed app. An older release is not refused
# here: its own warehouse apply knows whether the warehouse can go back to its
# shape, and when that refuses, the installed app stays. Run it from the
# workspace root.
set -eu

release=apps/cli/out/release

# gh finds a draft too, for a user who may write to the repository. With no
# tag, it gives the release that GitHub marks as the latest, never a draft.
if ! found=$(gh release view --json tagName,isDraft --jq '"\(.tagName) \(.isDraft)"' -- ${1:+"$1"}); then
  printf '%s\n' "GitHub gave no release ${1:-to install}. Nothing is installed." >&2
  exit 1
fi
tag=${found% *}
if [ "${found##* }" != false ]; then
  printf '%s\n' "$tag is a draft: publish it first. Nothing is installed." >&2
  exit 1
fi

zip="Context-Compiler-${tag#v}-arm64.zip"
rm -rf "$release"
if ! gh release download "$tag" --dir "$release" --pattern "$zip" --pattern "$zip.sha256"; then
  printf '%s\n' "The download of $tag failed. Nothing is installed." >&2
  exit 1
fi
if ! (cd "$release" && shasum -a 256 --check "$zip.sha256"); then
  printf '%s\n' "The download of $tag does not match its SHA-256. Nothing is installed." >&2
  exit 1
fi

if ! sh apps/cli/scripts/verify-release.sh "$tag"; then
  printf '%s\n' "The app of $tag failed its checks. Nothing is installed." >&2
  exit 1
fi
sh apps/cli/scripts/install-app.sh
printf '%s\n' "Installed $tag."
