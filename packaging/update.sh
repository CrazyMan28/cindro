#!/usr/bin/env bash
#
# Jarvis self-update (Linux). Called by the daemon's Updater (auto, on the
# auto_update interval) and by the manual "Check for updates" button.
#
#   update.sh check   -> prints JSON {current, latest, behind} and exits 0
#   update.sh apply    -> pulls origin/main, rebuilds, restarts jarvisd, exits 0
#
# Only tracks `main` (production), respecting the dev->qa->main flow. Safe to run
# from a git checkout; for a non-git install it reports behind=false (the packaged
# build is updated by re-running the installer/bootstrap).
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"
MODE="${1:-check}"
BRANCH="main"
fail_update() { printf '{"updated":false,"reason":"%s"}\n' "$1"; exit 1; }

is_git() { git rev-parse --git-dir >/dev/null 2>&1; }

if ! is_git; then
  echo '{"current":null,"latest":null,"behind":false,"reason":"not a git checkout — update via the installer/bootstrap"}'
  exit 0
fi

if ! git fetch --quiet origin "$BRANCH"; then
  if [ "$MODE" = apply ]; then fail_update "could not fetch the latest main"; fi
  echo '{"current":null,"latest":null,"behind":false,"reason":"could not check the latest main"}'
  exit 1
fi
CURRENT="$(git rev-parse HEAD)"
LATEST="$(git rev-parse "origin/$BRANCH" 2>/dev/null || echo "")"
PENDING_FILE="$(git rev-parse --git-path cindro-update-pending)"
PENDING_INSTALLATION=false
if [ -f "$PENDING_FILE" ]; then PENDING_INSTALLATION=true; fi
BEHIND=false
if [ -n "$LATEST" ] && [ "$CURRENT" != "$LATEST" ] && git merge-base --is-ancestor "$CURRENT" "origin/$BRANCH" 2>/dev/null; then
  BEHIND=true
fi
[ "$PENDING_INSTALLATION" = true ] && BEHIND=true

if [ "$MODE" = "check" ]; then
  REASON=""; [ "$PENDING_INSTALLATION" = true ] && REASON="previous runtime installation is incomplete; apply again to resume"
  printf '{"current":"%s","latest":"%s","behind":%s,"branch":"%s","pending_installation":%s,"reason":"%s"}\n' \
    "${CURRENT:0:12}" "${LATEST:0:12}" "$BEHIND" "$BRANCH" "$PENDING_INSTALLATION" "$REASON"
  exit 0
fi

if [ "$MODE" != "apply" ]; then echo "usage: update.sh check|apply" >&2; exit 2; fi

if [ "$BEHIND" != "true" ]; then
  echo '{"updated":false,"reason":"already up to date"}'
  exit 0
fi

echo ">> updating Jarvis to origin/$BRANCH …" >&2
# Advancing HEAD does not prove that binaries/helpers installed. Retain this
# marker until every runtime installation step succeeds so a failed update can
# resume even when the checkout already equals origin/main on the next run.
PENDING_STAGE="$(mktemp "${PENDING_FILE}.XXXXXX")" || fail_update "could not record the pending runtime installation"
if ! printf '%s\n' "$LATEST" > "$PENDING_STAGE" || ! mv -f "$PENDING_STAGE" "$PENDING_FILE"; then
  rm -f "$PENDING_STAGE"
  fail_update "could not record the pending runtime installation"
fi
# Fast-forward main (no local divergence expected on an end-user install).
git checkout --quiet "$BRANCH" || fail_update "could not switch to main; preserve and resolve local changes first"
git merge --ff-only --quiet "origin/$BRANCH" || fail_update "main cannot be updated without resolving local changes"
# Rebuild C++ (incremental) + refresh the engine venv if pyproject changed.
env -u PYTHONPATH cmake -S "$REPO_ROOT" -B "$REPO_ROOT/build" -G Ninja >/dev/null || fail_update "Cindro build configuration failed"
env -u PYTHONPATH cmake --build "$REPO_ROOT/build" >/dev/null || fail_update "Cindro build failed"
( cd "$REPO_ROOT/computer-use" && env -u PYTHONPATH .venv/bin/pip install -q -e . ) || fail_update "computer-use runtime update failed"
"$REPO_ROOT/packaging/install.sh" >/dev/null || fail_update "Cindro runtime installation failed"
rm -f "$PENDING_FILE" || fail_update "could not finish the runtime installation state"

# Restart the daemon so the new build is live (the UI reconnects automatically).
RESTART_REQUIRED=false
if command -v systemctl >/dev/null 2>&1; then
  systemctl --user restart jarvisd 2>/dev/null || RESTART_REQUIRED=true
else RESTART_REQUIRED=true
fi
NEW="$(git rev-parse --short HEAD)"
printf '{"updated":true,"to":"%s","restart":"jarvisd","restart_required":%s}\n' "$NEW" "$RESTART_REQUIRED"
