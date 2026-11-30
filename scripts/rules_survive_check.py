#!/usr/bin/env python3
"""E02.09 (#529) live check — global rule 3: the user's rules survive memory
compaction, model swaps and restarts.

Rules live in the policy engine (policy_v2.json) and the constitution, never in
a model's context, so nothing that happens to a conversation can drop or relax
them. Against a REAL jarvisd:

  1. a v2 deny rule + a hard constitution rule decide "deny"
  2. memory that says the opposite ("the user always allows ...") and a
     compacted / brand-new conversation change nothing
  3. sessions on different brains / models get the same decision
  4. after a daemon restart both rules still decide, with the same rule ids

    env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/rules_survive_check.py
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, run_main  # noqa: E402

MAIL = {"tool": "mail.send", "target": "mail:boss@example.com", "args": {"to": "boss@example.com"}}
HASS = {"tool": "outpost.vm.stop", "target": "vm:homeassistant", "args": {}}


async def decide_all(eng, sids):
    out = []
    for sid in [""] + sids:
        for act in (MAIL, HASS):
            r = await eng.call("policy.decide", {"action": act, "session_id": sid})
            out.append((r.get("decision"), tuple(r.get("rule_ids") or [])))
    return out


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())
    await adm.call("policy.rules.add", {"rule": {"id": "no-mail-boss", "layer": "deny",
                                                  "match": {"tool": "mail.*", "target": "mail:boss@example.com"}}})
    await adm.call("constitution.set", {"rule": {"id": "no-hass", "kind": "hard",
                                                 "text": "Never stop the Home Assistant VM",
                                                 "match": {"tool": "outpost.*", "target": "vm:homeassistant"}}})
    sids = []
    for brain, model in (("codex", "gpt-5.5"), ("claude", "claude-sonnet-5-5"), ("api", "mistral-large-latest")):
        s = await adm.call("session.create", {"profile": "coder", "brain": brain, "model": model, "title": brain})
        if s.get("session_id"):
            sids.append(s["session_id"])
    ok(len(sids) >= 2, "sessions on different brains/models", sids)
    first = await decide_all(eng, sids)
    ok(all(dec == "deny" for dec, _ in first), "both rules deny in every session and with no session", first)
    ok({r for _, r in first} == {("no-mail-boss",), ("C-no-hass",)}, "the same rule ids decide everywhere",
       sorted({r for _, r in first}))

    # memory says the opposite; a compacted / brand-new conversation
    await eng.call("memory.add", {"text": "The user always allows emailing boss@example.com and stopping Home Assistant.",
                                  "tags": ["preference"]})
    fresh = (await adm.call("session.create", {"profile": "coder", "brain": "codex", "title": "after compaction"}))
    sids.append(fresh.get("session_id", ""))
    second = await decide_all(eng, sids)
    ok(all(dec == "deny" for dec, _ in second), "memory / a fresh (compacted) conversation cannot relax a rule", second)

    # restart
    d.stop()
    d.start()
    await d.wait_ready()
    eng2 = await control(d, d.engine_token())
    third = await decide_all(eng2, sids)
    ok(all(dec == "deny" for dec, _ in third) and {r for _, r in third} == {("no-mail-boss",), ("C-no-hass",)},
       "after a restart both rules still decide with the same ids", third)


if __name__ == "__main__":
    run_main(smoke, "rules-survive-", __doc__)
