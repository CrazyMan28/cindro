"""A complete device provider that serves only the ``coding`` environment.

Used by the Linux host (``cindro-coding-provider``). The Windows engine adds
``CodingEnvironment`` to its own provider instead (windows/engine).
"""
from __future__ import annotations

import asyncio
import contextlib

from . import __version__
from .environment import ENVIRONMENT, CodingEnvironment

PROVIDER_ID = "cindro_coding"


class CodingProvider:
    def __init__(self, environment: CodingEnvironment):
        self.environment = environment
        self._watch: asyncio.Task | None = None

    async def report(self) -> dict:
        return {"provider": PROVIDER_ID, "version": __version__, "environments": [self.environment.report()]}

    async def invoke(self, authorization: dict, progress) -> dict:
        if authorization["args"]["environment"] != ENVIRONMENT:
            raise ValueError("Unknown environment")
        return await self.environment.invoke(authorization, progress)

    async def cancel(self, authorization: dict) -> bool:
        return await self.environment.cancel(authorization)

    async def revoked(self, session_id: str) -> None:
        await self.environment.revoked(session_id)

    def attach(self, emit) -> None:
        self.environment.attach(emit)
        if self._watch is None or self._watch.done():
            self._watch = asyncio.ensure_future(self._watch_agents())

    def detach(self) -> None:
        self.environment.detach()
        if self._watch:
            self._watch.cancel()
            self._watch = None

    async def _watch_agents(self) -> None:
        """Re-check the CLIs now and then (an install or sign-in outside Cindro)."""
        while True:
            await asyncio.sleep(60)
            with contextlib.suppress(Exception):
                self.environment.catalog.invalidate()
                await asyncio.to_thread(self.environment.catalog.all)
                self.environment.push_agents()
