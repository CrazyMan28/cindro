"""Serve a bounded, multi-format selection on a private Sway clipboard."""
from pathlib import Path
import os
import select
import threading
import time

from computer_use_mcp import wayland_protocol

_PROTOCOL = str(Path(__file__).with_name("wlr-data-control-unstable-v1.xml"))


class Selection:
    """A Wayland selection lives until replaced, canceled, or the owner exits."""

    def __init__(self, info, payloads):
        self.info = info
        self.payloads = payloads
        self.ready = threading.Event()
        self.delivered = threading.Event()
        self.finished = threading.Event()
        self.closed = threading.Event()
        self.error = None

    def start(self):
        worker = threading.Thread(target=self._serve, daemon=True, name="private-desktop-clipboard")
        worker.start()
        if not self.ready.wait(5):
            self.finished.set()
            raise TimeoutError("The isolated clipboard did not acknowledge the selection")
        if self.error is not None:
            raise RuntimeError(f"Could not set the isolated clipboard: {self.error}")

    def _serve(self):
        display = None
        try:
            from pywayland.client import Display
            from pywayland.protocol.wayland import WlSeat
            from computer_use_mcp.desktop_control import generation, held

            before = generation()
            display = Display(wayland_protocol.socket_name(self.info))
            cls = wayland_protocol.interface(_PROTOCOL, "zwlr_data_control_manager_v1", "ZwlrDataControlManagerV1")
            display.connect()
            registry = display.get_registry()
            found = {}

            def advertise(_registry, name, interface, version):
                found[interface] = name, version

            registry.dispatcher["global"] = advertise
            display.roundtrip()
            if not {"zwlr_data_control_manager_v1", "wl_seat"} <= found.keys():
                raise RuntimeError("Sway does not provide private clipboard data control")
            name, version = found["zwlr_data_control_manager_v1"]
            manager = registry.bind(name, cls, min(2, version))
            name, version = found["wl_seat"]
            seat = registry.bind(name, WlSeat, min(7, version))
            source = manager.create_data_source()
            source.dispatcher["send"] = self._send
            source.dispatcher["cancelled"] = lambda _source: self.finished.set()
            device = manager.get_data_device(seat)
            for mime in self.payloads:
                source.offer(mime)
            if self.finished.is_set() or held() or before != generation():
                raise PermissionError("The desktop clipboard stopped before the selection was set")
            device.set_selection(source)
            # The selection is owned by the source, which outlives the device.
            # We only publish data and do not need to observe anyone's offers.
            device.destroy()
            if display.roundtrip() < 0 or self.finished.is_set():
                raise RuntimeError("Sway did not retain the clipboard selection")
            self.ready.set()
            while not self.finished.is_set() and not held() and before == generation():
                readable, _, _ = select.select([display.get_fd()], [], [], .2)
                if readable and display.dispatch(block=True) < 0:
                    break
                display.flush()
        except (ImportError, KeyError, OSError, RuntimeError, TypeError, ValueError) as exc:
            self.error = exc
        finally:
            try:
                if display is not None:
                    display.disconnect()
            finally:
                self.ready.set()
                self.closed.set()

    def _send(self, _source, mime, descriptor):
        try:
            contents = memoryview(self.payloads.get(mime, b""))
            os.set_blocking(descriptor, False)
            deadline = time.monotonic() + 2
            while contents and not self.finished.is_set():
                time_left = deadline - time.monotonic()
                if time_left <= 0:
                    break
                _, ready, _ = select.select([], [descriptor], [], min(.05, time_left))
                if not ready:
                    continue
                try:
                    contents = contents[os.write(descriptor, contents):]
                except BlockingIOError:
                    continue
        except OSError:
            pass
        finally:
            os.close(descriptor)
        if mime in self.payloads and not contents:
            self.delivered.set()
