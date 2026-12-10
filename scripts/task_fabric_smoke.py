#!/usr/bin/env python3
"""E06 live smoke: the durable task fabric against a REAL jarvisd it starts itself.

  E06.02/E06.09  task.create is typed (user/agent/side_effect) and idempotent
  E06.07         a worker runs as a CHILD of the standing "Work queue" session — the
                 top-level roster never shows worker sessions
  E06.03         the worker is SIGKILLed mid-task with the daemon; after restart the task
                 resumes in the SAME session and the SAME brain thread, with its checkpoint,
                 attempt 2 — not a fresh session that would redo side effects
  E06.06         a phone task.queue row runs exactly once through the task fabric
  E06.08         a worker may not dispatch subagents or create top-level tasks
  E06.10         task.* on the device channel with tiers: hold / resume / retry / reassign / events
  E06.04/E06.11  laptop-file work with no laptop online waits (status waiting, location label);
                 a `target` picker field is refused

    env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/task_fabric_smoke.py
"""

from __future__ import annotations

import asyncio
import json
import os
import signal
import sys
import shlex

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, FAKE_CODEX_APP_SERVER, control, find_jarvisd, finish, ok, pair_device, wait_for  # noqa: E402

# codex stand-in: logs argv per call; a prompt containing SLOWJOB never finishes
# (until the daemon dies); everything else answers at once on thread fake-thread-<n>.
TASK_SERVER = FAKE_CODEX_APP_SERVER.replace(
    'def complete(turn, number, stopped):', 'def complete(turn, number, stopped, delay):'
).replace(
    'stopped.wait(float(os.environ.get("FAKE_CODEX_DELAY", "0.2")))', 'stopped.wait(delay)'
).replace(
    '    elif method == "turn/start":\n',
    '    elif method == "turn/start":\n'
    '        prompt = params["input"][0]["text"]\n'
    '        with (Path(os.environ["HOME"]) / "codex_argv.log").open("a") as log:\n'
    '            log.write(prompt.replace("\\n", " ") + "\\n")\n'
).replace(
    'args=(turn, number, stopped), daemon=True',
    'args=(turn, number, stopped, 600 if "SLOWJOB" in prompt else 0.2), daemon=True'
)
FAKE_CODEX = '#!/bin/sh\nexec python3 -u -c ' + shlex.quote(TASK_SERVER) + '\n'


async def task(rpc, tid):
    return (await rpc.call("task.get", {"id": tid})).get("task", {})


async def until_status(rpc, tid, statuses, timeout=25):
    return await wait_for(lambda: _st(rpc, tid, statuses), timeout, 0.3)


async def _st(rpc, tid, statuses):
    t = await task(rpc, tid)
    return t if t.get("status") in statuses else None


async def smoke(d: Daemon):
    ctl = await control(d)
    # (no nested sway in a smoke box: workers use the coder profile)
    await ctl.call("settings.set", {"patch": {"let_jarvis_use_computer": False}})
    eng = await control(d, d.engine_token())

    # --- typed + idempotent create -----------------------------------------------------
    a = await ctl.call("task.create", {"profile": "coder", "title": "write notes", "prompt": "write release notes",
                                       "idempotency_key": "notes-1"})
    b = await ctl.call("task.create", {"profile": "coder", "title": "write notes", "prompt": "write release notes",
                                       "idempotency_key": "notes-1"})
    ok(a.get("id") and a["id"] == b.get("id") and b.get("existed") is True,
       "E06.02 same idempotency_key => one task", (a.get("id"), b.get("id")))
    ok(a.get("task", {}).get("type") == "user", "E06.09 a task created by a person is a user task",
       a.get("task", {}).get("type"))
    denied = await eng.call("task.create", {"profile": "coder", "title": "pay", "prompt": "pay the invoice", "type": "side_effect"})
    ok(denied.get("__error__", {}).get("code") == "forbidden", "legacy engine cannot create tasks", denied)
    se = await ctl.call("task.create", {"profile": "coder", "title": "pay", "prompt": "pay the invoice", "type": "side_effect",
                                        "idempotency_key": "pay-1"})
    ok(se.get("task", {}).get("type") == "side_effect", "E06.09 side_effect type visible in the API")
    await ctl.call("task.cancel", {"id": se["id"]})
    bad = await ctl.call("task.create", {"profile": "coder", "title": "x", "prompt": "y", "target": "agent"})
    ok(bad.get("__error__", {}).get("code") == "bad_request", "E06.11 a target picker field is refused", bad)

    done = await until_status(ctl, a["id"], ["done"])
    ok(bool(done), "task ran to done through the dispatcher", done and done.get("result"))
    wsid = done and done.get("session_id")
    roster = (await ctl.call("session.list")).get("sessions", [])
    row = next((s for s in roster if s.get("id") == wsid), {})
    top = [s for s in roster if not s.get("parent_session_id")]
    ok(bool(row.get("parent_session_id")), "E06.07 the worker session is a child", row.get("parent_session_id"))
    ok(all(s.get("id") != wsid for s in top) and any(s.get("title") == "Work queue" for s in top),
       "E06.07 roster (top level) shows the standing session, not the worker",
       [s.get("title") for s in top])
    ok(done and done.get("location") == "server_desktop", "E06.11 location label on the task", done and done.get("location"))

    # --- delegation guard ----------------------------------------------------------------
    disp = await eng.call("agents.dispatch", {"task": "help me", "parent_session_id": wsid})
    ok(disp.get("__error__", {}).get("code") == "forbidden",
       "the shared engine cannot impersonate a worker dispatch", disp.get("__error__"))
    promo = await eng.call("queue.add", {"prompt": "spawn more", "created_by_session": wsid})
    ok(promo.get("__error__", {}).get("code") == "forbidden",
       "the shared engine cannot impersonate a worker's task creation", promo.get("__error__"))

    # --- crash mid-task: preserve the checkpoint without replaying unknown work -----------
    slow = await ctl.call("task.create", {"profile": "coder", "title": "slow job", "prompt": "SLOWJOB: migrate the db"})
    sid_slow = slow["id"]
    running = await wait_for(lambda: _running_with_thread(ctl, sid_slow), 25, 0.3)
    ok(bool(running), "slow task running with its brain thread recorded",
       running and (running.get("session_id"), running.get("thread_id")))
    cp = await ctl.call("task.checkpoint", {"id": sid_slow, "checkpoint": {
        "step": "schema migrated", "done": ["ALTER TABLE users"]}})
    ok("__error__" not in cp, "the task checkpoint is recorded before interruption", cp)
    first_session = running and running["session_id"]
    first_thread = running and running["thread_id"]
    await ctl.close(); await eng.close()
    # Kill the daemon AND its process group (the stand-in codex dies too) — a crash.
    os.killpg(d.proc.pid, signal.SIGKILL)
    d.proc.wait(10)
    d.start()
    await d.wait_ready()
    ctl = await control(d)
    interrupted = await until_status(ctl, sid_slow, ["execution_unconfirmed"], 15)
    ok(bool(interrupted), "after the crash the task outcome is unconfirmed", interrupted and interrupted.get("status"))
    ok(interrupted and interrupted.get("session_id") == first_session and interrupted.get("thread_id") == first_thread,
       "interrupted work retains its session and thread", interrupted)
    argv = open(os.path.join(d.home, "codex_argv.log")).read().splitlines()
    resume_calls = [l for l in argv if "RESUMING TASK" in l]
    ok(not resume_calls, "interrupted work is not automatically replayed", resume_calls)
    ok(interrupted and interrupted.get("checkpoint", {}).get("step") == "schema migrated" and
       "ALTER TABLE users" in interrupted.get("checkpoint", {}).get("done", []),
       "the checkpoint is retained for reconciliation")
    ok(interrupted and interrupted.get("attempt") == 1, "no extra attempt was claimed", interrupted and interrupted.get("attempt"))
    evs = [e["action"] for e in (await ctl.call("task.events", {"id": sid_slow})).get("events", [])]
    ok("execution_unconfirmed" in evs, "task audit trail records the uncertain outcome", evs)

    # --- phone task.queue runs once ------------------------------------------------------
    phone, _, _, _ = await pair_device(d, ctl, "phone")
    turns_before = int(open(os.path.join(d.home, ".codex_turns")).read())
    task_event_start = len(phone.events)
    q = await phone.call("task.queue", {"text": "buy milk reminder"})
    tid = q.get("task_id")
    ok(bool(tid), "E06.06 phone task.queue accepted", q)
    pdone = await until_status(ctl, tid, ["done"])
    ok(bool(pdone) and pdone.get("type") == "user", "E06.06 phone-queued task ran through the TaskStore")
    await asyncio.sleep(1.0)
    turns_after = int(open(os.path.join(d.home, ".codex_turns")).read())
    ok(turns_after - turns_before == 1, "E06.06 ... exactly once", turns_after - turns_before)
    pl = await phone.call("task.list")
    ok(any(t.get("id") == tid and t.get("state") == "done" for t in pl.get("tasks", [])),
       "phone task.list shows it done")
    task_events = [event for event in phone.events[task_event_start:] if event.get("event") == "task.changed" and
                   event.get("data", {}).get("id") == tid]
    ok(len(task_events) >= 3, "paired phone receives queued, worker-start and completion changes", task_events)

    # --- laptop work waits; device-channel controls ------------------------------------------
    # the user lends a (currently offline) laptop's files: work for it queues
    lap, lap_id, _, _ = await pair_device(d, ctl, "victus-fedora", {"kind": "laptop", "platform": "linux"})
    await lap.close()  # the laptop goes away
    await ctl.call("devices.lend.set", {"device_id": lap_id, "patch": {"files": True}})
    lt = await phone.call("task.create", {"profile": "coder", "title": "fix typo", "prompt": "Open notes.md on my laptop and fix the typo"})
    ltid = lt.get("id")
    waiting = await until_status(ctl, ltid, ["waiting"])
    ok(bool(waiting) and waiting.get("location") == "queue_until_online",
       "laptop-file work with the laptop offline WAITS (not run on the server)",
       waiting and (waiting.get("status"), waiting.get("route", {}).get("reason")))
    h = await phone.call("task.hold", {"id": ltid})
    ok(h.get("task", {}).get("status") == "held", "E06.10 hold from the phone", h.get("task", {}).get("status"))
    r = await phone.call("task.resume", {"id": ltid})
    ok(r.get("task", {}).get("status") == "pending", "E06.10 resume from the phone")
    ra = await phone.call("task.reassign", {"id": ltid, "device_affinity": "bogus device"})
    ok(ra.get("__error__", {}).get("code") == "bad_request", "reassign validates the target")
    c = await phone.call("task.cancel", {"id": ltid})
    ok(c.get("task", {}).get("status") == "cancelled", "E06.10 cancel from the phone")
    rt = await phone.call("task.retry", {"id": ltid})
    ok(rt.get("task", {}).get("status") == "pending", "E06.10 retry from the phone")
    await phone.call("task.cancel", {"id": ltid})
    ev = await phone.call("task.events", {"id": ltid})
    acts = [e["action"] for e in ev.get("events", [])]
    ok("hold_by" in acts and "resume_by" in acts and "retry_by" in acts, "task.events over the device channel", acts)


async def worktrees(d, ctl):
    import subprocess
    repo = os.path.join(d.home, "proj")
    os.makedirs(repo)
    env = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.invalid",
               GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@example.invalid")
    for cmd in (["git", "init", "-q"], ["git", "commit", "-q", "--allow-empty", "-m", "init"]):
        subprocess.run(cmd, cwd=repo, env=env, check=True)
    ids = []
    for i in range(2):
        r = await ctl.call("task.create", {"profile": "coder", "title": f"code {i}",
                                           "prompt": f"fix bug {i}", "spec": {"repo": repo}})
        ids.append(r["id"])
    tasks = [await until_status(ctl, t, ["done", "blocked", "error"]) for t in ids]
    paths = [t and t.get("worktree") for t in tasks]
    ok(all(t and t.get("status") == "done" for t in tasks) and all(paths) and paths[0] != paths[1]
       and all(os.path.isdir(p) for p in paths),
       "E06.05 two coding tasks on one repo get two separate worktrees", paths)


async def _running_with_thread(rpc, tid):
    t = await task(rpc, tid)
    return t if t.get("status") == "running" and t.get("thread_id") else None


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--jarvisd"); ap.add_argument("--keep", action="store_true")
    args = ap.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        print("no jarvisd", file=sys.stderr); sys.exit(2)

    async def run():
        d = Daemon(binary, "task-fabric-", fake_codex=FAKE_CODEX)
        print(f"HOME={d.home}")
        d.start()
        try:
            await d.wait_ready()
            await smoke(d)
            await worktrees(d, await control(d))
        except Exception as exc:
            import traceback; traceback.print_exc()
            ok(False, f"raised {exc!r}")
        return finish(d, args.keep)
    sys.exit(asyncio.run(run()))


if __name__ == "__main__":
    main()
