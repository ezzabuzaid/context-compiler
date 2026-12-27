#!/bin/sh
# Prints the commit of the checkout $1 when GitHub's main holds it, or refuses
# it. A release is built from GitHub's main alone: release-tag.sh asks this
# before it makes a tag, and the release workflow asks it again, since a tag can
# be made by hand and GitHub also gives out commits of forks.
set -eu

git -C "$1" fetch --quiet origin main
if ! git -C "$1" merge-base --is-ancestor HEAD origin/main; then
  printf '%s\n' "The commit of $(git -C "$1" rev-parse --show-toplevel) is not on GitHub's main." >&2
  exit 1
fi
git -C "$1" rev-parse HEAD
