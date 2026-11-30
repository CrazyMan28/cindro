"""E08.02: the Python ActionCanon reproduces the shared C++/Python vectors."""
import json
from pathlib import Path

from computer_use_mcp.action_canon import action_hash, canonicalize

FIX = Path(__file__).resolve().parents[2] / "core/tests/fixtures/action_canon_vectors.json"


def test_shared_vectors():
    for v in json.loads(FIX.read_text())["vectors"]:
        obj = json.loads(v["input_json"])
        assert canonicalize(obj) == v["canonical"], v["name"]
        assert action_hash(obj) == v["sha256"], v["name"]


def test_key_order_and_whitespace_do_not_change_the_hash():
    a = {"tool": "x", "args": {"b": 1, "a": [1, 2]}}
    b = json.loads('{ "args" : { "a":[1,2], "b":1 }, "tool":"x" }')
    assert action_hash(a) == action_hash(b)
    assert action_hash(a) != action_hash({"tool": "x", "args": {"b": 2, "a": [1, 2]}})
