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
import tempfile
import time
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import Any, Optional

from outpost_mcp import audit, config

_PUBLIC_KEYS = ("id", "name", "os", "transport", "status", "last_seen", "paired_at",
                # E04.01/E04.02: advertised capabilities, lend settings, heartbeat.
                "caps", "lend", "version", "labels", "groups", "approved_dirs",
                "last_heartbeat", "enrolled", "purpose", "domain", "enrolled_at", "headroom", "workload_state")
FLEET_GROUPS = frozenset({"ci", "dev", "school", "business", "lab", "production"})
TRUST_DOMAINS = frozenset({"personal", "school", "business", "lab", "production"})


def _text_list(value, label: str, limit: int, size: int) -> list[str]:
    if (not isinstance(value, list) or len(value) > limit or
            any(not isinstance(item, str) or not item.strip() or len(item) > size or
                any(ord(char) < 32 for char in item) for item in value)):
        raise ValueError(f"invalid {label}")
    return list(dict.fromkeys(item.strip() for item in value))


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

    def _persist(self, *, sync: bool = False) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=self._path.parent,
                                         prefix=".machines-", delete=False) as file:
            tmp = Path(file.name)
            try:
                json.dump(self._machines, file, indent=2)
                if sync:
                    file.flush()
                    os.fsync(file.fileno())
                file.close()
                tmp.replace(self._path)
            finally:
                tmp.unlink(missing_ok=True)

    @staticmethod
    def _public(m: dict[str, Any]) -> dict[str, Any]:
        public = {k: m.get(k) for k in _PUBLIC_KEYS}
        public["enrolled"] = m.get("enrolled") is True
        return public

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

    def repair(self, machine_id: str, os_name: str) -> Optional[dict[str, Any]]:
        row = next((item for item in self._machines if item["id"] == machine_id), None)
        if row is None or (os_name and os_name != row["os"]):
            return None
        raw = secrets.token_urlsafe(32)
        updated = {**row, "token_sha256": _hash_token(raw), "status": "offline", "last_seen": 0,
                   "last_heartbeat": 0}
        for key in ("caps", "lend", "headroom", "last_heartbeat"):
            updated.pop(key, None)
        self._commit_row(row, updated)
        return {"row": updated, "token": raw}

    def list(self) -> list[dict[str, Any]]:
        return [self._public(m) for m in self._machines]

    def fleet(self, *, include_production: bool = True) -> list[dict[str, Any]]:
        return [self._public(row) for row in self._machines
                if row.get("enrolled") is True and (include_production or not self.is_production(row))]

    @staticmethod
    def is_production(row: dict[str, Any]) -> bool:
        return row.get("domain") == "production" or "production" in (row.get("groups") or [])

    def is_enrolled(self, machine: str) -> bool:
        row = self.get(machine)
        return row is not None and row.get("enrolled") is True

    def enroll(self, machine_id: str, *, purpose: str, domain: str, labels: list[str],
               groups: list[str], approved_dirs: list[str]) -> dict[str, Any]:
        row = next((item for item in self._machines if item["id"] == machine_id), None)
        if row is None:
            raise KeyError(machine_id)
        if not isinstance(purpose, str) or not purpose.strip() or len(purpose) > 160 or any(ord(c) < 32 for c in purpose):
            raise ValueError("invalid purpose")
        if not isinstance(domain, str) or domain not in TRUST_DOMAINS:
            raise ValueError("unknown trust domain")
        labels = _text_list(labels, "labels", 32, 60)
        groups = _text_list(groups, "groups", len(FLEET_GROUPS), 24)
        if not groups or not set(groups).issubset(FLEET_GROUPS):
            raise ValueError("choose known fleet groups")
        approved_dirs = _text_list(approved_dirs, "approved directories", 64, 1024)
        path_type = PureWindowsPath if row.get("os", "").lower().startswith("win") else PurePosixPath
        for directory in approved_dirs:
            path = path_type(directory)
            if not path.is_absolute() or ".." in path.parts or len(path.parts) < 2:
                raise ValueError("approved directories must be absolute paths below the filesystem root")
        updated = {**row, "enrolled": True, "purpose": purpose.strip(), "domain": domain, "labels": labels,
                   "groups": groups, "approved_dirs": approved_dirs,
                   "enrolled_at": (row.get("enrolled_at") or int(time.time() * 1000))}
        self._commit_row(row, updated)
        audit.record("fleet.enroll", machine_id, row["name"], ok=True)
        return self._public(updated)

    def unenroll(self, machine_id: str) -> bool:
        row = next((item for item in self._machines if item["id"] == machine_id), None)
        if row is None:
            return False
        updated = {**row, "enrolled": False, "enrolled_at": None}
        self._commit_row(row, updated)
        audit.record("fleet.unenroll", machine_id, row["name"], ok=True)
        return True

    def _commit_row(self, old: dict[str, Any], updated: dict[str, Any]) -> None:
        index = self._machines.index(old)
        self._machines[index] = updated
        try:
            self._persist(sync=True)
        except OSError:
            self._machines[index] = old
            raise

    def get(self, machine: str) -> Optional[dict[str, Any]]:
        by_id = next((row for row in self._machines if row["id"] == machine), None)
        if by_id is not None:
            return by_id
        return next((row for row in self._machines if row["name"] == machine), None)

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

    def heartbeat(self, machine_id: str, now_ms: Optional[int] = None, pinged: bool = False,
                  headroom: object = None) -> None:
        now = now_ms if now_ms is not None else int(time.time() * 1000)
        for m in self._machines:
            if m["id"] == machine_id:
                m["last_heartbeat"] = now
                if type(headroom) in (int, float) and 0 <= headroom <= 1:
                    m["headroom"] = float(headroom)
                else:
                    m.pop("headroom", None)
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
                if m.get("enrolled") is True:
                    return False  # enrolled permission metadata changes only via enroll()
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
