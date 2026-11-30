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
  6. the first ingestion: a fact-review card; only kept facts are stored
  7. an optional voice, and the briefing last creates the schedule and finishes; reset is idempotent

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
    ok(s.get("stage") == "look" and (s.get("card") or {}).get("card") == "look" and len(s.get("stages", [])) == 9,
       "starts at look, with the main bot's card", {k: s.get(k) for k in ("stage", "card", "stages")})

    r = await adm.call("onboarding.answer", {"stage": "life", "answer": {"areas": ["school"]}})
    ok(err(r) == "out_of_order", "skipping ahead is refused", r)
    r = await eng.call("onboarding.answer", {"stage": "look", "answer": {"body": "cloud", "colour": "#ff9f1c"}})
    ok(err(r) == "forbidden", "an agent can't answer", r)
    speech = await adm.call("voice.config", {})
    ok(speech.get("mistral_configured") is False and "api_key" not in speech, "speech status exposes only configuration metadata")
    r = await eng.call("voice.config", {"action": "mistral", "api_key": "test-key"})
    ok(err(r) == "forbidden", "an agent cannot configure speech credentials")
    r = await adm.call("voice.config", {"action": "mistral", "api_key": "bad\nkey"})
    ok(err(r) == "bad_request", "malformed credentials are refused before reaching Mistral")

    r = await adm.call("onboarding.answer", {"stage": "look", "answer": {"body": "cloud", "colour": "#ff9f1c"}})
    ok(r.get("stage") == "names" and (r.get("executive") or {}).get("face", {}).get("body") == "cloud",
       "look -> the executive's face really changes", r.get("executive"))
    phone, _, _, psk = await pair_device(d, adm, "onb-phone")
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
    ok(r.get("stage") == "facts", "connect -> facts", r.get("stage") or r)
    g = await adm.call("connector.scopes", {})
    ok("github.read" in (g.get("grants") or {}).get("exec", []), "the reviewed scope is granted to the main bot", g)
    # E21.08: the first ingestion -> a fact-review card; only what you keep is stored
    cands = [c.get("text") for c in r.get("fact_candidates") or []]
    ok(any("Sam" in t for t in cands) and any("coding projects" in t for t in cands) and any("GitHub account: sam" in t for t in cands),
       "candidate facts from your answers + the connected accounts", cands)
    keep = [cands[0], "Sam prefers mornings for deep work."]
    r = await adm.call("onboarding.answer", {"stage": "facts", "answer": {"keep": keep}})
    ok(r.get("stage") == "pair", "facts -> pair", r.get("stage") or r)
    ml = await adm.call("memory.search", {"query": "prefers mornings"})
    hits = [m for m in (ml.get("memories") or ml.get("results") or []) if "prefers mornings" in (m.get("text") or "")]
    ok(len(hits) == 1, "the kept (edited) fact is in memory", ml)
    r = await adm.call("onboarding.answer", {"stage": "facts", "answer": {"keep": keep}})
    ml = await adm.call("memory.search", {"query": "prefers mornings"})
    hits = [m for m in (ml.get("memories") or ml.get("results") or []) if "prefers mornings" in (m.get("text") or "")]
    ok(len(hits) == 1, "re-answering doesn't store it twice", len(hits))
    allm = await adm.call("memory.list", {})
    texts = [m.get("text") for m in (allm.get("memories") or allm.get("items") or [])]
    ok(not any("small business" in (t or "") for t in texts), "what you dropped is not stored", texts)
    r = await adm.call("onboarding.answer", {"stage": "pair", "answer": {}})
    ok(r.get("stage") == "voice", "pair recorded", r.get("stage"))
    r = await adm.call("onboarding.answer", {"stage": "voice", "answer": {"voice": "unknown-test-voice"}})
    ok(err(r) == "bad_request", "an unknown voice cannot be saved through onboarding")
    r = await adm.call("onboarding.answer", {"stage": "voice", "answer": {"voice": "en_paul_neutral"}})
    ok(r.get("stage") == "brief", "voice -> brief (the briefing is last)", r.get("stage"))
    bot = await adm.call("bots.get", {"id": "exec"})
    ok(bot.get("voice_id") == "en_paul_neutral", "the executive’s voice is set", bot.get("voice_id"))
    r = await adm.call("onboarding.answer", {"stage": "brief", "answer": {"time": "6:58"}})
    ok(err(r) == "bad_request", "a bad time is refused", r)
    r = await adm.call("onboarding.answer", {"stage": "brief", "answer": {"time": "06:58"}})
    ok(r.get("done") is True, "brief -> done", r.get("done"))
    pc = await adm.call("proactive.get", {})
    ok(pc.get("briefing_time") == "06:58", "the briefing schedule is set", pc.get("briefing_time"))
    st = await adm.call("settings.get", {})
    ok(st.get("setup_complete") is True, "setup is complete", st.get("setup_complete"))

    phone, _, _, _ = await pair_device(d, adm, "onb-phone", sk=psk)  # its socket died with the restart
    r = await phone.call("onboarding.answer", {"stage": "brief", "answer": {"time": "03:00"}})
    ok(err(r) == "forbidden", "a phone can't retime the briefing (or re-answer once done)", r)
    r = await phone.call("onboarding.reset", {})
    ok(err(r) == "forbidden", "a phone can't restart the first-run chat", r)
    r1 = await adm.call("onboarding.reset", {})
    r2 = await adm.call("onboarding.reset", {})
    ok(r1.get("stage") == "look" and r2.get("stage") == "look" and r2.get("done") is False,
       "run the first-run chat again: back to look, idempotent", {k: r2.get(k) for k in ("stage", "done")})
    ok((r2.get("executive") or {}).get("name") == "Nova", "what was set stays until answered differently", r2.get("executive"))


if __name__ == "__main__":
    run_main(smoke, "cindro-onb-", __doc__)
