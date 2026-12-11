# Coding workers in Docker (Linux)

This runs the coding-workers loop without the real machines. It starts two containers:

- **`jarvisd`** is Core, with `JARVIS_ROLE=server`.
- **`provider`** is a stand-in laptop running `cindro-coding-provider`. It pairs with
  that Core on its first start, shares `/repos`, and then serves.

Both containers use one image, built from this checkout: jarvisd plus the
coding-workers package, Python, Node and git. The provider's own docs are in
[`coding-workers/README.md`](../../coding-workers/README.md). The design is in
[`docs/CODING_WORKERS.md`](../../docs/CODING_WORKERS.md).

| File | What it is |
|---|---|
| `Dockerfile.fedora` | Fedora 44, the laptop's distro, with the linux-ci.yml toolchain. This is the default. |
| `Dockerfile.ubuntu` | The same image on Ubuntu 26.04, for networks that can't reach the Fedora mirrors. |
| `compose.yml` | Core and the provider, paired automatically. |
| `entrypoint.sh` | The image's entry point. Modes: `jarvisd`, `provider`, `status`, or any command. |
| `core_link.py` | Pairs and approves the provider over Core's control socket, and runs `status`. |
| `provider-cli.sh` | Installed as `/usr/local/bin/cindro-coding-provider`. It switches to the fake CLIs when `FAKE_CLIS=1`. |
| `Dockerfile.windows`, `compose.windows-vm.yml`, `README.windows.md` | The Windows equivalents, documented separately. |

## Run

Run these from `infra/coding-workers/`:

```bash
docker compose up --build -d                                  # Fedora 44 image, fake CLIs
CW_DOCKERFILE=Dockerfile.ubuntu docker compose up --build -d  # Ubuntu image instead
docker compose logs -f provider
```

The first build compiles jarvisd, which takes a few minutes. The `JOBS` setting controls
the parallel compile jobs (default 2).

The provider runs these steps in order:

1. It waits for Core's admin token.
2. It calls `mcp.provider.pair_start` and runs `cindro-coding-provider pair` with the
   code and fingerprint it gets back.
3. It shares `/repos`. If `/repos` is empty, it first creates a `demo` git repo there.
4. It starts `serve`.
5. Once the provider is online, it calls `mcp.provider.approve` to pin the tool
   manifest.
6. It calls `grants.set_agent` to give the `exec` bot access to `device.<id>`.
7. It calls `devices.lend.set` with `provider_environments.coding=ask`.

This is the same flow as `scripts/device_provider_smoke.py`. The pairing persists in
the `provider-home` volume, so later starts skip steps 1 to 3.

To see what Core sees:

```bash
docker compose exec provider /opt/cindro/entrypoint.sh status --summary
docker compose exec provider /opt/cindro/entrypoint.sh status        # full mcp.studio.devices entry + coding.agents
docker compose exec provider cindro-coding-provider status
```

`status --summary` prints the device, whether its manifest is pinned, the `coding`
environment (`"type": "native"`), and each `coding_*` tool's state. A tool reads
`ready` once it's approved, granted and lent.

To start over, run `docker compose down -v`. This removes the volumes, so the next
start pairs again.

### Settings

Set these in the environment of `docker compose`:

| Setting | Default | Effect |
|---|---|---|
| `CW_DOCKERFILE` | `Dockerfile.fedora` | Which Dockerfile to build. Set it to `Dockerfile.ubuntu` for the Ubuntu image. |
| `CW_TAG` | `local` | The image tag, `cindro-coding-workers:$CW_TAG`. |
| `CINDRO_SRC` | `../..` | The build context: the repo root, or another checkout or worktree of it. |
| `FAKE_CLIS` | `1` | Use the fake `claude`, `codex` and `cursor-agent`. Set it to `0` for the real CLIs. |
| `NPM_CLIS` | empty | Bakes npm CLIs into the image, for example `"@anthropic-ai/claude-code @openai/codex"`. |
| `JOBS` | `2` | Parallel compile jobs for jarvisd. |
| `CINDRO_GRANT_AGENTS` | `exec` | Comma-separated bot ids that get the device grant. |
| `CODING_DEVICE_NAME` | `Docker coding worker` | The name Core shows for the provider. |
| `CINDRO_LOG` | `INFO` | The provider's log level. |

The provider sees these only when they're set on the host:

- `ANTHROPIC_API_KEY`
- `OPENAI_API_KEY`
- `CURSOR_API_KEY`

## Fake CLIs

`coding-workers/fakes/fake_cli.py` stands in for all three CLIs. It prints their real
stream formats, so you can exercise sessions, steps, permission prompts and results
without accounts.

You steer it with keywords in the task text:

- `PERMISSION`: asks for permission before it runs a command.
- `SLOW`: takes 1.5 s per step, so you can test Stop.
- `FAIL`: the turn ends with an error.

The fakes are always in the image at `/opt/cindro/fake-bin`. With `FAKE_CLIS=1`, the
provider finds them there and uses fake sign-ins kept in `~/fake-cli-home`, separate
from real ones.

## Real CLIs and sign-in

Start with `FAKE_CLIS=0 docker compose up -d`, then install and sign in inside the
provider container. The `provider-home` volume keeps both across restarts.

```bash
docker compose exec provider cindro-coding-provider install claude_code   # npm --prefix ~/.local
docker compose exec provider cindro-coding-provider install codex
docker compose exec provider cindro-coding-provider install cursor        # vendor installer (curl)
docker compose exec -it provider cindro-coding-provider login claude_code # no display: runs here
docker compose exec provider cindro-coding-provider agents
```

`login` has no terminal window to open in the container, so it runs the CLI's own
sign-in in your `exec` terminal. Follow the URL it prints.

You can sign in with API keys instead:

```bash
ANTHROPIC_API_KEY=... OPENAI_API_KEY=... FAKE_CLIS=0 docker compose up -d
```

To bake the CLIs into the image instead of installing them at run time:

```bash
FAKE_CLIS=0 NPM_CLIS="@anthropic-ai/claude-code @openai/codex" docker compose up --build -d
```

## Debug

- Logs:
  - `docker compose logs -f jarvisd provider`
  - The provider runs with `CINDRO_LOG=DEBUG` set on the host.
  - Core's own log is in `/home/cindro/.local/share/jarvis/` in the `jarvisd` container.
- Shell: `docker compose exec provider bash`.
  - The provider and Core share a network namespace, so `127.0.0.1:8795` (control)
    and `:8796` (device) are Core from either container.
- Control RPCs: use `/opt/cindro/coding-venv/bin/python3` with the `Control` class in
  `/opt/cindro/core_link.py`. The admin token is `/core-config/admin/admin_token`, and
  the venv has `websockets`.
- Sessions: each session's git worktree (branch `cindro/<job>`) and the session
  records are under `~/.local/state/cindro-coding` in the provider container.
- Provider code:
  - It's installed from `coding-workers/` at build time. Run
    `docker compose build` again after you change it.
  - To try a change without rebuilding, mount the checkout and point the venv at it:
    `docker compose run -v "$PWD/../../coding-workers:/src/coding-workers" provider bash`,
    then `/opt/cindro/coding-venv/bin/pip install -e /src/coding-workers`.
- Core code: the jarvisd layer rebuilds only when `core/` or `daemon/` change.
  `CINDRO_SRC=/path/to/other/worktree` builds another checkout.
- Networks with a proxy: give `docker build` the proxy as build args
  (`HTTP_PROXY`/`HTTPS_PROXY`). Docker Hub images come from `mirror.gcr.io`.
