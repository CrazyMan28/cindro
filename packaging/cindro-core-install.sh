#!/usr/bin/env bash
#
# cindro-core one-prompt installer (epic E03).
#
# Run it on the Proxmox host (the R710) and it provisions the cindro-core VM
# through the Proxmox API, then continues INSIDE that VM over SSH. Run it inside
# a Fedora (KDE) VM and it installs cindro-core there directly.
#
#   sudo bash packaging/cindro-core-install.sh                     # on the R710, from a checkout
#   curl -fsSL <raw url of this file> | sudo bash -s --              # also works: it fetches its bundle
#                                                                    # (private repo: asks for a read-only token)
#   sudo bash packaging/cindro-core-install.sh --dry-run            # show every step, change nothing
#   sudo bash packaging/cindro-core-install.sh --status             # where did it stop?
#
# Every step is printed before it runs. Each step first CHECKS whether its result
# is already there; only a failed check runs the step, and the check runs again
# afterwards to prove it worked. Progress is saved in a state file, so a re-run
# after a failure resumes at the failed step, and a second full run changes
# nothing (it prints "changed=0"). Nothing on the Proxmox host changes before you
# answer y to one explicit question that lists every host change.
#
# See docs/CINDRO_CORE_INSTALL.md for the full flow, flags and sizing.
set -uo pipefail

INSTALLER_VERSION=2
SELF="$(readlink -f "${BASH_SOURCE[0]:-$0}" 2>/dev/null || echo "${BASH_SOURCE[0]:-$0}")"
SELF_DIR="$(dirname "$SELF")"

# --- test seams (never set in production) -------------------------------------
#   CINDRO_ROOT   prefix for every filesystem path the installer touches
#   CINDRO_TTY    file answers are read from instead of /dev/tty
#   CINDRO_USER / CINDRO_GROUP   service account (default cindro)
ROOT="${CINDRO_ROOT:-}"
TTY="${CINDRO_TTY:-/dev/tty}"
CUSER="${CINDRO_USER:-cindro}"
CGROUP="${CINDRO_GROUP:-$CUSER}"

# --- defaults (E03.10 sizing; docs/CINDRO_CORE_INSTALL.md "Sizing") ---------------
VCPUS=4            # DECISIONS.md E00.11: 4 vCPU, 6 max
MAX_VCPUS=6
MEMORY_MB=12288    # "RAM as needed": 12 GiB until the E00.11 footprint spike measures it
DISK_GB=80
VMID=""            # empty = next free id from the Proxmox API
VM_NAME="cindro-core"
STORAGE="local-lvm"
IMAGE_STORAGE="local"
BRIDGE="vmbr0"
TEMPLATE_VMID=""
IMAGE_URL=""
IMAGE_SHA256=""
FEDORA_RELEASE=44
MIN_FEDORA=43
PINNED="2.1.112"   # DECISIONS.md E00.04: the last pure-JS Claude Code (no AVX needed)
# The pinned Claude Code runs on the official Node.js build. Fedora 44's nodejs22 and
# nodejs24 both segfault in Intl.Segmenter on CPUs without AVX (seen on a Xeon X5690
# Core), which Claude Code's screens call, so sign-in could never finish there.
NODE_VERSION="v24.23.0"
NODE_SHA256="2fc22187ff0f84142061112bb34fa8e1f5161172f0735b8aa98ba45917fa2369"  # node-v24.23.0-linux-x64.tar.xz
CODEX_VERSION="latest"
TS_TAG="tag:cindro-core"
TS_HOSTNAME="cindro-core"
TS_TIMEOUT=180

ROLE="auto"; DRY_RUN=0; ASSUME_YES=0; NONINTERACTIVE=0
WITH_CLAUDE=1; WITH_PLASMA=0; ALLOW_NON_FEDORA=0; UPDATE_APP=0
APPIMAGE=""; RELEASE=""; SOURCE=""
TS_AUTHKEY_FILE=""
ACTION="install"; ONLY=(); SKIP=()
STATE_FILE=""

usage() {
  cat <<'EOF'
cindro-core installer

usage: cindro-core-install.sh [options]

What to do (default: install)
  --dry-run              print every step and the commands it would run; change nothing
  --status               print the saved progress and exit
  --list-steps           print the steps for this machine and exit
  --reset                forget saved progress (installed files stay) and exit
  --only STEP            run only this step (repeatable)
  --skip STEP            skip this step (repeatable)

Where (auto-detected)
  --role auto|host|vm    host = the Proxmox host (pvesh present); vm = inside cindro-core

VM size (E03.10; see docs/CINDRO_CORE_INSTALL.md)
  --vcpus N              default 4, at most 6 (the R710 budget)
  --memory-mb N          default 12288
  --disk-gb N            default 80
  --vmid N  --name NAME  --storage ID  --image-storage ID  --bridge BRIDGE
  --template-vmid N      clone this Fedora KDE template instead of importing the cloud image
  --image-url URL --image-sha256 HEX
                         a Fedora (KDE) qcow2 to import instead of the Fedora 44 Cloud image
                         (default: resolved from the Fedora mirror with its CHECKSUM file)

Answers
  --yes                  answer yes to the one Proxmox-host question (it is still printed)
  --non-interactive      never prompt; anything that needs your yes is refused unless --yes

What to install in the VM
  --appimage FILE        install this Cindro AppImage   --release TAG  download this release
  --source DIR           build from a source checkout    --update       re-fetch the app
  --no-claude            skip the pinned Claude Code 2.1.112 (Claude-subscription bots)
  --with-plasma-session  keep the Plasma login screen (default: boot to multi-user.target)
  --tailscale-authkey-file F   join the tailnet with this auth key (else a login URL is shown)
  --allow-non-fedora     development only: run the VM steps on a non-Fedora system
EOF
}

die() { echo "cindro-core-install: $*" >&2; exit 2; }

parse_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --dry-run) DRY_RUN=1 ;;
      --status) ACTION="status" ;;
      --list-steps) ACTION="list" ;;
      --reset) ACTION="reset" ;;
      --only) ONLY+=("${2:?--only needs a step}"); shift ;;
      --skip) SKIP+=("${2:?--skip needs a step}"); shift ;;
      --role) ROLE="${2:?}"; shift ;;
      --vcpus) VCPUS="${2:?}"; shift ;;
      --memory-mb) MEMORY_MB="${2:?}"; shift ;;
      --disk-gb) DISK_GB="${2:?}"; shift ;;
      --vmid) VMID="${2:?}"; shift ;;
      --name) VM_NAME="${2:?}"; shift ;;
      --storage) STORAGE="${2:?}"; shift ;;
      --image-storage) IMAGE_STORAGE="${2:?}"; shift ;;
      --bridge) BRIDGE="${2:?}"; shift ;;
      --template-vmid) TEMPLATE_VMID="${2:?}"; shift ;;
      --image-url) IMAGE_URL="${2:?}"; shift ;;
      --image-sha256) IMAGE_SHA256="${2:?}"; shift ;;
      --yes|-y) ASSUME_YES=1 ;;
      --non-interactive) NONINTERACTIVE=1 ;;
      --appimage) APPIMAGE="${2:?}"; shift ;;
      --release) RELEASE="${2:?}"; shift ;;
      --source) SOURCE="${2:?}"; shift ;;
      --update) UPDATE_APP=1 ;;
      --no-claude) WITH_CLAUDE=0 ;;
      --with-plasma-session) WITH_PLASMA=1 ;;
      --tailscale-authkey-file) TS_AUTHKEY_FILE="${2:?}"; shift ;;
      --allow-non-fedora) ALLOW_NON_FEDORA=1 ;;
      --state-file) STATE_FILE="${2:?}"; shift ;;
      -h|--help) usage; exit 0 ;;
      *) die "unknown option: $1 (see --help)" ;;
    esac
    shift
  done
  [[ "$VCPUS" =~ ^[0-9]+$ ]] || die "--vcpus must be a number"
  [[ "$MEMORY_MB" =~ ^[0-9]+$ ]] || die "--memory-mb must be a number"
  [[ "$DISK_GB" =~ ^[0-9]+$ ]] || die "--disk-gb must be a number"
  if [ "$VCPUS" -lt 1 ] || [ "$VCPUS" -gt "$MAX_VCPUS" ]; then die "--vcpus $VCPUS is outside 1..$MAX_VCPUS (DECISIONS.md E00.11: 4 vCPU, 6 max on the R710)"; fi
  [ "$MEMORY_MB" -ge 4096 ] || die "--memory-mb $MEMORY_MB is below 4096 (KDE pieces + jarvisd + one bot desktop)"
  [ "$DISK_GB" -ge 32 ] || die "--disk-gb $DISK_GB is below 32"
  case "$ROLE" in auto|host|vm) ;; *) die "--role must be auto, host or vm" ;; esac
  [ -z "$VMID" ] || [[ "$VMID" =~ ^[0-9]+$ ]] || die "--vmid must be a number"
  [ -z "$IMAGE_URL" ] || [[ "$IMAGE_SHA256" =~ ^[0-9a-f]{64}$ ]] || die "--image-url needs --image-sha256 (an unverified image is refused)"
}

# --- paths ---------------------------------------------------------------------
p() { printf '%s%s' "$ROOT" "$1"; }
SRV=/srv/cindro
OPT=/opt/cindro
STATE_DIR="$SRV/state"
CONFIG_DIR="$STATE_DIR/config"   # JARVIS_CONFIG_DIR
DATA_DIR="$STATE_DIR/data"       # JARVIS_DATA_DIR
HOME_DIR="$STATE_DIR/home"       # the cindro user's HOME (codex login lives in ~/.codex)
CLAUDE_DIR="$STATE_DIR/claude"   # the server's own Claude login (setup-token)
AUDIT_DIR="$STATE_DIR/audit"
UNIT_DIR=/etc/systemd/system
PVE_TOKEN_FILE=/root/.config/cindro/pve-token.json
SSH_KEY=/root/.ssh/cindro-core_ed25519

# --- output --------------------------------------------------------------------
LOG=""
log_line() { [ -n "$LOG" ] && printf '%s\n' "$*" >> "$LOG" 2>/dev/null; return 0; }
say()  { printf '%s\n' "$*"; log_line "$*"; }
info() { say "      $*"; }
warn() { say "   !! $*"; }

# run: every command that CHANGES the machine goes through here. In --dry-run it
# is only printed. Output is shown and appended to the install log.
run() {
  if [ "$DRY_RUN" -eq 1 ]; then
    say "      would run: $(printf '%q ' "$@")"
    return 0
  fi
  log_line "      + $(printf '%q ' "$@")"
  if [ -n "$LOG" ]; then
    "$@" 2>&1 | tee -a "$LOG"
    return "${PIPESTATUS[0]}"
  fi
  "$@"
}

# install_text DEST MODE OWNER:GROUP  (content on stdin) — writes only when different
install_text() {
  local dest="$1" mode="$2" owner="$3" tmp
  tmp="$(mktemp)"
  cat > "$tmp"
  if same_file "$tmp" "$(p "$dest")" && [ "$(stat -c %a "$(p "$dest")")" = "${mode#0}" ]; then
    rm -f "$tmp"; return 0
  fi
  run install -D -m "$mode" "$tmp" "$(p "$dest")"; local rc=$?
  rm -f "$tmp"
  [ $rc -eq 0 ] && [ -n "$owner" ] && { run chown "$owner" "$(p "$dest")" || rc=$?; }
  return $rc
}

# Content comparison with coreutils only (no diffutils/cmp: not in every minimal image).
same_file() { [ -f "$1" ] && [ -f "$2" ] && [ "$(sha256sum < "$1")" = "$(sha256sum < "$2")" ]; }

ask_yes() { # ask_yes "question" -> 0 only on an explicit y/yes
  if [ "$ASSUME_YES" -eq 1 ]; then say "   ?? $1 [y/N] y   (--yes)"; return 0; fi
  if [ "$NONINTERACTIVE" -eq 1 ]; then say "   ?? $1 [y/N] -> refused (--non-interactive without --yes)"; return 1; fi
  local ans=""
  if [ ! -r "$TTY" ]; then say "   ?? $1 [y/N] -> refused (no terminal to ask on; re-run with --yes)"; return 1; fi
  printf '   ?? %s [y/N] ' "$1"
  IFS= read -r ans < "$TTY" || ans=""
  log_line "   ?? $1 [y/N] $ans"
  case "$ans" in y|Y|yes|YES|Yes) return 0 ;; *) return 1 ;; esac
}

# --- state file ------------------------------------------------------------------
state_path() { if [ -n "$STATE_FILE" ]; then printf '%s' "$STATE_FILE"; else p /var/lib/cindro/install.state; fi; }
state_get() { local f; f="$(state_path)"; [ -f "$f" ] && sed -n "s/^$1=//p" "$f" | tail -n1; return 0; }
state_set() { # only rewrites the file when the value really changes (idempotent re-runs)
  local key="$1" val="$2" f cur tmp
  [ "$DRY_RUN" -eq 1 ] && return 0
  f="$(state_path)"
  cur="$(state_get "$key")"
  [ "$cur" = "$val" ] && return 0
  mkdir -p "$(dirname "$f")"
  tmp="$(mktemp "$f.XXXXXX")"
  { if [ -f "$f" ]; then grep -v "^$key=" "$f"; else
      echo "# cindro-core installer state. Do not edit; use --status / --reset."
      echo "installer_version=$INSTALLER_VERSION"; fi
    echo "$key=$val"; } > "$tmp"
  chmod 600 "$tmp"; mv -f "$tmp" "$f"
}
step_status() { state_get "step.$1" | cut -d' ' -f1; }
mark() { state_set "step.$1" "$2 $(date -u +%Y-%m-%dT%H:%M:%SZ)"; }
mark_status() { # keep the old timestamp when the status did not change
  [ "$(step_status "$1")" = "$2" ] && return 0
  mark "$1" "$2"
}

# --- role detection (E03.01) -----------------------------------------------------
detect_role() {
  if [ "$ROLE" != "auto" ]; then printf '%s' "$ROLE"; return; fi
  if command -v pvesh >/dev/null 2>&1 || [ -d "$(p /etc/pve)" ]; then printf 'host'; else printf 'vm'; fi
}

os_field() { sed -n "s/^$1=//p" "$(p /etc/os-release)" 2>/dev/null | tr -d '"' | head -n1; }

# Environment for the helpers we installed: their default paths are the real ones
# (/opt/cindro, /srv/cindro); under a test CINDRO_ROOT they must look there instead.
helper_env() {
  local e=(CINDRO_SWAY_CONF="$(p "$OPT/share/sway-headless.conf")")
  if [ -n "$ROOT" ]; then
    e+=(CINDRO_GUARD_PIN_DIR="$(p "$OPT/claude-code-$PINNED")" CINDRO_GUARD_CLAUDE_DIR="$(p "$CLAUDE_DIR")"
        CINDRO_GUARD_SECRETS_DIR="$(p "$CONFIG_DIR")" CINDRO_GUARD_AUDIT_LOG="$(p "$AUDIT_DIR/claude-guard.jsonl")"
        CINDRO_GUARD_SYSLOG=0 PATH="$(p "$OPT/bin"):$PATH")
  else
    e+=(PATH="$OPT/bin:/usr/local/bin:/usr/bin:/bin")
  fi
  printf '%s\0' "${e[@]}"
}

as_cindro() { # run a command as the service account with its own HOME (+ helper_env)
  local he; mapfile -d '' he < <(helper_env)
  # Always from the service account's own HOME, never the caller's cwd: the
  # installer usually runs from an admin's 0700 /home/<user>, which the
  # service account cannot enter (the claude guard would try to bind it).
  if [ "$(id -un)" = "$CUSER" ]; then
    ( cd "$(p "$HOME_DIR")" 2>/dev/null || cd /; env HOME="$(p "$HOME_DIR")" "${he[@]}" "$@" )
  else
    ( cd "$(p "$HOME_DIR")" 2>/dev/null || cd /; runuser -u "$CUSER" -- env HOME="$(p "$HOME_DIR")" "${he[@]}" "$@" )
  fi
}

# =====================================================================================
# Steps. Each step NAME has:  desc_NAME (one line), check_NAME (read-only: 0 = done),
# apply_NAME (makes the change). A step with no apply is a pure check.
# =====================================================================================

HOST_STEPS=(host-preflight host-confirm host-token host-image host-provision host-wait host-handoff)
VM_STEPS=(vm-preflight packages cindro-user dirs app support-files config units desktop-stack
          tailscale codex codex-login claude-pinned claude-login claude-guard backup-key services pairing)

# ---------- host -----------------------------------------------------------------
desc_host-preflight() { echo "Proxmox host checks: root, Proxmox VE, python3, CPU, room for ${VCPUS} vCPU / ${MEMORY_MB} MB"; }
check_host-preflight() {
  local ok=0
  [ -n "$ROOT" ] || [ "$(id -u)" -eq 0 ] || { warn "run as root on the Proxmox host"; ok=1; }
  command -v pvesh >/dev/null 2>&1 || { warn "pvesh not found: this is not a Proxmox VE host"; ok=1; }
  command -v python3 >/dev/null 2>&1 || { warn "python3 not found (provision.py needs it)"; ok=1; }
  local pve; pve="$(pveversion 2>/dev/null | head -n1)"; info "Proxmox: ${pve:-unknown}"
  local cores; cores="$(nproc 2>/dev/null || echo 0)"
  [ "$cores" -ge "$VCPUS" ] || { warn "host has $cores CPUs, fewer than --vcpus $VCPUS"; ok=1; }
  if ! grep -qw avx "$(p /proc/cpuinfo)" 2>/dev/null; then
    info "CPU has no AVX (expected on the R710): only the pinned Claude Code $PINNED can run; the VM CPU type will be 'host'"
  fi
  grep -qw sse4_2 "$(p /proc/cpuinfo)" 2>/dev/null || { warn "CPU lacks SSE4.2: Node/Claude Code $PINNED cannot run here"; ok=1; }
  return $ok
}
apply_host-preflight() { return 1; }

plan_hash() { printf '%s' "$VMID|$VM_NAME|$VCPUS|$MEMORY_MB|$DISK_GB|$STORAGE|$IMAGE_STORAGE|$BRIDGE|$TEMPLATE_VMID|$IMAGE_URL" | sha256sum | cut -c1-16; }

host_changes_pending() {
  check_host-token || return 0
  local rc
  check_host-image || { rc=$?; [ "$rc" -eq 1 ] && return 0; return "$rc"; }
  check_host-provision || { rc=$?; [ "$rc" -eq 1 ] && return 0; return "$rc"; }
  return 1
}

desc_host-confirm() { echo "ask before ANY change to the Proxmox host (one y/N with the full list)"; }
check_host-confirm() {
  local rc=0
  host_changes_pending || rc=$?
  [ "$rc" -eq 1 ] && return 0                  # nothing left to change
  [ "$rc" -ne 0 ] && return "$rc"              # API verification failed
  [ "$(state_get confirm.host)" = "$(plan_hash)" ]  # you already said yes to this exact plan
}
print_host_plan() {
  say "      These changes will be made on this Proxmox host:"
  check_host-token || {
    say "        - create Proxmox user cindro@pve, role CindroProvision (VM + datastore rights only)"
    say "          and API token cindro@pve!provision; secret saved 0600 in $PVE_TOKEN_FILE"
    say "          (the one root step: every later change goes through the Proxmox API with this token)"; }
  check_host-image || {
    if [ -n "$TEMPLATE_VMID" ]; then say "        - (no download: cloning template VM $TEMPLATE_VMID)"; else
    say "        - enable 'import' content on storage $IMAGE_STORAGE and download the Fedora $FEDORA_RELEASE"
    say "          Cloud image there (sha256 checked)"; fi; }
  check_host-provision || {
    say "        - create SSH key $SSH_KEY (to finish the install inside the VM)"
    say "        - create VM ${VMID:-<next free id>} '$VM_NAME': CPU type host, ${VCPUS} vCPU, ${MEMORY_MB} MB RAM,"
    say "          ${DISK_GB} GB disk on $STORAGE, network on $BRIDGE, cloud-init user cindro-admin, start at boot; then start it"; }
  say "      Nothing else on the host is touched. No existing VM is modified."
}
apply_host-confirm() {
  print_host_plan
  if [ "$DRY_RUN" -eq 1 ]; then info "dry-run: would ask 'Make these changes to the Proxmox host?' (no answer recorded)"; return 0; fi
  if ask_yes "Make these changes to the Proxmox host?"; then
    state_set confirm.host "$(plan_hash)"; return 0
  fi
  say "      You said no. Nothing on the host was changed."
  REFUSED=1
  return 1
}

desc_host-token() { echo "least-privilege Proxmox API token for provisioning (cindro@pve!provision)"; }
check_host-token() {
  [ -s "$(p "$PVE_TOKEN_FILE")" ] || return 1
  pveum user token list cindro@pve --output-format json 2>/dev/null | grep -q '"tokenid" *: *"provision"'
}
apply_host-token() {
  local privs="VM.Allocate,VM.Clone,VM.Audit,VM.PowerMgmt,VM.Config.CPU,VM.Config.Memory,VM.Config.Disk,VM.Config.Network,VM.Config.Options,VM.Config.HWType,VM.Config.Cloudinit,VM.Config.CDROM,Datastore.AllocateSpace,Datastore.Audit,SDN.Use,Sys.Audit"
  local major; major="$(pveversion 2>/dev/null | sed -nE 's#.*pve-manager/([0-9]+).*#\1#p' | head -n1)"
  # PVE 9 replaced VM.Monitor with VM.GuestAgent.Audit (guest-agent IP lookup)
  if [ "${major:-8}" -ge 9 ]; then privs="$privs,VM.GuestAgent.Audit"; else privs="$privs,VM.Monitor"; fi
  if pveum role list --output-format json 2>/dev/null | grep -q '"roleid" *: *"CindroProvision"'; then
    run pveum role modify CindroProvision --privs "$privs" || return 1
  else
    run pveum role add CindroProvision --privs "$privs" || return 1
  fi
  pveum user list --output-format json 2>/dev/null | grep -q '"userid" *: *"cindro@pve"' \
    || run pveum user add cindro@pve --comment "cindro-core installer (API only, no password)" || return 1
  run pveum acl modify / --users cindro@pve --roles CindroProvision || return 1
  if [ "$DRY_RUN" -eq 1 ]; then
    run pveum user token add cindro@pve provision --privsep 1 --output-format json; run pveum acl modify / --tokens 'cindro@pve!provision' --roles CindroProvision
    return 0
  fi
  pveum user token remove cindro@pve provision >/dev/null 2>&1 || true   # a lost secret cannot be re-read
  local out; out="$(pveum user token add cindro@pve provision --privsep 1 --output-format json)" || return 1
  local secret; secret="$(printf '%s' "$out" | python3 -c 'import json,sys; print(json.load(sys.stdin)["value"])')" || return 1
  run pveum acl modify / --tokens 'cindro@pve!provision' --roles CindroProvision || return 1
  ( umask 077; mkdir -p "$(dirname "$(p "$PVE_TOKEN_FILE")")"
    printf '{"token_id": "cindro@pve!provision", "secret": "%s"}\n' "$secret" > "$(p "$PVE_TOKEN_FILE")" )
  log_line "      token stored in $PVE_TOKEN_FILE (secret not logged)"
}

provision() { # provision.py with the API token (no root CLI past this point)
  python3 "$SRC/proxmox-mcp/proxmox_mcp/provision.py" --token-file "$(p "$PVE_TOKEN_FILE")" "$@"
}
vm_args() {
  local a=(--name "$VM_NAME" --vcpus "$VCPUS" --memory-mb "$MEMORY_MB" --disk-gb "$DISK_GB"
           --storage "$STORAGE" --bridge "$BRIDGE" --image-storage "$IMAGE_STORAGE"
           --fedora-release "$FEDORA_RELEASE")
  [ -n "$VMID" ] && a+=(--vmid "$VMID")
  [ -n "$TEMPLATE_VMID" ] && a+=(--template-vmid "$TEMPLATE_VMID")
  [ -n "$IMAGE_URL" ] && a+=(--image-url "$IMAGE_URL" --image-sha256 "$IMAGE_SHA256")
  printf '%s\0' "${a[@]}"
}

desc_host-image() { echo "Fedora $FEDORA_RELEASE Cloud image on $IMAGE_STORAGE (KDE pieces are added inside the VM)"; }
check_host-image() {
  [ -n "$TEMPLATE_VMID" ] && return 0
  [ -s "$(p "$PVE_TOKEN_FILE")" ] || return 1
  local args; mapfile -d '' args < <(vm_args)
  provision image-status "${args[@]}" >/dev/null
}
apply_host-image() {
  # Storage content types are host config the token may not change: one root call,
  # already listed in the y/N plan. The download itself is checksum-verified.
  local args; mapfile -d '' args < <(vm_args)
  local content; content="$(pvesh get "/storage/$IMAGE_STORAGE" --output-format json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin).get("content",""))' 2>/dev/null)"
  if [[ ",$content," != *",import,"* ]]; then
    run pvesm set "$IMAGE_STORAGE" --content "${content:+$content,}import" || return 1
  fi
  local dl
  if ! dl="$(provision image-plan "${args[@]}")"; then
    [ "$DRY_RUN" -eq 1 ] && { info "would resolve the Fedora $FEDORA_RELEASE Cloud image and its sha256 from the Fedora mirror"; return 0; }
    return 1
  fi
  local url sha file dir
  url="$(printf '%s' "$dl" | python3 -c 'import json,sys; print(json.load(sys.stdin)["url"])')"
  sha="$(printf '%s' "$dl" | python3 -c 'import json,sys; print(json.load(sys.stdin)["sha256"])')"
  file="$(printf '%s' "$dl" | python3 -c 'import json,sys; print(json.load(sys.stdin)["filename"])')"
  dir="$(printf '%s' "$dl" | python3 -c 'import json,sys; print(json.load(sys.stdin)["dir"])')"
  run mkdir -p "$(p "$dir")" || return 1
  run curl -fL --retry 3 -o "$(p "$dir/$file.part")" "$url" || return 1
  if [ "$DRY_RUN" -eq 0 ]; then
    echo "$sha  $(p "$dir/$file.part")" | sha256sum -c --quiet - || { warn "image checksum mismatch"; rm -f "$(p "$dir/$file.part")"; return 1; }
  fi
  run mv -f "$(p "$dir/$file.part")" "$(p "$dir/$file")"
}

desc_host-provision() { echo "create the VM '$VM_NAME' (CPU type host, ${VCPUS} vCPU, ${MEMORY_MB} MB, ${DISK_GB} GB) through the Proxmox API"; }
check_host-provision() {
  [ -s "$(p "$PVE_TOKEN_FILE")" ] || return 1
  local args; mapfile -d '' args < <(vm_args)
  provision status "${args[@]}" >/dev/null
}
apply_host-provision() {
  if [ ! -f "$(p "$SSH_KEY")" ]; then
    run mkdir -p "$(dirname "$(p "$SSH_KEY")")" || return 1
    run ssh-keygen -q -t ed25519 -N "" -C cindro-core-installer -f "$(p "$SSH_KEY")" || return 1
  fi
  local args; mapfile -d '' args < <(vm_args)
  local extra=(--ssh-key-file "$(p "$SSH_KEY").pub" --yes)  # you answered the host question above
  if [ "$DRY_RUN" -eq 1 ] && [ ! -s "$(p "$PVE_TOKEN_FILE")" ]; then
    # no token yet (host-token has not run): show the call instead of planning it through the API
    say "      would run: python3 provision.py create $(printf '%q ' "${args[@]}" "${extra[@]}")"
    return 0
  fi
  [ "$DRY_RUN" -eq 1 ] && extra+=(--dry-run)
  provision create "${args[@]}" "${extra[@]}" 2>&1 | tee -a "${LOG:-/dev/null}"
  return "${PIPESTATUS[0]}"
}

desc_host-wait() { echo "wait for the VM to boot and report its address (QEMU guest agent)"; }
VM_IP=""
check_host-wait() {
  local args; mapfile -d '' args < <(vm_args)
  VM_IP="$(provision ip "${args[@]}")" || return 1
  [ -n "$VM_IP" ]
}
apply_host-wait() {
  local args; mapfile -d '' args < <(vm_args)
  if [ "$DRY_RUN" -eq 1 ]; then info "would wait up to 10 min for the guest agent to report an IPv4 address"; return 0; fi
  VM_IP="$(provision wait-ip --timeout 600 "${args[@]}")" || return 1
  info "VM address: $VM_IP"
}

desc_host-handoff() { echo "continue inside the VM over SSH (the same installer, --role vm)"; }
check_host-handoff() { return 1; }   # always re-checked inside the VM (its own steps are idempotent)
apply_host-handoff() {
  local ip="${VM_IP:-<vm-ip>}"
  local ssh_opts=(-i "$(p "$SSH_KEY")" -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$(p /root/.ssh/known_hosts.cindro-core)")
  local fwd=(--role vm)
  [ "$DRY_RUN" -eq 1 ] && fwd+=(--dry-run)
  [ "$ASSUME_YES" -eq 1 ] && fwd+=(--yes)
  [ "$NONINTERACTIVE" -eq 1 ] && fwd+=(--non-interactive)
  [ "$WITH_CLAUDE" -eq 0 ] && fwd+=(--no-claude)
  [ "$WITH_PLASMA" -eq 1 ] && fwd+=(--with-plasma-session)
  [ -n "$RELEASE" ] && fwd+=(--release "$RELEASE")
  if [ "$DRY_RUN" -eq 1 ]; then
    run tar -C "$SRC" -czf /tmp/cindro-core-src.tgz packaging proxmox-mcp/proxmox_mcp/provision.py
    run scp "${ssh_opts[@]}" /tmp/cindro-core-src.tgz "cindro-admin@$ip:/tmp/"
    run ssh -t "${ssh_opts[@]}" "cindro-admin@$ip" sudo bash -c "'mkdir -p /var/lib/cindro/src && tar -C /var/lib/cindro/src -xzf /tmp/cindro-core-src.tgz && bash /var/lib/cindro/src/packaging/cindro-core-install.sh ${fwd[*]}'"
    return 0
  fi
  tar -C "$SRC" -czf /tmp/cindro-core-src.tgz packaging proxmox-mcp/proxmox_mcp/provision.py || return 1
  local i
  for i in $(seq 1 30); do  # sshd comes up a little after the guest agent
    ssh "${ssh_opts[@]}" -o BatchMode=yes -o ConnectTimeout=5 "cindro-admin@$ip" true 2>/dev/null && break
    sleep 5
  done
  run scp "${ssh_opts[@]}" /tmp/cindro-core-src.tgz "cindro-admin@$ip:/tmp/" || return 1
  local out rc
  out="$(mktemp)"
  ssh -t "${ssh_opts[@]}" "cindro-admin@$ip" sudo bash -c "'mkdir -p /var/lib/cindro/src && tar -C /var/lib/cindro/src -xzf /tmp/cindro-core-src.tgz && bash /var/lib/cindro/src/packaging/cindro-core-install.sh ${fwd[*]}'" 2>&1 | tee "$out" | tee -a "${LOG:-/dev/null}"
  rc="${PIPESTATUS[0]}"
  REMOTE_CHANGED="$(sed -nE 's/.*CINDRO_INSTALL_RESULT .*changed=([0-9]+).*/\1/p' "$out" | tail -n1)"
  rm -f "$out"
  return "$rc"
}

# ---------- vm -------------------------------------------------------------------
desc_vm-preflight() { echo "VM checks: root, Fedora $MIN_FEDORA+ (KDE), CPU type host (SSE4.2/POPCNT)"; }
check_vm-preflight() {
  local ok=0 id ver
  [ -n "$ROOT" ] || [ "$(id -u)" -eq 0 ] || { warn "run as root (sudo) inside the VM"; ok=1; }
  id="$(os_field ID)"; ver="$(os_field VERSION_ID)"
  info "OS: $(os_field PRETTY_NAME) ($(os_field VARIANT_ID))"
  if [ "$id" != "fedora" ]; then
    if [ "$ALLOW_NON_FEDORA" -eq 1 ]; then warn "not Fedora ($id); continuing because of --allow-non-fedora"
    else warn "cindro-core targets Fedora KDE (DECISIONS.md E00.02); this is '$id'"; ok=1; fi
  elif [ "${ver:-0}" -lt "$MIN_FEDORA" ] 2>/dev/null; then
    warn "Fedora $ver is older than $MIN_FEDORA"; ok=1
  fi
  local flags; flags="$(grep -m1 '^flags' "$(p /proc/cpuinfo)" 2>/dev/null)"
  for f in sse4_2 popcnt; do
    [[ " $flags " == *" $f "* ]] || { warn "CPU flag $f missing: set the Proxmox VM CPU type to 'host' (not kvm64)"; ok=1; }
  done
  [[ " $flags " == *" avx "* ]] || info "no AVX in this CPU: Claude Code is pinned to $PINNED (DECISIONS.md E00.04)"
  return $ok
}
apply_vm-preflight() { return 1; }

PKGS=(
  # runtime for jarvisd / cindro (Qt from the AppImage; these are host-provided libs)
  qt6-qtbase qt6-qtwebsockets libsodium qrencode qrencode-libs libsecret sqlite openssl
  python3 python3-pip nodejs npm git curl jq tar xz bubblewrap socat qemu-guest-agent syncthing
  # Node 24 runs the pinned Claude Code: Fedora 44's default Node 22 segfaults in its
  # interactive screens (claude setup-token), so the server could never sign in.
  nodejs24
  dbus-daemon   # dbus-run-session: KDE apps in a bot desktop get their own session bus
  # bubblewrap (above) also sandboxes hooks (E44.05); age encrypts backups (E07.04);
  # polkit lets the cindro watchdog restart exactly cindro-jarvisd.service
  age polkit
  # per-bot desktops (ADR 0001): headless nested Sway + the KDE pieces bots use inside it
  sway grim slurp wl-clipboard foot xdg-desktop-portal-wlr xorg-x11-server-Xwayland
  dolphin konsole kate okular gwenview ark breeze-icon-theme plasma-breeze kde-cli-tools
  chromium google-noto-sans-fonts dejavu-sans-fonts
  at-spi2-core tesseract tesseract-langpack-eng
  ffmpeg-free   # video_* tools: frames and audio for watching videos (yt-dlp ships with the engine)
  libreoffice-calc libreoffice-writer libreoffice-impress libreoffice-pyuno libreoffice-gtk3
)
desc_packages() { echo "Fedora packages: runtime, headless Sway, desktop applications, OCR, accessibility, and office automation"; }
# --whatprovides: on Fedora 44 "nodejs"/"npm" are provides of nodejs22/nodejs22-npm, not package names
check_packages() { rpm -q --whatprovides "${PKGS[@]}" >/dev/null 2>&1; }
apply_packages() { run dnf -y install --setopt=install_weak_deps=False "${PKGS[@]}"; }

desc_cindro-user() { echo "unprivileged system user '$CUSER' (no login shell, HOME=$HOME_DIR)"; }
check_cindro-user() { getent passwd "$CUSER" >/dev/null 2>&1; }
apply_cindro-user() {
  run useradd --system --user-group --home-dir "$HOME_DIR" --no-create-home \
    --shell /usr/sbin/nologin --comment "cindro-core services" "$CUSER"
}

# path mode owner — the /srv/cindro layout (E03.03)
DIR_SPEC=(
  "$SRV 0755 root:root"
  "$STATE_DIR 0750 USER"
  "$CONFIG_DIR 0700 USER"
  "$DATA_DIR 0750 USER"
  "$HOME_DIR 0700 USER"
  "$CLAUDE_DIR 0700 USER"
  "$AUDIT_DIR 0750 USER"
  "$SRV/workspaces 0750 USER"
  "$SRV/backups 0700 USER"
  "$CONFIG_DIR/admin 0700 USER"
  "$STATE_DIR/watchdog 0750 USER"
)
dir_owner() { local o="$1"; [ "$o" = "USER" ] && o="$CUSER:$CGROUP"; [ "$o" = "root:root" ] && [ -n "$ROOT" ] && o="$(id -un):$(id -gn)"; printf '%s' "$o"; }
desc_dirs() { echo "$SRV/{state,workspaces,backups} owned by $CUSER (config 0700, backups 0700)"; }
check_dirs() {
  local line d m o
  for line in "${DIR_SPEC[@]}"; do
    read -r d m o <<<"$line"
    [ -d "$(p "$d")" ] || return 1
    [ "$(stat -c '%U:%G %a' "$(p "$d")")" = "$(dir_owner "$o") ${m#0}" ] || return 1
  done
}
apply_dirs() {
  local line d m o
  for line in "${DIR_SPEC[@]}"; do
    read -r d m o <<<"$line"
    run install -d -m "$m" -o "$(dir_owner "$o" | cut -d: -f1)" -g "$(dir_owner "$o" | cut -d: -f2)" "$(p "$d")" || return 1
  done
}

app_version_file() { p "$OPT/app/.cindro-version"; }
runtime_source() {
  local bundled; bundled="$(p "$OPT/app/usr/share/cindro/runtime")"
  if [ -d "$bundled" ]; then
    # Never silently fall back to an unrelated checkout when a release claims
    # to contain support files but its inventory is incomplete or corrupted.
    local version; version="$(cat "$(app_version_file)")"
    env -u PYTHONPATH python3 "$SRC/packaging/core-runtime.py" verify "$bundled" \
      --version "${version#v}" >&2 || return 1
    printf '%s' "$bundled"
  else
    # Published releases before the runtime manifest need the installer bundle.
    printf '%s' "$SRC"
  fi
}
desc_app() { echo "Cindro (jarvisd, outpost-mcp, computer-use engine) into $OPT/app"; }
check_app() {
  [ "$UPDATE_APP" -eq 1 ] && return 1
  [ -x "$(p "$OPT/app/usr/bin/jarvisd")" ] || return 1
  # executable by the service user, not just by root
  as_cindro test -x "$(p "$OPT/app/usr/bin/jarvisd")" 2>/dev/null || return 1
  [ -z "$(find "$(p "$OPT/app/")" ! -perm -o+r -print -quit 2>/dev/null)" ] || return 1
  [ -s "$(app_version_file)" ] || return 1
  local installed_version; installed_version="$(cat "$(app_version_file)")"
  [ -z "$RELEASE" ] || [ "$RELEASE" = latest ] || [ "${installed_version#v}" = "${RELEASE#v}" ]
}
apply_app() {
  local img="$APPIMAGE" ver stage
  if [ "$DRY_RUN" -eq 1 ]; then stage="$(p "$OPT")/.app-staging.dryrun"
  else
    mkdir -p "$(p "$OPT")" || return 1
    stage="$(mktemp -d "$(p "$OPT")/.app-staging.XXXXXX")" || return 1
  fi
  if [ -n "$SOURCE" ]; then
    run cmake -S "$SOURCE" -B "$SOURCE/build" -G Ninja -DCMAKE_BUILD_TYPE=Release || return 1
    run cmake --build "$SOURCE/build" --target jarvisd || return 1
    ver="src-$(git -C "$SOURCE" rev-parse --short HEAD 2>/dev/null || echo local)"
    run install -D -m 0755 "$SOURCE/build/daemon/jarvisd" "$stage/usr/bin/jarvisd" || return 1
    run env -u PYTHONPATH python3 "$SRC/packaging/core-runtime.py" stage "$SOURCE" \
      "$stage/usr/share/cindro/runtime" --version "$ver" || return 1
  else
    if [ -z "$img" ]; then
      ver="${RELEASE:-latest}"
      img="$(p "$OPT/releases/Cindro-$ver.AppImage")"
      fetch_release_appimage "$ver" "$img" || return 1
    fi
    ver="$(basename "$img" .AppImage)"; ver="${ver#Cindro-}"; ver="${ver%-x86_64}"
    [ -n "$RELEASE" ] && ver="$RELEASE"
    if [ "$DRY_RUN" -eq 1 ]; then
      run "$img" --appimage-extract
    else
      local tmp; tmp="$(mktemp -d)"
      ( cd "$tmp" && APPIMAGE_EXTRACT_AND_RUN=1 "$(readlink -f "$img")" --appimage-extract >/dev/null ) || { rm -rf "$tmp"; return 1; }
      cp -a "$tmp/squashfs-root/." "$stage/" || { rm -rf "$tmp" "$stage"; return 1; }
      rm -rf "$tmp"
    fi
  fi
  if [ "$DRY_RUN" -ne 1 ] && [ -d "$stage/usr/share/cindro/runtime" ]; then
    local expected=() bundled_version
    [ -n "$RELEASE" ] && [ "$RELEASE" != latest ] && expected=(--version "${RELEASE#v}")
    bundled_version="$(env -u PYTHONPATH python3 "$SRC/packaging/core-runtime.py" verify \
      "$stage/usr/share/cindro/runtime" "${expected[@]}" --print-version)" || { rm -rf "$stage"; return 1; }
    # A user may rename an AppImage, and 'latest' is not a version. The verified
    # release inventory carries the actual build version, independent of its filename.
    ver="$bundled_version"
  fi
  if [ "$DRY_RUN" -ne 1 ] && [ ! -x "$stage/usr/bin/jarvisd" ]; then
    warn "release has no executable jarvisd; keeping the previous application"
    rm -rf "$stage"; return 1
  fi
  # AppImage squashfs dirs are often 0700: the cindro service user must be able to run it
  # (found in the fedora:44 run: "jarvisd: Permission denied" as cindro). Root keeps ownership.
  run chmod -R u+rwX,go+rX,go-w "$stage" || return 1
  # Keep release trees immutable, including reinstalling the same version.
  # Copying over the previous extraction leaves stale helpers and can hit
  # ETXTBSY on its running jarvisd. A unique tree preserves rollback too.
  local installed; installed="app-$ver-${stage##*.}"
  run mv "$stage" "$(p "$OPT/$installed")" || return 1
  # cp -a keeps the /tmp extraction's SELinux label (user_tmp_t), which systemd
  # refuses to execute for cindro-outpost (status=203/EXEC). Relabel the release
  # tree with the policy's labels (bin_t for its executables).
  if [ -z "$ROOT" ] && command -v selinuxenabled >/dev/null 2>&1 && selinuxenabled && command -v restorecon >/dev/null 2>&1; then
    run restorecon -R "$OPT/$installed" || return 1
  fi
  local next_link; next_link="$(p "$OPT")/.app-link-${stage##*.}"
  run ln -s "$installed" "$next_link" || return 1
  run mv -Tf "$next_link" "$(p "$OPT/app")" || return 1
  if [ "$DRY_RUN" -ne 1 ]; then
    printf '%s\n' "$ver" > "$(app_version_file)" || return 1
    # This nonsecret marker is part of the service-readable installation, even
    # when the invoking administrator uses a restrictive umask.
    chmod 0644 "$(app_version_file)" || return 1
    state_set runtime.restart pending || return 1
  fi
  # --update forces the pre-check only, never the post-install verification.
  UPDATE_APP=0
}

fetch_release_appimage() { # tag dest — private repo: token from $CINDRO_GITHUB_TOKEN_FILE (0600), never argv
  local tag="$1" dest="$2" repo="${CINDRO_GITHUB_REPO:-CrazyMan28/cindro}" tokf="${CINDRO_GITHUB_TOKEN_FILE:-/root/.config/cindro/github-token}"
  local hdr=(); [ -s "$tokf" ] && hdr=(-H "@$(mktemp_auth_header "$tokf")")
  local api="https://api.github.com/repos/$repo/releases/${tag/#latest/latest}"
  [ "$tag" = "latest" ] || api="https://api.github.com/repos/$repo/releases/tags/$tag"
  if [ "$DRY_RUN" -eq 1 ]; then info "would download the Cindro AppImage of release '$tag' from $repo (token from $tokf)"; return 0; fi
  local meta asset
  meta="$(curl -fsSL "${hdr[@]}" "$api")" || { warn "cannot read release $tag of $repo (private repo: put a token in $tokf)"; return 1; }
  asset="$(printf '%s' "$meta" | python3 -c 'import json,sys; a=[x for x in json.load(sys.stdin)["assets"] if x["name"].endswith(".AppImage")]; print(a[0]["url"] if a else "")')"
  [ -n "$asset" ] || { warn "release $tag has no AppImage asset"; return 1; }
  mkdir -p "$(dirname "$dest")"
  curl -fL --retry 3 "${hdr[@]}" -H "Accept: application/octet-stream" -o "$dest.part" "$asset" && mv -f "$dest.part" "$dest" && chmod 0755 "$dest"
}
mktemp_auth_header() { local f; f="$(mktemp)"; chmod 600 "$f"; printf 'Authorization: Bearer %s\n' "$(head -n1 "$1")" > "$f"; printf '%s' "$f"; }

# support files copied from the installer bundle -> where they live on the server
SUPPORT=(
  "packaging/cindro-core/claude-guard.sh $OPT/bin/claude-guard 0755"
  "packaging/cindro-core/headless-desktop.sh $OPT/bin/cindro-headless-desktop 0755"
  "packaging/cindro-core/desktop-sandbox.py $OPT/bin/cindro-desktop-sandbox 0755"
  "packaging/cindro-core/syncthing-init.py $OPT/bin/cindro-syncthing-init 0755"
  "packaging/cindro-core/sway-headless.conf $OPT/share/sway-headless.conf 0644"
  "packaging/cindro-core/cindro-pair.py $OPT/bin/cindro-pair 0755"
  "packaging/cindro-core/migrate-laptop-state.py $OPT/bin/cindro-migrate 0755"
  "packaging/tailnet-acl.hujson $OPT/share/tailnet-acl.hujson 0644"
  "packaging/cindro-watchdog $OPT/bin/cindro-watchdog 0755"
  "packaging/cindro-backup $OPT/bin/cindro-backup 0755"
)
desc_support-files() { echo "Claude guard, headless-desktop helper, pairing + migration tools into $OPT/bin"; }
check_support-files() {
  local line s d m source_root
  source_root="$(runtime_source)" || return 1
  for line in "${SUPPORT[@]}"; do
    read -r s d m <<<"$line"
    same_file "$source_root/$s" "$(p "$d")" || return 1
    [ "$(stat -c %a "$(p "$d")")" = "${m#0}" ] || return 1
  done
  # /opt/cindro/bin/claude IS the guard: no other way to start Claude Code on the server
  [ "$(readlink "$(p "$OPT/bin/claude")")" = "claude-guard" ]
}
apply_support-files() {
  local line s d m source_root
  source_root="$(runtime_source)" || return 1
  for line in "${SUPPORT[@]}"; do
    read -r s d m <<<"$line"
    same_file "$source_root/$s" "$(p "$d")" && [ "$(stat -c %a "$(p "$d")")" = "${m#0}" ] && continue
    run install -D -m "$m" "$source_root/$s" "$(p "$d")" || return 1
  done
  run ln -sfn claude-guard "$(p "$OPT/bin/claude")" || return 1
  state_set runtime.restart pending
}

desc_config() { echo "jarvisd config: role = \"server\" (Claude only through the guard) in $CONFIG_DIR/config.toml"; }
CONFIG_KEYS=("role = \"server\"" "server_claude_guard = \"$OPT/bin/claude-guard\"" "server_claude_config_dir = \"$CLAUDE_DIR\"")
check_config() {
  local f k; f="$(p "$CONFIG_DIR/config.toml")"
  [ -f "$f" ] || return 1
  for k in "${CONFIG_KEYS[@]}"; do grep -qxF "$k" "$f" || return 1; done
}
apply_config() {
  # append only the missing keys; never rewrite settings the user changed
  local f k tmp; f="$(p "$CONFIG_DIR/config.toml")"
  tmp="$(mktemp)"
  [ -f "$f" ] && cat "$f" > "$tmp"
  [ -f "$f" ] || printf '# cindro-core (server) settings. Written by cindro-core-install.sh; other keys are yours.\n' > "$tmp"
  for k in "${CONFIG_KEYS[@]}"; do
    local key="${k%% =*}"
    grep -qE "^[[:space:]]*${key}[[:space:]]*=" "$tmp" && sed -i "/^[[:space:]]*${key}[[:space:]]*=/d" "$tmp"
    printf '%s\n' "$k" >> "$tmp"
  done
  install_text "$CONFIG_DIR/config.toml" 0600 "$CUSER:$CGROUP" < "$tmp"; local rc=$?
  rm -f "$tmp"; return $rc
}

# "source-in-bundle installed-path". The watchdog/backup TIMERS are E07's files as they are
# (scope-free); their services are cindro-core's system variants (User=cindro, system scope).
UNIT_FILES=(
  "packaging/cindro-core/units/cindro-jarvisd.service $UNIT_DIR/cindro-jarvisd.service"
  "packaging/cindro-core/units/cindro-syncthing.service $UNIT_DIR/cindro-syncthing.service"
  "packaging/cindro-core/units/cindro-outpost.service $UNIT_DIR/cindro-outpost.service"
  "packaging/cindro-core/units/cindro-desktop@.service $UNIT_DIR/cindro-desktop@.service"
  "packaging/cindro-core/units/cindro-watchdog.service $UNIT_DIR/cindro-watchdog.service"
  "packaging/cindro-core/units/cindro-watchdog-alert.service $UNIT_DIR/cindro-watchdog-alert.service"
  "packaging/cindro-core/units/cindro-backup.service $UNIT_DIR/cindro-backup.service"
  "packaging/cindro-watchdog.timer $UNIT_DIR/cindro-watchdog.timer"
  "packaging/cindro-backup.timer $UNIT_DIR/cindro-backup.timer"
  "packaging/cindro-core/50-cindro-watchdog.rules /etc/polkit-1/rules.d/50-cindro-watchdog.rules"
)
desc_units() { echo "systemd system units (User=$CUSER): jarvisd (Type=notify, watchdog), outpost, bot desktops, watchdog + backup timers; polkit rule for the watchdog"; }
check_units() {
  local line s d source_root
  source_root="$(runtime_source)" || return 1
  for line in "${UNIT_FILES[@]}"; do
    read -r s d <<<"$line"
    same_file "$source_root/$s" "$(p "$d")" || return 1
  done
}
apply_units() {
  local line s d source_root
  source_root="$(runtime_source)" || return 1
  for line in "${UNIT_FILES[@]}"; do
    read -r s d <<<"$line"
    same_file "$source_root/$s" "$(p "$d")" && continue
    run install -D -m 0644 "$source_root/$s" "$(p "$d")" || return 1
  done
  run systemctl daemon-reload || return 1
  state_set runtime.restart pending
}

# The proof app: a KDE program (Konsole) must map a window inside a fresh headless desktop.
DESKTOP_PROBE_APP="dbus-run-session konsole"
desc_desktop-stack() { echo "per-bot desktop stack (ADR 0001): a headless Sway desktop with Konsole in it starts as $CUSER; console boots to $( [ "$WITH_PLASMA" -eq 1 ] && echo graphical || echo multi-user).target"; }
check_desktop-stack() {
  local want=multi-user.target; [ "$WITH_PLASMA" -eq 1 ] && want=graphical.target
  [ "$(systemctl get-default 2>/dev/null)" = "$want" ] || return 1
  # proof, not a marker file: start one headless desktop, screenshot it, stop it
  as_cindro "$(p "$OPT/bin/cindro-headless-desktop")" selftest --app "$DESKTOP_PROBE_APP" >/dev/null 2>&1
}
apply_desktop-stack() {
  local want=multi-user.target; [ "$WITH_PLASMA" -eq 1 ] && want=graphical.target
  [ "$(systemctl get-default 2>/dev/null)" = "$want" ] || run systemctl set-default "$want" || return 1
  if [ "$DRY_RUN" -eq 1 ]; then run "$OPT/bin/cindro-headless-desktop" selftest --app "$DESKTOP_PROBE_APP"; return 0; fi
  as_cindro "$(p "$OPT/bin/cindro-headless-desktop")" selftest --app "$DESKTOP_PROBE_APP" 2>&1 | tee -a "${LOG:-/dev/null}"
  return "${PIPESTATUS[0]}"
}

desc_tailscale() { echo "join the tailnet as $TS_HOSTNAME with --advertise-tags=$TS_TAG (ACL: $OPT/share/tailnet-acl.hujson)"; }
check_tailscale() {
  command -v tailscale >/dev/null 2>&1 || return 1
  tailscale status --json 2>/dev/null | python3 -c '
import json, sys
s = json.load(sys.stdin)
ok = s.get("BackendState") == "Running" and sys.argv[1] in ((s.get("Self") or {}).get("Tags") or [])
sys.exit(0 if ok else 1)' "$TS_TAG"
}
apply_tailscale() {
  if ! command -v tailscale >/dev/null 2>&1 || [ "$DRY_RUN" -eq 1 ]; then
    run dnf config-manager addrepo --overwrite --from-repofile=https://pkgs.tailscale.com/stable/fedora/tailscale.repo || return 1
    run dnf -y install tailscale || return 1
  fi
  run systemctl enable --now tailscaled || return 1
  local up=(tailscale up --hostname="$TS_HOSTNAME" --advertise-tags="$TS_TAG" --timeout="${TS_TIMEOUT}s")
  [ -n "$TS_AUTHKEY_FILE" ] && up+=(--auth-key="file:$TS_AUTHKEY_FILE")
  info "If a login link appears, open it and approve this machine. The tag $TS_TAG must be"
  info "allowed for you in the tailnet policy (template: packaging/tailnet-acl.hujson)."
  run "${up[@]}"
}

desc_codex() { echo "Codex CLI into $OPT/codex (ChatGPT subscription through the Codex app-server)"; }
check_codex() { [ -x "$(p "$OPT/bin/codex")" ] && "$(p "$OPT/bin/codex")" --version >/dev/null 2>&1; }
apply_codex() {
  run npm install --prefix "$(p "$OPT/codex")" --no-fund --no-audit --loglevel=error "@openai/codex@$CODEX_VERSION" || return 1
  run ln -sfn ../codex/node_modules/.bin/codex "$(p "$OPT/bin/codex")"
}

desc_codex-login() { echo "sign Codex in on the SERVER with a device code (codex login --device-auth)"; }
check_codex-login() { as_cindro "$(p "$OPT/bin/codex")" login status >/dev/null 2>&1; }
apply_codex-login() {
  info "Open the link Codex prints on any device and enter the code. This is the server's own login."
  if [ "$DRY_RUN" -eq 1 ]; then run runuser -u "$CUSER" -- env HOME="$HOME_DIR" "$OPT/bin/codex" login --device-auth; return 0; fi
  as_cindro "$(p "$OPT/bin/codex")" login --device-auth || return 1
  info "codex login status: $(as_cindro "$(p "$OPT/bin/codex")" login status 2>&1 | head -n1)"
}

CLAUDE_PIN_DIR="$OPT/claude-code-$PINNED"
managed_settings() {
  cat <<'EOF'
{
  "env": { "DISABLE_AUTOUPDATER": "1" },
  "autoUpdates": false,
  "sandbox": { "enabled": true }
}
EOF
}
desc_claude-pinned() { echo "pinned Claude Code $PINNED on Node.js $NODE_VERSION (official build, checksum-pinned; auto-update off)"; }
check_claude-pinned() {
  [ "$WITH_CLAUDE" -eq 1 ] || return 0
  [ "$(cat "$(p "$OPT/node/.cindro-node-version")" 2>/dev/null)" = "$NODE_VERSION" ] \
    && [ -x "$(p "$OPT/node/bin/node")" ] || return 1
  local pj; pj="$(p "$CLAUDE_PIN_DIR/node_modules/@anthropic-ai/claude-code/package.json")"
  [ -f "$pj" ] && grep -qE "\"version\"[[:space:]]*:[[:space:]]*\"$PINNED\"" "$pj" || return 1
  [ -f "$(p /etc/claude-code/managed-settings.json)" ] \
    && [ "$(managed_settings | sha256sum)" = "$(sha256sum < "$(p /etc/claude-code/managed-settings.json)")" ]
}
install_official_node() {
  # A local tarball (CINDRO_NODE_TARBALL) is used instead of the download when given;
  # it must still match the pinned checksum.
  local sum="${CINDRO_NODE_SHA256:-$NODE_SHA256}" name="node-$NODE_VERSION-linux-x64" tmp
  [ "$DRY_RUN" -eq 1 ] && { run curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/$name.tar.xz"; return 0; }
  tmp="$(mktemp -d)" || return 1
  if [ -n "${CINDRO_NODE_TARBALL:-}" ]; then cp "$CINDRO_NODE_TARBALL" "$tmp/$name.tar.xz" || { rm -rf "$tmp"; return 1; }
  else run curl -fsSL -o "$tmp/$name.tar.xz" "https://nodejs.org/dist/$NODE_VERSION/$name.tar.xz" || { rm -rf "$tmp"; return 1; }
  fi
  if [ "$(sha256sum < "$tmp/$name.tar.xz" | cut -d" " -f1)" != "$sum" ]; then
    warn "Node.js $NODE_VERSION download does not match its pinned checksum; keeping the previous runtime"
    rm -rf "$tmp"; return 1
  fi
  tar -C "$tmp" -xJf "$tmp/$name.tar.xz" || { rm -rf "$tmp"; return 1; }
  printf '%s\n' "$NODE_VERSION" > "$tmp/$name/.cindro-node-version"
  chmod -R u+rwX,go+rX,go-w "$tmp/$name" || { rm -rf "$tmp"; return 1; }
  if ! { mkdir -p "$(p "$OPT")" && rm -rf "$(p "$OPT/node.new")" && mv "$tmp/$name" "$(p "$OPT/node.new")"; }; then
    rm -rf "$tmp"; return 1
  fi
  rm -rf "$tmp" "$(p "$OPT/node.old")"
  [ ! -e "$(p "$OPT/node")" ] || mv "$(p "$OPT/node")" "$(p "$OPT/node.old")" || return 1
  mv "$(p "$OPT/node.new")" "$(p "$OPT/node")" || return 1
  rm -rf "$(p "$OPT/node.old")"
  if [ -z "$ROOT" ] && command -v selinuxenabled >/dev/null 2>&1 && selinuxenabled && command -v restorecon >/dev/null 2>&1; then
    run restorecon -R "$OPT/node" || return 1
  fi
}
apply_claude-pinned() {
  install_official_node || return 1
  run npm install --prefix "$(p "$CLAUDE_PIN_DIR")" --no-fund --no-audit --loglevel=error \
    --save-exact "@anthropic-ai/claude-code@$PINNED" || return 1
  managed_settings | install_text /etc/claude-code/managed-settings.json 0644 ""
}

desc_claude-login() { echo "the server's OWN Claude login (claude setup-token through the guard; never a laptop ~/.claude)"; }
check_claude-login() {
  [ "$WITH_CLAUDE" -eq 1 ] || return 0
  [ "$(step_status claude-login)" = "skipped" ] && return 0   # you said "later"; --only claude-login asks again
  [ -s "$(p "$CLAUDE_DIR/oauth_token")" ]
}
apply_claude-login() {
  if [ "$DRY_RUN" -eq 1 ]; then run runuser -u "$CUSER" -- "$OPT/bin/claude-guard" --login; return 0; fi
  if ! ask_yes "Sign in the server's Claude subscription now (claude setup-token)?"; then
    info "Skipped. Claude-subscription bots stay off until you run: sudo $SELF --only claude-login"
    SKIPPED_NOW=1; return 0
  fi
  as_cindro "$(p "$OPT/bin/claude-guard")" --login
}

desc_claude-guard() { echo "guard self-test (runs after skills/MCP setup): only Claude Code $PINNED, sandboxed, no other claude on PATH"; }
check_claude-guard() {
  [ "$WITH_CLAUDE" -eq 1 ] || return 0
  local out; out="$(as_cindro "$(p "$OPT/bin/claude-guard")" --self-test 2>/dev/null)"
  GUARD_REPORT="$out"
  [[ "$out" == *'"ok":true'* ]]
}
apply_claude-guard() { warn "claude-guard self-test failed: ${GUARD_REPORT:-no output}"; return 1; }

desc_backup-key() { echo "backup encryption key (cindro-backup init-key: you choose a recovery passphrase; the server keeps only the public key)"; }
check_backup-key() {
  [ "$(step_status backup-key)" = "skipped" ] && return 0   # "later"; --only backup-key asks again
  [ -s "$(p "$CONFIG_DIR/backup_recipients.txt")" ]
}
apply_backup-key() {
  local ident="$HOME_DIR/cindro-backup-identity.age"
  if [ "$DRY_RUN" -eq 1 ]; then run runuser -u "$CUSER" -- "$OPT/bin/cindro-backup" init-key --identity-out "$ident"; return 0; fi
  if ! ask_yes "Create the backup key now (you will choose a recovery passphrase)?"; then
    info "Skipped. Nightly backups fail (and the watchdog reports it) until you run: sudo $SELF --only backup-key"
    SKIPPED_NOW=1; return 0
  fi
  as_cindro "$(p "$OPT/bin/cindro-backup")" init-key --identity-out "$(p "$ident")" || return 1
  info "Move $ident OFF this server (phone / password manager) and delete it here: restores need it + your passphrase."
}

desc_services() { echo "enable + start cindro-jarvisd, cindro-outpost and the watchdog + backup timers (up at boot with nobody logged in)"; }
SERVICES=(cindro-jarvisd.service cindro-outpost.service cindro-watchdog.timer cindro-backup.timer)
check_services() {
  [ "$(state_get runtime.restart)" = pending ] && return 1
  local s
  for s in "${SERVICES[@]}"; do
    [ "$(systemctl is-enabled "$s" 2>/dev/null)" = "enabled" ] || return 1
    systemctl is-active --quiet "$s" 2>/dev/null || return 1
  done
}
apply_services() {
  local service running=()
  if [ "$(state_get runtime.restart)" = pending ]; then
    if ! check_support-files || ! check_units; then
      warn "runtime helpers or units are not ready; rerun the full installer before restarting Core"
      return 1
    fi
  fi
  for service in cindro-jarvisd.service cindro-outpost.service; do
    systemctl is-active --quiet "$service" 2>/dev/null && running+=("$service")
  done
  local started=0
  run systemctl enable --now "${SERVICES[@]}" || started=1
  if [ "${#running[@]}" -gt 0 ] && [ "$(state_get runtime.restart)" = pending ]; then
    # A still-running old daemon does not become updated merely because the
    # symlink changed. Restart only these Core services, after helpers/units --
    # even when another service failed to start, or an upgrade would leave the
    # old jarvisd running while reporting only the unrelated failure.
    run systemctl restart "${running[@]}" || return 1
  fi
  state_set runtime.restart "done"
  return "$started"
}

desc_pairing() { echo "print the laptop Outpost one-liner and the phone pairing QR (devices.pair_start)"; }
check_pairing() { return 1; }   # informational: fresh single-use codes each run, nothing is stored
apply_pairing() {
  if [ "$DRY_RUN" -eq 1 ]; then run "$OPT/bin/cindro-pair" --config-dir "$CONFIG_DIR"; return 0; fi
  as_cindro python3 "$(p "$OPT/bin/cindro-pair")" --config-dir "$(p "$CONFIG_DIR")" --wait 60 || return 1
  INFO_ONLY=1
}

# =====================================================================================
# runner
# =====================================================================================
in_list() { local x="$1"; shift; local y; for y in "$@"; do [ "$x" = "$y" ] && return 0; done; return 1; }

CHANGED=0; FAILED=""; REFUSED=0; REMOTE_CHANGED=""
run_steps() {
  local steps=("$@")
  local n=${#steps[@]} i=0 s
  for s in "${steps[@]}"; do
    i=$((i + 1))
    say ""
    say "[$i/$n] $s — $("desc_$s")"
    if [ ${#ONLY[@]} -gt 0 ] && ! in_list "$s" "${ONLY[@]}"; then say "      skipped (not in --only)"; continue; fi
    if [ ${#SKIP[@]} -gt 0 ] && in_list "$s" "${SKIP[@]}"; then say "      skipped (--skip)"; continue; fi
    local prev; prev="$(step_status "$s")"
    # --only claude-login forces the question again after an earlier "later"
    case "$s" in claude-login|backup-key)
      in_list "$s" "${ONLY[@]:-}" && [ "$prev" = "skipped" ] && { state_set "step.$s" "pending"; prev=""; } ;;
    esac
    local check_rc=0
    "check_$s" || check_rc=$?
    if [[ "$s" =~ ^host-(confirm|image|provision)$ ]] && [ "$check_rc" -gt 1 ]; then
      FAILED="$s"
      say "      FAILED: verification could not complete; no changes made by this step."
      return 1
    fi
    if [ "$check_rc" -eq 0 ]; then
      [ "$prev" = "skipped" ] && { say "      skipped earlier (you chose later)"; continue; }
      say "      ok — already done, nothing changed"
      [ "$DRY_RUN" -eq 1 ] || mark_status "$s" "done"
      continue
    fi
    [ "$prev" = "failed" ] && say "      resuming here (this step failed last time)"
    [ "$prev" = "done" ] && say "      was done before but its check fails now: redoing it"
    if [ "$DRY_RUN" -eq 1 ]; then
      "apply_$s" || true
      continue
    fi
    SKIPPED_NOW=0; INFO_ONLY=0; REMOTE_CHANGED=""
    if ! "apply_$s"; then
      mark_status "$s" failed
      FAILED="$s"
      say "      FAILED. Progress is saved in $(state_path)."
      say "      Fix the problem above and run the same command again: it resumes at '$s'."
      return 1
    fi
    if [ "$SKIPPED_NOW" -eq 1 ]; then mark_status "$s" skipped; continue; fi
    if [ "$INFO_ONLY" -eq 1 ]; then say "      done (information only, nothing stored)"; continue; fi
    if [ -n "$REMOTE_CHANGED" ]; then
      CHANGED=$((CHANGED + REMOTE_CHANGED)); mark_status "$s" "done"
      say "      done (inside the VM: changed=$REMOTE_CHANGED)"; continue
    fi
    if [ "$s" != "host-handoff" ] && ! "check_$s"; then
      mark_status "$s" failed; FAILED="$s"
      say "      FAILED: the step ran but its check still fails. Progress saved; re-run to resume at '$s'."
      return 1
    fi
    mark_status "$s" "done"
    CHANGED=$((CHANGED + 1))
    say "      done (changed)"
  done
  return 0
}

ensure_source() { # args: the original command line (for the re-exec)
  # The installer needs its bundle (units, guard, helpers, provision.py). From a
  # checkout it is right here. Piped through `curl | bash` it is not: fetch the
  # source tarball into a TEMP dir (nothing on this machine changes) and re-run
  # from there. A public repository is fetched anonymously; a private fork needs a
  # read-only GitHub token, read from $CINDRO_GITHUB_TOKEN_FILE or asked for
  # (hidden) and never put in argv.
  if [ -d "$SELF_DIR/cindro-core" ]; then SRC="$(cd "$SELF_DIR/.." && pwd)"; return 0; fi
  local repo="${CINDRO_GITHUB_REPO:-CrazyMan28/cindro}" ref="${CINDRO_REF:-${RELEASE:-main}}"
  local tokf="${CINDRO_GITHUB_TOKEN_FILE:-/root/.config/cindro/github-token}" tok="" tmp hdr
  if [ -s "$tokf" ]; then tok="$(head -n1 "$tokf")"
  elif curl -fsSL -o /dev/null "https://api.github.com/repos/$repo/tarball/$ref" 2>/dev/null; then
    tok=""   # public: no token needed
  elif [ -r "$TTY" ]; then
    printf 'GitHub token with read access to %s (input hidden): ' "$repo"
    IFS= read -rs tok < "$TTY" || tok=""; echo
    [ -n "$tok" ] || die "no bundle next to the script and no GitHub token: clone the repo and run packaging/cindro-core-install.sh"
  else
    die "no bundle next to the script and $repo@$ref is not publicly downloadable: set CINDRO_GITHUB_TOKEN_FILE or clone the repo"
  fi
  tmp="$(mktemp -d /tmp/cindro-core-src.XXXXXX)"
  hdr="$tmp/.auth"
  ( umask 077
    if [ -n "$tok" ]; then printf 'Authorization: Bearer %s\n' "$tok"; else printf 'Accept: application/vnd.github+json\n'; fi > "$hdr" )
  say "Fetching the installer bundle ($repo@$ref) into $tmp (temporary)..."
  curl -fsSL -H "@$hdr" "https://api.github.com/repos/$repo/tarball/$ref" -o "$tmp/src.tgz" \
    || die "could not download $repo@$ref (token without access to it?)"
  rm -f "$hdr"
  mkdir -p "$tmp/src"
  tar -C "$tmp/src" --strip-components=1 -xzf "$tmp/src.tgz" || die "bad tarball"
  [ -f "$tmp/src/packaging/cindro-core-install.sh" ] || die "$repo@$ref has no packaging/cindro-core-install.sh"
  exec bash "$tmp/src/packaging/cindro-core-install.sh" "$@"
}

main() {
  parse_args "$@"
  local role; role="$(detect_role)"
  local steps
  if [ "$role" = "host" ]; then steps=("${HOST_STEPS[@]}"); else steps=("${VM_STEPS[@]}"); fi

  case "$ACTION" in
    list) printf '%s\n' "${steps[@]}"; return 0 ;;
    status)
      echo "role: $role   state file: $(state_path)"
      local s; for s in "${steps[@]}"; do printf '  %-16s %s\n' "$s" "$(state_get "step.$s" || true)"; done
      return 0 ;;
    reset) rm -f "$(state_path)"; echo "progress forgotten ($(state_path)); installed files were not touched"; return 0 ;;
  esac

  ensure_source "$@"
  if [ "$DRY_RUN" -eq 0 ]; then
    LOG="$(p /var/log/cindro-core-install.log)"
    mkdir -p "$(dirname "$LOG")" "$(dirname "$(state_path)")" 2>/dev/null
    ( umask 077; touch "$LOG" ) 2>/dev/null || LOG=""
  fi
  say "cindro-core installer v$INSTALLER_VERSION — role: $role$( [ "$DRY_RUN" -eq 1 ] && echo '   (DRY RUN: nothing will change)')"
  say "state: $(state_path)${LOG:+   log: $LOG}"
  [ "$role" = "host" ] && say "VM size: ${VCPUS} vCPU (max $MAX_VCPUS), ${MEMORY_MB} MB RAM, ${DISK_GB} GB disk, CPU type host"
  [ "$DRY_RUN" -eq 0 ] && state_set role "$role"

  local rc=0
  run_steps "${steps[@]}" || rc=1
  say ""
  if [ "$rc" -ne 0 ]; then
    [ "$REFUSED" -eq 1 ] && rc=3
    say "CINDRO_INSTALL_RESULT role=$role changed=$CHANGED failed=$FAILED"
    return "$rc"
  fi
  say "CINDRO_INSTALL_RESULT role=$role changed=$CHANGED failed=none$( [ "$DRY_RUN" -eq 1 ] && echo ' dry-run=1')"
  if [ "$role" = vm ] && [ "$(state_get runtime.restart)" = pending ]; then
    say "Runtime update still needs its helpers, units and service restart. Re-run without --only/--skip to finish."
  fi
  if [ "$CHANGED" -eq 0 ] && [ "$DRY_RUN" -eq 0 ]; then say "Everything was already in place: nothing changed."; fi
  return 0
}

main "$@"
