"""Prototype scenario `finger` — Fingerprint on every approval (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live
import probes

SCENARIO = scenario(
    id="finger",
    title="Fingerprint on every approval",
    dirs=('019', '024', '025', '026', '009', '039'),
    blurb="Anything that needs you is pushed by cindro-core to your phone as a notification. You approve with your fingerprint, from the notification, the app or the lock screen. A laptop click only forwards the prompt. Forged or stale proofs fail.",
    steps=[
        step("Rack asks to restart Minecraft → cindro-core sends your phone a notification", "E10"),
        step("You click Approve on the laptop", "E10"),
        step("A forged “approval” arrives without a real fingerprint signature", "E10"),
        step("On the phone: tap the notification → fingerprint sheet → touch the sensor", "E10"),
        step("Ledger’s invoice batch while the phone is locked → approve from the lock screen with fingerprint", "E10"),
        step("A proof captured for one approval is replayed on an identical new request", "E10"),
        step("Even a low-risk action needs your fingerprint (no exceptions)", "E10"),
        step("Phone offline (not lost): recovery PIN refused; then lost: you revoke it and use the recovery PIN", "E10"),
        step("Three wrong recovery PINs lock it", "E10"),
        step("A device-PIN proof relabelled as fingerprint is rejected", "E10"),
        step("Emergency stop needs no fingerprint", "E11"),
        step("You click “Approve on phone” on the laptop: waiting state, no crash, nothing runs", "E10"),
        step("Recovery PIN while the phone is healthy → refused", "E10"),
        step("A proof signed before a rule change is used after it", "E10"),
        step("Fingerprint sensor fails; you use the phone PIN", "E10"),
        step("Voice says “approve it” → voice alone can’t approve", "E34"),
        step("Phone offline: a new request waits; fingerprint once it’s back", "E10"),
    ],
    checks=[
        pending("The server pushed the request to the phone as a notification", "E10"),
        pending("Laptop click forwarded the prompt; nothing ran without a fingerprint", "E10"),
        pending("Forged signature rejected", "E10"),
        pending("Replayed proof rejected (bound to one request + one-time code)", "E10"),
        pending("Every approval needs a fingerprint, even low-risk ones", "E10"),
        pending("Offline phone doesn’t unlock the recovery PIN", "E10"),
        pending("Recovery PIN works only with the right PIN, and logs an incident", "E10"),
        pending("Emergency stop worked without a fingerprint", "E11"),
        pending("Recovery PIN locked after 3 wrong tries, each logged", "E10"),
        pending("How you approved is part of the signature (no relabelling)", "E10"),
        pending("Laptop click showed “waiting for your fingerprint” and ran nothing", "E10"),
        pending("Recovery PIN refused while the phone is available", "E10"),
        pending("A proof from before a policy change is rejected", "E10"),
        pending("Phone-PIN fallback approved it (still phone-signed)", "E10"),
        pending("Fingerprint sheet shown; touching the sensor approved and ran it once", "E10"),
        pending("Lock-screen notification approved with fingerprint", "E10"),
        pending("Voice alone approved nothing", "E34"),
        pending("Offline phone: no approval possible until it was back", "E10"),
    ],
    baseline=[
        live("Today: a forged daemon approval id is refused (pending-approval registry)", probes.forged_approval_refused, epic="E10"),
    ],
)
