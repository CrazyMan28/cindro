#!/usr/bin/env python3
"""Private bot desktop launcher and destination-filtered network broker.

The daemon writes a private JSON config OUTSIDE every mounted directory, then
launches this script as its ordinary unprivileged service identity. No setuid
helper, container daemon, host network, or host root filesystem is exposed.
The broker policy is reread for every request and during established tunnels.
"""

import argparse
import base64
import ctypes
import fcntl
import ipaddress
import json
import os
import posixpath
from pathlib import Path
import re
import select
import signal
import socket
import socketserver
import ssl
import stat
import struct
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import unquote, urlsplit

MAX_HEADER = 32768
PROXY_PORT = 3128
SYSTEM_PATHS = (
    "/usr", "/bin", "/sbin", "/lib", "/lib64",
    "/etc/ssl", "/etc/pki", "/etc/ca-certificates", "/etc/fonts",
    "/etc/ld.so.cache", "/etc/localtime", "/etc/alternatives",
    "/etc/nsswitch.conf", "/etc/passwd", "/etc/group",
    "/etc/mime.types", "/etc/os-release",
)


def canonical_host(value):
    if not isinstance(value, str) or not value or any(c in value for c in "\r\n\x00/@\\#?% "):
        raise ValueError("invalid network host")
    host = value.rstrip(".").encode("idna").decode("ascii").lower()
    if not host or len(host) > 253:
        raise ValueError("invalid network host")
    try:
        return str(ipaddress.ip_address(host))
    except ValueError:
        if any(not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
               for label in host.split(".")):
            raise ValueError("invalid network host")
        return host


def public_address(address):
    try:
        if "%" in address:
            return False
        ip = ipaddress.ip_address(address)
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        return ip.is_global and not (ip.is_multicast or ip.is_unspecified or ip.is_reserved)
    except ValueError:
        return False


class Policy:
    def __init__(self, filename):
        self.filename = filename

    def permits(self, host, port):
        try:
            data = json.loads(Path(self.filename).read_text())
            if not isinstance(data, dict):
                return False
            expires = data.get("expires_at")
            if expires is not None and (not isinstance(expires, int) or isinstance(expires, bool)
                                        or expires <= time.time_ns() // 1_000_000):
                return False
            if not isinstance(port, int) or isinstance(port, bool) or not 1 <= port <= 65535:
                return False
            if "destinations" in data:
                destinations = data["destinations"]
                if not isinstance(destinations, list) or len(destinations) > 256:
                    return False
                approved = set()
                for entry in destinations:
                    if not isinstance(entry, dict) or set(entry) != {"host", "port"}:
                        return False
                    allowed_port = entry["port"]
                    if not isinstance(allowed_port, int) or isinstance(allowed_port, bool) or not 1 <= allowed_port <= 65535:
                        return False
                    approved.add((canonical_host(entry["host"]), allowed_port))
                return (host, port) in approved
            # Compatibility for existing explicit lab fixtures. New Core
            # policies use destinations, which never authorize a Cartesian
            # product of unrelated hosts and ports or an HTTPS downgrade.
            if not isinstance(data.get("domains"), list):
                return False
            domains = {canonical_host(item) for item in data["domains"]}
            ports = data.get("ports", [80, 443])
            return (host in domains and isinstance(port, int) and not isinstance(port, bool)
                    and port in ports and all(isinstance(p, int) and not isinstance(p, bool)
                                             and 1 <= p <= 65535 for p in ports))
        except (OSError, ValueError, TypeError, KeyError):
            return False


def local_addresses():
    """Deny the Core host itself even when an interface has a public address."""
    addresses = set()
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            for _, name in socket.if_nameindex():
                try:
                    result = fcntl.ioctl(probe.fileno(), 0x8915, struct.pack("256s", name.encode()[:15]))
                    addresses.add(socket.inet_ntoa(result[20:24]))
                except OSError:
                    continue
        # Include secondary IPv4 addresses, which SIOCGIFADDR alone omits.
        previous = None
        for line in Path("/proc/net/fib_trie").read_text().splitlines():
            if "|-- " in line:
                previous = line.split("|-- ", 1)[1].split()[0]
            elif "host LOCAL" in line and previous:
                addresses.add(str(ipaddress.IPv4Address(previous)))
        for line in Path("/proc/net/if_inet6").read_text().splitlines():
            addresses.add(str(ipaddress.IPv6Address(int(line.split()[0], 16))))
    except (OSError, ValueError):
        pass
    return addresses


def connect_via_trusted_proxy(proxy_url, address, port, open_connection=socket.create_connection):
    """Use an operator-selected host proxy without delegating target DNS.

    Only this host-side connection sees upstream credentials. Proxy error
    responses and URLs never enter browser errors, diagnostics or logs.
    """
    remote = None
    try:
        proxy = urlsplit(proxy_url)
        if (proxy.scheme not in ("http", "https") or not proxy.hostname or proxy.query or proxy.fragment
                or proxy.path not in ("", "/")):
            raise ValueError("invalid trusted proxy configuration")
        proxy_port = proxy.port or (443 if proxy.scheme == "https" else 80)
        remote = open_connection((proxy.hostname, proxy_port), timeout=10)
        if proxy.scheme == "https":
            remote = ssl.create_default_context().wrap_socket(remote, server_hostname=proxy.hostname)
        ip = ipaddress.ip_address(address)
        authority = f"[{ip}]:{port}" if ip.version == 6 else f"{ip}:{port}"
        request = [f"CONNECT {authority} HTTP/1.1", f"Host: {authority}"]
        if proxy.username is not None:
            credential = unquote(proxy.username) + ":" + unquote(proxy.password or "")
            request.append("Proxy-Authorization: Basic " + base64.b64encode(credential.encode()).decode("ascii"))
        remote.sendall(("\r\n".join(request) + "\r\n\r\n").encode("ascii"))
        response = bytearray()
        # Do not consume bytes belonging to the tunneled origin protocol.
        while not response.endswith(b"\r\n\r\n"):
            byte = remote.recv(1)
            if not byte or len(response) >= MAX_HEADER:
                raise OSError("upstream proxy did not establish a tunnel")
            response.extend(byte)
        first = response.split(b"\r\n", 1)[0].split(b" ")
        if len(first) < 2 or first[0] not in (b"HTTP/1.0", b"HTTP/1.1") or first[1] != b"200":
            raise OSError("upstream proxy refused the tunnel")
        return remote
    except (OSError, ValueError, UnicodeError):
        if remote is not None:
            remote.close()
        # In particular, do not expose a URL containing proxy credentials.
        raise OSError("trusted upstream proxy connection failed") from None


def connect_public(host, port, resolver=socket.getaddrinfo, connector=socket.socket, proxy_url=None):
    """Validate EVERY DNS answer and connect to the selected numeric address.

    Reject mixed public/private answers rather than silently trying a public
    result; there is no second DNS lookup at connection time (rebinding).
    """
    answers = resolver(host, port, type=socket.SOCK_STREAM)
    own = local_addresses()
    if not answers or any(not public_address(answer[4][0]) or str(ipaddress.ip_address(answer[4][0])) in own
                          for answer in answers):
        raise PermissionError("non-public destination")
    upstream = os.environ.get("CINDRO_DESKTOP_HOST_PROXY", "") if proxy_url is None else proxy_url
    last = None
    for family, socktype, protocol, _, address in answers:
        if upstream:
            try:
                return connect_via_trusted_proxy(upstream, address[0], port)
            except OSError as exc:
                last = exc
                continue
        remote = connector(family, socktype, protocol)
        remote.settimeout(10)
        try:
            remote.connect(address)
            return remote
        except OSError as exc:
            last = exc
            remote.close()
    raise OSError("destination unavailable") from last


class BlockedDomains:
    """Host-only bounded diagnostics, never authority and never webpage text."""
    def __init__(self, filename):
        self.filename = Path(filename)

    def record(self, host, port, reason):
        try:
            host = canonical_host(host)
            try:
                ipaddress.ip_address(host)
            except ValueError:
                if "." not in host or host.endswith((".localhost", ".local", ".internal")):
                    return
            else:
                if not public_address(host):
                    return
            if not isinstance(port, int) or isinstance(port, bool) or not 1 <= port <= 65535:
                return
            # DNS names are recorded without resolving denied destinations:
            # an unauthorized request must not itself leak data through DNS.
        except (ValueError, TypeError):
            return
        if reason not in ("domain_not_authorized", "destination_blocked", "connection_failed"):
            return
        now = time.time_ns() // 1_000_000
        try:
            descriptor = os.open(str(self.filename) + ".lock", os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
            try:
                fcntl.flock(descriptor, fcntl.LOCK_EX)
                try:
                    with self.filename.open("rb") as stream:
                        previous = json.loads(stream.read(65537))
                    entries = previous if isinstance(previous, list) else []
                    if not isinstance(entries, list):
                        entries = []
                except (OSError, ValueError):
                    entries = []
                entries = [entry for entry in entries if isinstance(entry, dict)
                           and isinstance(entry.get("at"), int) and now - entry["at"] < 3_600_000]
                same = [entry for entry in entries if entry.get("host") == host and entry.get("port") == port
                        and entry.get("reason") == reason]
                if same and now - same[-1]["at"] < 10000:
                    return
                entries = [entry for entry in entries if entry not in same][-63:]
                entries.append({"host": host, "port": port, "reason": reason, "at": now})
                with tempfile.NamedTemporaryFile(mode="w", prefix=".blocked-", dir=self.filename.parent, delete=False) as stream:
                    temporary = stream.name
                    os.chmod(temporary, 0o600)
                    json.dump(entries, stream, separators=(",", ":"))
                os.replace(temporary, self.filename)
            finally:
                os.close(descriptor)
        except OSError:
            pass  # Diagnostics cannot change an authorization decision.


def pump(left, right, permitted=lambda: True, stopped=lambda: False):
    """Bounded buffers and periodic policy checks, including quiet tunnels."""
    left.settimeout(2)
    right.settimeout(2)
    while not stopped() and permitted():
        readable, _, _ = select.select([left, right], [], [], .25)
        for source in readable:
            chunk = source.recv(65536)
            if not chunk:
                return
            (right if source is left else left).sendall(chunk)


def proxy_request(header):
    if len(header) > MAX_HEADER or b"\x00" in header:
        raise ValueError("invalid proxy request")
    lines = header.split(b"\r\n")
    if any(any(byte < 32 and byte != 9 or byte == 127 for byte in line) for line in lines):
        raise ValueError("invalid proxy header characters")
    first = lines[0].decode("ascii").split(" ")
    if len(first) != 3 or first[2] not in ("HTTP/1.0", "HTTP/1.1"):
        raise ValueError("invalid proxy request")
    method, target, version = first
    if not re.fullmatch(r"[A-Z]+", method):
        raise ValueError("invalid HTTP method")
    if method == "CONNECT":
        parsed = urlsplit("//" + target)
        if parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment:
            raise ValueError("invalid CONNECT authority")
        port = parsed.port or 443
        return canonical_host(parsed.hostname), port, None
    parsed = urlsplit(target)
    if parsed.scheme != "http" or parsed.username or parsed.password or parsed.fragment:
        raise ValueError("only HTTP and CONNECT are supported")
    host = canonical_host(parsed.hostname)
    port = parsed.port or 80
    # Never pass a caller-supplied Host or proxy credentials downstream. The
    # numeric connection and freshly generated Host describe the same resource.
    output = [f"{method} {parsed.path or '/'}{('?' + parsed.query) if parsed.query else ''} {version}".encode(),
              f"Host: {'[' + host + ']' if ':' in host else host}{':' + str(port) if port != 80 else ''}".encode(),
              b"Connection: close"]
    seen = set()
    for line in lines[1:]:
        if not line:
            continue
        if line[:1] in (b" ", b"\t") or b":" not in line:
            raise ValueError("invalid proxy header")
        name = line.split(b":", 1)[0].lower()
        if not re.fullmatch(rb"[!#$%&'*+.^_`|~0-9a-z-]+", name):
            raise ValueError("invalid proxy header name")
        if name in seen and name in (b"host", b"content-length"):
            raise ValueError("ambiguous proxy request framing")
        seen.add(name)
        if name in (b"host", b"connection", b"proxy-authorization", b"proxy-connection"):
            continue
        if name in (b"transfer-encoding", b"upgrade"):
            raise ValueError("unsupported proxy framing")
        output.append(line)
    return host, port, b"\r\n".join(output) + b"\r\n\r\n"


def forward_http(client, remote, header, initial_body, permitted):
    """One request per upstream socket: never tunnel HTTP request pipelines."""
    length = 0
    for line in header.split(b"\r\n")[1:]:
        if line.lower().startswith(b"content-length:"):
            value = line.split(b":", 1)[1].strip()
            if not value.isdigit():
                raise ValueError("invalid request length")
            length = int(value)
    if length > 64 * 1024 * 1024 or len(initial_body) > length:
        raise ValueError("request body limit or HTTP pipeline")
    remote.sendall(header)
    remaining = length
    if initial_body:
        remote.sendall(initial_body)
        remaining -= len(initial_body)
    while remaining and permitted():
        block = client.recv(min(65536, remaining))
        if not block:
            raise OSError("incomplete HTTP body")
        remote.sendall(block)
        remaining -= len(block)
    # During the response the client may not start another request on this
    # connection. CONNECT remains an explicitly authorized TLS tunnel.
    while permitted():
        readable, _, _ = select.select([client, remote], [], [], .25)
        if client in readable:
            if client.recv(1):
                raise ValueError("HTTP pipelining is disabled")
            return
        if remote in readable:
            block = remote.recv(65536)
            if not block:
                return
            client.sendall(block)


class BoundedThreads(socketserver.ThreadingMixIn):
    daemon_threads = True
    request_queue_size = 32

    def __init__(self, *args, **kwargs):
        self.slots = threading.BoundedSemaphore(64)
        super().__init__(*args, **kwargs)

    def process_request(self, request, address):
        if not self.slots.acquire(blocking=False):
            request.close()
            return
        try:
            super().process_request(request, address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.slots.release()


class ThreadedUnixServer(BoundedThreads, socketserver.UnixStreamServer):
    pass


class BrokerHandler(socketserver.BaseRequestHandler):
    def handle(self):
        remote = None
        host, port, failure_reason = None, None, "connection_failed"
        try:
            self.request.settimeout(10)
            header = bytearray()
            while b"\r\n\r\n" not in header:
                chunk = self.request.recv(4096)
                if not chunk or len(header) + len(chunk) > MAX_HEADER:
                    raise ValueError("proxy header limit")
                header.extend(chunk)
            head, body = bytes(header).split(b"\r\n\r\n", 1)
            host, port, forwarded = proxy_request(head)
            allowed = lambda: self.server.policy.permits(host, port)
            if not allowed():
                failure_reason = "domain_not_authorized"
                raise PermissionError("network policy denied destination")
            remote = connect_public(host, port)
            if not allowed():
                raise PermissionError("network policy changed")
            if forwarded is None:
                self.request.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                if body:
                    remote.sendall(body)
                pump(self.request, remote, permitted=allowed)
            else:
                forward_http(self.request, remote, forwarded, body, allowed)
        except PermissionError:
            self.record(host, port, failure_reason if failure_reason == "domain_not_authorized" else "destination_blocked")
            self.reject(403)
        except (OSError, ValueError, UnicodeError, TypeError):
            self.record(host, port, failure_reason)
            self.reject(502)
        finally:
            if remote:
                remote.close()

    def record(self, host, port, reason):
        diagnostics = getattr(self.server, "diagnostics", None)
        if diagnostics is not None and host:
            diagnostics.record(host, port, reason)

    def reject(self, status):
        try:
            self.request.sendall(f"HTTP/1.1 {status} Proxy request refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n".encode())
        except OSError:
            pass


class RelayHandler(socketserver.BaseRequestHandler):
    def handle(self):
        remote = socket.socket(socket.AF_UNIX)
        try:
            remote.settimeout(5)
            # Most runtime files are writable by desktop applications. Engine
            # endpoint directories are separate read-only mounts for apps.
            # Never follow a
            # replacement symlink to a host management socket as Core's UID.
            # Connecting through this O_PATH descriptor pins the exact socket
            # inode even if the sandbox renames or replaces its directory entry.
            descriptor = pinned_path(self.server.destination)
            try:
                if not stat.S_ISSOCK(os.fstat(descriptor).st_mode):
                    raise ValueError("desktop relay destination is not a socket")
                remote.connect(f"/proc/self/fd/{descriptor}")
            finally:
                os.close(descriptor)
            pump(self.request, remote)
        except (OSError, ValueError):
            pass
        finally:
            remote.close()


class ThreadedTCPServer(BoundedThreads, socketserver.TCPServer):
    allow_reuse_address = False
    request_queue_size = 32


def serve(server):
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": .1}, daemon=True)
    thread.start()
    return server


def watch_desktop_relays(runtime, stopped, reserved=()):
    """Mirror daemon-created engine pairings into the compositor net namespace.

    The file may only select localhost ports and the fixed engine endpoint
    names inside this desktop. It cannot supply paths or host destinations.
    """
    servers = {}
    pairing_file = Path(runtime) / "desktop-browser" / "sessions.json"
    try:
        while not stopped.is_set():
            wanted = set()
            try:
                with pairing_file.open("rb") as stream:
                    raw = stream.read(65537)
                if len(raw) > 65536:
                    raise ValueError("desktop pairing limit")
                data = json.loads(raw)
                if not isinstance(data, list) or len(data) > 32:
                    raise ValueError("desktop pairing limit")
                for item in data:
                    port = item.get("port") if isinstance(item, dict) else None
                    if isinstance(port, int) and not isinstance(port, bool) and 1024 <= port <= 65535 and port not in reserved:
                        wanted.add(port)
            except (OSError, ValueError, TypeError):
                pass
            for port in set(servers) - wanted:
                server = servers.pop(port)
                server.shutdown()
                server.server_close()
            for port in wanted - set(servers):
                try:
                    server = ThreadedTCPServer(("127.0.0.1", port), RelayHandler)
                    server.destination = str(Path(runtime) / ".e" / str(port) / "s")
                    servers[port] = serve(server)
                except OSError:
                    # Retry on the next tick; never reroute to another listener.
                    continue
            stopped.wait(.25)
    finally:
        for server in servers.values():
            server.shutdown()
            server.server_close()


def real_directory(path):
    value = Path(path)
    if not value.is_absolute() or str(value.resolve(strict=True)) != str(value) or not value.is_dir():
        raise ValueError("sandbox mounts must be canonical existing directories")
    return str(value)


def inside(path, root):
    try:
        Path(path).relative_to(root)
        return True
    except ValueError:
        return False


def pinned_path(path):
    """Open without following ANY symlink component, then mount that inode."""
    current = os.open("/", os.O_PATH | os.O_DIRECTORY | os.O_CLOEXEC)
    try:
        parts = Path(path).parts[1:]
        for index, part in enumerate(parts):
            if part in (".", ".."):
                raise ValueError("non-canonical mount source")
            flags = os.O_PATH | os.O_NOFOLLOW | os.O_CLOEXEC
            if index < len(parts) - 1:
                flags |= os.O_DIRECTORY
            child = os.open(part, flags, dir_fd=current)
            os.close(current)
            current = child
        if stat.S_ISLNK(os.fstat(current).st_mode):
            raise ValueError("symlink mount source changed")
        result, current = current, None
        return result
    finally:
        if current is not None:
            os.close(current)


def sandbox_plan(config, broker_socket, script, config_path, mount_fds=None):
    runtime = real_directory(config["runtime_dir"])
    home = real_directory(config["home_dir"])
    endpoints = real_directory(str(Path(runtime) / ".e"))
    policy = str(Path(config["policy_file"]).resolve(strict=True))
    protected = [policy, str(Path(config_path).resolve(strict=True))]
    if config.get("diagnostic_file") or config.get("blocked_domains_file"):
        diagnostics = Path(config.get("diagnostic_file") or config["blocked_domains_file"])
        if (not diagnostics.is_absolute() or posixpath.normpath(str(diagnostics)) != str(diagnostics)
                or str(diagnostics.parent.resolve(strict=True)) != str(diagnostics.parent)
                or diagnostics.is_symlink()):
            raise ValueError("invalid host-only desktop diagnostics path")
        protected.append(str(diagnostics))
    for system in SYSTEM_PATHS:
        source = Path(system)
        if source.exists() and any(inside(secret, str(source.resolve(strict=True))) for secret in protected):
            raise ValueError("host desktop authority or diagnostics exposed by a system runtime mount")
    mounts = [{"source": runtime, "target": runtime}, {"source": home, "target": home}]
    extra_mounts = config.get("mounts", [])
    for mount in extra_mounts:
        source = real_directory(mount["source"])
        target = mount.get("target", source)
        if (inside(endpoints, source) or inside(source, endpoints)
                or inside(target, endpoints) or inside(endpoints, target)):
            raise ValueError("engine endpoint directory exposed by an alternate mount")
    mounts.extend(extra_mounts)
    for mount in mounts:
        source = real_directory(mount["source"])
        target = mount.get("target", source)
        if (not Path(target).is_absolute() or posixpath.normpath(target) != target
                or target in ("/", "/usr", "/etc", "/proc", "/sys", "/dev", "/run", "/tmp")
                or any(inside(secret, source) for secret in protected)
                or any(inside(target, root) for root in ("/proc", "/sys", "/dev", "/usr", "/etc"))):
            raise ValueError("unsafe desktop mount or policy exposed to desktop")
    command = config["command"]
    if not isinstance(command, list) or not command or not all(isinstance(x, str) and "\x00" not in x for x in command):
        raise ValueError("invalid desktop command")
    env = config.get("environment", {})
    if not isinstance(env, dict) or any(not isinstance(k, str) or not isinstance(v, str)
                                        or "=" in k or "\x00" in k + v for k, v in env.items()):
        raise ValueError("invalid desktop environment")
    # Do not inherit the daemon's environment. Only this explicit config crosses
    # the boundary; the caller must supply desktop-local credentials, never Core
    # or provider authority. Reserved paths are always set by this launcher.
    env = dict(env)
    env.pop("CINDRO_DESKTOP_HOST_PROXY", None)
    env.update(HOME=home, XDG_RUNTIME_DIR=runtime, TMPDIR="/tmp", SHELL="/bin/bash",
               CINDRO_DESKTOP_ISOLATED="1", CINDRO_ISOLATED_DESKTOP="1", HTTP_PROXY="http://127.0.0.1:3128",
               HTTPS_PROXY="http://127.0.0.1:3128", ALL_PROXY="http://127.0.0.1:3128",
               http_proxy="http://127.0.0.1:3128", https_proxy="http://127.0.0.1:3128",
               all_proxy="http://127.0.0.1:3128", NO_PROXY="127.0.0.1,localhost", no_proxy="127.0.0.1,localhost")
    env.setdefault("PATH", "/usr/bin:/bin")
    args = ["bwrap", "--unshare-all", "--die-with-parent", "--new-session", "--cap-drop", "ALL",
            "--clearenv", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--dir", "/run"]
    def bind(source, target, readonly=True):
        if mount_fds is None:
            args.extend(["--ro-bind" if readonly else "--bind", source, target])
        else:
            fd = pinned_path(source)
            mount_fds.append(fd)
            args.extend(["--ro-bind-fd" if readonly else "--bind-fd", str(fd), target])
    for name in SYSTEM_PATHS:
        path = Path(name)
        if path.is_symlink():
            args += ["--symlink", os.readlink(path), name]
        elif path.exists():
            bind(name, name)
    # Distribution launchers source these files. Supply empty desktop-local
    # defaults, never the host browser's keys, managed policies or settings.
    args += ["--dir", "/etc/chromium", "--dir", "/etc/chromium.d"]
    # The null device contains no authority or host browser configuration.
    bind("/dev/null", "/etc/chromium/chromium.conf")
    bind("/dev/null", "/etc/chromium.d/README")
    # Host resolver config is unnecessary: all DNS resolution is done by the
    # external broker. Each namespace gets only its own localhost networking.
    for path in config.get("read_only_paths", []):
        if not isinstance(path, str) or not Path(path).is_absolute() or posixpath.normpath(path) != path:
            raise ValueError("non-canonical runtime asset")
        canonical = str(Path(path).resolve(strict=True))
        if (canonical in ("/", "/etc", "/srv", "/home", "/run", "/tmp", "/var")
                or any(inside(canonical, root) for root in ("/proc", "/sys", "/dev", "/run"))
                or any(inside(secret, canonical) for secret in protected)):
            raise ValueError("unsafe desktop runtime asset")
        bind(canonical, str(path))
    for mount in mounts:
        bind(mount["source"], mount.get("target", mount["source"]), bool(mount.get("readonly")))
    # Mountpoints cannot be unlinked/renamed through the writable runtime
    # parent. Apps may connect to engines but cannot impersonate one by replacing
    # its Unix socket. A session engine can publish only its own endpoint.
    bind(endpoints, endpoints)
    if config.get("relay_port") is not None:
        port = config["relay_port"]
        expected = str(Path(endpoints) / str(port) / "s")
        if (not isinstance(port, int) or isinstance(port, bool) or not 1024 <= port <= 65535
                or config.get("engine_socket") != expected or env.get("COMPUTER_USE_UDS") != expected):
            raise ValueError("invalid private engine endpoint")
        own_endpoint = real_directory(str(Path(endpoints) / str(port)))
        bind(own_endpoint, own_endpoint, False)
    bind(broker_socket, "/run/cindro-egress.sock")
    bind(script, "/run/cindro-desktop-sandbox.py")
    for key, value in sorted(env.items()):
        args += ["--setenv", key, value]
    args += ["--chdir", config.get("working_directory", home), "--", "/usr/bin/python3",
             "/run/cindro-desktop-sandbox.py", "--inside", "--", *command]
    return args


def inner(command):
    class EgressRelay(RelayHandler):
        pass
    proxy = ThreadedTCPServer(("127.0.0.1", PROXY_PORT), EgressRelay)
    proxy.destination = "/run/cindro-egress.sock"
    servers = [serve(proxy)]
    if os.environ.get("COMPUTER_USE_UDS"):
        local = ThreadedTCPServer(("127.0.0.1", int(os.environ["COMPUTER_USE_PORT"])), RelayHandler)
        local.destination = os.environ["COMPUTER_USE_UDS"]
        servers.append(serve(local))
    stopped = threading.Event()
    relay_watcher = None
    if os.environ.get("CINDRO_DESKTOP_RELAY_WATCH") == "1":
        reserved = {PROXY_PORT}
        if os.environ.get("COMPUTER_USE_UDS"):
            reserved.add(int(os.environ["COMPUTER_USE_PORT"]))
        relay_watcher = threading.Thread(target=watch_desktop_relays,
            args=(os.environ["XDG_RUNTIME_DIR"], stopped, reserved), daemon=True)
        relay_watcher.start()
    child = subprocess.Popen(command, close_fds=True)
    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, lambda number, _: child.send_signal(number) if child.poll() is None else None)
    try:
        return child.wait()
    finally:
        stopped.set()
        if relay_watcher is not None:
            relay_watcher.join(timeout=5)
        for server in servers:
            server.shutdown()
            server.server_close()


def run(config_path):
    os.umask(0o077)
    config = json.loads(Path(config_path).read_text())
    runtime = real_directory(config["runtime_dir"])
    policy = Policy(config["policy_file"])
    # The broker's directory is never mounted. Only its socket inode is mounted
    # readonly; desktop code cannot replace its policy or redirect the broker.
    with tempfile.TemporaryDirectory(prefix="cindro-egress-", dir=str(Path(runtime).parent)) as control:
        # A hard Core crash cannot run TemporaryDirectory cleanup. This private
        # marker lets Core's orphan sweep distinguish a live broker from stale
        # sockets without trusting a PID that may have been reused.
        status = Path("/proc/self/stat").read_text().rsplit(")", 1)[1].split()
        config.setdefault("diagnostic_file", config.get("blocked_domains_file") or str(Path(control) / "blocked-domains.json"))
        Path(control, "owner.json").write_text(json.dumps({"pid": os.getpid(),
            "start_ticks": status[19], "runtime_dir": runtime,
            "diagnostic_file": config["diagnostic_file"]}))
        broker_path = str(Path(control) / "broker.sock")
        broker = ThreadedUnixServer(broker_path, BrokerHandler)
        broker.policy = policy
        broker.diagnostics = BlockedDomains(config["diagnostic_file"])
        servers = [serve(broker)]
        child = None
        mount_fds = []
        try:
            args = sandbox_plan(config, broker_path, str(Path(__file__).resolve()), config_path, mount_fds)
            if config.get("relay_port") is not None:
                destination = str(Path(config["engine_socket"]))
                relay = ThreadedTCPServer(("127.0.0.1", int(config["relay_port"])), RelayHandler)
                relay.destination = destination
                servers.append(serve(relay))
            child = subprocess.Popen(args, close_fds=True, pass_fds=mount_fds)
            for fd in mount_fds:
                os.close(fd)
            mount_fds.clear()
            for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
                signal.signal(sig, lambda number, _: child.send_signal(number) if child.poll() is None else None)
            return child.wait()
        finally:
            for fd in mount_fds:
                os.close(fd)
            if child is not None and child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()
            for server in servers:
                server.shutdown()
                server.server_close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if args.inside:
        command = args.command[1:] if args.command[:1] == ["--"] else args.command
        if not command:
            parser.error("missing desktop command")
        return inner(command)
    if not args.config:
        parser.error("--config is required")
    # If Core crashes, the host broker dies immediately. bubblewrap's own
    # --die-with-parent then kills the namespace, including detached apps.
    parent = os.getppid()
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(1, signal.SIGKILL, 0, 0, 0) != 0:
        raise OSError(ctypes.get_errno(), "could not bind desktop lifetime to Core")
    if os.getppid() != parent:
        return 1
    return run(args.config)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, TypeError) as error:
        # Never include a config dump, destination credentials or webpage data.
        print(f"desktop isolation unavailable: {type(error).__name__}: {error}", file=sys.stderr)
        sys.exit(1)
