#!/usr/bin/env python3
"""E06.11 static UI check: no per-message / per-task placement picker on any surface.

Placement comes only from the task spec or the user's own words ("on my laptop",
"use my real screen"). This fails if a composer or task form sends a `target` /
`placement` chosen by a picker:

  * desktop Bridge: session.send / task.create params never carry "target"
  * Android repository: session.send / task.create never carry "target"
  * no QML / Compose control labelled as a placement picker ("Run on:", "Target:")

The session-level co-worker / take-over choice on the Computer page is not a
per-message picker and is allowed (it creates a session, it does not route work).

    python3 scripts/no_target_picker_check.py      # exit 0 = PASS
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
FAILS: list[str] = []


def check(cond: bool, what: str) -> None:
    print(("PASS  " if cond else "FAIL  ") + what)
    if not cond:
        FAILS.append(what)


def func_body(src: str, signature: str) -> str:
    i = src.find(signature)
    if i < 0:
        return ""
    depth, j, started = 0, src.find("{", i), False
    while j < len(src):
        if src[j] == "{":
            depth, started = depth + 1, True
        elif src[j] == "}":
            depth -= 1
            if started and depth == 0:
                return src[i:j + 1]
        j += 1
    return src[i:]


bridge = (REPO / "desktop/src/Bridge.cpp").read_text()
for sig in ("void Bridge::sendMessageWithImages", "void Bridge::taskCreate"):
    body = func_body(bridge, sig)
    check(bool(body) and '"target"' not in body and "placement" not in body,
          f"desktop {sig.split('::')[1]} sends no target/placement")

repo_kt = (REPO / "android/app/src/main/java/com/cindro/app/net/JarvisRepository.kt").read_text()
for fn in ("suspend fun send(", "suspend fun queueTask("):
    i = repo_kt.find(fn)
    body = repo_kt[i:repo_kt.find("\n    }\n", i)] if i >= 0 else ""
    check(bool(body) and '"target"' not in body, f"android {fn.split('(')[0]} sends no target")

picker = re.compile(r'(text|label)\s*[:=]\s*"(Run on|Target|Send to|Where)\s*:?"', re.I)
hits = []
for path in list((REPO / "desktop/qml").glob("*.qml")) + list((REPO / "android/app/src/main/java").rglob("*.kt")):
    for n, line in enumerate(path.read_text(errors="ignore").splitlines(), 1):
        if picker.search(line):
            hits.append(f"{path.relative_to(REPO)}:{n}")
check(not hits, "no placement picker control in QML or Compose" + (f" ({hits})" if hits else ""))

print()
print("ALL PASS" if not FAILS else f"FAILED ({len(FAILS)})")
sys.exit(1 if FAILS else 0)
