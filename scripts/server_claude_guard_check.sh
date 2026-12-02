#!/usr/bin/env bash
#
# E03.07 CI check: the server Claude guard (packaging/cindro-core/claude-guard.sh)
# launches ONLY the pinned Claude Code 2.1.112 and refuses + audits everything else.
#
# Runs the REAL guard script against fake `claude --version` outputs (the fakes
# are tiny shell scripts in a temp dir; a fake bwrap just runs the command after
# `--`). Needs only bash + coreutils. No network, no root, nothing installed.
#
#   scripts/server_claude_guard_check.sh          # prints one line per case; exit 0 = all pass
#   scripts/server_claude_guard_check.sh -v       # also show each case's guard stderr
#
# What this does NOT prove: that the real 2.1.112 npm package prints
# "2.1.112 (Claude Code)" (checked once by hand in a Fedora 44 container, see the
# E03 notes in AGENTS.md) or that bubblewrap works inside the VM (real hardware).
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GUARD="$REPO/packaging/cindro-core/claude-guard.sh"
VERBOSE=0; [ "${1:-}" = "-v" ] && VERBOSE=1
T="$(mktemp -d /tmp/cindro-guard.XXXXXX)"; trap 'rm -rf "$T"' EXIT
pass=0; fail=0

# fake bubblewrap: drop every option up to `--`, then run the command
mkdir -p "$T/bin"
cat > "$T/bin/bwrap" <<'EOF'
#!/usr/bin/env bash
while [ $# -gt 0 ] && [ "$1" != "--" ]; do shift; done
shift
exec "$@"
EOF
chmod +x "$T/bin/bwrap"

# setup <version-line> [exit-code] [package.json version]
setup() {
  rm -rf "$T/pin" "$T/claude" "$T/audit.jsonl" "$T/ran"
  local pkg="$T/pin/node_modules/@anthropic-ai/claude-code"
  mkdir -p "$pkg" "$T/pin/node_modules/.bin" "$T/claude"
  chmod 700 "$T/claude"
  printf '{\n  "name": "@anthropic-ai/claude-code",\n  "version": "%s"\n}\n' "${3:-2.1.112}" > "$pkg/package.json"
  cat > "$pkg/cli.js" <<EOF
#!/usr/bin/env bash
if [ "\${1:-}" = "--version" ]; then printf '%b\n' '$1'; exit ${2:-0}; fi
echo "RAN \$* DISABLE_AUTOUPDATER=\${DISABLE_AUTOUPDATER:-} CLAUDE_CONFIG_DIR=\${CLAUDE_CONFIG_DIR:-} TOKEN=\${CLAUDE_CODE_OAUTH_TOKEN:+set} APIKEY=\${ANTHROPIC_API_KEY:-}" > "$T/ran"
EOF
  chmod +x "$pkg/cli.js"
  ln -s ../@anthropic-ai/claude-code/cli.js "$T/pin/node_modules/.bin/claude"
  ( umask 077; echo "sk-ant-oat01-fake-server-token" > "$T/claude/oauth_token" )
}

guard() { # guard <args...>; sets RC, ERR
  ERR="$(env PATH="$T/bin:/usr/bin:/bin" \
    CINDRO_GUARD_PIN_DIR="$T/pin" CINDRO_GUARD_CLAUDE_DIR="$T/claude" \
    CINDRO_GUARD_SECRETS_DIR="$T/nonexistent" CINDRO_GUARD_AUDIT_LOG="$T/audit.jsonl" \
    CINDRO_GUARD_BWRAP="$T/bin/bwrap" CINDRO_GUARD_SYSLOG=0 CINDRO_GUARD_VERSION_TIMEOUT=5 \
    ANTHROPIC_API_KEY="must-be-dropped" \
    bash "$GUARD" "$@" 2>&1 >/dev/null)"
  RC=$?
  [ $VERBOSE -eq 1 ] && [ -n "$ERR" ] && printf '        guard: %s\n' "$ERR"
}

ok()  { pass=$((pass + 1)); printf 'PASS  %s\n' "$1"; }
bad() { fail=$((fail + 1)); printf 'FAIL  %s\n      %s\n' "$1" "$2"; }

expect_allowed() { # name
  if [ "$RC" -eq 0 ] && grep -q '^RAN -p hi DISABLE_AUTOUPDATER=1 ' "$T/ran" 2>/dev/null \
     && grep -q "CLAUDE_CONFIG_DIR=$T/claude TOKEN=set APIKEY=\$" "$T/ran" \
     && grep -q '"event":"claude.launch","reason":"ok","version":"2.1.112"' "$T/audit.jsonl"; then
    ok "$1"
  else
    bad "$1" "rc=$RC ran=$(cat "$T/ran" 2>/dev/null) audit=$(tail -n1 "$T/audit.jsonl" 2>/dev/null)"
  fi
}

expect_refused() { # name reason-substring
  if [ "$RC" -eq 126 ] && [ ! -e "$T/ran" ] \
     && grep -q "\"event\":\"claude.refused\",\"reason\":\"$2" "$T/audit.jsonl" 2>/dev/null; then
    ok "$1 -> refused ($2), audited"
  else
    bad "$1" "rc=$RC ran=$(cat "$T/ran" 2>/dev/null || echo no) audit=$(tail -n1 "$T/audit.jsonl" 2>/dev/null)"
  fi
}

# --- the pinned release runs, with auto-update off, the server login, no API key ---
setup "2.1.112 (Claude Code)"; guard -p hi; expect_allowed "2.1.112 (Claude Code) launches"

# --- every other version is refused (and nothing runs) ------------------------------
setup "2.1.113 (Claude Code)";          guard -p hi; expect_refused "2.1.113 (first Bun build)" "version_mismatch:2.1.113"
setup "2.2.0 (Claude Code)";            guard -p hi; expect_refused "2.2.0" "version_mismatch:2.2.0"
setup "2.1.111 (Claude Code)";          guard -p hi; expect_refused "2.1.111 (older)" "version_mismatch:2.1.111"
setup "1.0.128 (Claude Code)";          guard -p hi; expect_refused "1.0.128" "version_mismatch:1.0.128"
setup "2.1.1120 (Claude Code)";         guard -p hi; expect_refused "2.1.1120 (prefix match trap)" "version_mismatch:2.1.1120"
setup "v2.1.112 (Claude Code)";         guard -p hi; expect_refused "v2.1.112 (unexpected format)" "version_unparseable"
setup "2.1.112-beta.1 (Claude Code)";   guard -p hi; expect_refused "2.1.112-beta.1" "version_unparseable"
setup "2.1.112";                        guard -p hi; expect_refused "bare 2.1.112 (not Claude Code)" "version_unparseable"
setup "2.1.112 (Claude Code) extra";    guard -p hi; expect_refused "trailing text" "version_unparseable"
setup "";                               guard -p hi; expect_refused "empty --version" "version_unparseable"
setup "Illegal instruction (core dumped)" 132; guard -p hi; expect_refused "SIGILL on a non-AVX CPU" "version_command_failed:rc=132"
setup "2.1.112 (Claude Code)" 0 "2.1.113"; guard -p hi; expect_refused "package.json says 2.1.113" "package_version_mismatch:2.1.113"

# --- the binary must be the pinned install, not something linked in from elsewhere -
setup "2.1.112 (Claude Code)"
mkdir -p "$T/elsewhere"; cp "$T/pin/node_modules/@anthropic-ai/claude-code/cli.js" "$T/elsewhere/claude"
ln -sfn "$T/elsewhere/claude" "$T/pin/node_modules/.bin/claude"
guard -p hi; expect_refused "binary symlinked outside the pin dir" "binary_outside_pin_dir"
setup "2.1.112 (Claude Code)"; rm -f "$T/pin/node_modules/.bin/claude"
guard -p hi; expect_refused "not installed" "not_installed"

# --- no self-update, ever -------------------------------------------------------------
setup "2.1.112 (Claude Code)"; guard update;           expect_refused "claude update" "update_blocked:update"
setup "2.1.112 (Claude Code)"; guard install stable;   expect_refused "claude install" "update_blocked:install"
setup "2.1.112 (Claude Code)"; guard migrate-installer; expect_refused "claude migrate-installer" "update_blocked:migrate-installer"
setup "2.1.112 (Claude Code)"; guard doctor --fix;     expect_refused "claude doctor --fix" "update_blocked:doctor--fix"

# --- the server's own login only; never a laptop ~/.claude mirror -------------------
setup "2.1.112 (Claude Code)"; rm -f "$T/claude/oauth_token"; guard -p hi; expect_refused "no server login" "not_signed_in"
setup "2.1.112 (Claude Code)"; chmod 644 "$T/claude/oauth_token"; guard -p hi; expect_refused "token readable by others" "token_mode_644"
setup "2.1.112 (Claude Code)"; chmod 755 "$T/claude"; guard -p hi; expect_refused "config dir 0755" "config_dir_mode_755"
setup "2.1.112 (Claude Code)"; touch "$T/claude/.stfolder"; guard -p hi; expect_refused "Syncthing mirror of a laptop ~/.claude" "config_dir_is_a_mirror:.stfolder"
setup "2.1.112 (Claude Code)"; echo '{}' > "$T/claude/.credentials.json"; guard -p hi; expect_refused "copied laptop .credentials.json" "foreign_credentials_file"
setup "2.1.112 (Claude Code)"; mv "$T/claude" "$T/claude.real"; ln -s "$T/claude.real" "$T/claude"
guard -p hi; expect_refused "config dir is a symlink" "config_dir_is_symlink"; rm -f "$T/claude"; mkdir -p "$T/claude"

# --- sandbox is mandatory ---------------------------------------------------------------
setup "2.1.112 (Claude Code)"
ERR="$(env PATH="/usr/bin:/bin" CINDRO_GUARD_PIN_DIR="$T/pin" CINDRO_GUARD_CLAUDE_DIR="$T/claude" \
  CINDRO_GUARD_AUDIT_LOG="$T/audit.jsonl" CINDRO_GUARD_BWRAP="$T/no-such-bwrap" CINDRO_GUARD_SYSLOG=0 \
  bash "$GUARD" -p hi 2>&1 >/dev/null)"; RC=$?
expect_refused "no bubblewrap" "no_sandbox:bwrap_missing"

# --- self-test reports, launches nothing -------------------------------------------------
setup "2.1.113 (Claude Code)"
OUT="$(env PATH="$T/bin:/usr/bin:/bin" CINDRO_GUARD_PIN_DIR="$T/pin" CINDRO_GUARD_CLAUDE_DIR="$T/claude" \
  CINDRO_GUARD_AUDIT_LOG="$T/audit.jsonl" CINDRO_GUARD_BWRAP="$T/bin/bwrap" CINDRO_GUARD_SYSLOG=0 \
  bash "$GUARD" --self-test 2>/dev/null)"; RC=$?
if [ $RC -ne 0 ] && [[ "$OUT" == *'"binary":"version_mismatch:2.1.113"'* ]] && [[ "$OUT" == *'"ok":false'* ]] && [ ! -e "$T/ran" ]; then
  ok "--self-test flags 2.1.113 and runs nothing"
else bad "--self-test flags 2.1.113" "rc=$RC out=$OUT"; fi
setup "2.1.112 (Claude Code)"
OUT="$(env PATH="$T/bin:/usr/bin:/bin" CINDRO_GUARD_PIN_DIR="$T/pin" CINDRO_GUARD_CLAUDE_DIR="$T/claude" \
  CINDRO_GUARD_AUDIT_LOG="$T/audit.jsonl" CINDRO_GUARD_BWRAP="$T/bin/bwrap" CINDRO_GUARD_SYSLOG=0 \
  bash "$GUARD" --self-test 2>/dev/null)"; RC=$?
if [ $RC -eq 0 ] && [[ "$OUT" == *'"ok":true'* ]] && [ ! -e "$T/ran" ]; then
  ok "--self-test passes for the pinned install"
else bad "--self-test passes for the pinned install" "rc=$RC out=$OUT"; fi

echo "server Claude guard: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
