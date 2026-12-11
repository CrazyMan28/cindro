#!/bin/sh
# /usr/local/bin/cindro-coding-provider in the debug image: with FAKE_CLIS=1
# (compose.yml's default) every call, including `docker compose exec`, sees the
# fake claude / codex / cursor-agent and their fake sign-ins instead of real ones.
if [ "${FAKE_CLIS:-0}" = 1 ]; then
    CINDRO_CODING_PATH=/opt/cindro/fake-bin
    CINDRO_CODING_HOME="${HOME}/fake-cli-home"
    CURSOR_API_KEY="${CURSOR_API_KEY:-fake-cursor-key}"
    export CINDRO_CODING_PATH CINDRO_CODING_HOME CURSOR_API_KEY
    mkdir -p "${CINDRO_CODING_HOME}/.claude" "${CINDRO_CODING_HOME}/.codex"
    [ -f "${CINDRO_CODING_HOME}/.claude/.credentials.json" ] || echo '{}' > "${CINDRO_CODING_HOME}/.claude/.credentials.json"
    [ -f "${CINDRO_CODING_HOME}/.codex/auth.json" ] || echo '{}' > "${CINDRO_CODING_HOME}/.codex/auth.json"
fi
exec /opt/cindro/coding-venv/bin/cindro-coding-provider "$@"
