# shellcheck shell=bash
#
# Coding workers provider (cindro-coding-provider, coding-workers/): shares this
# computer's Claude Code / Codex / Cursor CLIs with Cindro Core as job workers.
# See docs/CODING_WORKERS.md and coding-workers/README.md.
#
# Sourced by packaging/install.sh (and the infra/coding-workers Docker images).
# No sudo; everything lands under $HOME. Idempotent.
#
#   coding_provider_venv REPO_ROOT VENV
#       (Re)install the coding-workers package into its own venv, plus the
#       three stdlib+cryptography files of the provider SDK it needs
#       (computer_use_mcp.device_provider), so the venv does not depend on this
#       checkout staying where it is. CODING_VENV_SYSTEM_PACKAGES=1 uses the
#       distro's python3-{cryptography,websockets,hatchling} instead of PyPI.
#   install_coding_provider REPO_ROOT BIN_DIR SYSTEMD_USER_DIR
#       The install.sh step: venv under ~/.local/share/jarvis/coding-venv,
#       `cindro-coding-provider` linked into BIN_DIR, the systemd --user unit
#       installed, and enabled + (re)started only when this computer is already
#       paired. An unpaired provider's `serve` exits 2, so it is never started.

CODING_SDK_FILES="__init__.py device_provider.py action_canon.py"

if ! declare -F log >/dev/null 2>&1; then
    log() { printf '==> %s\n' "$*"; }
fi

coding_provider_venv() {
    local repo="$1" venv="$2" site file
    if [ "${CODING_VENV_SYSTEM_PACKAGES:-0}" = 1 ]; then
        # No PyPI: cryptography, websockets and hatchling come from the distro
        # (the Docker images; python3-{cryptography,websockets,hatchling}).
        env -u PYTHONPATH python3 -m venv --system-site-packages "${venv}" || return 1
        env -u PYTHONPATH "${venv}/bin/pip" install -q --disable-pip-version-check --no-index \
            --no-build-isolation --no-deps --upgrade "${repo}/coding-workers" || return 1
    else
        env -u PYTHONPATH python3 -m venv "${venv}" || return 1
        env -u PYTHONPATH "${venv}/bin/pip" install -q --disable-pip-version-check --upgrade \
            "${repo}/coding-workers" || return 1
    fi
    site="$(env -u PYTHONPATH "${venv}/bin/python3" -c \
        'import sysconfig; print(sysconfig.get_paths()["purelib"])')" || return 1
    mkdir -p "${site}/computer_use_mcp" || return 1
    for file in ${CODING_SDK_FILES}; do
        install -m 0644 "${repo}/computer-use/computer_use_mcp/${file}" "${site}/computer_use_mcp/${file}" || return 1
    done
    env -u PYTHONPATH "${venv}/bin/python3" -c \
        'import computer_use_mcp.device_provider, cindro_coding.host' || return 1
}

# Exit 0 when this user's provider is paired (it has a Core device id and its key).
coding_provider_paired() {
    local venv="$1"
    env -u PYTHONPATH "${venv}/bin/python3" -c \
        'import sys; from cindro_coding.host import is_paired; sys.exit(0 if is_paired() else 1)' 2>/dev/null
}

install_coding_provider() {
    local repo="$1" bin_dir="$2" unit_dir="$3"
    local venv="${CODING_VENV:-${HOME}/.local/share/jarvis/coding-venv}"
    local unit="cindro-coding-provider.service"
    [ -d "${repo}/coding-workers" ] || return 0
    log "Installing the coding workers provider into ${venv}..."
    if ! command -v python3 >/dev/null 2>&1; then
        log "WARNING: python3 not found; skipping cindro-coding-provider"
        return 0
    fi
    if ! coding_provider_venv "${repo}" "${venv}"; then
        log "WARNING: cindro-coding-provider install failed (venv/pip); skipping"
        return 0
    fi
    mkdir -p "${bin_dir}" "${unit_dir}"
    ln -sf "${venv}/bin/cindro-coding-provider" "${bin_dir}/cindro-coding-provider"
    install -m 0644 "${repo}/packaging/${unit}" "${unit_dir}/${unit}"
    systemctl --user daemon-reload 2>/dev/null || true
    if coding_provider_paired "${venv}"; then
        # Already paired: keep it running on the freshly installed code.
        if systemctl --user enable "${unit}" 2>/dev/null && systemctl --user restart "${unit}" 2>/dev/null; then
            log "cindro-coding-provider is paired: enabled and restarted ${unit}"
        else
            log "WARNING: could not enable/restart ${unit} (no systemd --user session?)"
        fi
    else
        log "cindro-coding-provider installed (not paired yet, so ${unit} is not started)"
    fi
}
