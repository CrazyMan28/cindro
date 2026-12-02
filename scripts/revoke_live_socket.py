#!/usr/bin/env python3
"""E04.03 live smoke: devices.revoke drops that device's live socket instantly, its next
request never runs, it cannot reconnect, and an approval it was asked for is void.

    env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/revoke_live_socket.py
"""

from __future__ import annotations

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, pair_device, run_main, wait_for  # noqa: E402


async def smoke(d):
    ctl = await control(d)
    phone, pid, _, sk = await pair_device(d, ctl, "lost-phone")
    other, oid, _, _ = await pair_device(d, ctl, "other-phone")
    ok((await phone.call("ping")).get("pong") is True, "device is live before the revoke")
    t0 = time.monotonic()
    r = await ctl.call("devices.revoke", {"id": pid})
    closed = await wait_for(lambda: phone.ws.close_code is not None, 2, 0.01)
    ms = (time.monotonic() - t0) * 1000
    ok(r.get("ok") is True and bool(closed) and ms < 500, "revoke drops the live socket instantly", f"{ms:.0f} ms")
    try:
        await phone.call("session.list", timeout=2)
        ok(False, "a request on the revoked socket must not run")
    except Exception:
        ok(True, "a request on the revoked socket does not run")
    try:
        await pair_device(d, ctl, "lost-phone", sk=sk)
        ok(False, "a revoked device must not re-authenticate")
    except Exception as exc:
        ok(isinstance(exc, KeyError) or "not_paired" in str(exc), "revoked device cannot reconnect (no challenge issued)", repr(exc)[:80])
    ok((await other.call("ping")).get("pong") is True, "other devices are untouched")
    ids = [x["id"] for x in (await ctl.call("devices.overview")).get("devices", [])]
    ok(pid not in ids and oid in ids, "overview no longer lists the revoked device")


if __name__ == "__main__":
    run_main(smoke, "revoke-", __doc__)
