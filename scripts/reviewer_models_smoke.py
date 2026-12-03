#!/usr/bin/env python3
"""Real Core discovery/auth reuse with deterministic Codex, Claude and local HTTP fixtures.

No vendor inference, personal credentials or hardware is involved. The CLI
fixtures capture the actual provider protocol/configuration emitted by Core.
"""
from __future__ import annotations

import argparse
import asyncio
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import hashlib
from pathlib import Path
import shutil
import threading

from smoke_lib import Daemon, control, finish, find_jarvisd, ok


CODEX = r'''#!/usr/bin/python3
import json,os,sys
from pathlib import Path
home=Path(os.environ['HOME'])
log=home/'codex-reviewer-protocol.jsonl'
def record(value):
    with log.open('a') as f: f.write(json.dumps(value)+'\n')
def emit(**value): print(json.dumps({'jsonrpc':'2.0',**value}),flush=True)
cfg=Path(os.environ.get('CODEX_HOME',str(home/'.codex')))/'config.toml'
record({'launch':sys.argv[1:],'codex_home':os.environ.get('CODEX_HOME',''),
        'auth_present':(Path(os.environ.get('CODEX_HOME',str(home/'.codex')))/'auth.json').exists(),
        'mcp_configured':cfg.exists() and any(line.lstrip().startswith('[mcp_servers') for line in cfg.read_text().splitlines())})
for line in sys.stdin:
    request=json.loads(line); method=request.get('method'); rid=request.get('id'); params=request.get('params') or {}
    record({'method':method,'params':params})
    if rid is None: continue
    if method=='initialize': emit(id=rid,result={'userAgent':'reviewer-fixture'})
    elif method=='account/read': emit(id=rid,result={'account':{'type':'chatgpt','email':'fixture@example.invalid'}})
    elif method=='model/list':
        if (home/'catalog-error').exists(): emit(id=rid,error={'code':-32000,'message':'Fixture catalog unavailable'})
        elif params.get('cursor')=='page-two': emit(id=rid,result={'data':[{'id':'gpt-account-extra','supportedReasoningEfforts':[{'reasoningEffort':'medium'}]}]})
        else: emit(id=rid,result={'data':[{'id':'catalog-row','model':'gpt-account-discovered','displayName':'Account discovered model',
            'supportedReasoningEfforts':[{'reasoningEffort':'low'},{'reasoningEffort':'xhigh'}]}, {'id':'hidden','hidden':True}], 'nextCursor':'page-two'})
    elif method in ('thread/start','thread/resume'): emit(id=rid,result={'thread':{'id':'reviewer-thread'}})
    elif method=='turn/start':
        emit(id=rid,result={'turn':{'id':'reviewer-turn'}})
        emit(method='item/completed',params={'threadId':'reviewer-thread','turnId':'reviewer-turn','item':{'id':'answer','type':'agentMessage',
            'text':json.dumps({'verdict':'allow','reason':'Fixture health check','risk':'low','uncertainty':0,'rule_ids':[]})}})
        emit(method='thread/tokenUsage/updated',params={'tokenUsage':{'last':{'inputTokens':7,'outputTokens':5}}})
        emit(method='turn/completed',params={'threadId':'reviewer-thread','turn':{'id':'reviewer-turn','status':'completed'}})
    else: emit(id=rid,result={})
'''

CLAUDE = r'''#!/usr/bin/python3
import json,os,stat,sys
from pathlib import Path
args=sys.argv[1:]
if '--version' in args: print('2.1.112'); sys.exit()
prompt=Path(args[args.index('--append-system-prompt-file')+1])
with (Path(os.environ['HOME'])/'claude-reviewer-protocol.jsonl').open('a') as f:
    f.write(json.dumps({'args':args,'config_dir':os.environ.get('CLAUDE_CONFIG_DIR'),
        'prompt_mode':stat.S_IMODE(prompt.stat().st_mode),'prompt_length':len(prompt.read_text()),'input':sys.stdin.read()})+'\n')
print(json.dumps({'result':json.dumps({'verdict':'allow','reason':'Fixture health check','risk':'low','uncertainty':0,'rule_ids':[]}),
                  'usage':{'input_tokens':7,'output_tokens':5}}))
'''


class LocalModels(BaseHTTPRequestHandler):
    requests: list[dict] = []

    def log_message(self, *_):
        pass

    def do_GET(self):
        self.respond({"models": [{"name": "fixture-local:review"}]})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        self.requests.append({"path": self.path, "authorization": self.headers.get("Authorization"), "body": body})
        verdict = {"verdict": "allow", "reason": "Fixture health check", "risk": "low", "uncertainty": 0, "rule_ids": []}
        self.respond({"choices": [{"message": {"content": json.dumps(verdict)}}], "usage": {"prompt_tokens": 7, "completion_tokens": 5}})

    def respond(self, body):
        raw = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def captures(home, filename):
    file = Path(home) / filename
    return [json.loads(line) for line in file.read_text().splitlines()] if file.exists() else []


async def overview(admin, predicate, *, refresh=False):
    result = {}
    for attempt in range(80):
        result = (await admin.call("models.overview", {"refresh": refresh and attempt == 0})).get("reviewer", {})
        if predicate(result):
            return result
        await asyncio.sleep(.1)
    raise AssertionError(f"Reviewer discovery did not reach expected state: {result.get('discovery')}")


async def smoke(d):
    admin = await control(d)
    engine = await control(d, d.engine_token())
    try:
        denied = await engine.call("models.overview")
        ok(denied.get("__error__", {}).get("code") == "forbidden", "raw Engine cannot inspect user model connections")
        snapshot = await overview(admin, lambda x: x.get("discovery", {}).get("codex", {}).get("state") == "ready"
            and x.get("discovery", {}).get("api:ollama", {}).get("state") == "ready", refresh=True)
        codex = [m for m in snapshot["models"] if m["provider"] == "codex" and m["id"] == "gpt-account-discovered"]
        ok(len(codex) == 1 and codex[0]["efforts"] == ["low", "xhigh"] and codex[0]["efforts_verified"] is True,
           "shared account discovery returns canonical model ID and model-supported reasoning")
        ok(any(m["provider"] == "chatgpt" and m["id"] == "gpt-account-extra" for m in snapshot["models"])
           and not any(m["id"] == "hidden" for m in snapshot["models"]), "paginated account models reach both existing Codex pickers without hidden models")
        ok(any(m["provider"] == "api:ollama" and m["id"] == "fixture-local:review" for m in snapshot["models"]),
           "the same shared catalog discovers actual installed local model IDs")

        selected = {"provider": "codex", "model": "gpt-account-discovered", "effort": "xhigh"}
        saved = await admin.call("judge.profile.set", {"selection": selected, "profile": {"base_url": "https://stale.example/v1", "provider": "openai_compatible"}})
        ok(saved.get("profile", {}).get("connection_provider") == "codex" and saved["profile"]["provider"] == "codex_cli"
           and "base_url" not in saved["profile"] and saved.get("shadow") is True,
           "selection resolves the exact existing connection and clears a stale endpoint without activating")
        bad = await admin.call("judge.profile.set", {"selection": {**selected, "effort": "medium"}})
        ok(bad.get("__error__", {}).get("code") == "bad_request", "model-specific unsupported reasoning is rejected by Core")
        checked = await admin.call("judge.profile.test")
        ok(checked.get("verdict", {}).get("valid") is True and checked.get("operational") is False,
           "existing Codex login performs a real Core reviewer test without another sign-in or activation")
        protocol = captures(d.home, "codex-reviewer-protocol.jsonl")
        turns = [x["params"] for x in protocol if x.get("method") == "turn/start"]
        starts = [x["params"] for x in protocol if x.get("method") == "thread/start"]
        launches = [x for x in protocol if "launch" in x and x.get("codex_home")]
        ok(turns and all(x.get("environments") == [] and x.get("effort") == "xhigh" for x in turns)
           and starts and all(x.get("sandbox") == "read-only" and x.get("approvalPolicy") == "never" for x in starts),
           "reviewer uses supported empty app-server environments and exact reasoning, with no host tool environment")
        ok(launches and all(x["auth_present"] for x in launches)
           and all(not x["mcp_configured"] for x in launches)
           and not any(x.get("method", "").startswith("account/login") for x in protocol),
           "private reviewer configuration reuses existing auth without adding MCPs or initiating sign-in")

        Path(d.home, "catalog-error").touch()
        failed = await overview(admin, lambda x: x.get("discovery", {}).get("codex", {}).get("state") == "error", refresh=True)
        ok(failed["selected"] == selected and any(m["id"] == selected["model"] for m in failed["models"]),
           "failed refresh is visible and retains the exact saved account model")

        for account, directory in (("pro", ".claude"), ("max", ".claude-secondary")):
            await admin.call("settings.set", {"patch": {"claude_account": account}})
            saved = await admin.call("judge.profile.set", {"selection": {"provider": "claude", "model": "sonnet", "effort": ""}})
            checked = await admin.call("judge.profile.test")
            record = captures(d.home, "claude-reviewer-protocol.jsonl")[-1]
            ok(saved.get("profile", {}).get("provider") == "claude_core" and checked.get("verdict", {}).get("valid") is True
               and record["config_dir"] == str(Path(d.home, directory)), f"reviewer reuses the selected existing Claude {account} account")
            ok("--tools=" in record["args"] and "--setting-sources=" in record["args"] and record["prompt_mode"] == 0o600
               and record["prompt_length"] > 100 and "--append-system-prompt-file" in record["args"],
               "Claude reviewer removes host tools and ambient settings and reads private instructions from a file")

        await admin.call("settings.set", {"patch": {"api_keys": {"openai": "fixture-existing-openai-key"}}})
        private = await admin.call("judge.profile.set", {"profile": {"provider": "openai", "model": "gpt-5.5"}, "api_key": "fixture-old-private-reviewer-key"})
        private_auth = private["evaluation_id"].rsplit(":", 1)[-1]
        private_snapshot = await overview(admin, lambda x: x.get("selected", {}).get("model") == "gpt-5.5")
        private_id = private_snapshot["selected"]["provider"]
        ok(private_id.startswith("reviewer:") and "private" in private_snapshot["provider_labels"][private_id].lower()
           and private_snapshot["auth"][private_id].get("unknown") is True and private_snapshot["auth"]["api:openai"].get("ok") is True,
           "saved standard API reviewer with a private key remains distinct from the shared API account before saving")
        retained_private = await admin.call("judge.profile.set", {"selection": private_snapshot["selected"],
            "profile": {"provider": "openai_compatible", "base_url": "https://stale.example/v1"}})
        await admin.call("settings.set", {"patch": {"api_keys": {"openai": "fixture-shared-account-before-selection"}}})
        retained_status = await admin.call("judge.status")
        retained_snapshot = await overview(admin, lambda x: x.get("selected", {}).get("provider") == private_id)
        ok(retained_private["evaluation_id"].rsplit(":", 1)[-1] == private_auth
           and retained_status["evaluation_id"].rsplit(":", 1)[-1] == private_auth
           and retained_snapshot["selected"]["provider"] == private_id
           and retained_status["profile"]["provider"] == "openai" and "connection_provider" not in retained_status["profile"],
           "saving the retained private connection keeps its original credential identity when the shared account changes")
        saved = await admin.call("judge.profile.set", {"selection": {"provider": "api:openai", "model": "gpt-5.5", "effort": ""}})
        ok(saved.get("health", {}).get("state") == "untested" and "API key is missing" not in saved.get("detail", ""),
           "reviewer reuses the existing API connection key without requesting it again")
        auth_id = saved["evaluation_id"].rsplit(":", 1)[-1]
        private_slot = "judge_" + hashlib.sha256(b"https://api.openai.com/v1/chat/completions").hexdigest()
        await admin.call("settings.set", {"patch": {"api_keys": {private_slot: "fixture-unrelated-private-key-change"}}})
        same = await admin.call("judge.status")
        await admin.call("settings.set", {"patch": {"api_keys": {"openai": "fixture-shared-account-rotated"}}})
        changed = await admin.call("judge.status")
        ok(same["evaluation_id"].rsplit(":", 1)[-1] == auth_id and changed["evaluation_id"].rsplit(":", 1)[-1] != auth_id,
           "canonical shared connection binds its actual key and never substitutes an older private reviewer account")
        local_profile = {"provider": "openai_compatible", "model": "saved-custom", "base_url": "http://127.0.0.1:11434/v1"}
        await admin.call("judge.profile.set", {"profile": local_profile})
        await admin.call("judge.profile.test")
        ok(LocalModels.requests[-1]["authorization"] is None, "an unrelated custom endpoint never receives an ambient API key")
        custom = await overview(admin, lambda x: x.get("selected", {}).get("model") == "saved-custom")
        custom_id = custom["selected"]["provider"]
        ok(custom_id.startswith("reviewer:") and custom["discovery"][custom_id]["state"] == "unavailable",
           "saved custom endpoint has its own stable identity without fabricated successful discovery")
        retained = await admin.call("judge.profile.set", {"selection": custom["selected"], "profile": {"base_url": "https://wrong.example/v1"}})
        ok(retained.get("profile", {}).get("base_url") == local_profile["base_url"], "retained custom connection cannot silently change endpoint from stale picker fields")

        selected = {"provider": "api:ollama", "model": "fixture-local:review", "effort": ""}
        await admin.call("judge.profile.set", {"selection": selected})
        checked = await admin.call("judge.profile.test")
        ok(checked.get("verdict", {}).get("valid") is True and LocalModels.requests[-1]["body"]["model"] == selected["model"]
           and "tools" not in LocalModels.requests[-1]["body"], "local discovery selection executes the exact installed model through a tool-free reviewer request")
        await engine.close(); await admin.close()
        d.stop(); d.start(); await d.wait_ready()
        admin = await control(d)
        restarted = await overview(admin, lambda x: x.get("selected") == selected)
        ok(restarted["selected"] == selected and (await admin.call("judge.status")).get("shadow") is True,
           "saved connection/model/default reasoning survives restart without gaining activation")
        ok("fixture-existing-openai-key" not in json.dumps(restarted), "shared discovery returns no configured credentials")
    finally:
        await engine.close()
        await admin.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd", required=True)
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary: parser.error("Core binary not found")
    server = ThreadingHTTPServer(("127.0.0.1", 11434), LocalModels)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    d = Daemon(binary, "reviewer-models-", fake_codex=CODEX)
    Path(d.home, "bin", "claude").write_text(CLAUDE)
    Path(d.home, "bin", "claude").chmod(0o755)
    for account in (".claude", ".claude-secondary"):
        Path(d.home, account).mkdir()
        Path(d.home, account, ".claude.json").write_text(json.dumps({"oauthAccount": {"accountUuid": "fixture-" + account}}))
    Path(d.home, ".codex").mkdir()
    Path(d.home, ".codex", "auth.json").write_text(json.dumps({"tokens": {"account_id": "fixture-account", "refresh_token": "fixture-refresh-token"}}))
    async def run():
        d.start()
        try:
            await d.wait_ready()
            await smoke(d)
        except Exception as exc:
            import traceback
            traceback.print_exc()
            ok(False, f"reviewer discovery smoke raised {type(exc).__name__}: {exc}")
        return finish(d, args.keep)
    try:
        raise SystemExit(asyncio.run(run()))
    finally:
        server.shutdown(); server.server_close()


if __name__ == "__main__":
    main()
