#!/usr/bin/env bash
# shellcheck disable=SC2016  # the fakes are single-quoted on purpose: they expand when they run
# Test doubles for cindro-core-install.sh (sourced by scripts/installer_idempotency.sh
# and packaging/tests/test_cindro_core_install.py). TEST ONLY.
#
# cindro_make_fakes BIN STATE  writes fake system commands into BIN. Each fake keeps
# its "machine state" as files under STATE and appends every call to STATE/calls.log,
# so a test can assert both what the installer did and that a re-run did NOTHING.
# Calls that would change a real machine are logged with a leading "CHANGE ".
#
# Failure injection (environment): FAKE_TS_FAIL=1 makes `tailscale up` time out.

cindro_make_fakes() {
  local bin="$1" st="$2"
  mkdir -p "$bin" "$st"
  : > "$st/calls.log"

  _fake() { # name body
    { printf '#!/usr/bin/env bash\n'; printf 'ST=%q\n' "$st"; printf '%s\n' "$2"; } > "$bin/$1"
    chmod +x "$bin/$1"
  }

  # The installer fixture represents the R710, not the CI runner's two CPUs.
  # Otherwise the host preflight exits before the consent tests reach their prompt.
  _fake nproc 'echo 24'
  _fake rpm 'echo "rpm $*" >> "$ST/calls.log"; [ -e "$ST/dnf-installed" ]'
  _fake dnf 'case "$*" in
  *config-manager*) echo "CHANGE dnf $*" >> "$ST/calls.log" ;;
  *install*tailscale*) echo "CHANGE dnf $*" >> "$ST/calls.log" ;;
  *install*) echo "CHANGE dnf install" >> "$ST/calls.log"; touch "$ST/dnf-installed" ;;
  *) echo "dnf $*" >> "$ST/calls.log" ;;
esac'
  _fake useradd 'echo "CHANGE useradd $*" >> "$ST/calls.log"; echo "${@: -1}" >> "$ST/users"'
  _fake getent 'if [ "$1" = passwd ] && grep -qx "$2" "$ST/users" 2>/dev/null; then
  echo "$2:x:990:990:cindro-core services:/srv/cindro/state/home:/usr/sbin/nologin"; exit 0; fi
exec /usr/bin/getent "$@"'
  _fake runuser 'echo "runuser $*" >> "$ST/calls.log"; while [ $# -gt 0 ] && [ "$1" != "--" ]; do shift; done; shift; exec "$@"'
  _fake systemctl 'case "$1" in
  get-default) cat "$ST/default-target" 2>/dev/null || echo graphical.target ;;
  set-default) echo "CHANGE systemctl $*" >> "$ST/calls.log"; echo "$2" > "$ST/default-target" ;;
  daemon-reload) echo "CHANGE systemctl daemon-reload" >> "$ST/calls.log" ;;
  restart) echo "CHANGE systemctl $*" >> "$ST/calls.log"
           [ "${FAKE_RESTART_FAIL:-0}" = 1 ] && exit 1
           shift; for u in "$@"; do touch "$ST/active-$u"; done ;;
  enable) echo "CHANGE systemctl $*" >> "$ST/calls.log"; shift; [ "$1" = "--now" ] && shift
          for u in "$@"; do touch "$ST/enabled-$u" "$ST/active-$u"; done ;;
  is-enabled) [ -e "$ST/enabled-$2" ] && echo enabled || { echo disabled; exit 1; } ;;
  is-active) u="${@: -1}"; [ -e "$ST/active-$u" ] ;;
  *) echo "systemctl $*" >> "$ST/calls.log" ;;
esac'
  _fake tailscale 'case "$1" in
  status) if [ -e "$ST/ts-up" ]; then echo "{\"BackendState\":\"Running\",\"Self\":{\"HostName\":\"cindro-core\",\"Tags\":[\"tag:cindro-core\"]}}";
          else echo "{\"BackendState\":\"NeedsLogin\",\"Self\":{}}"; fi ;;
  up) echo "CHANGE tailscale $*" >> "$ST/calls.log"
      if [ "${FAKE_TS_FAIL:-0}" = 1 ]; then echo "timeout waiting for Tailscale login" >&2; exit 1; fi
      echo "To authenticate, visit: https://login.tailscale.com/a/fake"; touch "$ST/ts-up" ;;
  *) echo "tailscale $*" >> "$ST/calls.log" ;;
esac'
  # npm install --prefix DIR ... <pkg@version>: lays down a believable package tree
  _fake npm 'echo "CHANGE npm $*" >> "$ST/calls.log"
prefix=""; pkg="${@: -1}"
while [ $# -gt 0 ]; do [ "$1" = "--prefix" ] && prefix="$2"; shift; done
case "$pkg" in
  @openai/codex@*)
    mkdir -p "$prefix/node_modules/.bin"
    cat > "$prefix/node_modules/.bin/codex" <<EOF
#!/usr/bin/env bash
case "\$*" in
  --version) echo "codex-cli 0.99.0" ;;
  "login status") [ -e "$ST/codex-login" ] && echo "Logged in using ChatGPT" || { echo "Not logged in"; exit 1; } ;;
  "login --device-auth") echo "CHANGE codex login --device-auth" >> "$ST/calls.log"; echo "Visit https://auth.openai.com/codex/device and enter ABCD-EFGH"; touch "$ST/codex-login" ;;
esac
EOF
    chmod +x "$prefix/node_modules/.bin/codex" ;;
  @anthropic-ai/claude-code@*)
    v="${pkg##*@}"; d="$prefix/node_modules/@anthropic-ai/claude-code"
    mkdir -p "$d" "$prefix/node_modules/.bin"
    printf "{\n  \"name\": \"@anthropic-ai/claude-code\",\n  \"version\": \"%s\"\n}\n" "$v" > "$d/package.json"
    printf "#!/usr/bin/env bash\n[ \"\$1\" = --version ] && { echo \"%s (Claude Code)\"; exit 0; }\necho ran\n" "$v" > "$d/cli.js"
    chmod +x "$d/cli.js"; ln -sfn ../@anthropic-ai/claude-code/cli.js "$prefix/node_modules/.bin/claude" ;;
esac'
  _fake bwrap 'while [ $# -gt 0 ] && [ "$1" != "--" ]; do shift; done; shift; exec "$@"'
  # a headless "sway": makes its sockets, answers swaymsg, lives until killed
  _fake sway 'case "${1:-}" in --version) echo "sway version 1.11-fake"; exit 0 ;; esac
mkdir -p "$XDG_RUNTIME_DIR"; : > "$XDG_RUNTIME_DIR/wayland-1"; : > "$XDG_RUNTIME_DIR/sway-ipc.1000.$$.sock"
echo "headless sway (fake) WLR_BACKENDS=$WLR_BACKENDS WLR_RENDERER=$WLR_RENDERER"
trap "exit 0" TERM; while :; do sleep 0.2; done'
  _fake swaymsg 'case "$*" in *get_outputs*) echo "[{\"name\":\"HEADLESS-1\"}]" ;; *get_tree*) echo "{\"nodes\":[{\"app_id\": \"org.kde.konsole\"}]}" ;; *exit*) true ;; esac'
  _fake dbus-run-session 'exec "$@"'
  _fake konsole 'trap "exit 0" TERM; while :; do sleep 0.2; done'
  _fake grim 'printf "\x89PNG\r\n\x1a\nfake" > "${@: -1}"'
}
