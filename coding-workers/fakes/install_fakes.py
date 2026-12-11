#!/usr/bin/env python3
"""Put fake `claude`, `codex` and `cursor-agent` in a folder (default ./fake-bin).

    python3 fakes/install_fakes.py /tmp/fake-bin && export CINDRO_CODING_PATH=/tmp/fake-bin
"""
import os
from pathlib import Path
import shutil
import stat
import sys

SOURCE = Path(__file__).with_name("fake_cli.py")


def install(target: Path) -> Path:
    target.mkdir(parents=True, exist_ok=True)
    for name in ("claude", "codex", "cursor-agent"):
        path = target / name
        if sys.platform == "win32":
            # A tiny .exe-free shim: python runs the fake under the CLI's name.
            copy = target / f"{name}.py"
            shutil.copyfile(SOURCE, copy)
            (target / f"{name}.cmd").write_text(f'@"{sys.executable}" "%~dp0\\{name}.py" %*\r\n', encoding="utf-8")
            continue
        path.write_text(f"#!{sys.executable}\n" + SOURCE.read_text(encoding="utf-8"), encoding="utf-8")
        path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return target


if __name__ == "__main__":
    print(install(Path(sys.argv[1] if len(sys.argv) > 1 else "fake-bin").resolve()))
