from outpost_mcp.registry import MachineRegistry, _hash_token


def test_add_returns_token_once_and_hashes_at_rest(tmp_path):
    reg = MachineRegistry(tmp_path / "m.json")
    res = reg.add("Alice-PC", "windows")
    token = res["token"]
    row = res["row"]
    assert row["id"] and row["name"] == "Alice-PC" and row["os"] == "windows"
    assert row["status"] == "offline" and row["transport"] == "ws"
    assert row["token_sha256"] == _hash_token(token)
    # public list never leaks the hash
    assert "token_sha256" not in reg.list()[0]


def test_get_by_name_or_id(tmp_path):
    reg = MachineRegistry(tmp_path / "m.json")
    row = reg.add("box", "linux")["row"]
    assert reg.get("box")["id"] == row["id"]
    assert reg.get(row["id"])["name"] == "box"
    assert reg.get("nope") is None


def test_by_token_and_status(tmp_path):
    reg = MachineRegistry(tmp_path / "m.json")
    res = reg.add("box", "linux")
    found = reg.by_token(res["token"])
    assert found and found["id"] == res["row"]["id"]
    assert reg.by_token("wrong") is None
    reg.set_status(res["row"]["id"], "online")
    assert reg.list()[0]["status"] == "online"
    assert reg.list()[0]["last_seen"] > 0


def test_revoke_and_persist(tmp_path):
    path = tmp_path / "m.json"
    reg = MachineRegistry(path)
    row = reg.add("box", "linux")["row"]
    assert reg.revoke("box") is True
    assert reg.revoke("box") is False
    # a fresh registry reading the same file sees the deletion
    assert MachineRegistry(path).list() == []


def test_fleet_enrollment_is_explicit_and_survives_restart(tmp_path):
    path = tmp_path / "machines.json"
    registry = MachineRegistry(path)
    machine = registry.add("builder", "linux")["row"]
    registry.set_meta(machine["id"], caps=["exec", "screenshot"], lend={"exec": True})
    registry.set_labels(machine["id"], groups=["production"], approved_dirs=["/srv/runner"])
    assert registry.fleet() == []

    enrolled = registry.enroll(machine["id"], purpose="Build runner", domain="personal",
                               labels=["runner"], groups=["ci"], approved_dirs=["/srv/runner"])
    assert enrolled["enrolled"] is True
    assert enrolled["purpose"] == "Build runner"
    assert "token_sha256" not in enrolled
    reopened = MachineRegistry(path)
    assert reopened.fleet() == [enrolled]
    assert reopened.unenroll(machine["id"])
    assert reopened.fleet() == []
    assert reopened.get(machine["id"]) is not None


def test_heartbeat_exposes_only_valid_headroom(tmp_path):
    registry = MachineRegistry(tmp_path / "machines.json")
    machine = registry.add("runner", "linux")["row"]["id"]
    registry.heartbeat(machine, headroom=0.75)
    assert registry.list()[0]["headroom"] == 0.75
    for invalid in (True, -1, 2, "0.75", float("nan"), None):
        registry.heartbeat(machine, headroom=invalid)
        assert registry.list()[0]["headroom"] is None
