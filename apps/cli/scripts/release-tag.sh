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

# Two versions of a @zukhruf package do not build together: elt's packages would
# run against the copy of this repository.
apart=$(jq --raw-output --slurp '
  map(.packages
    | with_entries(select(.key | test("^node_modules/@zukhruf/[^/]+$")) | .value |= .version)) as [$here, $elt]
  | $here | to_entries[] | select(($elt[.key] // .value) != .value)
  | "  \(.key | ltrimstr("node_modules/")) is \(.value) here and \($elt[.key]) in elt"
' package-lock.json ../elt/package-lock.json)
if [ -n "$apart" ]; then
  printf '%s\n' 'The lockfiles of this repository and elt name different versions:' "$apart" \
    'Bring them level and push: the pre-push hook moves this repository to the version of ../elt when you push a commit to main. Then make the tag.' >&2
  exit 1
fi

commit=$(sh apps/cli/scripts/pushed-commit.sh .)
elt=$(sh apps/cli/scripts/pushed-commit.sh ../elt)

if [ -n "$(git ls-remote --tags origin "refs/tags/$tag")" ]; then
  printf '%s\n' "GitHub already has the tag $tag." >&2
  exit 1
fi

git tag --annotate "$tag" "$commit" --message "Context Compiler ${tag#v}" --message "elt $elt"
printf '%s\n' "Made $tag. To release it: git push origin $tag"
