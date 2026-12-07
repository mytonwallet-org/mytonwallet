#!/bin/bash

# Usage: simple-tests-untouched.sh <base> <head>
# Exits 0 only when no path changed in the range is read by the Simple tests job; anything unproven exits 1.

base=${1:-}
head=${2:-}

base_sha=$(git rev-parse --verify --quiet "$base^{commit}") || exit 1
head_sha=$(git rev-parse --verify --quiet "$head^{commit}") || exit 1

# A rename reports only its destination, so a file moved from `src/` to `docs/` would look docs-only
changed=$(git -c core.quotePath=false diff --name-only --no-renames "$base_sha" "$head_sha") || exit 1
[ -n "$changed" ] || exit 1

# Split in memory: a long here-string needs a temp file, and when that fails the loop never runs
set -f
IFS=$'\n'
for path in $changed; do
  # Stylelint globs every stylesheet, Jest every test outside `mobile/`, and ESLint every script outside its ignores
  case "$path" in
    # Jest picks up a mock of an npm package from any directory
    *.css|*.scss|__mocks__/*|*/__mocks__/*) exit 1 ;;
    # A Jest test reads these as text: see `READ_FILES` in `dev/jestForChanges.mjs`
    docs/features/feature-flags/server-config.md) exit 1 ;;
    mobile/ios/Air/SubModules/WalletCore/Updates/UpdateConfig.swift) exit 1 ;;
    mobile/android/air/SubModules/WalletCore/src/main/java/io/mywallet/app_air/walletcore/moshi/api/ApiUpdate.kt) exit 1 ;;
    mobile/*) continue ;;
    *.test.*|*.spec.*|test.*|spec.*|*/test.*|*/spec.*|*/__tests__/*) exit 1 ;;
    dev/*|autopilot/*|tests/maestro/*|tests/scripts/*|deploy/*|.github/*|.claude/*) ;;
    *.js|*.mjs|*.cjs|*.jsx|*.mjsx|*.ts|*.mts|*.cts|*.tsx|*.mtsx) exit 1 ;;
  esac

  case "$path" in
    autopilot/*|tests/maestro/*|tests/skills/*|docs/*|changelogs/*|.agents/*|.claude/*|.codex/*|.cursor/*|.husky/*|.milkignore|netlify.toml) ;;
    deploy/ios_sign/*|deploy/*.md) ;;
    # The steps run the `dev/` and `tests/scripts/` modules listed here, and Jest runs the tests in `dev/mfa/`
    dev/locales/*|dev/agentV2/*|dev/mfa/*|dev/loadEnv.ts|dev/buildStamp.ts|dev/fileNaming*|dev/fixFileNames*) exit 1 ;;
    tests/scripts/agentV2/*) exit 1 ;;
    dev/layoutAnimationPlugin*|dev/extensionLicenses*|dev/signingExpirySchedule*|dev/web-untouched*) exit 1 ;;
    dev/netlify-ignore.sh|dev/simple-tests-untouched*|dev/ciSettle*|dev/checkPrTitle*) exit 1 ;;
    dev/checkAgentV2Contract*) exit 1 ;;
    dev/electronWinSign*|dev/electron-win-package/*|dev/digicertSigningCertificate*|dev/electronBundleEnv*) exit 1 ;;
    dev/headless*|dev/jestForChanges*|dev/gramReleaseDispatch*|tests/scripts/testnetProxy*|tests/scripts/webE2eS*) exit 1 ;;
    tests/scripts/broadcastGuard*|tests/scripts/solanaPass*|tests/scripts/evmPass*|tests/scripts/passLimits*) exit 1 ;;
    tests/scripts/playwrightReport*) exit 1 ;;
    dev/*|tests/scripts/*) ;;
    # The case selection tests compare the Web E2E paths with `areas.json`
    .github/workflows/test.yml|.github/workflows/web-e2e.yml|.github/workflows/ios-signing-expiry*) exit 1 ;;
    .github/ci-settle.json) exit 1 ;;
    .github/*) ;;
    */*) exit 1 ;;
    *.md) ;;
    *) exit 1 ;;
  esac
done

exit 0
