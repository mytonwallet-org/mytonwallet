#!/usr/bin/env bash
set -euo pipefail

loader="$(cd "$(dirname "$0")" && pwd)/load.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
git init -q -b main listings
git -C listings config user.name "Listing test"
git -C listings config user.email "listings@example.invalid"

# Route the production fetch to a local repository with a moving main branch
export GIT_CONFIG_GLOBAL="$work/gitconfig"
git config --global "url.file://$work/listings.insteadOf" git@github.com:mytonwallet-org/store-listings.git
export GITHUB_REPOSITORY=mytonwallet-org/mytonwallet GITHUB_REF=refs/heads/master PUBLISH_REPO=mytonwallet-org/mytonwallet
export LISTING_PLATFORM=ios LISTING_VARIANT=mytonwallet LISTINGS_KEY=fixture
export RUNNER_TEMP="$work" GITHUB_ENV="$work/github-env"

locale=metadata/en-US
mkdir -p "listings/ios/mywallet/$locale"
echo first > "listings/ios/mywallet/$locale/description.txt"
git -C listings add .
git -C listings commit -qm "Initial listing"

bash "$loader"
first=$(sed -n 's/^STORE_LISTING_PATH=//p' "$GITHUB_ENV")
echo second > "listings/ios/mywallet/$locale/description.txt"
git -C listings commit -qam "Update main"
git -C listings switch -qc unmerged
echo unmerged > "listings/ios/mywallet/$locale/description.txt"
git -C listings commit -qam "Change another branch"

: > "$GITHUB_ENV"
bash "$loader"
second=$(sed -n 's/^STORE_LISTING_PATH=//p' "$GITHUB_ENV")
[[ "$(cat "$first/$locale/description.txt")" == first ]]
[[ "$(cat "$second/$locale/description.txt")" == second ]]
