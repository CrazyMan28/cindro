"""Frozen Linux engine entry point, including its supported re-exec workers."""

import runpy
import sys


def main():
    # Workers re-exec sys.executable, which is this bootloader in a frozen build.
    # Keep dispatch explicit: the engine is not a general Python interpreter.
    if len(sys.argv) > 1 and sys.argv[1] == "-m":
        if len(sys.argv) < 3 or sys.argv[2] not in {
            "computer_use_mcp.bg_jobs", "computer_use_mcp.live_widgets",
        }:
            raise SystemExit("Unsupported frozen engine worker")
        module = sys.argv[2]
        sys.argv = [module, *sys.argv[3:]]
        runpy.run_module(module, run_name="__main__")
        return

    from computer_use_mcp.server import main as serve
    serve()


if __name__ == "__main__":
    main()
