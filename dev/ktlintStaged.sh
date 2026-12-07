#!/bin/sh
# Lints the staged Android Kotlin files with the ktlint CLI pinned in the version catalog. Gradle would configure every
# module first, which needs the Android SDK and takes minutes; CI still runs the full `ktlintCheck`.
set -e

files=$(git diff --cached --name-only --diff-filter=ACMR -- 'mobile/android/*.kt' 'mobile/android/*.kts' \
  ':(exclude)mobile/android/build-logic/*' ':(exclude,glob)**/build/**' ':(exclude,glob)**/generated/**')
[ -n "$files" ] || exit 0

# Everything below reads the index, written out with the files ktlint and this script consult, never the working tree:
# an unstaged edit can then neither hide a violation in the commit nor block a clean one.
snapshot=$(mktemp -d)
trap 'rm -rf "$snapshot"' EXIT
git ls-files -z -- mobile/android/gradle/libs.versions.toml .editorconfig '*/.editorconfig' \
  '*/config/ktlint/baseline.xml' '*/build.gradle' '*/build.gradle.kts' \
  | xargs -0 git checkout-index --prefix="$snapshot/" --
printf '%s\n' "$files" | git checkout-index -f --prefix="$snapshot/" --stdin
cd "$snapshot"

version=$(sed -n 's/^ktlint = "\(.*\)"$/\1/p' mobile/android/gradle/libs.versions.toml)
[ -n "$version" ] || { echo "husky - no ktlint version in mobile/android/gradle/libs.versions.toml"; exit 1; }

# /usr/bin/java on macOS is a stub that fails without an installed JDK, so it is never the fallback there.
jbr="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
if [ -n "${JAVA_HOME-}" ] && [ -x "$JAVA_HOME/bin/java" ]; then
  java="$JAVA_HOME/bin/java"
elif home=$(/usr/libexec/java_home 2>/dev/null); then
  java="$home/bin/java"
elif [ -x "$jbr/bin/java" ]; then
  java="$jbr/bin/java"
elif [ "$(uname)" != Darwin ] && command -v java > /dev/null; then
  java=java
else
  echo "husky - skipped ktlint: no JDK found, set JAVA_HOME (CI runs ktlintCheck)"
  exit 0
fi

cache="${XDG_CACHE_HOME:-$HOME/.cache}/ktlint"
jar="$cache/ktlint-cli-$version-all.jar"
if [ ! -f "$jar" ]; then
  url="https://repo1.maven.org/maven2/com/pinterest/ktlint/ktlint-cli/$version/ktlint-cli-$version-all.jar"
  echo "husky - downloading ktlint $version once into $cache"
  mkdir -p "$cache"
  tmp=$(mktemp "$cache/download.XXXXXX")
  if curl -fsSL --retry 2 -o "$tmp" "$url" && sum=$(curl -fsSL --retry 2 "$url.sha256") \
    && [ "$(shasum -a 256 "$tmp" | cut -d ' ' -f 1)" = "$sum" ]; then
    mv "$tmp" "$jar"
  else
    rm -f "$tmp"
    echo "husky - skipped ktlint: could not download $url (CI runs ktlintCheck)"
    exit 0
  fi
fi

# The Gradle plugin reads a module's config/ktlint/baseline.xml, whose paths are relative to the module, so files of
# such a module are linted from its directory. Kotlin paths in this repository contain no spaces.
plain=
based=
modules=
for file in $files; do
  module=$(dirname "$file")
  until [ -f "$module/build.gradle.kts" ] || [ -f "$module/build.gradle" ] || [ "$module" = . ]; do
    module=$(dirname "$module")
  done
  if [ -f "$module/config/ktlint/baseline.xml" ]; then
    based="$based $module|${file#"$module"/}"
    case " $modules " in *" $module "*) ;; *) modules="$modules $module" ;; esac
  else
    plain="$plain $file"
  fi
done

status=0
# shellcheck disable=SC2086
if [ -n "$plain" ]; then
  "$java" -Xmx512m -jar "$jar" --relative $plain || status=1
fi
for module in $modules; do
  relative=
  for pair in $based; do
    case "$pair" in "$module|"*) relative="$relative ${pair#*|}" ;; esac
  done
  # shellcheck disable=SC2086
  (cd "$module" && "$java" -Xmx512m -jar "$jar" --relative --baseline=config/ktlint/baseline.xml $relative) \
    || status=1
done

if [ "$status" != 0 ]; then
  echo "husky - ktlint found the violations above; \`\"$java\" -jar \"$jar\" --format <files>\` fixes the formatting ones"
  exit 1
fi
