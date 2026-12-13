#!/usr/bin/env python3
"""Live smoke for the React app (app/, PLAN F07): runs the app's contract suites against a
built jarvisd. Each suite starts its own throwaway jarvisd (fresh HOME, free ports, the mock
brain for api turns), so this needs nothing running.

  scripts/app_live_smoke.py [--jarvisd build/daemon/jarvisd] [--no-rust] [-- <vitest args>]

Exit 0 only when every suite passed. Prints one PASS/FAIL line per suite, then ALL PASS.
"""
import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--jarvisd", default=os.environ.get("JARVISD", str(ROOT / "build/daemon/jarvisd")))
    ap.add_argument("--no-rust", action="store_true", help="skip the Rust contract twin (src-tauri/tests/contract.rs)")
    ap.add_argument("vitest_args", nargs="*", help="extra args for vitest (after --)")
    a = ap.parse_args()

    bin_ = Path(a.jarvisd).resolve()
    if not os.access(bin_, os.X_OK):
        print(f"FAIL jarvisd not built at {bin_} (pass --jarvisd or set JARVISD)")
        return 2
    bun = shutil.which("bun")
    if not bun:
        print("FAIL bun is not installed (https://bun.sh)")
        return 2
    env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
    env["JARVISD"] = str(bin_)

    suites = [("contract (TypeScript)", [bun, "run", "test:contract", *a.vitest_args], APP)]
    if not a.no_rust:
        cargo = shutil.which("cargo")
        if not cargo:
            print("FAIL cargo is not installed (pass --no-rust to skip the Rust twin)")
            return 2
        suites.append(("contract (Rust)", [cargo, "test", "--locked", "--features", "contract", "--test", "contract"],
                       APP / "src-tauri"))

    failed = []
    for name, cmd, cwd in suites:
        print(f"--- {name}: {' '.join(cmd)}", flush=True)
        code = subprocess.call(cmd, cwd=cwd, env=env)
        print(f"{'PASS' if code == 0 else 'FAIL'} {name} (exit {code})", flush=True)
        if code != 0:
            failed.append(name)
    if failed:
        print(f"FAILED: {', '.join(failed)}")
        return 1
    print("ALL PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
