#!/usr/bin/env bash
#
# E03.09: run a Cindro AppImage UNPATCHED on another distro (inside a plain
# debian:trixie or fedora:44 container). Installs its host-provided libraries
# (GL/EGL, glib, X/xcb, wayland, dbus, audio clients, ...) and smoke-test tools:
#   1. AppImage --selftest (offscreen) must exit 0
#   2. the bundled jarvisd must serve RPCs in server mode and launch host CLIs
#
#   packaging/appimage-distro-smoke.sh dist/Cindro-<ver>-x86_64.AppImage
set -euo pipefail
IMG="$(readlink -f "${1:?usage: $0 <file.AppImage>}")"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
. /etc/os-release
echo "== $PRETTY_NAME  $(ldd --version | head -n1)"
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get -qq update >/dev/null || { echo "apt-get update failed" >&2; exit 2; }
  apt-get -qq install -y --no-install-recommends \
    libgl1 libegl1 libopengl0 libglib2.0-0t64 libfontconfig1 libfreetype6 libxkbcommon0 \
    libwayland-client0 libwayland-cursor0 libwayland-egl1 libdbus-1-3 libx11-6 libx11-xcb1 libxcb1 \
    libxcb-cursor0 libxcb-icccm4 libxcb-image0 libxcb-keysyms1 libxcb-randr0 libxcb-render-util0 \
    libxcb-shape0 libxcb-xinerama0 libxcb-xkb1 libxkbcommon-x11-0 libudev1 libsystemd0 \
    libasound2t64 libpulse0 libpipewire-0.3-0t64 libdrm2 libgbm1 libharfbuzz0b libcom-err2 \
    curl procps nodejs npm python3-websockets python3-nacl >/dev/null || { echo "apt-get install failed" >&2; exit 2; }
else
  dnf -y -q install --setopt=install_weak_deps=False mesa-libGL mesa-libEGL libglvnd-opengl glib2 \
    fontconfig freetype libxkbcommon libwayland-client libwayland-cursor libwayland-egl dbus-libs \
    libX11 libX11-xcb libxcb xcb-util-cursor xcb-util-wm xcb-util-image xcb-util-keysyms \
    xcb-util-renderutil libxkbcommon-x11 systemd-libs alsa-lib pulseaudio-libs pipewire-libs \
    libdrm mesa-libgbm harfbuzz procps-ng nodejs22 npm python3-websockets python3-pynacl \
    python3-cryptography shadow-utils util-linux sway grim wl-clipboard bubblewrap dbus-daemon \
    >/dev/null || { echo "dnf install failed" >&2; exit 2; }
fi

W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
if [ "${CINDRO_TEST_PUBLISHED_UPGRADE:-0}" = 1 ] && [ -z "${CINDRO_TEST_PREVIOUS_APPIMAGE:-}" ]; then
  CINDRO_TEST_PREVIOUS_APPIMAGE="$W/previous-0.12.168.AppImage"
  curl -fL --retry 3 \
    https://github.com/CrazyMan28/cindro/releases/download/v0.12.168/Cindro-0.12.168-x86_64.AppImage \
    -o "$CINDRO_TEST_PREVIOUS_APPIMAGE"
fi
npm install --prefix "$W/cli" --no-audit --no-fund @openai/codex@0.133.0
env -u PYTHONPATH python3 "$HERE/appimage-server-smoke.py" "$IMG" "$W/cli/node_modules/.bin/codex"

if [ -n "${CINDRO_TEST_PREVIOUS_APPIMAGE:-}" ]; then
  mkdir -p "$W/upgrade-new"
  (cd "$W/upgrade-new" && "$IMG" --appimage-extract >/dev/null)
  env -u PYTHONPATH python3 "$HERE/security-upgrade-smoke.py" \
    --previous-image "$CINDRO_TEST_PREVIOUS_APPIMAGE" --app "$W/upgrade-new/squashfs-root"
fi

if [[ "${ID}" == "fedora" ]]; then
  useradd --create-home cindro-smoke
  # Fail with the actual host restriction before attempting the packaged desktop.
  runuser -u cindro-smoke -- bwrap --unshare-all --die-with-parent --new-session \
    --ro-bind / / --proc /proc --dev /dev /usr/bin/true
  chmod o+x "$W"
  install -d -o cindro-smoke -g cindro-smoke "$W/native"
  # Sway refuses root; use the same unprivileged launch mode as the system unit.
  (
    cd "$W/native"
    runuser -u cindro-smoke -- "$IMG" --appimage-extract >/dev/null
  )
  runuser -u cindro-smoke -- env -u PYTHONPATH python3 "$HERE/appimage-native-tools-smoke.py" \
    "$W/native/squashfs-root" "$W/cli/node_modules/.bin/codex"
fi
