#!/usr/bin/env python3
"""Stage and verify the Core support files shipped with a release.

This is a packaging inventory, not a configuration migration. It never reads or
writes user state. The manifest detects incomplete/stale release payloads; release
authenticity still comes from the trusted release distribution channel.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil


FILES = (
    "packaging/core-runtime.py",
    "packaging/cindro-core-install.sh",
    "packaging/cindro-core/claude-guard.sh",
    "packaging/cindro-core/headless-desktop.sh",
    "packaging/cindro-core/desktop-sandbox.py",
    "packaging/cindro-core/syncthing-init.py",
    "packaging/cindro-core/sway-headless.conf",
    "packaging/cindro-core/cindro-pair.py",
    "packaging/cindro-core/migrate-laptop-state.py",
    "packaging/cindro-core/50-cindro-watchdog.rules",
    "packaging/tailnet-acl.hujson",
    "packaging/cindro-watchdog",
    "packaging/cindro-backup",
    "packaging/cindro-watchdog.timer",
    "packaging/cindro-backup.timer",
    "packaging/cindro-core/units/cindro-jarvisd.service",
    "packaging/cindro-core/units/cindro-syncthing.service",
    "packaging/cindro-core/units/cindro-outpost.service",
    "packaging/cindro-core/units/cindro-desktop@.service",
    "packaging/cindro-core/units/cindro-watchdog.service",
    "packaging/cindro-core/units/cindro-watchdog-alert.service",
    "packaging/cindro-core/units/cindro-backup.service",
)
MANIFEST = "runtime-manifest.json"


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify(root: Path, expected_version: str | None = None) -> dict:
    root = root.resolve(strict=True)
    manifest_path = root / MANIFEST
    if manifest_path.is_symlink() or manifest_path.stat().st_size > 128 * 1024:
        raise ValueError("invalid Core runtime manifest")
    manifest = json.loads(manifest_path.read_text())
    if not isinstance(manifest, dict) or manifest.get("schema") != 1 or not isinstance(manifest.get("version"), str):
        raise ValueError("unsupported Core runtime manifest")
    if not manifest["version"] or any(char not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._+-" for char in manifest["version"]):
        raise ValueError("invalid Core runtime version")
    if expected_version is not None and manifest["version"] != expected_version:
        raise ValueError("Core runtime version differs from the application version")
    files = manifest.get("files")
    if not isinstance(files, dict) or set(files) != set(FILES):
        raise ValueError("Core runtime inventory is incomplete or unsupported")
    for relative, sha256 in files.items():
        path = root / relative
        # All path names come from FILES; reject symlinked parents too so a
        # damaged extracted payload cannot make installation read outside it.
        if any((root / Path(*Path(relative).parts[:index])).is_symlink()
               for index in range(1, len(Path(relative).parts) + 1)):
            raise ValueError(f"symlink in Core runtime payload: {relative}")
        if not path.is_file() or not isinstance(sha256, str) or digest(path) != sha256:
            raise ValueError(f"Core runtime file missing or changed: {relative}")
    return manifest


def stage(source: Path, destination: Path, version: str) -> dict:
    if destination.exists():
        raise ValueError("runtime destination must be a new directory")
    for relative in FILES:
        src, dst = source / relative, destination / relative
        if src.is_symlink() or not src.is_file():
            raise ValueError(f"Core runtime source missing: {relative}")
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
        dst.chmod(0o755 if os.access(src, os.X_OK) else 0o644)
    manifest = {"schema": 1, "version": version,
                "files": {relative: digest(destination / relative) for relative in FILES}}
    (destination / MANIFEST).write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    (destination / MANIFEST).chmod(0o644)
    return verify(destination, version)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("stage")
    create.add_argument("source", type=Path)
    create.add_argument("destination", type=Path)
    create.add_argument("--version", required=True)
    check = commands.add_parser("verify")
    check.add_argument("root", type=Path)
    check.add_argument("--version")
    check.add_argument("--print-version", action="store_true")
    args = parser.parse_args()
    try:
        result = (stage(args.source, args.destination, args.version) if args.command == "stage"
                  else verify(args.root, args.version))
    except (OSError, ValueError, TypeError) as error:
        parser.exit(1, f"Core runtime verification failed: {error}\n")
    if args.command == "verify" and args.print_version:
        print(result["version"])
    else:
        print(f"Core runtime {result['version']}: {len(result['files'])} files verified")


if __name__ == "__main__":
    main()
