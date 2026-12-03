#!/usr/bin/env python3
"""Exercise the extracted AppImage using Cindro Core's server launch environment."""

import asyncio
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from contextlib import AsyncExitStack, suppress
from pathlib import Path

import websockets
from nacl.signing import SigningKey

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from remote_client_smoke import client_connect
from smoke_lib import Daemon, control, free_port, pair_device, wait_for


# Use the distro's real Node for the turn so it exercises the same loader as
# the npm Codex launcher. Only the model's response is synthetic.
CODEX = """#!/usr/bin/env node
const fs = require("node:fs");
const { spawn, spawnSync } = require("node:child_process");
const readline = require("node:readline");
const args = process.argv.slice(2);
if (process.env.LD_LIBRARY_PATH !== process.env.CINDRO_TEST_HOST_LIBS) {
    console.error("Unexpected child LD_LIBRARY_PATH:", process.env.LD_LIBRARY_PATH);
    process.exit(1);
}
if (args.includes("app-server")) {
    // Keep real npm Codex startup, initialization and account queries. Only
    // the known smoke turn's model response is synthetic, as in exec below.
    const child = spawn(process.env.CINDRO_TEST_CODEX, args,
                        { stdio: ["pipe", "pipe", "inherit"] });
    const send = item => process.stdout.write(JSON.stringify(item) + "\\n");
    readline.createInterface({ input: child.stdout }).on("line", line =>
        process.stdout.write(line + "\\n"));
    readline.createInterface({ input: process.stdin }).on("line", line => {
        const item = JSON.parse(line);
        const { id, method, params = {} } = item;
        if (method === "thread/start" || method === "thread/resume") {
            send({ id, result: { thread: { id: params.threadId || "appimage-test" } } });
        } else if (method === "turn/start") {
            const text = (params.input || []).filter(input => input.type === "text")
                .map(input => input.text).join("\\n");
            if (!Array.isArray(params.environments) || params.environments.length !== 0 ||
                    !text.includes("Packaged server probe")) {
                send({ id, error: { code: -32602,
                    message: "Fixture requires the MCP-only environment and packaged probe input" } });
                return;
            }
            const threadId = params.threadId;
            const turn = { id: "fixture-turn", status: "inProgress" };
            send({ id, result: { turn } });
            send({ method: "turn/started", params: { threadId, turn } });
            send({ method: "item/completed", params: { threadId, item: {
                id: "reply", type: "agentMessage", text: "Host Node ran the Codex turn"
            } } });
            send({ method: "turn/completed", params: { threadId, turn: { ...turn, status: "completed" } } });
        } else {
            child.stdin.write(line + "\\n");
        }
    }).on("close", () => child.stdin.end());
    child.on("error", error => { console.error(error.message); process.exit(1); });
    child.on("close", code => process.exit(code ?? 1));
    process.on("exit", () => child.kill());
} else if (args[0] !== "exec") {
    const result = spawnSync(process.env.CINDRO_TEST_CODEX, args, { stdio: "inherit" });
    process.exit(result.status ?? 1);
} else {
    if (!fs.readFileSync(0, "utf8").includes("Packaged server probe"))
        process.exit(2);
    console.log(JSON.stringify({type: "thread.started", thread_id: "appimage-test"}));
    console.log(JSON.stringify({type: "item.completed", item: {
        id: "reply", type: "agent_message", text: "Host Node ran the Codex turn"
    }}));
    console.log(JSON.stringify({type: "turn.completed", usage: {input_tokens: 1, output_tokens: 1}}));
}
"""


def selftest(image, home):
    home.mkdir()
    temporary = home / "tmp"
    temporary.mkdir()
    with subprocess.Popen(
        [image, "--selftest"], start_new_session=True,
        env={**os.environ, "HOME": str(home), "XDG_CONFIG_HOME": str(home / ".config"),
             "XDG_DATA_HOME": str(home / ".local/share"), "JARVIS_CONFIG_DIR": str(home / "cfg"),
             "JARVIS_DATA_DIR": str(home / "data"), "APPIMAGE_EXTRACT_AND_RUN": "1",
             "QT_QPA_PLATFORM": "offscreen", "TMPDIR": str(temporary),
             "CINDRO_ISOLATED_DESKTOP": "1"},
    ) as proc:
        try:
            assert proc.wait(timeout=120) == 0, f"AppImage selftest exit {proc.returncode}"
        finally:
            # Stop only the AppRun session we started, including its background services.
            with suppress(ProcessLookupError):
                os.killpg(proc.pid, signal.SIGKILL)


def check_packaged_engine(app):
    # A working daemon alone does not prove that Core upgrades refresh the
    # security guard, sandbox helper, migration tool and system units.
    runtime = app / "usr/share/cindro/runtime"
    subprocess.run([sys.executable, str(runtime / "packaging/core-runtime.py"),
                    "verify", str(runtime)], check=True)
    for target in ("linux-amd64", "linux-arm64", "darwin-amd64", "darwin-arm64", "windows-amd64.exe", "windows-386.exe"):
        agent = app / "usr/bin/outpost/agent-bin" / f"outpost-agent-{target}"
        assert agent.is_file() and agent.stat().st_size > 100_000, f"Missing packaged Outpost peer: {target}"
    sandbox = app / "usr/bin/cindro-desktop-sandbox"
    assert sandbox.is_file() and os.access(sandbox, os.X_OK), "Missing executable personal-desktop sandbox helper"
    engine = app / "usr/bin/engine/jarvis-engine/jarvis-engine"
    assets = engine.parent / "_internal/extension"
    for asset in ("manifest.json", "managed.js", "sw.js", "content.js", "visual.js", "page_tools.js"):
        assert (assets / asset).is_file(), f"Missing packaged browser asset: {asset}"
    assert (engine.parent / "_internal/computer_use_mcp/office_uno_worker.py").is_file(), "Missing system PyUNO worker source"
    with tempfile.TemporaryDirectory(prefix="cindro-packaged-engine-") as temporary:
        root = Path(temporary)
        port = free_port()
        env = {
            **os.environ, "HOME": str(root), "COMPUTER_USE_PORT": str(port),
            "COMPUTER_USE_BEARER": "fixture-desktop-bearer", "JARVIS_AGENT_SESSION": "packaged-engine-test",
            "JARVIS_AGENT_RUNTIME_DIR": str(root), "CU_CONFIG_DIR": str(root / "engine-config"),
            "JARVIS_DATA_DIR": str(root / "state"),
            "CINDRO_ISOLATED_DESKTOP": "1",
        }
        env.pop("PYTHONPATH", None)
        with (root / "engine.log").open("w+") as log, subprocess.Popen(
            [engine], env=env, stdout=log, stderr=log
        ) as proc:
            try:
                url = f"http://127.0.0.1:{port}"
                deadline = time.monotonic() + 25
                while True:
                    try:
                        with urllib.request.urlopen(url + "/health", timeout=1) as response:
                            assert json.load(response)["service"] == "computer-use-mcp"
                        break
                    except OSError:
                        if proc.poll() is not None or time.monotonic() >= deadline:
                            log.seek(0)
                            raise RuntimeError("Packaged engine unavailable: " + log.read()) from None
                        time.sleep(0.2)
                try:
                    urllib.request.urlopen(url + "/ready", timeout=3)
                    raise AssertionError("Unauthenticated packaged agent readiness")
                except urllib.error.HTTPError as error:
                    assert error.code == 401
                request = urllib.request.Request(url + "/ready", headers={"Authorization": "Bearer fixture-desktop-bearer"})
                with urllib.request.urlopen(request, timeout=3) as response:
                    assert json.load(response)["ready"]
                assert not (root / ".computer-use/config.yaml").exists()
            finally:
                proc.terminate()
                try:
                    proc.wait(timeout=12)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
    check_packaged_engine_workers(engine)
    print("PASS packaged agent engine uses its private endpoint and ships the Chromium bridge", flush=True)


def check_packaged_engine_workers(engine):
    with tempfile.TemporaryDirectory(prefix="cindro-packaged-workers-") as temporary:
        root = Path(temporary)
        pidfile = root / "widget_supervisor.pid"
        env = {**os.environ, "HOME": str(root), "XDG_DATA_HOME": str(root / "data"),
               "JARVIS_WIDGET_SUPERVISOR_PID": str(pidfile),
               "JARVIS_WIDGET_JOBS": str(root / "jobs"),
               "JARVIS_WIDGET_VIEWERS": str(root / "viewers"),
               "CINDRO_ISOLATED_DESKTOP": "1"}
        env.pop("PYTHONPATH", None)
        def run_worker(*args):
            with subprocess.Popen([engine, *args], env=env, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, text=True, start_new_session=True) as proc:
                try:
                    stdout, stderr = proc.communicate(timeout=25)
                    return subprocess.CompletedProcess(proc.args, proc.returncode, stdout, stderr)
                finally:
                    with suppress(ProcessLookupError):
                        os.killpg(proc.pid, signal.SIGKILL)
                    proc.wait()

        result = run_worker("-m", "computer_use_mcp.bg_jobs", "--help")
        assert result.returncode == 0 and "--job" in result.stdout, result.stderr
        rejected = run_worker("-m", "http.server")
        assert rejected.returncode != 0 and "Unsupported frozen engine worker" in rejected.stderr
        with (root / "worker.log").open("w+") as log, subprocess.Popen(
            [engine, "-m", "computer_use_mcp.live_widgets", "--supervise"],
            env=env, stdout=log, stderr=log, start_new_session=True,
        ) as proc:
            try:
                deadline = time.monotonic() + 25
                while not pidfile.is_file():
                    if proc.poll() is not None or time.monotonic() >= deadline:
                        log.seek(0)
                        raise RuntimeError("Packaged widget supervisor unavailable: " + log.read())
                    time.sleep(0.1)
                worker = int(pidfile.read_text())
                assert os.getpgid(worker) == proc.pid, "Supervisor escaped its owning process group"
                os.kill(worker, signal.SIGTERM)
                assert proc.wait(timeout=12) == 0
                assert not pidfile.exists(), "Supervisor did not clean its own pidfile"
            finally:
                with suppress(ProcessLookupError):
                    os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()
    print("PASS frozen background and widget workers dispatch without starting another HTTP engine", flush=True)


def check_packaged_outpost(app):
    binary = app / "usr/bin/outpost/outpost-mcp/outpost-mcp"
    assert binary.is_file() and os.access(binary, os.X_OK), "Missing packaged Outpost hub"
    with tempfile.TemporaryDirectory(prefix="cindro-packaged-outpost-") as temporary:
        root = Path(temporary)
        port = free_port()
        env = {**os.environ, "HOME": str(root), "OUTPOST_CONFIG_DIR": str(root / "config"),
               "OUTPOST_MCP_HOST": "127.0.0.1", "OUTPOST_MCP_PORT": str(port),
               "OUTPOST_ADVERTISE_HOST": "127.0.0.1", "OUTPOST_MCP_TOKEN": "package-engine-fixture",
               "OUTPOST_AGENT_BIN_DIR": str(app / "usr/bin/outpost/agent-bin")}
        env.pop("PYTHONPATH", None)
        with (root / "outpost.log").open("w+") as log, subprocess.Popen(
                [binary], env=env, stdout=log, stderr=log) as proc:
            try:
                url = f"http://127.0.0.1:{port}"
                deadline = time.monotonic() + 25
                while True:
                    try:
                        with urllib.request.urlopen(url + "/health", timeout=1) as response:
                            assert json.load(response)["service"] == "outpost-mcp"
                        break
                    except OSError:
                        if proc.poll() is not None or time.monotonic() >= deadline:
                            log.seek(0)
                            raise RuntimeError("Packaged Outpost unavailable: " + log.read()) from None
                        time.sleep(0.2)
                request = urllib.request.Request(url + "/api/pair/start", data=b"{}",
                    headers={"Content-Type": "application/json", "Authorization": "Bearer package-engine-fixture"})
                try:
                    urllib.request.urlopen(request, timeout=3)
                    raise AssertionError("Packaged model-facing Outpost token granted enrollment authority")
                except urllib.error.HTTPError as error:
                    assert error.code == 401
                operator = (root / "config/admin/outpost_operator_token").read_text().strip()
                request = urllib.request.Request(url + "/api/fleet", headers={"Authorization": "Bearer " + operator})
                with urllib.request.urlopen(request, timeout=3) as response:
                    assert response.status == 200
            finally:
                proc.terminate()
                try:
                    proc.wait(timeout=12)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
    print("PASS packaged Outpost starts with separate operator authority and cannot enroll through the engine token", flush=True)


async def server_checks(app, host_libs, codex, expected_version):
    daemon = Daemon(str(app / "usr/bin/jarvisd"), "appimage-server-", fake_codex=CODEX,
                    extra_env={"JARVIS_ROLE": "server", "LD_LIBRARY_PATH": f"{app}/usr/lib:{host_libs}",
                               "QT_FORCE_STDERR_LOGGING": "1",
                               "QT_LOGGING_RULES": "qt.sql.qsqlquery.warning=true",
                               "CINDRO_TEST_HOST_LIBS": str(host_libs), "CINDRO_TEST_CODEX": str(codex)})
    daemon.extra_env.update(JARVIS_CONFIG_DIR=daemon.cfg, JARVIS_DATA_DIR=str(Path(daemon.home, "data")))
    bridge = asyncio.get_running_loop().create_future()

    async def phone_bridge(ws):
        assert json.loads(await ws.recv())["type"] == "auth"
        bridge.set_result(ws)
        await ws.wait_closed()

    try:
        async with websockets.serve(phone_bridge, "127.0.0.1", 0) as srv:
            port = srv.sockets[0].getsockname()[1]
            Path(daemon.cfg, "phone.env").write_text(f"DEVICE_TOKEN=test-phone-token\nSERVER_PORT={port}\n")
            daemon.start()
            await daemon.wait_ready()
            startup = Path(daemon.home, "jarvisd.log").read_text().lower()
            assert "database not open" not in startup and "database is not open" not in startup

            async with AsyncExitStack() as sockets:
                ctl = await control(daemon)
                sockets.push_async_callback(ctl.close)
                status = await ctl.call("status.get")
                assert status.get("version") == expected_version, status
                expected_sha = os.environ.get("CINDRO_TEST_EXPECTED_GIT_SHA")
                if expected_sha:
                    assert status.get("git_sha") == expected_sha, status
                print(f"PASS packaged Core reports the AppImage release version and source {status.get('git_sha')}", flush=True)
                schedules = await ctl.call("schedule.list")
                assert {row["kind"] for row in schedules["schedules"]} == {"briefing", "recap", "prep"}, schedules
                print("PASS bundled SQLite is available and briefing schedules are seeded at startup", flush=True)

                # Query the real npm-installed Codex app-server without a login or network call.
                status = await ctl.call("auth.chatgpt.status", timeout=15)
                assert status.get("signed_in") is False, status
                print("PASS packaged jarvisd launched the real npm Codex app-server", flush=True)

                pair = await ctl.call("devices.pair_start", {"role": "client"})
                remote, _ = await client_connect(daemon.device_url(), SigningKey.generate(), pair["code"])
                sockets.push_async_callback(remote.close)
                phone, *_ = await pair_device(daemon, ctl, "test-phone")
                sockets.push_async_callback(phone.close)
                await check_phone_events(ctl, remote, phone, await asyncio.wait_for(bridge, 5))
                await check_codex_turn(remote)
    except Exception:
        print(Path(daemon.home, "jarvisd.log").read_text(), file=sys.stderr)
        raise
    finally:
        daemon.stop()
        daemon.log.close()
        shutil.rmtree(daemon.home)


async def check_phone_events(ctl, remote, phone, bridge):
    method = "phone.event.subscribe"
    result = await ctl.call(method, {"on": True})
    assert result.get("subscribed") is True and result.get("bridge_connected") is True, result

    def received(client, call_id):
        return [event for event in client.events if event.get("event") == "phone.event"
                and event.get("data", {}).get("call_id") == call_id]

    for call_id, on in (("subscribed", True), ("unsubscribed", False), ("resubscribed", True)):
        result = await remote.call(method, {"on": on})
        assert result.get("subscribed") is on and result.get("bridge_connected") is True, result
        await bridge.send(json.dumps({"type": "incoming_call", "call_id": call_id}))
        assert await wait_for(lambda: received(ctl, call_id) and received(phone, call_id), 5)
        # The ping reply follows any call event queued for this socket.
        assert (await remote.call("ping")).get("pong") is True
        assert len(received(remote, call_id)) == int(on), received(remote, call_id)
    assert (await phone.call(method)).get("subscribed") is True
    print("PASS remote desktop phone events arrive once and honor unsubscribe", flush=True)


async def check_codex_turn(remote):
    session = await remote.call("session.create", {"profile": "coder", "brain": "codex"})
    sid = session["session_id"]
    await remote.call("session.subscribe", {"session_ids": [sid], "mode": "replace"})
    result = await remote.call("session.send", {"session_id": sid, "text": "Packaged server probe"})
    assert result.get("accepted") is True, result
    assert await wait_for(lambda: any(item["ev"]["kind"] == "final"
                                     for item in remote.session_events(sid)), 15)
    events = [item["ev"] for item in remote.session_events(sid)]
    assert any(ev["kind"] == "message" and ev.get("text") == "Host Node ran the Codex turn"
               for ev in events), events
    assert not any(ev["kind"] == "error" for ev in events), events
    print("PASS a remote session completed the host Node fixture turn with clean library paths and no local provider environment", flush=True)


def main(image, codex):
    with tempfile.TemporaryDirectory(prefix="cindro-smoke-") as tmp:
        work = Path(tmp)
        selftest(image, work / "desktop-home")
        subprocess.run([image, "--appimage-extract"], cwd=work, stdout=subprocess.DEVNULL,
                       check=True, timeout=120)
        app = work / "app"
        app.symlink_to("squashfs-root", target_is_directory=True)
        host_libs = work / "host-libs"
        host_libs.mkdir()
        check_packaged_engine(app)
        check_packaged_outpost(app)
        expected_version = image.name.removeprefix("Cindro-").removesuffix("-x86_64.AppImage")
        asyncio.run(server_checks(app, host_libs, codex, expected_version))


if __name__ == "__main__":
    main(*(Path(arg).resolve(strict=True) for arg in sys.argv[1:]))
