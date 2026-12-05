#!/usr/bin/env bash
# Turns the checkout into the tree the release bot mirrors to the public repo: deletes what `.milkignore` strips,
# so a release candidate is built from the code the store builds get. `--keep <dir>` spares a directory the app build
# never reads, such as the E2E cases a job runs after it. Does nothing where `.milkignore` is absent, as in the mirror.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

KEEP=()
while [ $# -gt 0 ]; do
  case "$1" in
    --keep) KEEP+=("${2%/}/"); shift 2 ;;
    *) echo "Usage: $0 [--keep <dir>]..." >&2; exit 2 ;;
  esac
done

if [ ! -f .milkignore ]; then
  echo "No .milkignore, the tree is already public"
  exit 0
fi

# The bot refuses these too: git and rsync read `!` differently, and an empty list would strip nothing
if grep -qE '^[[:space:]]*!' .milkignore; then
  echo "::error::.milkignore has a \`!\` rule, which the release bot refuses" >&2
  exit 1
fi
if ! grep -qvE '^[[:space:]]*(#|$)' .milkignore; then
  echo "::error::.milkignore has no patterns" >&2
  exit 1
fi

removed=0
kept=0
dirs=$(mktemp)
trap 'rm -f "$dirs"' EXIT
# The development repo's CI proves this git listing strips what the bot's rsync does
while IFS= read -r -d '' file; do
  for dir in ${KEEP[@]+"${KEEP[@]}"}; do
    if [[ "$file" == "$dir"* ]]; then
      kept=$((kept + 1))
      continue 2
    fi
  done
  rm -f -- "$file"
  removed=$((removed + 1))
  [[ "$file" == */* ]] && printf '%s\n' "${file%/*}" >> "$dirs"
done < <(git -c core.quotepath=off ls-files -z --cached --ignored --exclude-from=.milkignore)

# Git keeps no empty directories, so the public repo has none of those the strip leaves, and Gradle lists them
sort -ru "$dirs" | while IFS= read -r dir; do
  rmdir -p -- "$dir" 2> /dev/null || true
done

echo "Stripped $removed files the public repo does not get${KEEP[0]+, kept $kept under ${KEEP[*]}}"
