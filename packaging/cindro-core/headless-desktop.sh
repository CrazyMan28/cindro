#!/usr/bin/env bash
#
# cindro-headless-desktop: one bot desktop = one headless nested Sway (wlroots
# headless backend + pixman software renderer; no GPU, no seat, no logind
# session needed). KDE apps (Dolphin, Konsole, Kate, Okular) run inside it as
# ordinary Wayland clients. See docs/adr/0001-cindro-core-bot-desktops.md.
#
#   cindro-headless-desktop start <bot-id> [WIDTHxHEIGHT]   run in the foreground (cindro-desktop@.service)
#   cindro-headless-desktop selftest [--app CMD]            start one, prove it renders, stop it
#
# jarvisd's AgentDesktop (core/src/AgentDesktop.cpp) spawns the same kind of
# compositor per session with the same environment; this script is the
# installer's proof that the VM image can do it, and the unit for long-lived
# per-bot desktops (E23).
set -euo pipefail

CONF="${CINDRO_SWAY_CONF:-/opt/cindro/share/sway-headless.conf}"
[ -f "$CONF" ] || CONF="$(dirname "$(readlink -f "$0")")/sway-headless.conf"
SWAY="${CINDRO_SWAY:-sway}"

headless_env() { # runtime_dir
  export XDG_RUNTIME_DIR="$1"
  export WLR_BACKENDS=headless WLR_LIBINPUT_NO_DEVICES=1 WLR_RENDERER=pixman
  export XDG_SESSION_TYPE=wayland QT_QPA_PLATFORM=wayland
  # The cindro account's login shell is nologin; terminals inside a bot desktop
  # (foot, Konsole) start $SHELL, so give them a real one (found in the fedora:44 run).
  export SHELL=/bin/bash
  unset WAYLAND_DISPLAY DISPLAY SWAYSOCK
}

wait_for_sway() { # runtime_dir pid timeout_s -> sets SOCK, WL
  local rt="$1" pid="$2" t="$3" i
  for i in $(seq 1 $((t * 5))); do
    kill -0 "$pid" 2>/dev/null || return 1
    SOCK="$(find "$rt" -maxdepth 1 -name 'sway-ipc.*.sock' -print -quit 2>/dev/null || true)"
    WL="$(find "$rt" -maxdepth 1 -name 'wayland-[0-9]' -printf '%f\n' -quit 2>/dev/null || true)"
    # capture first: under pipefail, `swaymsg | grep -q` fails with SIGPIPE when grep exits early
    if [ -n "$SOCK" ] && [ -n "$WL" ] && [[ "$(swaymsg -s "$SOCK" -t get_outputs 2>/dev/null)" == *HEADLESS* ]]; then
      return 0
    fi
    sleep 0.2
    : "$i"
  done
  return 1
}

cmd_start() {
  local bot="${1:?usage: start <bot-id> [WxH]}" size="${2:-1280x800}"
  [[ "$bot" =~ ^[A-Za-z0-9_.-]+$ ]] || { echo "bad bot id: $bot" >&2; exit 2; }
  local rt="${RUNTIME_DIRECTORY:-${XDG_RUNTIME_DIR:-/run/cindro}}/desktop-$bot"
  mkdir -p "$rt"; chmod 700 "$rt"
  headless_env "$rt"
  export CINDRO_BOT_ID="$bot" CINDRO_DESKTOP_SIZE="$size"
  exec "$SWAY" -c "$CONF"
}

ST_PID=""; ST_APID=""; ST_RT=""
selftest_cleanup() {
  [ -n "$ST_APID" ] && kill "$ST_APID" 2>/dev/null
  [ -n "$ST_PID" ] && kill "$ST_PID" 2>/dev/null
  [ -n "$ST_PID" ] && wait "$ST_PID" 2>/dev/null
  [ -n "$ST_RT" ] && rm -rf "$ST_RT"
  return 0
}

cmd_selftest() {
  local app=""
  [ "${1:-}" = "--app" ] && app="${2:?--app needs a command}"
  ST_RT="$(mktemp -d "${TMPDIR:-/tmp}/cindro-desktop-selftest.XXXXXX")"
  chmod 700 "$ST_RT"
  local rt="$ST_RT" rc=1
  local log="$rt/sway.log" shot="$rt/shot.png"
  trap selftest_cleanup EXIT
  ( headless_env "$rt"; export CINDRO_DESKTOP_SIZE=1280x800; exec "$SWAY" -c "$CONF" ) >"$log" 2>&1 &
  ST_PID=$!
  if wait_for_sway "$rt" "$ST_PID" 20; then
    if [ -n "$app" ]; then
      # shellcheck disable=SC2086  # $app is a command line on purpose (e.g. "konsole --hold")
      ( headless_env "$rt"; export WAYLAND_DISPLAY="$WL"; exec $app ) >"$rt/app.log" 2>&1 &
      ST_APID=$!
      local i tree; for i in $(seq 1 75); do
        tree="$(swaymsg -s "$SOCK" -t get_tree 2>/dev/null || true)"   # (no `| grep -q`: SIGPIPE, see above)
        [[ "$tree" =~ \"app_id\":\ *\"[^\"] ]] && break; sleep 0.2; : "$i"
      done
    fi
    if XDG_RUNTIME_DIR="$rt" WAYLAND_DISPLAY="$WL" grim "$shot" 2>>"$log" && [ "$(head -c4 "$shot" | od -An -c | tr -d ' ')" = "211PNG" ]; then
      local size wins
      size="$(stat -c %s "$shot")"
      wins="$(swaymsg -s "$SOCK" -t get_tree 2>/dev/null | grep -o '"app_id": *"[^"]*"' | sed 's/.*"\([^"]*\)"$/\1/' | sort -u | paste -sd, - || true)"
      [ -n "${CINDRO_SELFTEST_SHOT:-}" ] && { cp "$shot" "$CINDRO_SELFTEST_SHOT" || echo "could not save the screenshot to $CINDRO_SELFTEST_SHOT" >&2; }
      printf '{"ok":true,"sway":"%s","output":"HEADLESS-1","wayland_display":"%s","screenshot_bytes":%s,"windows":"%s"}\n' \
        "$("$SWAY" --version 2>/dev/null | head -n1)" "$WL" "$size" "$wins"
      rc=0
      if [ -n "$app" ] && [ -z "$wins" ]; then
        echo '{"ok":false,"reason":"the app never mapped a window"}'; tail -n 20 "$rt/app.log" >&2; rc=1
      fi
    else
      echo '{"ok":false,"reason":"screenshot failed"}'; tail -n 20 "$log" >&2
    fi
  else
    echo '{"ok":false,"reason":"headless sway did not come up"}'; tail -n 20 "$log" >&2
  fi
  swaymsg -s "${SOCK:-/nonexistent}" exit >/dev/null 2>&1 || true
  return $rc
}

case "${1:-}" in
  start) shift; cmd_start "$@" ;;
  selftest) shift; cmd_selftest "$@" ;;
  *) echo "usage: $0 start <bot-id> [WxH] | selftest [--app CMD]" >&2; exit 2 ;;
esac
