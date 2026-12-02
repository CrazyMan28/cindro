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

## Signing GitHub releases

GitHub release APKs use the existing `com.cindro.app.debug` package ID and are built with `assembleRelease -PgithubSideload`. The tag workflow requires a single-key PKCS#12 keystore and verifies its signer before publishing. Configure these in the repository's **Settings → Secrets and variables → Actions** before merging the signing change.

| Name | Type | Value |
| --- | --- | --- |
| `ANDROID_APK_KEYSTORE_BASE64` | Secret | The base64-encoded PKCS#12 file |
| `ANDROID_APK_KEYSTORE_PASSWORD` | Secret | The password shared by the PKCS#12 file and its key |
| `ANDROID_APK_CERT_SHA256` | Variable | The signing certificate's SHA-256 fingerprint, as 64 hex digits |

Reuse the signing key of an existing install if you have its private key. If needed, import it into a single-key PKCS#12 with `keytool -importkeystore`. When no prior key can be recovered, create a dedicated key outside the repository checkout and keep an encrypted backup. Every subsequent release needs the same key for in-place updates.

```bash
keytool -genkeypair -keystore cindro-release.p12 -storetype PKCS12 \
  -alias cindro-release -keyalg RSA -keysize 4096 -validity 10000
keytool -exportcert -keystore cindro-release.p12 -alias cindro-release -file cindro-release.der
sha256sum cindro-release.der
base64 -w 0 cindro-release.p12 | gh secret set ANDROID_APK_KEYSTORE_BASE64 --repo CrazyMan28/cindro
gh secret set ANDROID_APK_KEYSTORE_PASSWORD --repo CrazyMan28/cindro
gh variable set ANDROID_APK_CERT_SHA256 --repo CrazyMan28/cindro \
  --body "$(sha256sum cindro-release.der | cut -d ' ' -f 1)"
```

GitHub's older APKs were signed with runner-generated debug keys. If the new APK's signer differs from the one already installed, Android requires a one-time removal before the new APK can be installed. Removing the old app clears its local data and pairing. Subsequent releases signed with the configured key can update in place.
