# Cindro design source

One source for the black-first visual identity and the living bot faces (CINDRO_PLAN 034/035, epic E01).

| File | What |
|---|---|
| `tokens.json` | Colours, bot palette, fonts, radii, spacing, motion curves and durations |
| `face-spec.json` | Bot bodies, personalities (tempo + signature tricks), expressions, state loops and trick keyframes, timers, decor, the truthful state mapping, and the only user-editable identity fields |
| `fonts/` | Geist and Geist Mono variable fonts (SIL OFL 1.1, see `fonts/OFL.txt`) |
| `gen_tokens.py` | Writes every surface's generated files; `--check` fails CI when they are stale |
| `test_design.py` | Spec checks, including “users never pick animations” |

Generated files (do not edit by hand): `desktop/qml/Tokens.qml`, `desktop/qml/FaceSpec.js` (Linux and Windows desktop), `android/app/src/main/java/com/cindro/app/ui/design/DesignTokens.kt`, `android/app/src/main/assets/face-spec.json`, and `android/app/src/main/java/com/cindro/app/ui/design/CindroIconPaths.kt` (the line icons, read from `desktop/qml/Icons.js`).

```bash
python3 design/gen_tokens.py        # regenerate after editing tokens.json or face-spec.json
python3 -m pytest design -q         # checks
```

Faces never show a state the agent is not actually in: renderers take a state computed from real daemon signals (see `truthfulStates`). The UI reference for motion is the prototype in `docs/redesign/prototype/` (Face in `ui-core.js`, keyframes in `styles.css`).

Only the redesign surfaces get generated files: the Linux and Windows desktop app and Android (the server sends real states). `web/`, `tui/` and `cli/` are frozen: they stay as they are and get no new tokens, faces or docs.
