#!/usr/bin/env bash
#
# Cindro installer — builds the C++ superbuild and installs the desktop app,
# daemon, icon, .desktop launcher, systemd --user unit, and a Sway keybind
# snippet into the user's ~/.local and ~/.config trees.
#
# NO sudo. Everything lands under $HOME. Idempotent: re-running re-builds and
# overwrites the installed copies in place.
#
set -euo pipefail

# E21.06: `install.sh --ask-lend` also asks "what may bots use on this computer?"
# (a laptop that connects to cindro-core); the answers pre-fill the app's setup.
ASK_LEND=0
for arg in "$@"; do
    case "$arg" in --ask-lend) ASK_LEND=1 ;; esac
done

# --- Paths -------------------------------------------------------------------
# Repo root = the parent of this script's packaging/ dir (works from any clone).
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD_DIR="${REPO_ROOT}/build"
PKG_DIR="${REPO_ROOT}/packaging"

BIN_DIR="${HOME}/.local/bin"
ICON_DIR="${HOME}/.local/share/icons/hicolor/scalable/apps"
APP_DIR="${HOME}/.local/share/applications"
SYSTEMD_USER_DIR="${HOME}/.config/systemd/user"
SWAY_CONF_D="${HOME}/.config/sway/config.d"

log() { printf '\033[1;36m==>\033[0m %s\n' "$*"; }

# --- 1. Build the C++ superbuild --------------------------------------------
log "Configuring superbuild (cmake -G Ninja)..."
cmake -S "${REPO_ROOT}" -B "${BUILD_DIR}" -G Ninja

log "Building (cmake --build)..."
cmake --build "${BUILD_DIR}"

# --- 2. Install the binaries -------------------------------------------------
log "Installing binaries into ${BIN_DIR}..."
mkdir -p "${BIN_DIR}"
# A running executable cannot be overwritten (ETXTBSY). Stage and rename so
# source updates install the complete current runtime without killing a process.
# shellcheck source=packaging/atomic-install.sh
. "${PKG_DIR}/atomic-install.sh"
atomic_install_executable "${BUILD_DIR}/daemon/jarvisd" "${BIN_DIR}/jarvisd"
atomic_install_executable "${BUILD_DIR}/desktop/cindro-sidebar" "${BIN_DIR}/cindro-sidebar"
atomic_install_executable "${PKG_DIR}/cindro-core/desktop-sandbox.py" "${BIN_DIR}/cindro-desktop-sandbox"
rm -f "${BIN_DIR}/jarvis-sidebar"  # stale pre-rebrand binary — doesn't self-clean

# --- 3. Install the scalable icon -------------------------------------------
log "Installing icon into ${ICON_DIR}..."
mkdir -p "${ICON_DIR}"
install -m 0644 "${PKG_DIR}/cindro.svg" "${ICON_DIR}/cindro.svg"
rm -f "${ICON_DIR}/jarvis.svg"  # stale pre-rebrand icon

# --- 4. Install the .desktop launcher (substitute __HOME__) ------------------
log "Installing desktop entry into ${APP_DIR}..."
mkdir -p "${APP_DIR}"
sed "s|__HOME__|${HOME}|g" "${PKG_DIR}/cindro.desktop" > "${APP_DIR}/cindro.desktop"
chmod 0644 "${APP_DIR}/cindro.desktop"
rm -f "${APP_DIR}/jarvis.desktop"  # stale pre-rebrand launcher entry

log "Refreshing desktop & icon caches (best-effort)..."
update-desktop-database "${APP_DIR}" 2>/dev/null || true
gtk-update-icon-cache "${HOME}/.local/share/icons/hicolor" 2>/dev/null || true

# --- 5. Install the systemd --user unit -------------------------------------
log "Installing systemd --user unit into ${SYSTEMD_USER_DIR}..."
mkdir -p "${SYSTEMD_USER_DIR}"
install -m 0644 "${PKG_DIR}/jarvisd.service" "${SYSTEMD_USER_DIR}/jarvisd.service"

# --- 5b. Install the outpost-mcp systemd --user unit -------------------------
# Without this, outpost-mcp never runs on a fresh install (only the hand-rolled
# dev box that followed docs/OUTPOST.md manually has it) and the Outpost UI
# panel fails every call with outpost_unreachable (daemon proxies outpost.* to
# 127.0.0.1:8798). Installed alongside jarvisd.service, same "enable when ready"
# convention — see the "Next steps" output below.
if [ -f "${PKG_DIR}/outpost-mcp.service" ]; then
  log "Installing outpost-mcp systemd --user unit into ${SYSTEMD_USER_DIR}..."
  install -m 0644 "${PKG_DIR}/outpost-mcp.service" "${SYSTEMD_USER_DIR}/outpost-mcp.service"
fi

# --- 5b2. Phone server (calls, custom path) ----------------------------------
# Built in a staging copy (so the checkout keeps its dev dependencies) and
# installed at ~/.local/share/jarvis/phone/server, where jarvis-phone.service
# runs it. Optional: without Node the rest of Cindro works and Phone › Calls
# shows what is missing. Settings are written later by "Set up calling".
PHONE_DST="${HOME}/.local/share/jarvis/phone/server"
if [ -d "${REPO_ROOT}/phone/server" ] && command -v npm >/dev/null 2>&1; then
  log "Building the phone server into ${PHONE_DST}..."
  PHONE_STAGE="$(mktemp -d)"
  cp -r "${REPO_ROOT}/phone/server/." "${PHONE_STAGE}/"
  rm -rf "${PHONE_STAGE}/node_modules" "${PHONE_STAGE}/dist"
  if ( cd "${PHONE_STAGE}" && npm ci --no-audit --no-fund >/dev/null && npm run build >/dev/null \
         && npm prune --omit=dev --no-audit --no-fund >/dev/null ); then
    mkdir -p "$(dirname "${PHONE_DST}")"
    rm -rf "${PHONE_DST}.old"
    if [ -d "${PHONE_DST}" ]; then mv "${PHONE_DST}" "${PHONE_DST}.old"; fi
    mv "${PHONE_STAGE}" "${PHONE_DST}"
    chmod 0755 "${PHONE_DST}"
    rm -rf "${PHONE_DST}.old"
    install -m 0644 "${PKG_DIR}/jarvis-phone.service" "${SYSTEMD_USER_DIR}/jarvis-phone.service"
  else
    log "WARNING: phone server build failed; calls stay unavailable (see Phone › Calls)"
    rm -rf "${PHONE_STAGE}"
  fi
else
  log "Skipping the phone server (needs Node.js and npm)."
fi

# --- 5c. Watchdog + nightly encrypted backup (E07.03/E07.04, no LLM) ---------
# Stdlib-only Python scripts + their oneshot services/timers, and the alert unit
# jarvisd.service names in OnFailure=. Timers are NOT enabled here (see "Next
# steps"); backups additionally need an age recipient (cindro-backup init-key).
# This is the laptop/user path (systemctl --user, ~/.config/jarvis). cindro-core
# installs the SAME two scripts as SYSTEM units under the cindro user instead
# (packaging/cindro-core/units/cindro-{watchdog,watchdog-alert,backup}.service +
# these timers, CINDRO_WATCHDOG_SCOPE=system, JARVIS_CONFIG_DIR=/srv/cindro/...;
# see packaging/cindro-core-install.sh). Defaults here are unchanged.
log "Installing cindro-watchdog / cindro-backup and their units..."
atomic_install_executable "${PKG_DIR}/cindro-watchdog" "${BIN_DIR}/cindro-watchdog"
atomic_install_executable "${PKG_DIR}/cindro-backup" "${BIN_DIR}/cindro-backup"
for unit in cindro-watchdog.service cindro-watchdog.timer cindro-watchdog-alert.service \
            cindro-backup.service cindro-backup.timer; do
  install -m 0644 "${PKG_DIR}/${unit}" "${SYSTEMD_USER_DIR}/${unit}"
done
systemctl --user daemon-reload 2>/dev/null || true

# --- 6. Install the Sway keybind snippet ------------------------------------
# We only DROP a file into config.d — we never touch the user's main sway
# config. A sway config that `include`s config.d/* picks this up on reload.
log "Installing Sway keybind snippet into ${SWAY_CONF_D}..."
mkdir -p "${SWAY_CONF_D}"
cat > "${SWAY_CONF_D}/90-cindro.conf" <<'EOF'
bindsym $mod+j exec ~/.local/bin/cindro-sidebar --toggle
EOF
rm -f "${SWAY_CONF_D}/90-jarvis.conf"  # stale pre-rebrand snippet

# --- 6b. Install the Chrome/Edge extension (unpacked) -----------------------
# Chrome blocks silent installs of unpacked extensions, so we stage it at a
# stable path and the in-app "Add the Chrome extension" guide walks you through
# loading it (chrome://extensions → Developer mode → Load unpacked → this folder).
EXT_DIR="${HOME}/.local/share/jarvis/extension"
log "Installing the Chrome extension into ${EXT_DIR}..."
mkdir -p "${EXT_DIR}"
cp -r "${REPO_ROOT}/extension/." "${EXT_DIR}/"

# --- 6c. Install the web console (Bun+Vite+SolidJS dashboard) ---------------
# Stage it, then run it with: cindro web start   (http://127.0.0.1:8788)
# rm -rf first (not just `cp -r` over the top): the dashboard was previously
# plain static files (app.js/style.css/serve.py) — an old install left those
# behind alongside the new src/ tree otherwise, which is confusing to debug.
WEB_DIR="${HOME}/.local/share/jarvis/web"
log "Installing the web console into ${WEB_DIR}..."
rm -rf "${WEB_DIR}"
mkdir -p "${WEB_DIR}"
cp -r "${REPO_ROOT}/web/." "${WEB_DIR}/"
# Never ship a dev checkout's build artifacts — `cindro web start` does its
# own `bun install`/`bun run build` fresh, and a stale/wrong-platform
# node_modules copied in from the source machine could break that.
rm -rf "${WEB_DIR}/node_modules" "${WEB_DIR}/dist"
if ! command -v bun >/dev/null 2>&1; then
  log "WARNING: bun not found on PATH — 'cindro web start' needs it to build/serve the dashboard. Install from https://bun.sh"
fi

# --- 6d. Install the cindro CLI (terminal agent + doctor/status) -------------
# Own venv under the data dir (the engine venv stays untouched); `cindro` goes
# on PATH next to jarvisd. Skipped gracefully when python3-venv is missing.
CLI_VENV="${HOME}/.local/share/jarvis/cli-venv"
if [ -d "${REPO_ROOT}/cli" ]; then
  log "Installing the cindro CLI into ${CLI_VENV}..."
  if env -u PYTHONPATH python3 -m venv "${CLI_VENV}" 2>/dev/null; then
    if ! env -u PYTHONPATH "${CLI_VENV}/bin/pip" install -q --upgrade "${REPO_ROOT}/cli" \
        || ! ln -sf "${CLI_VENV}/bin/cindro" "${HOME}/.local/bin/cindro"; then
      log "WARNING: cindro CLI install failed (pip); skipping"
    fi
  else
    log "WARNING: python3 -m venv unavailable; skipping the cindro CLI"
  fi
fi

# --- 6e. Ensure ~/.local/bin is on PATH (bash / zsh / PowerShell) ------------
# The symlinks above (cindro, cindro-sidebar, outpost-mcp) live in ${BIN_DIR}
# (~/.local/bin). Many distros already put that on PATH via ~/.profile, but not
# all — and zsh and PowerShell (pwsh) don't read ~/.profile at all. So `cindro`
# would be installed yet "command not found" in those shells. Idempotently add
# ~/.local/bin to each installed shell's rc, guarded so re-running install.sh
# never duplicates the line. (The Windows installer does the equivalent by
# adding {app} to the user PATH — see windows/installer/jarvis.iss.)
add_local_bin_to_path() {
  # $1 = rc file, $2 = line to append if the file doesn't already reference the dir
  [ -n "$1" ] || return 0
  mkdir -p "$(dirname "$1")" 2>/dev/null || true
  # Match an actual PATH *assignment* that references the dir (our own line, or
  # the distro's / user's) — not a bare mention of ".local/bin" in a comment or
  # unrelated text, which a plain substring grep would false-match and then skip
  # the real update. Tolerates `PATH=`, `PATH =`, and pwsh's `$env:PATH = `.
  if [ -f "$1" ] && grep -qE 'PATH[[:space:]]*=.*\.local/bin' "$1" 2>/dev/null; then
    return 0   # already puts ~/.local/bin on PATH — leave it alone
  fi
  {
    printf '\n# Added by Cindro install.sh — put ~/.local/bin on PATH\n'
    printf '%s\n' "$2"
  } >> "$1" && log "PATH: added ~/.local/bin to $(basename "$1")"
}
# These variables must expand when the user's shell reads its profile.
# shellcheck disable=SC2016
POSIX_PATH_LINE='export PATH="$HOME/.local/bin:$PATH"'   # bash + zsh share this
if command -v bash >/dev/null 2>&1 || [ -f "${HOME}/.bashrc" ]; then
  add_local_bin_to_path "${HOME}/.bashrc" "${POSIX_PATH_LINE}"
fi
if command -v zsh >/dev/null 2>&1 || [ -f "${HOME}/.zshrc" ]; then
  add_local_bin_to_path "${HOME}/.zshrc" "${POSIX_PATH_LINE}"
fi
if command -v pwsh >/dev/null 2>&1; then
  # shellcheck disable=SC2016
  add_local_bin_to_path "${HOME}/.config/powershell/Microsoft.PowerShell_profile.ps1" \
    '$env:PATH = "$HOME/.local/bin:$env:PATH"'
fi

# --- 6.5 outpost-agent binaries ---------------------------------------------
# The compiled outpost-agent binaries (outpost-mcp/agent-bin/) are gitignored, so
# a from-source install has none and every outpost pairing 404s. Pre-build them
# once here if a Go toolchain is present (the server can also build on demand,
# but paying it at install keeps the first pairing fast).
if [ -x "${REPO_ROOT}/outpost-agent/build.sh" ] && command -v go >/dev/null 2>&1; then
  log "Building outpost-agent binaries (Go found)..."
  if ( cd "${REPO_ROOT}/outpost-agent" && ./build.sh ) >/dev/null 2>&1; then
    log "outpost-agent binaries built into outpost-mcp/agent-bin/"
  else
    log "WARNING: outpost-agent build failed; the server will build on demand"
  fi
fi

# --- 6.6 Install outpost-mcp into its own venv -------------------------------
# Own venv under the data dir (same pattern as the CLI above), fully independent
# of this checkout's path — packaging/outpost-mcp.service previously hardcoded
# the original dev machine's personal clone path (~/projects/computer_use/...)
# and `uv run` from source, so it only ever worked on that one box. Installing
# the package + staging agent-bin at stable, source-independent paths means a
# fresh clone (any location) or a clone that later moves/gets deleted still has
# a working service.
OUTPOST_VENV="${HOME}/.local/share/jarvis/outpost-venv"
OUTPOST_AGENT_BIN_DIR="${HOME}/.local/share/jarvis/outpost-agent-bin"
if [ -d "${REPO_ROOT}/outpost-mcp" ]; then
  log "Installing outpost-mcp into ${OUTPOST_VENV}..."
  if env -u PYTHONPATH python3 -m venv "${OUTPOST_VENV}" 2>/dev/null; then
    if ! env -u PYTHONPATH "${OUTPOST_VENV}/bin/pip" install -q --upgrade "${REPO_ROOT}/outpost-mcp" \
        || ! ln -sf "${OUTPOST_VENV}/bin/outpost-mcp" "${BIN_DIR}/outpost-mcp"; then
      log "WARNING: outpost-mcp install failed (pip); skipping"
    fi
  else
    log "WARNING: python3 -m venv unavailable; skipping outpost-mcp"
  fi
  mkdir -p "${OUTPOST_AGENT_BIN_DIR}"
  cp -r "${REPO_ROOT}/outpost-mcp/agent-bin/." "${OUTPOST_AGENT_BIN_DIR}/" 2>/dev/null || true
fi

# --- 6.7 Coding workers provider (cindro-coding-provider) --------------------
# Shares this laptop's Claude Code / Codex / Cursor with cindro-core as job
# workers (docs/CODING_WORKERS.md). Own venv under the data dir (same pattern as
# the CLI and outpost-mcp above), `cindro-coding-provider` on PATH, and its
# systemd --user unit — enabled and restarted only if this laptop is already
# paired (an unpaired provider has nothing to serve). See
# packaging/coding-provider-install.sh.
# shellcheck source=packaging/coding-provider-install.sh
. "${PKG_DIR}/coding-provider-install.sh"
install_coding_provider "${REPO_ROOT}" "${BIN_DIR}" "${SYSTEMD_USER_DIR}"

# --- 7. Next steps -----------------------------------------------------------
cat <<EOF

$(log "Cindro installed.")

Next steps:
  1. Start the daemon (and enable it at login):
       systemctl --user enable --now jarvisd
     (or from any terminal:  cindro start · cindro status · cindro doctor —
      and plain \`cindro\` opens the full terminal agent)

  1a. Watchdog (restarts a dead jarvisd a bounded number of times, then alerts
      your phone) and nightly encrypted backups:
       systemctl --user enable --now cindro-watchdog.timer
       cindro-backup init-key     # once: makes your recovery key (keep it OFF this machine)
       systemctl --user enable --now cindro-backup.timer
     See docs/BACKUP_PULL_CONTRACT.md for how the phone pulls the backups.

  1b. Outpost (pair/exec/screenshot remote machines) needs its own service —
      it's installed but NOT auto-started, same as jarvisd above:
       systemctl --user enable --now outpost-mcp
     Without this the Outpost page shows "outpost-mcp (:8798) unreachable"
     for every action. See docs/OUTPOST.md for details.

  1c. Coding workers (Claude Code / Codex / Cursor on this laptop as Cindro job
      workers): pair once with the code Core shows (Settings → Devices → Pair a
      computer), share a folder, then start the service:
       cindro-coding-provider pair --url ws://cindro-core:8796/device/ws --code CODE --fingerprint FP
       cindro-coding-provider folders add ~/src
       cindro-coding-provider agents            # installed / signed in?
       systemctl --user enable --now cindro-coding-provider
     See coding-workers/README.md.

  1d. Phone calls (optional): start the phone server, then open the app's
      Phone › Calls and press "Set up calling" (needs a Mistral key):
       systemctl --user enable --now jarvis-phone

  Chrome/Edge extension (optional — for the in-browser agent + side panel):
       open chrome://extensions  →  enable "Developer mode"  →  "Load unpacked"
       →  select:  ${EXT_DIR}
     (The Jarvis app also shows this under Settings → "Add the Chrome extension".)

  2. Sway: reload your config to pick up the \$mod+j keybind:
       swaymsg reload
     (Make sure your sway config includes config.d, e.g.:
        include ~/.config/sway/config.d/*.conf )

  3. KDE: Jarvis now appears in the application launcher.
     Search "Jarvis", then right-click its icon and choose
     "Pin to Task Manager" (or "Add to Panel") to keep it on the taskbar.

EOF

# --- E21.06: what may bots use on this computer? ------------------------------
if [ "${ASK_LEND}" = 1 ]; then
    "${PKG_DIR}/lend-defaults.sh"
fi
