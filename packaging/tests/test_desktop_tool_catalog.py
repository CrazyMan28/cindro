"""Static discovery must stay aligned with shipped engine function signatures."""
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]


def test_personal_desktop_catalog_matches_actual_tools():
    result = subprocess.run(
        [sys.executable, str(ROOT / "scripts/generate_desktop_catalog.py"), "--check"],
        cwd=ROOT, text=True, capture_output=True, check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
