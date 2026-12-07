#!/bin/bash
set -euo pipefail

archive=${1:?Expected an xcarchive}
uploader=${2:?Expected the Firebase upload-symbols executable}
output=${3:?Expected a path for the dSYM zip}

app_path=$(/usr/libexec/PlistBuddy -c 'Print :ApplicationProperties:ApplicationPath' "$archive/Info.plist")
app="$archive/Products/$app_path"
executable=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Info.plist")
symbols="$archive/dSYMs"
dwarf="$symbols/$(basename "$app").dSYM/Contents/Resources/DWARF/$executable"

read_uuids() {
  xcrun dwarfdump --uuid "$1" | awk '/^UUID:/ { print $2, $3 }' | LC_ALL=C sort
}

app_uuids=$(read_uuids "$app/$executable")
dsym_uuids=$(read_uuids "$dwarf")
if [[ -z "$app_uuids" || "$app_uuids" != "$dsym_uuids" ]]; then
  echo "Missing or mismatched dSYM for $executable. App UUIDs: [$app_uuids]. dSYM UUIDs: [$dsym_uuids]." >&2
  exit 1
fi

mkdir -p "$(dirname "$output")"
ditto -c -k --norsrc --keepParent "$symbols" "$output"
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  echo 'symbols-packaged=true' >> "$GITHUB_OUTPUT"
fi

collection_enabled=$(/usr/libexec/PlistBuddy -c 'Print :FirebaseCrashlyticsCollectionEnabled' "$app/Info.plist")
if [[ "$collection_enabled" != YES ]]; then
  echo "Crashlytics reporting is disabled in the distribution archive" >&2
  exit 1
fi

config="$app/GoogleService-Info.plist"
bundle_id=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")
firebase_bundle_id=$(/usr/libexec/PlistBuddy -c 'Print :BUNDLE_ID' "$config")
if [[ -z "$bundle_id" || "$bundle_id" != "$firebase_bundle_id" ]]; then
  echo "Firebase configuration for $firebase_bundle_id does not match archived app $bundle_id" >&2
  exit 1
fi

"$uploader" -gsp "$config" -p ios "$symbols"
