# cindro-coding-workers

Runs Claude Code, Codex and Cursor on your laptop as Cindro job workers. You ask
Cindro for a coding task and the talker starts one of these CLIs on the laptop, in a
folder you shared, in its own git worktree. Cindro then shows its progress, permission
prompts and result like any other job. The design is in
[`docs/CODING_WORKERS.md`](../docs/CODING_WORKERS.md).

The package does two jobs:

- **Linux (Fedora KDE):** `cindro-coding-provider` is a small device provider that pairs
  with cindro-core and serves only the `coding` environment.
- **Windows:** the Windows engine loads the same `CodingEnvironment` into its own
  provider, so you don't run a separate process (see [Windows](#windows)).

The CLIs use your own sign-ins on the laptop. Cindro never sees those credentials.

## Install (Fedora)

`packaging/install.sh` installs everything without sudo:

- a venv at `~/.local/share/jarvis/coding-venv`
- `~/.local/bin/cindro-coding-provider`
- the systemd user unit `cindro-coding-provider.service`

It enables and restarts the unit only when the laptop is already paired. Before pairing
there is nothing to serve, so the unit is not started. Re-running `install.sh` is safe.

To install only this package by hand:

```bash
. packaging/coding-provider-install.sh
coding_provider_venv "$PWD" ~/.local/share/jarvis/coding-venv
ln -sf ~/.local/share/jarvis/coding-venv/bin/cindro-coding-provider ~/.local/bin/
```

Most installers put the CLIs in `~/.local/bin` (`npm --prefix ~/.local`, the Claude and
Cursor installers) or in `~/.npm-global/bin`. The provider searches both even when
`PATH` doesn't include them.

Fedora packages for the CLIs' prerequisites: `sudo dnf install nodejs nodejs-npm git`.
You need Node only for the npm installs. Cursor and the Claude installer work without it.

## Pair

In Cindro, open **Settings → Devices → Pair a computer**. It shows a code and a
fingerprint (from `mcp.provider.pair_start`). Pair with them:

```bash
cindro-coding-provider pair --url ws://cindro-core:8796/device/ws --code CODE --fingerprint FP [--name "Victus laptop"]
```

Then approve the new provider in Core (**Tool Studio → Devices**). This pins its tool
list. Next, grant it to the bots that may use it and allow its `coding` environment
under the device's lending settings. `infra/coding-workers/core_link.py` shows the same
steps as RPCs.

## Folders

Coding sessions only run inside folders you share. A repo can be a shared folder or any
folder inside one.

On Linux, Cindro desktop's **Settings → Devices → Coding agents → Coding on this laptop**
does the same (share or remove folders, turn coding on or off) by running the commands
below. On Windows, the folders come from the Windows sharing settings.

```bash
cindro-coding-provider folders add ~/src
cindro-coding-provider folders list
cindro-coding-provider folders remove ~/src/secret-project
```

## Sharing

You can turn coding on this laptop off and on without unpairing. When it's off, every
coding tool reports unavailable to Core and running sessions are refused new work:

```bash
cindro-coding-provider sharing off
cindro-coding-provider sharing on
```

Each change bumps the permission revision. Core then re-checks every later call
against the new state.

## Agents, install and sign-in

The desktop Settings page (**Devices → Coding agents**) runs these commands with
QProcess. You can also run them yourself.

```bash
cindro-coding-provider agents            # table: installed / version / signed in / install method
cindro-coding-provider agents --json     # {"agents": [{"agent","label","installed","version","signed_in","install"}]}
cindro-coding-provider install claude_code
cindro-coding-provider login claude_code
```

You can write agent ids as `claude_code`, `codex` or `cursor`. `claude` and
`cursor-agent` also work.

**`install <agent>`** uses npm when it's available
(`npm install -g --prefix ~/.local <package>`, no sudo). Without npm it falls back to
the vendor installer: `curl -fsSL https://claude.ai/install.sh | bash` for Claude, and
the cursor.com installer for Cursor. Codex needs npm.

The command prints one progress line per step on stdout, and the installer's own output
goes to stderr:

```
[1/2] Installing Claude Code: npm install -g --prefix /home/me/.local @anthropic-ai/claude-code
[2/2] Checking that Claude Code runs
Done: Claude Code 2.1.345 is installed. Sign in with: cindro-coding-provider login claude_code
```

| Exit code | Meaning |
|---|---|
| 0 | Installed. |
| 1 | A step failed, or the CLI still isn't found afterwards. The last line is `Failed: ...`. |
| 2 | No way to install it here (for example, Codex without npm). |

With `--json`, each line is a JSON object instead: `{"state": "running", "step": n, "steps": m, ...}`, and
the last line has `"state": "done"` or `"state": "failed"`.

**`login <agent>`** opens the CLI's own sign-in in a new terminal (Konsole,
GNOME Terminal, kgx, xterm or foot): `claude /login`, `codex login` or
`cursor-agent login`. Use `--here` to run the sign-in in the current terminal instead.
That's also the default when there's no display and stdin is a terminal, for example
over SSH or in `docker compose exec`.

| Exit code | Meaning |
|---|---|
| 0 | The sign-in opened. |
| 1 | No terminal app was found. The command to run is printed. |
| 2 | The CLI isn't installed. |

The sign-in check is a heuristic. It looks for the Claude credentials file
(`~/.claude/.credentials.json`), Codex's `auth.json`, Cursor's CLI config, or
`ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `CURSOR_API_KEY`. When it can't tell,
`signed_in` is `null`.

## Status

```bash
cindro-coding-provider status            # paired?, sharing, folders, sessions, agents table
cindro-coding-provider status --json     # the same as JSON, for the apps
```

## Serve

```bash
systemctl --user enable --now cindro-coding-provider     # after pairing
journalctl --user -u cindro-coding-provider -f
cindro-coding-provider serve                             # or in the foreground
```

`serve` keeps one connection to Core open and reconnects by itself. If the laptop isn't
paired, it exits with code 2, and the unit doesn't restart on that code.

Stopping the service stops running CLI sessions. You can resume them later, because
their session ids are kept under `~/.local/state/cindro-coding`.

Two environment variables change where the provider keeps its files:

- `CINDRO_CODING_CONFIG`: pairing key, folders and sharing. Default
  `~/.config/cindro-coding`.
- `CINDRO_CODING_STATE`: sessions and journal. Default `~/.local/state/cindro-coding`.

`CINDRO_LOG=DEBUG` turns on verbose logs.

## Windows

You don't run `cindro-coding-provider serve` on Windows. The Windows engine adds
`CodingEnvironment` to its own device provider, so the laptop pairs once through the
Windows app.

The `install`, `login` and `agents` commands work the same on Windows:

- npm installs per user, without `--prefix`.
- The vendor installers run through PowerShell.
- `login` opens a new console window.
- npm `.cmd` shims are resolved to `node <script>`, so no CLI runs through `cmd.exe`.

Config and state live in `%APPDATA%\Cindro\coding` and `%LOCALAPPDATA%\Cindro\coding`.

Claude Code keeps its token in the Windows credential store, so `signed_in` can read
`null` (unknown) there.

## Debugging without a laptop

[`infra/coding-workers/`](../infra/coding-workers/) runs a Core and a provider paired to
it in Docker, with fake CLIs or real ones.

The fake CLIs in [`fakes/`](fakes/) print the real stream formats:

```bash
python3 fakes/install_fakes.py /tmp/fake-bin && export CINDRO_CODING_PATH=/tmp/fake-bin
```

## Tests

```bash
cd coding-workers && env -u PYTHONPATH python3 -m pytest tests -q
env -u PYTHONPATH python3 -m pytest packaging/tests/test_coding_provider_install.py -q   # from the repo root
```
