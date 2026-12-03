#!/usr/bin/env bash
#
# Build a portable Cindro .AppImage (Linux release artifact).
#
#   packaging/build-appimage.sh [version]      -> dist/Cindro-<version>-x86_64.AppImage
#
# Bundles jarvisd + cindro-sidebar + Qt6 + LayerShellQt + libsodium (via
# linuxdeploy-plugin-qt) and the Python computer-use engine (PyInstaller). The
# AppRun starts the engine + daemon (background) then the UI. Runs on most modern
# Linux. Computer-use still needs the host's Wayland tools (grim/spectacle, ydotool,
# wl-clipboard) — those talk to your live compositor and can't be bundled.
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VER="${1:-0.0.0}"
BUILD="${CINDRO_PACKAGE_BUILD_DIR:-$REPO/build}"
APPDIR="$BUILD/AppDir"
DIST="$REPO/dist"
TOOLS="$BUILD/appimage-tools"
ARCH="x86_64"
say(){ printf '\033[1;36m==> %s\033[0m\n' "$*" >&2; }   # stderr: never pollute $(...) capture

mkdir -p "$DIST" "$TOOLS"

# 1. Build the C++ superbuild --------------------------------------------------
say "Building jarvisd + cindro-sidebar..."
env -u PYTHONPATH cmake -S "$REPO" -B "$BUILD" -G Ninja -DJARVIS_VERSION="$VER" >/dev/null
# Compile the shipped runtime here. The independent linux-ci job still builds
# and runs the full CTest suite, including its separate QML test applications.
env -u PYTHONPATH cmake --build "$BUILD" --target jarvisd cindro-sidebar

# 2. AppDir skeleton -----------------------------------------------------------
say "Staging the AppDir..."
rm -rf "$APPDIR"
mkdir -p "$APPDIR/usr/bin" "$APPDIR/usr/lib" \
         "$APPDIR/usr/share/applications" \
         "$APPDIR/usr/share/icons/hicolor/scalable/apps"
install -m755 "$BUILD/daemon/jarvisd"         "$APPDIR/usr/bin/jarvisd"
install -m755 "$REPO/packaging/cindro-core/desktop-sandbox.py" "$APPDIR/usr/bin/cindro-desktop-sandbox"
install -m755 "$BUILD/desktop/cindro-sidebar" "$APPDIR/usr/bin/cindro-sidebar"
# The Core installer must refresh helpers and units from the SAME release as
# jarvisd. Previously only the binary and desktop-sandbox helper were bundled.
env -u PYTHONPATH python3 "$REPO/packaging/core-runtime.py" stage "$REPO" \
  "$APPDIR/usr/share/cindro/runtime" --version "$VER"
install -m644 "$REPO/packaging/cindro.svg" "$APPDIR/usr/share/icons/hicolor/scalable/apps/cindro.svg"
cp "$REPO/packaging/cindro.svg" "$APPDIR/cindro.svg"   # top-level icon AppImage wants

cat > "$APPDIR/usr/share/applications/cindro.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=Cindro
Comment=One AI co-worker for your Linux desktop
Exec=AppRun
Icon=cindro
Categories=Utility;Development;
Terminal=false
EOF
cp "$APPDIR/usr/share/applications/cindro.desktop" "$APPDIR/cindro.desktop"

# 3. Python computer-use engine (PyInstaller one-dir; required) ----------------
say "Bundling the computer-use engine (PyInstaller)..."
if ( set -e
     ENV_VENV="$BUILD/appimg-venv"
     env -u PYTHONPATH python3 -m venv "$ENV_VENV"
     env -u PYTHONPATH "$ENV_VENV/bin/pip" install -q --upgrade pip pyinstaller
     # [cloud-video]: bundle the optional Gemini/OpenAI SDKs so the Settings
     # UI's "available when API key set" promise holds in the AppImage too.
     env -u PYTHONPATH "$ENV_VENV/bin/pip" install -q -e "$REPO/computer-use[cloud-video]"
     # --collect-data + --copy-metadata: jsonschema_specifications ships its
     # metaschemas as package data and fastmcp resolves version("mcp") from
     # dist-info — a stale pyinstaller-hooks-contrib drops both and the frozen
     # engine then CRASHES AT IMPORT (the Windows "widgets never render" root
     # cause). Pass them explicitly so the freeze never regresses.
     # Video understanding: ctranslate2/av/onnxruntime ship compiled payloads the
     # default import scanner misses (same silent-drop class as jsonschema above);
     # huggingface_hub/tokenizers dist-info feeds faster_whisper's version probes.
     env -u PYTHONPATH "$ENV_VENV/bin/pyinstaller" --noconfirm --specpath "$BUILD" --name jarvis-engine \
        --distpath "$APPDIR/usr/bin/engine" --workpath "$BUILD/pyi-appimg" \
        --collect-data jsonschema_specifications --collect-data jsonschema \
        --copy-metadata mcp \
        --add-data "$REPO/computer-use/extension:extension" \
        --add-data "$REPO/computer-use/computer_use_mcp/office_uno_worker.py:computer_use_mcp" \
        --collect-all faster_whisper --collect-all ctranslate2 --collect-all av \
        --collect-all onnxruntime \
        --collect-data huggingface_hub --copy-metadata huggingface_hub \
        --copy-metadata tokenizers \
        --collect-submodules yt_dlp --collect-data yt_dlp \
        --collect-data computer_use_mcp --collect-submodules pywayland \
        --collect-submodules computer_use_mcp "$REPO/packaging/engine-entry.py" >/dev/null
   ); then
  say "engine bundled."
else
  echo "!! required computer-use engine bundling failed; refusing an incomplete release." >&2
  exit 1
fi

# 3b. outpost-mcp (PyInstaller one-dir; required by Core's service unit) --------
# Without this the AppImage never listens on :8798 and the Outpost UI panel
# fails every call with outpost_unreachable — outpost-mcp was previously only
# ever started by hand-following docs/OUTPOST.md on the original dev box, so
# no release artifact (AppImage or Cindro-Setup.exe) actually shipped it. Own
# venv (the engine venv stays untouched, same as the CLI/outpost split in
# install.sh). agent-bin is staged in here too if the caller (linux-release.yml)
# already built it via outpost-agent/build.sh before calling this script.
say "Bundling outpost-mcp (PyInstaller)..."
if ( set -e
     # Pairing downloads these from the installed hub. A hub without its peer
     # agents is not a complete release, even if the Python server starts.
     # Fedora's packaged Go defaults to GOTOOLCHAIN=local and can be older than
     # this module. Let Go obtain the module's pinned minimum toolchain.
     (cd "$REPO/outpost-agent" && GOTOOLCHAIN=auto ./build.sh)
     OUTPOST_VENV="$BUILD/appimg-outpost-venv"
     env -u PYTHONPATH python3 -m venv "$OUTPOST_VENV"
     env -u PYTHONPATH "$OUTPOST_VENV/bin/pip" install -q --upgrade pip pyinstaller
     env -u PYTHONPATH "$OUTPOST_VENV/bin/pip" install -q "$REPO/outpost-mcp"
     printf 'from outpost_mcp.server import main\nif __name__=="__main__":\n    main()\n' \
        > "$BUILD/outpost_entry.py"
     # NOT --collect-all mcp: it pulls in the optional mcp.cli submodule, which
     # imports `typer` (not a dependency here) and hard-fails the freeze.
     # --copy-metadata mcp alone is enough for mcp's importlib.metadata lookups
     # (same choice the engine bundling above makes).
     env -u PYTHONPATH "$OUTPOST_VENV/bin/pyinstaller" --noconfirm --specpath "$BUILD" --name outpost-mcp \
        --distpath "$APPDIR/usr/bin/outpost" --workpath "$BUILD/pyi-appimg-outpost" \
        --collect-all uvicorn --collect-all fastapi --collect-all starlette \
        --collect-submodules mcp.server --copy-metadata mcp \
        "$BUILD/outpost_entry.py" >/dev/null
     mkdir -p "$APPDIR/usr/bin/outpost/agent-bin"
     for target in linux-amd64 linux-arm64 darwin-amd64 darwin-arm64 windows-amd64.exe windows-386.exe; do
       install -m755 "$REPO/outpost-mcp/agent-bin/outpost-agent-$target" "$APPDIR/usr/bin/outpost/agent-bin/"
     done
   ); then
  say "outpost-mcp bundled."
else
  echo "!! required Outpost runtime bundling failed; refusing an incomplete Core release." >&2
  exit 1
fi

# 4. AppRun --------------------------------------------------------------------
say "Writing AppRun..."
cat > "$APPDIR/AppRun" <<'EOF'
#!/bin/bash
HERE="$(dirname "$(readlink -f "${0}")")"
# Qt plugin/qml paths are Qt-only (safe to export — system tools ignore them).
[ -d "$HERE/usr/plugins" ] && export QT_PLUGIN_PATH="$HERE/usr/plugins${QT_PLUGIN_PATH:+:$QT_PLUGIN_PATH}"
[ -d "$HERE/usr/qml" ] && export QML2_IMPORT_PATH="$HERE/usr/qml${QML2_IMPORT_PATH:+:$QML2_IMPORT_PATH}"
# CRITICAL: do NOT export LD_LIBRARY_PATH globally — that makes child system tools
# (pgrep/sleep/sh) load the bundled libs and segfault. Set it PER-COMMAND only, for
# the bundled Qt binaries. The PyInstaller engine is self-contained → run it clean.
unset PYTHONPATH
L="$HERE/usr/lib"
# global computer-use engine (:8794) — PyInstaller, brings its own libs.
if [ -x "$HERE/usr/bin/engine/jarvis-engine/jarvis-engine" ] && ! pgrep -f 'computer_use_mcp|jarvis-engine' >/dev/null 2>&1; then
  "$HERE/usr/bin/engine/jarvis-engine/jarvis-engine" >/dev/null 2>&1 &
fi
# outpost-mcp (:8798, pair/exec/screenshot remote machines) — PyInstaller,
# self-contained. Its own bundled agent-bin/ (Go outpost-agent binaries for
# pairing) sits next to it; point it there since the frozen exe can't derive
# it from __file__ the way the source package does.
if [ -x "$HERE/usr/bin/outpost/outpost-mcp/outpost-mcp" ] && ! pgrep -f outpost_mcp >/dev/null 2>&1; then
  OUTPOST_AGENT_BIN_DIR="$HERE/usr/bin/outpost/agent-bin" "$HERE/usr/bin/outpost/outpost-mcp/outpost-mcp" >/dev/null 2>&1 &
fi
# daemon (bundled Qt/libsodium via per-command LD_LIBRARY_PATH; rpath also patched).
if ! pgrep -x jarvisd >/dev/null 2>&1; then
  LD_LIBRARY_PATH="$L${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" "$HERE/usr/bin/jarvisd" >/dev/null 2>&1 &
  sleep 1
fi
# the UI (foreground). Belt-and-suspenders: if the wayland-egl client-buffer plugin
# didn't make it into this build (build-appimage.sh bundles it explicitly + fails the
# build if missing, but don't trust every past/future build), Qt Quick's GPU (RHI)
# path has no way to get a context and qFatal()-aborts the instant a window opens.
# Fall back to the software renderer instead of hard-crashing — slower, still usable.
if [ ! -e "$HERE/usr/plugins/wayland-graphics-integration-client/libqt-plugin-wayland-egl.so" ]; then
  export QT_QUICK_BACKEND=software
fi
exec env LD_LIBRARY_PATH="$L${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" "$HERE/usr/bin/cindro-sidebar" "$@"
EOF
chmod +x "$APPDIR/AppRun"

# 5. linuxdeploy + the Qt plugin bundle Qt/LayerShellQt/libsodium, then package --
fetch(){ # name url
  local out="$TOOLS/$1" temporary
  if [ ! -x "$out" ] || [ ! -s "$out" ]; then
    say "fetching $1..."
    temporary="$(mktemp "$TOOLS/$1.download.XXXXXX")" || return 1
    if ! curl -fsSL --retry 3 "$2" -o "$temporary" || ! chmod 0755 "$temporary" || ! mv -f "$temporary" "$out"; then
      rm -f "$temporary"; return 1
    fi
  fi
  echo "$out"
}
LD="$(fetch linuxdeploy "https://github.com/linuxdeploy/linuxdeploy/releases/download/continuous/linuxdeploy-${ARCH}.AppImage")"
fetch linuxdeploy-plugin-qt "https://github.com/linuxdeploy/linuxdeploy-plugin-qt/releases/download/continuous/linuxdeploy-plugin-qt-${ARCH}.AppImage" >/dev/null
export OUTPUT="Cindro-${VER}-${ARCH}.AppImage"
export QML_SOURCES_PATHS="$REPO/desktop/qml"
export VERSION="$VER"
# By default linuxdeploy-plugin-qt bundles only xcb. This app runs on WAYLAND
# (Sway/KDE) + uses --selftest (offscreen), so also bundle the offscreen + wayland
# QPA plugins + wayland integration plugins. Names differ by distro (Fedora:
# libqwayland.so; Ubuntu/upstream: libqwayland-generic.so), so pick what EXISTS.
# Plugin dir + qmake from whatever Qt is active (aqt Qt 6.8 on CI under $QT_ROOT_DIR;
# distro /usr/lib*/qt6 locally) — ask qmake, don't hard-code a path.
QMAKE_BIN="$(command -v qmake6 || command -v qmake || true)"
[ -n "$QMAKE_BIN" ] && export QMAKE="$QMAKE_BIN"          # linuxdeploy-plugin-qt uses $QMAKE
QTPLUGDIR="$("${QMAKE_BIN:-qmake6}" -query QT_INSTALL_PLUGINS 2>/dev/null || true)"
if [ -z "$QTPLUGDIR" ]; then
  for p in /usr/lib*/qt6/plugins; do [ -d "$p" ] && { QTPLUGDIR="$p"; break; }; done
fi
_plats=""; for p in libqoffscreen.so libqwayland.so libqwayland-generic.so libqwayland-egl.so; do
  [ -e "$QTPLUGDIR/platforms/$p" ] && _plats="$_plats${_plats:+;}$p"; done
_qtpl=""; for d in wayland-shell-integration wayland-graphics-integration-client wayland-decoration-client; do
  [ -d "$QTPLUGDIR/$d" ] && _qtpl="$_qtpl${_qtpl:+;}$d"; done
export EXTRA_PLATFORM_PLUGINS="$_plats"
export EXTRA_QT_PLUGINS="$_qtpl"
say "bundling QPA platform plugins: $_plats"
# extract-and-run avoids needing FUSE on CI/sandboxes.
export APPIMAGE_EXTRACT_AND_RUN=1
# linuxdeploy's bundled `strip` can't parse modern .relr.dyn sections (new binutils
# on Fedora 44+), which aborts the run. Skip stripping — bigger but reliable.
export NO_STRIP=1
# linuxdeploy's bundled patchelf (0.15; also confirmed in 0.18) FATALLY corrupts the
# ELF shared libs it rewrites on Fedora 44 (glibc 2.41 / binutils 2.43). To inject the
# $ORIGIN RUNPATH when PT_DYNAMIC has no slack, it carves a new LOAD segment and moves
# .init/.plt/.dynstr/.dynamic into it — but leaves DT_INIT pointing at the OLD .init
# VirtAddr (now stale NOTE bytes), marks the new segment RW instead of RX, and doesn't
# fix RIP-relative displacements inside the moved .init code. Result: ld.so calls a
# stale/garbage DT_INIT and jarvisd SEGVs in libudev's _init before main() — the exact
# crash that failed the --selftest gate on every linux-release. Fedora system/Qt libs
# carry NO RPATH/RUNPATH of their own (they resolve via ldconfig), so the $ORIGIN
# injection buys zero portability; PATCHELF=/bin/true skips it entirely. The libs are
# still COPIED into AppDir/usr/lib intact, and AppRun's LD_LIBRARY_PATH=$HERE/usr/lib
# makes ld.so prefer the bundled copies for direct + transitive deps. (VM-verified fix.)
export PATCHELF=/bin/true
say "Running linuxdeploy (bundling Qt + LayerShellQt + deps)..."
# Bundle into the AppDir but DON'T package yet (no --output): we must prune first.
"$LD" --appdir "$APPDIR" --plugin qt \
  --executable "$APPDIR/usr/bin/jarvisd" \
  --executable "$APPDIR/usr/bin/cindro-sidebar" \
  --desktop-file "$APPDIR/cindro.desktop" --icon-file "$APPDIR/cindro.svg"

# linuxdeploy-plugin-qt silently DROPS wayland-graphics-integration-client from
# $EXTRA_QT_PLUGINS (confirmed: the other two requested wayland dirs — shell-integration,
# decoration-client — get bundled, this one never does, on both linuxdeploy-plugin-qt
# "continuous" as of 2026-07). Without it Qt has zero wayland client-buffer integrations,
# so QRhiGles2 can't get a context and cindro-sidebar qFatal()-aborts on startup with
# "Failed to create RHI" the instant it opens a window — the --selftest gate above missed
# this because QT_QPA_PLATFORM=offscreen never touches this plugin at all. Bundle it
# ourselves straight from $QTPLUGDIR and fail loudly if it's still missing (VM-verified:
# copying this one file is the whole fix — real GPU rendering, no software-render fallback
# needed).
if [ -d "$QTPLUGDIR/wayland-graphics-integration-client" ] && \
   [ ! -e "$APPDIR/usr/plugins/wayland-graphics-integration-client/libqt-plugin-wayland-egl.so" ]; then
  say "linuxdeploy-plugin-qt dropped wayland-graphics-integration-client — bundling it manually"
  mkdir -p "$APPDIR/usr/plugins/wayland-graphics-integration-client"
  cp "$QTPLUGDIR/wayland-graphics-integration-client/"*.so "$APPDIR/usr/plugins/wayland-graphics-integration-client/"
fi
if [ -d "$QTPLUGDIR/wayland-graphics-integration-client" ] && \
   [ ! -e "$APPDIR/usr/plugins/wayland-graphics-integration-client/libqt-plugin-wayland-egl.so" ]; then
  echo "!! wayland-graphics-integration-client STILL missing from the AppDir — this ships a build that hard-crashes on every real (non-offscreen) launch. Failing the build." >&2
  exit 1
fi

# Prune host-provided libs. linuxdeploy-plugin-qt over-bundles Qt's transitive deps,
# including libs that MUST come from the host: client libs that talk to a running host
# daemon (libpipewire/libpulse/libasound — wrong version crashes on connect/disconnect)
# and ABI-sensitive system libs (glib/gio, GL/EGL/GLX, X/xcb, wayland, drm/gbm, dbus,
# systemd, ...). Bundling them clashes with the host copies and corrupts Qt at runtime
# (observed on a clean box: jarvisd SEGV in QtWebSockets::QWebSocketFrame::clear, and
# cindro-sidebar SEGV in pw_stream_disconnect on audio teardown). This is exactly what
# the AppImage "excludelist" is for — fetch it and delete every matching lib, so they
# resolve from the host at runtime.
say "Pruning host-provided libs (AppImage excludelist)..."
EXCL="$TOOLS/excludelist"
[ -s "$EXCL" ] || curl -fsSL "https://raw.githubusercontent.com/AppImage/pkg2appimage/master/excludelist" -o "$EXCL" || true
pruned=0
if [ -s "$EXCL" ]; then
  while IFS= read -r line; do
    name="${line%%#*}"; name="$(echo "$name" | tr -d '[:space:]')"
    [ -z "$name" ] && continue
    for f in "$APPDIR"/usr/lib/"$name"*; do
      [ -e "$f" ] && { rm -f "$f"; pruned=$((pruned+1)); }
    done
  done < "$EXCL"
fi
# Belt-and-suspenders: the audio client libs are the confirmed crashers; ensure they're
# gone even if the excludelist lags a version. libudev/libsystemd are host-daemon
# interface libs that must resolve from the host anyway (version skew), and were the
# first to fault in the dl-init chain — drop them too.
for n in libpipewire-0.3 libpulse libpulsecommon libasound libudev libsystemd; do
  for f in "$APPDIR"/usr/lib/"$n"*; do [ -e "$f" ] && { rm -f "$f"; pruned=$((pruned+1)); }; done
done
say "pruned $pruned host-provided libs"

# appimagetool's continuous build (2026-10-29+) refuses an AppDir whose .DirIcon is
# missing, a symlink, or broken ("No valid .DirIcon"), and only resolves the desktop
# file's Icon= as .png/.xpm. linuxdeploy only symlinks the SVG, so ship real files:
# cindro.png is packaging/cindro.svg rendered at 256x256
# (rsvg-convert -w 256 -h 256 packaging/cindro.svg -o packaging/cindro.png).
install -m644 "$REPO/packaging/cindro.png" "$APPDIR/cindro.png"
rm -f "$APPDIR/.DirIcon"
install -m644 "$REPO/packaging/cindro.png" "$APPDIR/.DirIcon"

# Package the pruned AppDir with appimagetool.
say "Packaging with appimagetool..."
AT="$(fetch appimagetool "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-${ARCH}.AppImage")"
# Fetch with the same verified TLS/CA configuration as the other build tools.
# appimagetool's internal downloader does not honor every configured CA bundle.
RUNTIME="$(fetch appimage-runtime "https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-${ARCH}")"
mkdir -p "$DIST"
ARCH="$ARCH" "$AT" --runtime-file "$RUNTIME" "$APPDIR" "$DIST/$OUTPUT"
say "done: dist/$OUTPUT"
