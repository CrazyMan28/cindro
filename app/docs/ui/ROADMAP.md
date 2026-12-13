# Roadmap (a pointer, not a second plan)

The build order is **`app/docs/PLAN.md`**: M0–M7, 68 units, including M7, which removes the QML and
Compose UI after the parity gate and the owner's sign-off. What already exists is listed in
**`STATUS.md`**. The owner's look, feel and setup decisions on top of it are in `BRIEF.md`,
`MOTION.md` and `SETUP-CHAT.md`.

Owner's order (2026-12-13):
1. Finish the UI: PLAN.md M0–M6, built, tested, live-tested, and merged when green.
2. Then the setup chat (SETUP-CHAT.md §8 build order).
3. Then removal (PLAN.md M7). **Owner, 2026-12-13:** no sign-off is needed to delete the QML
   and Compose UI. The old code stays on the old branches; just delete it from main when M7 comes.

**Strict TDD for everything (owner, 2026-12-13).** Every unit, in the app and in Core, follows
PLAN.md §2: write the failing tests first, run them and see them fail, write the code, see them
pass, and commit the red and green steps separately. No code without a failing test first. A
review that finds code without a test sends it back.

**How work runs (owner, 2026-12-13): no workflows.** I build every unit myself. When a phase is
done, I start review subagents in the background:
1. a code review;
2. a plan-correctness check (does it match PLAN.md, BRIEF, MOTION and SETUP-CHAT?);
3. for a UI PR, a UI polish review as well (does it look and feel good, in both themes, at
   both sizes?).

While they run, I start the next phase. When their reports come back, **a fixer subagent fixes
what is real, in that phase's worktree, while I keep building the next phase** (owner,
2026-12-13). Then the PR is opened and merged when green. I never stop to fix review findings
myself.

**Videos and photos go to the owner when a piece is done**, not while it is being built.

**Working rule:** never stop at a PR to watch CI. CI runs in the background, and I keep building.
