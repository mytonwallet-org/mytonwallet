#!/usr/bin/env bash
set -euo pipefail
umask 077
log=$(mktemp "$RUNNER_TEMP/listing-fastlane.XXXXXXXX")
trap 'rm -f "$log"' EXIT
if ! bundle exec fastlane "$1" > "$log" 2>&1; then
  echo "::error::Fastlane failed for $APP_VARIANT. Check the store console and listing input; detailed output contains private data."
  exit 1
fi
