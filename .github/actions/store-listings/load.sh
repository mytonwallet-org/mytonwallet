#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ "$GITHUB_REPOSITORY" != mytonwallet-org/mytonwallet || -z "$PUBLISH_REPO" ]]; then
  echo "::error::Private listing access requires the public production publisher"
  exit 1
fi
case "$GITHUB_REF" in refs/heads/master|refs/heads/release/*) ;; *) echo "::error::Store listing access requires a release ref"; exit 1 ;; esac
case "$LISTING_PLATFORM" in ios|android|chromium|firefox) ;; *) exit 1 ;; esac
case "$LISTING_VARIANT" in
  mytonwallet) app=mywallet ;;
  gram) app=gramwallet ;;
  *) exit 1 ;;
esac

work=$(mktemp -d "$RUNNER_TEMP/store-listings.XXXXXXXX")
trap 'rm -f "$work/key"; rm -rf "$work/repo"' EXIT
test -n "$LISTINGS_KEY" || { echo "::error::Missing STORE_LISTINGS_READ_KEY"; exit 1; }
printf '%s\n' "$LISTINGS_KEY" > "$work/key"
unset LISTINGS_KEY
# GitHub publishes this host key at https://api.github.com/meta
echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' > "$work/known_hosts"
export GIT_SSH_COMMAND="ssh -i '$work/key' -o UserKnownHostsFile='$work/known_hosts' -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes"
git init -q --bare "$work/repo"
git -C "$work/repo" fetch --quiet --depth=1 --no-tags git@github.com:mytonwallet-org/store-listings.git refs/heads/main
revision=$(git -C "$work/repo" rev-parse --verify 'FETCH_HEAD^{commit}')
tree="$revision:$LISTING_PLATFORM/$app"
if ! git -C "$work/repo" ls-tree -r "$tree" | awk '$1 != "100644" { bad=1 } END { exit bad }'; then
  echo "::error::Cannot read listing tree or it contains files other than regular non-executable files"
  exit 1
fi
mkdir "$work/data"
git -C "$work/repo" archive "$tree" | tar -x -C "$work/data"
test -d "$work/data/metadata"
compgen -G "$work/data/metadata/*/*.txt" >/dev/null || { echo "::error::Listing contains no localized text"; exit 1; }
echo "STORE_LISTING_PATH=$work/data" >> "$GITHUB_ENV"
echo "Using $LISTING_PLATFORM/$LISTING_VARIANT at $revision"
