"""Scenario registry: one module per prototype scenario (same ids and titles as
docs/redesign/prototype/scenarios.js) plus suite-only scenarios (prototype=False)."""

from __future__ import annotations

import importlib
import pkgutil

# Prototype order (scenarios.js). run.py --static fails if this drifts from the prototype.
PROTOTYPE_ORDER = (
    "firstrun", "setupview", "panel", "lend", "ccmgr", "april", "server", "devapp", "remote", "sync",
    "security", "policy", "assistant", "recovery", "desktops", "modes", "capture", "apprentice",
    "verify", "devices", "finger", "install", "sessions", "bigfiles", "upgrade", "memory", "phone2",
    "fleet", "ops", "look", "search",
)


def load_all() -> list:
    """Every SCENARIO, prototype ones first in prototype order, then suite-only ones by name."""
    mods = {m.name: importlib.import_module(f"{__name__}.{m.name}")
            for m in pkgutil.iter_modules(__path__) if not m.name.startswith("_")}
    scen = {name: mod.SCENARIO for name, mod in mods.items()}
    ordered = [scen[n] for n in PROTOTYPE_ORDER if n in scen]
    ordered += [scen[n] for n in sorted(scen) if n not in PROTOTYPE_ORDER]
    return ordered
