"""Shared plumbing for run.py and trace.py: repo paths, the prototype/build-plan export, the
structural validation behind ``run.py --static``, and the static (file-level) checks."""

from __future__ import annotations

import inspect
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
PROTO = REPO / "docs" / "redesign" / "prototype"
PLAN = REPO / "docs" / "redesign" / "CINDRO_PLAN.md"
IMPL = REPO / "docs" / "redesign" / "IMPLEMENTATION_PLAN.md"
DECISIONS = REPO / "docs" / "redesign" / "DECISIONS.md"
PARITY = REPO / "docs" / "redesign" / "PARITY_CHECKLIST.md"
EPIC_RE = re.compile(r"^E\d{2}$")
RULE_NOT_EVIDENCE = "Simulated prototype passes are not evidence"


class NodeMissing(RuntimeError):
    pass


def node_export(what: str):
    node = shutil.which("node")
    if not node:
        raise NodeMissing("node is not installed (needed to read docs/redesign/prototype/*.js)")
    out = subprocess.run([node, str(HERE / "export_plan.js"), what], capture_output=True, text=True,
                         timeout=60, cwd=str(REPO))
    if out.returncode != 0:
        raise RuntimeError(f"export_plan.js {what} failed: {out.stderr.strip()[-400:]}")
    return json.loads(out.stdout)


def prototype_ids_titles() -> list:
    """(id, title) pairs straight from scenarios.js text; works without node."""
    src = (PROTO / "scenarios.js").read_text(encoding="utf-8")
    return re.findall(r"\{id:'([A-Za-z0-9_]+)', title:'((?:[^'\\]|\\.)*)'", src)


def known_epics_from_text() -> set:
    src = (PROTO / "build-plan.js").read_text(encoding="utf-8") + (PROTO / "build-detail.js").read_text(encoding="utf-8")
    return set(re.findall(r"\{id:'(E\d{2})'", src)) | set(re.findall(r"^\s*(E\d{2}): \{", src, re.M))


# --------------------------------------------------------------------------- static checks

def _file_has(path: Path, *needles: str):
    if not path.exists():
        return False, f"{path.relative_to(REPO)} is missing"
    text = path.read_text(encoding="utf-8")
    missing = [n for n in needles if n not in text]
    if missing:
        return False, f"{path.relative_to(REPO)} lacks {missing}"
    return True, f"{path.relative_to(REPO)} contains {list(needles)}"


def _pr_template():
    for p in (REPO / ".github" / "pull_request_template.md", REPO / ".github" / "PULL_REQUEST_TEMPLATE.md",
              REPO / "docs" / "pull_request_template.md"):
        if p.exists():
            return p
    return REPO / ".github" / "pull_request_template.md"


def static_decisions():
    """Global rule 10: mechanisms are not fixed until decided; decisions live in DECISIONS.md."""
    ok, ev = _file_has(DECISIONS, "Decisions are not GitHub issues")
    if not ok:
        return ok, ev
    ok2, ev2 = _file_has(IMPL, "DECISIONS.md")
    return ok2, ev + "; " + ev2


def static_prototype_simulated():
    """E02.01: the prototype labels all its data as simulated."""
    return _file_has(PROTO / "ui-sim.js", "all data simulated")


def static_rule_not_evidence():
    """E02.05: the rule is stated in AGENTS.md and the PR template."""
    ok, ev = _file_has(REPO / "AGENTS.md", RULE_NOT_EVIDENCE, "docs/redesign/prototype")
    if not ok:
        return ok, ev
    ok2, ev2 = _file_has(_pr_template(), RULE_NOT_EVIDENCE)
    return ok2, ev + "; " + ev2


def static_parity_checklist():
    """E02.10: per-surface parity checklist for the in-scope surfaces (M4 exit criterion)."""
    return _file_has(PARITY, "Linux desktop", "Windows desktop", "Android")


def static_readme_links():
    """E02.01: README links the prototype as the UI reference and the acceptance suite."""
    return _file_has(REPO / "README.md", "docs/redesign/prototype", "scripts/acceptance")


def static_claude_guard():
    """E03.07: the server Claude guard runs only the pinned 2.1.112 and refuses + audits the rest."""
    import localchecks
    rc, lines = localchecks._run_script(localchecks.GUARD)
    summary = next((ln for ln in reversed(lines) if " passed, " in ln), f"exit {rc}")
    return rc == 0, f"{localchecks.GUARD}: {summary}"


def static_appimage_glibc_baseline():
    """E03.09: the release AppImage is built on the glibc 2.41 baseline and gated on it."""
    wf = REPO / ".github" / "workflows" / "linux-release.yml"
    ok, ev = _file_has(wf, "image: fedora:42", "check-glibc-baseline.sh dist/Cindro-*.AppImage 2.41",
                       "appimage-distro-smoke", '"debian:trixie"')
    if not ok:
        return ok, ev
    return _file_has(REPO / "packaging" / "check-glibc-baseline.sh", "GLIBC_")


STATIC_CHECKS = {
    "decisions": static_decisions,
    "prototype_simulated": static_prototype_simulated,
    "rule_not_evidence": static_rule_not_evidence,
    "parity_checklist": static_parity_checklist,
    "readme_links": static_readme_links,
    "claude_guard": static_claude_guard,
    "appimage_glibc_baseline": static_appimage_glibc_baseline,
}


def run_static_checks() -> list:
    out = []
    for name, fn in STATIC_CHECKS.items():
        ok, ev = fn()
        out.append({"id": f"static:{name}", "title": (fn.__doc__ or name).strip().splitlines()[0],
                    "status": "pass" if ok else "fail", "evidence": ev})
    return out


# --------------------------------------------------------------------------- structure validation

def validate_structure(scenarios: list, use_node: bool = True) -> tuple:
    """Returns (errors, warnings). Errors make --static fail."""
    errors, warnings = [], []
    proto = [s for s in scenarios if s.prototype]
    expected = prototype_ids_titles()
    if len(expected) != 31:
        warnings.append(f"scenarios.js now has {len(expected)} scenarios (the suite was ported from 31)")
    got = [(s.id, s.title) for s in proto]
    if got != expected:
        missing = [e for e in expected if e not in got]
        extra = [g for g in got if g not in expected]
        errors.append(f"prototype scenarios drifted from scenarios.js: missing {missing}, extra {extra}"
                      + ("" if missing or extra else " (order differs)"))

    epics = None
    export = None
    if use_node:
        try:
            export = {s["id"]: s for s in node_export("scenarios")}
            epics = {e["id"] for e in node_export("build")["epics"]}
        except NodeMissing as exc:
            warnings.append(f"{exc}: step/check text not compared with the prototype")
    if epics is None:
        epics = known_epics_from_text()

    ids = set()
    for s in scenarios:
        where = f"scenario {s.id}"
        if s.id in ids:
            errors.append(f"{where}: duplicate id")
        ids.add(s.id)
        if not s.title or not s.steps or not s.criteria:
            errors.append(f"{where}: needs a title, steps and criteria")
        if not all(re.fullmatch(r"\d{3}", d) for d in s.dirs):
            errors.append(f"{where}: dirs must be plan direction ids like '014': {s.dirs}")
        for st in s.steps:
            if st.epic not in epics:
                errors.append(f"{where}: step {st.title!r} has unknown epic {st.epic!r}")
        keys = [c.key for c in s.criteria]
        if len(keys) != len(set(keys)):
            errors.append(f"{where}: duplicate criterion keys")
        for c in s.criteria:
            cw = f"{where} {c.key}"
            if not c.title.strip():
                errors.append(f"{cw}: empty title")
            if c.kind not in ("prototype", "plan", "baseline"):
                errors.append(f"{cw}: bad kind {c.kind!r}")
            if c.check is None:
                if not c.epic or c.epic not in epics:
                    errors.append(f"{cw}: pending criterion needs a known epic (got {c.epic!r})")
            else:
                if not inspect.iscoroutinefunction(c.check):
                    errors.append(f"{cw}: check must be an async function")
                if c.epic is not None and c.epic not in epics:
                    errors.append(f"{cw}: unknown epic {c.epic!r}")
            if not all(isinstance(n, str) and n for n in c.needs):
                errors.append(f"{cw}: needs must be env var names")
        if export is not None and s.prototype and s.id in export:
            ps = export[s.id]
            if [st.title for st in s.steps] != ps["steps"]:
                errors.append(f"{where}: steps differ from scenarios.js")
            pc = [c.title for c in s.criteria if c.kind == "prototype"]
            if pc != ps["checks"]:
                errors.append(f"{where}: checks differ from scenarios.js")
            if list(s.dirs) != ps["dirs"]:
                errors.append(f"{where}: dirs differ from scenarios.js")
    return errors, warnings


def env_flag(name: str) -> bool:
    return os.environ.get(name, "").strip() not in ("", "0", "false", "no")
