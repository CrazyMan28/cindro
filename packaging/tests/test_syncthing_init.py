"""Cindro's dedicated Syncthing startup policy."""
import importlib.util
import json
from pathlib import Path
import xml.etree.ElementTree as ET

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "cindro-core" / "syncthing-init.py"
SPEC = importlib.util.spec_from_file_location("cindro_syncthing_init", SCRIPT)
setup = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(setup)


@pytest.mark.parametrize("address", ["0.0.0.0", "127.0.0.1", "192.168.1.2", "::", "8.8.8.8"])
def test_listener_requires_tailnet(address):
    with pytest.raises(ValueError, match="local tailnet address"):
        setup.endpoint(address, 22000)


def test_private_configuration_and_restart_pause(tmp_path):
    home = tmp_path / "syncthing"
    home.mkdir()
    config = home / "config.xml"
    config.write_text("""<configuration>
      <gui><address>0.0.0.0:8384</address><user>test-user</user><password>fixture-hash</password><apikey>fixture</apikey></gui>
      <options><listenAddress>default</listenAddress><stunServer>default</stunServer></options>
      <device id="peer" introducer="true" autoAcceptFolders="true"><address>tcp://100.80.1.2:22000</address></device>
      <folder id="approved" path="/project" paused="false"><device id="peer"/></folder>
      <folder id="revoked" path="/project2" paused="false"><device id="peer"/></folder>
      <folder id="wrong-path" path="/different" paused="false"><device id="peer"/></folder>
      <folder id="interrupted" path="/project4" paused="false"><device id="peer"/></folder>
    </configuration>""")
    registry = tmp_path / "workspace_sync.json"
    registry.write_text(json.dumps({
        "approved": {"state": "enabled", "path": "/project", "peers": {"paired": {"fingerprint": "peer"}}},
        "revoked": {"state": "enabled", "path": "/project2", "peers": {"no-longer-paired": {"fingerprint": "peer"}}},
        "wrong-path": {"state": "enabled", "path": "/project3", "peers": {"paired": {"fingerprint": "peer"}}},
        "interrupted": {"state": "configuring", "path": "/project4", "peers": {"paired": {"fingerprint": "peer"}}},
    }))
    devices = tmp_path / "devices.json"
    devices.write_text(json.dumps({"devices": [{"id": "paired"}]}))

    setup.initialize("unused-with-existing-config", home, "fd7a:115c:a1e0::1", 22000, 18384, registry, devices)

    root = ET.parse(config).getroot()
    assert root.findtext("gui/address") == "127.0.0.1:18384"
    assert root.findtext("gui/user") == "test-user"
    assert root.findtext("gui/apikey") == "fixture"
    assert [node.text for node in root.findall("options/listenAddress")] == ["tcp://[fd7a:115c:a1e0::1]:22000"]
    assert not root.findall("options/stunServer")
    for option in ("globalAnnounceEnabled", "localAnnounceEnabled", "relaysEnabled", "natEnabled"):
        assert root.findtext(f"options/{option}") == "false"
    assert root.find("device").get("introducer") == "false"
    assert root.find("device").get("autoAcceptFolders") == "false"
    assert [(node.get("id"), node.get("paused")) for node in root.findall("folder")] == [
        ("approved", "false"), ("revoked", "true"), ("wrong-path", "true"), ("interrupted", "true")]
    approved = root.find("folder[@id='approved']/versioning")
    assert approved.get("type") == "staggered"
    assert approved.find("param[@key='maxAge']").get("val") == "2592000"
    archive = home / "versions" / "approved"
    assert approved.findtext("fsPath") == str(archive)
    assert archive.stat().st_mode & 0o777 == 0o700
    assert not (home / "versions" / "revoked").exists()
    assert home.stat().st_mode & 0o777 == 0o700
    assert config.stat().st_mode & 0o777 == 0o600


def test_corrupted_security_registry_prevents_service_start(tmp_path):
    bad = tmp_path / "bad-registry"
    bad.write_text("corrupt")
    with pytest.raises(ValueError):
        setup.migrate_approved_folders(ET.Element("configuration"), bad, None, tmp_path)
