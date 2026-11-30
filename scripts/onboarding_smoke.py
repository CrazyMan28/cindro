#!/usr/bin/env python3
"""E21.02 live smoke: the first-run chat's state lives on the server and
resumes after a restart, against a REAL jarvisd:

  1. it starts at "look" with the main bot's card
  2. answers apply for real (the executive's face + name, your name,
     personality, a proposed team) and advance one stage at a time;
     skipping ahead is refused; an agent can't answer
  3. a paired phone sees onboarding.changed and can continue the chat
  4. after a restart it resumes at the same stage with the same answers
  5. connector cards: reviewed scopes are granted only for connected accounts
  6. the briefing answer creates the schedule and finishes; reset is idempotent

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/onboarding_smoke.py
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, pair_device, run_main, wait_for  # noqa: E402


def err(r):
    return (r.get("__error__") or {}).get("code") if isinstance(r, dict) else None


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())
    s = await adm.call("onboarding.get", {})
    ok(s.get("stage") == "look" and (s.get("card") or {}).get("card") == "look" and len(s.get("stages", [])) == 7,
       "starts at look, with the main bot's card", {k: s.get(k) for k in ("stage", "card", "stages")})

    r = await adm.call("onboarding.answer", {"stage": "life", "answer": {"areas": ["school"]}})
    ok(err(r) == "out_of_order", "skipping ahead is refused", r)
    r = await eng.call("onboarding.answer", {"stage": "look", "answer": {"body": "cloud", "colour": "#ff9f1c"}})
    ok(err(r) == "forbidden", "an agent can't answer", r)

    r = await adm.call("onboarding.answer", {"stage": "look", "answer": {"body": "cloud", "colour": "#ff9f1c"}})
    ok(r.get("stage") == "names" and (r.get("executive") or {}).get("face", {}).get("body") == "cloud",
       "look -> the executive's face really changes", r.get("executive"))
    phone, _, _, _ = await pair_device(d, adm, "onb-phone")
    r = await adm.call("onboarding.answer", {"stage": "names", "answer": {"bot_name": "Nova", "user_name": "Sam"}})
    ok(r.get("stage") == "personality" and (r.get("executive") or {}).get("name") == "Nova", "names -> bot + user name", r.get("executive"))
    seen = await wait_for(lambda: [e for e in phone.events if e.get("event") == "onboarding.changed"
                                   and e["data"].get("stage") == "personality"], 8)
    ok(bool(seen), "the phone sees onboarding.changed")
    r = await phone.call("onboarding.answer", {"stage": "personality", "answer": {"vibe": "Calm & direct"}})
    ok(r.get("stage") == "life", "the phone continues the chat", r.get("stage") or r)

    d.stop()
    d.start()
    await d.wait_ready()
    adm = await control(d)
    s = await adm.call("onboarding.get", {})
    ok(s.get("stage") == "life" and s.get("answers", {}).get("names", {}).get("user_name") == "Sam",
       "resumes after a restart at the same stage, with the answers", {k: s.get(k) for k in ("stage", "answers")})
    st = await adm.call("settings.get", {})
    ok(st.get("user_name") == "Sam", "your name is in settings", st.get("user_name"))

    r = await adm.call("onboarding.answer", {"stage": "life", "answer": {"areas": ["school", "coding projects", "small business"]}})
    ok(r.get("stage") == "connect" and isinstance(r.get("team_proposals"), list), "life -> a proposed team", r.get("team_proposals"))
    # E21.03: connector cards — the reviewed scopes go to the main bot, only for
    # providers the user really connected with their own account.
    r = await adm.call("onboarding.answer", {"stage": "connect", "answer": {"grants": ["calendar.read"]}})
    ok(err(r) == "not_connected", "a scope for an account that isn't connected is refused", r)
    r = await adm.call("onboarding.answer", {"stage": "connect", "answer": {"grants": ["root.everything"]}})
    ok(err(r) == "bad_request", "an unknown scope is refused", r)
    await adm.call("connector.github.token.set", {"token": "ghp_smoke", "account": "sam"})
    r = await adm.call("onboarding.answer", {"stage": "connect", "answer": {"grants": ["github.read"]}})
    ok(r.get("stage") == "pair", "connect -> pair", r.get("stage") or r)
    g = await adm.call("connector.scopes", {})
    ok("github.read" in (g.get("grants") or {}).get("exec", []), "the reviewed scope is granted to the main bot", g)
    r = await adm.call("onboarding.answer", {"stage": "pair", "answer": {}})
    ok(r.get("stage") == "brief", "pair recorded", r.get("stage"))
    r = await adm.call("onboarding.answer", {"stage": "brief", "answer": {"time": "6:58"}})
    ok(err(r) == "bad_request", "a bad time is refused", r)
    r = await adm.call("onboarding.answer", {"stage": "brief", "answer": {"time": "06:58"}})
    ok(r.get("done") is True, "brief -> done", r.get("done"))
    pc = await adm.call("proactive.get", {})
    ok(pc.get("briefing_time") == "06:58", "the briefing schedule is set", pc.get("briefing_time"))
    st = await adm.call("settings.get", {})
    ok(st.get("setup_complete") is True, "setup is complete", st.get("setup_complete"))

    r1 = await adm.call("onboarding.reset", {})
    r2 = await adm.call("onboarding.reset", {})
    ok(r1.get("stage") == "look" and r2.get("stage") == "look" and r2.get("done") is False,
       "run the first-run chat again: back to look, idempotent", {k: r2.get(k) for k in ("stage", "done")})
    ok((r2.get("executive") or {}).get("name") == "Nova", "what was set stays until answered differently", r2.get("executive"))


if __name__ == "__main__":
    run_main(smoke, "cindro-onb-", __doc__)
