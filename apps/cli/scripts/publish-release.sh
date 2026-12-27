#!/bin/sh
# Publishes what package-release.sh made and checked as the GitHub release of
# the tag $1. The release stays a draft until GitHub gives back the same files,
# so nobody sees half of one. gh needs a token that writes releases. Run it from
# the workspace root.
set -eu

tag=$1
built="apps/cli/out/macos/Context Compiler.app/Contents/Resources/version.txt"
zip="Context-Compiler-${tag#v}-arm64.zip"
release=apps/cli/out/release

if [ "v$(head -n 1 "$built")" != "$tag" ] || grep -Fq '(uncommitted changes)' "$built"; then
  printf '%s\n' "The built app is not $tag from two clean checkouts:" >&2
  cat "$built" >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# In a code block, a subject such as "@zukhruf follows elt" notifies nobody.
{
  printf '%s\n' '~~~'
  cat "$built"
  printf '%s\n' '~~~'
  if previous=$(git describe --tags --abbrev=0 --match 'v*' "$tag^" 2>/dev/null); then
    printf '\n%s\n\n' "Commits since $previous, the newest 500 at most:"
    printf '%s\n' '~~~'
    git log --max-count=500 --format='%h %<(150,trunc)%s' "$previous..$tag" | sed 's/ *$//'
    printf '%s\n' '~~~'
  fi
} > "$work/notes.md"

# A run that failed before the publish leaves its draft.
if draft=$(gh release view "$tag" --json isDraft --jq .isDraft 2>/dev/null); then
  if [ "$draft" != true ]; then
    printf '%s\n' "$tag is already published." >&2
    exit 1
  fi
  gh release delete "$tag" --yes
fi

gh release create "$tag" --draft --verify-tag --title "Context Compiler ${tag#v}" \
  --notes-file "$work/notes.md" "$release/$zip" "$release/$zip.sha256"
gh release download "$tag" --dir "$work/download"
cmp "$release/$zip" "$work/download/$zip"
cmp "$release/$zip.sha256" "$work/download/$zip.sha256"
gh release edit "$tag" --draft=false
