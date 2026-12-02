#!/usr/bin/env bash
set -uo pipefail
mkdir -p install-diagnostics
package=com.cindro.app.debug
adb shell getprop ro.build.version.release
adb shell getprop ro.build.version.sdk
abis=$(adb shell getprop ro.product.cpu.abilist | tr -d '\r\n')
page_size=$(adb shell getconf PAGE_SIZE | tr -d '\r\n')
printf '::notice title=Android 17 device::ABI list %s. Page size %s.\n' "$abis" "$page_size"
adb shell df -h /data
failed=0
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
  if [[ "$result" == 0 ]]; then
    outcome=success
    printf '::notice title=Clean install %s::The package manager installed the published APK.\n' "$name"
  else
    reason=$(grep -o 'INSTALL_[A-Z0-9_]*' "install-diagnostics/$name-result.txt" | head -1)
    outcome=${reason:-ADB exit $result}
    printf '::error title=Clean install %s::%s\n' "$name" "$outcome"
    failed=1
  fi
  printf 'apk_%s=%s\n' "${name##*.}" "$outcome" >> "$GITHUB_OUTPUT"
  adb logcat -d -v brief > "install-diagnostics/$name-logcat.txt"
  grep -Ei 'INSTALL_FAILED|PackageManager.*(install|error)|NativeLibraryHelper|PackageInstallerSession' \
    "install-diagnostics/$name-logcat.txt" | tail -30 || true
done
env -u PYTHONPATH python3 scripts/android_17_sideload_diagnosis.py
exit "$failed"
