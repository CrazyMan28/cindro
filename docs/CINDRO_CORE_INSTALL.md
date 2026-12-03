# cindro-core: the one-prompt installer (E03)

cindro-core is the Fedora KDE VM on the Proxmox host (the Dell R710) that runs everything: jarvisd, the Outpost
hub, every bot's desktop, Codex for ChatGPT-subscription bots and the pinned Claude Code 2.1.112 for
Claude-subscription bots. The laptop and the phone only connect to it. Decisions this builds on:
[DECISIONS.md](redesign/DECISIONS.md) E00.02 (Fedora KDE), E00.11 (4 vCPU, 6 max), E00.04 (pinned Claude Code
2.1.112; Codex app-server for ChatGPT), and [ADR 0001](adr/0001-cindro-core-bot-desktops.md) (bot desktops).

## Run it

On the R710, as root, from a checkout:

```bash
sudo bash packaging/cindro-core-install.sh --dry-run    # every step and every command, nothing changes
sudo bash packaging/cindro-core-install.sh              # the real run
sudo bash packaging/cindro-core-install.sh --status     # where it stopped
```

Without a checkout, `curl -fsSL <raw URL of packaging/cindro-core-install.sh> | sudo bash` also works: it downloads
its bundle into a temporary directory (the repo is private, so it asks for a read-only GitHub token, or reads
`/root/.config/cindro/github-token`) and re-runs itself from there.

The same script runs in two places and detects which (`--role auto|host|vm`):

| Where | How it knows | What it does |
|---|---|---|
| Proxmox host | `pvesh` exists or `/etc/pve` is there | asks once, creates the API token, imports the Fedora image, creates and starts the VM, then continues inside the VM over SSH |
| inside the VM | otherwise | installs cindro-core there |

### Rules every step follows

- Each step is **printed before it runs** (`[3/17] cindro-user — …`) and first **checks** whether its result is
  already there. Only a failed check runs the step, and the check runs again afterwards to prove it worked.
- Progress is saved in `/var/lib/cindro/install.state`. After a failure the same command **resumes at the failed
  step** (earlier steps are re-checked, not redone). `--reset` forgets progress, `--only STEP` / `--skip STEP`
  narrow a run.
- A second full run **changes nothing** and ends with `CINDRO_INSTALL_RESULT … changed=0`. Only two logs grow:
  `/var/log/cindro-core-install.log` and the guard's audit log.
- **Nothing on the Proxmox host changes before one explicit `y`.** The question lists every host change. `n`, no
  terminal, or `--non-interactive` without `--yes` = exit 3, nothing touched. `--dry-run` never asks and never
  records an answer.

### Host steps (7)

1. `host-preflight` root, Proxmox VE, python3, enough CPUs, SSE4.2 (AVX absent is expected on the R710)
2. `host-confirm` the one y/N, with the list of changes
3. `host-token` the only root step: Proxmox user `cindro@pve`, role `CindroProvision` (VM.* config/power/clone,
   Datastore.AllocateSpace/Audit, SDN.Use, Sys.Audit, guest-agent audit; no Sys.Modify, no Permissions.Modify)
   and privilege-separated token `cindro@pve!provision`; the secret goes to `/root/.config/cindro/pve-token.json`
   (0600) and never into the log
4. `host-image` enable `import` content on the image storage and download the Fedora 44 Cloud image, checked against
   Fedora's CHECKSUM file (`--image-url URL --image-sha256 HEX` for your own Fedora KDE image; `--template-vmid N` to
   clone a template instead)
5. `host-provision` `proxmox-mcp/proxmox_mcp/provision.py` creates the VM **through the API with the token** (no
   `qm`/`pvesh`): CPU type `host` (never `kvm64`: Node and Claude Code need SSE4.2/POPCNT), the size below, cloud-init
   user `cindro-admin` with the installer's SSH key, guest agent on, start at boot. It never modifies an existing VM:
   an id or name owned by another VM is refused, and a VM of ours with the wrong CPU type is reported, not changed.
6. `host-wait` wait for the guest agent to report the VM's address
7. `host-handoff` copy the bundle in and run the installer inside the VM (`--role vm`) over `ssh -t`

### VM steps (18)

| Step | What | Issue |
|---|---|---|
| `vm-preflight` | root, Fedora 43+ (KDE), CPU flags `sse4_2 popcnt` (else: "set the CPU type to host") | E03.13 |
| `packages` | runtime libs, headless Sway + KDE apps (Dolphin, Konsole, Kate, Okular, Gwenview, Ark, Breeze), Chromium, node, dbus-daemon; bubblewrap (Claude guard + E44 hook sandbox), age (E07 backups), polkit (watchdog restart rule) | E03.04 |
| `cindro-user` | system user `cindro`, nologin shell, HOME `/srv/cindro/state/home` | E03.03 |
| `dirs` | `/srv/cindro` 0755; `state` 0750 (`config` 0700 with `config/admin` 0700 for E44's admin token, `data`, `home` 0700, `claude` 0700, `audit`, `watchdog`), `workspaces` 0750, `backups` 0700, all `cindro:cindro` | E03.03 |
| `app` | Cindro AppImage extracted to `/opt/cindro/app-<ver>` (`/opt/cindro/app` link); `--appimage FILE`, `--release TAG`, `--source DIR`, `--update` | |
| `support-files` | `/opt/cindro/bin/{claude-guard, cindro-headless-desktop, cindro-pair, cindro-migrate}`, `/opt/cindro/bin/claude` → `claude-guard` | |
| `config` | `role = "server"` + guard path in `/srv/cindro/state/config/config.toml`; your other keys are kept | E03.11 |
| `units` | in `/etc/systemd/system`, all `User=cindro`: `cindro-jarvisd.service` (E07: `Type=notify`, `NotifyAccess=main`, `WatchdogSec=90`, `StartLimit*` in `[Unit]`, `OnFailure=cindro-watchdog-alert.service`), `cindro-outpost.service`, `cindro-desktop@.service`, `cindro-watchdog.service`/`.timer`, `cindro-watchdog-alert.service`, `cindro-backup.service`/`.timer`; polkit rule `50-cindro-watchdog.rules` (the cindro user may start/restart/reset-failed only `cindro-jarvisd.service`) | E03.03, E07 |
| `desktop-stack` | console boots to `multi-user.target` (`--with-plasma-session` keeps the login screen); proof: a headless Sway desktop starts as `cindro` and Konsole maps a window in it | E03.04 |
| `tailscale` | Tailscale repo + package, `tailscale up --hostname=cindro-core --advertise-tags=tag:cindro-core` (`--tailscale-authkey-file` for unattended) | E03.05 |
| `codex` | Codex CLI into `/opt/cindro/codex` | E03.06 |
| `codex-login` | `codex login --device-auth` as `cindro`: open the link on any device, type the code; the log then shows `codex login status` | E03.06 |
| `claude-pinned` | `npm install @anthropic-ai/claude-code@2.1.112` into `/opt/cindro/claude-code-2.1.112`, `/etc/claude-code/managed-settings.json` (auto-update off, sandbox on); `--no-claude` skips all Claude steps | E03.07 |
| `claude-login` | asks once: the server's own `claude setup-token` login through the guard (token stored 0600 in `/srv/cindro/state/claude/oauth_token`); "later" is remembered, `--only claude-login` asks again | E03.11 |
| `claude-guard` | the guard's self-test, after everything else is installed (skills, MCP config, CLIs): pinned version, sandbox present, no other `claude` on PATH | E03.07 |
| `backup-key` | asks once: `cindro-backup init-key` (you choose the recovery passphrase; only the public key stays on the server); "later" is remembered, `--only backup-key` asks again | E07.04 |
| `services` | `systemctl enable --now cindro-jarvisd cindro-outpost cindro-watchdog.timer cindro-backup.timer` | E03.03, E07 |
| `pairing` | prints the laptop's Outpost one-liner and the phone's pairing code + QR (`devices.pair_start`, with the ADMIN token: pairing is admin-only since E44); nothing stored, so it runs every time | E03.08 |

## Sizing (E03.10)

| | Default | Flag | Why |
|---|---|---|---|
| vCPU | **4** (1..6 accepted, more is refused) | `--vcpus` | DECISIONS.md E00.11: 4 vCPU, 6 max on the R710; CPU is the constraint |
| RAM | **12288 MB** | `--memory-mb` (min 4096) | "RAM as needed": room for Fedora + KDE pieces (~1 GB idle), jarvisd + engines (~1.5 GB), 2–3 awake bot desktops with a browser each |
| Disk | **80 GB** | `--disk-gb` (min 32) | OS + KDE apps + Chromium (~6 GB), workspaces, local backups before they go to the phone |
| CPU type | **host** | not configurable | no AVX on the R710; `kvm64` hides SSE4.2/POPCNT |
| Per bot desktop | `CPUQuota=100%`, `CPUWeight=50`, `MemoryHigh=1536M` | `cindro-desktop@.service` | one desktop never takes more than one core; jarvisd wins contention |

The [desktop footprint ADR](adr/0005-bot-desktop-footprint.md) contains the local
baseline and the read-only R710 sampling procedure. The R710 measurements are
required before promoting the provisional memory and concurrency values.

## Tailscale and the tailnet policy (E03.05)

[`packaging/tailnet-acl.hujson`](../packaging/tailnet-acl.hujson) is the policy template (also installed at
`/opt/cindro/share/tailnet-acl.hujson`). Add it to your tailnet policy before running the installer, because
`--advertise-tags=tag:cindro-core` only works once you own the tag. It lets only your own devices reach
cindro-core on 8796 (paired phone), 8798 (Outpost hub) and 22, keeps 8795 closed until E43, lets cindro-core open
no connections to your devices (the laptop's Outpost agent dials out to the hub), and carries `tests` that
Tailscale checks when you save the policy.

## The server Claude guard (E03.07, E03.11)

`/opt/cindro/bin/claude` is [`claude-guard.sh`](../packaging/cindro-core/claude-guard.sh), and jarvisd with
`role = "server"` launches Claude Code only through it (`core/include/jarvis/ServerClaudePolicy.h`; a missing guard
means the Claude brain is refused and audited, never a PATH fallback). On every launch it requires:

- the npm install under `/opt/cindro/claude-code-2.1.112` (no symlink out of it), `package.json` 2.1.112 and
  `--version` printing exactly `2.1.112 (Claude Code)`;
- no `update`, `install`, `migrate-installer` or `doctor --fix`; `DISABLE_AUTOUPDATER=1`;
- the server's own `setup-token` login in `/srv/cindro/state/claude` (0700, owned by `cindro`, not a symlink, not in a
  home directory, no Syncthing/mirror markers, no copied `.credentials.json`); API keys are dropped from the env;
- bubblewrap: read-only system, private `/tmp`, the Cindro config dir (control token, secrets) hidden, only the
  bot's working dir and the Claude config dir writable.

Anything else exits 126 and is appended to `/srv/cindro/state/audit/claude-guard.jsonl` (+ syslog).
`scripts/server_claude_guard_check.sh` runs the real guard against 28 fake `claude` installs (CI runs it through
`run.py --static`).

## Watchdog and backups on the server (E07)

The same `cindro-watchdog` and `cindro-backup` scripts the laptop install uses run here as SYSTEM units under
`cindro`: `JARVIS_CONFIG_DIR=/srv/cindro/state/config`, `JARVIS_DATA_DIR=/srv/cindro/state/data`,
`CINDRO_WATCHDOG_SCOPE=system` (plain `systemctl`, unit `cindro-jarvisd.service`; the polkit rule lets `cindro`
restart exactly that unit) and `CINDRO_BACKUP_DIR=/srv/cindro/backups`. The watchdog pings with the ENGINE token
(`config/control_token`) and uses the ADMIN token (`config/admin/admin_token`) only for `emergency-stop`. Backups
exclude the whole `admin/` dir and every token file. Optional settings go in `config/watchdog.env` and
`config/backup.env`.

## Pairing (E03.08)

The last step runs `cindro-pair`: with the ADMIN token (`config/admin/admin_token`; the engine token is refused for
pairing since E44) it calls `outpost.pair_start` and `devices.pair_start` on the local jarvisd and
prints the laptop one-liner (Fedora and Windows boots) and the phone's code + QR (`qrencode -t ANSIUTF8`). Codes
are single-use and expire after a few minutes; run `sudo -u cindro /opt/cindro/bin/cindro-pair` for fresh ones.

For the **Windows or Linux desktop app**, mint a desktop client code explicitly:

```bash
sudo -u cindro -H python3 /opt/cindro/bin/cindro-pair --config-dir /srv/cindro/state/config --desktop --wait 60
```

Enter this code in the desktop app's Settings → Server. The default command above issues a phone
code and a separate Outpost enrollment; neither grants desktop-client RPC access. A desktop paired
with the phone code can chat but receives `unknown_method: workspace.manifest` and cannot open a
live desktop watch. Re-pair that same app with a desktop code. Core takes the role from the
administrator-issued code; a device's hello cannot promote itself. No phone or provider role is
automatically elevated. Existing server workspaces and conversations remain on Core.

`workspace.manifest` is included in both daemon builds in v0.12.167. Updating only the client does
not change a stored phone role. The helper is installed from `packaging/cindro-core/cindro-pair.py`;
update the Core installation's helper when installing this fix. On older Core installations without
`--desktop`, an administrator can mint the same code using `devices.pair_start {"role":"client"}`
on the local admin control socket. Do not use the restricted engine token.

Before this fix, `status.get.version` was hardcoded to `0.12.0` in Core and `0.12.6`
in Windows builds, regardless of the downloaded release. Those values alone do not
identify an outdated installation. Release packaging now stamps the actual release
version into both binaries; the source commit remains available when built from Git.

Expanded streams follow the viewing window up to 1920 pixels wide and 4 fps; per-bot
thumbnails remain 320 pixels at 1 fps. Capture keeps native aspect ratio and avoids
upscaling. Dense frames that exceed the existing 2 MiB protocol limit are reduced
proportionally before transport, rather than being dropped. Older Core builds can
negotiate their 960-pixel cap; install the updated Core for the higher-quality stream.

## Moving today's laptop state over (E03.12)

```bash
# on the laptop (from the checkout), once cindro-core is installed and reachable over the tailnet:
alias cindro-migrate='python3 packaging/cindro-core/migrate-laptop-state.py'
cindro-migrate push --host cindro-admin@cindro-core                         # all of it, or step by step:
cindro-migrate export --out cindro-state.tar                                # sqlite online backup + files + manifest
scp cindro-state.tar cindro-admin@cindro-core:/tmp/
ssh -t cindro-admin@cindro-core sudo /opt/cindro/bin/cindro-migrate import --bundle /tmp/cindro-state.tar
ssh cindro-admin@cindro-core sudo /opt/cindro/bin/cindro-migrate diff --bundle /tmp/cindro-state.tar --json > diff.json
cindro-migrate disable-laptop --diff diff.json --bundle cindro-state.tar    # only if the diff says no_loss
```

On the server it is installed as `/opt/cindro/bin/cindro-migrate`. It
moves every table of `jarvis.db` (sessions, events, memories, schedules, tasks, MCP servers, plugins, kanban, audit…),
the data dir's files (skills, agents, commands, …) and config.toml (kept on the server as
`config.toml.from-laptop`, the server's `role = "server"` config is never overwritten). Secrets are read on the
laptop (from the Secret Service when protected), re-wrapped for the trip with a passphrase (AES-256-CTR + HMAC-SHA256,
PBKDF2 600k), and written on the server as its own 0600 `secrets.json`. Control token, device identity keys and
Outpost tokens never move: laptop and phone pair again. The diff compares every row (by rowid, on the laptop's
columns, so a newer server schema is no false alarm), every file and every secret; `disable-laptop` refuses unless
it says `no_loss`. Import refuses to overwrite a server that already has sessions, memories or schedules.

## Tests

| What | Command | Runs in CI |
|---|---|---|
| fail → resume → no-op, host y/N, dry-run (real installer, sandbox + fakes) | `scripts/installer_idempotency.sh` | yes, via `run.py --static` (install.c01–c04, setupview.c01) |
| guard vs 28 fake `claude --version` cases | `scripts/server_claude_guard_check.sh` | yes, `static:claude_guard` |
| installer edges, host flow against a fake PVE API over HTTP, cindro-pair, migration, units, shellcheck | `env -u PYTHONPATH python3 -m pytest packaging/tests -q` | yes (linux-ci build-test, with E07's tests) |
| provision.py against a mocked PVE API | `cd proxmox-mcp && uv run --group dev python -m pytest tests/test_provision.py` | yes (python-mcp-packages job) |
| role=server Claude policy | `ctest -R server_claude_policy_test` | yes (ctest) |
| AppImage glibc ≤ 2.41, runs on Debian trixie + Fedora 44 | `packaging/check-glibc-baseline.sh`, `packaging/appimage-distro-smoke.sh` | yes (linux-release.yml) |
| pairing RPCs on an installed cindro-core | `JARVIS_ACCEPT_CINDRO_CORE=1 … run.py -s install` | live only |

### What the tests do not prove (needs the R710)

The sandbox tests run the real installer with fake `dnf`, `systemctl`, `tailscale`, `pveum`, `ssh` and a fake
Proxmox API. A fedora:44 container (no systemd) additionally ran the real VM steps that need no systemd: the real
package set, `useradd`, the `/srv/cindro` layout, the AppImage install, the real Claude Code 2.1.112 launched through
the guard inside real bubblewrap, a headless Sway desktop with Konsole as `cindro`, jarvisd starting as `cindro` with
role=server, and a second run with `changed=0`. Still owed on real hardware: the Proxmox API calls against PVE itself
(token privileges, `import-from`, cloud-init, the guest agent IP), boot-time start with nobody logged in, the
tailnet join and ACL, the Codex and Claude logins, the pairings, and the migration against your real laptop state.

### Steps on the R710

1. Add `packaging/tailnet-acl.hujson`'s `tagOwners`/`acls`/`tests` to your tailnet policy (your login in place of the
   placeholder) and save it (Tailscale runs the tests).
2. On the Proxmox host (root shell), from a checkout of this branch:
   `bash packaging/cindro-core-install.sh --dry-run` and read the plan.
3. `bash packaging/cindro-core-install.sh` and answer `y`. When `tailscale up` prints a link, open it; when Codex
   prints a device code, enter it; answer the Claude question (`y` and paste the `setup-token` token, or `n`).
4. Prove the "Done when"s:
   - re-run the same command: it must end with `CINDRO_INSTALL_RESULT role=host changed=0`;
   - in the VM: `sudo reboot`, do not log in, then from the laptop `ssh cindro-admin@cindro-core systemctl is-active
     cindro-jarvisd cindro-outpost` → `active active`;
   - in the VM: `sudo -u cindro /opt/cindro/bin/cindro-headless-desktop selftest --app "dbus-run-session konsole"`;
   - in the VM: `sudo -u cindro /opt/cindro/bin/claude-guard --self-test` → `"ok":true`;
   - in the VM: `systemctl list-timers cindro-watchdog.timer cindro-backup.timer` (both scheduled);
     `sudo -u cindro env JARVIS_CONFIG_DIR=/srv/cindro/state/config CINDRO_WATCHDOG_SCOPE=system CINDRO_WATCHDOG_UNIT=cindro-jarvisd.service /opt/cindro/bin/cindro-watchdog status`;
     then `sudo kill -9 $(systemctl show -p MainPID --value cindro-jarvisd)` twice and watch the watchdog bring it back
     (`journalctl -u cindro-watchdog`), which also proves the polkit rule;
   - `grep -i 'logged in' /var/log/cindro-core-install.log` (Codex signed in);
   - from a device NOT owned by you on the tailnet (or a tagged test node), `nc -zv cindro-core 8796` must fail;
   - run the laptop one-liner and scan the phone QR (both pair); then
     `JARVIS_ACCEPT_CINDRO_CORE=1 JARVIS_CONTROL_TOKEN_FILE=… python3 scripts/acceptance/run.py -s install` on the VM.
5. Migration: on the laptop `python3 packaging/cindro-core/migrate-laptop-state.py push --host cindro-admin@cindro-core`;
   keep the printed diff.

### Workspace sync service

The installer provides a dedicated Syncthing service. Enable it on Cindro Core
when you are ready to sync approved workspaces.

```sh
sudo systemctl enable --now cindro-syncthing.service
sudo systemctl status cindro-syncthing.service
```

The service listens on Core's Tailscale IPv4 address on TCP 22000. It uses
authenticated management on `127.0.0.1:8384` and stores its identity under
`/srv/cindro/state/data/syncthing`. Allow TCP 22000 in the tailnet policy only
between the chosen peers. Keep that directory private and use a dedicated
Syncthing identity on each peer. Global and local discovery, public relays,
and NAT traversal are disabled.

Pair the Cindro device first and approve its folder mapping. Request
`workspace.sync_peer` from a trusted app with the root ID, paired device ID,
Syncthing device fingerprint, and peer tailnet address and port. Confirm the
fingerprint from the peer before approving. Configure the peer to accept the
same folder ID at the approved local path. Use `workspace.sync_status` to check
the local identity and per-folder status. If the share is paused after a
mapping change or revocation, review the mapping before authorizing sync again.

Core retains file versions for 30 days when its dedicated Syncthing instance
receives a deletion or replacement. The versions directory is private and
outside the share. A peer that needs its own recovery history needs versioning
enabled on that peer as well. Direct filesystem changes flow through Syncthing
under that share's versioning rules.

The desktop's built-in folder sync requests approval before propagating five
or more removals. It moves approved laptop copies to the system trash. Core
retains exact versions from app-driven removals and renames in a separate
30-day store with a 256 MiB limit per workspace. A full store holds the removal
in place. Keep independent backups for host or disk failure.

### Bot desktop resources

The headless Core daemon starts at boot as a system service. Its systemd unit
delegates CPU and memory controllers to the service and starts the daemon in
a separate subgroup. Each bot desktop uses a sibling cgroup for Sway, every
associated engine, and their child apps. The default limit per desktop is one
CPU and 2 GiB of memory. The two-awake-desktop cap remains in place.

**Settings → Bot desktops** shows each live desktop's accounted memory and
CPU usage and lets you change its limits. A running desktop must be below a
new memory limit before Cindro applies it.

To verify kernel enforcement before deploying, use a disposable Fedora VM
with cgroup v2, systemd, bubblewrap and a build of `desktop_resources_test`.
Run from a directory accessible to your VM test account, with no
`cindro-jarvisd.service` already installed or running there.

```sh
sudo systemd-run --wait --pipe --collect --unit=cindro-jarvisd \
  --uid="$(id -un)" --property="Delegate=cpu memory" --property=DelegateSubgroup=daemon \
  "$(realpath build/core/desktop_resources_test)" --delegated
```

The probe checks the real CPU and memory control files from inside a scope,
checks that its children cannot edit those controls, and asks the kernel to
terminate a test process that exceeds 64 MiB. Then start the normal Cindro
Core service on a disposable VM, open a bot desktop, and confirm that its
usage appears in Settings. Use the compositor and engine PIDs from
`agent_desktop.info` to confirm the two `/proc/<pid>/cgroup` entries refer to
the same desktop cgroup.
