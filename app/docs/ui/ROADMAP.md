# Roadmap (a pointer, not a second plan)

The build order is **`app/docs/PLAN.md`**: M0–M7, 68 units, including M7, which removes the QML and
Compose UI after the parity gate and the owner's sign-off. What already exists is listed in
**`STATUS.md`**. The owner's look, feel and setup decisions on top of it are in `BRIEF.md`,
`MOTION.md` and `SETUP-CHAT.md`.

Owner's order (2026-12-13):
1. Finish the UI: PLAN.md M0–M6, built, tested, live-tested, and merged when green.
2. Then the setup chat (SETUP-CHAT.md §8 build order).
3. Then removal (PLAN.md M7).

**Working rule:** never stop at a PR to watch CI. CI runs in the background, and I keep building.
