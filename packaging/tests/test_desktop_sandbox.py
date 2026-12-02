"""Desktop confinement and network broker tests; real namespaces are opt-in."""

import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import tempfile
import threading
import time

import pytest


SCRIPT = Path(__file__).resolve().parents[1] / "cindro-core" / "desktop-sandbox.py"
spec = importlib.util.spec_from_file_location("desktop_sandbox", SCRIPT)
sandbox = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sandbox)


@pytest.fixture(autouse=True)
def restore_process_umask():
    # main() intentionally tightens its process umask; exercising it in-process
    # must not change unrelated installer and watchdog tests.
    previous = os.umask(0o077)
    os.umask(previous)
    try:
        yield
    finally:
        os.umask(previous)


@pytest.fixture
def config(tmp_path):
    for name in ("runtime", "home", "workspace"):
        (tmp_path / name).mkdir()
    (tmp_path / "runtime" / ".e").mkdir()
    policy = tmp_path / "policy.json"
    policy.write_text(json.dumps({"domains": ["example.com"], "ports": [80, 443]}))
    config_path = tmp_path / "config.json"
    config_path.write_text("{}")
    return {"runtime_dir": str(tmp_path / "runtime"), "home_dir": str(tmp_path / "home"),
            "policy_file": str(policy), "command": ["/usr/bin/true"]}, config_path


def test_private_root_and_no_inherited_authority(config):
    value, filename = config
    args = sandbox.sandbox_plan(value, "/tmp/broker.sock", str(SCRIPT), str(filename))
    assert "--unshare-all" in args and "--clearenv" in args
    assert "--disable-userns" not in args
    assert not any(args[i:i+3] == ["--bind", "/", "/"] for i in range(len(args)))
    assert "/etc/resolv.conf" not in args and "/sys/fs/cgroup" not in args
    assert "--symlink" in args  # Preserve distro loader and binary symlinks.
    assert "CINDRO_DESKTOP_ISOLATED" in args
    assert "HOME" in args and value["home_dir"] in args
    assert "JARVIS_CONTROL_TOKEN" not in args
    endpoints = str(Path(value["runtime_dir"]) / ".e")
    assert ["--ro-bind", endpoints, endpoints] in [args[i:i+3] for i in range(len(args))]


def test_engine_can_publish_only_its_own_endpoint(config):
    value, filename = config
    endpoints = Path(value["runtime_dir"]) / ".e"
    own = endpoints / "12345"
    own.mkdir()
    value.update(relay_port=12345, engine_socket=str(own / "s"),
                 environment={"COMPUTER_USE_UDS": str(own / "s")})
    args = sandbox.sandbox_plan(value, "/tmp/broker", str(SCRIPT), str(filename))
    bindings = [args[i:i+3] for i in range(len(args))]
    assert ["--ro-bind", str(endpoints), str(endpoints)] in bindings
    assert ["--bind", str(own), str(own)] in bindings
    value["engine_socket"] = str(endpoints / "12346" / "s")
    with pytest.raises(ValueError, match="engine endpoint"):
        sandbox.sandbox_plan(value, "/tmp/broker", str(SCRIPT), str(filename))


def test_engine_endpoints_have_no_writable_mount_alias(config):
    value, filename = config
    value["mounts"] = [{"source": value["runtime_dir"], "target": "/other-runtime"}]
    with pytest.raises(ValueError, match="alternate mount"):
        sandbox.sandbox_plan(value, "/tmp/broker", str(SCRIPT), str(filename))


@pytest.mark.parametrize("name", ["policy_file", "config_file"])
def test_authority_file_cannot_be_mounted(config, name):
    value, filename = config
    exposed = Path(value["home_dir"]) / "authority.json"
    exposed.write_text("{}")
    if name == "policy_file":
        value["policy_file"] = str(exposed)
    else:
        filename = exposed
    with pytest.raises(ValueError, match="policy exposed"):
        sandbox.sandbox_plan(value, "/tmp/broker", str(SCRIPT), str(filename))
    value["diagnostic_file"] = "/usr/share/cindro-blocked-domains.json"
    with pytest.raises(ValueError, match="system runtime mount"):
        sandbox.sandbox_plan(value, "/tmp/broker", str(SCRIPT), str(filename))


def test_symlink_mount_and_special_host_mount_rejected(config):
    value, filename = config
    link = Path(value["home_dir"]).parent / "linked-home"
    link.symlink_to(value["home_dir"], target_is_directory=True)
    value["home_dir"] = str(link)
    with pytest.raises(ValueError, match="canonical"):
        sandbox.sandbox_plan(value, "/tmp/broker", str(SCRIPT), str(filename))
    value["home_dir"] = str(link.resolve())
    value["read_only_paths"] = ["/proc"]
    with pytest.raises(ValueError, match="runtime asset"):
        sandbox.sandbox_plan(value, "/tmp/broker", str(SCRIPT), str(filename))


@pytest.mark.parametrize("address", ["127.0.0.1", "10.0.0.1", "100.64.0.1", "169.254.169.254",
                                      "192.168.1.1", "0.0.0.0", "::1", "fc00::1", "fe80::1",
                                      "::ffff:127.0.0.1", "224.0.0.1", "255.255.255.255"])
def test_private_and_management_addresses_denied(address):
    assert not sandbox.public_address(address)


def test_dns_rebinding_rejected_before_connect():
    answers = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 443))
               for ip in ("93.184.216.34", "127.0.0.1")]
    with pytest.raises(PermissionError):
        sandbox.connect_public("example.com", 443, resolver=lambda *a, **k: answers,
                               connector=lambda *a: pytest.fail("must reject before connect"))


def test_public_core_host_address_is_denied(monkeypatch):
    monkeypatch.setattr(sandbox, "local_addresses", lambda: {"93.184.216.34"})
    answers = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))]
    with pytest.raises(PermissionError):
        sandbox.connect_public("core.example.com", 443, resolver=lambda *a, **k: answers,
                               connector=lambda *a: pytest.fail("Core interfaces must not be reached"))


def test_connection_uses_validated_numeric_address():
    addresses = []
    class Connection:
        def settimeout(self, timeout):
            pass
        def connect(self, address):
            addresses.append(address)
    sandbox.connect_public("example.com", 443,
        resolver=lambda *a, **k: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))],
        connector=lambda *a: Connection())
    assert addresses == [("93.184.216.34", 443)]


@pytest.mark.parametrize("addresses", [["127.0.0.1"], ["93.184.216.34", "10.0.0.1"]])
def test_private_dns_denied_before_trusted_proxy(monkeypatch, addresses):
    monkeypatch.setattr(sandbox, "connect_via_trusted_proxy", lambda *a: pytest.fail("private DNS reached upstream proxy"))
    answers = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 443)) for ip in addresses]
    with pytest.raises(PermissionError):
        sandbox.connect_public("example.com", 443, resolver=lambda *a, **k: answers,
                               proxy_url="http://trusted-proxy:8080")


def test_trusted_proxy_connects_pinned_numeric_target():
    received = []
    class Proxy(sandbox.socketserver.BaseRequestHandler):
        def handle(self):
            header = bytearray()
            while not header.endswith(b"\r\n\r\n"):
                header.extend(self.request.recv(1))
            received.append(bytes(header))
            self.request.sendall(b"HTTP/1.1 200 Connection established\r\n\r\norigin-fixture")
    server = sandbox.ThreadedTCPServer(("127.0.0.1", 0), Proxy)
    sandbox.serve(server)
    try:
        proxy_url = f"http://fixture-user:fixture-pass@127.0.0.1:{server.server_address[1]}"
        remote = sandbox.connect_public("example.com", 443,
            resolver=lambda *a, **k: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))],
            proxy_url=proxy_url)
        with remote:
            assert remote.recv(1024) == b"origin-fixture"
        assert received[0].startswith(b"CONNECT 93.184.216.34:443 HTTP/1.1\r\nHost: 93.184.216.34:443\r\n")
        assert b"example.com" not in received[0]
        assert b"Proxy-Authorization: Basic " in received[0]
    finally:
        server.shutdown()
        server.server_close()


def test_trusted_proxy_failure_never_exposes_credentials():
    class Refuse(sandbox.socketserver.BaseRequestHandler):
        def handle(self):
            self.request.recv(4096)
            self.request.sendall(b"HTTP/1.1 407 Proxy authentication required\r\n\r\nprivate upstream details")
    server = sandbox.ThreadedTCPServer(("127.0.0.1", 0), Refuse)
    sandbox.serve(server)
    try:
        with pytest.raises(OSError) as failure:
            sandbox.connect_via_trusted_proxy(f"http://fixture-user:fixture-secret@127.0.0.1:{server.server_address[1]}",
                                               "93.184.216.34", 443)
        assert str(failure.value) == "trusted upstream proxy connection failed"
        assert "secret" not in str(failure.value) and "private" not in str(failure.value)
    finally:
        server.shutdown()
        server.server_close()


def test_https_proxy_uses_default_tls_verification(monkeypatch):
    calls = []
    class Connection:
        response = bytearray(b"HTTP/1.1 200 Connection established\r\n\r\n")
        def sendall(self, value):
            calls.append(value)
        def recv(self, count):
            return bytes([self.response.pop(0)])
        def close(self):
            pass
    connection = Connection()
    class Context:
        def wrap_socket(self, supplied, *, server_hostname):
            assert supplied is connection and server_hostname == "proxy.example.com"
            calls.append("verified TLS context")
            return supplied
    monkeypatch.setattr(sandbox.ssl, "create_default_context", lambda: Context())
    result = sandbox.connect_via_trusted_proxy("https://proxy.example.com:444", "2606:4700:4700::1111", 443,
        open_connection=lambda address, timeout: connection)
    assert result is connection
    assert "verified TLS context" in calls
    assert any(isinstance(item, bytes) and item.startswith(b"CONNECT [2606:4700:4700::1111]:443 ") for item in calls)


def test_blocked_domain_diagnostics_are_bounded_private_and_rate_limited(tmp_path, monkeypatch):
    monkeypatch.setattr(sandbox.socket, "getaddrinfo", lambda *a, **k: pytest.fail("denied hostname must not resolve"))
    filename = tmp_path / "blocked.json"
    recorder = sandbox.BlockedDomains(filename)
    recorder.record("example.com", 443, "domain_not_authorized")
    original = filename.read_bytes()
    recorder.record("example.com", 443, "domain_not_authorized")
    assert filename.read_bytes() == original
    recorder.record("example.com/path?token=private", 443, "domain_not_authorized")
    recorder.record("127.0.0.1", 443, "domain_not_authorized")
    assert filename.read_bytes() == original
    for index in range(70):
        recorder.record(f"cdn{index}.example.com", 443, "domain_not_authorized")
    value = json.loads(filename.read_text())
    assert len(value) == 64
    assert all(set(entry) == {"host", "port", "reason", "at"} for entry in value)
    assert filename.stat().st_mode & 0o777 == 0o600


def test_host_proxy_credentials_never_enter_namespace(config):
    value, filename = config
    value["environment"] = {"CINDRO_DESKTOP_HOST_PROXY": "http://user:private@trusted-proxy:8080"}
    args = sandbox.sandbox_plan(value, "/tmp/broker", str(SCRIPT), str(filename))
    assert "CINDRO_DESKTOP_HOST_PROXY" not in args
    assert not any("private@" in part for part in args)
    value["diagnostic_file"] = str(Path(value["home_dir"]) / "blocked.json")
    with pytest.raises(ValueError, match="policy exposed"):
        sandbox.sandbox_plan(value, "/tmp/broker", str(SCRIPT), str(filename))


def test_policy_exact_domain_ports_revocation_and_failure(config):
    value, _ = config
    policy = sandbox.Policy(value["policy_file"])
    assert policy.permits("example.com", 443)
    assert not policy.permits("example.com.attacker.test", 443)
    assert not policy.permits("example.com", 22)
    Path(value["policy_file"]).write_text('{"domains": [], "ports": [443]}')
    assert not policy.permits("example.com", 443)
    Path(value["policy_file"]).write_text("invalid")
    assert not policy.permits("example.com", 443)
    Path(value["policy_file"]).write_text('{"domains": ["example.com"], "ports": [443], "expires_at": 1}')
    assert not policy.permits("example.com", 443)


def test_exact_destinations_never_grant_downgrade_or_cross_host_port(config):
    value, _ = config
    policy = sandbox.Policy(value["policy_file"])
    Path(value["policy_file"]).write_text(json.dumps({"destinations": [
        {"host": "secure.example.com", "port": 443}, {"host": "plain.example.com", "port": 80}],
        "domains": ["secure.example.com", "plain.example.com"], "ports": [80, 443]}))
    assert policy.permits("secure.example.com", 443)
    assert policy.permits("plain.example.com", 80)
    assert not policy.permits("secure.example.com", 80)
    assert not policy.permits("plain.example.com", 443)
    Path(value["policy_file"]).write_text('{"destinations":[],"domains":["secure.example.com"],"ports":[443]}')
    assert not policy.permits("secure.example.com", 443)


@pytest.mark.parametrize("destination", [{"host": "example.com", "port": True},
    {"host": "example.com", "port": 0}, {"host": "example.com", "port": 65536},
    {"host": "example.com", "port": "443"}, {"host": "example.com"},
    {"host": "example.com/path", "port": 443}])
def test_invalid_exact_destinations_fail_closed(config, destination):
    value, _ = config
    Path(value["policy_file"]).write_text(json.dumps({"destinations": [destination],
        "domains": ["example.com"], "ports": [443]}))
    assert not sandbox.Policy(value["policy_file"]).permits("example.com", 443)


def test_proxy_rewrites_host_and_strips_proxy_credentials():
    host, port, result = sandbox.proxy_request(
        b"GET http://example.com/file?q=1 HTTP/1.1\r\nHost: 127.0.0.1\r\nProxy-Authorization: secret\r\nAccept: */*")
    assert (host, port) == ("example.com", 80)
    assert result.startswith(b"GET /file?q=1 HTTP/1.1\r\nHost: example.com\r\n")
    assert b"secret" not in result and b"127.0.0.1" not in result


@pytest.mark.parametrize("proxy_input", [
    b"CONNECT user:pass@example.com:443 HTTP/1.1", b"CONNECT example.com:443/path HTTP/1.1",
    b"GET http://example.com HTTP/1.1\r\nHeader: injected\nHost: bad",
    b"GET http://example.com HTTP/1.1\r\nTransfer-Encoding: chunked",
    b"GET http://example.com HTTP/1.1\r\n folded-header: bad",
    b"GET http://example.com HTTP/1.1\r\nContent-Length: 1\r\nContent-Length: 2",
    b"GET http://example.com HTTP/1.1\r\nContent-Length : 1",
])
def test_malformed_proxy_requests_rejected(proxy_input):
    with pytest.raises((ValueError, UnicodeError)):
        sandbox.proxy_request(proxy_input)


def test_mount_inode_survives_path_replacement(tmp_path):
    original = tmp_path / "directory"
    original.mkdir()
    (original / "contents").write_text("original")
    fd = sandbox.pinned_path(str(original))
    try:
        original.rename(tmp_path / "moved")
        original.mkdir()
        (original / "contents").write_text("replacement")
        assert Path(f"/proc/self/fd/{fd}/contents").read_text() == "original"
    finally:
        os.close(fd)


def test_pinned_mount_does_not_follow_symlink_components(tmp_path):
    (tmp_path / "real").mkdir()
    (tmp_path / "linked").symlink_to(tmp_path / "real", target_is_directory=True)
    with pytest.raises(OSError):
        sandbox.pinned_path(str(tmp_path / "linked" / "child"))


def test_http_pipeline_never_forwarded():
    class Connection:
        def sendall(self, value):
            pytest.fail("ambiguous body must be rejected before upstream write")
    with pytest.raises(ValueError, match="pipeline"):
        sandbox.forward_http(Connection(), Connection(), b"GET / HTTP/1.1\r\n\r\n",
                             b"GET /other HTTP/1.1\r\n\r\n", lambda: True)


def test_compositor_dynamic_engine_relays(tmp_path):
    class Echo(sandbox.socketserver.BaseRequestHandler):
        def handle(self):
            self.request.sendall(self.request.recv(1024))
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1", 0))
        port = reservation.getsockname()[1]
    endpoint = tmp_path / ".e" / str(port)
    endpoint.mkdir(parents=True)
    upstream = sandbox.ThreadedUnixServer(str(endpoint / "s"), Echo)
    sandbox.serve(upstream)
    pairings = tmp_path / "desktop-browser"
    pairings.mkdir()
    state = pairings / "sessions.json"
    state.write_text(json.dumps([{"port": port, "token": "browser-only-token"}]))
    stopped = threading.Event()
    thread = threading.Thread(target=sandbox.watch_desktop_relays, args=(str(tmp_path), stopped, {3128}))
    thread.start()
    try:
        deadline = time.monotonic() + 3
        while True:
            try:
                client = socket.create_connection(("127.0.0.1", port), timeout=.2)
                break
            except OSError:
                assert time.monotonic() < deadline, "relay did not become available"
                time.sleep(.02)
        with client:
            client.sendall(b"same-desktop-browser")
            assert client.recv(1024) == b"same-desktop-browser"
        state.write_text("[]")
        deadline = time.monotonic() + 3
        while True:
            try:
                connection = socket.create_connection(("127.0.0.1", port), timeout=.2)
                connection.close()
                assert time.monotonic() < deadline, "removed pairing still listening"
                time.sleep(.05)
            except OSError:
                break
    finally:
        stopped.set()
        thread.join(timeout=5)
        upstream.shutdown()
        upstream.server_close()
        assert not thread.is_alive()


def test_host_engine_relay_never_follows_management_socket_symlink(tmp_path):
    reached = threading.Event()
    class Management(sandbox.socketserver.BaseRequestHandler):
        def handle(self):
            reached.set()
            self.request.sendall(b"host authority")
    management_path = tmp_path / "host-management.sock"
    management = sandbox.ThreadedUnixServer(str(management_path), Management)
    sandbox.serve(management)
    runtime = tmp_path / "runtime"
    runtime.mkdir()
    impostor = runtime / "s"
    impostor.symlink_to(management_path)
    relay = sandbox.ThreadedTCPServer(("127.0.0.1", 0), sandbox.RelayHandler)
    relay.destination = str(impostor)
    sandbox.serve(relay)
    try:
        with socket.create_connection(relay.server_address, timeout=2) as client:
            client.settimeout(2)
            assert client.recv(1024) == b""
        assert not reached.is_set(), "desktop relay connected to a privileged host socket"
    finally:
        relay.shutdown()
        relay.server_close()
        management.shutdown()
        management.server_close()


def test_broker_real_socket_denies_private_destination(config):
    value, filename = config
    Path(value["policy_file"]).write_text('{"domains": ["127.0.0.1"], "ports": [80]}')
    server = sandbox.ThreadedUnixServer(str(filename.parent / "broker.sock"), sandbox.BrokerHandler)
    server.policy = sandbox.Policy(value["policy_file"])
    sandbox.serve(server)
    try:
        with socket.socket(socket.AF_UNIX) as client:
            client.settimeout(3)
            client.connect(server.server_address)
            client.sendall(b"CONNECT 127.0.0.1:80 HTTP/1.1\r\n\r\n")
            assert client.recv(4096).startswith(b"HTTP/1.1 403")
    finally:
        server.shutdown()
        server.server_close()


def test_quiet_tunnel_stops_after_revocation():
    left, peer_left = socket.socketpair()
    right, peer_right = socket.socketpair()
    permit = threading.Event()
    permit.set()
    thread = threading.Thread(target=sandbox.pump, args=(left, right), kwargs={"permitted": permit.is_set})
    thread.start()
    try:
        peer_left.sendall(b"hello")
        peer_right.settimeout(2)
        assert peer_right.recv(5) == b"hello"
        permit.clear()
        thread.join(timeout=1)
        assert not thread.is_alive()
    finally:
        permit.clear()
        for item in (left, peer_left, right, peer_right):
            item.close()
        thread.join(timeout=1)


@pytest.mark.skipif(os.environ.get("CINDRO_TEST_REAL_DESKTOP_SANDBOX") != "1",
                    reason="requires Linux user namespaces outside restricted command sandboxes")
def test_real_compositor_app_cannot_impersonate_engine(config):
    value, filename = config
    # Keep the real Unix endpoint comfortably below Linux's 108-byte limit.
    with tempfile.TemporaryDirectory(prefix="cindro-uds-", dir="/tmp") as directory:
        runtime = Path(directory) / "runtime"
        endpoint = runtime / ".e" / "12345"
        endpoint.mkdir(parents=True)
        destination = endpoint / "s"
        class Echo(sandbox.socketserver.BaseRequestHandler):
            def handle(self):
                self.request.sendall(b"trusted-engine")
        server = sandbox.ThreadedUnixServer(str(destination), Echo)
        sandbox.serve(server)
        try:
            value["runtime_dir"] = str(runtime)
            value["command"] = ["/usr/bin/python3", "-c", f"""import os,socket
from pathlib import Path
p=Path({str(destination)!r})
for operation in (p.unlink, lambda: (p.parent/'forged').write_text('bad'),
                  lambda: p.parent.rename(p.parent.with_name('replaced')),
                  lambda: p.parent.parent.rename(p.parent.parent.with_name('replaced'))):
 try: operation()
 except OSError: pass
 else: raise RuntimeError('application could replace engine endpoint')
s=socket.socket(socket.AF_UNIX); s.connect(str(p))
assert s.recv(100)==b'trusted-engine'
print('engine-endpoint-readonly-and-connectable')
"""]
            filename.write_text(json.dumps(value))
            result = subprocess.run(["/usr/bin/python3", str(SCRIPT), "--config", str(filename)],
                                    capture_output=True, text=True, timeout=20)
            assert result.returncode == 0, result.stderr
            assert "engine-endpoint-readonly-and-connectable" in result.stdout
            assert destination.exists()
        finally:
            server.shutdown()
            server.server_close()


@pytest.mark.skipif(os.environ.get("CINDRO_TEST_REAL_DESKTOP_SANDBOX") != "1",
                    reason="requires Linux user namespaces outside restricted command sandboxes")
def test_real_namespace_cannot_read_host_authority_or_other_bot(config):
    value, filename = config
    secret = filename.parent / "host-secret"
    secret.write_text("private")
    probe = ("import os,socket,pathlib; "
             f"assert not pathlib.Path({str(secret)!r}).exists(); "
             "assert not pathlib.Path('/sys/fs/cgroup').exists(); "
             "assert 'CINDRO_TEST_HOST_SECRET' not in os.environ; "
             "assert len(list(pathlib.Path('/proc').glob('[0-9]*'))) < 10; "
             "s=socket.socket(); s.settimeout(.2); "
             "assert s.connect_ex(('1.1.1.1',443)) != 0; "
             "pathlib.Path.home().joinpath('persisted').write_text('ok'); print('isolated')")
    value["command"] = ["/usr/bin/python3", "-c", probe]
    filename.write_text(json.dumps(value))
    result = subprocess.run(["/usr/bin/python3", str(SCRIPT), "--config", str(filename)],
                            capture_output=True, text=True, timeout=20,
                            env={**os.environ, "CINDRO_TEST_HOST_SECRET": "must-not-cross"})
    assert result.returncode == 0, result.stderr
    assert "isolated" in result.stdout
    assert (Path(value["home_dir"]) / "persisted").read_text() == "ok"


@pytest.mark.skipif(os.environ.get("CINDRO_TEST_REAL_DESKTOP_SANDBOX") != "1",
                    reason="requires Linux user namespaces outside restricted command sandboxes")
def test_real_core_crash_kills_desktop_descendants(config):
    value, filename = config
    heartbeat = Path(value["home_dir"]) / "heartbeat"
    value["command"] = ["/usr/bin/python3", "-c",
        "import pathlib,time\nwhile True:\n pathlib.Path.home().joinpath('heartbeat').write_text(str(time.monotonic()))\n time.sleep(.05)"]
    filename.write_text(json.dumps(value))
    daemon = ("import os,pathlib,subprocess,time\n"
              f"p=subprocess.Popen(['/usr/bin/python3',{str(SCRIPT)!r},'--config',{str(filename)!r}],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)\n"
              "deadline=time.monotonic()+5\n"
              f"while not pathlib.Path({str(heartbeat)!r}).exists():\n"
              " if time.monotonic()>deadline: p.kill(); raise SystemExit(2)\n"
              " time.sleep(.02)\n"
              "os._exit(0)\n")
    result = subprocess.run(["/usr/bin/python3", "-c", daemon], timeout=10)
    assert result.returncode == 0
    time.sleep(.4)
    last = heartbeat.read_text()
    time.sleep(.3)
    assert heartbeat.read_text() == last, "desktop survived death of its owning Core process"


def chromium_namespace_diagnostics(value, filename):
    """Reproduce Chromium's clone/map/drop-caps/unshare probe after a failure.

    This runs separately from Chromium: tracing a browser can itself prevent
    sandbox setup. Never include environment variables or application data.
    """
    probe = r'''
import ctypes, json, os, platform, signal
from pathlib import Path
libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long
CLONE_NEWUSER = 0x10000000
def snapshot(stage, **details):
    result = {"stage": stage, **details}
    for name in ("uid_map", "gid_map", "setgroups", "attr/current"):
        try: result[name] = Path("/proc/self", name).read_text().strip()
        except OSError as error: result[name] = str(error)
    for name in ("user", "pid", "mnt"):
        try: result["ns/" + name] = os.readlink("/proc/self/ns/" + name)
        except OSError as error: result["ns/" + name] = str(error)
    wanted = {"Uid", "Gid", "NSpid", "CapInh", "CapPrm", "CapEff", "CapBnd", "NoNewPrivs", "Seccomp", "Seccomp_filters"}
    for line in Path("/proc/self/status").read_text().splitlines():
        key, _, text = line.partition(":")
        if key in wanted: result[key] = text.strip()
    for name in ("kernel/unprivileged_userns_clone", "kernel/apparmor_restrict_unprivileged_userns", "user/max_user_namespaces"):
        try: result["sys/" + name] = Path("/proc/sys", name).read_text().strip()
        except OSError as error: result["sys/" + name] = str(error)
    print(json.dumps(result), flush=True)
def failure(stage, error=None):
    number = ctypes.get_errno() if error is None else error.errno
    snapshot(stage, errno=number, error=os.strerror(number))
    os._exit(1)
snapshot("before_clone", resuid=os.getresuid(), resgid=os.getresgid())
uid, gid = os.getuid(), os.getgid()
clone_number = {"x86_64": 56, "aarch64": 220}.get(platform.machine())
if clone_number is None:
    raise RuntimeError("unsupported diagnostic architecture: " + platform.machine())
pid = libc.syscall(clone_number, CLONE_NEWUSER | signal.SIGCHLD, 0, 0, 0, 0)
if pid == -1: failure("clone_newuser_failed")
if pid == 0:
    snapshot("after_clone")
    for name, text in (("setgroups", "deny"), ("gid_map", f"{gid} {gid} 1"), ("uid_map", f"{uid} {uid} 1")):
        try: Path("/proc/self", name).write_text(text)
        except OSError as error: failure("write_" + name + "_failed", error)
    snapshot("after_mapping")
    class Header(ctypes.Structure):
        _fields_ = [("version", ctypes.c_uint32), ("pid", ctypes.c_int)]
    class Data(ctypes.Structure):
        _fields_ = [("effective", ctypes.c_uint32), ("permitted", ctypes.c_uint32), ("inheritable", ctypes.c_uint32)]
    header, data = Header(0x20080522, 0), (Data * 2)()
    if libc.capset(ctypes.byref(header), ctypes.byref(data)) != 0: failure("drop_capabilities_failed")
    snapshot("after_drop_capabilities")
    if libc.unshare(CLONE_NEWUSER) != 0: failure("nested_unshare_newuser_failed")
    snapshot("nested_unshare_newuser_succeeded")
    os._exit(0)
_, status = os.waitpid(pid, 0)
snapshot("probe_completed", child_status=status)
raise SystemExit(os.waitstatus_to_exitcode(status))
'''
    output = []
    for label, command in (("outside_desktop", ["/usr/bin/python3", "-c", probe]),
                           ("inside_desktop", None)):
        if command is None:
            diagnostic = dict(value, command=["/usr/bin/python3", "-c", probe])
            path = filename.with_suffix(".namespace-diagnostic.json")
            path.write_text(json.dumps(diagnostic))
            command = ["/usr/bin/python3", str(SCRIPT), "--config", str(path)]
        try:
            result = subprocess.run(command, capture_output=True, text=True, timeout=10)
            output.append(f"{label}: exit={result.returncode}\n{result.stdout}\n{result.stderr}")
        except subprocess.TimeoutExpired:
            output.append(label + ": namespace diagnostic timed out")
    return "\n".join(output)


@pytest.mark.skipif(os.environ.get("CINDRO_TEST_REAL_DESKTOP_SANDBOX") != "1",
                    reason="requires Linux namespaces and Chromium")
def test_real_chromium_retains_security_sandbox(config):
    chromium = shutil.which("chromium") or shutil.which("chromium-browser")
    if not chromium:
        pytest.skip("Chromium is not installed")
    value, filename = config
    value["command"] = [chromium, "--headless=new", "--disable-gpu", "--no-first-run",
        "--disable-setuid-sandbox", "--allow-chrome-scheme-url",
        "--no-default-browser-check", "--disable-background-networking", "--timeout=5000",
        "--proxy-server=http://127.0.0.1:3128", "--dump-dom",
        "--user-data-dir=" + str(Path(value["home_dir"]) / "profile"),
        "chrome://sandbox"]
    filename.write_text(json.dumps(value))
    result = subprocess.run(["/usr/bin/python3", str(SCRIPT), "--config", str(filename)],
                            capture_output=True, text=True, timeout=15)
    if result.returncode:
        pytest.fail(result.stderr + "\nChromium namespace diagnostics:\n" + chromium_namespace_diagnostics(value, filename))
    rows = dict(re.findall(r"<tr>\s*<td[^>]*>(.*?)</td>\s*<td[^>]*>(.*?)</td>\s*</tr>", result.stdout, re.S))
    assert rows.get("Layer 1 Sandbox") == "Namespace" or rows.get("Namespace sandbox") == "Yes", rows
    for mechanism in ("PID namespaces", "Network namespaces", "Seccomp-BPF sandbox"):
        assert rows.get(mechanism) == "Yes", rows
    assert "You are adequately sandboxed" in result.stdout
    assert not any(flag in value["command"] for flag in
        ("--no-sandbox", "--disable-namespace-sandbox", "--disable-seccomp-filter-sandbox", "--no-zygote-sandbox"))
