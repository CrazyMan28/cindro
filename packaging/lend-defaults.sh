#!/usr/bin/env bash
#
# M4 / E21.06: "What may bots use on this computer?" — asked once at install.
# Bots always run on cindro-core; while this laptop is on, the server may
# borrow only what you allow here. The answers pre-fill the app's connect
# setup (ConnectSetup.qml reads ~/.config/Cindro/lend-defaults.ini) and are
# saved on the server as this device's lend settings when it pairs.
#
#   packaging/lend-defaults.sh            ask (interactive)
#   packaging/lend-defaults.sh --defaults write the defaults without asking
#
set -euo pipefail
CONF="${XDG_CONFIG_HOME:-$HOME/.config}/Cindro"
INI="$CONF/lend-defaults.ini"
mkdir -p "$CONF"

ask() { # ask <question> <default y|n> -> echoes true|false
    local q="$1" def="$2" a
    if [ "${NONINTERACTIVE:-0}" = 1 ] || [ ! -t 0 ] && [ "${FORCE_ASK:-0}" != 1 ]; then
        [ "$def" = y ] && echo true || echo false
        return
    fi
    read -r -p "$q [$( [ "$def" = y ] && echo Y/n || echo y/N )] " a || a=""
    a="${a:-$def}"
    case "$a" in [Yy]*) echo true ;; *) echo false ;; esac
}

[ "${1:-}" = "--defaults" ] && NONINTERACTIVE=1
echo "What may bots use on this computer? (only while it's on; bots keep working on the server when it's off)"
files=$(ask "  Your files: folders you pick, synced both ways?" y)
desktop=$(ask "  Apps on this computer, in an isolated desktop (not your screen)?" y)
claude=$(ask "  Claude Code, running here only (never on the server)?" y)
real=$(ask "  Your real screen, only if you ask in words and then approve?" y)
[ "$real" = true ] && real=ask || real=never

cat > "$INI" <<INI
[lend]
files=$files
desktop=$desktop
claude=$claude
real=$real
INI
echo "Saved to $INI (change it any time in Settings > Devices)."
