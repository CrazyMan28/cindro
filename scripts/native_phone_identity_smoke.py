#!/usr/bin/env python3
"""Exercise Cindro extension provisioning against a real daemon and phone server."""

import argparse
import asyncio
import os
from pathlib import Path
import secrets
import shutil
import subprocess

from smoke_lib import Daemon, FAILS, control, find_jarvisd, free_port, ok


async def wait_for_directory(client, condition, timeout=20):
    deadline = asyncio.get_running_loop().time() + timeout
    while True:
        status = await client.call("phone.native.status")
        if condition(status):
            return status
        if asyncio.get_running_loop().time() >= deadline:
            raise RuntimeError(f"phone registry never converged: {status}")
        await asyncio.sleep(0.25)


async def smoke(daemon_binary, node, entrypoint):
    daemon = Daemon(daemon_binary, "cindro-native-phone-")
    env_file = Path(daemon.cfg) / "phone.env"
    values = {
        "SERVER_HOST": "127.0.0.1",
        "SERVER_PORT": str(free_port()),
        "DATABASE_URL": f"file:{Path(daemon.home) / 'phone.sqlite'}",
        "PRODUCTION_MODE": "true",
        "ADMIN_TOKEN": secrets.token_urlsafe(32),
        "DEVICE_TOKEN": secrets.token_urlsafe(32),
        "AGENT_TOKEN": secrets.token_urlsafe(32),
    }
    env_file.write_text("".join(f"{key}={value}\n" for key, value in values.items()))
    env_file.chmod(0o600)
    phone_env = {**daemon.env(), "AGENT_PHONE_ENV_FILE": str(env_file)}
    with (Path(daemon.home) / "phone.log").open("ab") as log:
        phone = subprocess.Popen([node, str(entrypoint)], cwd=daemon.home, env=phone_env,
                                 stdout=log, stderr=subprocess.STDOUT)
        try:
            daemon.start()
            await daemon.wait_ready()
            admin = await control(daemon)
            registry = await wait_for_directory(admin, lambda s: s.get("user_extension") == "100")
            ok(registry.get("reachable") and registry["bot_extensions"].get("exec") == "101",
               "native phone answers with the user and executive extensions")
            onboarding = await admin.call("onboarding.get")
            ok(onboarding.get("native_phone") == registry, "onboarding reports the live native extensions")
            status = await admin.call("phone.config", {"action": "get"})
            ok(status["twilio"]["configured"] is False, "the phone directory works without Twilio")

            first = (await admin.call("bots.hire", {"bot": {"name": "Forge"}}))["bot"]
            second = (await admin.call("bots.hire", {"bot": {"name": "Sage"}}))["bot"]
            bot_ids = (first["id"], second["id"])
            registry = await wait_for_directory(admin, lambda s: set(bot_ids) <= s.get("bot_extensions", {}).keys())
            assignments = registry["bot_extensions"]
            ok(len(set(assignments.values())) == 3 and "100" not in assignments.values(),
               "simultaneous roster changes get unique extensions")
            await admin.call("bots.identity.set", {"id": first["id"], "identity": {"name": "Forge renamed"}})
            await admin.call("bots.archive", {"id": second["id"]})
            archived = await admin.call("phone.native.status")
            ok(second["id"] not in archived["bot_extensions"], "archived bots leave the active phone directory")
            await admin.call("bots.restore", {"id": second["id"]})

            daemon.stop()
            phone.terminate()
            phone.wait(timeout=10)
            phone = subprocess.Popen([node, str(entrypoint)], cwd=daemon.home, env=phone_env,
                                     stdout=log, stderr=subprocess.STDOUT)
            daemon.start()
            await daemon.wait_ready()
            admin = await control(daemon)
            restarted = await wait_for_directory(admin, lambda s: set(bot_ids) <= s.get("bot_extensions", {}).keys())
            ok(restarted["bot_extensions"] == assignments, "extensions survive renaming, restoring and both processes restarting")
        except Exception:
            print(f"Daemon and phone logs are available in {daemon.home}")
            raise
        finally:
            daemon.stop()
            if phone.poll() is None:
                phone.terminate()
                phone.wait(timeout=10)
            daemon.log.close()
    shutil.rmtree(daemon.home)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd", required=True)
    parser.add_argument("--node", default=shutil.which("node"))
    parser.add_argument("--phone-server", type=Path, default=Path(__file__).resolve().parents[1] / "phone/server/dist/main.js")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary or not args.node or not args.phone_server.is_file():
        parser.error("a built jarvisd, Node.js and a built phone server are required")
    asyncio.run(smoke(os.path.abspath(binary), args.node, args.phone_server.resolve()))
    raise SystemExit(bool(FAILS))
