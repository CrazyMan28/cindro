# Outpost — Remote Machine Pairing & Control

Outpost pairs a remote Windows/Linux/macOS machine with Cindro using a
one-line install command; once paired, Cindro can run shell commands and
grab screenshots on that machine by name. It replaces the old SSH tab's
allow-list + exec console with a dial-out WebSocket relay, so there's no
inbound firewall/NAT change needed on the target and pairing survives the
target roaming networks.

## Fleet enrollment

Pairing registers the machine’s connection. Fleet enrollment gives it a purpose,
trust domain, labels, fleet groups and approved directories. A paired-only
machine is omitted from the agent’s fleet listing and refuses agent exec and
screenshot calls. The host operator can still manage the paired connection.

Outpost generates a separate operator bearer in
`$OUTPOST_CONFIG_DIR/admin/outpost_operator_token`. The configuration directory
defaults to `~/.config/jarvis`. Use the operator bearer in the `Authorization`
header to `PUT /api/fleet/<machine-id>` with
`purpose`, `domain`, `labels`, `groups` and `approved_dirs`. Obtain the exact
machine ID from the operator’s paired-machine list. Eligible groups are `ci`,
`dev`, `school`, `business`, `lab` and `production`. Each approved directory is
an absolute path for the machine’s OS. The regular Outpost bearer can read the
enrolled list at `GET /api/fleet`. `DELETE /api/fleet/<machine-id>` with the
operator credential revokes enrollment while retaining the pairing. The operator
also uses this bearer for the paired-machine REST API. Existing MCP clients keep
their current bearer, which only grants the agent surface.

## Laptop desktop availability

The Outpost relay currently negotiates shell execution and physical screen
capture. A connected client or saved lending preference does not provide a
remote GUI backend. Core reports isolated laptop desktop and real-screen
control tasks as unavailable when the requested laptop is online. These tasks
need an exact remote desktop binding before they can run. An offline laptop or
a different dual-boot OS can still leave the work queued.
Explicit shell tasks remain separate from GUI tasks. The laptop preference
also needs an exact Outpost connection binding before queued shell work can
run. The existing fleet call keeps its explicitly selected machine binding.

Fleet calls bind to the enrolled machine ID, trust domain, groups, and live
Outpost socket generation. Reconnecting, re-pairing or changing local
permissions retires the previous connection and in-flight results. Core
requires a separate approval for each model-requested physical screenshot.
The operator console uses its own user-authenticated path and both paths
require the laptop's local screenshot opt-in. An Outpost screenshot is a
physical display capture from the agent's interactive login and has no input
control.
The approved image is available once on an identical call from the same
authorized task and live connection. Core keeps the pixels in a bounded
memory cache for up to one minute. The durable approval records text status.

Explicitly approved legacy shell operations run as the local Outpost agent
account. That authority is separate from the isolation and takeover controls
required for a laptop GUI session. The shell relay does not provide either
laptop desktop mode.

[#585](https://github.com/CrazyMan28/cindro/issues/585) still needs device-bound
Fedora and Windows desktop/browser endpoints, signed operation dispatch,
per-task capability discovery, and visible local takeover with a stop control.
[#571](https://github.com/CrazyMan28/cindro/issues/571) still needs the Windows
Sandbox v2 or child-session backend to connect to Core's remote execution
contract and demonstrate the busy-queue and no-physical-screen-fallback
paths on Windows.

The relay's live Linux smoke ran a real Go agent and FastAPI server against a
disposable Debian X11 display. It verified a 640×480 PNG, local opt-in changes,
connection generation changes, stale-scope rejection, and cancellation after
both HTTP disconnect and local permission revocation. The measured local
revocation interrupted the request in 0.36 seconds. Separate tests exercised
concurrent captures. The [Core fleet smoke](../scripts/outpost_fleet_gateway_smoke.py)
now checks that bots retain fleet inventory access while shell and capture remain
available only to the operator on Core. Signed bot execution uses the paired
[device provider](DEVICE_PROVIDERS.md) protocol.
Windows amd64 and 386 test binaries cross-compiled. Physical Windows and
Fedora execution remain to be verified.

## Bringing up outpost-mcp

Outpost is a standalone MCP service, `outpost-mcp` (port `8798`), that owns
pairing, the per-machine token registry, and the WebSocket relay to paired
agents.

### 1. Build the agent binaries

The Go `outpost-agent` binary is what runs ON the paired machine. It must be
cross-compiled into `outpost-mcp/agent-bin/` before pairing can complete —
`/agent/download/...` returns `404 {"error": "agent_binary_unavailable"}`
until this has been run at least once. `packaging/install.sh` (Linux) and
`windows/scripts/build.ps1` (Windows) both do this automatically when a Go
toolchain is present — a from-source dev checkout not run through either of
those needs it done manually:

```bash
cd outpost-agent
./build.sh
```

This produces `outpost-agent-{linux,darwin}-{amd64,arm64}` and
`outpost-agent-windows-{amd64,386}.exe` in `../outpost-mcp/agent-bin/`
(`CGO_ENABLED=0`, fully static, no runtime dependency on the target).
Re-run `build.sh` whenever `outpost-agent`'s Go source changes.

### 2. Start outpost-mcp

**Linux:** `packaging/install.sh` installs outpost-mcp into its own venv
(`~/.local/share/jarvis/outpost-venv`, symlinked to `~/.local/bin/outpost-mcp`)
and drops the systemd `--user` unit (`packaging/outpost-mcp.service`) into
`~/.config/systemd/user/`, same as `jarvisd.service` — installed but **not**
auto-started, so enable it once:

```bash
systemctl --user daemon-reload
systemctl --user enable --now outpost-mcp
```

Or run it directly from source for development:

```bash
cd outpost-mcp
uv run outpost-mcp
```

**Windows:** bundled and started automatically — `windows/scripts/build.ps1`
freezes it with PyInstaller (`windows/outpost/run_outpost_mcp.py`) and
`jarvis-launch.vbs`/`jarvis-start.cmd` launch it alongside the engine and
daemon on every app start (there's no systemd on Windows, so this launcher is
the only thing that ever starts it). No separate step needed.

On first start it auto-generates an inbound bearer token at
`~/.config/jarvis/outpost_mcp_token` (0600) and prints its path. The
service binds `0.0.0.0:8798` by default (the token is the gate — same
tailnet model as `jarvis-mcp`); `/health` and the one-shot `/pair/*` /
`/agent/download/*` routes are the only endpoints that don't require it.

### 3. Register it as an MCP endpoint

For a Claude Code / Codex session (including a Workflow's fired session,
see below) to call the `outpost_*` tools, outpost-mcp has to be registered
as an available MCP server for that session:

```bash
cd outpost-mcp
./client-setup.sh            # print the ~/.claude.json / ~/.codex/config.toml snippets
./client-setup.sh --apply    # patch both files directly
```

This points the client at `http://<advertise-host>:8798/mcp` with the
bearer read from `outpost_mcp_token`. Without this step the `outpost_*`
tools simply don't exist for that session — there's no fallback or
degraded mode, the tool calls fail as unknown tools.

## Pairing a machine

From a user's perspective, pairing has three steps regardless of which
front end kicks it off:

1. **Start pairing** — click "Pair a machine" on the web dashboard's
   Outpost page, use the `/outpost` popup in the legacy TUI, or call the
   `outpost_pair_start` MCP tool directly. This returns a one-shot,
   **10-minute** bootstrap plus two ready-to-paste one-liners:
   - Linux/macOS: `curl -fsSL http://<host>:8798/pair/<bootstrap_id>/sh | bash`
   - Windows (PowerShell): `irm http://<host>:8798/pair/<bootstrap_id>/ps1 -OutFile ...; & ...`
     (deliberately `irm ... -OutFile` + `&`, never `iwr | iex` — a straight
     pipe-to-`iex` can't self-elevate).
2. **Run the matching one-liner on the target machine.** It downloads the
   right `outpost-agent` binary for that OS/arch, POSTs back to redeem the
   bootstrap, and installs itself to start on its own: a `systemd --user`
   unit on Linux/macOS, or a Scheduled Task running in the **interactive**
   session on Windows (`-LogonType Interactive -RunLevel Highest` — a
   session-0 service would only ever see a blank desktop for screenshots).
3. **The machine registers itself** — the install script's POST to
   `/pair/<id>/complete` creates the machine's registry row and hands back
   its token; the agent then dials `outpost-mcp` over WebSocket and shows
   up as `online`. Poll `outpost_pair_status(bootstrap_id)` (or watch the
   web page, which polls automatically) — status moves
   `pending` → `paired` (or `expired` if the 10 minutes lapse first).

Once paired, the machine appears in the native operator's paired-machine list.
Enroll it before it appears in an agent's `outpost_list_machines` or accepts an
agent exec or screenshot call.

**Re-pairing an already-paired machine is supported and is the upgrade
path** — just run a fresh one-liner on it. The install script stages the
new binary to a temp file and atomically swaps it (a live agent locks the
installed path — the old in-place download failed with
`curl: (23)`/ETXTBSY), stops the previous agent (exact-cmdline `pkill
-xf`, never substring `-f`), and starts the new one in the foreground.
Server-side, `/pair/complete` **replaces** any existing same-name registry
row (and drops its live socket) instead of appending a duplicate that
would shadow the new machine in by-name lookups forever. The replacement has a
new ID and starts without fleet enrollment. On Windows the
download is staged *before* the old agent is touched, so a failed download
leaves the old, working agent running rather than an agentless machine.

## Installing capabilities onto a paired machine

`outpost.install_workload` is the first instance of a general pattern:
deploying a whole capability (config, secrets, binaries, a systemd service)
onto a paired machine rather than just running one-off commands on it. It's
built entirely FROM `outpost.exec` — no new agent-side protocol, no new
message type on the WebSocket relay; `ControlServer::writeRemoteFile` writes
files via base64-over-exec (sidesteps shell-quoting the payload entirely,
whatever it is) and the install flow is just a sequence of those plus a
`systemctl enable --now`. See `docs/PROXMOX_WORKLOAD_MANAGER.md` for the
first consumer of this pattern — which as of 2026-07-09
also drives VM scouting, per-VM `JARVIS.md` profiles, agent interview
questions, ask-the-agent tasks, and Pinged watch rules through the same
Outpost page (scout progress, question cards, and rule management all
render per selected machine on desktop/web/TUI).

`outpost.install_dashboard {machine}` is the second consumer: it deploys the
[Cindro Proxmox Dashboard](PROXMOX_DASHBOARD.md) — a full AI-powered replacement
for the Proxmox web UI, served on the host — onto a machine that already has the
workload manager installed.

## MCP tools

| Tool | Signature | Notes |
|---|---|---|
| `outpost_list_machines` | `() -> {machines: [{id, name, os, transport, status, last_seen}]}` | Public rows only — never includes the token hash. |
| `outpost_pair_start` | `(name="", os_hint="") -> {pairing_code, bootstrap_id, expires_at, install_cmd_linux, install_cmd_windows}` | One-shot, 10-minute TTL. |
| `outpost_pair_status` | `(bootstrap_id) -> {status}` (+`machine_id` once paired) | `status` is one of `pending \| paired \| expired \| unknown`. |
| `outpost_exec` | `(machine, cmd, timeout=30.0, shell="auto") -> {ok, exit_code, output, error}` | `shell="auto"` runs PowerShell on Windows, `sh -c` elsewhere. Full trust — no allow-list. |
| `outpost_screenshot` | `(machine) -> {ok, image_base64, width, height, captured_at, error}` | PNG, base64-encoded. |
| `outpost_revoke` | `(machine) -> {ok, revoked}` | Drops the live WS connection and deletes the machine's row/token. |

`machine` accepts either the machine's `name` or its `id` everywhere.

## Security model

- **One-shot, 10-minute pairing codes.** A `bootstrap_id` can be redeemed
  exactly once at `/pair/<id>/complete`; a second attempt (or one after the
  10-minute TTL) is rejected.
- **Per-machine tokens are hashed at rest.** Each paired machine gets its
  own `secrets.token_urlsafe(32)` bearer, returned to it exactly once at
  pairing time; only its SHA-256 hash is persisted in
  `~/.config/jarvis/outpost_machines.json` (0600). Losing that file doesn't
  leak usable tokens. Updated agents send the token in the authorization
  header. The relay removes legacy WebSocket query parameters from its logs.
- **Pairing grants nothing (M1, E04.04).** The agent and relay both require
  a local opt-in. Set `"allow_exec": true` for shell execution or
  `"allow_screenshot": true` for physical screen capture in
  `~/.config/outpost-agent/agent.json` (`%APPDATA%\outpost-agent\agent.json`
  on Windows). `"deny_screenshot": true` takes precedence. A screenshot needs
  an interactive Windows session with PowerShell, Wayland with a compatible
  `grim` capture protocol, or X11 with `scrot` or ImageMagick `import`.
  Wayland does not fall back to XWayland's root window. Existing installations
  must upgrade their agent and opt in again to enable physical screenshots.
  The Proxmox host that runs `install_workload` is
  given the grant explicitly at install time:
  `OUTPOST_ALLOW_EXEC=1 curl -fsSL …/pair/<id>/sh | bash`. Which commands may
  run is then the policy engine's decision (M2, E08/E24) — not full trust.
- **The pairing code is checked (E04.06).** The install script asks for the
  6-digit code shown in Cindro (or reads `OUTPOST_PAIR_CODE`); the install URL
  alone cannot pair a machine, and 5 wrong codes burn the bootstrap.
- **Tailnet or TLS only (E04.06).** `/pair/*` and `/agent/download/*` are served
  only to tailnet (100.64.0.0/10, fd7a:115c:a1e0::/48) or loopback peers, or over
  https (`tailscale serve`; set `OUTPOST_ADVERTISE_URL=https://…ts.net` so the
  one-liners use it). `X-Forwarded-Proto` is not trusted.
- **Heartbeat (E04.02).** The agent pings every 20 s with exponential reconnect
  backoff (1 s → 60 s); three missed pings mark the machine offline and drop
  its socket. The current agent reloads its local configuration at one-second
  intervals and renegotiates capabilities on the same running process.
  The relay invalidates pending calls when their socket goes away and sends
  an operation cancel when the HTTP caller disconnects. The current agent
  cancels active Linux process groups and Windows jobs. Legacy agents do not
  support operation cancellation. A permitted shell can already have made
  external changes before cancellation, and Linux process groups do not
  contain deliberately detached programs.
- **Windows agent runs unelevated.** The Scheduled Task uses `RunLevel Limited`
  unless `OUTPOST_ELEVATED=1` is set when installing.
- **Output is capped.** `outpost-agent`'s exec path buffers stdout+stderr
  into a bounded buffer capped at **256 KB** (`maxOutputBytes` in
  `outpost-agent/exec.go`); anything captured beyond the cap is discarded
  and the returned `output` has a trailing marker,
  `...[output truncated, <N> bytes total]`, so callers can tell truncation
  happened and see how much was cut.
- **Channel scoping.** `outpost.*` is explicitly out of scope for the
  phone/device channel — it's reachable from desktop, web, and TUI only.
  A phone-paired device attempting `outpost.*` gets back
  `channel_not_allowed`, even though the same verbs are dispatched for the
  desktop control channel (the daemon's `isOpsMethod()` matches
  `outpost.*` for both channels; the phone channel explicitly rejects it at
  the channel boundary in `DeviceServer::dispatchAuthed`). This narrows the
  blast radius for a feature that can execute on other machines.

## Troubleshooting

If pairing or exec isn't working:

1. **Confirm outpost-mcp is actually running:**
   ```bash
   curl http://127.0.0.1:8798/health
   ```
   Expect `{"status": "ok", "service": "outpost-mcp", ...}`. If this fails,
   start the service (see "Bringing up outpost-mcp" above). On Linux this
   usually means the systemd unit was never enabled (`systemctl --user status
   outpost-mcp`). On Windows, check Task Manager for `outpost-mcp.exe` — if
   it's absent, the installer's outpost-mcp bundling step was skipped (a
   resilient, non-fatal step in `build.ps1` — check that build's log for
   "outpost-mcp bundling skipped").
2. **Confirm the agent binaries exist:**
   ```bash
   ls outpost-mcp/agent-bin/
   ```
   If empty, `/agent/download/...` will 404 and every install one-liner
   will fail partway through. Run `cd outpost-agent && ./build.sh`.
3. **Check the daemon can reach outpost-mcp.** The daemon proxies
   `outpost.*` verbs to outpost-mcp's loopback REST API on `127.0.0.1:8798`;
   if that port isn't listening, daemon calls fail with
   `outpost_unreachable`.
4. **A paired machine shows `offline`** means its agent isn't currently
   holding a WebSocket to outpost-mcp — check the agent's systemd unit
   (`systemctl --user status outpost-agent`) or Scheduled Task on that
   machine.

### Fleet routing

A bot needs an explicit grant for an enrolled fleet group. Set the grant with
the existing `grants.set_agent` control method, using the bot's stable ID as
`agent` and a group such as `fleet:dev`, `fleet:ci` or `fleet:production`.
The existing grant modes are `y` (allow), `a` (requires approval for operations),
and `n` (deny). A production machine requires the production grant even when
it also has a development label or group. Trust-domain rules still apply.

The session tool `fleet__route` selects a compatible machine using the requested
capability, an optional required machine ID or affinity, and recent Outpost
health and headroom. It only returns a destination. A required machine never
falls back to another device. An awake machine that sends load and memory
measurements is ranked ahead of an otherwise equivalent machine with unknown
headroom. Operators can test a bot's grants with `fleet.route`, supplying its
`bot_id`.
