"""Acceptance criteria as data, and the verifier that checks them against REAL daemon state.

A scenario (one per prototype scenario in docs/redesign/prototype/scenarios.js) is a list of steps
and a list of criteria. Each criterion is one of:

* ``pending(title, epic)`` -- the feature is not built yet. It reports ``pending: E45`` (the epic
  whose issues make it testable) and never counts as a failure.
* ``live(title, check)``   -- a real check that runs today against a live jarvisd over Contract A.
  ``check`` is an ``async def check(ctx)`` that reads daemon state through ``ctx.call(...)``.
* ``local(title, check)``  -- a real check that needs no daemon: it runs a repo script (e.g. the
  cindro-core installer against a sandbox root) and records that script's own output with
  ``ctx.note(...)``. It runs in ``--static`` mode too (so CI runs it on every PR). Its note must
  say what it does NOT prove (e.g. "sandbox with fake system commands; the R710 run is still owed").

The verifier's rule (E02.03): a criterion passes only on evidence it gathered itself from the
daemon -- RPC results, events, errors -- never on what a worker, a model or a script *claims*.
A check that records no evidence is a FAIL ("no evidence"), even if it returned normally.

Simulated prototype passes are not evidence either: the prototype's verifier runs against a toy
world in the browser. This module only ever talks to a real daemon.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import time
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Optional

PASS, FAIL, PENDING = "pass", "fail", "pending"
STATUSES = (PASS, FAIL, PENDING)
EPIC_RE = re.compile(r"^E\d{2}$")
SNIPPET_CHARS = 400
# Keys whose values are never copied into evidence (tokens, keys, secrets).
_SECRET_KEY_RE = re.compile(r"(token|secret|password|passwd|api_?key|private|bearer|cookie)", re.I)


# --------------------------------------------------------------------------- data model

@dataclass(frozen=True)
class Step:
    title: str
    epic: str  # the epic whose work makes this step real


@dataclass(frozen=True)
class Criterion:
    key: str                     # c01.. for prototype checks, b01.. for today's baseline checks
    title: str
    epic: Optional[str] = None   # for pending criteria: the epic that makes it testable
    check: Optional[Callable[["LiveContext"], Awaitable[None]]] = None
    kind: str = "prototype"      # "prototype" (ported from scenarios.js) | "plan" (a CINDRO_PLAN.md
                                 # acceptance clause the prototype does not simulate) | "baseline" (today's daemon)
    note: str = ""
    needs: tuple = ()            # env vars that must be set for the live check to run
    local: bool = False          # True: needs no daemon, runs in --static mode too

    @property
    def implemented(self) -> bool:
        return self.check is not None


@dataclass(frozen=True)
class Scenario:
    id: str
    title: str
    dirs: tuple
    steps: tuple
    criteria: tuple
    blurb: str = ""
    prototype: bool = True       # False for suite-only scenarios (e.g. the global rule 3 test)

    def criterion(self, key: str) -> Optional[Criterion]:
        return next((c for c in self.criteria if c.key == key), None)


def step(title: str, epic: str) -> Step:
    return Step(title, epic)


def pending(title: str, epic: str, note: str = "") -> dict:
    return {"title": title, "epic": epic, "note": note}


def local(title: str, check, epic: Optional[str] = None, note: str = "") -> dict:
    """A real check that needs no daemon (see the module docstring). ``note`` is required: it states
    what the check does not prove."""
    if not note:
        raise ValueError(f"local check {title!r} needs a note saying what it does not prove")
    return {"title": title, "check": check, "epic": epic, "note": note, "needs": (), "local": True}


def live(title: str, check, epic: Optional[str] = None, note: str = "", needs: tuple = ()) -> dict:
    """A real check. ``epic`` is optional: set it when the check is a partial baseline of a
    feature that a later epic completes (the report still shows the check as implemented)."""
    return {"title": title, "check": check, "epic": epic, "note": note, "needs": tuple(needs)}


def scenario(id: str, title: str, dirs, steps, checks, plan=(), baseline=(), blurb: str = "",
             prototype: bool = True) -> Scenario:
    """Build a Scenario. ``checks`` are the prototype's criteria in prototype order (keys c01..);
    ``plan`` are plan acceptance clauses the prototype does not simulate (keys p01..);
    ``baseline`` are extra real checks against today's daemon (keys b01..)."""
    crit = []
    for i, c in enumerate(checks, 1):
        crit.append(Criterion(key=f"c{i:02d}", kind="prototype", title=c["title"], epic=c.get("epic"),
                              check=c.get("check"), note=c.get("note", ""), needs=c.get("needs", ()),
                              local=c.get("local", False)))
    for i, c in enumerate(plan, 1):
        crit.append(Criterion(key=f"p{i:02d}", kind="plan", title=c["title"], epic=c.get("epic"),
                              check=c.get("check"), note=c.get("note", ""), needs=c.get("needs", ()),
                              local=c.get("local", False)))
    for i, c in enumerate(baseline, 1):
        crit.append(Criterion(key=f"b{i:02d}", kind="baseline", title=c["title"], epic=c.get("epic"),
                              check=c.get("check"), note=c.get("note", ""), needs=c.get("needs", ()),
                              local=c.get("local", False)))
    return Scenario(id=id, title=title, dirs=tuple(dirs), steps=tuple(steps), criteria=tuple(crit),
                    blurb=blurb, prototype=prototype)


# --------------------------------------------------------------------------- evidence

@dataclass
class Evidence:
    method: str
    params: dict
    ok: bool
    snippet: str
    ms: int

    def to_json(self) -> dict:
        return {"method": self.method, "params": self.params, "ok": self.ok,
                "snippet": self.snippet, "ms": self.ms}


@dataclass
class Result:
    scenario: str
    key: str
    title: str
    kind: str
    status: str
    reason: str = ""
    epic: Optional[str] = None
    evidence: list = field(default_factory=list)

    @property
    def id(self) -> str:
        return f"{self.scenario}.{self.key}"

    def to_json(self) -> dict:
        return {"id": self.id, "title": self.title, "kind": self.kind, "status": self.status,
                "reason": self.reason, "epic": self.epic,
                "evidence": [e.to_json() for e in self.evidence]}


class CheckFailed(Exception):
    """Raised by a check when the daemon's real state does not meet the criterion."""


class RpcError(Exception):
    def __init__(self, method: str, code: str, message: str):
        super().__init__(f"{method} -> {code}: {message}")
        self.method, self.code, self.message = method, code, message


def redact(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: ("***" if _SECRET_KEY_RE.search(str(k)) and not isinstance(v, bool) else redact(v))
                for k, v in value.items()}
    if isinstance(value, list):
        return [redact(v) for v in value]
    return value


def snippet(value: Any, limit: int = SNIPPET_CHARS) -> str:
    text = json.dumps(redact(value), ensure_ascii=False, sort_keys=True, default=str)
    return text if len(text) <= limit else text[:limit] + f"… (+{len(text) - limit} chars)"


# --------------------------------------------------------------------------- live context

class LiveContext:
    """What a check sees: the live Contract A client plus an evidence recorder.

    ``call`` records every request/response pair as evidence. ``expect_error`` records the error
    the daemon returned (a rejection is evidence too). Probe sessions created through
    ``probe_session()`` are deleted in ``close()``.
    """

    def __init__(self, client, env: Optional[dict] = None):
        self.client = client
        self.env = dict(os.environ if env is None else env)
        self.evidence: list = []
        self.cache: dict = {}
        self._cleanup: list = []

    async def call(self, method: str, params: Optional[dict] = None, timeout: float = 30.0) -> dict:
        params = params or {}
        t0 = time.monotonic()
        resp = await self.client.request(method, params, timeout=timeout)
        ms = int((time.monotonic() - t0) * 1000)
        ok = bool(resp.get("ok"))
        body = resp.get("result", {}) if ok else resp.get("error", {})
        self.evidence.append(Evidence(method, redact(params), ok, snippet(body), ms))
        if not ok:
            raise RpcError(method, str(body.get("code")), str(body.get("message")))
        return body if isinstance(body, dict) else {"value": body}

    async def expect_error(self, method: str, params: Optional[dict] = None, timeout: float = 30.0) -> dict:
        """Call ``method`` expecting the daemon to refuse it; returns the error object."""
        try:
            result = await self.call(method, params, timeout)
        except RpcError as exc:
            return {"code": exc.code, "message": exc.message}
        raise CheckFailed(f"{method} was accepted but should have been refused: {snippet(result, 160)}")

    def note(self, what: str, value: Any) -> None:
        """Record an event or other observation (e.g. an unsolicited frame) as evidence."""
        self.evidence.append(Evidence(what, {}, True, snippet(value), 0))

    async def wait_event(self, name: str, predicate=lambda d: True, timeout: float = 15.0):
        data = await self.client.wait_event(name, predicate, timeout)
        if data is not None:
            self.note(f"event {name}", data)
        return data

    async def probe_session(self) -> str:
        """One throwaway session per run, shared by checks; deleted at the end."""
        if "probe_session" in self.cache:
            sid = self.cache["probe_session"]
            if isinstance(sid, Exception):
                raise sid
            return sid
        params = {"profile": self.env.get("JARVIS_SESSION_PROFILE", "coder"),
                  "brain": self.env.get("JARVIS_SESSION_BRAIN", "codex"),
                  "title": "acceptance-probe"}
        if self.env.get("JARVIS_E2E_MODEL"):
            params["model"] = self.env["JARVIS_E2E_MODEL"]
        self.client.clear_events("session.opened")
        try:
            res = await self.call("session.create", params, timeout=90.0)
        except Exception as exc:  # cache the failure so every dependent check reports it once
            self.cache["probe_session"] = exc
            raise
        sid = res.get("session_id")
        if not sid:
            err = CheckFailed(f"session.create returned no session_id: {snippet(res, 160)}")
            self.cache["probe_session"] = err
            raise err
        self.cache["probe_session"] = sid
        self._cleanup.append(("session.delete", {"session_id": sid}))
        return sid

    async def engine_call(self, method: str, params: Optional[dict] = None, timeout: float = 30.0) -> dict:
        """Call ``method`` over a SECOND connection authenticated with the restricted ENGINE token
        (E44.01) and return the raw response ({ok, result|error}). Recorded as evidence."""
        if "engine_client" not in self.cache:
            import client as _client
            self.cache["engine_client"] = await _client.ControlClient.connect(
                self.env, token=_client.engine_token(self.env))
        params = params or {}
        t0 = time.monotonic()
        resp = await self.cache["engine_client"].request(method, params, timeout=timeout)
        ok = bool(resp.get("ok"))
        body = resp.get("result", {}) if ok else resp.get("error", {})
        self.evidence.append(Evidence("[engine token] " + method, redact(params), ok, snippet(body),
                                      int((time.monotonic() - t0) * 1000)))
        return resp

    async def close(self) -> None:
        for method, params in reversed(self._cleanup):
            try:
                await self.client.request(method, params, timeout=20.0)
            except Exception:  # best effort; a leftover probe session is harmless
                pass
        self._cleanup.clear()
        eng = self.cache.pop("engine_client", None)
        if eng is not None:
            try:
                await eng.close()
            except Exception:  # noqa: BLE001
                pass


# --------------------------------------------------------------------------- verifier

class Verifier:
    """Checks every criterion of a scenario and returns one Result per criterion.

    * no check                 -> pending ("pending: E45")
    * live check, static mode  -> pending ("not run: --static")
    * live check, env missing  -> pending ("needs JARVIS_ACCEPT_BRAIN=1")
    * live check               -> pass only if it raised nothing AND recorded evidence
    """

    def __init__(self, client=None, env: Optional[dict] = None, static: bool = False,
                 check_timeout: float = 120.0):
        self.client = client
        self.env = dict(os.environ if env is None else env)
        self.static = static or client is None
        self.check_timeout = check_timeout
        self.ctx = None if self.static else LiveContext(client, self.env)
        self.local_ctx = LiveContext(None, self.env)   # for local checks (no daemon)

    async def verify(self, sc: Scenario) -> list:
        out = []
        for c in sc.criteria:
            out.append(await self._one(sc, c))
        return out

    async def _one(self, sc: Scenario, c: Criterion) -> Result:
        base = dict(scenario=sc.id, key=c.key, title=c.title, kind=c.kind, epic=c.epic)
        if c.check is None:
            return Result(status=PENDING, reason=f"pending: {c.epic}", **base)
        missing = [n for n in c.needs
                   if self.env.get(n, "").strip().lower() in ("", "0", "false", "no")]
        if c.local:
            return await self._run(c, self.local_ctx, base)
        if self.static:
            return Result(status=PENDING, reason="not run: --static", **base)
        if missing:
            return Result(status=PENDING, reason="needs " + ", ".join(f"{n}" for n in missing), **base)
        return await self._run(c, self.ctx, base)

    async def _run(self, c: Criterion, ctx: "LiveContext", base: dict) -> Result:
        ctx.evidence = []
        try:
            await asyncio.wait_for(c.check(ctx), timeout=self.check_timeout)
        except (CheckFailed, AssertionError) as exc:
            return Result(status=FAIL, reason=str(exc) or "assertion failed", evidence=ctx.evidence, **base)
        except RpcError as exc:
            return Result(status=FAIL, reason=f"daemon error: {exc}", evidence=ctx.evidence, **base)
        except asyncio.TimeoutError:
            return Result(status=FAIL, reason=f"timed out after {self.check_timeout:.0f}s",
                          evidence=ctx.evidence, **base)
        except Exception as exc:  # noqa: BLE001 -- any harness/transport error is a FAIL with its reason
            return Result(status=FAIL, reason=f"{type(exc).__name__}: {exc}", evidence=ctx.evidence, **base)
        if not ctx.evidence:
            return Result(status=FAIL, reason="no evidence recorded (a check must read real daemon state)", **base)
        return Result(status=PASS, evidence=ctx.evidence, **base)

    async def close(self) -> None:
        if self.ctx is not None:
            await self.ctx.close()
