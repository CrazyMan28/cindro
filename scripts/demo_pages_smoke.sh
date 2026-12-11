#!/usr/bin/env bash
# E18.14: load every redesigned desktop page offscreen with --demo, grab a frame,
# and fail on any QML warning/error (binding loops, undefined assigns, missing
# types) or a crash. Run by ctest (demo_pages_smoke); also handy locally:
#   scripts/demo_pages_smoke.sh build/desktop/cindro-sidebar
set -uo pipefail
BIN="${1:-build/desktop/cindro-sidebar}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
echo '{"screens":[{"name":"shot","x":0,"y":0,"width":1920,"height":1200,"logicalDpi":96}]}' > "$OUT/screen.json"
# narrow window: the Bots overlay panel and the collapsed Settings list (8i/8k)
echo '{"screens":[{"name":"shot","x":0,"y":0,"width":1000,"height":800,"logicalDpi":96}]}' > "$OUT/narrow.json"
SCREEN="screen.json"
fail=0
run() {  # name, args...
  local name="$1"; shift
  local log="$OUT/$name.log"
  QT_QPA_PLATFORM="offscreen:configfile=$OUT/$SCREEN" QT_FORCE_STDERR_LOGGING=1 \
    timeout 40 "$BIN" --demo "$@" --shot "$OUT/$name.png" >"$log" 2>&1
  local rc=$?
  # Qt's own locale notice is not ours; everything QML-ish is.
  local bad
  bad=$(grep -E "qml:|\.qml:[0-9]+|ReferenceError|TypeError|Binding loop|Cannot assign|Unable to assign" "$log" | grep -v "shot saved" || true)
  if [ $rc -ne 0 ] || [ ! -s "$OUT/$name.png" ] || [ -n "$bad" ]; then
    echo "FAIL $name (rc=$rc)"; echo "$bad" | head -20; fail=1
  else
    echo "PASS $name"
  fi
}
run home        --page home
run bots        --page bots
run bigview     --page bots --bigview
run coding-big  --page bots --coding-big
run coding-big-detailed --page bots --coding-big --detailed
run bots-detailed --page bots --detailed
run bots-tasks  --page bots --bot-tab tasks
run inbox       --page inbox
run plans       --page plans
run files       --page files
run boot        --page boot
run onboarding  --page onboarding
run connect     --page connect
for p in voice computer browser canvas widgets sessions tasks memory skills agents schedules activity memgraph replay mcp plugins outpost policy brains phone; do
  run "$p" --page "$p"
done
for p in appearance connections bots models permissions devices desktops files computer memory notes skills mcp usage modes automations phone security backups server; do
  run "settings-$p" --page settings --settings "$p"
done
run palette     --page home --palette plan
SCREEN="narrow.json"
run narrow-home --page home
run narrow-bots --page bots --bot-panel --bot-tab tasks
run narrow-settings --page settings --settings devices
SCREEN="screen.json"
[ $fail -eq 0 ] && echo "ALL PASS"
exit $fail
