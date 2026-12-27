#!/bin/sh
# Prints the commit of elt that the release tag $1 of this repository names in
# its message (release-tag.sh writes it), or refuses the tag.
set -eu

tag=$1
elt=
if [ "$(git cat-file -t "refs/tags/$tag")" = tag ]; then
  elt=$(git for-each-ref --format='%(contents:body)' "refs/tags/$tag" | sed -En 's/^elt ([0-9a-f]{40})$/\1/p')
fi
if [ -z "$elt" ]; then
  printf '%s\n' "The tag $tag names no commit of elt. Make it with: npx nx run cli:release-tag -- $tag" >&2
  exit 1
fi
printf '%s\n' "$elt"
