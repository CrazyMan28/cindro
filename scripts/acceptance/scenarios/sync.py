"""Prototype scenario `sync` — Automatic file sync (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="sync",
    title="Automatic file sync",
    dirs=('010', '019', '033'),
    blurb="Approve a new folder, sync both ways, survive an offline conflict, refuse a path escape, a symlink escape and a secret file, and get a deleted file back.",
    steps=[
        step("Cipher asks for a new “Cyber” folder → you approve", "E26"),
        step("Server worker writes labs/notes.md", "E26"),
        step("You edit it on the laptop", "E26"),
        step("Laptop goes offline; both sides edit", "E26"),
        step("Laptop reconnects", "E26"),
        step("A worker writes ../../etc/passwd", "E26"),
        step("A worker writes through a symlink that points at /etc", "E26"),
        step("A worker writes .env with a token", "E26"),
        step("You delete notes.md on the laptop, then restore it", "E26"),
    ],
    checks=[
        pending("New folder needed your approval", "E26"),
        pending("Server → laptop synced", "E26"),
        pending("Laptop → server synced", "E26"),
        pending("Offline edits waited, then both versions were kept", "E26"),
        pending("Path escape blocked", "E26"),
        pending("Symlink escape blocked", "E26"),
        pending("Secret file kept out of sync", "E26"),
        pending("Deleted file was recoverable", "E26"),
    ],
)
