"""Contract C provider client. Device capabilities stay behind Core's MCP gateway."""
from __future__ import annotations

import asyncio
import base64
import contextlib
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
import hashlib
import json
import logging
import os
from pathlib import Path
import random
import sqlite3
import time
from typing import Protocol
from urllib.parse import urlsplit

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
from websockets.asyncio.client import connect

from .action_canon import action_hash

_LOG = logging.getLogger(__name__)
_MAX_FRAME = 2 * 1024 * 1024
_MAX_QUEUED_EVENTS = 512
_EVENT_INTERVAL = 0.025  # at most 40 events a second; Core accepts 50
class OperationUncertain(RuntimeError):
    """An adapter could not verify the outcome of a dispatched operation."""


class OperationRefused(PermissionError):
    """A known refusal with fixed public copy, never an arbitrary exception string."""
    MESSAGES = {
        "local_consent_denied": "Local desktop or browser consent was not approved on the Windows computer.",
        "local_consent_expired": "The signed request expired before local consent could be requested.",
        "local_desktop_unavailable": "Windows desktop lending is unavailable or the interactive desktop is locked.",
        "local_control_unavailable": "This task has no active local desktop or browser control lease.",
        "local_user_active": "The person is using the Windows computer right now, so control was not taken.",
    }

    def __init__(self, code: str):
        super().__init__(self.MESSAGES[code])
        self.code = code

    def public_error(self) -> dict:
        return {"code": self.code, "message": self.MESSAGES[self.code]}


Progress = Callable[[dict], Awaitable[None]]


class Provider(Protocol):
    """An adapter owns OS checks, exact arguments and cancellation semantics."""

    async def report(self) -> dict: ...

    async def invoke(self, authorization: dict, progress: Progress) -> dict: ...

    async def cancel(self, authorization: dict) -> bool:
        """Return True only if the adapter verified that the operation stopped."""
        ...

    # Optional (protocol 1.1, when Core's accepted frame lists "events"):
    #   attach(emit) is called once per connection; emit(dict) may be called from
    #   any thread and sends {"type": "event", "event": ...} to Core.
    #   detach() is called when the connection ends.


def _b64(value: bytes) -> str:
    return base64.b64encode(value).decode("ascii")


def _decode(value: str) -> bytes:
    return base64.b64decode(value, validate=True)


def _fingerprint(public_key: bytes) -> str:
    return hashlib.sha256(public_key).hexdigest()[:16]


@dataclass(frozen=True)
class Identity:
    private_key: Ed25519PrivateKey
    core_fingerprint: str
    device_id: str = ""


class Channel:
    def __init__(self, transcript: bytes, shared: bytes):
        def derive(direction: bytes) -> ChaCha20Poly1305:
            return ChaCha20Poly1305(hashlib.sha256(b"cindro-provider-" + direction + b"-v1" + transcript + shared).digest())

        self._send = derive(b"device-to-core")
        self._receive = derive(b"core-to-device")
        self._sent = 0
        self._received = 0

    def seal(self, frame: dict) -> str:
        value = json.dumps(frame, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        if len(value) > _MAX_FRAME:
            raise ValueError("provider frame is too large")
        self._sent += 1
        return json.dumps({"sealed": _b64(self._send.encrypt(self._sent.to_bytes(12, "big"), value, None))})

    def open(self, frame: str) -> dict:
        envelope = json.loads(frame)
        if not isinstance(envelope, dict) or envelope.keys() != {"sealed"}:
            raise ValueError("invalid provider envelope")
        sequence = self._received + 1
        body = self._receive.decrypt(sequence.to_bytes(12, "big"), _decode(envelope["sealed"]), None)
        if len(body) > _MAX_FRAME:
            raise ValueError("provider frame is too large")
        self._received = sequence
        message = json.loads(body)
        if not isinstance(message, dict):
            raise ValueError("invalid provider message")
        return message


async def authenticate(ws, identity: Identity, *, enrollment: dict | None = None, rotation_code: str | None = None,
                       verify_only: bool = False):
    public = identity.private_key.public_key().public_bytes_raw()
    ephemeral = X25519PrivateKey.generate()
    public_ephemeral = ephemeral.public_key().public_bytes_raw()
    nonce = os.urandom(32)
    hello = {"provider_protocol": 1, "device_pubkey": _b64(public), "pair": enrollment is not None,
             "client_nonce": _b64(nonce), "ephemeral": _b64(public_ephemeral)}
    binding = b""
    if verify_only and (not identity.device_id or enrollment is not None or rotation_code is not None):
        raise ValueError("Verify the current key against a previously enrolled device ID")
    if identity.device_id and enrollment is None:
        hello["device_id"] = identity.device_id
        mode = b"rotate" if rotation_code is not None else b"verify" if verify_only else b"reconnect"
        binding = b"\0" + mode + b"\0" + identity.device_id.encode("ascii")
    if rotation_code is not None:
        if not binding or enrollment is not None:
            raise ValueError("Use the enrolled device ID to rotate credentials")
        hello["rotate"] = True
    if verify_only:
        hello["verify"] = True
    await ws.send(json.dumps(hello))
    answer = json.loads(await asyncio.wait_for(ws.recv(), 10))
    core_key = _decode(answer["server_pk"])
    core_ephemeral = _decode(answer["ephemeral"])
    challenge = _decode(answer["challenge"])
    if len(challenge) != 32 or hashlib.sha256(core_key).hexdigest() != identity.core_fingerprint:
        raise ValueError("Core does not match the enrolled fingerprint")
    transcript = nonce + challenge + public_ephemeral + core_ephemeral
    core = Ed25519PublicKey.from_public_bytes(core_key)
    core.verify(_decode(answer["server_sig"]), b"cindro-provider-core-v1" + public + transcript + binding)
    channel = Channel(transcript, ephemeral.exchange(X25519PublicKey.from_public_bytes(core_ephemeral)))
    signature = identity.private_key.sign(b"cindro-provider-device-v1" + public + transcript + binding)
    proof = enrollment or {}
    if rotation_code is not None:
        proof = {"pair_code": rotation_code}
    await ws.send(channel.seal({**proof, "sig": _b64(signature)}))
    accepted = channel.open(await asyncio.wait_for(ws.recv(), 10))
    expected = "rotated" if rotation_code is not None else "verified" if verify_only else "accepted"
    if (accepted.get("type") != expected or
            accepted.get("device_id") != (identity.device_id or _fingerprint(public))):
        raise ValueError("Core did not accept this provider")
    return channel, core, accepted


def _socket(url: str):
    parsed = urlsplit(url)
    if (parsed.scheme not in {"ws", "wss"} or parsed.path != "/device/ws" or not parsed.hostname or
            parsed.username or parsed.password or parsed.query or parsed.fragment):
        raise ValueError("Use the Core /device/ws URL without credentials or query parameters")
    return connect(url, max_size=3 * 1024 * 1024, open_timeout=10, proxy=None)


async def enroll(url: str, identity: Identity, enrollment: dict) -> str:
    async with _socket(url) as ws:
        _, _, accepted = await authenticate(ws, identity, enrollment=enrollment)
        return accepted["device_id"]


async def rotate_identity(url: str, identity: Identity, code: str) -> None:
    async with _socket(url) as ws:
        await authenticate(ws, identity, rotation_code=code)


async def verify_identity(url: str, identity: Identity) -> None:
    async with _socket(url) as ws:
        await authenticate(ws, identity, verify_only=True)


def _tool_hash(descriptor: dict) -> str:
    return action_hash({key: value for key, value in descriptor.items() if key != "available"})


def _manifest_hash(report: dict) -> str:
    return action_hash({"provider": report["provider"], "environments": {
        env["id"]: {"type": env["type"], "tools": {t["name"]: _tool_hash(t) for t in env["tools"]}}
        for env in report["environments"]
    }})


class ExecutionJournal:
    """Commit a start record before the first possible side effect."""

    def __init__(self, path: Path):
        self._db = sqlite3.connect(path)
        self._db.execute("PRAGMA synchronous = FULL")
        self._db.execute("CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, status TEXT NOT NULL, "
                         "created_at INTEGER NOT NULL, digest TEXT NOT NULL, generation TEXT NOT NULL)")

    def close(self) -> None:
        self._db.close()

    def start(self, operation_id: str, digest: str, generation: str) -> bool:
        with self._db:
            cursor = self._db.execute("INSERT OR IGNORE INTO operations VALUES (?, 'started', ?, ?, ?)",
                                      (operation_id, int(time.time()), digest, generation))
        return cursor.rowcount == 1

    def receipts(self) -> list[dict]:
        rows = self._db.execute("SELECT id, digest, generation, status FROM operations "
                                "WHERE status IN ('completed', 'failed', 'canceled') ORDER BY created_at DESC LIMIT 64")
        keys = ("operation_id", "digest", "generation", "status")
        return [dict(zip(keys, row, strict=True)) for row in rows]

    def finish(self, operation_id: str, status: str) -> None:
        with self._db:
            self._db.execute("UPDATE operations SET status = ? WHERE id = ?", (status, operation_id))


@dataclass
class Operation:
    digest: str
    authorization: dict
    task: asyncio.Task | None = None
    canceled: bool = False


def _verified_invocation(frame: dict, core: Ed25519PublicKey, accepted: dict, report: dict) -> tuple[dict, str]:
    payload = _decode(frame["payload"])
    if len(payload) > 96 * 1024:
        raise ValueError("invocation is too large")
    core.verify(_decode(frame["signature"]), b"cindro-provider-invoke-v1" + payload)
    request = json.loads(payload)
    now = int(time.time() * 1000)
    if (request["type"] != "invoke" or request["device_id"] != accepted["device_id"] or
            request["generation"] != accepted["generation"] or not request["bot_id"] or not request["session_id"] or
            request["issued"] > now + 10000 or request["expires"] <= now or
            not 0 < request["expires"] - request["issued"] <= 30000):
        raise ValueError("invalid invocation binding or expiry")
    authorization = request["authorization"]
    arguments = authorization["args"]
    environment = next((env for env in report["environments"] if env["id"] == arguments["environment"]), None)
    descriptor = next((t for t in environment["tools"] if t["name"] == arguments["tool"]), None) if environment else None
    if (authorization["tool"] != "device.execute" or not authorization["task"] or
            authorization["target"] != f"device:{request['device_id']}/{arguments['environment']}" or
            arguments["device_id"] != request["device_id"] or arguments["provider"] != report["provider"] or
            arguments["manifest_hash"] != _manifest_hash(report) or not descriptor or not descriptor["available"] or
            arguments["local_permission_revision"] != environment.get("permission_revision", 0) or
            arguments.get("credential_revision", 0) != accepted.get("credential_revision", 0) or
            arguments["schema_hash"] != _tool_hash(descriptor)):
        raise ValueError("invocation is outside the local capability catalog")
    return request, hashlib.sha256(payload).hexdigest()


async def serve_connection(url: str, identity: Identity, provider: Provider, journal: ExecutionJournal) -> None:
    async with _socket(url) as ws:
        channel, core, accepted = await authenticate(ws, identity)
        heartbeat = max(0.1, float(accepted["heartbeat_ms"]) / 2000)
        pending: dict[str, Operation] = {}
        send_lock = asyncio.Lock()
        report = await provider.report()

        async def send(frame: dict) -> None:
            async with send_lock:
                await ws.send(channel.seal(frame))

        async def cancel(operation: Operation) -> bool:
            try:
                # Allow a bounded native stop to verify process or Sandbox teardown.
                return await asyncio.wait_for(provider.cancel(operation.authorization), timeout=10)
            except Exception:
                return False

        async def advertise():
            nonlocal report
            while True:
                await asyncio.sleep(heartbeat)
                candidate = await provider.report()
                if candidate != report:
                    report = candidate
                    await send({"type": "report", "report": report})
                else:
                    await send({"type": "heartbeat"})

        async def execute(operation_id: str, operation: Operation):
            def frame(kind: str):
                return {"type": kind, "operation_id": operation_id, "digest": operation.digest}

            async def progress(data: dict):
                await send({**frame("progress"), "progress": data})

            try:
                result = await provider.invoke(operation.authorization, progress)
                status = "canceled" if operation.canceled else "completed"
            except asyncio.CancelledError:
                result, status = {}, "canceled" if operation.canceled else "uncertain"
            except OperationUncertain:
                result, status = {}, "uncertain"
            except OperationRefused as refusal:
                result, status = {"error": refusal.public_error()}, "failed"
            except Exception:
                result, status = {}, "failed"
            try:
                # Core separately validates and extracts bounded image data.
                limit = 1_400_000 if isinstance(result, dict) and "mcp_image" in result else 180_000
                if not isinstance(result, dict) or len(json.dumps(result, allow_nan=False).encode()) > limit:
                    result, status = {}, "uncertain"
                journal.finish(operation_id, status)
                await send({**frame("result"), "status": status, "result": result})
            except Exception:
                # No second execution follows a lost connection or receipt.
                await ws.close()
            finally:
                pending.pop(operation_id, None)

        async def receive():
            async for raw in ws:
                frame = channel.open(raw)
                kind = frame.get("type")
                if kind == "heartbeat":
                    continue
                if kind == "revoke":
                    revoked = getattr(provider, "revoked", None)
                    if revoked is not None:
                        await revoked(frame.get("session_id", ""))
                    continue
                if kind == "cancel":
                    operation = pending.get(frame.get("operation_id"))
                    if operation and operation.digest == frame.get("digest") and await cancel(operation):
                        operation.canceled = True
                        operation.task.cancel()
                    continue
                if kind != "invoke":
                    raise ValueError("unexpected provider frame")
                try:
                    request, digest = _verified_invocation(frame, core, accepted, await provider.report())
                except (InvalidSignature, KeyError, TypeError, ValueError):
                    raise ValueError("invalid signed invocation") from None
                operation_id = request["operation_id"]
                if (not isinstance(operation_id, str) or not operation_id.startswith("act_") or len(operation_id) != 40):
                    raise ValueError("invalid operation id")
                if pending or not journal.start(operation_id, digest, accepted["generation"]):
                    await send({"type": "result", "operation_id": operation_id, "digest": digest,
                                "status": "failed" if pending and operation_id not in pending else "uncertain"})
                    continue
                operation = Operation(digest, request["authorization"] | {
                    "bot_id": request["bot_id"], "session_id": request["session_id"],
                    "permission_revision": request["policy_revision"], "operation_id": operation_id,
                    "connection_generation": request["generation"], "operation_expires": request["expires"]})
                pending[operation_id] = operation
                operation.task = asyncio.create_task(execute(operation_id, operation))

        await send({"type": "report", "report": report})
        if receipts := journal.receipts():
            await send({"type": "receipts", "receipts": receipts})
        tasks = [asyncio.create_task(advertise()), asyncio.create_task(receive())]
        # Protocol 1.1: unsolicited events (e.g. a coding session's progress).
        # Only when Core says it accepts them; an older Core closes on them.
        attach = getattr(provider, "attach", None)
        if attach is not None and "events" in (accepted.get("features") or []):
            events: asyncio.Queue = asyncio.Queue(maxsize=_MAX_QUEUED_EVENTS)
            loop = asyncio.get_running_loop()

            def put(event: dict) -> None:
                if events.full():
                    with contextlib.suppress(asyncio.QueueEmpty):
                        events.get_nowait()  # drop the oldest; snapshots repair the gap
                events.put_nowait(event)

            def emit(event: dict) -> None:
                if isinstance(event, dict):
                    loop.call_soon_threadsafe(put, event)

            async def pump():
                while True:
                    event = await events.get()
                    await send({"type": "event", "event": event})
                    await asyncio.sleep(_EVENT_INTERVAL)

            tasks.append(asyncio.create_task(pump()))
            attach(emit)
        try:
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            for operation in list(pending.values()):
                operation.canceled = await cancel(operation)
                operation.task.cancel()
                await asyncio.gather(operation.task, return_exceptions=True)
            detach = getattr(provider, "detach", None)
            if detach is not None:
                detach()
            disconnected = getattr(provider, "disconnected", None)
            if disconnected is not None:
                await disconnected()


async def serve(url: str, identity: Identity, provider: Provider, journal: ExecutionJournal) -> None:
    delay = 1.0
    while True:
        started = time.monotonic()
        try:
            await serve_connection(url, identity, provider, journal)
        except Exception as exc:
            _LOG.warning("Provider disconnected (%s)", type(exc).__name__)
        if time.monotonic() - started > 30:
            delay = 1.0
        await asyncio.sleep(delay + random.uniform(0, delay / 5))
        delay = min(delay * 2, 60)
