## What and why

<!-- What changed, which epic/issue (e.g. E18.03), and why. -->

## Evidence

<!-- Link or paste real evidence: test output, live smoke script runs against a real jarvisd,
     `scripts/acceptance/run.py` results, screenshots from the real app or device. Say what still
     needs a live box or hardware. -->

- [ ] Simulated prototype passes are not evidence; real verification uses live smoke scripts, tests and hardware. This PR's evidence comes from those, not from the prototype in `docs/redesign/prototype/`.
- [ ] Tests run: `ctest`, the touched package's `pytest` / `go test`, Android `assembleDebug` (whichever apply)
- [ ] `python3 scripts/acceptance/run.py --static` and `python3 scripts/acceptance/trace.py` pass; any criterion this PR makes real is now a `live(...)` check
- [ ] Redesign UI changes: matching rows ticked in `docs/redesign/PARITY_CHECKLIST.md` with evidence
- [ ] Redesign surfaces only (Linux/Windows desktop, Android, server); `web/`, `tui/`, `cli/` untouched unless this is a fix
- [ ] Windows-only changes stay under `windows/`; Android `versionCode`/`versionName` bumped if shippable
