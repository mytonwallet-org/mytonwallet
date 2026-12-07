#!/bin/bash
set -euo pipefail

helper="$(dirname "$0")/../../../../../deploy/upload_ios_symbols.sh"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
archive="$temp/Preview.xcarchive"
app="$archive/Products/Applications/My Wallet.app"
symbols="$archive/dSYMs"
dsym="$symbols/My Wallet.app.dSYM"
output="$temp/artifact/dSYMs.zip"
uploader="$temp/upload-symbols"
mkdir -p "$app" "$symbols"

plist=/usr/libexec/PlistBuddy
"$plist" -c 'Add :ApplicationProperties dict' \
  -c 'Add :ApplicationProperties:ApplicationPath string Applications/My Wallet.app' "$archive/Info.plist"
"$plist" -c 'Add :CFBundleExecutable string My Wallet' -c 'Add :CFBundleIdentifier string test.wallet' \
  -c 'Add :FirebaseCrashlyticsCollectionEnabled string YES' "$app/Info.plist"
"$plist" -c 'Add :BUNDLE_ID string test.wallet' "$app/GoogleService-Info.plist"

echo 'int main(void) { return 0; }' > "$temp/main.c"
xcrun clang -arch arm64 -arch x86_64 -g -c "$temp/main.c" -o "$temp/main.o"
xcrun clang -arch arm64 -arch x86_64 "$temp/main.o" -o "$app/My Wallet"
xcrun dsymutil "$app/My Wallet" -o "$dsym"
cp -R "$dsym" "$symbols/Widget.appex.dSYM"

cat > "$uploader" <<'STUB'
#!/bin/bash
set -eu
[[ "$1" == -gsp && "$2" == "$EXPECTED_CONFIG" && "$3" == -p && "$4" == ios && "$5" == "$EXPECTED_SYMBOLS" ]]
touch "$UPLOAD_ATTEMPT"
exit "${UPLOAD_STATUS:-0}"
STUB
chmod +x "$uploader"
export EXPECTED_CONFIG="$app/GoogleService-Info.plist" EXPECTED_SYMBOLS="$symbols"
export UPLOAD_ATTEMPT="$temp/upload-attempt" GITHUB_OUTPUT="$temp/outputs"

bash "$helper" "$archive" "$uploader" "$output"
test -f "$UPLOAD_ATTEMPT"
unzip -tq "$output" 'dSYMs/My Wallet.app.dSYM/Contents/Resources/DWARF/My Wallet' 'dSYMs/Widget.appex.dSYM/*'
if unzip -Z1 "$output" | grep 'GoogleService-Info.plist'; then exit 1; fi

rm "$UPLOAD_ATTEMPT" "$output" "$GITHUB_OUTPUT"
status=0
UPLOAD_STATUS=17 bash "$helper" "$archive" "$uploader" "$output" || status=$?
[[ "$status" == 17 && -s "$output" ]]
grep -qx 'symbols-packaged=true' "$GITHUB_OUTPUT"

rm "$UPLOAD_ATTEMPT"
"$plist" -c 'Set :BUNDLE_ID test.other' "$EXPECTED_CONFIG"
if bash "$helper" "$archive" "$uploader" "$output"; then exit 1; fi
test ! -e "$UPLOAD_ATTEMPT"
"$plist" -c 'Set :BUNDLE_ID test.wallet' "$EXPECTED_CONFIG"

"$plist" -c 'Set :FirebaseCrashlyticsCollectionEnabled NO' "$app/Info.plist"
if bash "$helper" "$archive" "$uploader" "$output"; then exit 1; fi
test ! -e "$UPLOAD_ATTEMPT"
"$plist" -c 'Set :FirebaseCrashlyticsCollectionEnabled YES' "$app/Info.plist"

dwarf="$dsym/Contents/Resources/DWARF/My Wallet"
xcrun lipo "$dwarf" -thin arm64 -output "$temp/arm64.dwarf"
mv "$temp/arm64.dwarf" "$dwarf"
if bash "$helper" "$archive" "$uploader" "$output"; then exit 1; fi
test ! -e "$UPLOAD_ATTEMPT"

rm "$dwarf"
if bash "$helper" "$archive" "$uploader" "$output"; then exit 1; fi
test ! -e "$UPLOAD_ATTEMPT"
