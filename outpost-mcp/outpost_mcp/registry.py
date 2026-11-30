"""MachineRegistry — the paired-machine store (~/.config/jarvis/outpost_machines.json).

Row shape mirrors core/include/jarvis/DeviceRegistry.h's DeviceRow:
{id, name, os, transport, status, last_seen, paired_at} plus a private
token_sha256 (per-machine bearer, SHA-256 hashed — plaintext is never stored)."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import time
from pathlib import Path
from typing import Any, Optional

from outpost_mcp import audit, config

_PUBLIC_KEYS = ("id", "name", "os", "transport", "status", "last_seen", "paired_at",
                # E04.01/E04.02: advertised capabilities, lend settings, heartbeat.
                "caps", "lend", "version", "labels", "groups", "approved_dirs",
                "last_heartbeat")


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


class MachineRegistry:
    def __init__(self, path: Optional[Path] = None):
        self._path = Path(path) if path else config.MACHINES_FILE
        self._machines: list[dict[str, Any]] = []
        self.load()

    def load(self) -> None:
        try:
            data = json.loads(self._path.read_text())
            self._machines = data if isinstance(data, list) else []
        except (OSError, json.JSONDecodeError):
            self._machines = []

    def _persist(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self._path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self._machines, indent=2))
        os.chmod(tmp, 0o600)
        tmp.replace(self._path)

    @staticmethod
    def _public(m: dict[str, Any]) -> dict[str, Any]:
        return {k: m.get(k) for k in _PUBLIC_KEYS}

    def add(self, name: str, os_name: str, transport: str = "ws") -> dict[str, Any]:
        mid = secrets.token_hex(8)
        raw = secrets.token_urlsafe(32)
        row = {
            "id": mid,
            "name": name or mid,
            "os": os_name,
            "transport": transport,
            "status": "offline",
            "last_seen": 0,
            "paired_at": int(time.time() * 1000),
            "token_sha256": _hash_token(raw),
        }
        self._machines.append(row)
        self._persist()
        return {"row": row, "token": raw}

    def list(self) -> list[dict[str, Any]]:
        return [self._public(m) for m in self._machines]

    def get(self, machine: str) -> Optional[dict[str, Any]]:
        for m in self._machines:
            if m["id"] == machine or m["name"] == machine:
                return m
        return None

    def by_token(self, token: str) -> Optional[dict[str, Any]]:
        h = _hash_token(token)
        for m in self._machines:
            if hmac.compare_digest(m.get("token_sha256", ""), h):
                return m
        return None

    def set_status(self, machine_id: str, status: str, seen: bool = True) -> None:
        for m in self._machines:
            if m["id"] == machine_id:
                m["status"] = status
                if seen:
                    m["last_seen"] = int(time.time() * 1000)
                self._persist()
                return

    # --- E04.02 heartbeat + capability advertisement ----------------------
    HEARTBEAT_S = 20          # the agent pings this often
    MISSED_BEFORE_OFFLINE = 3

    def set_meta(self, machine_id: str, caps=None, version=None, lend=None,
                 os_name=None) -> None:
        for m in self._machines:
            if m["id"] == machine_id:
                if isinstance(caps, list):
                    m["caps"] = [str(c) for c in caps][:64]
                if isinstance(version, str):
                    m["version"] = version[:40]
                if isinstance(lend, dict):
                    m["lend"] = {str(k): v for k, v in lend.items() if isinstance(v, (bool, str))}
                if isinstance(os_name, str) and os_name:
                    m["os"] = os_name
                self._persist()
                return

    def heartbeat(self, machine_id: str, now_ms: Optional[int] = None, pinged: bool = False) -> None:
        now = now_ms if now_ms is not None else int(time.time() * 1000)
        for m in self._machines:
            if m["id"] == machine_id:
                m["last_heartbeat"] = now
                if pinged:
                    m["pings"] = True  # only agents that ping are ever swept
                m["last_seen"] = now
                m["status"] = "online"
                self._persist()
                return

    def sweep_offline(self, now_ms: Optional[int] = None) -> list[str]:
        """Machines whose last heartbeat is older than MISSED_BEFORE_OFFLINE
        intervals flip to offline. Returns the ids flipped."""
        now = now_ms if now_ms is not None else int(time.time() * 1000)
        cutoff = now - self.HEARTBEAT_S * 1000 * self.MISSED_BEFORE_OFFLINE
        flipped = []
        for m in self._machines:
            if (m.get("status") == "online" and m.get("pings") and m.get("last_heartbeat", 0)
                    and m["last_heartbeat"] < cutoff):
                m["status"] = "offline"
                flipped.append(m["id"])
        if flipped:
            self._persist()
        return flipped

    def set_labels(self, machine_id: str, labels=None, groups=None, approved_dirs=None) -> bool:
        for m in self._machines:
            if m["id"] == machine_id:
                if labels is not None:
                    m["labels"] = [str(x) for x in labels][:32]
                if groups is not None:
                    m["groups"] = [str(x) for x in groups][:32]
                if approved_dirs is not None:
                    m["approved_dirs"] = [str(x) for x in approved_dirs][:64]
                self._persist()
                return True
        return False

    def revoke(self, machine: str) -> bool:
        m = self.get(machine)
        if not m:
            return False
        self._machines = [x for x in self._machines if x["id"] != m["id"]]
        self._persist()
        audit.record("revoke", m["id"], m["name"], ok=True)
        return True
