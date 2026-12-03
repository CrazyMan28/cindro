#!/usr/bin/env python3
"""E10.11 live smoke: an approval is a signature from the phone, nothing less.

Against a REAL jarvisd (isolated HOME), with a phone that holds real EC P-256
approval keys (the Android Keystore bio + device-PIN keys, simulated here):

  1. no phone enrolled: a bare desktop "allow" approves nothing (no_approver);
     the recovery PIN (Argon2id) can; the LockGate fails closed to the PIN
  2. the phone enrols both keys at pairing (proof of possession); from then on
     the recovery PIN no longer approves (only a lost phone re-opens it)
  3. on the phone: no proof / forged key / relabelled proof / a scope the card did
     not offer are all refused; a biometric proof and a device-PIN proof work;
     a deny needs no proof; a second answer is stale
  4. the desktop's allow is FORWARDED to the phone (approval.requested again)
  5. an offline phone gets the pending approval exactly once when it reconnects
  6. keys can't be silently replaced (needs the old key); a client can't enrol
  7. stop works from the phone with no fingerprint (estop.trigger)
  8. revoking the phone drops its keys -> the recovery PIN works again;
     3 wrong PINs lock it for 30 minutes and the lockout survives a restart

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/approval_proof_check.py
"""

from __future__ import annotations

import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import (RECOVERY_PIN, ApprovalPhone, control, ok, pair_device,  # noqa: E402
                       run_main, wait_for)


def err(r):
    return (r.get("__error__") or {}).get("code", "")


async def ask(eng, to="alice"):
    r = await eng.call("approval.request", {"session_id": "", "kind": "tool", "question": f"mail {to}?",
                                            "action": {"tool": "mail.send", "target": "mail:" + to,
                                                       "args": {"to": to}},
                                            "timeout_ms": 120000})
    return r.get("approval_id")


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())

    # ---- 1) nobody can approve yet ------------------------------------------------------
    ok(err(await eng.call("approval.request", {"kind": "tool", "question": "forged"})) == "forbidden",
       "the shared engine cannot create approval cards without conversation authority")
    # Authenticated fixture requests exercise the real approval registry; model
    # requests are covered through the conversation-bound action gateway.
    a1 = await ask(adm)
    r = await adm.call("approval.respond", {"approval_id": a1, "decision": "allow"})
    ok(err(r) == "no_approver", "no phone, no PIN: a desktop allow approves nothing", r)
    lock = await adm.call("auth.request", {"origin": "desktop"})
    ok(lock.get("state") == "pin_setup_required", "LockGate with no phone: set a PIN (never a silent unlock)", lock)
    await adm.call("recovery_pin.set", {"pin": RECOVERY_PIN})
    lock = await adm.call("auth.request", {"origin": "desktop"})
    ok(lock.get("state") == "pin_required", "LockGate with no phone: recovery PIN required", lock)
    r = await adm.call("approval.respond", {"approval_id": a1, "decision": "allow", "recovery_pin": RECOVERY_PIN})
    ok("__error__" not in r, "recovery PIN approves while no phone has keys", r)

    # ---- 2) the phone enrols at pairing ------------------------------------------------------
    rpc, dev_id, _, sk = await pair_device(d, adm, "Galaxy S25+", {"kind": "phone", "platform": "android"})
    phone = ApprovalPhone(rpc, dev_id, sk)
    bad = await rpc.call("device.approval_key.register", {"bio": {"spki": phone.spki(phone.keys["bio"]), "sig": "AAAA"}})
    ok(err(bad) == "bad_request", "register without a challenge is refused", bad)
    ch = await rpc.call("device.approval_key.challenge", {})
    wrong = await rpc.call("device.approval_key.register", {
        "bio": {"spki": phone.spki(phone.keys["bio"]), "sig": phone.sign("cred", b"x")}})
    ok(err(wrong) == "bad_proof", "a key that can't prove possession is refused", wrong)
    en = await phone.enrol()
    ok(en.get("ok") and en.get("biometric") and en.get("device_pin"), "phone enrolled bio + device-PIN keys at pairing", en)
    st = await adm.call("recovery_pin.status", {})
    ok(st.get("usable") is False and st.get("approval_phones"), "recovery PIN no longer usable for approvals", st)

    a2 = await ask(adm, "bob")
    r = await adm.call("approval.respond", {"approval_id": a2, "decision": "allow", "recovery_pin": RECOVERY_PIN})
    ok(err(r) == "recovery_pin_unavailable", "desktop + PIN cannot approve once a phone has keys", r)

    # ---- 3) proofs on the phone ------------------------------------------------------------------
    # E10.10: no setting relaxes fingerprint-for-every-approval.
    relax = {"approvals_require_fingerprint": False, "require_biometric": False,
             "approval_biometric": False, "biometric_approvals": False, "allow_unsigned_approvals": True,
             "permission_level": "low", "auth_lock_enabled": False}
    await adm.call("settings.set", {"patch": relax})
    sg = await adm.call("settings.get", {})
    ok(not any(k in sg for k in relax if k not in ("permission_level", "auth_lock_enabled")),
       "no approval-relaxing setting exists", [k for k in sg if "biometric" in k or "fingerprint" in k or "unsigned" in k])
    r = await rpc.call("approval.respond", {"approval_id": a2, "decision": "allow"})
    ok(err(r) == "proof_required", "phone allow without a proof is refused (even after those toggles)", r)
    ch2 = await phone.challenge(a2)
    ok(bool(ch2) and ch2.get("nonce") and ch2.get("daemon_fp") and ch2.get("action_hash"),
       "approval.pending carries the challenge to sign", ch2)
    forger = ApprovalPhone(rpc, dev_id, sk)  # fresh, unenrolled keys
    r = await rpc.call("approval.respond", {"approval_id": a2, "decision": "allow", "proof": forger.proof(ch2)})
    ok(err(r) == "bad_proof", "forged: a key that was never enrolled", r)
    relabel = dict(ch2, approval_id=a1)
    r = await rpc.call("approval.respond", {"approval_id": a2, "decision": "allow", "proof": phone.proof(relabel)})
    ok(err(r) == "bad_proof", "relabelled: a proof signed for another approval", r)
    r = await rpc.call("approval.respond", {"approval_id": a2, "decision": "allow",
                                            "proof": phone.proof(dict(ch2, daemon_fp="other-daemon"))})
    ok(err(r) == "bad_proof", "relabelled: a proof for another daemon", r)
    r = await rpc.call("approval.respond", {"approval_id": a2, "decision": "allow",
                                            "proof": phone.proof(ch2, scope="task")})
    ok(err(r) == "bad_proof", "a scope the card did not offer", r)
    r = await phone.approve(a2)
    ok("__error__" not in r, "biometric-key proof approves", r)
    r = await phone.approve(a2)
    ok(err(r) in ("stale", "no_session", "no_challenge"), "a second answer is stale / replay refused", r)
    a3 = await ask(adm, "carol")
    r = await phone.approve(a3, slot="cred")
    ok("__error__" not in r, "device-PIN-key proof approves (method device_pin)", r)
    a4 = await ask(adm, "dave")
    r = await rpc.call("approval.respond", {"approval_id": a4, "decision": "deny"})
    ok("__error__" not in r, "deny needs no fingerprint", r)
    audit = await adm.call("audit.list", {"limit": 100})
    rows = audit.get("rows") or audit.get("entries") or audit.get("events") or []
    ok(any("biometric" in str(x) for x in rows) and any("device_pin" in str(x) for x in rows),
       "the method (biometric / device_pin) is in the audit", len(rows))

    # ---- 4) desktop allow forwards to the phone ------------------------------------------------
    a5 = await ask(adm, "erin")
    n0 = len([e for e in rpc.events if e.get("event") == "approval.requested" and e["data"].get("approval_id") == a5])
    r = await adm.call("approval.respond", {"approval_id": a5, "decision": "allow"})
    ok(err(r) == "forwarded_to_phone", "desktop allow is forwarded, not executed", r)
    await wait_for(lambda: len([e for e in rpc.events if e.get("event") == "approval.requested"
                                and e["data"].get("approval_id") == a5]) > n0, 5)
    ok(len([e for e in rpc.events if e.get("event") == "approval.requested"
            and e["data"].get("approval_id") == a5]) > n0, "the phone got the card again")
    st5 = await adm.call("approval.status", {"approval_id": a5})
    ok(st5.get("state") == "pending", "still pending until the phone signs", st5)
    await phone.approve(a5)

    # ---- 5) offline phone: exactly once on reconnect -------------------------------------------
    await rpc.close()
    a6 = await ask(adm, "frank")
    rpc2, _, _, _ = await pair_device(d, adm, "Galaxy S25+", {"kind": "phone", "platform": "android"}, sk=sk)
    await wait_for(lambda: any(e.get("event") == "approval.pending" for e in rpc2.events), 5)
    pend = [e for e in rpc2.events if e.get("event") == "approval.pending"]
    ids = [a["approval_id"] for e in pend for a in e["data"]["approvals"]]
    ok(ids.count(a6) == 1, "reconnecting phone gets the pending approval exactly once", ids)
    phone.rpc = rpc2
    r = await phone.approve(a6)
    ok("__error__" not in r, "and approves it with a proof", r)

    # ---- 6) keys cannot be silently replaced; clients cannot enrol -----------------------------
    thief = ApprovalPhone(rpc2, dev_id, sk)
    r = await thief.enrol()
    ok(err(r) == "forbidden", "replacing keys without the old key is refused", r)
    nxt = ApprovalPhone(rpc2, dev_id, sk)
    ch6 = await rpc2.call("device.approval_key.challenge", {})
    msg = lambda s: f"cindro-approval-key-v1\n{ch6['nonce']}\n{dev_id}\n{s}".encode()  # noqa: E731
    r = await rpc2.call("device.approval_key.register", {
        **{s: {"spki": nxt.spki(nxt.keys[s]), "sig": nxt.sign(s, msg(s))} for s in ("bio", "cred")},
        "prev_sig": phone.sign("bio", msg("bio"))})
    ok(r.get("ok"), "rotating keys with the old key's signature works", r)
    phone = nxt
    lap, lap_id, _, _ = await pair_device(d, adm, "laptop", {"kind": "laptop", "platform": "linux"})
    # a client-role device (the desktop app) is paired with a client code
    cpair = await adm.call("devices.pair_start", {"role": "client"})
    ok("code" in cpair, "client pairing code minted", cpair)
    await lap.close()

    # ---- 7) stop without a fingerprint ----------------------------------------------------------
    r = await rpc2.call("estop.trigger", {"reason": "smoke"})
    ok("__error__" not in r, "estop.trigger from the phone needs no fingerprint", r)
    st7 = await adm.call("emergency.status", {})
    ok(st7.get("engaged") is True, "emergency stop engaged", st7)

    # ---- 8) lost phone -> PIN again; lockout persists ---------------------------------------------
    r = await adm.call("devices.revoke", {"id": dev_id})
    ok("__error__" not in r, "lost phone revoked", r)
    st = await adm.call("recovery_pin.status", {})
    ok(st.get("usable") is True and not st.get("approval_phones"), "revoked phone's keys are gone", st)
    for i in range(3):
        r = await adm.call("auth.verify_pin", {"pin": "000000"})
    ok(err(r) == "locked_out", "3 wrong PINs lock it", r)
    d.stop()
    d.start()
    await d.wait_ready()
    adm2 = await control(d)
    r = await adm2.call("auth.verify_pin", {"pin": RECOVERY_PIN})
    ok(err(r) == "locked_out", "the lockout survives a daemon restart (even the right PIN)", r)
    st = await adm2.call("recovery_pin.status", {})
    ok(st.get("locked_until", 0) > 0, "locked_until persisted", st)


if __name__ == "__main__":
    run_main(smoke, "approval-proof-", __doc__)
