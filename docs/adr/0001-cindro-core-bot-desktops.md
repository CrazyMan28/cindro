# ADR 0001: Bot desktops on cindro-core are headless nested Sway with KDE apps inside

- **Status:** accepted (E03.04). Footprint numbers still owed by the E00.11 per-bot desktop footprint spike.
- **Date:** 2026-11-29
- **Builds on:** [DECISIONS.md](../redesign/DECISIONS.md) E00.02 (Fedora with KDE for the cindro-core VM; every
  bot gets its own desktop), E00.11 (R710 budget: 4 vCPU, 6 max; CPU is the constraint; 2–3 desktops awake),
  E00.04 (no AVX on the R710), CINDRO_PLAN.md direction 036.

## Context

Every bot on cindro-core needs its own desktop so bots never share a pointer, keyboard, clipboard or window
stack. The server is a VM on a Dell R710: no GPU, no AVX, 4 vCPU (6 at most) for everything. Nobody is logged in
at the VM console; the services run as the unprivileged `cindro` system user from systemd system units.

jarvisd already knows how to make such a desktop: `core/src/AgentDesktop.cpp` spawns one nested **headless Sway**
per session (`WLR_BACKENDS=headless`, `WLR_RENDERER=pixman`, `WLR_LIBINPUT_NO_DEVICES=1`, private
`XDG_RUNTIME_DIR`) plus a per-session computer-use engine bound to it, and the engine already drives it
(`computer-use/computer_use_mcp/session.py`, `input.py`, `screen.py` via grim). The laptop's real-screen path uses
the KWin multi-seat fork, which is a different problem (driving a screen a human is also using).

Options considered for the per-bot compositor:

| Option | For | Against |
|---|---|---|
| **A. Headless nested Sway per bot** (wlroots headless backend, pixman) | Already implemented and tested in jarvisd + the engine; tiny (one process, software rendering, no GPU or seat); starts in well under a second; one config file; runs with no logind session | Not Plasma: no KDE panel, KRunner or Plasma widgets inside a bot desktop |
| B. `kwin_wayland --virtual` per bot | Real KDE window manager, Breeze decorations | Much heavier per instance (KWin + its effects, scripting, kded pieces); on 4 vCPU without a GPU this costs a bot or two of headroom; the engine has no driver for a nested KWin yet; the multi-seat fork is for the laptop |
| C. One Plasma session with a virtual output per bot | One compositor | Bots share one seat and clipboard again: the problem this ADR exists to avoid |
| D. Xvfb/Xvnc + an X11 WM | Very light | X11 only; the engine, screenshots and input paths are all Wayland; KDE 6 apps are Wayland-first |

## Decision

1. **A bot desktop is a headless nested Sway** (option A), exactly the environment `AgentDesktop` already uses:
   `WLR_BACKENDS=headless`, `WLR_RENDERER=pixman`, one private runtime dir per desktop (0700), a fixed
   `HEADLESS-1` output (1280x800 default), no bar, no idle, no lock. Config:
   `packaging/cindro-core/sway-headless.conf`.
2. **"KDE pieces" = KDE applications and frameworks, not a Plasma session.** The VM image installs Dolphin,
   Konsole, Kate, Okular, Gwenview, Ark, the Breeze Qt style and icons, `kde-cli-tools`, plus Chromium, foot,
   grim/slurp, wl-clipboard, xdg-desktop-portal-wlr and Xwayland. They run inside each bot's Sway as ordinary
   Wayland clients (`QT_QPA_PLATFORM=wayland`, Breeze style), so a bot gets the KDE file manager, terminal and
   editor the user knows, at the cost of a Qt app, not a Plasma shell.
3. **The VM console boots to `multi-user.target`.** Fedora KDE's Plasma login screen is not started by default
   (it would idle on a CPU-bound box); `--with-plasma-session` keeps `graphical.target` for a human at the
   Proxmox console.
4. **Who starts desktops:** jarvisd keeps spawning per-session desktops as today (`AgentDesktop`), now under
   the `cindro` system user with `XDG_RUNTIME_DIR=/run/cindro` (`RuntimeDirectory=` in
   `cindro-jarvisd.service`, because a system service has no logind `/run/user/<uid>`). For long-lived per-bot
   desktops (E23: keyed by bot id instead of session) the template unit `cindro-desktop@<bot>.service` runs
   `cindro-headless-desktop start <bot>` with `CPUQuota=100%`, `CPUWeight=50`, `MemoryHigh=1536M`, so one busy
   desktop can never take more than one of the 4 cores and jarvisd always wins contention.
5. **Proof at install time:** the installer's `desktop-stack` step runs `cindro-headless-desktop selftest` as the
   `cindro` user: it starts a desktop, waits for `HEADLESS-1`, takes a grim screenshot and stops it. The step's
   check re-runs that self-test, so a broken graphical stack shows up on every re-run, not just the first.

## Consequences

- No new compositor code: E23's per-bot desktops generalise `AgentDesktop` from session ids to bot ids.
- Streaming to clients keeps using grim frames from the nested output (low-fps thumbnails, capped live view).
- Screen waits and Tesseract OCR use that same compositor's capture path. OCR keeps a bounded cache keyed
  by image content, size and language. Window capture returns the visible compositor region, including
  occlusion by other windows. OCR clicks recheck the authorized point and focused window before input.
- The isolated compositor and its engines share a private session D-Bus socket in the owner runtime.
  The app and engine activate AT-SPI on the desktop's separate accessibility bus. Core signs semantic
  actions over the exact application window and control. Models use scoped browser and native input tools
  for browser and terminal windows. Protected accessibility fields withhold their values and actions.
- Bots do not get Plasma features (KRunner, Plasma widgets, KDE Connect). If a bot ever needs a real Plasma
  shell, option B can be added per bot later behind the same `cindro-desktop@` unit name.
- Footprint is not measured yet. Defaults (2–3 awake desktops, `MemoryHigh=1536M` each, 12 GiB VM RAM) are
  placeholders until the **E00.11 per-bot desktop footprint spike** measures idle and active RAM/CPU per desktop
  plus its CDP browser on the R710 itself. See docs/CINDRO_CORE_INSTALL.md "Sizing".

## Verification

- `packaging/tests/test_cindro_core.py::test_headless_desktop_*` (fake sway): the helper's start/wait/screenshot
  logic and its failure path.
- In a fedora:44 container (no systemd, no GPU) the real installer installed the package set and the real
  `cindro-headless-desktop selftest --app konsole` started headless Sway as the `cindro` user, mapped a Konsole
  window and returned a PNG screenshot (see the E03 notes in AGENTS.md for the exact output).
- `scripts/linux_desktop_observation_smoke.py --separate-namespace` tests a real Sway desktop and GTK app
  through the signed engine MCP endpoint. It verifies Tesseract results, image coordinates, semantic control
  effects, stale-target rejection, human takeover and window discovery across two private runtimes. The
  harness exercises separate compositor and engine namespaces using disposable signing keys. Core policy
  and installed resource enforcement are covered by their own acceptance checks.
- Not yet proven: the same inside the real cindro-core VM on the R710 under systemd (see the R710 steps in
  docs/CINDRO_CORE_INSTALL.md).
