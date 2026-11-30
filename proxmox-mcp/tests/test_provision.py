"""provision.py (E03.02) against a mocked Proxmox VE API.

Nothing here talks to a real Proxmox host. FakePve answers the subset of the PVE
API provision.py uses and records every request, so the tests can assert both
what was sent and -- for the refusal paths -- that NO write reached the API.
"""

from __future__ import annotations

import io
import json
import os
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from proxmox_mcp import provision as pv

TOKEN_ID = "cindro@pve!provision"
SECRET = "0b9e5c7e-1111-2222-3333-444455556666"
IMAGE = "Fedora-Cloud-Base-Generic-44-1.7.x86_64.qcow2"
SHA = "ab" * 32


class FakePve:
    """In-memory PVE: one node, a VM table, tasks, storage content, guest agent."""

    def __init__(self, vms=None, image=True, fail_task=False, agent_ifaces=None):
        self.node = "pve"
        self.vms = {int(v["vmid"]): dict(v) for v in (vms or [])}
        self.configs = {vmid: {"cpu": v.get("cpu", "host"), "cores": v.get("cores", 2), "memory": "4096",
                               "name": v["name"]} for vmid, v in self.vms.items()}
        self.import_content = [{"volid": f"local:import/{IMAGE}"}] if image else []
        self.fail_task = fail_task
        self.agent_ifaces = agent_ifaces
        self.requests = []          # (method, path, params, headers)
        self.tasks = {}

    # transport(method, url, headers, body) -> (status, bytes)
    def __call__(self, method, url, headers, body):
        parsed = urllib.parse.urlsplit(url)
        path = parsed.path.split("/api2/json", 1)[-1]
        params = dict(urllib.parse.parse_qsl(body.decode() if body else parsed.query))
        self.requests.append((method, path, params, headers))
        status, data = self.route(method, path, params)
        return status, json.dumps({"data": data} if status < 400 else {"message": data}).encode()

    @property
    def writes(self):
        return [(m, p, prm) for m, p, prm, _ in self.requests if m != "GET"]

    def _task(self, kind):
        upid = f"UPID:pve:0000{len(self.tasks):04d}:{kind}:root@pam:"
        self.tasks[upid] = "fail" if self.fail_task else "OK"
        return upid

    def route(self, method, path, p):
        n = self.node
        if method == "GET" and path == "/nodes":
            return 200, [{"node": n, "status": "online"}]
        if method == "GET" and path == "/cluster/resources":
            return 200, [dict(v, type="qemu", node=n) for v in self.vms.values()]
        if method == "GET" and path == "/cluster/nextid":
            return 200, str(max([100] + [k + 1 for k in self.vms]))
        if method == "GET" and path == f"/nodes/{n}/storage/local/content":
            return 200, self.import_content
        if method == "GET" and path.startswith(f"/nodes/{n}/tasks/"):
            upid = urllib.parse.unquote(path.split("/tasks/", 1)[1].rsplit("/status", 1)[0])
            res = self.tasks.get(upid)
            return 200, {"status": "stopped", "exitstatus": "OK" if res == "OK" else "command failed"}
        if method == "POST" and path == f"/nodes/{n}/qemu":
            vmid = int(p["vmid"])
            self.vms[vmid] = {"vmid": vmid, "name": p["name"], "status": "stopped"}
            self.configs[vmid] = dict(p)
            return 200, self._task("qmcreate")
        if method == "POST" and path.endswith("/clone"):
            vmid = int(p["newid"])
            self.vms[vmid] = {"vmid": vmid, "name": p["name"], "status": "stopped"}
            self.configs[vmid] = {"name": p["name"]}
            return 200, self._task("qmclone")
        parts = path.split("/")
        if len(parts) >= 5 and parts[3] == "qemu":
            vmid = int(parts[4])
            rest = "/".join(parts[5:])
            if vmid not in self.vms:
                return 500, f"VM {vmid} does not exist"
            if method == "POST" and rest == "config":
                self.configs[vmid].update(p)
                return 200, None
            if method == "GET" and rest == "config":
                return 200, self.configs[vmid]
            if method == "PUT" and rest == "resize":
                return 200, None
            if method == "POST" and rest == "status/start":
                self.vms[vmid]["status"] = "running"
                return 200, self._task("qmstart")
            if method == "GET" and rest == "agent/network-get-interfaces":
                if self.agent_ifaces is None:
                    return 500, "QEMU guest agent is not running"
                return 200, {"result": self.agent_ifaces}
        return 501, f"FakePve: no route for {method} {path}"


@pytest.fixture()
def token_file(tmp_path):
    f = tmp_path / "pve-token.json"
    f.write_text(json.dumps({"token_id": TOKEN_ID, "secret": SECRET}))
    os.chmod(f, 0o600)
    return str(f)


@pytest.fixture()
def key_file(tmp_path):
    f = tmp_path / "id.pub"
    f.write_text("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample cindro-core-installer\n")
    return str(f)


def run(argv, fake, token_file, confirm=None, fetch=None):
    out = io.StringIO()
    rc = pv.main(["--token-file", token_file, "--api-url", "https://pve.test:8006/api2/json"] + argv,
                 transport=fake, confirm=confirm, out=out, fetch=fetch)
    return rc, out.getvalue()


CREATE = ["create", "--vcpus", "4", "--memory-mb", "12288", "--disk-gb", "80", "--image-filename", IMAGE]


# --------------------------------------------------------------------------- confirmation

def test_refuses_without_confirmation_and_writes_nothing(token_file, key_file):
    fake = FakePve()
    asked = []
    rc, _ = run(CREATE + ["--ssh-key-file", key_file], fake, token_file,
                confirm=lambda plan: asked.append(plan) or False)
    assert rc == 3                      # refused
    assert len(asked) == 1              # it did ask, once
    assert asked[0]["cpu"] == "host" and asked[0]["vcpus"] == 4
    assert fake.writes == []            # and changed nothing on the host


def test_no_terminal_means_no(capsys):
    plan = {"vmid": 105, "node": "pve", "cpu": "host", "vcpus": 4, "memory_mb": 12288, "disk_gb": 80, "steps": []}
    assert pv.tty_confirm(plan, stream_in=io.StringIO("")) is False
    assert pv.tty_confirm(plan, stream_in=io.StringIO("n\n")) is False
    assert pv.tty_confirm(plan, stream_in=io.StringIO("yes please\n")) is False   # only y / yes
    assert pv.tty_confirm(plan, stream_in=io.StringIO("y\n")) is True
    assert pv.tty_confirm(plan, stream_in=io.StringIO("YES\n")) is True


def test_create_after_yes_builds_the_sized_vm_with_cpu_host(token_file, key_file):
    fake = FakePve()
    rc, out = run(CREATE + ["--ssh-key-file", key_file], fake, token_file, confirm=lambda plan: True)
    assert rc == 0, out
    methods = [(m, p) for m, p, _ in fake.writes]
    assert methods == [("POST", "/nodes/pve/qemu"), ("PUT", "/nodes/pve/qemu/100/resize"),
                       ("POST", "/nodes/pve/qemu/100/status/start")]
    create = fake.writes[0][2]
    assert create["cpu"] == "host" and create["cores"] == "4" and create["sockets"] == "1"
    assert create["memory"] == "12288" and create["name"] == "cindro-core"
    assert create["scsi0"] == f"local-lvm:0,import-from=local:import/{IMAGE},discard=on,iothread=1"
    assert create["ide2"] == "local-lvm:cloudinit" and create["agent"] == "enabled=1"
    assert create["ipconfig0"] == "ip=dhcp" and create["ciuser"] == "cindro-admin"
    # the SSH key travels URL-encoded inside the form value, as PVE expects
    assert urllib.parse.unquote(create["sshkeys"]).startswith("ssh-ed25519 AAAAC3")
    assert fake.writes[1][2] == {"disk": "scsi0", "size": "80G"}
    # token auth on every request, never a ticket/password
    assert all(h["Authorization"] == f"PVEAPIToken={TOKEN_ID}={SECRET}" for *_, h in fake.requests)
    assert "cpu host, 4 vCPU, 12288 MB, 80 GB" in out


def test_template_clone_path(token_file):
    fake = FakePve(vms=[{"vmid": 9000, "name": "fedora-kde-template"}])
    rc, out = run(["create", "--template-vmid", "9000", "--vcpus", "6", "--yes"], fake, token_file)
    assert rc == 0, out
    assert [(m, p) for m, p, _ in fake.writes] == [
        ("POST", "/nodes/pve/qemu/9000/clone"), ("POST", "/nodes/pve/qemu/9001/config"),
        ("PUT", "/nodes/pve/qemu/9001/resize"), ("POST", "/nodes/pve/qemu/9001/status/start")]
    assert fake.writes[0][2]["full"] == "1"
    assert fake.writes[1][2]["cpu"] == "host" and fake.writes[1][2]["cores"] == "6"
    assert fake.vms[9000]["name"] == "fedora-kde-template"   # the template is untouched


# --------------------------------------------------------------------------- safety rails

@pytest.mark.parametrize("vcpus", ["0", "7", "16"])
def test_vcpus_outside_the_r710_budget_are_refused(token_file, vcpus):
    fake = FakePve()
    rc, _ = run(["create", "--vcpus", vcpus, "--image-filename", IMAGE, "--yes"], fake, token_file)
    assert rc == 1 and fake.writes == []


def test_cpu_type_is_not_a_parameter():
    with pytest.raises(SystemExit):
        pv.build_parser().parse_args(["create", "--cpu", "kvm64"])
    assert pv.VmSpec(image_volume="x:import/y.qcow2").config()["cpu"] == "host"


def test_existing_vm_is_reported_and_left_alone(token_file):
    fake = FakePve(vms=[{"vmid": 120, "name": "cindro-core", "cpu": "host", "status": "running"}])
    rc, out = run(CREATE + ["--yes"], fake, token_file)
    assert rc == 0 and "already exists (id 120): nothing changed" in out
    assert fake.writes == []
    # and a second run is identical: idempotent
    rc2, out2 = run(CREATE + ["--yes"], fake, token_file)
    assert (rc2, fake.writes) == (0, []) and out2 == out


def test_vmid_owned_by_another_vm_is_refused(token_file):
    fake = FakePve(vms=[{"vmid": 104, "name": "pve-ubuntu-runner-1"}])
    rc, _ = run(CREATE + ["--vmid", "104", "--yes"], fake, token_file)
    assert rc == 3 and fake.writes == []


def test_dry_run_prints_calls_and_writes_nothing(token_file, key_file):
    fake = FakePve()
    rc, out = run(CREATE + ["--ssh-key-file", key_file, "--yes", "--dry-run"], fake, token_file)
    assert rc == 0
    assert fake.writes == []
    assert "would call POST /nodes/pve/qemu" in out and '"cpu": "host"' in out
    assert "<ssh key>" in out and "AAAAC3" not in out


def test_missing_image_is_an_error_before_any_write(token_file):
    fake = FakePve(image=False)
    rc, _ = run(CREATE + ["--yes"], fake, token_file)
    assert rc == 1 and fake.writes == []


def test_failed_task_stops_the_run(token_file):
    fake = FakePve(fail_task=True)
    rc, _ = run(CREATE + ["--yes"], fake, token_file)
    assert rc == 1
    assert [(m, p) for m, p, _ in fake.writes] == [("POST", "/nodes/pve/qemu")]   # stopped after the failed task


def test_status_flags_a_vm_without_cpu_host(token_file, capsys):
    fake = FakePve(vms=[{"vmid": 120, "name": "cindro-core", "cpu": "kvm64", "status": "running"}])
    rc, out = run(["status"], fake, token_file)
    assert rc == 2 and json.loads(out)["cpu"] == "kvm64"
    assert "never modifies an existing VM" in capsys.readouterr().err
    assert fake.writes == []


def test_token_file_must_be_private(tmp_path):
    f = tmp_path / "tok.json"
    f.write_text(json.dumps({"token_id": TOKEN_ID, "secret": SECRET}))
    os.chmod(f, 0o644)
    with pytest.raises(pv.ProvisionError, match="readable by others"):
        pv.load_token(str(f))


def test_bad_token_id_rejected():
    with pytest.raises(pv.ProvisionError):
        pv.PveApi("https://x/api2/json", "root@pam", SECRET, transport=FakePve())


# --------------------------------------------------------------------------- guest agent / IP

def test_ip_skips_loopback_linklocal_and_tailnet(token_file):
    ifaces = [
        {"name": "lo", "ip-addresses": [{"ip-address-type": "ipv4", "ip-address": "127.0.0.1"}]},
        {"name": "tailscale0", "ip-addresses": [{"ip-address-type": "ipv4", "ip-address": "100.101.102.103"}]},
        {"name": "eth0", "ip-addresses": [{"ip-address-type": "ipv6", "ip-address": "fe80::1"},
                                          {"ip-address-type": "ipv4", "ip-address": "169.254.3.4"},
                                          {"ip-address-type": "ipv4", "ip-address": "192.168.1.57"}]},
    ]
    fake = FakePve(vms=[{"vmid": 120, "name": "cindro-core", "status": "running"}], agent_ifaces=ifaces)
    rc, out = run(["ip"], fake, token_file)
    assert (rc, out.strip()) == (0, "192.168.1.57")


def test_wait_ip_times_out_when_agent_never_answers(token_file):
    fake = FakePve(vms=[{"vmid": 120, "name": "cindro-core", "status": "running"}], agent_ifaces=None)
    api = pv.PveApi("https://pve.test:8006/api2/json", TOKEN_ID, SECRET, transport=fake)
    prov = pv.Provisioner(api, node="pve", sleep=lambda s: None)
    with pytest.raises(pv.ProvisionError, match="guest-agent"):
        prov.wait_ip(pv.VmSpec(), timeout=0.05, poll=0.01)


# --------------------------------------------------------------------------- Fedora image

CHECKSUM = f"""# Fedora 44 Cloud x86_64
SHA256 (Fedora-Cloud-Base-AmazonEC2-44-1.7.x86_64.raw.xz) = {"cd" * 32}
SHA256 ({IMAGE}) = {SHA}
SHA256 (Fedora-Cloud-Base-UEFI-UKI-44-1.7.x86_64.qcow2) = {"ef" * 32}
"""


def test_resolve_fedora_image_from_checksum_file():
    pages = {
        "https://dl.fedoraproject.org/pub/fedora/linux/releases/44/Cloud/x86_64/images/":
            '<a href="Fedora-Cloud-44-1.7-x86_64-CHECKSUM">CHECKSUM</a>',
        "https://dl.fedoraproject.org/pub/fedora/linux/releases/44/Cloud/x86_64/images/Fedora-Cloud-44-1.7-x86_64-CHECKSUM":
            CHECKSUM,
    }
    got = pv.resolve_fedora_image(44, fetch=pages.__getitem__)
    assert got == {"url": "https://dl.fedoraproject.org/pub/fedora/linux/releases/44/Cloud/x86_64/images/" + IMAGE,
                   "filename": IMAGE, "sha256": SHA, "dir": "/var/lib/vz/import"}


def test_custom_image_needs_a_checksum():
    with pytest.raises(pv.ProvisionError, match="unverified"):
        pv.resolve_fedora_image(44, url="https://example.test/fedora-kde.qcow2")
    ok = pv.resolve_fedora_image(44, url="https://example.test/fedora-kde.qcow2", sha256=SHA)
    assert ok["filename"] == "fedora-kde.qcow2"


# --------------------------------------------------------------------------- the real HTTP path

def test_real_urllib_transport_against_a_local_fake_api(token_file):
    """No injected transport: provision.py's own urllib code talks HTTP to a local server."""
    fake = FakePve()

    class Handler(BaseHTTPRequestHandler):
        def _go(self):
            n = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(n) if n else None
            status, raw = fake(self.command, f"http://x{self.path}", dict(self.headers), body)
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(raw)
        do_GET = do_POST = do_PUT = _go

        def log_message(self, *a):
            pass

    srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        out = io.StringIO()
        rc = pv.main(["--token-file", token_file, "--api-url", f"http://127.0.0.1:{srv.server_port}/api2/json"]
                     + CREATE + ["--yes"], out=out)
    finally:
        srv.shutdown()
    assert rc == 0, out.getvalue()
    assert fake.vms[100]["status"] == "running" and fake.configs[100]["cpu"] == "host"
    assert all(h.get("Authorization") == f"PVEAPIToken={TOKEN_ID}={SECRET}" for *_, h in fake.requests)


def test_loopback_tls_accepts_proxmox_ca_without_key_usage_but_checks_identity(tmp_path, monkeypatch):
    """Exercise the actual TLS handshake with a Proxmox-style CA and leaf."""
    import ssl
    import subprocess

    def openssl(*args):
        subprocess.run(['openssl', *args], cwd=tmp_path, check=True, capture_output=True)

    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
            '-subj', '/CN=Test CA', '-keyout', 'ca.key', '-out', 'ca.pem',
            '-addext', 'basicConstraints=critical,CA:TRUE')
    openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost',
            '-keyout', 'server.key', '-out', 'server.csr')
    (tmp_path / 'ext').write_text('subjectAltName=DNS:localhost\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n')
    openssl('x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key',
            '-CAcreateserial', '-days', '1', '-out', 'server.pem', '-extfile', 'ext')
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{"data": "ok"}')
        def log_message(self, *args):
            pass
    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(tmp_path / 'server.pem', tmp_path / 'server.key')
    server.socket = ctx.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    original = ssl.create_default_context
    def strict_context(*args, **kwargs):
        ctx = original(*args, **kwargs)
        ctx.verify_flags |= ssl.VERIFY_X509_STRICT
        return ctx
    monkeypatch.setattr(ssl, 'create_default_context', strict_context)
    try:
        base = f'https://localhost:{server.server_port}/api2/json'
        assert pv.PveApi(base, TOKEN_ID, SECRET, ca_file=str(tmp_path / 'ca.pem')).get('/nodes') == 'ok'
        with pytest.raises(pv.ProvisionError, match='certificate verify failed'):
            pv.PveApi(base.replace('localhost', '127.0.0.1'), TOKEN_ID, SECRET,
                      ca_file=str(tmp_path / 'ca.pem')).get('/nodes')
        with pytest.raises(pv.ProvisionError, match='certificate verify failed'):
            pv.PveApi(base, TOKEN_ID, SECRET, ca_file=None).get('/nodes')
    finally:
        server.shutdown()
        server.server_close()


def test_remote_api_keeps_strict_verification(tmp_path, monkeypatch):
    import ssl
    original = ssl.create_default_context
    contexts = []
    def strict_context(*args, **kwargs):
        ctx = original(*args, **kwargs)
        ctx.verify_flags |= ssl.VERIFY_X509_STRICT
        contexts.append(ctx)
        return ctx
    monkeypatch.setattr(ssl, 'create_default_context', strict_context)
    pv.PveApi('https://remote.example/api2/json', TOKEN_ID, SECRET)
    assert contexts[0].verify_flags & ssl.VERIFY_X509_STRICT
