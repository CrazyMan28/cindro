# New app: what already exists (read this before starting anything)

Written 2026-12-13 after the owner caught me redoing finished work. **Rule: before any new
workflow or doc, check this list. Reuse; never regenerate.**

## Already done (do not redo)

| What | Where | Made by |
|---|---|---|
| **Feature catalog**: 178 features plus X1–X10, each with what, where and RPCs | `app/docs/FEATURES.md` | Earlier workflow |
| **Inventory**: 56 screens, 28 overlays, 20 flows, 188 features, each mapped to a place | `app/docs/looks/sim/shared/inventory.json`, `INVENTORY.md` (validators `validate-inventory.mjs`, `list-actions.mjs`) | Earlier workflow |
| **Build plan**: 8 milestones, 68 units (M0 F00–F13, M1 S01–S12, M2 P01–P09, M3 L01–L08, M4 N01–N09, M5 A01–A08, M6 V01–V04, M7 R01–R04), with a TDD loop, a review gate, and parity and removal gates | `app/docs/PLAN.md` | Earlier workflow |
| **Design**: anticipation, glossary, flows, a11y, decisions (§8–§12) | `app/docs/DESIGN.md` | Earlier workflow |
| **Architecture and protocol** | `app/docs/ARCHITECTURE.md` | Earlier workflow |
| **Ripping out QML and Compose**: already planned as PLAN.md **M7 (R01–R04)**, gated on parity (V01). **The owner waived the sign-off (2026-12-13): delete it from main when M7 comes; the old code stays on old branches.** | `app/docs/PLAN.md` §4 M7, §5 | Earlier workflow |
| **F01 scaffold**: React root, Tauri shell with `--selftest`, Android project, CI | `app/`, `.github/workflows/app-ci.yml` | Done, reviewed |
| **F02 tokens and primitives**: tokens, theme, motion, contrast, and 13 primitives (Button, HoldButton, CommitButton, Skeleton, EmptyState, ErrorState, CopyButton, IntentChip, ReceiptPill, Toggle3, AskCindro, NextLane, HostOnlyNote) plus the gallery, with tests | `app/src/design`, `app/src/ui`, `app/src/gallery` | Done (placeholder values; re-skin to B+ only) |
| **F03 face renderer**: face maths against the shared fixtures, the truthful-state ladder, personalities, the compositor-driven Face | `app/src/face`, branch `claude/app-f03-face` | Done, in review |
| **F04 Contract A link**: CoreLink with WsLink, FakeLink and TauriLink on one conformance suite; the Rust ControlConn and app-wide Link (reconnect loop, window refcount, ping handshake); config resolution; error copy; the method inventory; the live jarvisd harness and contract tests | `app/src/protocol`, `app/src-tauri/src/{config.rs,link/}`, `app/tests/contract`, branch `claude/app-f04-link` | Done, in review |
| **F00 looks**: five clickable prototypes; the owner picked B+ | `app/docs/looks/sim/`, artifacts | Done |
| **Setup mockups** | `app/docs/reference/firstrun-mockup/` | Done |
| **Owner decisions**: B+, the four rules, the new map, motion, setup | `app/docs/ui/BRIEF.md`, `MOTION.md`, `SETUP-CHAT.md` | Done |

## What the new decisions change in PLAN.md (small edits, not a rewrite)

- **F02:** swap the placeholder token values for B+ (`looks/b/look.css`), and the motion values for
  MOTION.md §2. The primitives stay; only their skin changes.
- **S12 Settings shell and P01–P09 Settings pages:** replaced by the Cindro sheet (You, Connected,
  Safety, About) and the bot page (BRIEF §3). The features stay the same; the inventory says
  where each one goes.
- **Onboarding (S-unit):** follows SETUP-CHAT.md, including §5.0.
- **Everything else** in PLAN.md stands as written.

## Mistakes this session (so they are not repeated)

- I launched a workflow to write 8 new "area specs" that overlapped FEATURES.md, the inventory and
  PLAN.md. It was stopped before it wrote anything.
- I wrote `ROADMAP.md` as new phases U0–U12, duplicating PLAN.md's milestones. ROADMAP.md is now
  only a pointer to PLAN.md.
- I made the `app/U2-foundations` worktree; it has been removed.

## Next real work

PLAN.md order, from where it stopped: F02 is re-skinned to B+, F03 and F04 are in review; next
F05 onward. Each unit is TDD, with its own PR, merged when green. CI runs in the background.
