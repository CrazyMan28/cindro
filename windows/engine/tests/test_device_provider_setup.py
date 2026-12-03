"""Regression coverage for one-pair sharing and v0.12.167 upgrades.

Runs the installed catalog and Windows DPAPI on Windows; Linux uses a key wrapper
fixture. It does not claim to exercise a GUI, Core or physical desktop.
"""
from contextlib import nullcontext
import asyncio
import base64
import csv
import json
from pathlib import Path
import sys
import types

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey, Ed25519PrivateKey
if sys.platform == "win32":
    import server_windows  # noqa: F401

import device_provider_windows as provider

URL = "ws://core.example:8796/device/ws"
PIN = "a" * 64
CLIENT = "b" * 16


@pytest.fixture
def setup(tmp_path, monkeypatch):
    monkeypatch.setattr(provider, "_config_lock", lambda _path: nullcontext())
    monkeypatch.setattr(provider, "_start_enrolled_provider", lambda: None)
    monkeypatch.setattr(provider, "_enroll_windows", lambda *a: pytest.fail("Sharing must not use a second pairing code"))
    if sys.platform != "win32":
        monkeypatch.setitem(sys.modules, "win32crypt", types.SimpleNamespace(CryptProtectData=lambda key, *a: key))
        monkeypatch.setattr(provider, "_load_identity", lambda config: provider.Identity(
            Ed25519PrivateKey.from_private_bytes(base64.b64decode(config["identity"])), config["core_fingerprint"], config["device_id"]))
    path, pending = tmp_path / "provider.json", tmp_path / "provider-enrollment.json"
    request = {"core_url": URL, "fingerprint": PIN, "client_id": CLIENT}
    settings = {"enabled": True, "inventory": True, "real": False, "origins": [],
                "files": False, "office": False, "uploads": False, "downloads": False, "directories": [], "bots": ["exec"]}
    return path, pending, request, settings


def test_pair_once_prepare_retry_ack_and_revocation(setup, tmp_path):
    path, pending, request, settings = setup
    chat = tmp_path / "remote_server.json"
    chat.write_text("existing chat pairing and settings")
    assert not provider._desktop_setup(path, pending, None, request)["enrolled"]
    assert not path.exists()
    staged = provider._desktop_setup(path, pending, None, request | {"settings": settings})
    assert staged["pending"] and not staged["enrolled"]
    registration = staged["registration"]
    Ed25519PublicKey.from_public_bytes(base64.b64decode(registration["public_key"])).verify(
        base64.b64decode(registration["proof"]), b"cindro-provider-owner-v1\0" + CLIENT.encode() + b"\0" + staged["device_id"].encode())
    assert registration["bots"] == ["exec"] and not registration["sync_only"]
    assert "identity" not in staged
    retry = provider._desktop_setup(path, pending, None, request)
    assert retry["registration"] == registration  # lost Core ack never creates another identity
    key = provider._read_config(path)["identity"]
    accepted = provider._desktop_setup(path, pending, None, request | {"ack_revision": staged["revision"]})
    assert accepted["enrolled"] and not accepted["pending"]
    assert provider._desktop_setup(path, pending, None, request)["registration"]["sync_only"]
    stopped = provider._desktop_setup(path, pending, None, request | {"settings": settings | {"enabled": False, "bots": []}})
    assert not stopped["enabled"] and provider._read_config(path)["paused"]
    assert stopped["registration"]["bots"] == []
    assert provider._read_config(path)["identity"] == key
    assert chat.read_text() == "existing chat pairing and settings"
    with pytest.raises(ValueError, match="Sharing changed"):
        provider._desktop_setup(path, pending, None, request | {"ack_revision": staged["revision"]})


def test_pending_choices_withhold_execution_until_core_acknowledges(setup, monkeypatch):
    path, pending, request, settings = setup
    calls = []
    monkeypatch.setattr(provider.win_platform, "list_apps", lambda: calls.append(True) or [{"name": "Fixture app"}])
    inventory = provider.WindowsInventory(path)
    staged = provider._desktop_setup(path, pending, None, request | {"settings": settings})
    def invoke(revision):
        return asyncio.run(inventory.invoke({"args": {"environment": "windows_inventory",
            "local_permission_revision": revision, "tool": "app_list", "arguments": {}}}, None))
    with pytest.raises(PermissionError):
        invoke(staged["revision"])
    assert not calls
    provider._desktop_setup(path, pending, None, request | {"ack_revision": staged["revision"]})
    assert invoke(staged["revision"])["apps"] == [{"name": "Fixture app"}]
    changed = provider._desktop_setup(path, pending, None, request | {"settings": settings | {"bots": []}})
    # Even if Core learns the new local revision before replacing its old bot
    # grants, it cannot execute while the paired app's write/response is pending.
    provider._desktop_setup(path, pending, None, request)
    with pytest.raises(PermissionError):
        invoke(changed["revision"])
    assert calls == [True]
    provider._desktop_setup(path, pending, None, request | {"ack_revision": changed["revision"]})
    assert inventory._policy() == (True, changed["revision"])


def test_entire_windows_catalog_is_preserved(setup):
    path, pending, request, settings = setup
    reply = provider._desktop_setup(path, pending, None, request | {"settings": settings})
    catalog = {env["id"]: {tool["name"] for tool in env["tools"]} for env in reply["registration"]["report"]["environments"]}
    assert set(catalog) == {"windows_inventory", "windows_real", "windows_chrome", "windows_workspace"}
    assert {"desktop_screenshot", "mouse_click", "key_press", "ui_tree", "screen_ocr", "sheet_read_range", "word_insert", "excel_read_range"} <= catalog["windows_real"]
    assert {"browser_lend_begin", "browser_click", "browser_screenshot", "browser_upload", "browser_download"} <= catalog["windows_chrome"]
    assert sum(map(len, catalog.values())) >= 118
    matrix = Path(__file__).resolve().parents[3] / "docs" / "WINDOWS_PROVIDER_TOOL_MATRIX.tsv"
    with matrix.open(encoding="utf-8", newline="") as stream:
        expected = {row["tool"]: {name.strip() for name in row["Windows provider availability"].split(",")}
                    for row in csv.DictReader(stream, delimiter="\t") if row["Windows provider availability"].startswith("windows_")}
    actual = {}
    for environment, names in catalog.items():
        for name in names:
            actual.setdefault(name, set()).add(environment)
    assert actual == expected  # independent per-tool disposition/scope contract


def test_existing_enrollment_keeps_identity_and_needs_explicit_choices(setup):
    path, pending, request, settings = setup
    provider._desktop_setup(path, pending, None, request | {"settings": settings})
    legacy = provider._read_config(path)
    for key in ("enrolled", "owner_client", "setup_pending", "bots"):
        legacy.pop(key, None)
    provider._save_config(path, legacy)
    status = provider._desktop_setup(path, pending, None, request)
    assert status["enrolled"] and "registration" not in status
    migrated = provider._desktop_setup(path, pending, None, request | {"settings": settings})
    assert migrated["device_id"] == legacy["device_id"]
    assert provider._read_config(path)["identity"] == legacy["identity"]
    with pytest.raises(ValueError, match="another Core"):
        provider._desktop_setup(path, pending, None, request | {"fingerprint": "c" * 64, "settings": settings})


def test_permission_validation_and_no_implicit_enrollment(setup):
    path, pending, request, settings = setup
    assert not provider._desktop_setup(path, pending, None, request | {"settings": settings | {"enabled": False}})["enrolled"]
    assert not path.exists()
    for patch in ({"real": "true"}, {"downloads": True}, {"office": True, "directories": [str(path.parent)]}, {"origins": ["https://example.com/path"]}, {"files": True}, {"bots": [1]}, {"code": "123456"}):
        with pytest.raises(ValueError):
            provider._desktop_setup(path, pending, None, request | {"settings": settings | patch})
    assert not path.exists()


def test_key_rotation_recovers_candidate_and_preserves_identity(setup):
    path, pending, request, settings = setup
    staged = provider._desktop_setup(path, pending, None, request | {"settings": settings})
    provider._desktop_setup(path, pending, None, request | {"ack_revision": staged["revision"]})
    original = provider._read_config(path)
    old_key = provider._load_identity(original).private_key.public_key()
    rotated = provider._desktop_setup(path, pending, None, request | {"settings": settings | {"rotate_key": True}})
    registration = rotated["registration"]
    public = base64.b64decode(registration["public_key"])
    message = b"cindro-provider-owner-v1\0" + CLIENT.encode() + b"\0" + original["device_id"].encode()
    old_key.verify(base64.b64decode(registration["rotation"]), message + public)
    Ed25519PublicKey.from_public_bytes(public).verify(base64.b64decode(registration["proof"]), message)
    assert provider._read_config(path)["identity"] == original["identity"]
    assert provider._desktop_setup(path, pending, None, request)["registration"] == registration
    provider._desktop_setup(path, pending, None, request | {"ack_revision": rotated["revision"]})
    current = provider._read_config(path)
    assert current["identity"] != original["identity"] and current["device_id"] == original["device_id"]
    assert current["bots"] == original["bots"] and not path.with_name("provider-rotation.json").exists()
    # A scheduled key refresh is catalog-only: it cannot restore remotely revoked grants.
    current["credential_created"] = 0
    provider._save_config(path, current)
    automatic = provider._desktop_setup(path, pending, None, request)
    assert automatic["pending"] and automatic["registration"]["sync_only"]
    assert automatic["registration"]["rotation"]


def test_stop_and_reset_work_with_missing_folders_and_other_core(setup):
    path, pending, request, settings = setup
    staged = provider._desktop_setup(path, pending, None, request | {"settings": settings})
    provider._desktop_setup(path, pending, None, request | {"ack_revision": staged["revision"]})
    stopped = provider._desktop_setup(path, pending, None, request | {"settings": settings | {
        "enabled": False, "directories": ["Z:/missing"], "origins": ["invalid"]}})
    assert not stopped["enabled"] and stopped["registration"]["bots"] == []
    old_url = provider._read_config(path)["core_url"]
    other = request | {"fingerprint": "c" * 64, "core_url": "ws://other.example/device/ws"}
    status = provider._desktop_setup(path, pending, None, other)
    assert status["other_core"] and "registration" not in status
    assert provider._read_config(path)["core_url"] == old_url
    reset = provider._desktop_setup(path, pending, None, other | {"reset": True})
    assert reset["reset_requested"] and not reset["enabled"]
    forgotten = provider._desktop_setup(path, pending, None, other | {"forget": True})
    assert not forgotten["enrolled"] and not path.exists()


def test_damaged_state_has_an_app_recovery_path(setup):
    path, pending, request, settings = setup
    for raw in ("broken JSON", "[]", '{"identity": "damaged"}', json.dumps({
            "identity": "damaged", "device_id": "a" * 16, "core_fingerprint": PIN})):
        path.write_text(raw)
        status = provider._desktop_setup(path, pending, None, request)
        assert status["damaged"] and not status["enabled"]
        reset = provider._desktop_setup(path, pending, None, request | {"reset": True})
        assert reset["reset_requested"]
        provider._desktop_setup(path, pending, None, request | {"forget": True})
        assert not path.exists()


def test_restored_setup_revision_does_not_change_local_permission_or_key_age(setup):
    path, pending, request, settings = setup
    staged = provider._desktop_setup(path, pending, None, request | {"settings": settings})
    first = provider._desktop_setup(path, pending, None, request | {"ack_revision": staged["revision"]})
    age = provider._read_config(path)["credential_created"]
    recovered = provider._desktop_setup(path, pending, None, request | {"ack_revision": first["revision"], "minimum_revision": 10})
    assert recovered["revision"] == first["revision"]
    assert provider._read_config(path)["credential_created"] == age
    next_save = provider._desktop_setup(path, pending, None, request | {"settings": settings})
    assert next_save["registration"]["setup_revision"] == 11
