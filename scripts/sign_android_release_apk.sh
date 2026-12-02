#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 3 ]]; then
    echo 'Usage: sign_android_release_apk.sh BUILD_TOOLS INPUT_APK OUTPUT_APK' >&2
    exit 2
fi
build_tools=$1
input_apk=$2
output_apk=$3

: "${ANDROID_APK_KEYSTORE_BASE64:?Set the Android release keystore secret}"
: "${ANDROID_APK_KEYSTORE_PASSWORD:?Set the Android release keystore password secret}"
: "${ANDROID_APK_CERT_SHA256:?Set the pinned Android signing certificate fingerprint}"
if [[ ! "$ANDROID_APK_CERT_SHA256" =~ ^[[:xdigit:]]{64}$ ]]; then
    echo 'ANDROID_APK_CERT_SHA256 must contain 64 hex digits.' >&2
    exit 1
fi

package=$("$build_tools/aapt2" dump badging "$input_apk" | sed -n "s/^package: name='\([^']*\)'.*/\1/p")
if [[ "$package" != com.cindro.app.debug ]]; then
    echo "Unexpected sideload package ID: $package" >&2
    exit 1
fi

signing_dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/cindro-apk.XXXXXX")
trap 'rm -rf -- "$signing_dir"' EXIT
printf '%s' "$ANDROID_APK_KEYSTORE_BASE64" | base64 --decode > "$signing_dir/key.p12"
signed_apk="$signing_dir/signed.apk"

"$build_tools/apksigner" sign --ks "$signing_dir/key.p12" --ks-type PKCS12 \
    --ks-pass env:ANDROID_APK_KEYSTORE_PASSWORD --key-pass env:ANDROID_APK_KEYSTORE_PASSWORD \
    --debuggable-apk-permitted false --v2-signing-enabled true --v3-signing-enabled true \
    --v4-signing-enabled false --out "$signed_apk" "$input_apk"
"$build_tools/zipalign" -c -P 16 4 "$signed_apk"
verification=$("$build_tools/apksigner" verify --verbose --print-certs "$signed_apk")
fingerprint=$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' <<< "$verification")
if ! grep -qx 'Number of signers: 1' <<< "$verification" ||
   [[ "$fingerprint" != "${ANDROID_APK_CERT_SHA256,,}" ]]; then
    echo "APK signing certificate does not match the pinned fingerprint (got $fingerprint)." >&2
    exit 1
fi

mv -- "$signed_apk" "$output_apk"
printf 'Verified %s with signing certificate %s\n' "$output_apk" "$fingerprint"
