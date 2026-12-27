#!/bin/sh
# Refuses a deploy or a release from a dirty checkout. The app bundles this
# repository's sources and elt's packages from the shared ../elt checkout, and
# other sessions keep uncommitted work in both: a deploy installs only committed
# code, as the pre-push Build proves an exact commit. Nx runs this from the
# workspace root.
set -eu

dirty=0

check() {
  repo=$1
  shift
  changes=$(git -C "$repo" status --porcelain=v1 --untracked-files=all -- "$@")
  if [ -n "$changes" ]; then
    printf 'Uncommitted changes in %s:\n%s\n' "$(git -C "$repo" rev-parse --show-toplevel)" "$changes" >&2
    dirty=1
  fi
}

check . apps packages package.json package-lock.json nx.json
check ../elt packages package.json package-lock.json

if [ "$dirty" -ne 0 ]; then
  printf '%s\n' 'The app is not built from uncommitted code: commit the changes, or wait for the session that holds them.' >&2
  exit 1
fi
