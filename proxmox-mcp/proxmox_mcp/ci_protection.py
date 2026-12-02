"""Resource floors and deterministic health checks for protected CI workloads."""

from __future__ import annotations

import dataclasses
import math
import re
from pathlib import Path

from proxmox_mcp import pinged_store, proxmox_ops, state_store


@dataclasses.dataclass(frozen=True)
class ServiceProfile:
    label: str
    min_cores: int
    min_memory_mb: int
    service: str
    os_family: str


@dataclasses.dataclass(frozen=True)
class Protection:
    profiles: dict[int, ServiceProfile]
    cindro_vmid: int | None
    cindro_max_cores: int


def _integer(value, label: str, minimum: int, maximum: int) -> int:
    if type(value) is not int or not minimum <= value <= maximum:
        raise ValueError(f"{label} must be an integer between {minimum} and {maximum}")
    return value


def from_settings(settings: dict) -> Protection:
    section = settings.get("ci_protection", {})
    if not isinstance(section, dict):
        raise ValueError("ci_protection must be a table")
    profiles = {}
    configured = section.get("profiles", {})
    if not isinstance(configured, dict):
        raise ValueError("ci_protection.profiles must be a table")
    for raw_id, row in configured.items():
        if not re.fullmatch(r"[1-9][0-9]{2,8}", raw_id) or not isinstance(row, dict):
            raise ValueError("CI profiles must be keyed by a Proxmox guest ID")
        vmid = int(raw_id)
        label = row.get("label", f"CI guest {vmid}")
        service = row.get("service", "")
        os_family = row.get("os", "linux")
        if (not isinstance(label, str) or len(label) > 80 or not label.strip() or
                not isinstance(service, str) or (service and not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,127}", service)) or
                os_family not in ("linux", "windows")):
            raise ValueError(f"invalid CI service profile for guest {vmid}")
        profiles[vmid] = ServiceProfile(
            label.strip(), _integer(row.get("min_cores", 1), "min_cores", 1, 512),
            _integer(row.get("min_memory_mb", 1024), "min_memory_mb", 32, 1_048_576),
            service, os_family,
        )
    cindro = section.get("cindro_vmid")
    if cindro is not None:
        cindro = _integer(cindro, "cindro_vmid", 100, 999_999_999)
        if cindro in profiles:
            raise ValueError("cindro_vmid cannot also be a dedicated CI guest")
    max_cores = _integer(section.get("cindro_max_cores", 4), "cindro_max_cores", 4, 6)
    return Protection(profiles, cindro, max_cores)


def maximum_allocation(pending: dict, current: dict) -> dict:
    return {"cores": max(proxmox_ops.configured_vcpus(pending), proxmox_ops.configured_vcpus(current)),
            "memory": max(pending["memory"], current["memory"])}


def reserve_floors(guests: dict[int, dict], protection: Protection) -> list[dict]:
    """Account for the CI allocation even while a runner is stopped or undersized."""
    return [
        {
            "cores": max(profile.min_cores - proxmox_ops.configured_vcpus(guests.get(vmid, {})), 0),
            "memory": max(profile.min_memory_mb - guests.get(vmid, {}).get("memory", 0), 0),
        }
        for vmid, profile in protection.profiles.items()
    ]


def pressure(host: dict, settings: dict, memory_bump_mb: int = 0) -> dict[str, str]:
    """Return only incidents supported by Proxmox metrics."""
    result = {}
    cpu = host.get("cpu")
    if type(cpu) not in (int, float) or not math.isfinite(cpu) or not 0 <= cpu <= 1:
        result["cpu-sample"] = "Proxmox CPU usage is unavailable"
    elif cpu * 100 >= settings["cpu_congested_pct"]:
        result["cpu"] = f"Proxmox CPU usage is {cpu * 100:.1f}%"
    memory = host.get("memory") or {}
    available = memory.get("available", memory.get("free"))
    if type(available) is not int or available < 0:
        result["memory-sample"] = "Proxmox available memory is unavailable"
    elif available < (settings["reserve_mem_mb"] + memory_bump_mb) * 1024 * 1024:
        result["memory"] = (f"Proxmox has {available // (1024 * 1024)} MiB available for a "
                            f"{settings['reserve_mem_mb']} MiB reserve and {memory_bump_mb} MiB increase")
    return result


def record_incidents(path: Path, events: Path, incidents: dict[str, dict], now_ms: int,
                     *, observed: set[str] | None = None) -> list[dict]:
    """One notification per incident, with recovery inferred from a new complete sample."""
    saved = state_store.load_json(path, {})
    previous = saved.get("active", {})
    pending = saved.get("pending", [])
    active = {
        key: dict(incident, first_seen=previous.get(key, {}).get("first_seen", now_ms))
        for key, incident in incidents.items()
    }
    if observed is not None:
        for key in previous.keys() - observed:
            active.setdefault(key, previous[key])
    for key in sorted(active.keys() - previous.keys()):
        incident = active[key]
        pending.append({
            "eid": f"e-{incident['first_seen']}-ci-{key}", "rule_id": f"ci-{key}",
            "name": incident["name"], "vmid": incident.get("vmid", 0),
            "fired_at": incident["first_seen"], "result": incident["result"],
        })
    if active != previous:
        state_store.save_json(path, {"active": active, "pending": pending})
    for event in pending:
        pinged_store.append_incident(events, event)
    if pending:
        state_store.save_json(path, {"active": active})
    return list(active.values())
