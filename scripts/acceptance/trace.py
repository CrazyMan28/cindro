#!/usr/bin/env python3
"""Acceptance traceability and stage gates (E02.07, E02.08).

    python3 scripts/acceptance/trace.py                 # check; print the matrix summary + pending count
    python3 scripts/acceptance/trace.py --json out.json --markdown out.md
    python3 scripts/acceptance/trace.py --dump          # print what it parsed from CINDRO_PLAN.md

It parses docs/redesign/CINDRO_PLAN.md and FAILS (exit 1) when:
  * a per-direction "Acceptance" clause, a global rule (1-10) or an end-to-end scenario has no
    mapping in trace.json, or a mapping points at plan text that no longer exists (stale);
  * a mapping names a test id that does not exist (scenario criterion, scenario, static check,
    script file);
  * a plan direction (001-041) is covered by no scenario at all;
  * a stage gate is out of order: an end-to-end scenario's gate milestone comes before an epic it
    needs, its stages disagree with the milestones in build-plan.js, or a scenario step/criterion
    needs an epic that lands after the scenario's final gate.

Test ids in trace.json:
    <scenario>.<key>        one criterion, e.g. "remote.c03" or "server.b02"
    scenario:<id>           the whole scenario
    static:<name>           a file-level check from suite.STATIC_CHECKS (run.py --static runs them)
    script:<path>           an existing live smoke script, e.g. "script:scripts/auth_gate_check.py"
    out-of-scope: <reason>  explicit marker, e.g. "out-of-scope: frozen surface (web/tui)"; it
                            counts as mapped but never as tested

Each plan item is "implemented" (every mapped test has a real check), "partial" (some do, e.g. a
baseline check against today's daemon), "pending" (none do yet) or "out-of-scope". The published
pending count is the number of items with no real check at all.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import scenarios as registry  # noqa: E402
import suite  # noqa: E402

TRACE = Path(__file__).resolve().parent / "trace.json"
OOS = "out-of-scope:"


def norm(s: str) -> str:
    s = re.sub(r"\s+", " ", s.replace("’", "'").replace("“", '"').replace("”", '"'))
    return s.strip().rstrip(".").strip()


# --------------------------------------------------------------------------- plan parsing

def split_clauses(text: str) -> list:
    parts = []
    for chunk in text.split(";"):
        # sentence breaks: ". " followed by a capital letter
        parts += re.split(r"(?<=[a-z0-9)])\. (?=[A-Z])", chunk)
    return [norm(p) for p in parts if norm(p)]


def parse_plan(text: str) -> dict:
    lines = text.splitlines()
    directions, acceptance, rules, e2e = {}, [], [], []
    cur = None
    section = None
    for ln in lines:
        m = re.match(r"^### (\d{3}) — (.+)$", ln)
        if m:
            cur = m.group(1)
            directions[cur] = norm(m.group(2))
            section = "dir"
            continue
        if ln.startswith("### Global rules and precedence"):
            cur, section = None, "rules"
            continue
        if ln.startswith("### End-to-end acceptance scenarios"):
            cur, section = None, "e2e"
            continue
        if ln.startswith("## ") or (ln.startswith("### ") and section in ("rules", "e2e")):
            if not re.match(r"^### (\d{3}) — ", ln):
                cur, section = None, None
            continue
        if section == "dir" and cur and ln.startswith("- "):
            body = None
            if ln.startswith("- Acceptance:"):
                body = ln[len("- Acceptance:"):]
            elif " Acceptance: " in ln:
                body = ln.split(" Acceptance: ", 1)[1]
            elif cur == "009" and ln.startswith("- Validate "):
                body = ln[2:]   # 009's acceptance bullet under "Proposed architecture and acceptance criteria"
            if body:
                for i, c in enumerate(split_clauses(body), 1):
                    acceptance.append({"id": f"A{cur}.{i}", "direction": cur, "text": c})
        elif section == "rules":
            m = re.match(r"^(\d+)\. \*\*(.+?):?\*\*", ln)
            if m:
                rules.append({"id": f"R{m.group(1)}", "text": norm(m.group(2).rstrip(":"))})
        elif section == "e2e":
            m = re.match(r"^- \*\*(.+?):\*\*", ln)
            if m:
                e2e.append({"id": norm(m.group(1)), "text": norm(m.group(1))})
    return {"directions": directions, "acceptance": acceptance, "rules": rules, "e2e": e2e}


# --------------------------------------------------------------------------- test ids

def build_index(scen: list) -> dict:
    idx = {}
    for s in scen:
        crit = {c.key: c for c in s.criteria}
        idx[f"scenario:{s.id}"] = ("scenario", s, None)
        for k, c in crit.items():
            idx[f"{s.id}.{k}"] = ("criterion", s, c)
    for name in suite.STATIC_CHECKS:
        idx[f"static:{name}"] = ("static", None, None)
    return idx


def test_status(tid: str, idx: dict) -> tuple:
    """('implemented'|'pending'|'oos'|'missing', epics)"""
    if tid.startswith(OOS):
        return ("oos", []) if tid[len(OOS):].strip() else ("missing", [])
    if tid.startswith("script:"):
        return ("implemented", []) if (suite.REPO / tid[len("script:"):]).is_file() else ("missing", [])
    hit = idx.get(tid)
    if hit is None:
        return "missing", []
    kind, s, c = hit
    if kind == "static":
        return "implemented", []
    if kind == "criterion":
        return ("implemented", []) if c.implemented else ("pending", [c.epic])
    # a whole scenario counts as implemented only when every non-baseline criterion is
    todo = [c for c in s.criteria if c.kind != "baseline" and not c.implemented]
    some = any(c.implemented for c in s.criteria)
    status = "implemented" if not todo else ("partial" if some else "pending")
    return status, sorted({c.epic for c in todo if c.epic})


# --------------------------------------------------------------------------- checks

def mi(milestones: list, m: str) -> int:
    return [x["id"] for x in milestones].index(m)


def check_trace(plan: dict, trace: dict, scen: list, errors: list) -> list:
    """Returns matrix rows: {kind, id, text, tests, status, epics}."""
    idx = build_index(scen)
    rows = []

    def resolve(kind, item, mapped):
        tests = mapped.get("tests", []) if mapped else []
        if not mapped or not tests:
            errors.append(f"{kind} {item['id']} has no mapping in trace.json: {item['text'][:110]}")
            rows.append({"kind": kind, "id": item["id"], "text": item["text"], "tests": [], "status": "unmapped", "epics": []})
            return
        sts, epics = [], set()
        for t in tests:
            st, ep = test_status(t, idx)
            if st == "missing":
                errors.append(f"{kind} {item['id']}: unknown test id {t!r}")
            sts.append(st)
            epics.update(ep)
        real = [s for s in sts if s not in ("oos", "missing")]
        if not real:
            status = "out-of-scope" if sts and all(s == "oos" for s in sts) else "pending"
        elif all(s == "implemented" for s in real):
            status = "implemented"
        elif any(s in ("implemented", "partial") for s in real):
            status = "partial"
        else:
            status = "pending"
        rows.append({"kind": kind, "id": item["id"], "text": item["text"], "tests": tests,
                     "status": status, "epics": sorted(epics)})

    # acceptance clauses: matched by exact (normalized) text, so plan edits surface as gaps
    amap = {norm(a["text"]): a for a in trace.get("acceptance", [])}
    seen = set()
    for a in plan["acceptance"]:
        m = amap.get(a["text"])
        if m is not None:
            seen.add(a["text"])
            if m.get("direction") != a["direction"]:
                errors.append(f"acceptance {a['id']}: trace.json says direction {m.get('direction')}")
        resolve("acceptance", a, m)
    for t, m in amap.items():
        if t not in seen:
            errors.append(f"stale acceptance mapping (text no longer in CINDRO_PLAN.md): {t[:110]}")

    rmap = {r["id"]: r for r in trace.get("rules", [])}
    for r in plan["rules"]:
        m = rmap.get(r["id"])
        if m and norm(m.get("text", "")) != r["text"]:
            errors.append(f"rule {r['id']}: title changed in the plan ({r['text']!r} vs {m.get('text')!r})")
        resolve("rule", r, m)
    if len(plan["rules"]) != 10:
        errors.append(f"expected 10 global rules in CINDRO_PLAN.md, parsed {len(plan['rules'])}")

    emap = {e["name"]: e for e in trace.get("e2e", [])}
    for e in plan["e2e"]:
        resolve("e2e", e, emap.get(e["id"]))
    for name in emap:
        if name not in {e["id"] for e in plan["e2e"]}:
            errors.append(f"stale e2e mapping: {name!r} is not an end-to-end scenario in CINDRO_PLAN.md")

    # every direction is exercised by at least one scenario (or an explicit mapping)
    covered = {d for s in scen for d in s.dirs}
    explicit = trace.get("directions", {})
    for d, title in plan["directions"].items():
        if d not in covered and not explicit.get(d):
            errors.append(f"direction {d} ({title}) is covered by no scenario and has no explicit mapping")
        for t in explicit.get(d, []):
            if test_status(t, idx)[0] == "missing":
                errors.append(f"direction {d}: unknown test id {t!r}")
    return rows


def check_gates(build: dict, trace: dict, scen: list, plan: dict, errors: list) -> list:
    ms = build["milestones"]
    epic_m = {e["id"]: e["m"] for e in build["epics"]}
    e2e = {e["name"]: e for e in build["e2e"]}
    by_id = {s.id: s for s in scen}
    gates = trace.get("gates", {})
    out = []

    # the eight plan scenarios == the e2e table in build-plan.js == the gates in trace.json
    plan_names = {e["id"] for e in plan["e2e"]}
    for n in plan_names - set(e2e):
        errors.append(f"gate: plan scenario {n!r} missing from build-plan.js e2e table")
    for n in set(e2e) - plan_names:
        errors.append(f"gate: build-plan.js e2e {n!r} is not a plan scenario")

    # milestone "scenarios" strings: "<name> — <stage label>" or "<name>" (single/final gate)
    staged = {}
    for m in ms:
        for s in m["scenarios"]:
            if s.startswith("All eight end-to-end scenarios"):
                last = max((mi(ms, e["m"]) for e in build["e2e"]), default=0)
                if mi(ms, m["id"]) < last:
                    errors.append(f"gate: '{s}' at {m['id']} comes before a scenario's final gate")
                if "E42" not in epic_m or mi(ms, epic_m["E42"]) > mi(ms, m["id"]):
                    errors.append(f"gate: '{s}' at {m['id']} needs E42 at or before it")
                continue
            name, _, label = s.partition(" — ")
            staged.setdefault(name, []).append((label or "final", m["id"]))

    for name, info in e2e.items():
        g = next((v for v in gates.values() if v.get("plan") == name), None)
        gid = next((k for k, v in gates.items() if v.get("plan") == name), None)
        if g is None:
            errors.append(f"gate: no trace.json gate for end-to-end scenario {name!r}")
            continue
        stages = g.get("stages", [])
        if not stages:
            errors.append(f"gate {gid}: no stages")
            continue
        order = [mi(ms, st["milestone"]) for st in stages]
        if order != sorted(order) or len(set(order)) != len(order):
            errors.append(f"gate {gid}: stage milestones must strictly increase {[st['milestone'] for st in stages]}")
        if stages[-1]["milestone"] != info["m"]:
            errors.append(f"gate {gid}: final stage {stages[-1]['milestone']} != build-plan e2e milestone {info['m']}")
        want = sorted(staged.get(name, []), key=lambda x: mi(ms, x[1]))
        have = [(st["label"], st["milestone"]) for st in stages]
        if [w[1] for w in want] != [h[1] for h in have] or any(
                (w[0] != h[0]) and not (w[0] == "final" and h[0].startswith("final")) for w, h in zip(want, have)):
            errors.append(f"gate {gid}: stages {have} disagree with build-plan milestones {want}")
        stage_epics = set()
        for st in stages:
            for e in st.get("epics", []):
                stage_epics.add(e)
                if e not in epic_m:
                    errors.append(f"gate {gid} {st['label']}: unknown epic {e}")
                elif mi(ms, epic_m[e]) > mi(ms, st["milestone"]):
                    errors.append(f"gate {gid} {st['label']} ({st['milestone']}): needs {e} which lands in {epic_m[e]}")
        if stage_epics != set(info["epics"]):
            errors.append(f"gate {gid}: stage epics {sorted(stage_epics)} != build-plan e2e epics {sorted(info['epics'])}")
        final = mi(ms, info["m"])
        s = by_id.get(g.get("scenario", ""))
        if s is None:
            errors.append(f"gate {gid}: unknown suite scenario {g.get('scenario')!r}")
        else:
            for stp in s.steps:
                if stp.epic in epic_m and mi(ms, epic_m[stp.epic]) > final:
                    errors.append(f"gate {gid}: step {stp.title!r} needs {stp.epic} ({epic_m[stp.epic]}) after the final gate {info['m']}")
            for c in s.criteria:
                if c.epic in epic_m and mi(ms, epic_m[c.epic]) > final:
                    errors.append(f"gate {gid}: {s.id}.{c.key} needs {c.epic} ({epic_m[c.epic]}) after the final gate {info['m']}")
        out.append({"scenario": gid, "plan": name, "final": info["m"],
                    "stages": [{"label": st["label"], "milestone": st["milestone"], "epics": st["epics"]} for st in stages]})
    return out


# --------------------------------------------------------------------------- output

def markdown(rows, gates, summary) -> str:
    L = ["# Acceptance traceability (generated by scripts/acceptance/trace.py)", "",
         f"Plan items: {summary['items']} · implemented {summary['implemented']} · partial {summary['partial']} · "
         f"pending {summary['pending']} · out of scope {summary['out_of_scope']}", "",
         "| Item | Text | Tests | Status | Pending on |", "|---|---|---|---|---|"]
    for r in rows:
        txt = r["text"].replace("|", "\\|")
        L.append(f"| {r['id']} | {txt[:140]} | {', '.join(r['tests'])} | {r['status']} | {', '.join(r['epics'])} |")
    L += ["", "## Stage gates", "", "| Scenario | Stages |", "|---|---|"]
    for g in gates:
        L.append(f"| {g['plan']} | " + " → ".join(f"{s['milestone']} {s['label']} ({', '.join(s['epics'])})" for s in g["stages"]) + " |")
    return "\n".join(L) + "\n"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Acceptance traceability + stage-gate check")
    ap.add_argument("--json", help="write the matrix as JSON")
    ap.add_argument("--markdown", help="write the matrix as Markdown")
    ap.add_argument("--dump", action="store_true", help="print the parsed plan items and exit")
    args = ap.parse_args(sys.argv[1:] if argv is None else argv)

    plan = parse_plan(suite.PLAN.read_text(encoding="utf-8"))
    if args.dump:
        print(json.dumps(plan, indent=1, ensure_ascii=False))
        return 0
    trace = json.loads(TRACE.read_text(encoding="utf-8"))
    scen = registry.load_all()
    errors = []
    rows = check_trace(plan, trace, scen, errors)
    try:
        build = suite.node_export("build")
        gates = check_gates(build, trace, scen, plan, errors)
    except suite.NodeMissing as exc:
        errors.append(f"stage-gate check needs node: {exc}")
        gates = []

    summary = {"items": len(rows),
               "implemented": sum(r["status"] == "implemented" for r in rows),
               "partial": sum(r["status"] == "partial" for r in rows),
               "pending": sum(r["status"] == "pending" for r in rows),
               "out_of_scope": sum(r["status"] == "out-of-scope" for r in rows),
               "unmapped": sum(r["status"] == "unmapped" for r in rows),
               "by_kind": {k: sum(r["kind"] == k for r in rows) for k in ("acceptance", "rule", "e2e")},
               "gates": len(gates), "errors": len(errors)}
    print(f"Traceability: {summary['items']} plan items "
          f"({summary['by_kind']['acceptance']} acceptance clauses, {summary['by_kind']['rule']} global rules, "
          f"{summary['by_kind']['e2e']} end-to-end scenarios)")
    print(f"  implemented {summary['implemented']} · partial {summary['partial']} · pending {summary['pending']} · "
          f"out of scope {summary['out_of_scope']} · unmapped {summary['unmapped']}")
    print(f"  stage gates checked: {summary['gates']}")
    for e in errors:
        print(f"ERROR {e}")
    if args.json:
        Path(args.json).parent.mkdir(parents=True, exist_ok=True)
        Path(args.json).write_text(json.dumps({"summary": summary, "items": rows, "gates": gates, "errors": errors},
                                              indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    if args.markdown:
        Path(args.markdown).parent.mkdir(parents=True, exist_ok=True)
        Path(args.markdown).write_text(markdown(rows, gates, summary), encoding="utf-8")
    print("TRACE OK" if not errors else f"TRACE FAILED ({len(errors)} errors)")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
