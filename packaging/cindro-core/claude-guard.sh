#!/usr/bin/env bash
#
# cindro-core server Claude guard (E03.07 / E03.11).
#
# On cindro-core the ONLY Claude Code that may ever run is the pinned 2.1.112
# (the last pure-JavaScript release; 2.1.113+ ship a Bun binary that dies with
# "Illegal instruction" on the R710's non-AVX Xeons — docs/redesign/DECISIONS.md
# E00.04). jarvisd launches Claude Code ONLY through this guard when
# role = "server" (core/src/ServerClaudePolicy.cpp), and the installer links
# /opt/cindro/bin/claude to it, so nothing on the server has another way in.
#
# Every launch:
#   1. the real binary must be the pinned npm install under $PIN_DIR (no
#      symlink escapes), its package.json must say 2.1.112, and `--version`
#      must print exactly "2.1.112 (Claude Code)";
#   2. auto-update is off (DISABLE_AUTOUPDATER=1) and `claude update|install|
#      migrate-installer|doctor --fix` are refused;
#   3. the login is the SERVER's own (claude setup-token, stored 0600 under
#      $CLAUDE_DIR/oauth_token): CLAUDE_CONFIG_DIR is forced to $CLAUDE_DIR,
#      which must be a real 0700 directory owned by us — never a symlink, a
#      home directory, or a synced mirror of a laptop ~/.claude;
#   4. it runs sandboxed (bubblewrap): read-only system, private /tmp, the
#      Cindro control token / secrets directory hidden, writable only the bot's
#      working directory and the server Claude config dir.
# Any failed rule = refused, nothing runs, exit 126. Every decision (allowed or
# refused) is appended to the audit log as one JSON line and sent to syslog.
#
#   claude-guard [claude args...]     launch (what jarvisd does)
#   claude-guard --self-test          check every rule, print JSON, launch nothing
#   claude-guard --login              run `claude setup-token` (the one allowed
#                                     interactive login), then store the token
#   claude-guard --login-session      setup-token on a PTY with piped stdio (Cindro's in-app sign-in)
#   claude-guard --store-token        read a setup-token from stdin and store it
#
# Paths can be overridden for tests only through CINDRO_GUARD_* variables.
set -uo pipefail

PINNED="2.1.112"
PIN_DIR="${CINDRO_GUARD_PIN_DIR:-/opt/cindro/claude-code-${PINNED}}"
PKG_DIR="${CINDRO_GUARD_PKG_DIR:-$PIN_DIR/node_modules/@anthropic-ai/claude-code}"
REAL="${CINDRO_GUARD_REAL:-$PIN_DIR/node_modules/.bin/claude}"
# Fedora 44's Node builds (nodejs22, nodejs24) segfault in Intl.Segmenter on CPUs
# without AVX, which Claude Code's screens (setup-token, the TUI) call: sign-in could
# never finish. Run the pinned CLI on the official Node.js the installer puts in
# /opt/cindro/node; Fedora's Node 24, then the shebang's node, are fallbacks.
NODE="${CINDRO_GUARD_NODE-}"
if [ -z "${CINDRO_GUARD_NODE+x}" ]; then
  if [ -x /opt/cindro/node/bin/node ]; then NODE=/opt/cindro/node/bin/node
  elif [ -x /usr/bin/node-24 ]; then NODE=/usr/bin/node-24; fi
fi
real_cmd() { # the pinned CLI, on the chosen Node
  if [ -n "$NODE" ]; then RUN_REAL=("$NODE" "$(readlink -f "$REAL")"); else RUN_REAL=("$REAL"); fi
}
real_cmd
CLAUDE_DIR="${CINDRO_GUARD_CLAUDE_DIR:-/srv/cindro/state/claude}"
SECRETS_DIR="${CINDRO_GUARD_SECRETS_DIR:-/srv/cindro/state/config}"
AUDIT_LOG="${CINDRO_GUARD_AUDIT_LOG:-/srv/cindro/state/audit/claude-guard.jsonl}"
BWRAP="${CINDRO_GUARD_BWRAP:-bwrap}"
VERSION_TIMEOUT="${CINDRO_GUARD_VERSION_TIMEOUT:-30}"
# Test seams: CINDRO_GUARD_PIN_DIR, _PKG_DIR, _REAL, _CLAUDE_DIR, _SECRETS_DIR,
# _AUDIT_LOG, _BWRAP, _VERSION_TIMEOUT, _SYSLOG=0. Production never sets them.

json_str() { # minimal JSON string escaping (backslash, quote, control chars)
  local s="${1//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//$'\n'/\\n}"
  s="${s//$'\r'/\\r}"
  s="${s//$'\t'/\\t}"
  printf '"%s"' "$s"
}

audit() { # audit <event> <reason> <version>
  local line
  line="{\"ts\":$(json_str "$(date -u +%Y-%m-%dT%H:%M:%SZ)"),\"event\":$(json_str "$1"),\"reason\":$(json_str "$2"),\"version\":$(json_str "$3"),\"pinned\":\"$PINNED\",\"uid\":$(id -u),\"pid\":$$,\"ppid\":$PPID,\"cwd\":$(json_str "$PWD")}"
  ( umask 077; mkdir -p "$(dirname "$AUDIT_LOG")" 2>/dev/null; printf '%s\n' "$line" >> "$AUDIT_LOG" ) 2>/dev/null \
    || echo "claude-guard: WARNING: cannot write audit log $AUDIT_LOG" >&2
  if [ "${CINDRO_GUARD_SYSLOG:-1}" = "1" ] && command -v logger >/dev/null 2>&1; then
    logger -t cindro-claude-guard -- "$line" 2>/dev/null
  fi
  return 0
}

refuse() { # refuse <reason> [version]
  audit "claude.refused" "$1" "${2:-}"
  echo "claude-guard: REFUSED ($1). Only the pinned Claude Code $PINNED may run on cindro-core." >&2
  exit 126
}


# Every check_* function sets REASON and returns non-zero on failure. They are
# called directly (never in $(...)) so FOUND_VERSION / REASON survive.

# --- rule 1: the pinned binary, and nothing else ---------------------------------
read_real_version() { # sets RAW_VERSION, VERSION_RC, PARSED_VERSION
  PARSED_VERSION=""
  RAW_VERSION="$(DISABLE_AUTOUPDATER=1 CLAUDE_CONFIG_DIR="$CLAUDE_DIR" timeout "$VERSION_TIMEOUT" "${RUN_REAL[@]}" --version 2>&1 </dev/null)"
  VERSION_RC=$?
  RAW_VERSION="${RAW_VERSION%%$'\n'*}"
  [ "$VERSION_RC" -eq 0 ] || return 1
  # exactly "<x.y.z> (Claude Code)": no prefix, suffix or pre-release tag
  if [[ "$RAW_VERSION" =~ ^([0-9]+\.[0-9]+\.[0-9]+)\ \(Claude\ Code\)$ ]]; then
    PARSED_VERSION="${BASH_REMATCH[1]}"
    return 0
  fi
  return 1
}

check_binary() { # sets FOUND_VERSION
  FOUND_VERSION=""
  [ -e "$REAL" ] || { REASON="not_installed"; return 1; }
  [ -x "$REAL" ] || { REASON="not_executable"; return 1; }
  local target pin_real
  target="$(readlink -f "$REAL")"
  pin_real="$(readlink -f "$PIN_DIR")"
  case "$target" in
    "$pin_real"/*) ;;
    *) REASON="binary_outside_pin_dir:$target"; return 1 ;;
  esac
  local pkg_ver=""
  if [ -f "$PKG_DIR/package.json" ]; then
    pkg_ver="$(grep -oE '"version"[[:space:]]*:[[:space:]]*"[^"]+"' "$PKG_DIR/package.json" | head -n1 | sed -E 's/.*"([^"]+)"$/\1/')"
  fi
  if [ "$pkg_ver" != "$PINNED" ]; then
    FOUND_VERSION="$pkg_ver"; REASON="package_version_mismatch:${pkg_ver:-none}"; return 1
  fi
  if ! read_real_version; then
    FOUND_VERSION="$RAW_VERSION"
    if [ "$VERSION_RC" -ne 0 ]; then REASON="version_command_failed:rc=$VERSION_RC"; else REASON="version_unparseable"; fi
    return 1
  fi
  FOUND_VERSION="$PARSED_VERSION"
  [ "$PARSED_VERSION" = "$PINNED" ] || { REASON="version_mismatch:$PARSED_VERSION"; return 1; }
  return 0
}

# --- rule 3: the server's own login, never a laptop mirror -------------------------
check_config_dir() {
  [ -L "$CLAUDE_DIR" ] && { REASON="config_dir_is_symlink"; return 1; }
  [ -d "$CLAUDE_DIR" ] || { REASON="config_dir_missing"; return 1; }
  case "$(readlink -f "$CLAUDE_DIR")/" in
    /home/*|/root/*) REASON="config_dir_in_a_home_dir"; return 1 ;;
  esac
  [ "$(stat -c %u "$CLAUDE_DIR")" = "$(id -u)" ] || { REASON="config_dir_not_owned_by_us"; return 1; }
  local mode
  mode="$(stat -c %a "$CLAUDE_DIR")"
  [ "$mode" = "700" ] || { REASON="config_dir_mode_$mode"; return 1; }
  # Sync tools leave these behind; a mirrored laptop ~/.claude is never allowed.
  local m
  for m in .stfolder .stignore .cindro-mirror .syncthing .unison .dropbox; do
    [ -e "$CLAUDE_DIR/$m" ] && { REASON="config_dir_is_a_mirror:$m"; return 1; }
  done
  # A laptop login (credentials file copied in) is not the server's own login.
  [ -e "$CLAUDE_DIR/.credentials.json" ] && { REASON="foreign_credentials_file"; return 1; }
  return 0
}

check_login() {
  local tok="$CLAUDE_DIR/oauth_token" mode
  [ -s "$tok" ] || { REASON="not_signed_in"; return 1; }
  mode="$(stat -c %a "$tok")"
  [ "$mode" = "600" ] || { REASON="token_mode_$mode"; return 1; }
  return 0
}

check_sandbox() {
  command -v "$BWRAP" >/dev/null 2>&1 || { REASON="no_sandbox:bwrap_missing"; return 1; }
  return 0
}

# A real probe, not just `command -v`: build the exact sandbox a launch would
# use (from a neutral directory, so the caller's cwd cannot make it pass or
# fail) and prove the sandboxed HOME and /tmp are writable inside it.
check_sandbox_runs() {
  check_sandbox || return 1
  local out
  # shellcheck disable=SC2016 # $HOME must expand inside the sandbox, not here
  out="$(cd / && SANDBOX_CWD_OVERRIDE=/ sandbox_args launch && \
         "$BWRAP" "${SANDBOX_ARGS[@]}" -- /bin/sh -c \
           'test -d "$HOME" && test -w "$HOME" && touch /tmp/p && echo sandbox-ok' 2>&1 </dev/null)"
  case "$out" in
    *sandbox-ok*) return 0 ;;
  esac
  REASON="sandbox_probe_failed:$(printf '%s' "$out" | head -n1 | cut -c1-160)"
  return 1
}

check_no_other_claude() { # the guard itself must be the only `claude` on PATH
  local others="" p self
  self="$(readlink -f "${BASH_SOURCE[0]}")"
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    [ "$(readlink -f "$p")" = "$self" ] && continue
    others+="${others:+,}$p"
  done < <(type -ap claude 2>/dev/null)
  [ -z "$others" ] || { REASON="other_claude_on_path:$others"; return 1; }
  return 0
}

# --- self-test: report every rule, launch nothing ----------------------------------
self_test() {
  local out ok=1
  out="{\"pinned\":\"$PINNED\""
  if check_binary; then out+=",\"binary\":\"ok\""; else ok=0; out+=",\"binary\":$(json_str "$REASON")"; fi
  out+=",\"found_version\":$(json_str "${FOUND_VERSION:-}")"
  if check_config_dir; then out+=",\"config_dir\":\"ok\""; else ok=0; out+=",\"config_dir\":$(json_str "$REASON")"; fi
  # not signed in yet is reported, but is not a guard failure (launches still refuse)
  if check_login; then out+=",\"login\":\"ok\""; else out+=",\"login\":$(json_str "$REASON")"; fi
  if check_config_dir && check_sandbox_runs; then out+=",\"sandbox\":\"ok\""; else ok=0; out+=",\"sandbox\":$(json_str "$REASON")"; fi
  if check_no_other_claude; then out+=",\"path\":\"ok\""; else ok=0; out+=",\"path\":$(json_str "$REASON")"; fi
  out+=",\"ok\":$([ $ok -eq 1 ] && echo true || echo false)}"
  printf '%s\n' "$out"
  audit "claude.selftest" "$([ $ok -eq 1 ] && echo ok || echo failed)" "${FOUND_VERSION:-}"
  [ $ok -eq 1 ]
}

# The sandbox's HOME: Claude Code writes caches/logs under $HOME no matter what
# CLAUDE_CONFIG_DIR says, and the real HOME is read-only inside --ro-bind / /.
# It lives inside the (already writable, 0700) server Claude dir.
sandbox_home() { printf '%s/home' "$CLAUDE_DIR"; }

usable_workdir() { # usable_workdir DIR -> 0 when DIR may be bound writable as the bot's cwd
  local d="$1"
  case "$d" in
    ""|/|/usr|/usr/*|/etc|/etc/*|/opt|/opt/*|/boot|/boot/*|/proc|/proc/*|/sys|/sys/*|/dev|/dev/*) return 1 ;;
  esac
  # a directory we cannot enter/write (e.g. an admin's 0700 /home/<user> the
  # installer was started from) can never be bound: bwrap would fail with
  # "Can't find source path ... Permission denied" before Claude starts.
  [ -d "$d" ] && [ -x "$d" ] && [ -w "$d" ]
}

sandbox_args() { # sandbox_args launch|login -> fills SANDBOX_ARGS for bubblewrap
  local mode="${1:-launch}" work="${SANDBOX_CWD_OVERRIDE:-$PWD}" home
  home="$(sandbox_home)"
  ( umask 077; mkdir -p "$home" ) 2>/dev/null
  SANDBOX_ARGS=(--ro-bind / / --dev /dev --proc /proc --tmpfs /tmp
                --bind "$CLAUDE_DIR" "$CLAUDE_DIR"
                --setenv HOME "$home" --setenv TMPDIR /tmp
                --die-with-parent --unshare-pid --unshare-ipc)
  # --new-session (setsid) drops the controlling terminal: right for headless
  # turns (no TIOCSTI into the caller's tty), wrong for the interactive login,
  # which needs the user's terminal for setup-token's prompts.
  [ "$mode" = "login" ] || SANDBOX_ARGS+=(--new-session)
  # Files jarvisd hands Claude by path (--mcp-config, --append-system-prompt-file,
  # --settings) may live in the caller's /tmp, which the private --tmpfs /tmp
  # above would hide: bind exactly those files back, read-only.
  local a f prev=""
  for a in "${GUARD_ARGS[@]+"${GUARD_ARGS[@]}"}"; do
    f=""
    case "$prev" in --mcp-config|--append-system-prompt-file|--system-prompt-file|--settings) f="$a" ;; esac
    case "$a" in --mcp-config=*|--append-system-prompt-file=*|--system-prompt-file=*|--settings=*) f="${a#*=}" ;; esac
    if [ -n "$f" ] && [ -f "$f" ] && [ ! -L "$f" ]; then
      case "$f" in /tmp/*|/var/tmp/*) SANDBOX_ARGS+=(--ro-bind "$f" "$f") ;; esac
    fi
    prev="$a"
  done
  # the bot's working directory stays writable (it is where the work happens);
  # the login never needs the caller's cwd.
  if [ "$mode" = "launch" ] && usable_workdir "$work"; then
    SANDBOX_ARGS+=(--bind "$work" "$work")
  else
    work="$home"
  fi
  # hide the Cindro control token, secrets.json and device keys from the model
  [ -d "$SECRETS_DIR" ] && SANDBOX_ARGS+=(--tmpfs "$SECRETS_DIR")
  SANDBOX_ARGS+=(--chdir "$work")
}

login() { # the one interactive flow: claude setup-token, then store the token 0600
  # setup-token is interactive (it prints a sign-in URL and reads the code the
  # browser shows). Refuse early and clearly instead of failing inside bwrap.
  if [ "${CINDRO_GUARD_LOGIN_NO_TTY_CHECK:-0}" != "1" ]; then
    if ! [ -t 0 ] || ! { : </dev/tty; } 2>/dev/null; then
      echo "claude-guard: --login needs an interactive terminal (stdin is not a TTY)." >&2
      echo "claude-guard: run it over 'ssh -t', e.g.: sudo -u cindro -H /opt/cindro/bin/claude-guard --login" >&2
      echo "claude-guard: or use the Claude sign-in card in Cindro (Settings > Models)." >&2
      audit "claude.login" "no_tty" "$1"
      return 2
    fi
  fi
  audit "claude.login" "setup-token" "$1"
  echo "claude-guard: running 'claude setup-token' for the SERVER's own login." >&2
  echo "claude-guard: never copy a laptop ~/.claude here; this login belongs to cindro-core only." >&2
  sandbox_args login
  "$BWRAP" "${SANDBOX_ARGS[@]}" -- "${RUN_REAL[@]}" setup-token || { echo "claude-guard: setup-token failed" >&2; return 1; }
  local tok=""
  printf 'Paste the token that setup-token printed (input hidden): ' >&2
  IFS= read -rs tok </dev/tty || true
  echo >&2
  store_token "$tok" "$1"
}

# PTY bridge for Cindro's in-app sign-in: setup-token is an interactive (ink)
# program, so jarvisd drives it through a pseudo-terminal it cannot otherwise
# allocate (no TTY under systemd). A very wide window keeps the printed token
# on one line. stdin -> pty, pty -> stdout; exit code is setup-token's.
PTY_HELPER='
import os, pty, sys, select, struct, fcntl, termios
cmd = sys.argv[1:]
pid, fd = pty.fork()
if pid == 0:
    try:
        fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", 60, 2000, 0, 0))
    except Exception:
        pass
    os.environ.setdefault("TERM", "xterm-256color")
    os.execv(cmd[0], cmd)
out = sys.stdout.buffer
inp = sys.stdin.fileno()
reading = True
while True:
    watch = [fd] + ([inp] if reading else [])
    try:
        ready = select.select(watch, [], [], 1.0)[0]
    except InterruptedError:
        continue
    if fd in ready:
        try:
            data = os.read(fd, 65536)
        except OSError:
            data = b""
        if not data:
            break
        out.write(data)
        out.flush()
    if reading and inp in ready:
        data = os.read(inp, 4096)
        if data:
            os.write(fd, data)
        else:
            reading = False
status = os.waitpid(pid, 0)[1]
sys.exit(os.waitstatus_to_exitcode(status))
'

login_session() { # the in-app sign-in: setup-token on a PTY, stdio piped to jarvisd
  command -v python3 >/dev/null 2>&1 || { echo "claude-guard: python3 is required for in-app sign-in" >&2; return 1; }
  audit "claude.login" "setup-token-session" "$1"
  sandbox_args login
  "$BWRAP" "${SANDBOX_ARGS[@]}" -- python3 -c "$PTY_HELPER" "${RUN_REAL[@]}" setup-token
}

# store_token TOKEN VERSION: validate shape, store 0600 atomically.
store_token() {
  local tok="$1"
  tok="${tok//[[:space:]]/}"
  [ -n "$tok" ] || { echo "claude-guard: no token entered; not signed in" >&2; return 1; }
  case "$tok" in
    sk-ant-oat*) ;;
    *) echo "claude-guard: that is not a Claude setup-token (expected sk-ant-oat...); not stored" >&2
       audit "claude.login" "bad_token_shape" "$2"; return 1 ;;
  esac
  ( umask 077; printf '%s\n' "$tok" > "$CLAUDE_DIR/oauth_token.new" ) && mv -f "$CLAUDE_DIR/oauth_token.new" "$CLAUDE_DIR/oauth_token"
  chmod 600 "$CLAUDE_DIR/oauth_token"
  audit "claude.login" "stored" "$2"
  echo "claude-guard: server Claude login stored." >&2
}

main() {
  GUARD_ARGS=("$@")
  if [ "${1:-}" = "--self-test" ]; then self_test; exit $?; fi

  check_binary || refuse "$REASON" "${FOUND_VERSION:-}"
  local version="$FOUND_VERSION"
  check_config_dir || refuse "$REASON" "$version"
  check_sandbox || refuse "$REASON" "$version"

  # rule 2: no self-update, ever
  case "${1:-}" in
    update|upgrade|install|migrate-installer) refuse "update_blocked:$1" "$version" ;;
    doctor) local a; for a in "$@"; do [ "$a" = "--fix" ] && refuse "update_blocked:doctor--fix" "$version"; done ;;
  esac

  export DISABLE_AUTOUPDATER=1
  export CLAUDE_CONFIG_DIR="$CLAUDE_DIR"
  # subscription login only (setup-token); never an API key or a borrowed token
  unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN

  if [ "${1:-}" = "--login" ]; then login "$version"; exit $?; fi
  if [ "${1:-}" = "--login-session" ]; then login_session "$version"; exit $?; fi
  # --store-token: the non-interactive half of the login, for Cindro's own
  # sign-in flow (the daemon runs setup-token in a PTY and pipes the resulting
  # token here on stdin; never on the command line).
  if [ "${1:-}" = "--store-token" ]; then
    local t=""; IFS= read -r t || true; store_token "$t" "$version"; exit $?
  fi

  check_login || refuse "$REASON" "$version"
  CLAUDE_CODE_OAUTH_TOKEN="$(head -n1 "$CLAUDE_DIR/oauth_token")"
  export CLAUDE_CODE_OAUTH_TOKEN
  audit "claude.launch" "ok" "$version"
  sandbox_args launch
  exec "$BWRAP" "${SANDBOX_ARGS[@]}" -- "${RUN_REAL[@]}" "$@"
}

main "$@"
