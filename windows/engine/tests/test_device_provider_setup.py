"""Verify the Windows settings setup contract without Windows credentials."""
from contextlib import nullcontext
from pathlib import Path

import pytest

import device_provider_windows as provider


URL = "ws://core.example:8796/device/ws"
PIN = "a" * 64


def test_app_upgrade_keeps_chat_identity_and_starts_enrolled_provider(tmp_path, monkeypatch):
    path = tmp_path / "provider.json"
    pending = tmp_path / "provider-enrollment.json"
    chat = tmp_path / "remote_server.json"
    chat.write_text("existing chat pairing")
    request = {"core_url": URL, "fingerprint": PIN}
    first = provider._desktop_setup(path, pending, None, request)
    assert not first["enrolled"] and not path.exists()
    started = []

    def enroll_windows(config_path, _pending, url, fingerprint, credentials):
        assert (url, fingerprint, credentials()[0]) == (URL, PIN, "012345")
        assert not config_path.exists()
        config = {"core_fingerprint": PIN, "core_url": URL, "identity": "dpapi-protected",
                  "device_id": "device", "permission_revision": 1, "lend_inventory": True}
        provider._save_config(config_path, config)
        return config

    def stage(_source, target):
        (target / "manifest.json").write_text("{}")

    monkeypatch.setattr(provider, "_config_lock", lambda _path: nullcontext())
    monkeypatch.setattr(provider, "_enroll_windows", enroll_windows)
    monkeypatch.setattr(provider, "_start_enrolled_provider", lambda: started.append(True))
    monkeypatch.setattr(provider, "_extension_assets", lambda _engine: tmp_path)
    monkeypatch.setattr(provider, "stage_extension", stage)
    request["settings"] = {"code": "012345", "real": True, "origins": ["https://example.com"]}
    status = provider._desktop_setup(path, pending, None, request)

    assert status["enrolled"] and status["real"] and status["origins"] == ["https://example.com"]
    assert Path(status["extension_path"], "manifest.json").is_file()
    assert "identity" not in status and "device_id" not in status
    assert provider._read_config(path)["permission_revision"] == 2
    assert chat.read_text() == "existing chat pairing"
    assert started == [True]

    request["settings"] = {"code": "", "real": False, "origins": []}
    changed = provider._desktop_setup(path, pending, None, request)
    assert changed["enrolled"] and not changed["real"] and not changed["origins"]
    assert provider._read_config(path)["identity"] == "dpapi-protected"

    with pytest.raises(ValueError, match="different Core"):
        provider._desktop_setup(path, pending, None, request | {"fingerprint": "b" * 64})
    assert provider._read_config(path)["core_fingerprint"] == PIN


def test_app_upgrade_requires_explicit_provider_code(tmp_path):
    with pytest.raises(ValueError, match="Windows tool pairing code"):
        provider._desktop_setup(tmp_path / "provider.json", tmp_path / "staged.json", None,
                                {"core_url": URL, "fingerprint": PIN,
                                 "settings": {"code": "", "real": True, "origins": []}})
