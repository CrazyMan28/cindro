#!/usr/bin/env python3
"""Set up Cindro's dedicated Syncthing instance before it can listen."""

import argparse
import ipaddress
import json
import os
import re
import secrets
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import urlsplit

TAILNET_V4 = ipaddress.ip_network("100.64.0.0/10")
TAILNET_V6 = ipaddress.ip_network("fd7a:115c:a1e0::/48")


def endpoint(address, port):
    host = ipaddress.ip_address(address)
    if host not in TAILNET_V4 and host not in TAILNET_V6:
        raise ValueError("Syncthing must bind to a local tailnet address")
    return f"tcp://[{host}]:{port}" if host.version == 6 else f"tcp://{host}:{port}"


def set_option(parent, name, text):
    for old in parent.findall(name):
        parent.remove(old)
    ET.SubElement(parent, name).text = text


def read_registry(path):
    try:
        if path.is_symlink() or (path.exists() and (not path.is_file() or path.stat().st_size > 4 * 1024 * 1024)):
            raise ValueError("Invalid Cindro workspace sync registry path")
        value = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    if not isinstance(value, dict):
        raise ValueError("Invalid Cindro workspace sync registry")
    return value


def migrate_approved_folders(root, registry, devices_file, home):
    if registry is None:
        return
    records = read_registry(registry)
    devices = None
    if devices_file is not None:
        devices = {entry["id"] for entry in read_registry(devices_file).get("devices", [])}
    for folder in root.findall("folder"):
        entry = records.get(folder.get("id"), {})
        approved = entry.get("peers", {})
        known_peers = {node.attrib["id"] for node in folder.findall("device")}
        # Keep the local folder and history. An interrupted approval, pause,
        # or revoked peer must never resume transfers on service restart.
        if (entry.get("state") != "enabled" or folder.get("path") != entry.get("path") or
                not approved or (devices is not None and not set(approved) <= devices) or
                not {peer["fingerprint"] for peer in approved.values()} <= known_peers):
            folder.set("paused", "true")
            continue
        versioning = folder.find("versioning")
        if versioning is not None and versioning.get("type"):
            continue
        folder_id = folder.get("id", "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", folder_id):
            raise ValueError("Invalid folder ID for version retention")
        archive = home / "versions" / folder_id
        archive.mkdir(mode=0o700, parents=True, exist_ok=True)
        if archive.resolve() != archive or not archive.is_dir():
            raise ValueError("Syncthing version storage cannot contain symlinks")
        archive.chmod(0o700)
        if versioning is None:
            versioning = ET.SubElement(folder, "versioning")
        versioning.set("type", "staggered")
        for param in versioning.findall("param"):
            versioning.remove(param)
        ET.SubElement(versioning, "param", {"key": "maxAge", "val": "2592000"})
        for name, value in (("fsPath", str(archive)), ("fsType", "basic"), ("cleanupIntervalS", "3600")):
            set_option(versioning, name, value)


def initialize(binary, home, address, peer_port, gui_port, registry=None, devices_file=None):
    listener = endpoint(address, peer_port)
    home.mkdir(mode=0o700, parents=True, exist_ok=True)
    if home.is_symlink():
        raise ValueError("The Syncthing state directory cannot be a symlink")
    home.chmod(0o700)
    config = home / "config.xml"
    if config.is_symlink():
        raise ValueError("The Syncthing configuration cannot be a symlink")
    existing_gui = ET.parse(config).getroot().find("gui") if config.exists() else None
    if existing_gui is None or not existing_gui.findtext("user") or not existing_gui.findtext("password"):
        subprocess.run([binary, "generate", "--home", str(home), "--no-default-folder",
                        "--skip-port-probing", "--gui-user", "cindro-local", "--gui-password", "-"],
                       input=secrets.token_urlsafe(32) + "\n", text=True, check=True,
                       stdout=subprocess.DEVNULL, timeout=20)
    tree = ET.parse(config)
    root = tree.getroot()
    gui = root.find("gui")
    options = root.find("options")
    if (gui is None or options is None or not gui.findtext("apikey") or
            not gui.findtext("user") or not gui.findtext("password")):
        raise ValueError("Syncthing setup did not create a valid API key")
    gui.set("enabled", "true")
    gui.set("tls", "false")
    gui.set("debugging", "false")
    gui.set("sendBasicAuthPrompt", "true")
    set_option(gui, "address", f"127.0.0.1:{gui_port}")
    set_option(options, "listenAddress", listener)
    for name in ("globalAnnounceEnabled", "localAnnounceEnabled", "relaysEnabled", "natEnabled", "crashReportingEnabled"):
        set_option(options, name, "false")
    set_option(options, "urAccepted", "-1")
    set_option(options, "autoUpgradeIntervalH", "0")
    for server in options.findall("stunServer"):
        options.remove(server)
    # Enforce exact tailnet addresses on the peers on every startup.
    for device in root.findall("device"):
        for address_node in device.findall("address"):
            value = address_node.text or ""
            if value == "dynamic":
                device.remove(address_node)
                continue
            parsed = urlsplit(value)
            if parsed.hostname is None or parsed.port is None or endpoint(parsed.hostname, parsed.port) != value:
                raise ValueError("An existing Syncthing peer has an address outside the tailnet")
        device.set("introducer", "false")
        device.set("autoAcceptFolders", "false")
    migrate_approved_folders(root, registry, devices_file, home)
    fd, temporary = tempfile.mkstemp(prefix=".config-", dir=home)
    try:
        with os.fdopen(fd, "wb") as stream:
            tree.write(stream, encoding="utf-8", xml_declaration=True)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, config)
    finally:
        Path(temporary).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", default="/usr/bin/syncthing")
    parser.add_argument("--home", type=Path, required=True)
    parser.add_argument("--registry", type=Path)
    parser.add_argument("--devices", type=Path)
    parser.add_argument("--tailnet-address")
    parser.add_argument("--peer-port", type=int, default=22000)
    parser.add_argument("--gui-port", type=int, default=8384)
    args = parser.parse_args()
    if not 1 <= args.peer_port <= 65535 or not 1 <= args.gui_port <= 65535:
        parser.error("ports must be between 1 and 65535")
    try:
        address = args.tailnet_address
        if not address:
            address = subprocess.check_output(["tailscale", "ip", "-4"], text=True, timeout=5).strip()
        initialize(args.binary, args.home, address, args.peer_port, args.gui_port, args.registry, args.devices)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, ET.ParseError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Cindro Syncthing setup: {error}\n")


if __name__ == "__main__":
    main()
