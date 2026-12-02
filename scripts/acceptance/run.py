#!/usr/bin/env python3
"""Cindro acceptance suite (epic E02): every prototype scenario as real, evidence-backed criteria.

    python3 scripts/acceptance/run.py --static              # no daemon: validate the suite, run file checks
    env -u PYTHONPATH uv run --with websockets python scripts/acceptance/run.py          # live, all scenarios
    ... run.py --scenario remote --scenario finger           # live, selected scenarios
    ... run.py --list                                         # ids and titles

Live runs talk Contract A to a running jarvisd (see client.py for JARVIS_CONTROL_* variables).
Optional switches for checks that need more than a reachable daemon:
    JARVIS_ACCEPT_BRAIN=1                  a brain is signed in: run a real turn and watch it stream
    JARVIS_ACCEPT_RESTART_CMD="systemctl --user restart jarvisd"
                                           restart probe for global rule 3 (use a disposable daemon)

Each criterion reports pass, fail or pending. Pending names the epic that makes it testable
("pending: E45") and is NOT a failure. Exit codes: 0 = no FAIL, 1 = at least one FAIL,
2 = the suite itself is broken (structure invalid) or the daemon could not be reached.

Simulated prototype passes are not evidence. Only results from this suite against a real daemon,
the live smoke scripts in scripts/, the test suites and real hardware count.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import scenarios as registry  # noqa: E402
import suite  # noqa: E402
from verifier import FAIL, PASS, PENDING, Verifier  # noqa: E402

DEFAULT_JSON = Path(__file__).resolve().parent / "out" / "report.json"


def parse_args(argv):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--static", action="store_true", help="no daemon: validate structure and run file checks")
    ap.add_argument("--scenario", "-s", action="append", default=[], help="scenario id (repeatable)")
    ap.add_argument("--json", default=str(DEFAULT_JSON), help=f"report path (default {DEFAULT_JSON})")
    ap.add_argument("--list", action="store_true", help="list scenario ids and exit")
    ap.add_argument("--no-node", action="store_true", help="skip the node-based comparison with scenarios.js")
    ap.add_argument("--quiet", "-q", action="store_true", help="only print totals and failures")
    return ap.parse_args(argv)


def counts(results) -> dict:
    c = {PASS: 0, FAIL: 0, PENDING: 0}
    for r in results:
        c[r["status"]] += 1
    return c


async def run_live(selected, env) -> tuple:
    from client import ConfigError, ControlClient, control_url
    try:
        client = await ControlClient.connect(env)
    except ConfigError as exc:
        return None, str(exc)
    except Exception as exc:  # noqa: BLE001
        return None, f"cannot connect to {control_url(env)}: {type(exc).__name__}: {exc} (is jarvisd running?)"
    ver = Verifier(client, env)
    out = []
    try:
        for sc in selected:
            out.append((sc, await ver.verify(sc)))
    finally:
        await ver.close()
        await ver.ctx.client.close()
    return out, None


async def run_static(selected) -> list:
    ver = Verifier(None, static=True)
    return [(sc, await ver.verify(sc)) for sc in selected]


def main(argv=None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    allsc = registry.load_all()
    if args.list:
        for sc in allsc:
            tag = "" if sc.prototype else "  (suite-only)"
            print(f"{sc.id:14} {sc.title}{tag}")
        return 0
    by_id = {s.id: s for s in allsc}
    unknown = [s for s in args.scenario if s not in by_id]
    if unknown:
        print(f"unknown scenario(s): {unknown}; see --list", file=sys.stderr)
        return 2
    selected = [by_id[s] for s in args.scenario] if args.scenario else allsc

    errors, warnings = suite.validate_structure(allsc, use_node=not args.no_node)
    for w in warnings:
        print(f"WARN  {w}")
    for e in errors:
        print(f"ERROR {e}")

    t0 = time.time()
    mode = "static" if args.static else "live"
    if args.static:
        rows = asyncio.run(run_static(selected))
        static_checks = suite.run_static_checks()
        conn_err = None
    else:
        rows, conn_err = asyncio.run(run_live(selected, dict(os.environ)))
        static_checks = []
        if conn_err:
            print(f"ERROR {conn_err}")
            rows = []

    report = {"mode": mode, "started": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t0)),
              "seconds": round(time.time() - t0, 2), "structure_errors": errors, "warnings": warnings,
              "connection_error": conn_err, "static_checks": static_checks, "scenarios": []}
    all_results = []
    for sc, results in rows:
        rj = [r.to_json() for r in results]
        all_results += rj
        report["scenarios"].append({"id": sc.id, "title": sc.title, "prototype": sc.prototype,
                                    "dirs": list(sc.dirs), "counts": counts(rj),
                                    "steps": [{"title": s.title, "epic": s.epic} for s in sc.steps],
                                    "criteria": rj})
    tot = counts(all_results)
    implemented = sum(1 for sc, _ in rows for c in sc.criteria if c.implemented)
    by_epic = {}
    for r in all_results:
        if r["status"] == PENDING and r["reason"].startswith("pending: "):
            by_epic[r["epic"]] = by_epic.get(r["epic"], 0) + 1
    report["totals"] = dict(tot, criteria=len(all_results), implemented_checks=implemented,
                            pending_by_epic=dict(sorted(by_epic.items())))

    # ---- print
    print(f"\nCindro acceptance suite · {mode} · {len(rows)} scenarios · {len(all_results)} criteria")
    if not args.quiet:
        for sc, results in rows:
            c = counts([r.to_json() for r in results])
            print(f"  {sc.id:14} {c[PASS]:3} pass {c[FAIL]:3} fail {c[PENDING]:3} pending   {sc.title}")
            for r in results:
                if r.status == PASS:
                    print(f"      PASS  {r.key} {r.title}")
                    for ev in r.evidence[:3]:
                        print(f"            ↳ {ev.method} {ev.snippet[:140]}")
    for sc, results in rows:
        for r in results:
            if r.status == FAIL:
                print(f"  FAIL  {r.id} {r.title}\n        {r.reason}")
                for ev in r.evidence[-3:]:
                    print(f"        ↳ {ev.method} {'ok' if ev.ok else 'error'} {ev.snippet[:200]}")
    for s in static_checks:
        print(f"  {s['status'].upper():5} {s['id']}: {s['evidence']}")
    print(f"\nTOTAL  pass {tot[PASS]}  fail {tot[FAIL]}  pending {tot[PENDING]}  "
          f"(implemented checks: {implemented}/{len(all_results)})")
    if by_epic:
        print("pending by epic: " + ", ".join(f"{k} {v}" for k, v in sorted(by_epic.items())))

    out = Path(args.json)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"report: {out}")

    if errors or conn_err:
        return 2
    if tot[FAIL] or any(s["status"] == "fail" for s in static_checks):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
