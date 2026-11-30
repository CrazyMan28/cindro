import json
from pathlib import Path

from computer_use_mcp import apps


def test_bot_browser_uses_managed_profile(monkeypatch, tmp_path):
    profile = str(tmp_path / "bot-a" / "profile" / "personal")
    downloads = str(tmp_path / "bot-a" / "downloads" / "personal")
    monkeypatch.setenv("JARVIS_DESKTOP_PROFILE_DIR", profile)
    monkeypatch.setenv("JARVIS_DESKTOP_DOWNLOADS_DIR", downloads)
    monkeypatch.delenv("JARVIS_BROWSER_PROFILE_DIR", raising=False)
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "xdg"))

    argv = apps._isolate_browser_argv(["chromium", "https://example.com"])

    assert f"--user-data-dir={profile}" in argv
    assert argv[-1] == "https://example.com"
    assert not (tmp_path / "xdg").exists()
    preferences = Path(profile) / "Default" / "Preferences"
    assert json.loads(preferences.read_text())["download"]["default_directory"] == downloads
    preferences.write_text('{"bookkeeping": "existing profile"}')
    apps._isolate_browser_argv(["chromium"])
    assert json.loads(preferences.read_text()) == {"bookkeeping": "existing profile"}


def test_approved_browser_profile_keeps_precedence(monkeypatch, tmp_path):
    monkeypatch.setenv("JARVIS_DESKTOP_PROFILE_DIR", str(tmp_path / "desktop"))
    granted = str(tmp_path / "vault-profile")
    monkeypatch.setenv("JARVIS_BROWSER_PROFILE_DIR", granted)

    argv = apps._isolate_browser_argv(["chromium"])

    assert f"--user-data-dir={granted}" in argv
    assert "--remote-debugging-port=0" in argv
