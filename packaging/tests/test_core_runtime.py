"""Core releases carry and validate their own complete support payload."""
import importlib.util
import json
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("core_runtime", REPO / "packaging/core-runtime.py")
RUNTIME = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNTIME)


def test_staged_inventory_and_version_are_validated(tmp_path):
    bundle = tmp_path / "bundle"
    manifest = RUNTIME.stage(REPO, bundle, "0.12.169")
    assert len(manifest["files"]) == 22
    assert RUNTIME.verify(bundle, "0.12.169") == manifest
    with pytest.raises(ValueError, match="version differs"):
        RUNTIME.verify(bundle, "0.12.168")
    helper = bundle / "packaging/cindro-core/desktop-sandbox.py"
    helper.write_text("stale helper")
    with pytest.raises(ValueError, match="missing or changed"):
        RUNTIME.verify(bundle)


def test_incomplete_and_path_injected_manifest_are_refused(tmp_path):
    bundle = tmp_path / "bundle"
    manifest = RUNTIME.stage(REPO, bundle, "test")
    manifest["files"]["../../outside"] = "0" * 64
    (bundle / RUNTIME.MANIFEST).write_text(json.dumps(manifest))
    with pytest.raises(ValueError, match="inventory"):
        RUNTIME.verify(bundle)


def test_symlinked_payload_cannot_escape_bundle(tmp_path):
    bundle = tmp_path / "bundle"
    RUNTIME.stage(REPO, bundle, "test")
    helper = bundle / "packaging/cindro-core/desktop-sandbox.py"
    helper.unlink()
    helper.symlink_to(REPO / "packaging/cindro-core/desktop-sandbox.py")
    with pytest.raises(ValueError, match="symlink"):
        RUNTIME.verify(bundle)


def test_installed_app_symlink_is_supported(tmp_path):
    target = tmp_path / "app-test"
    RUNTIME.stage(REPO, target / "usr/share/cindro/runtime", "test")
    app = tmp_path / "app"
    app.symlink_to(target, target_is_directory=True)
    assert RUNTIME.verify(app / "usr/share/cindro/runtime")["version"] == "test"
