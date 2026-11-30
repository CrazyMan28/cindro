# Cindro — packaging & install

This directory makes Cindro launchable like a real desktop app: it builds the
C++ superbuild, drops the `jarvisd` daemon and `cindro-sidebar` UI into
`~/.local/bin`, registers an app icon + launcher, installs a `systemd --user`
unit for the daemon, and adds a Sway keybind to toggle the sidebar.

Everything installs under `$HOME`. **No `sudo` is used or required.**

> **cindro-core (the server VM on the Proxmox host)** has its own installer:
> `packaging/cindro-core-install.sh` (system units under an unprivileged `cindro` user,
> `/srv/cindro`, Tailscale, Codex, the pinned Claude Code guard, pairing). See
> [docs/CINDRO_CORE_INSTALL.md](../docs/CINDRO_CORE_INSTALL.md). This page is the
> per-user desktop/laptop install.

## Contents

| File                | Purpose                                                                 |
|---------------------|-------------------------------------------------------------------------|
| `install.sh`        | Builds the superbuild and installs all of the below. Idempotent.        |
| `cindro.desktop`    | XDG launcher entry (`__HOME__` is replaced with your `$HOME` on install). |
| `cindro.svg`        | App icon (glowing hex "C" emblem with an orbit-ring reticle, embedded as a raster PNG in an SVG wrapper). |
| `jarvisd.service`   | `systemd --user` unit that runs the daemon headless (`Type=notify`, `WatchdogSec=90`, `StartLimitBurst=5`/10 min, `OnFailure=` alert). |
| `cindro-watchdog` + `.service`/`.timer` | No-LLM health check every 2 min: `ping` RPC, bounded restarts with backoff, crash-loop stop + phone alert (`cindro-watchdog status/reset/alert/emergency-stop`). |
| `cindro-watchdog-alert.service` | Started by `jarvisd.service` `OnFailure=` when systemd gives up. |
| `cindro-backup` + `.service`/`.timer` | Nightly age-encrypted backup with manifest, verify, retention, secrets excluded. Contract for the phone: `docs/BACKUP_PULL_CONTRACT.md`. |
| `tests/`            | `env -u PYTHONPATH python3 -m pytest packaging/tests -q` (uses a real jarvisd when built). |
| `sway-cindro.conf`  | Reference Sway snippet (the installer writes its own `config.d/90-cindro.conf`). |
| `mako/config`       | mako notification styling (used in later waves).                        |
| `cindro-core-install.sh` | cindro-core one-prompt installer (Proxmox host or inside the VM). See docs/CINDRO_CORE_INSTALL.md. |
| `cindro-core/`      | cindro-core system units, the server Claude guard, headless bot desktop helper, pairing + migration tools. |
| `tailnet-acl.hujson` | Tailnet policy template for `tag:cindro-core`.                         |
| `check-glibc-baseline.sh`, `appimage-distro-smoke.sh` | AppImage glibc ≤ 2.41 gate and the Debian trixie / Fedora run check (E03.09). |
| `tests/`            | pytest + fakes for the cindro-core installer (`python3 -m pytest packaging/tests`). |

## Install

```bash
bash packaging/install.sh
```

This will:

1. Configure and build the superbuild
   (`cmake -S . -B build -G Ninja && cmake --build build`).
2. Copy `build/daemon/jarvisd` and `build/desktop/cindro-sidebar`
   to `~/.local/bin/`.
3. Install the icon to `~/.local/share/icons/hicolor/scalable/apps/cindro.svg`.
4. Install the launcher to `~/.local/share/applications/cindro.desktop`
   (with `__HOME__` replaced by your real home), then refresh the desktop and
   icon caches.
5. Install the daemon unit to `~/.config/systemd/user/jarvisd.service`.
6. Write `~/.config/sway/config.d/90-cindro.conf` with the `$mod+j` keybind.

Re-running the script is safe — it rebuilds and overwrites the installed files
in place.

> Make sure `~/.local/bin` is on your `PATH` if you want to launch the binaries
> by name from a shell. The launcher and keybind use absolute paths, so they
> work regardless.

## Running the daemon

```bash
systemctl --user enable --now jarvisd     # start now + at every login
systemctl --user status jarvisd           # check it's healthy
journalctl --user -u jarvisd -f           # follow its logs
```

The daemon serves the Contract A control WebSocket on
`ws://127.0.0.1:8795/control/ws` and auto-generates two `0600` tokens on first start
(E44.01): the admin token `~/.config/jarvis/admin/admin_token` (desktop and other
user clients) and the restricted engine token `~/.config/jarvis/control_token`
(computer-use engine, cindro-mcp). The first start after upgrading from a single-token
build rotates the old token — re-pair the Chrome extension. It runs under
`QT_QPA_PLATFORM=offscreen` (no GUI).

## KDE — pin Cindro to the taskbar

After installing, Cindro shows up in the KDE application launcher
(Kickoff / Application Menu):

1. Open the launcher and search for **Cindro**.
2. **Right-click** the Cindro entry.
3. Choose **Pin to Task Manager** (icons-only taskbar) or **Add to Panel ▸ Add
   Widgets** style **Pin to Task Manager** — the exact wording depends on your
   Plasma version. Either keeps the Cindro icon permanently on the taskbar so a
   single click launches the sidebar.

Clicking the icon launches `~/.local/bin/cindro-sidebar`, which anchors itself
to the right edge of the screen as a `wlr-layer-shell` surface (proven working
on KWin 6). `StartupWMClass=cindro-sidebar` ties the running window back to the
launcher entry so KDE shows it as the same task.

## How the keybind works

On **Sway**, the installer drops `~/.config/sway/config.d/90-cindro.conf`
containing:

```
bindsym $mod+j exec ~/.local/bin/cindro-sidebar --toggle
```

- `$mod+j` runs `cindro-sidebar --toggle`.
- First press launches the sidebar; subsequent presses show/hide the running
  instance (single-instance toggle).

For this to take effect, your main Sway config must include the `config.d`
directory (the installer never edits your main config):

```
include ~/.config/sway/config.d/*.conf
```

Then reload Sway:

```bash
swaymsg reload
```

The sidebar must run under the Wayland platform plugin
(`QT_QPA_PLATFORM=wayland`); set that in your Sway environment if it isn't
already (e.g. `exec_always export QT_QPA_PLATFORM=wayland`, as shown in the
reference `sway-cindro.conf`).
