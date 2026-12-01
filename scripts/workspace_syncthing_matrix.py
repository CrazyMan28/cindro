#!/usr/bin/env python3
"""Exercise two disposable Syncthing peers on the runner's actual filesystem."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import socket
import stat
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET

LOOPBACK_HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def wait_for(condition, label, seconds=45):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            result = condition()
            if result:
                return result
        except (OSError, urllib.error.URLError):
            pass
        time.sleep(0.15)
    raise AssertionError(f"Timed out: {label}")


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


class Peer:
    def __init__(self, command, base, label, gui, listen, guest_base=None):
        self.command = command
        self.home = base / f"{label}-state"
        self.files = base / f"{label}-files"
        self.home_arg = f"{guest_base}/{self.home.name}" if guest_base else str(self.home)
        self.files_arg = f"{guest_base}/{self.files.name}" if guest_base else str(self.files)
        self.gui = gui
        self.address = f"tcp://127.0.0.1:{listen}"
        self.process = None
        self.log = base / f"{label}.log"
        self.files.mkdir()
        subprocess.run([*self.command, "generate", "--home", self.home_arg, "--no-default-folder",
                        "--skip-port-probing", "--gui-user", "sync-lab", "--gui-password", "-"],
                       input=secrets.token_urlsafe(24) + "\n", text=True, check=True,
                       stdout=subprocess.DEVNULL, timeout=30)
        config = self.home / "config.xml"
        tree = ET.parse(config)
        root = tree.getroot()
        gui_node = root.find("gui")
        gui_node.find("address").text = f"127.0.0.1:{gui}"
        self.key = gui_node.findtext("apikey")
        options = root.find("options")
        for name in ("listenAddress", "globalAnnounceEnabled", "localAnnounceEnabled", "relaysEnabled", "limitBandwidthInLan",
                     "natEnabled", "crashReportingEnabled", "autoUpgradeIntervalH", "urAccepted"):
            for node in options.findall(name):
                options.remove(node)
        for name, value in {"listenAddress": self.address, "globalAnnounceEnabled": "false",
                            "localAnnounceEnabled": "false", "relaysEnabled": "false", "natEnabled": "false", "limitBandwidthInLan": "true",
                            "crashReportingEnabled": "false", "autoUpgradeIntervalH": "0", "urAccepted": "-1"}.items():
            ET.SubElement(options, name).text = value
        for node in options.findall("stunServer"):
            options.remove(node)
        tree.write(config, encoding="utf-8")

    def api(self, path, method="GET", body=None):
        request = urllib.request.Request(f"http://127.0.0.1:{self.gui}{path}",
                                         method=method, headers={"X-API-Key": self.key, "Content-Type": "application/json"},
                                         data=json.dumps(body).encode() if body is not None else None)
        with LOOPBACK_HTTP.open(request, timeout=3) as response:
            return json.loads(result) if (result := response.read()) else {}

    def start(self):
        with self.log.open("ab") as log:
            self.process = subprocess.Popen([*self.command, "serve", "--home", self.home_arg, "--no-browser",
                                             "--no-restart", "--no-default-folder"], stdout=log, stderr=subprocess.STDOUT)
        self.identity = wait_for(lambda: self.api("/rest/system/status").get("myID"), "authenticated Syncthing REST")

    def stop(self):
        if self.process and self.process.poll() is None:
            try:
                self.api("/rest/system/shutdown", "POST")
            except (OSError, urllib.error.URLError):
                pass
            try:
                self.process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                # Syncthing starts a monitor and an index-owning child. Stop
                # this fixture's process tree if the REST shutdown is stalled.
                if os.name == "nt":
                    subprocess.run(["taskkill.exe", "/PID", str(self.process.pid), "/T", "/F"],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)
                else:
                    self.process.kill()
                self.process.wait(timeout=5)

    def share(self, other, limits=None):
        self.api("/rest/config/devices", "POST", {"deviceID": other.identity, "name": "Disposable lab peer",
                                                  "addresses": [other.address], **(limits or {})})
        self.api("/rest/config/folders", "POST", {"id": "workspace-test", "label": "Disposable Workspace",
                                                  "path": self.files_arg, "type": "sendreceive", "ignorePerms": False,
                                                  "fsWatcherEnabled": False, "rescanIntervalS": 0, "maxConflicts": -1,
                                                  "devices": [{"deviceID": self.identity}, {"deviceID": other.identity}]})
        self.api("/rest/db/ignores?folder=workspace-test", "POST", {"ignore": ["(?i)**/.*", "(?i)**/*.part"]})

    def scan(self):
        self.api("/rest/db/scan?folder=workspace-test", "POST")


def verify(left, right):
    left.share(right, {"maxSendKbps": 4096})
    right.share(left)
    draft = left.files / "export.part"
    visible = left.files / "export.bin"
    received = right.files / visible.name
    with draft.open("wb") as file:
        for _ in range(40):
            file.write(os.urandom(1024 * 1024))
    left.scan()
    summary = left.api("/rest/db/status?folder=workspace-test")
    assert summary["globalFiles"] == 0 and not (right.files / draft.name).exists(), summary
    draft.rename(visible)
    left.scan()
    wait_for(lambda: any("syncthing" in entry.name and entry.name.endswith(".tmp")
                         for entry in right.files.iterdir()), "receiver allocated a private partial file")
    assert not received.exists(), "partial payload was published under the final name"
    right.stop()
    assert not received.exists(), "interrupted transfer was visible under the final name"
    right.start()
    wait_for(received.is_file, "large file resumed and published", seconds=80)
    assert received.stat().st_size == visible.stat().st_size and digest(received) == digest(visible)
    print("Large file, ignored producer partial, interrupted receiver and final hash verified", flush=True)

    source = right.files / "launch.sh"
    source.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    source.chmod(0o750)
    right.scan()
    destination = left.files / source.name
    wait_for(destination.is_file, "reverse executable transfer")
    assert digest(destination) == digest(source)
    if os.name == "posix":
        assert stat.S_IMODE(destination.stat().st_mode) == 0o750
    print("Native mode handling and reverse transfer verified", flush=True)

    outside = left.files.parent / "outside"
    outside.mkdir()
    (outside / "private.txt").write_text("outside both shares", encoding="utf-8")
    link = left.files / "outside-link"
    if os.name == "posix":
        link.symlink_to(outside, target_is_directory=True)
        left.scan()
        received_link = right.files / link.name
        wait_for(received_link.is_symlink, "native link metadata was processed")
        assert os.readlink(received_link) == str(outside), "a link was materialized as a directory"
        listing = left.api("/rest/db/status?folder=workspace-test")
        assert listing["globalSymlinks"] == 1 and listing["globalFiles"] == 2, listing
        print("Syncthing indexes link metadata without following links outside a workspace", flush=True)

    if os.name == "posix":
        upper = left.files / "Summary.txt"
        lower = left.files / "summary.txt"
        upper.write_bytes(b"upper case source")
        lower.write_bytes(b"lower case source")
        left.scan()
        wait_for(lambda: all((right.files / path.name).is_file() for path in (upper, lower)), "case-sensitive copies")
        assert (right.files / upper.name).read_bytes() == b"upper case source"
        assert (right.files / lower.name).read_bytes() == b"lower case source"
        print("The Linux share keeps files which differ only in case", flush=True)
    else:
        target = right.files / "Report.txt"
        target.write_bytes(b"an unchanged Windows document")
        right.scan()
        wait_for(lambda: (left.files / "Report.txt").exists(), "initial Windows path")
        temporary = right.files / "untitled.txt"
        target.rename(temporary)
        temporary.rename(right.files / "report.txt")
        right.scan()
        wait_for(lambda: "report.txt" in {path.name for path in left.files.iterdir()}, "Windows case-only rename")
        matching = [path for path in left.files.iterdir() if path.name.casefold() == "report.txt"]
        assert len(matching) == 1 and matching[0].read_bytes() == b"an unchanged Windows document"
        print("Windows case-only rename preserves a single exact copy", flush=True)


def verify_mixed_windows_linux(base, windows_binary, distribution):
    execute = ["wsl.exe", "--distribution", distribution, "--user", "root", "--exec"]
    guest_base = "/root/cindro-sync-matrix"
    subprocess.run([*execute, "mkdir", "-p", guest_base], check=True, timeout=20)
    backing = Path(rf"\\wsl.localhost\{distribution}") / guest_base.lstrip("/")
    ports = set()
    while len(ports) < 4:
        ports.add(port())
    a, b, c, d = ports
    linux = Peer([*execute, "/usr/local/bin/syncthing"], backing, "linux", a, b, guest_base)
    windows = Peer([windows_binary], base, "windows", c, d)
    try:
        linux.start()
        windows.start()
        linux.share(windows)
        windows.share(linux)

        def linux_file(name, text):
            subprocess.run([*execute, "sh", "-c", 'printf "%s" "$2" > "$1"', "fixture",
                            f"{linux.files_arg}/{name}", text], check=True, timeout=20)

        linux_file("Summary.txt", "original Linux document")
        linux.scan()
        first = windows.files / "Summary.txt"
        wait_for(first.is_file, "Linux document arrived on native Windows")
        assert first.read_bytes() == b"original Linux document"
        linux_file("summary.txt", "different bytes in the case-colliding Linux document")
        linux.scan()
        def collision_reported():
            errors = windows.api("/rest/folder/errors?folder=workspace-test").get("errors") or []
            return any(error.get("path", "").casefold() == "summary.txt" and "case" in error.get("error", "").lower()
                       for error in errors)

        wait_for(collision_reported,
                 "Windows reports the case collision")
        matching = [path for path in windows.files.iterdir() if path.name.casefold() == "summary.txt"]
        assert len(matching) == 1 and matching[0].read_bytes() == b"original Linux document"
        for name, expected in (("Summary.txt", b"original Linux document"),
                               ("summary.txt", b"different bytes in the case-colliding Linux document")):
            payload = subprocess.check_output([*execute, "cat", f"{linux.files_arg}/{name}"], timeout=20)
            assert payload == expected
        print("Native Windows reports the Linux case collision and preserves the existing bytes", flush=True)

        (windows.files / "from-windows.txt").write_bytes(b"returned from Windows")
        windows.scan()
        wait_for(lambda: (linux.files / "from-windows.txt").is_file(), "Windows file arrived in Linux")
        assert (linux.files / "from-windows.txt").read_bytes() == b"returned from Windows"
        print("The cross-OS share still syncs an independent file while reporting the collision", flush=True)

        linux_file("read-only.txt", "readonly from Linux")
        subprocess.run([*execute, "chmod", "0444", f"{linux.files_arg}/read-only.txt"], check=True, timeout=20)
        linux.scan()
        read_only = windows.files / "read-only.txt"
        wait_for(read_only.is_file, "Linux read-only file arrived on Windows")
        assert read_only.read_bytes() == b"readonly from Linux" and not read_only.stat().st_mode & stat.S_IWRITE
        print("Windows preserves the read-only attribute of the Linux file", flush=True)

        outside = f"{guest_base}/outside-workspace"
        subprocess.run([*execute, "mkdir", "-p", outside], check=True, timeout=20)
        subprocess.run([*execute, "sh", "-c", 'printf "%s" "private bytes" > "$1/private.txt"; ln -s "$1" "$2"',
                        "fixture", outside, f"{linux.files_arg}/outside-link"], check=True, timeout=20)
        linux.scan()
        wait_for(lambda: (windows.api("/rest/db/file?folder=workspace-test&file=outside-link").get("local") or {}).get("invalid"),
                 "Windows rejected the unsupported Linux symlink")
        received = windows.files / "outside-link"
        assert not received.is_symlink() and not received.exists(), "Windows materialized the Linux symlink or its target"
        print("Windows rejected the Linux symlink without copying its target contents", flush=True)
    except Exception:
        for peer in (linux, windows):
            if peer.log.exists():
                print(peer.log.read_text(encoding="utf-8", errors="replace")[-5000:])
        raise
    finally:
        windows.stop()
        linux.stop()
        subprocess.run(["wsl.exe", "--terminate", distribution], check=False, timeout=15)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--syncthing", default="syncthing")
    parser.add_argument("--wsl-distro", help="dedicated WSL1 fixture with /usr/local/bin/syncthing installed")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="cindro-sync-matrix-") as temporary:
        base = Path(temporary)
        sockets = set()
        while len(sockets) < 4:
            sockets.add(port())
        a, b, c, d = sockets
        left = Peer([args.syncthing], base, "left", a, b)
        right = Peer([args.syncthing], base, "right", c, d)
        try:
            left.start()
            right.start()
            verify(left, right)
        except Exception:
            for peer in (left, right):
                if peer.log.exists():
                    print(peer.log.read_text(encoding="utf-8", errors="replace")[-5000:])
            raise
        finally:
            right.stop()
            left.stop()
        if args.wsl_distro:
            verify_mixed_windows_linux(base, args.syncthing, args.wsl_distro)


if __name__ == "__main__":
    main()
