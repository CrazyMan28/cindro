#!/usr/bin/env bash
#
# E03.09: run a Cindro AppImage UNPATCHED on another distro (inside a plain
# debian:trixie or fedora:44 container). Installs only the host libraries an
# AppImage is supposed to take from the host (the AppImage excludelist set:
# GL/EGL, glib, X/xcb, wayland, dbus, audio clients, ...), then:
#   1. AppImage --selftest (offscreen) must exit 0
#   2. the bundled jarvisd must start headless and write its control token
#
#   packaging/appimage-distro-smoke.sh dist/Cindro-<ver>-x86_64.AppImage
set -uo pipefail
IMG="$(readlink -f "${1:?usage: $0 <file.AppImage>}")"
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
    procps >/dev/null || { echo "apt-get install failed" >&2; exit 2; }
else
  dnf -y -q install --setopt=install_weak_deps=False mesa-libGL mesa-libEGL libglvnd-opengl glib2 \
    fontconfig freetype libxkbcommon libwayland-client libwayland-cursor libwayland-egl dbus-libs \
    libX11 libX11-xcb libxcb xcb-util-cursor xcb-util-wm xcb-util-image xcb-util-keysyms \
    xcb-util-renderutil libxkbcommon-x11 systemd-libs alsa-lib pulseaudio-libs pipewire-libs \
    libdrm mesa-libgbm harfbuzz procps-ng >/dev/null || { echo "dnf install failed" >&2; exit 2; }
fi

W="$(mktemp -d)"; trap 'kill "${JPID:-0}" 2>/dev/null; rm -rf "$W"' EXIT
cd "$W" || exit 2
APPIMAGE_EXTRACT_AND_RUN=1 QT_QPA_PLATFORM=offscreen timeout 120 "$IMG" --selftest
rc=$?
echo "== --selftest exit=$rc on $PRETTY_NAME"
[ $rc -eq 0 ] || exit 1

# --selftest's AppRun leaves its own background daemon/engine running: stop them
# (this is a throwaway container) and start jarvisd alone on spare ports.
pkill -x jarvisd 2>/dev/null; pkill -f jarvis-engine 2>/dev/null; pkill -f outpost-mcp 2>/dev/null
"$IMG" --appimage-extract >/dev/null 2>&1 || APPIMAGE_EXTRACT_AND_RUN=1 "$IMG" --appimage-extract >/dev/null
mkdir -p "$W/cfg"; printf 'control_port = 18795\ndevice_port = 18796\n' > "$W/cfg/config.toml"
env JARVIS_CONFIG_DIR="$W/cfg" JARVIS_DATA_DIR="$W/data" QT_QPA_PLATFORM=offscreen \
  LD_LIBRARY_PATH="$W/squashfs-root/usr/lib" "$W/squashfs-root/usr/bin/jarvisd" > "$W/jarvisd.log" 2>&1 &
JPID=$!
for _ in $(seq 1 30); do [ -s "$W/cfg/control_token" ] && break; sleep 0.5; done
if [ -s "$W/cfg/control_token" ] && kill -0 "$JPID" 2>/dev/null; then
  echo "== jarvisd runs headless on $PRETTY_NAME (control token written)"
else
  echo "== jarvisd did NOT start on $PRETTY_NAME"; tail -n 20 "$W/jarvisd.log"; exit 1
fi
