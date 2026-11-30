#!/usr/bin/env bash
# E19.08: a PR that changes the shippable Android app must bump versionCode
# (and versionName) in android/app/build.gradle.kts, so every build installed on
# the phone is distinguishable and upgrades in place.
#   scripts/check_android_version_bump.sh [BASE_REF]   (default origin/main)
# Exit 0: no shippable Android change, or the version was bumped.
# Exit 1: android/app/src changed but versionCode didn't go up.
set -euo pipefail
BASE="${1:-origin/main}"
MB="$(git merge-base "$BASE" HEAD)"
changed=$(git diff --name-only "$MB" HEAD -- android/app/src android/app/build.gradle.kts | grep -v '/test/\|/androidTest/' || true)
if [ -z "$changed" ]; then
  echo "android-version: no shippable Android change"; exit 0
fi
code_of() { git show "$1:android/app/build.gradle.kts" 2>/dev/null | sed -n 's/.*versionCode *= *\([0-9]\+\).*/\1/p' | head -1; }
name_of() { git show "$1:android/app/build.gradle.kts" 2>/dev/null | sed -n 's/.*versionName *= *"\([^"]*\)".*/\1/p' | head -1; }
old=$(code_of "$MB"); new=$(code_of HEAD); oldn=$(name_of "$MB"); newn=$(name_of HEAD)
echo "android-version: $oldn ($old) -> $newn ($new)"
if [ -z "$new" ] || [ -z "$old" ] || [ "$new" -le "$old" ]; then
  echo "FAIL: android/app changed but versionCode was not bumped (see docs/ANDROID_RELEASE.md)"; exit 1
fi
if [ "$newn" = "$oldn" ]; then
  echo "FAIL: versionCode bumped but versionName is unchanged"; exit 1
fi
echo "OK"
