# Coding workers on Windows: container and VM

Two ways to run the Windows side of [coding workers](../../docs/CODING_WORKERS.md)
(Claude Code, Codex and Cursor as Cindro job workers) without a physical Windows laptop:

| File | What it runs | Where it runs |
|---|---|---|
| `Dockerfile.windows` | The coding provider only (`cindro-coding-provider`, the `coding` environment) with Python 3.12, Node LTS and Git for Windows | A **Windows** Docker host in Windows-containers mode |
| `compose.windows-vm.yml` | A full Windows 11 VM ([dockur/windows](https://github.com/dockur/windows)) for debugging the whole Windows edition: engine, device provider with its `coding` environment, desktop app | A **Linux** host with `/dev/kvm` |

> Neither was run where these files were written: that machine had no Windows
> Docker host and no `/dev/kvm`. `docker compose -f compose.windows-vm.yml config`
> validates and the Dockerfile passes `docker build --check` (with a Linux base
> swapped in for the lint). Expect to adjust version pins on the first real build.

Both connect to Core the same way any computer does, so start by getting a pairing
code from Core.

## Pointing them at a Core

You need three things from Core:

1. **The device URL**: `ws://<core-host>:8796/device/ws`. Port 8796 is the
   `DeviceServer`, which listens on the tailnet, so `<core-host>` is the Core's
   Tailscale name or IP (for example `ws://cindro-core:8796/device/ws`). Use a
   LAN IP when Core runs on the same network. Use `host.docker.internal` when Core
   runs on the Docker host itself (Docker Desktop resolves it; the VM compose
   file adds it too).
2. **A pairing code and fingerprint**: in Cindro, go to **Settings → Devices →
   Pair a computer**. Core shows a one-time code and its 64-hex identity fingerprint.
   The same pair comes from the `mcp.provider.pair_start` RPC.
3. **A Core with coding workers.** An older Core ignores coding events and does
   not offer CLI jobs.

From inside a container or VM, check that you can reach Core with
`Test-NetConnection <core-host> -Port 8796` before you pair.

## A. Windows container (`Dockerfile.windows`)

Requirements: Windows 10/11 Pro or Windows Server with Docker set to **Windows
containers**. The `servercore` tag must match the host kernel: `ltsc2022` is the
default, and `--build-arg WINDOWS_VERSION=ltsc2025` is for Server 2025 and recent
Windows 11. On a mismatch, run with `--isolation=hyperv`.

Build from the repository root of a fresh clone. There is no `.dockerignore`,
so any local `build/` tree would go into the build context:

```powershell
docker build -f infra\coding-workers\Dockerfile.windows -t cindro-coding-windows .
# variants:
docker build -f infra\coding-workers\Dockerfile.windows --build-arg FAKE_CLIS=1 -t cindro-coding-windows:fakes .
docker build -f infra\coding-workers\Dockerfile.windows --build-arg INSTALL_CLIS=1 -t cindro-coding-windows:real .
```

| Build arg | Effect |
|---|---|
| `FAKE_CLIS=1` | Puts the fake `claude` / `codex` / `cursor-agent` (`coding-workers/fakes`, `.cmd` + `.py` shims) first on `PATH`. Use it to exercise the whole loop without accounts. |
| `INSTALL_CLIS=1` | `npm install -g @anthropic-ai/claude-code @openai/codex` into the image. Cursor uses its vendor installer instead; run `coding_install` from Cindro or install it in a running container. |
| `ENGINE_TESTS=1` | Also installs `windows/engine/requirements-windows.txt`, so the Windows engine tests can run on real Windows. |
| `PYTHON_VERSION`, `NODE_VERSION`, `GIT_VERSION` | Bump these to current releases. |

The pairing key and config go in `C:\cindro\config`. Sessions and git worktrees go
in `C:\cindro\state`. Keep both in named volumes so a new container stays paired.
Mount the projects the agents may work in under `C:\work`:

```powershell
$v = '-v', 'cindro-coding-config:C:\cindro\config', '-v', 'cindro-coding-state:C:\cindro\state', '-v', 'C:\src\shop:C:\work\shop'

# 1. pair (one time)
docker run --rm @v cindro-coding-windows pair --url ws://cindro-core:8796/device/ws --code 123456 --fingerprint <64-hex> --name "Windows container"
# 2. share folders the agents may work in (each one is re-checked on every call)
docker run --rm @v cindro-coding-windows folders add C:\work\shop
# 3. serve (keep it running)
docker run -d --name cindro-coding @v cindro-coding-windows
docker logs -f cindro-coding
```

`status`, `sharing on|off` and `install <agent>` work the same way
(`docker run --rm @v cindro-coding-windows status`).

**Signing the CLIs in.** Sign-in always happens in the CLI's own login, never
through Cindro. Pick one of these:

- **API keys in the environment:** pass `-e ANTHROPIC_API_KEY=…` (or
  `CLAUDE_CODE_OAUTH_TOKEN`), `-e OPENAI_API_KEY=…` and `-e CURSOR_API_KEY=…` to
  `docker run`.
- **Interactive login:** run
  `docker run -it --rm @v --entrypoint cmd cindro-coding-windows`, then `claude`
  followed by `/login`, `codex login` or `cursor-agent login`. These keep their
  tokens under the container user's profile, so mount a volume at
  `C:\Users\ContainerAdministrator` if they need to survive the container.

**Tests on real Windows** (fakes need no accounts):

```powershell
docker run --rm --entrypoint python cindro-coding-windows -m pytest C:\src\coding-workers\tests -q
# with --build-arg ENGINE_TESTS=1:
docker run --rm -w C:\src\windows\engine --entrypoint python cindro-coding-windows -m pytest tests\test_coding_environment_windows.py -q
```

The container runs as `ContainerAdministrator`, which is normal for servercore.
It has no desktop session, so it serves only `coding`. For the Windows edition's
desktop, Chrome, Office and terminal environments, use the VM.

## B. Windows VM on a Linux host (`compose.windows-vm.yml`)

Requirements: a Linux host (not a container) with KVM, so `ls /dev/kvm` must work,
plus about 8 GB of free RAM and 100 GB of disk.

```bash
docker compose -f infra/coding-workers/compose.windows-vm.yml up -d
xdg-open http://localhost:8006       # watch the unattended install, then use the desktop
```

You can tune it with environment variables: `WINDOWS_VM_VERSION` (default `11`),
`WINDOWS_VM_RAM` (`8G`), `WINDOWS_VM_CPUS` (`4`), `WINDOWS_VM_DISK` (`96G`),
`WINDOWS_VM_USER` and `WINDOWS_VM_PASSWORD` (both default to `cindro`, a local
test account; ports are bound to `127.0.0.1` only) and `WINDOWS_VM_STORAGE`. The
disk persists in `~/.local/share/cindro-windows-vm/`, outside the repository.
Delete that folder to start over.
RDP is available at `localhost:3389` once Windows is installed.

The repository is shared **read-only** into the VM as `\\host.lan\Data` (the
**Shared** shortcut on the desktop). Copy what you need onto `C:`.

Inside the VM (PowerShell):

```powershell
winget install -e --id Python.Python.3.12; winget install -e --id OpenJS.NodeJS.LTS; winget install -e --id Git.Git
robocopy \\host.lan\Data C:\src\cindro /E /XD build .git node_modules .venv
```

Then choose one of these:

- **Release build:** install `Cindro-Setup.exe` from a release (or from
  `windows\dist` of a CI build), connect it to Core, and in **This computer**
  choose folders and share. Turn coding on with
  `"C:\Program Files\Cindro\engine\jarvis-engine.exe" --device-provider --enable-coding C:\src\shop`.
  Then re-save sharing in **This computer** so Core registers the new `coding`
  catalog. The re-save also sets the coding folders to the folders chosen there,
  so include `C:\src\shop` in them. `--disable-coding` withdraws coding again. The engine also accepts
  `"coding": true|false` in the sharing settings the app saves, with at least one
  shared folder, for when **This computer** has a coding switch.
- **From source (debugging the provider):**

  ```powershell
  cd C:\src\cindro\windows\engine
  py -3.12 -m venv .venv; .\.venv\Scripts\pip install -r requirements-windows.txt pytest
  .\.venv\Scripts\pip install -e ..\..\computer-use --no-deps
  .\.venv\Scripts\python -m pytest tests -q          # includes test_coding_environment_windows.py
  ```

To reach a Core that runs on the Linux host, use `host.docker.internal` (added to
the container's hosts file; if the VM's DNS does not resolve it, use the host's
LAN or Tailscale IP). A Core on the tailnet needs Tailscale inside the VM, or the
host's tailnet IP if the host routes it.

## Where things live (Windows edition)

| What | Path |
|---|---|
| Provider config, `lend_coding` / `coding_directories` | `%LOCALAPPDATA%\Cindro\device-provider\provider.json` |
| Coding sessions and git worktrees (engine provider) | `%LOCALAPPDATA%\Cindro\device-provider\coding\` |
| Coding sessions (standalone `cindro-coding-provider`) | `%LOCALAPPDATA%\Cindro\coding\` (or `CINDRO_CODING_STATE`) |
| Provider log | `%LOCALAPPDATA%\Cindro\device-provider\provider.log` |
