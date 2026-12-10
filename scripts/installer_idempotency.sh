#!/usr/bin/env bash
#
# E03.01 smoke: the cindro-core installer survives a failed step, resumes where it
# stopped, is a no-op the second time, and never touches the Proxmox host
# without an explicit yes. This is the `install` acceptance scenario's flow:
#
#   run 1: joining the tailnet times out      -> exit 1, progress saved, earlier steps done
#   run 2: same command                       -> resumes AT the tailnet step, finishes
#   run 3: same command again                 -> changed=0, no command that changes the
#                                                machine runs, the tree is byte-identical
#   host:  on a Proxmox host, answering "n"   -> exit 3, no pveum / API call at all
#   host:  --non-interactive without --yes    -> refused the same way
#   dry-run (host and VM)                     -> every step printed, nothing written
#
# It runs the REAL installer against a sandbox root (CINDRO_ROOT) with fake system
# commands (packaging/tests/fakes.sh: dnf, systemctl, tailscale, npm, sway...).
# No root, no network, no systemd. What only a real Fedora VM / the R710 can prove
# is listed in docs/CINDRO_CORE_INSTALL.md ("What the tests do not prove").
#
#   scripts/installer_idempotency.sh        # exit 0 = every check passed
#   KEEP=1 scripts/installer_idempotency.sh # keep the sandbox for inspection
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALLER="$REPO/packaging/cindro-core-install.sh"
T="$(mktemp -d /tmp/cindro-install-smoke.XXXXXX)"
[ "${KEEP:-0}" = 1 ] || trap 'rm -rf "$T"' EXIT
# shellcheck source=packaging/tests/fakes.sh
. "$REPO/packaging/tests/fakes.sh"

pass=0; fail=0
ok()  { pass=$((pass + 1)); printf 'PASS  %s\n' "$1"; }
bad() { fail=$((fail + 1)); printf 'FAIL  %s\n      %s\n' "$1" "$2"; }

new_vm_sandbox() { # dir
  local d="$1"
  mkdir -p "$d/root/etc" "$d/root/proc" "$d/fake-appimage"
  printf 'NAME="Fedora Linux"\nID=fedora\nVERSION_ID=44\nVARIANT_ID=kde\nPRETTY_NAME="Fedora Linux 44 (KDE Plasma Desktop Edition)"\n' > "$d/root/etc/os-release"
  printf 'processor\t: 0\nflags\t\t: fpu sse sse2 ssse3 sse4_1 sse4_2 popcnt lahf_lm\n' > "$d/root/proc/cpuinfo"   # R710-like: no avx
  cat > "$d/fake-appimage/Cindro-0.9.9-x86_64.AppImage" <<'EOF'
#!/usr/bin/env bash
[ "$1" = "--appimage-extract" ] || exit 2
mkdir -p squashfs-root/usr/bin squashfs-root/usr/lib squashfs-root/usr/bin/outpost/outpost-mcp
printf '#!/bin/sh\necho jarvisd\n' > squashfs-root/usr/bin/jarvisd; chmod +x squashfs-root/usr/bin/jarvisd
EOF
  chmod +x "$d/fake-appimage/Cindro-0.9.9-x86_64.AppImage"
  cindro_make_fakes "$d/fakebin" "$d/state"
  # The installer now installs a checksum-pinned Node archive. Keep this
  # acceptance fixture offline and exercise the same verification path.
  mkdir -p "$d/node-src/node-v24.23.0-linux-x64/bin"
  printf '#!/bin/sh\n[ "$1" = --version ] && echo v24.23.0\n' > "$d/node-src/node-v24.23.0-linux-x64/bin/node"
  chmod +x "$d/node-src/node-v24.23.0-linux-x64/bin/node"
  tar -C "$d/node-src" -cJf "$d/node.tar.xz" node-v24.23.0-linux-x64
}

inst() { # sandbox-dir tty-answer args...  (sets OUT, RC)
  local d="$1" ans="$2"; shift 2
  printf '%s\n' "$ans" > "$d/tty"
  OUT="$(env -i HOME="$d" PATH="$d/fakebin:/usr/local/bin:/usr/bin:/bin" LANG=C.UTF-8 \
    CINDRO_ROOT="$d/root" CINDRO_TTY="$d/tty" CINDRO_USER="$(id -un)" CINDRO_GROUP="$(id -gn)" \
    CINDRO_NODE_TARBALL="$d/node.tar.xz" CINDRO_NODE_SHA256="$(sha256sum "$d/node.tar.xz" | cut -d' ' -f1)" \
    FAKE_TS_FAIL="${FAKE_TS_FAIL:-0}" \
    bash "$INSTALLER" --role vm --appimage "$d/fake-appimage/Cindro-0.9.9-x86_64.AppImage" \
      --skip pairing "$@" 2>&1)"
  RC=$?
}

tree_hash() { # everything the installer wrote, minus the logs (install log, guard audit log)
  (cd "$1/root" && find . \( -path ./var/log -o -path ./srv/cindro/state/audit \) -prune -o -print0 | sort -z \
    | xargs -0 stat -c '%n %a %s %Y' 2>/dev/null; find . \( -path ./var/log -o -path ./srv/cindro/state/audit \) -prune -o -type f -print0 | sort -z | xargs -0 sha256sum) | sha256sum | cut -c1-16
}

changes() { grep -c '^CHANGE' "$1/state/calls.log" 2>/dev/null || true; }

# ------------------------------------------------------------------ VM: fail, resume, no-op
V="$T/vm"; new_vm_sandbox "$V"

FAKE_TS_FAIL=1 inst "$V" "n"
state="$(cat "$V/root/var/lib/cindro/install.state" 2>/dev/null)"
if [ "$RC" -eq 1 ] && grep -q '^step.tailscale=failed ' <<<"$state" && grep -q '^step.units=done ' <<<"$state" \
   && ! grep -q '^step.codex=' <<<"$state" && grep -q "resumes at 'tailscale'" <<<"$OUT" \
   && grep -q 'CINDRO_INSTALL_RESULT role=vm changed=[0-9]* failed=tailscale' <<<"$OUT"; then
  ok "run 1: tailnet join timed out -> stopped cleanly at 'tailscale', earlier steps saved as done"
else bad "run 1 stops at tailscale with progress saved" "rc=$RC state=[$state] out=$(tail -n 5 <<<"$OUT")"; fi
first_changes="$(changes "$V")"

: > "$V/state/calls.log"
inst "$V" "n"
if [ "$RC" -eq 0 ] && grep -q 'resuming here (this step failed last time)' <<<"$OUT" \
   && [ "$(grep -B2 'resuming here' <<<"$OUT" | grep -c 'tailscale —')" -eq 1 ] \
   && ! grep -q 'CHANGE dnf install$' "$V/state/calls.log" && ! grep -q 'CHANGE systemctl daemon-reload' "$V/state/calls.log" \
   && grep -q 'CHANGE tailscale up --hostname=cindro-core --advertise-tags=tag:cindro-core' "$V/state/calls.log" \
   && grep -q 'CHANGE codex login --device-auth' "$V/state/calls.log" \
   && grep -q 'codex login status: Logged in using ChatGPT' <<<"$OUT"; then
  ok "run 2: resumed AT 'tailscale' (packages/units not redone), tagged tag:cindro-core, Codex signed in by device code"
else bad "run 2 resumes from the failed step" "rc=$RC calls=$(tr '\n' '|' < "$V/state/calls.log") out=$(tail -n 8 <<<"$OUT")"; fi
if grep -q '^step.claude-login=skipped ' "$V/root/var/lib/cindro/install.state"; then
  ok "run 2: 'n' to the Claude sign-in is remembered as skipped (not asked again)"
else bad "claude-login skipped" "$(grep claude-login "$V/root/var/lib/cindro/install.state")"; fi
if grep -q '"event":"claude.selftest","reason":"ok","version":"2.1.112"' "$V/root/srv/cindro/state/audit/claude-guard.jsonl" 2>/dev/null; then
  ok "run 2: guard self-test passed for the pinned 2.1.112 (and was audited)"
else bad "guard self-test audited" "$(cat "$V/root/srv/cindro/state/audit/claude-guard.jsonl" 2>/dev/null)"; fi

before="$(tree_hash "$V")"; : > "$V/state/calls.log"
inst "$V" "n"
after="$(tree_hash "$V")"
if [ "$RC" -eq 0 ] && grep -q 'CINDRO_INSTALL_RESULT role=vm changed=0 failed=none' <<<"$OUT" \
   && [ "$(changes "$V")" -eq 0 ] && [ "$before" = "$after" ] \
   && [ "$(grep -c 'ok — already done, nothing changed' <<<"$OUT")" -ge 14 ]; then
  ok "run 3: changed=0, no changing command ran, installed tree byte-identical ($after)"
else bad "run 3 changes nothing" "rc=$RC changes=$(changes "$V") before=$before after=$after calls=$(grep '^CHANGE' "$V/state/calls.log" | tr '\n' '|')"; fi

# layout + units (E03.03)
lay="$(cd "$V/root" && stat -c '%n %a' srv/cindro srv/cindro/state srv/cindro/state/config srv/cindro/workspaces srv/cindro/backups srv/cindro/state/claude | tr '\n' ' ')"
if [ "$lay" = "srv/cindro 755 srv/cindro/state 750 srv/cindro/state/config 700 srv/cindro/workspaces 750 srv/cindro/backups 700 srv/cindro/state/claude 700 " ] \
   && grep -q '^User=cindro$' "$V/root/etc/systemd/system/cindro-jarvisd.service" \
   && grep -q '^WantedBy=multi-user.target$' "$V/root/etc/systemd/system/cindro-jarvisd.service" \
   && grep -qx 'role = "server"' "$V/root/srv/cindro/state/config/config.toml" \
   && [ "$(stat -c %a "$V/root/srv/cindro/state/config/config.toml")" = 600 ] \
   && [ "$(readlink "$V/root/opt/cindro/bin/claude")" = claude-guard ]; then
  ok "layout: /srv/cindro/{state,workspaces,backups} modes, User=cindro system units, role=server, claude -> guard"
else bad "layout" "$lay"; fi
echo "      (run 1 made $first_changes machine changes before stopping)"

# a step whose result disappears is redone, everything else stays a no-op
rm -f "$V/root/opt/cindro/bin/cindro-pair"; : > "$V/state/calls.log"
inst "$V" "n"
if [ "$RC" -eq 0 ] && grep -q 'CINDRO_INSTALL_RESULT role=vm changed=2 failed=none' <<<"$OUT" \
   && grep -q 'was done before but its check fails now: redoing it' <<<"$OUT" \
   && [ -x "$V/root/opt/cindro/bin/cindro-pair" ] \
   && cmp -s "$REPO/packaging/cindro-core/cindro-pair.py" "$V/root/opt/cindro/bin/cindro-pair" \
   && grep -qx 'runtime.restart=done' "$V/root/var/lib/cindro/install.state" \
   && grep -qx 'CHANGE systemctl restart cindro-jarvisd.service cindro-outpost.service' "$V/state/calls.log" \
   && [ "$(grep -c '^CHANGE systemctl restart ' "$V/state/calls.log")" -eq 1 ] \
   && ! grep -q 'CHANGE systemctl daemon-reload' "$V/state/calls.log"; then
  ok "drift: deleted helper restored byte-for-byte and both active runtime services restarted once (changed=2)"
else bad "drift repaired" "rc=$RC result=$(grep '^CINDRO_INSTALL_RESULT' <<<"$OUT") calls=$(grep '^CHANGE' "$V/state/calls.log" | tr '\n' '|')"; fi

# ------------------------------------------------------------------ dry-run writes nothing
D="$T/dry"; new_vm_sandbox "$D"
inst "$D" "" --dry-run
if [ "$RC" -eq 0 ] && [ ! -e "$D/root/var/lib/cindro/install.state" ] && [ ! -e "$D/root/srv" ] && [ ! -e "$D/root/opt" ] \
   && [ "$(changes "$D")" -eq 0 ] && [ "$(grep -c '^\[[0-9]*/[0-9]*\] ' <<<"$OUT")" -eq 18 ] \
   && grep -q 'would run: dnf -y install' <<<"$OUT" && grep -q 'would run: tailscale up --hostname=cindro-core --advertise-tags=tag:cindro-core' <<<"$OUT"; then
  ok "VM --dry-run: all 18 steps printed with their commands; no state, no files, no changes"
else bad "VM dry-run" "rc=$RC steps=$(grep -c '^\[' <<<"$OUT") changes=$(changes "$D")"; fi

# ------------------------------------------------------------------ host: nothing without a yes
H="$T/host"; mkdir -p "$H/root/etc/pve" "$H/root/proc"
printf 'processor\t: 0\nflags\t\t: fpu sse sse2 sse4_1 sse4_2 popcnt\n' > "$H/root/proc/cpuinfo"
cindro_make_fakes "$H/fakebin" "$H/state"
# The fixture is an R710, independent of a hosted runner's CPU allocation.
# A two-core CI runner otherwise fails preflight before reaching the consent gate.
printf '#!/usr/bin/env bash\necho 8\n' > "$H/fakebin/nproc"
chmod +x "$H/fakebin/nproc"
# Proxmox CLIs: reads (list/get) are logged plainly and find nothing; anything else is a CHANGE
for f in pveum pvesm pvesh qm; do
  printf '#!/usr/bin/env bash\ncase "$*" in *" list"*|"get "*|*" get "*) echo "%s $*" >> %q/calls.log; exit 1 ;; esac\necho "CHANGE %s $*" >> %q/calls.log\nexit 1\n' \
    "$f" "$H/state" "$f" "$H/state" > "$H/fakebin/$f"
  chmod +x "$H/fakebin/$f"
done
printf '#!/usr/bin/env bash\necho "pve-manager/9.1.1/abcdef (running kernel: 6.17)"\n' > "$H/fakebin/pveversion"; chmod +x "$H/fakebin/pveversion"
host() { printf '%s\n' "$1" > "$H/tty"; shift
  OUT="$(env -i HOME="$H" PATH="$H/fakebin:/usr/local/bin:/usr/bin:/bin" CINDRO_ROOT="$H/root" CINDRO_TTY="$H/tty" \
    bash "$INSTALLER" "$@" 2>&1)"; RC=$?; }

host "n"
if [ "$RC" -eq 3 ] && grep -q 'role: host' <<<"$OUT" && grep -q 'Make these changes to the Proxmox host? \[y/N\]' <<<"$OUT" \
   && grep -q 'CPU type host, 4 vCPU, 12288 MB RAM' <<<"$OUT" && grep -q 'You said no. Nothing on the host was changed.' <<<"$OUT" \
   && ! grep -q '^CHANGE' "$H/state/calls.log" && [ ! -e "$H/root/root/.config/cindro/pve-token.json" ]; then
  ok "host: detected the Proxmox host, listed every host change, 'n' -> exit 3 and no pveum/API call"
else bad "host refuses on n" "rc=$RC calls=$(tr '\n' '|' < "$H/state/calls.log") out=$(tail -n 6 <<<"$OUT")"; fi

host "" --non-interactive
if [ "$RC" -eq 3 ] && grep -q 'refused (--non-interactive without --yes)' <<<"$OUT" && ! grep -q '^CHANGE' "$H/state/calls.log"; then
  ok "host: --non-interactive without --yes is refused, nothing changed"
else bad "host non-interactive refusal" "rc=$RC out=$(tail -n 4 <<<"$OUT")"; fi

state_before="$(cat "$H/root/var/lib/cindro/install.state" 2>/dev/null)"
host "" --dry-run --vcpus 6 --memory-mb 16384
if [ "$RC" -eq 0 ] && grep -q 'CPU type host, 6 vCPU, 16384 MB RAM' <<<"$OUT" && grep -q 'dry-run: would ask' <<<"$OUT" \
   && grep -q 'would run: python3 provision.py create .*--vcpus 6 --memory-mb 16384' <<<"$OUT" \
   && ! grep -q '^CHANGE' "$H/state/calls.log" && [ "$(cat "$H/root/var/lib/cindro/install.state" 2>/dev/null)" = "$state_before" ] \
   && ! grep -q '^confirm.host=' "$H/root/var/lib/cindro/install.state"; then
  ok "host --dry-run --vcpus 6: plan printed with the chosen size, no answer recorded, nothing changed"
else bad "host dry-run" "rc=$RC calls=$(tr '\n' '|' < "$H/state/calls.log") out=$(grep -n 'CPU type\|would ask\|provision.py' <<<"$OUT")"; fi

host "" --vcpus 7 --dry-run
if [ "$RC" -eq 2 ] && grep -q 'outside 1..6' <<<"$OUT"; then ok "sizing: --vcpus 7 refused (R710 budget: 6 max)"
else bad "vcpus 7 refused" "rc=$RC out=$OUT"; fi

echo "installer idempotency: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
