#!/usr/bin/env bash
set -euo pipefail
umask 077
log=$(mktemp "$RUNNER_TEMP/listing-fastlane.XXXXXXXX")
LISTING_FAILURE_FILE=$(mktemp "$RUNNER_TEMP/listing-failure.XXXXXXXX")
export LISTING_FAILURE_FILE
trap 'rm -f "$log" "$LISTING_FAILURE_FILE"' EXIT
if ! bundle exec fastlane "$1" > "$log" 2>&1; then
  # Fastlane marks its own closing error lines with [!]; listing text and review notes are not among them.
  reason=$(sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -F '[!]' | tail -n 3 | cut -c1-300 | tr '\n' ' ' || true)
  echo "::error::Fastlane failed for $APP_VARIANT: ${reason:-no closing error line}"
  exit 1
fi
if [ -s "$LISTING_FAILURE_FILE" ]; then
  echo "::warning::The build was published for $APP_VARIANT, but its store listing was not applied: $(cat "$LISTING_FAILURE_FILE")"
fi
