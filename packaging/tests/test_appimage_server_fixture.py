"""The Node release shim keeps real account RPCs and completes only its safe turn."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess

import pytest

SPEC = importlib.util.spec_from_file_location(
    "appimage_server_smoke", Path(__file__).parents[1] / "appimage-server-smoke.py")
SMOKE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SMOKE)


@pytest.mark.parametrize("environments,text,completed", [
    ([], "Packaged server probe", True),
    (None, "Packaged server probe", False),
    ([{"id": "host"}], "Packaged server probe", False),
    ([], "Unrelated task", False),
])
def test_node_shim_forwards_account_queries_and_requires_mcp_only_probe(
        tmp_path, environments, text, completed):
    node = shutil.which("node")
    if os.name != "posix" or not node:
        pytest.skip("Linux release shim requires the distro Node executable")
    shim = tmp_path / "codex-shim.js"
    shim.write_text(SMOKE.CODEX)
    upstream = tmp_path / "real-process-fixture"
    upstream.write_text(f"#!{node}\n" + r'''
const fs = require("node:fs");
const readline = require("node:readline");
readline.createInterface({input:process.stdin}).on("line", line => {
    const item = JSON.parse(line);
    fs.appendFileSync(process.env.FIXTURE_FORWARDED, line + "\n");
    if (item.id !== undefined)
        console.log(JSON.stringify({id:item.id,result:{forwarded:item.method}}));
});
''')
    upstream.chmod(0o755)
    forwarded = tmp_path / "forwarded.jsonl"
    params = {"threadId": "appimage-test", "input": [{"type": "text", "text": text}]}
    if environments is not None:
        params["environments"] = environments
    requests = [
        {"id": 1, "method": "initialize", "params": {}},
        {"id": 2, "method": "account/read", "params": {}},
        {"id": 3, "method": "thread/start", "params": {}},
        {"id": 4, "method": "turn/start", "params": params},
    ]
    result = subprocess.run([node, shim, "app-server"],
        input="".join(json.dumps(item) + "\n" for item in requests),
        text=True, capture_output=True, check=True, timeout=10,
        env={**os.environ, "LD_LIBRARY_PATH": "", "CINDRO_TEST_HOST_LIBS": "",
             "CINDRO_TEST_CODEX": str(upstream), "FIXTURE_FORWARDED": str(forwarded)})
    output = [json.loads(line) for line in result.stdout.splitlines()]
    replies = {item["id"]: item for item in output if "id" in item}
    assert replies[1]["result"]["forwarded"] == "initialize"
    assert replies[2]["result"]["forwarded"] == "account/read"
    assert replies[3]["result"]["thread"]["id"] == "appimage-test"
    assert [json.loads(line)["method"] for line in forwarded.read_text().splitlines()] == ["initialize", "account/read"]
    finals = [item for item in output if item.get("method") == "turn/completed"]
    assert bool(finals) is completed
    if completed:
        assert finals[0]["params"]["turn"]["status"] == "completed"
        assert any(item.get("params", {}).get("item", {}).get("text") == "Host Node ran the Codex turn" for item in output)
    else:
        assert "error" in replies[4]
