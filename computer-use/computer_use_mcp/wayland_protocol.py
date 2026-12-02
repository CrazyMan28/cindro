"""Generate additional Wayland bindings in private writable runtime storage.

The engine's installed package is read-only inside a personal desktop. Support
both pywayland's older per-interface packages and its current flat modules.
"""

import importlib
import importlib.util
import os
from pathlib import Path
import tempfile
import threading
import sys

_lock = threading.Lock()
_classes = {}


def interface(xml: str, interface_name: str, class_name: str):
    with _lock:
        key = (xml, interface_name)
        if key in _classes:
            return _classes[key]
        import pywayland.protocol as protocol_package
        from pywayland.scanner import Protocol

        root = tempfile.mkdtemp(prefix="cindro-wayland-", dir=os.environ.get("XDG_RUNTIME_DIR") or None)
        protocol = Protocol.parse_file(xml)
        imports = {name: "wayland" for name in ("wl_seat", "wl_registry", "wl_pointer", "wl_output")}
        imports.update({item.name: protocol.name for item in protocol.interface})
        protocol.output(root, imports)
        package = protocol.name.replace("-", "_")
        if (Path(root) / f"{package}.py").exists():
            name = f"pywayland.protocol.{package}"
            spec = importlib.util.spec_from_file_location(name, Path(root) / f"{package}.py")
            module = importlib.util.module_from_spec(spec)
            sys.modules[name] = module
            spec.loader.exec_module(module)
        else:
            name = f"pywayland.protocol.{package}"
            spec = importlib.util.spec_from_file_location(
                name, Path(root) / package / "__init__.py",
                submodule_search_locations=[str(Path(root) / package)])
            parent = importlib.util.module_from_spec(spec)
            sys.modules[name] = parent
            spec.loader.exec_module(parent)
            module = importlib.import_module(f"pywayland.protocol.{package}.{interface_name}")
        result = getattr(module, class_name)
        _classes[key] = result
        return result


def socket_name(info) -> str:
    if not info.wayland_display:
        raise RuntimeError("The isolated desktop has no Wayland socket")
    return str(Path(info.runtime_dir) / info.wayland_display)
