#!/usr/bin/env bash
set -uo pipefail
mkdir -p install-diagnostics
package=com.cindro.app.debug
adb shell getprop ro.build.version.release
adb shell getprop ro.build.version.sdk
adb shell getprop ro.product.cpu.abilist
adb shell getconf PAGE_SIZE
adb shell df -h /data
for apk in downloaded-apks/*.apk; do
  name=$(basename "$apk" .apk)
  adb uninstall "$package" >/dev/null 2>&1 || true
  if adb shell pm list packages -u | tr -d '\r' | grep -Fxq "package:$package"; then
    printf 'Package %s is still present before testing %s\n' "$package" "$name"
    exit 1
  fi
  adb logcat -c
  printf '\nInstalling %s on a clean device\n' "$name"
  adb install --no-streaming "$apk" 2>&1 | tee "install-diagnostics/$name-result.txt"
  result=${PIPESTATUS[0]}
  printf 'adb exit code: %s\n' "$result" | tee -a "install-diagnostics/$name-result.txt"
  adb logcat -d -v brief > "install-diagnostics/$name-logcat.txt"
  grep -Ei 'INSTALL_FAILED|PackageManager.*(install|error)|NativeLibraryHelper|PackageInstallerSession' \
    "install-diagnostics/$name-logcat.txt" | tail -30 || true
done
