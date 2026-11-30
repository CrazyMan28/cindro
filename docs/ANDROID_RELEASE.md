# Android release checklist (E19.08)

Every change to the shippable app (`android/app/src/**` or `android/app/build.gradle.kts`) ships as a new version. CI enforces the first step.

1. **Bump the version** in `android/app/build.gradle.kts`.
   - `versionCode` goes up by one.
   - `versionName` follows semver:
     - patch for fixes
     - minor for a new screen or feature
     - major for a protocol break
   - `scripts/check_android_version_bump.sh` checks this, and `android-build.yml` runs it on every PR. It fails when the app changed but `versionCode` didn't go up, or when `versionName` didn't change.
2. **Build and test.**

   ```bash
   cd android
   ./gradlew assembleDebug testDebugUnitTest
   ```

3. **Install on the phone** over Tailscale ADB, or USB:

   ```bash
   adb install -r app/build/outputs/apk/debug/app-debug.apk
   ```

4. **Smoke on the device.** Check each of these:
   - It pairs or reconnects.
   - The fingerprint gate shows after the app is killed and reopened.
   - The five tabs open: Home, Bots, Inbox, Search, Settings.
   - An approval arrives and the fingerprint approve works.
   - Notifications come through.
5. **Note it in the PR.** Put the version and what you checked on the device in "Evidence". When a phone isn't available, say so; never claim a device check that didn't happen.
6. **Release.** Merging to `main` tags a release (`auto-release.yml`). `android-build.yml` then attaches the APK to the GitHub Release.
