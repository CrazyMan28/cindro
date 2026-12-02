# Architecture decision records

Technical decisions that came out of a build epic or a spike. User-facing design choices live in
[docs/redesign/DECISIONS.md](../redesign/DECISIONS.md); an ADR here records *how* one of those choices is built
and why the alternatives were not.

| # | Title | Status | Epic |
|---|---|---|---|
| [0001](0001-cindro-core-bot-desktops.md) | Bot desktops on cindro-core are headless nested Sway with KDE apps inside | accepted (footprint numbers pending E00.11) | E03.04 |
| [0002](0002-device-transport.md) | Device and client transport — ws:// on the tailnet with pinned ed25519 identities | accepted | E43.07 |
| [0006](0006-personal-desktop-isolation.md) | Isolate personal computers before enabling desktop execution | accepted architecture; integrated acceptance tracked | E23 |

New ADR: copy the shape of 0001 (Status, Date, Builds on, Context, Options, Decision, Consequences,
Verification), number it next, add a row here.
