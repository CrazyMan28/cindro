#!/usr/bin/env bash
# Entry point of the coding-workers debug image (Dockerfile.fedora / Dockerfile.ubuntu).
#
#   entrypoint.sh jarvisd    Core (JARVIS_ROLE=server) on 127.0.0.1:8795 (control) / :8796 (device)
#   entrypoint.sh provider   pair with that Core (first start), share /repos, approve, then serve
#   entrypoint.sh status     what Core sees of this provider (devices + coding environment)
#   entrypoint.sh <cmd...>   run anything else (e.g. bash)
#
# The provider container shares the jarvisd container's network namespace
# (compose.yml: network_mode service:jarvisd) because Core's sockets are
# loopback-only, and mounts Core's config read-only for the admin token.
set -euo pipefail

VENV_PY=/opt/cindro/coding-venv/bin/python3
LINK=/opt/cindro/core_link.py

log() { printf '[%s] %s\n' "$1" "${*:2}" >&2; }

run_jarvisd() {
    local cfg="${HOME}/.config/jarvis"
    mkdir -p "${cfg}" "${HOME}/.local/share/jarvis"
    if [ ! -f "${cfg}/config.toml" ]; then
        cat > "${cfg}/config.toml" <<EOF
control_port = ${CINDRO_CONTROL_PORT:-8795}
device_port = ${CINDRO_DEVICE_PORT:-8796}
let_jarvis_use_computer = false
auto_update = false
EOF
        log jarvisd "wrote ${cfg}/config.toml"
    fi
    export JARVIS_ROLE="${JARVIS_ROLE:-server}" QT_QPA_PLATFORM=offscreen
    log jarvisd "starting jarvisd (role ${JARVIS_ROLE})"
    exec /opt/cindro/bin/jarvisd
}

demo_repo() {
    # An empty shared folder gets one small git repo to work in.
    local root="${1}"
    mkdir -p "${root}"
    if [ -z "$(ls -A "${root}" 2>/dev/null)" ]; then
        git init -q -b main "${root}/demo"
        printf '# demo\n\nA scratch repo for coding workers.\n' > "${root}/demo/README.md"
        git -C "${root}/demo" add README.md
        git -C "${root}/demo" commit -qm "init"
        log provider "created ${root}/demo"
    fi
}

run_provider() {
    git config --global user.name >/dev/null 2>&1 || git config --global user.name "Cindro coding worker"
    git config --global user.email >/dev/null 2>&1 || git config --global user.email "coding-worker@cindro.invalid"
    if [ "${FAKE_CLIS:-0}" = 1 ]; then log provider "FAKE_CLIS=1: using the fake CLIs in /opt/cindro/fake-bin"; fi
    local folders="${CODING_FOLDERS:-/repos}" folder
    IFS=: read -r -a dirs <<< "${folders}"
    for folder in "${dirs[@]}"; do demo_repo "${folder}"; done

    "${VENV_PY}" "${LINK}" pair
    for folder in "${dirs[@]}"; do cindro-coding-provider folders add "${folder}" >/dev/null; done
    cindro-coding-provider agents >&2 || true

    cindro-coding-provider serve &
    local serve=$!
    trap 'kill -TERM "${serve}" 2>/dev/null; wait "${serve}"; exit 0' TERM INT
    if ! "${VENV_PY}" "${LINK}" approve; then
        log provider "approval on Core failed (see above); the provider keeps running for debugging"
    fi
    wait "${serve}"
}

case "${1:-provider}" in
    jarvisd) run_jarvisd ;;
    provider) run_provider ;;
    status) shift; exec "${VENV_PY}" "${LINK}" status "$@" ;;
    *) exec "$@" ;;
esac
