"""Create the cindro-core VM through the Proxmox VE API with an API token (E03.02).

Unlike proxmox_ops.py (root shelling out to qm/pvesh), this module never runs a
Proxmox CLI: every read and write is an HTTPS call to the PVE API authenticated
with a least-privilege API token (``cindro@pve!provision``, created once by the
installer after you say yes). It is stdlib-only on purpose, so the installer can
run it with the Proxmox host's own python3 before any venv exists:

    python3 provision.py --token-file /root/.config/cindro/pve-token.json plan   --vcpus 4 ...
    python3 provision.py --token-file ...                               create --vcpus 4 ...   # asks y/N
    python3 provision.py --token-file ...                               status --name cindro-core
    python3 provision.py --token-file ...                               wait-ip --name cindro-core

Safety rules (each one is unit-tested in tests/test_provision.py):

* ``create`` changes nothing until you answer an explicit ``y`` (or pass
  ``--yes``, which the installer does only after its own y/N); without a terminal
  and without ``--yes`` it refuses. ``--dry-run`` prints the API calls only.
* The VM's CPU type is always ``host`` (the R710 has no AVX; Node and the pinned
  Claude Code need SSE4.2/POPCNT, which ``kvm64`` hides). It is not a parameter.
* vCPUs are capped at 6 (DECISIONS.md E00.11: 4 vCPU, 6 max).
* An existing VM is never modified: if the id or name is taken by another VM the
  run refuses; if our VM already exists it reports "exists" and changes nothing.
"""

from __future__ import annotations

import argparse
import ipaddress
import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

DEFAULT_API = "https://127.0.0.1:8006/api2/json"
DEFAULT_CA = "/etc/pve/pve-root-ca.pem"
CPU_TYPE = "host"           # never configurable (see module docstring)
MAX_VCPUS = 6               # DECISIONS.md E00.11
MIN_MEMORY_MB = 4096
MIN_DISK_GB = 32
FEDORA_MIRROR = "https://dl.fedoraproject.org/pub/fedora/linux/releases"
IMPORT_DIR = "/var/lib/vz/import"   # the 'local' dir storage's import/ folder


class ProvisionError(RuntimeError):
    pass


class Refused(ProvisionError):
    """The user (or the safety rules) said no; nothing was changed."""


# --------------------------------------------------------------------------- API client

def _is_loopback(host: str) -> bool:
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


class PveApi:
    """Minimal PVE API client. ``transport`` is injectable for tests:
    ``transport(method, url, headers, body_bytes) -> (status, body_bytes)``."""

    def __init__(self, base_url: str, token_id: str, secret: str, ca_file: Optional[str] = None,
                 transport: Optional[Callable] = None, dry_run: bool = False, out=None):
        if not re.fullmatch(r"[^@!\s]+@[^@!\s]+![A-Za-z0-9_-]+", token_id or ""):
            raise ProvisionError(f"bad token id {token_id!r} (want user@realm!tokenname)")
        if not secret:
            raise ProvisionError("empty API token secret")
        self.base = base_url.rstrip("/")
        self._auth = f"PVEAPIToken={token_id}={secret}"
        self.dry_run = dry_run
        self.out = out or sys.stdout
        self.calls: list[tuple[str, str, dict]] = []   # every write, for --dry-run and tests
        if transport is None:
            ctx = None
            if self.base.startswith("https://"):
                has_ca = bool(ca_file and os.path.isfile(ca_file))
                ctx = ssl.create_default_context(cafile=ca_file if has_ca else None)
                host = urllib.parse.urlsplit(self.base).hostname
                # Proxmox's local CA lacks keyUsage. Relax only this check for the
                # loopback API when its CA is explicitly supplied; retain chain
                # and hostname verification and normal strictness for remote APIs.
                if has_ca and (host == "localhost" or (host and _is_loopback(host))):
                    ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
            transport = _urllib_transport(ctx)
        self._transport = transport

    def _req(self, method: str, path: str, params: Optional[dict] = None) -> Any:
        url = self.base + path
        body = None
        headers = {"Authorization": self._auth, "Accept": "application/json"}
        params = {k: v for k, v in (params or {}).items() if v is not None}
        if method == "GET" and params:
            url += "?" + urllib.parse.urlencode(params)
        elif params:
            body = urllib.parse.urlencode(params).encode()
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        status, raw = self._transport(method, url, headers, body)
        try:
            doc = json.loads(raw.decode() or "{}")
        except ValueError:
            doc = {}
        if status >= 400:
            msg = doc.get("message") or doc.get("errors") or raw[:200].decode(errors="replace")
            raise ProvisionError(f"{method} {path} -> HTTP {status}: {msg}")
        return doc.get("data")

    def get(self, path: str, params: Optional[dict] = None) -> Any:
        return self._req("GET", path, params)

    def write(self, method: str, path: str, params: Optional[dict] = None) -> Any:
        self.calls.append((method, path, dict(params or {})))
        if self.dry_run:
            shown = {k: ("<ssh key>" if k == "sshkeys" else v) for k, v in (params or {}).items()}
            print(f"  would call {method} {path} {json.dumps(shown, sort_keys=True)}", file=self.out)
            return None
        return self._req(method, path, params)

    def wait_task(self, node: str, upid: Optional[str], timeout: float = 900, poll: float = 2.0,
                  sleep: Callable[[float], None] = time.sleep) -> None:
        if not upid or self.dry_run:
            return
        deadline = time.monotonic() + timeout
        quoted = urllib.parse.quote(upid, safe="")
        while True:
            st = self.get(f"/nodes/{node}/tasks/{quoted}/status") or {}
            if st.get("status") == "stopped":
                if st.get("exitstatus") != "OK":
                    raise ProvisionError(f"task {upid} failed: {st.get('exitstatus')}")
                return
            if time.monotonic() > deadline:
                raise ProvisionError(f"task {upid} still running after {timeout:.0f}s")
            sleep(poll)


def _urllib_transport(ctx):
    def transport(method, url, headers, body):
        req = urllib.request.Request(url, data=body, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=60, context=ctx) as resp:
                return resp.status, resp.read()
        except urllib.error.HTTPError as exc:
            return exc.code, exc.read()
        except urllib.error.URLError as exc:
            raise ProvisionError(f"cannot reach the Proxmox API at {url.split('/api2')[0]}: {exc.reason}") from exc
    return transport


def load_token(path: str) -> tuple[str, str]:
    """Token file written by the installer: {"token_id": "...", "secret": "..."} (0600)."""
    try:
        st = os.stat(path)
    except OSError as exc:
        raise ProvisionError(f"no API token at {path}: run the installer's host-token step") from exc
    if st.st_mode & 0o077:
        raise ProvisionError(f"{path} is readable by others (mode {oct(st.st_mode & 0o777)}); chmod 600 it")
    with open(path, encoding="utf-8") as fh:
        doc = json.load(fh)
    return doc["token_id"], doc["secret"]


# --------------------------------------------------------------------------- the VM spec

@dataclass
class VmSpec:
    name: str = "cindro-core"
    vcpus: int = 4
    memory_mb: int = 12288
    disk_gb: int = 80
    storage: str = "local-lvm"
    bridge: str = "vmbr0"
    vmid: Optional[int] = None
    template_vmid: Optional[int] = None
    image_storage: str = "local"
    image_volume: Optional[str] = None   # e.g. local:import/Fedora-Cloud-Base-Generic-44-1.7.x86_64.qcow2
    ciuser: str = "cindro-admin"
    ssh_key: str = ""
    extra: dict = field(default_factory=dict)

    def validate(self) -> None:
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.-]{0,62}", self.name):
            raise ProvisionError(f"bad VM name {self.name!r}")
        if not 1 <= self.vcpus <= MAX_VCPUS:
            raise ProvisionError(f"vcpus {self.vcpus} outside 1..{MAX_VCPUS} (R710 budget, DECISIONS.md E00.11)")
        if self.memory_mb < MIN_MEMORY_MB:
            raise ProvisionError(f"memory {self.memory_mb} MB is below {MIN_MEMORY_MB}")
        if self.disk_gb < MIN_DISK_GB:
            raise ProvisionError(f"disk {self.disk_gb} GB is below {MIN_DISK_GB}")
        if self.template_vmid is None and not self.image_volume:
            raise ProvisionError("need a template VM (--template-vmid) or a cloud image volume")
        for k in ("storage", "bridge", "image_storage"):
            if not re.fullmatch(r"[A-Za-z0-9_.-]+", getattr(self, k)):
                raise ProvisionError(f"bad {k} {getattr(self, k)!r}")

    def config(self) -> dict:
        """The VM settings, identical for the clone and import paths."""
        cfg = {
            "name": self.name,
            "cpu": CPU_TYPE,
            "sockets": 1,
            "cores": self.vcpus,
            "memory": self.memory_mb,
            "agent": "enabled=1",
            "ostype": "l26",
            "scsihw": "virtio-scsi-single",
            "net0": f"virtio,bridge={self.bridge}",
            "ipconfig0": "ip=dhcp",
            "ciuser": self.ciuser,
            "onboot": 1,
            "serial0": "socket",
            "description": "cindro-core (Cindro server). Created by cindro-core-install.sh via the API token.",
            "tags": "cindro",
        }
        if self.ssh_key:
            # PVE wants the key URL-encoded inside the form value
            cfg["sshkeys"] = urllib.parse.quote(self.ssh_key.strip(), safe="")
        cfg.update(self.extra)
        return cfg


# --------------------------------------------------------------------------- Fedora image

def parse_fedora_checksum(text: str, release: int) -> tuple[str, str]:
    """(filename, sha256) of the Generic Cloud Base qcow2 in a Fedora CHECKSUM file."""
    pat = re.compile(r"^SHA256 \((Fedora-Cloud-Base-Generic-%d-[0-9.]+\.x86_64\.qcow2)\) = ([0-9a-f]{64})$" % release, re.M)
    hits = pat.findall(text)
    if not hits:
        raise ProvisionError(f"no Fedora {release} Cloud Base Generic qcow2 in the CHECKSUM file")
    return hits[-1]


def resolve_fedora_image(release: int, fetch: Optional[Callable[[str], str]] = None,
                         url: Optional[str] = None, sha256: Optional[str] = None) -> dict:
    """Where to download the cloud image from, its sha256 and the import file name.
    A custom --image-url must come with its --image-sha256: an unverified image is refused."""
    if url:
        if not (sha256 and re.fullmatch(r"[0-9a-f]{64}", sha256)):
            raise ProvisionError("--image-url needs --image-sha256 (64 hex chars): an unverified image is refused")
        fname = url.rsplit("/", 1)[-1]
        if not re.fullmatch(r"[A-Za-z0-9._-]+\.(qcow2|raw|img)", fname):
            raise ProvisionError(f"unexpected image file name {fname!r}")
        return {"url": url, "filename": fname, "sha256": sha256, "dir": IMPORT_DIR}
    base = f"{FEDORA_MIRROR}/{release}/Cloud/x86_64/images"
    fetch = fetch or (lambda u: urllib.request.urlopen(u, timeout=60).read().decode())  # noqa: S310
    listing = fetch(base + "/")
    names = re.findall(r'href="(Fedora-Cloud-%d-[0-9.]+-x86_64-CHECKSUM)"' % release, listing)
    if not names:
        raise ProvisionError(f"no CHECKSUM file for Fedora {release} at {base}")
    fname, sha = parse_fedora_checksum(fetch(f"{base}/{sorted(names)[-1]}"), release)
    return {"url": f"{base}/{fname}", "filename": fname, "sha256": sha, "dir": IMPORT_DIR}


# --------------------------------------------------------------------------- provisioning

class Provisioner:
    def __init__(self, api: PveApi, node: Optional[str] = None, out=None,
                 sleep: Callable[[float], None] = time.sleep):
        self.api = api
        self.out = out or sys.stdout
        self.sleep = sleep
        self.node = node or self._only_node()

    def _only_node(self) -> str:
        nodes = self.api.get("/nodes") or []
        names = sorted(n["node"] for n in nodes if n.get("node"))
        if not names:
            raise ProvisionError("the API lists no nodes")
        local = os.uname().nodename.split(".")[0]
        return local if local in names else names[0]

    def vms(self) -> list[dict]:
        return self.api.get("/cluster/resources", {"type": "vm"}) or []

    def find(self, spec: VmSpec) -> Optional[dict]:
        """Our VM, if it exists. Raises Refused when the id or name belongs to another VM."""
        by_name = [v for v in self.vms() if v.get("name") == spec.name and v.get("type") == "qemu"]
        if spec.vmid is not None:
            same_id = [v for v in self.vms() if int(v.get("vmid", -1)) == spec.vmid]
            if same_id and same_id[0].get("name") != spec.name:
                raise Refused(f"VM id {spec.vmid} is already used by '{same_id[0].get('name')}'; "
                              f"choose another --vmid (an existing VM is never modified)")
            if same_id:
                return same_id[0]
        if len(by_name) > 1:
            raise Refused(f"{len(by_name)} VMs are named '{spec.name}'; pass --vmid")
        if by_name and spec.vmid is not None and int(by_name[0]["vmid"]) != spec.vmid:
            raise Refused(f"a VM named '{spec.name}' already exists with id {by_name[0]['vmid']}")
        return by_name[0] if by_name else None

    def next_vmid(self) -> int:
        return int(self.api.get("/cluster/nextid"))

    def image_present(self, spec: VmSpec) -> bool:
        if not spec.image_volume:
            return spec.template_vmid is not None
        storage = spec.image_volume.split(":", 1)[0]
        content = self.api.get(f"/nodes/{self.node}/storage/{storage}/content", {"content": "import"}) or []
        return any(c.get("volid") == spec.image_volume for c in content)

    def plan(self, spec: VmSpec) -> dict:
        spec.validate()
        existing = self.find(spec)
        if existing:
            return {"action": "none", "reason": "exists", "vmid": int(existing["vmid"]), "node": self.node}
        vmid = spec.vmid if spec.vmid is not None else self.next_vmid()
        cfg = spec.config()
        steps = []
        if spec.template_vmid is not None:
            steps.append(("POST", f"/nodes/{self.node}/qemu/{spec.template_vmid}/clone",
                          {"newid": vmid, "name": spec.name, "full": 1, "storage": spec.storage}))
            steps.append(("POST", f"/nodes/{self.node}/qemu/{vmid}/config",
                          {k: v for k, v in cfg.items() if k != "name"}))
        else:
            create = dict(cfg, vmid=vmid,
                          scsi0=f"{spec.storage}:0,import-from={spec.image_volume},discard=on,iothread=1",
                          ide2=f"{spec.storage}:cloudinit", boot="order=scsi0")
            steps.append(("POST", f"/nodes/{self.node}/qemu", create))
        steps.append(("PUT", f"/nodes/{self.node}/qemu/{vmid}/resize", {"disk": "scsi0", "size": f"{spec.disk_gb}G"}))
        steps.append(("POST", f"/nodes/{self.node}/qemu/{vmid}/status/start", {}))
        return {"action": "create", "vmid": vmid, "node": self.node, "cpu": CPU_TYPE,
                "vcpus": spec.vcpus, "memory_mb": spec.memory_mb, "disk_gb": spec.disk_gb,
                "steps": [{"method": m, "path": p,
                           "params": {k: ("<ssh key>" if k == "sshkeys" else v) for k, v in prm.items()}}
                          for m, p, prm in steps],
                "_raw": steps}

    def create(self, spec: VmSpec, confirm: Callable[[dict], bool]) -> dict:
        plan = self.plan(spec)
        if plan["action"] == "none":
            print(f"VM '{spec.name}' already exists (id {plan['vmid']}): nothing changed.", file=self.out)
            return plan
        if not self.image_present(spec):
            raise ProvisionError(f"image {spec.image_volume} is not on storage yet (installer step host-image)")
        if not confirm(plan):
            raise Refused("you said no: nothing on the Proxmox host was changed")
        vmid = plan["vmid"]
        for method, path, params in plan["_raw"]:
            res = self.api.write(method, path, params)
            if isinstance(res, str) and res.startswith("UPID:"):
                self.api.wait_task(self.node, res, sleep=self.sleep)
        if not self.api.dry_run:
            got = self.api.get(f"/nodes/{self.node}/qemu/{vmid}/config") or {}
            if got.get("cpu") != CPU_TYPE:
                raise ProvisionError(f"VM {vmid} came up with cpu={got.get('cpu')!r}, expected {CPU_TYPE}")
        print(f"{'(dry-run) ' if self.api.dry_run else ''}VM '{spec.name}' id {vmid} on {self.node}: "
              f"cpu {CPU_TYPE}, {spec.vcpus} vCPU, {spec.memory_mb} MB, {spec.disk_gb} GB, started.", file=self.out)
        return dict(plan, action="created")

    def status(self, spec: VmSpec) -> Optional[dict]:
        found = self.find(spec)
        if not found:
            return None
        vmid = int(found["vmid"])
        cfg = self.api.get(f"/nodes/{found.get('node', self.node)}/qemu/{vmid}/config") or {}
        return {"vmid": vmid, "name": found.get("name"), "status": found.get("status"),
                "node": found.get("node", self.node), "cpu": cfg.get("cpu"), "cores": cfg.get("cores"),
                "memory_mb": int(cfg.get("memory", 0) or 0)}

    def ip(self, spec: VmSpec) -> Optional[str]:
        st = self.status(spec)
        if not st or st["status"] != "running":
            return None
        try:
            data = self.api.get(f"/nodes/{st['node']}/qemu/{st['vmid']}/agent/network-get-interfaces") or {}
        except ProvisionError:
            return None   # guest agent not up yet
        for iface in data.get("result", []):
            if iface.get("name") == "lo":
                continue
            for addr in iface.get("ip-addresses", []):
                if addr.get("ip-address-type") != "ipv4":
                    continue
                try:
                    ip = ipaddress.ip_address(addr.get("ip-address", ""))
                except ValueError:
                    continue
                # skip loopback, link-local and the tailnet's CGNAT range (100.64.0.0/10)
                if ip.is_loopback or ip.is_link_local or ip in ipaddress.ip_network("100.64.0.0/10"):
                    continue
                return str(ip)
        return None

    def wait_ip(self, spec: VmSpec, timeout: float = 600, poll: float = 5) -> str:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            ip = self.ip(spec)
            if ip:
                return ip
            self.sleep(poll)
        raise ProvisionError(f"VM '{spec.name}' reported no IPv4 address within {timeout:.0f}s "
                             f"(is qemu-guest-agent running inside it?)")


# --------------------------------------------------------------------------- CLI

def tty_confirm(plan: dict, stream_in=None, out=None) -> bool:
    """Explicit y/N on the terminal. No terminal -> no."""
    out = out or sys.stdout
    print("\nThis will change the Proxmox host:", file=out)
    print(f"  create VM {plan['vmid']} on {plan['node']}: cpu {plan['cpu']}, {plan['vcpus']} vCPU, "
          f"{plan['memory_mb']} MB, {plan['disk_gb']} GB", file=out)
    for st in plan["steps"]:
        print(f"    {st['method']} {st['path']}", file=out)
    if stream_in is None:
        try:
            stream_in = open("/dev/tty", encoding="utf-8")  # noqa: SIM115
        except OSError:
            print("No terminal to ask on: refusing (use --yes only after you reviewed the plan).", file=out)
            return False
    print("Make these changes? [y/N] ", end="", file=out, flush=True)
    ans = (stream_in.readline() or "").strip().lower()
    return ans in ("y", "yes")


def _spec_from(args, fetch=None) -> VmSpec:
    key = ""
    if getattr(args, "ssh_key_file", None):
        with open(args.ssh_key_file, encoding="utf-8") as fh:
            key = fh.read().strip()
    image_volume = None
    if args.template_vmid is None:
        fname = args.image_filename or (args.image_url.rsplit("/", 1)[-1] if args.image_url else None)
        if fname is None and args.command in ("plan", "create", "image-status"):
            fname = resolve_fedora_image(args.fedora_release, fetch=fetch)["filename"]
        if fname:
            image_volume = f"{args.image_storage}:import/{fname}"
    return VmSpec(name=args.name, vcpus=args.vcpus, memory_mb=args.memory_mb, disk_gb=args.disk_gb,
                  storage=args.storage, bridge=args.bridge, vmid=args.vmid, template_vmid=args.template_vmid,
                  image_storage=args.image_storage, image_volume=image_volume, ssh_key=key)


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="provision.py", description="cindro-core VM via the Proxmox API (token auth)")
    ap.add_argument("--api-url", default=os.environ.get("CINDRO_PVE_API", DEFAULT_API))
    ap.add_argument("--token-file", default="/root/.config/cindro/pve-token.json")
    ap.add_argument("--ca-file", default=DEFAULT_CA)
    ap.add_argument("--node", default=None)
    sub = ap.add_subparsers(dest="command", required=True)
    for name in ("plan", "create", "status", "ip", "wait-ip", "image-plan", "image-status"):
        sp = sub.add_parser(name)
        sp.add_argument("--name", default="cindro-core")
        sp.add_argument("--vmid", type=int)
        sp.add_argument("--vcpus", type=int, default=4)
        sp.add_argument("--memory-mb", type=int, default=12288)
        sp.add_argument("--disk-gb", type=int, default=80)
        sp.add_argument("--storage", default="local-lvm")
        sp.add_argument("--bridge", default="vmbr0")
        sp.add_argument("--image-storage", default="local")
        sp.add_argument("--template-vmid", type=int)
        sp.add_argument("--image-url")
        sp.add_argument("--image-filename")
        sp.add_argument("--image-sha256")
        sp.add_argument("--fedora-release", type=int, default=44)
        sp.add_argument("--ssh-key-file")
        sp.add_argument("--yes", action="store_true", help="skip the y/N (only after reviewing the plan)")
        sp.add_argument("--dry-run", action="store_true", help="print the API calls; change nothing")
        sp.add_argument("--timeout", type=float, default=600)
    return ap


def main(argv=None, transport=None, confirm=None, out=None, fetch=None) -> int:
    out = out or sys.stdout
    args = build_parser().parse_args(argv)
    try:
        if args.command == "image-plan":
            if args.template_vmid is not None:
                print(json.dumps({"action": "none", "reason": "template"}), file=out)
                return 0
            print(json.dumps(resolve_fedora_image(args.fedora_release, fetch=fetch, url=args.image_url,
                                                  sha256=args.image_sha256)), file=out)
            return 0
        token_id, secret = load_token(args.token_file)
        api = PveApi(args.api_url, token_id, secret, ca_file=args.ca_file, transport=transport,
                     dry_run=getattr(args, "dry_run", False), out=out)
        prov = Provisioner(api, node=args.node, out=out)
        if args.command == "image-status":
            if args.template_vmid is None and not (args.image_filename or args.image_url):
                args.image_filename = resolve_fedora_image(args.fedora_release, fetch=fetch)["filename"]
            return 0 if prov.image_present(_spec_from(args, fetch)) else 1
        spec = _spec_from(args, fetch)
        if args.command == "plan":
            p = prov.plan(spec)
            p.pop("_raw", None)
            print(json.dumps(p, indent=1), file=out)
            return 0
        if args.command == "create":
            if args.yes:
                ok = lambda plan: True  # noqa: E731
            else:
                ok = confirm or (lambda plan: tty_confirm(plan, out=out))
            res = prov.create(spec, ok)
            res.pop("_raw", None)
            return 0
        if args.command == "status":
            st = prov.status(spec)
            if not st:
                print(json.dumps({"exists": False}), file=out)
                return 1
            print(json.dumps(dict(st, exists=True)), file=out)
            if st["cpu"] != CPU_TYPE:
                print(f"error: VM {st['vmid']} exists but its CPU type is {st['cpu']!r}, not {CPU_TYPE!r}; "
                      f"set it in the Proxmox UI (Hardware > Processors > Type: host). "
                      f"This tool never modifies an existing VM.", file=sys.stderr)
                return 2
            return 0
        if args.command == "ip":
            ip = prov.ip(spec)
            if not ip:
                return 1
            print(ip, file=out)
            return 0
        if args.command == "wait-ip":
            print(prov.wait_ip(spec, timeout=args.timeout), file=out)
            return 0
    except Refused as exc:
        print(f"refused: {exc}", file=sys.stderr)
        return 3
    except (ProvisionError, OSError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2 if args.command in ("status", "image-status") else 1
    return 2


if __name__ == "__main__":
    sys.exit(main())
