"""Checks for the shared design source (run: python3 -m pytest design -q)."""
import json
import re
import subprocess
import sys
from pathlib import Path

DESIGN = Path(__file__).resolve().parent
ROOT = DESIGN.parent
FACE = json.loads((DESIGN / "face-spec.json").read_text())
TOK = json.loads((DESIGN / "tokens.json").read_text())
HEX = re.compile(r"^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")


def test_colours_are_hex():
    for k, v in TOK["color"].items():
        assert HEX.match(v), k
    for v in TOK["botPalette"]:
        assert HEX.match(v)


def test_every_personality_trick_is_defined():
    for name, p in FACE["personalities"].items():
        for t in p["tricks"]:
            assert t in FACE["tricks"], f"{name} uses undefined trick {t}"
    for t in FACE["tapTricks"]:
        assert t in FACE["tricks"], t


def test_trick_aliases_resolve():
    for name, t in FACE["tricks"].items():
        if "same" in t:
            assert t["same"] in FACE["tricks"] and "frames" in FACE["tricks"][t["same"]], name
        else:
            assert t["frames"][0]["t"] == 0 and t["frames"][-1]["t"] == 1, name


def test_every_state_has_label_and_loop():
    for s in FACE["states"]:
        assert s in FACE["stateLabels"], s
        assert s in FACE["stateLoops"], s


def test_body_aliases_point_at_real_bodies():
    for alias, body in FACE["bodyAliases"].items():
        assert body in FACE["bodies"], alias


def test_truthful_mapping_ends_with_idle_fallback():
    rules = FACE["truthfulStates"]["rules"]
    assert rules[-1]["state"] == "idle"
    assert all(r["state"] in FACE["states"] for r in rules)


def test_users_never_pick_animations():
    """034 clarification: identity is name/body/colour/personality only."""
    fields = set(FACE["identitySchema"]["fields"])
    assert fields == {"name", "body", "color", "personality"}
    forbidden = re.compile(r"anim|eye|head|idle", re.I)
    assert not any(forbidden.search(f) for f in fields)


def test_generated_files_up_to_date():
    r = subprocess.run([sys.executable, str(DESIGN / "gen_tokens.py"), "--check"], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


def test_every_desktop_icon_reaches_android():
    """Every `"name": "path"` line in desktop/qml/Icons.js lands in the Kotlin icon map."""
    sys.path.insert(0, str(DESIGN))
    import gen_tokens

    js = (DESIGN.parent / "desktop/qml/Icons.js").read_text()
    names = set(re.findall(r'^\s*"([A-Za-z0-9_]+)"\s*:', js, re.M))
    icons = gen_tokens.load_icons()
    assert set(icons) == names
    for name, d in icons.items():
        assert d[:1] in ("M", "m"), name


def test_every_loop_and_trick_has_an_exact_curve():
    for name, a in list(FACE["stateLoops"].items()) + list(FACE["tricks"].items()):
        assert len(a.get("curve", [])) == 4, name


def test_face_fixtures_up_to_date():
    r = subprocess.run([sys.executable, str(DESIGN / "gen_face_fixtures.py"), "--check"], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


def test_desktop_face_motion_matches_fixtures():
    """desktop/qml/FaceMotion.js must reproduce face-fixtures.json (Android has its own JVM test)."""
    import shutil
    import pytest
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(DESIGN / "test_face_motion_qml.mjs")], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


# ── Web target (app/, the React app) ─────────────────────────────────────────────────────

import shutil  # noqa: E402

WEB_FILES = ("app/src/design/tokens.css", "app/src/design/tokens.ts")


def _web_root(tmp_path):
    """A scratch repo root holding only what --target web reads."""
    (tmp_path / "design").mkdir()
    for name in ("tokens.json", "face-spec.json", "gen_tokens.py"):
        shutil.copy(DESIGN / name, tmp_path / "design" / name)
    return tmp_path


def _gen(root, *args):
    return subprocess.run([sys.executable, str(root / "design" / "gen_tokens.py"), *args],
                          capture_output=True, text=True)


def _ts_tokens(text):
    m = re.search(r"^export const tokens = (\{.*\}) as const;$", text, re.M | re.S)
    assert m, "tokens.ts must hold `export const tokens = {...} as const;`"
    return json.loads(m.group(1))


def _kebab(k):
    return re.sub(r"([A-Z])", lambda m: "-" + m.group(1).lower(), k)


def test_web_target_writes_only_the_app_files(tmp_path):
    root = _web_root(tmp_path)
    r = _gen(root, "--target", "web")
    assert r.returncode == 0, r.stdout + r.stderr
    for f in WEB_FILES:
        assert (root / f).exists(), f
    assert not (root / "desktop").exists() and not (root / "android").exists()


def test_web_tokens_match_json(tmp_path):
    root = _web_root(tmp_path)
    assert _gen(root, "--target", "web").returncode == 0
    ts = _ts_tokens((root / "app/src/design/tokens.ts").read_text())
    want = {k: v for k, v in TOK.items() if k != "comment"}
    assert ts == want
    css = (root / "app/src/design/tokens.css").read_text()
    dark, _, rest = css.partition('[data-theme="light"]')
    # tokens.json writes alpha first (#AARRGGBB, as Qt and Compose read it); CSS reads #RRGGBBAA.
    css_hex = lambda v: "#" + v[3:] + v[1:3] if len(v) == 9 else v
    assert css_hex("#1fff5a5f") == "#ff5a5f1f"
    for k, v in TOK["color"].items():
        assert f"--{_kebab(k)}: {css_hex(v)};" in dark, k
    for k, v in TOK["light"].items():
        assert f"--{_kebab(k)}: {css_hex(v)};" in rest, k
    for i, v in enumerate(TOK["botPalette"]):
        assert f"--bot-{i}: {v};" in dark
    for k, v in TOK["motion"].items():
        if isinstance(v, int) and not isinstance(v, bool) and v >= 20 and k not in ("segSize",):
            pass  # scalars: checked through tokens.ts; durations get --dur-* below
    assert "--dur-skeleton-delay: 150ms;" in dark
    assert "--dur-done-hold: 6000ms;" in dark
    assert "--ease: cubic-bezier(0.2, 0.8, 0.2, 1.0);" in dark
    # "system" follows the OS: the light values again under prefers-color-scheme.
    assert '@media (prefers-color-scheme: light)' in css and '[data-theme="system"]' in css


def test_web_check_fails_on_drift(tmp_path):
    root = _web_root(tmp_path)
    assert _gen(root, "--target", "web").returncode == 0
    assert _gen(root, "--target", "web", "--check").returncode == 0
    css = root / "app/src/design/tokens.css"
    css.write_text(css.read_text().replace("#000000", "#000001", 1))
    r = _gen(root, "--target", "web", "--check")
    assert r.returncode == 1 and "tokens.css" in r.stdout


def test_design_md_new_tokens_exist():
    """DESIGN.md §4/§7: new tokens are added to tokens.json first, never hard-coded in the app."""
    assert TOK["type"]["display"] == {"size": 40, "weight": 600, "tracking": -1.2, "line": 1.1}
    m = TOK["motion"]
    assert (m["skeletonDelay"], m["skeletonMin"], m["skeletonSlow"], m["doneHold"]) == (150, 300, 8000, 6000)
    assert (m["tap"], m["card"], m["hold"]) == (120, 220, 600)
    s = TOK["springs"]
    assert s["tap"] == {"stiffness": 600, "damping": 40, "mass": 1}
    assert s["land"] == {"stiffness": 380, "damping": 34, "mass": 1}
    assert s["morph"] == {"stiffness": 260, "damping": 30, "mass": 1}
    assert s["glide"] == {"stiffness": 220, "damping": 28, "mass": 1}
    for scheme in ("dark", "light"):
        levels = TOK["elevation"][scheme]
        assert set(levels) == {"e0", "e1", "e2", "e3", "e4", "glass"}, scheme
        for name, lvl in levels.items():
            assert set(lvl) == {"surface", "border", "shadow"}, (scheme, name)
            assert lvl["surface"] in TOK["color"], (scheme, name)
    assert TOK["glass"] == {"dark": {"surface": "s2", "alpha": 0.72, "blur": 12},
                            "light": {"surface": "s1", "alpha": 0.78, "blur": 12}}


def test_tool_word_groups_cover_the_daemon_reserved_prefixes():
    """Every flat `<group>__<tool>` prefix the daemon reserves must be a group in
    tool-words.json (both ToolWords ports check they match the fixture), or a
    Detailed row would read the group as a device ("Opened example.com on browser")."""
    import re
    src = (ROOT / "daemon/src/ControlServerDeviceProvider.cpp").read_text()
    body = re.search(r"isGatewayGroupPrefix\(const QString &prefix\)\s*\{(.*?)\n\}", src, re.S)
    assert body, "ControlServer::isGatewayGroupPrefix not found"
    reserved = set(re.findall(r'QStringLiteral\("([^"]+)"\)', body.group(1)))
    assert len(reserved) >= 10, reserved
    groups = set(json.loads((DESIGN / "tool-words.json").read_text())["groups"])
    assert reserved <= groups, f"missing from tool-words.json groups: {sorted(reserved - groups)}"


def test_desktop_tool_words_match_fixture():
    """desktop/qml/ToolWords.js must reproduce tool-words.json (Android: ToolWordsTest.kt)."""
    import shutil
    import pytest
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(DESIGN / "test_tool_words_qml.mjs")], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr
