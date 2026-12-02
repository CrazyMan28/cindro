import asyncio
import threading

import httpx
import pytest
from fastapi import FastAPI

from computer_use_mcp import screen, server


def test_video_generator_stops_after_repeated_capture_failure(monkeypatch):
    attempts = []

    def broken(*args, **kwargs):
        attempts.append(1)
        raise RuntimeError("compositor stopped")

    monkeypatch.setattr(screen, "grab_jpeg_frame", broken)
    monkeypatch.setattr(screen.time, "sleep", lambda _: None)
    with pytest.raises(RuntimeError, match="failed 3 times"):
        next(screen.video_source(width=320))
    assert len(attempts) == 3


def test_video_generator_retries_transient_errors_and_obeys_stop(monkeypatch):
    attempts = []
    stop = threading.Event()

    def frame(*args, **kwargs):
        attempts.append(1)
        if len(attempts) == 1:
            raise RuntimeError("wake in progress")
        return b"jpeg"

    monkeypatch.setattr(screen, "grab_jpeg_frame", frame)
    monkeypatch.setattr(screen.time, "sleep", lambda _: None)
    frames = screen.video_source(width=320, stop=stop)
    assert next(frames) == b"jpeg"
    stop.set()
    with pytest.raises(StopIteration):
        next(frames)


@pytest.mark.anyio
async def test_mjpeg_reports_first_frame_failure_instead_of_empty_200(monkeypatch):
    def broken(*args, **kwargs):
        raise RuntimeError("no usable desktop output")

    monkeypatch.setattr(screen, "grab_jpeg_frame", broken)
    app = FastAPI()
    app.get("/video/mjpeg")(server.video_mjpeg)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://test") as client:
        result = await client.get("/video/mjpeg?fps=8")
        assert result.status_code == 503
        assert result.json()["error"] == "capture failed"


@pytest.mark.anyio
async def test_cancelled_stream_has_no_background_generator(monkeypatch):
    started = threading.Event()
    finished = threading.Event()

    def frame(*args, **kwargs):
        started.set()
        finished.wait(1)
        return b"jpeg"

    monkeypatch.setattr(screen, "grab_jpeg_frame", frame)
    frames = server._video_frames({"which": "agent", "fps": 4, "width": 320, "quality": 60})
    task = asyncio.create_task(anext(frames))
    await asyncio.to_thread(started.wait, 1)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    finished.set()
    await frames.aclose()


def test_agent_capture_never_caches_failure_as_host_backend(monkeypatch):
    monkeypatch.setitem(screen._GRIM_WORKS, "agent", False)
    assert screen._grim_available(type("Info", (), {"kind": "agent"})()) is True


@pytest.mark.anyio
async def test_stream_preserves_windows_capture_backend_call_contract(monkeypatch):
    # The Windows entrypoint replaces this primitive with its own backend; it
    # deliberately accepts the existing portable keyword set only.
    def portable(which="agent", *, width=None, quality=70, include_cursor=False):
        return b"real-backend-frame"

    monkeypatch.setattr(screen, "grab_jpeg_frame", portable)
    frames = server._video_frames({"which": "agent", "fps": 4, "width": 320, "quality": 60})
    assert await anext(frames) == b"real-backend-frame"
    await frames.aclose()
