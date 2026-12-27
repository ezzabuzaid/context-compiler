#!/bin/sh
# Makes the annotated tag of a release, such as v1.2.3, on the commit of this
# checkout. Its message names the commit of ../elt: the app bundles elt's
# packages, and nothing else records which elt a commit was made with.
# release-elt.sh reads that line on the runner. The runner builds from GitHub,
# so both commits must be on GitHub's main. It pushes nothing: the push of the
# tag starts the release workflow. Nx runs this from the workspace root, after
# deploy-check.sh.
set -eu

tag=${1-}
if ! printf '%s\n' "$tag" | grep -Eqx 'v(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*)){2}' || [ "$tag" = v0.0.0 ]; then
  printf '%s\n' "\"$tag\" is no release tag: name one such as v1.2.3, above v0.0.0." >&2
  exit 1
fi

# Prints the commit of the checkout $1 when GitHub's main holds it.
pushed() {
  git -C "$1" fetch --quiet origin main
  if ! git -C "$1" merge-base --is-ancestor HEAD origin/main; then
    printf '%s\n' "The commit of $(git -C "$1" rev-parse --show-toplevel) is not on GitHub's main: push it first." >&2
    return 1
  fi
  git -C "$1" rev-parse HEAD
}

commit=$(pushed .)
elt=$(pushed ../elt)

if [ -n "$(git ls-remote --tags origin "refs/tags/$tag")" ]; then
  printf '%s\n' "GitHub already has the tag $tag." >&2
  exit 1
fi

git tag --annotate "$tag" "$commit" --message "Context Compiler ${tag#v}" --message "elt $elt"
printf '%s\n' "Made $tag. To release it: git push origin $tag"
