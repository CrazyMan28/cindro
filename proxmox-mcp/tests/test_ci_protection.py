import asyncio

import pytest
from mcp.server.fastmcp import FastMCP

from proxmox_mcp import ci_protection, config, mailbox, pinged_store, proxmox_ops, scout, tools_proxmox


def ci_settings():
    return {
        **config.settings(),
        "ci_protection": {
            "cindro_vmid": 120,
            "profiles": {
                "104": {"label": "Build runner", "min_cores": 4, "min_memory_mb": 8192,
                        "service": "build-runner.service"},
            },
        },
    }


def test_ci_profile_reserves_only_allocation_shortfalls_and_caps_cindro():
    protection = ci_protection.from_settings(ci_settings())
    assert protection.cindro_max_cores == 4
    assert ci_protection.reserve_floors({104: {"cores": 3, "memory": 4096}}, protection) == [
        {"cores": 1, "memory": 4096},
    ]
    assert ci_protection.reserve_floors({}, protection) == [{"cores": 4, "memory": 8192}]
    assert ci_protection.reserve_floors({104: {"cores": 4, "memory": 8192}}, protection) == [
        {"cores": 0, "memory": 0},
    ]
    settings = ci_settings()
    settings["ci_protection"]["cindro_max_cores"] = 7
    with pytest.raises(ValueError, match="cindro_max_cores"):
        ci_protection.from_settings(settings)


def test_health_alert_has_stable_identity_until_recovery_and_survives_a_write_failure(tmp_path, monkeypatch):
    state = tmp_path / "health.json"
    log = tmp_path / "pinged.jsonl"
    incident = {"104-service": {"name": "Build runner", "vmid": 104, "result": "Down"}}
    append = pinged_store.append_incident

    def interrupted(path, event):
        append(path, event)
        raise OSError("disk temporarily unavailable")

    monkeypatch.setattr(pinged_store, "append_incident", interrupted)
    with pytest.raises(OSError):
        ci_protection.record_incidents(state, log, incident, 100)
    monkeypatch.setattr(pinged_store, "append_incident", append)
    assert ci_protection.record_incidents(state, log, incident, 200)[0]["first_seen"] == 100
    assert len(mailbox.read_jsonl(log)) == 1
    assert ci_protection.record_incidents(state, log, {}, 300) == []
    assert ci_protection.record_incidents(state, log, incident, 400)[0]["first_seen"] == 400
    assert len(mailbox.read_jsonl(log)) == 2


def test_tuning_keeps_ci_floors_includes_containers_and_defers_when_host_is_busy(tmp_path, monkeypatch):
    settings = ci_settings()
    mib = 1024 * 1024
    host = {"cpu": 0.20, "cpuinfo": {"cpus": 16}, "memory": {"total": 32768 * mib, "free": 16000 * mib}}
    resources = {120: {"cores": 2, "memory": 8192, "hotplug": {"cpu"}},
                 104: {"cores": 3, "memory": 4096, "hotplug": set()}}
    writes = []
    monkeypatch.setattr(config, "settings", lambda **_: settings)
    for name in ("MEMORY_DB", "BLOCKLIST_FILE", "STATE_FILE", "CI_HEALTH_FILE", "PINGED_EVENTS_FILE"):
        monkeypatch.setattr(config, name, tmp_path / name)
    monkeypatch.setattr(proxmox_ops, "qm_list", lambda: [
        {"vmid": 120, "name": "Cindro", "status": "running"},
        {"vmid": 104, "name": "Runner", "status": "running"},
    ])
    monkeypatch.setattr(proxmox_ops, "qm_config", lambda guest, **_: resources[guest])
    monkeypatch.setattr(proxmox_ops, "vm_status", lambda *_: {"cpu": 0})
    monkeypatch.setattr(proxmox_ops, "host_status", lambda _: host)
    monkeypatch.setattr(proxmox_ops, "qm_set", lambda vmid, **change: writes.append((vmid, change)))
    monkeypatch.setattr(scout, "pct_list", lambda: [{"vmid": 200, "status": "running"}])
    monkeypatch.setattr(proxmox_ops, "container_config", lambda *_, **__: {"cores": 7, "memory": 2048})
    monkeypatch.setattr(scout, "guest_service", lambda *_args, **_kwargs: {"ok": False})
    mcp = FastMCP("test")
    tools_proxmox.register(mcp)
    tune = mcp._tool_manager.get_tool("proxmox_tune").fn
    status = mcp._tool_manager.get_tool("proxmox_status").fn
    guest_exec = mcp._tool_manager.get_tool("proxmox_guest_exec").fn
    assert "protected" in asyncio.run(tune(104, cores=8))["reason"]
    assert "scoped status" in asyncio.run(guest_exec(104, ["ps"]))["error"]
    # Quota counts 4+4+7, exceeding 16-2. With one fewer CT core it fits exactly.
    assert "headroom" in asyncio.run(tune(120, cores=12))["reason"]
    assert writes == []
    monkeypatch.setattr(proxmox_ops, "container_config", lambda *_, **__: {"cores": 6, "memory": 2048})
    host["cpu"] = 0.92
    assert "CI headroom" in asyncio.run(tune(120, cores=12))["reason"]
    sample = asyncio.run(status())
    assert len(sample["ci_health"]["active_incidents"]) == 3  # CPU, allocation, service
    assert asyncio.run(status())["ci_health"] == sample["ci_health"]
    assert len(mailbox.read_jsonl(config.PINGED_EVENTS_FILE)) == 3
    host["cpu"] = 0.20
    assert asyncio.run(tune(120, cores=12))["cores"] == 4
    assert writes == [(120, {"cores": 4, "memory_mb": None})]
    host["memory"]["free"] = 4500 * mib
    settings["cooldown_minutes"] = 0
    assert "CI headroom" in asyncio.run(tune(120, memory_mb=10240))["reason"]
    assert len(writes) == 1

    host["memory"]["free"] = 16000 * mib
    monkeypatch.setattr(proxmox_ops, "container_config",
                        lambda *_, current=False: {"cores": 7 if current else 5, "memory": 2048})
    assert "headroom" in asyncio.run(tune(120, cores=4))["reason"]


def test_two_socket_guest_cannot_exceed_cindro_vcpu_budget():
    guest = proxmox_ops.parse_qm_config("cores: 2\nsockets: 2\nmemory: 8192")
    assert proxmox_ops.configured_vcpus(guest) == 4
    cfg = {**config.settings(), "max_cores_per_vm": 4}
    decision = proxmox_ops.decide_tune(
        vmid=120, blocklist=set(), requested_cores=4, requested_memory_mb=None,
        current_cores=2, current_memory_mb=8192, hotplug={"cpu"}, sockets=2,
        all_vm_configs=[guest], node_cores=16, node_mem_mb=32768, cfg=cfg,
        last_action_at_ms=None, now_ms=0,
    )
    assert not decision["ok"]


def test_bad_config_never_reaches_guest_or_tuning_operations(tmp_path, monkeypatch):
    bad = tmp_path / "config.toml"
    bad.write_text("[ci_protection\n")
    monkeypatch.setattr(config, "CONFIG_TOML", bad)
    monkeypatch.setattr(config, "MEMORY_DB", tmp_path / "memory")
    def disallowed(*args, **kwargs):
        pytest.fail("Unsafe access after config failure")
    monkeypatch.setattr(proxmox_ops, "qm_list", disallowed)
    monkeypatch.setattr(proxmox_ops, "guest_exec", disallowed)
    mcp = FastMCP("test")
    tools_proxmox.register(mcp)
    tune = mcp._tool_manager.get_tool("proxmox_tune").fn
    assert "safety configuration" in asyncio.run(tune(120, cores=8))["reason"]
    guest = mcp._tool_manager.get_tool("proxmox_guest_exec").fn
    with pytest.raises(config.SettingsError):
        asyncio.run(guest(104, ["ps"]))


def test_ci_qemu_service_probe_uses_bounded_async_guest_command(monkeypatch):
    seen = []

    def run(command, *, timeout):
        assert 0 < timeout <= 5
        seen.append(command)
        return '{"pid": 8}' if command[2] == "exec" else '{"exited": 1, "exitcode": 0, "out-data": "running"}'

    monkeypatch.setattr(proxmox_ops, "run", run)
    assert scout.guest_service(104, "build-runner.service", "status", timeout=5)["ok"]
    assert seen == [
        ["qm", "guest", "exec", "104", "--synchronous", "0", "--",
         "systemctl", "status", "--no-pager", "--lines=5", "build-runner.service"],
        ["qm", "guest", "exec-status", "104", "8"],
    ]


def test_missing_evidence_does_not_clear_an_existing_health_incident(tmp_path):
    state = tmp_path / "state.json"
    events = tmp_path / "events.jsonl"
    incident = {"host-cpu": {"name": "CI headroom", "result": "Busy"}}
    ci_protection.record_incidents(state, events, incident, 100, observed={"host-cpu"})
    assert len(ci_protection.record_incidents(state, events, {}, 200, observed=set())) == 1
    ci_protection.record_incidents(state, events, incident, 300, observed={"host-cpu"})
    assert len(mailbox.read_jsonl(events)) == 1
