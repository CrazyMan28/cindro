"""Failure and credential boundaries in the actual shipped bridge code.

The JavaScript harness executes the production workers/content scripts with a
small browser API fixture. Real Chromium acceptance lives in browser_lab.py.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import time

import pytest
from mcp.server.fastmcp import FastMCP

from computer_use_mcp import apps, managed_browser, tools_browser

REPO = Path(__file__).resolve().parents[2]
NODE = shutil.which("node")


def test_desktop_body_receipt_binds_large_request_and_rejects_replay(monkeypatch):
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from computer_use_mcp import desktop_authorization

    key = Ed25519PrivateKey.generate()
    monkeypatch.setenv("JARVIS_AGENT_SESSION", "body-receipt-test")
    monkeypatch.setenv("CINDRO_DESKTOP_VERIFY_KEY", base64.b64encode(key.public_key().public_bytes_raw()).decode())
    arguments = {"text": "雪" * 100_000, "mime_type": "text/plain"}
    body = json.dumps({"jsonrpc": "2.0", "id": 4, "method": "tools/call",
                       "params": {"name": "clipboard_set", "arguments": arguments}}, ensure_ascii=False).encode()
    receipt = json.dumps({"session_id": "body-receipt-test", "tool": "clipboard_set",
                          "http_body_sha256": hashlib.sha256(body).hexdigest(), "nonce": "one-use-body-receipt-1",
                          "expires_ms": int(time.time() * 1000) + 15_000}).encode()
    header = b".".join(map(base64.b64encode, (receipt, key.sign(receipt)))).decode()
    headers = {"x-cindro-desktop-grant": header}
    assert len(body) > 200_000 and len(header) < 1024

    with desktop_authorization.request_grant(headers, http_body=body.replace(b'"id": 4', b'"id": 5')):
        with pytest.raises(PermissionError):
            desktop_authorization.authorize("clipboard_set", arguments)
    with desktop_authorization.request_grant(headers, http_body=body):
        desktop_authorization.authorize("clipboard_set", arguments)
        with pytest.raises(PermissionError):
            desktop_authorization.authorize("clipboard_set", arguments)


def javascript(source: str):
    if not NODE:
        pytest.skip("Node is unavailable for extension API fixture")
    result = subprocess.run([NODE, "-e", source], check=True, text=True, capture_output=True)
    return json.loads(result.stdout)


@pytest.mark.parametrize("extension", ["extension", "computer-use/extension"])
def test_snapshots_withhold_password_mfa_and_payment_values(extension):
    script = json.dumps(str(REPO / extension / "content.js"))
    result = javascript(r'''
const vm = require('vm'), fs = require('fs');
let callback;
function field(type, value, autocomplete = '', name = '') {
  return {tagName:'INPUT', type, value, autocomplete, name, id:'', innerText:'',
    labels:[], disabled:false, getAttribute:()=>null,
    getBoundingClientRect:()=>({width:100,height:20,top:10,bottom:30})};
}
const elements = [field('password','plain-secret-without-label'),
  field('text','123456','one-time-code'), field('text','4242424242424242','cc-number'),
  field('text','another-secret','','api_token'), field('text','login-identity','username'),
  field('text','visible ordinary value')];
const scope = {window:{},document:{title:'fixture',querySelectorAll:()=>elements,
  documentElement:{scrollHeight:800},body:{innerText:'fixture page'}},
  location:{href:'https://fixture.test'},innerWidth:1280,innerHeight:800,scrollY:0,
  getComputedStyle:()=>({visibility:'visible',display:'block'}), WeakRef,Map,Uint8Array,
  crypto:require('crypto').webcrypto,
  chrome:{runtime:{onMessage:{addListener:fn=>{callback=fn}},sendMessage:()=>{}}}};
vm.runInNewContext(fs.readFileSync(SCRIPT,'utf8'),scope);
callback({type:'snapshot',maxNodes:50},{},result=>console.log(JSON.stringify(result)));
'''.replace("SCRIPT", script))
    text = result["text"]
    for credential in ("plain-secret-without-label", "123456", "4242424242424242", "another-secret", "login-identity"):
        assert credential not in text
    assert "visible ordinary value" in text
    assert text.count("value=[REDACTED]") == 5


@pytest.mark.parametrize("pixel_ratio,output_scale", [(1, 1), (1.25, 1), (2.5, 2)])
def test_native_control_mapping_uses_actual_compositor_surface(pixel_ratio, output_scale):
    # Chromium's Wayland outerHeight/screenY can include a nonexistent 21px
    # title bar. The policy must resolve the actual pixel hit by native input,
    # including page zoom and scaled outputs, rather than the adjacent control.
    result = javascript(r'''
const vm=require('vm'),fs=require('fs'); let callback,points=[];
const field={tagName:'INPUT',type:'text',labels:[],id:'name',name:'',
  getAttribute:()=>null,hasAttribute:()=>false,closest:()=>field};
const scope={window:{screenY:21,outerHeight:1021,devicePixelRatio:RATIO},
  innerWidth:1600/SCALE,innerHeight:853/SCALE,
  document:{elementFromPoint:(x,y)=>{points.push([x,y]);return x>=0&&y>=0?field:null},
    documentElement:{},body:{}},location:{href:'https://fixture.test'},
  crypto:require('crypto').webcrypto,
  chrome:{runtime:{onMessage:{addListener:fn=>callback=fn}}}};
vm.runInNewContext(fs.readFileSync(SCRIPT,'utf8'),scope);
let mapped,unknown;
callback({type:'context',point:{x:681,y:312,desktop:true},
  native_window:{client_rect:{x:0,y:0,w:1600,h:1000},output_scale:OUTPUT}}, {},r=>mapped=r);
callback({type:'context',point:{x:681,y:312,desktop:true}}, {},r=>unknown=r);
console.log(JSON.stringify({points,mapped,unknown}));
'''.replace("SCRIPT", json.dumps(str(REPO / "computer-use/extension/content.js")))
        .replace("RATIO", str(pixel_ratio)).replace("OUTPUT", str(output_scale))
        .replace("SCALE", str(pixel_ratio / output_scale)))
    assert result["points"][0] == pytest.approx([681 / (pixel_ratio / output_scale), 165 / (pixel_ratio / output_scale)])
    assert result["mapped"]["tag"] == "input"
    assert result["mapped"]["coordinate_source"] == "compositor_client"
    assert result["unknown"]["unknown"] is True


WORKER_HARNESS = r'''
const vm = require('vm'), fs = require('fs');
const event=()=>({addListener:()=>{},removeListener:()=>{}});
let evaluations=0, executed=0, debuggerEvent, protocol=[];
const scope={Map,Set,Promise,Date,URL,AbortController,AbortSignal,console:{warn:()=>{},log:()=>{}},
  setTimeout,clearTimeout,VISUAL_HANDLERS:{},CINDRO_VISUAL_VERSION:'fixture',cancelNativeDrag:async()=>{},
  chrome:{action:{setBadgeText:()=>Promise.resolve(),setBadgeBackgroundColor:()=>Promise.resolve()},
    storage:{local:{get:async()=>({token:''})}},alarms:{create:()=>{},onAlarm:event()},
    runtime:{getManifest:()=>({name:'fixture'}),onStartup:event(),onInstalled:event(),onMessage:event()},
    tabs:{onUpdated:event(),onRemoved:event(),get:async id=>({id,url:'https://fixture.test',status:'complete'}),
      query:async()=>[{id:7,url:'https://fixture.test',status:'complete'}]},
    scripting:{executeScript:async()=>{executed++;return [{result:{ok:false,error:'already changed page'}}]}},
    debugger:{onEvent:{addListener:fn=>{debuggerEvent=fn}},onDetach:event(),attach:async()=>{},sendCommand:async(_target,method,params)=>{
      protocol.push({method,params});
      if(method==='Runtime.evaluate'){evaluations++;return {exceptionDetails:{text:'fixture script failed'}}}
      return {};
    }}}};
vm.createContext(scope);
scope.importScripts = file => {
  if (file === 'page_tools.js') vm.runInContext(fs.readFileSync(require('path').join(require('path').dirname(SCRIPT), file), 'utf8'), scope);
};
vm.runInContext(fs.readFileSync(SCRIPT,'utf8')+'\nglobalThis.handlers=HANDLERS;globalThis.waitForLoad=waitForLoad;',scope);
'''.replace("SCRIPT", json.dumps(str(REPO / "computer-use/extension/sw.js")))


def test_script_failure_is_reported_without_repeating_side_effects():
    result = javascript(WORKER_HARNESS + r'''
scope.handlers['page.eval']({js:'changeThenThrow()',tabId:7}).then(()=>{
  throw new Error('expected rejection');
},error=>console.log(JSON.stringify({error:error.message,evaluations,executed})));
''')
    assert result == {"error": "fixture script failed", "evaluations": 1, "executed": 0}


def test_navigation_timeout_is_a_failure():
    result = javascript(WORKER_HARNESS + r'''
scope.chrome.tabs.get=async id=>({id,status:'loading'});
scope.waitForLoad(7,5).then(()=>{throw new Error('expected rejection')},
  error=>console.log(JSON.stringify({error:error.message})));
''')
    assert "timeout" in result["error"]


def test_signed_origin_binding_rejects_navigation_between_policy_and_execution():
    result = javascript(WORKER_HARNESS + r'''
scope.handlers['page.eval']({js:'document.title',tabId:7,
  expectedTabId:7,expectedOrigin:'https://authorized.test'}).then(()=>{
    throw new Error('expected rejection');
  },error=>console.log(JSON.stringify({error:error.message,evaluations})));
''')
    assert "context changed" in result["error"]
    assert result["evaluations"] == 0


def test_manual_authentication_console_events_are_not_replayed_after_handback():
    result = javascript(WORKER_HARNESS + r'''
(async()=>{
  const log=value=>debuggerEvent({tabId:7},'Runtime.consoleAPICalled',
    {args:[{value}],timestamp:1,type:'log'});
  log('before takeover');
  await scope.handlers['control.user']({held:true});
  log('plain password typed by human');
  await scope.handlers['control.user']({held:false});
  console.log(JSON.stringify(await scope.handlers['console.read']({tabId:7})));
})();
''')
    assert result["entries"] == []


def test_connection_cancellation_stops_delayed_events_and_releases_held_input():
    result = javascript(WORKER_HARNESS + r'''
(async()=>{
  let typed=false;
  const responses=[];
  const socket={send:raw=>responses.push(JSON.parse(raw))};
  scope.handlers['input.sequence']=async p=>{
    p.__command.record(7,{method:'Input.dispatchMouseEvent',params:{type:'mousePressed',button:'left',x:40,y:50}});
    await p.__command.sleep(1000);
    typed=true;
    return {dispatched:2};
  };
  const action=scope.onCommand(socket,JSON.stringify({id:'original',method:'input.sequence',params:{tabId:7}}));
  await new Promise(resolve=>setTimeout(resolve,5));
  await scope.onCommand(socket,JSON.stringify({id:'cancel',method:'control.cancel',params:{}}));
  await action;
  console.log(JSON.stringify({typed,responses,released:protocol.some(command=>
    command.method==='Input.dispatchMouseEvent'&&command.params.type==='mouseReleased')}));
})();
''')
    assert result["typed"] is False
    assert result["released"] is True
    assert next(response for response in result["responses"] if response["id"] == "cancel")["result"]["quiescent"] is True
    assert "canceled" in next(response for response in result["responses"] if response["id"] == "original")["error"]["message"]


def test_user_takeover_cancels_all_engine_connections_before_acknowledging():
    result = javascript(WORKER_HARNESS + r'''
(async()=>{
  let typed=0;
  const responses=[];
  const first={send:raw=>responses.push(JSON.parse(raw))};
  const second={send:raw=>responses.push(JSON.parse(raw))};
  const human={send:raw=>responses.push(JSON.parse(raw))};
  scope.handlers['input.sequence']=async p=>{
    await p.__command.sleep(1000); typed++; return {dispatched:1};
  };
  const pending=[first,second].map((socket,index)=>scope.onCommand(socket,JSON.stringify(
    {id:'pending'+index,method:'input.sequence',params:{tabId:7}})));
  await new Promise(resolve=>setTimeout(resolve,5));
  await scope.onCommand(human,JSON.stringify({id:'takeover',method:'control.user',params:{held:true}}));
  await Promise.all(pending);
  await scope.onCommand(first,JSON.stringify({id:'late',method:'input.sequence',
    params:{tabId:7,expectedTabId:7,expectedOrigin:'https://fixture.test'}}));
  console.log(JSON.stringify({typed,responses}));
})();
''')
    assert result["typed"] == 0
    assert next(response for response in result["responses"] if response["id"] == "takeover")["result"]["quiescent"] is True
    assert "user_control" in next(response for response in result["responses"] if response["id"] == "late")["error"]["message"]


def test_managed_cdp_cannot_bypass_upload_or_expose_credentials(monkeypatch):
    monkeypatch.setattr(managed_browser, "enabled", lambda: True)
    for method in ("DOM.setFileInputFiles", "Network.getAllCookies", "Storage.getCookies",
                   "Page.getNavigationHistory", "Page.navigateToHistoryEntry", "Page.navigate",
                   "Browser.getBrowserCommandLine", "Target.createTarget", "Fetch.enable"):
        with pytest.raises(PermissionError):
            tools_browser.validate_cdp_method(method)
    tools_browser.validate_cdp_method("Page.captureScreenshot")


def test_upload_roots_resolve_symlinks_and_exclude_private_profile(monkeypatch, tmp_path):
    downloads = tmp_path / "downloads"
    downloads.mkdir()
    profile = tmp_path / "profile"
    profile.mkdir()
    private = profile / "Cookies"
    private.write_text("private")
    regular = downloads / "report.txt"
    regular.write_text("report")
    (downloads / "escape").symlink_to(private)
    monkeypatch.setenv("JARVIS_DESKTOP_DOWNLOADS_DIR", str(downloads))
    monkeypatch.delenv("JARVIS_DESKTOP_SCRATCH_DIR", raising=False)
    monkeypatch.delenv("JARVIS_DESKTOP_WORKSPACE_ROOTS", raising=False)
    assert tools_browser.upload_files([str(regular)]) == [str(regular)]
    for path in (private, downloads / "escape"):
        with pytest.raises(PermissionError):
            tools_browser.upload_files([str(path)])


def test_upload_snapshots_bytes_and_refuses_post_check_symlink_replacement(monkeypatch, tmp_path):
    downloads = tmp_path / "downloads"
    downloads.mkdir()
    candidate = downloads / "report.txt"
    candidate.write_text("authorized bytes")
    private = tmp_path / "profile-cookie"
    private.write_text("private bytes")
    monkeypatch.setenv("JARVIS_DESKTOP_DOWNLOADS_DIR", str(downloads))
    monkeypatch.delenv("JARVIS_DESKTOP_SCRATCH_DIR", raising=False)
    monkeypatch.delenv("JARVIS_DESKTOP_WORKSPACE_ROOTS", raising=False)
    payload = tools_browser.upload_payload([str(candidate)])
    candidate.write_text("changed later")
    assert base64.b64decode(payload[0]["base64"]) == b"authorized bytes"
    assert payload[0]["name"] == "report.txt"
    original = os.open

    def swapping_open(path, flags, **kwargs):
        if path == "report.txt":
            candidate.unlink()
            candidate.symlink_to(private)
        return original(path, flags, **kwargs)

    monkeypatch.setattr(os, "open", swapping_open)
    with pytest.raises(OSError):
        tools_browser.upload_payload([str(candidate)])


def test_upload_snapshots_bound_total_memory(monkeypatch, tmp_path):
    candidate = tmp_path / "large.bin"
    with candidate.open("wb") as file:
        file.truncate(16 * 1024 * 1024 + 1)
    monkeypatch.setenv("JARVIS_DESKTOP_DOWNLOADS_DIR", str(tmp_path))
    monkeypatch.delenv("JARVIS_DESKTOP_SCRATCH_DIR", raising=False)
    monkeypatch.delenv("JARVIS_DESKTOP_WORKSPACE_ROOTS", raising=False)
    with pytest.raises(ValueError, match="16 MiB"):
        tools_browser.upload_payload([str(candidate)])


def test_download_paths_and_missing_results_fail_truthfully():
    for path in ("/tmp/escape", "../escape", "folder/../../escape", "bad\\path", ""):
        with pytest.raises(ValueError):
            tools_browser.download_arguments("https://fixture.test/file", path)
    assert tools_browser.download_arguments("https://fixture.test/file", "reports/safe.txt")["filename"] == "reports/safe.txt"
    with pytest.raises(RuntimeError, match="no result"):
        tools_browser._j(None)
    with pytest.raises(RuntimeError, match="stale"):
        tools_browser._j({"error": "stale"})


def test_personal_upload_fails_closed_without_linux_descriptor_gateway(monkeypatch):
    monkeypatch.setattr(tools_browser.sys, "platform", "win32")
    with pytest.raises(PermissionError, match="isolated Linux desktop file gateway"):
        tools_browser.upload_payload(["C:/Users/test/report.txt"])


def test_oauth_callback_credentials_are_withheld_from_browser_outputs():
    output = tools_browser._j({"url": "https://fixture.test/callback?code=private-code&state=private-state&view=report",
                               "text": "URL: https://fixture.test/?SAMLResponse=private-assertion"})
    assert not any(value in output for value in ("private-code", "private-state", "private-assertion"))
    assert "view=report" in output


def test_isolated_chromium_uses_egress_broker_and_keeps_its_sandbox(monkeypatch, tmp_path):
    monkeypatch.setenv("CINDRO_ISOLATED_DESKTOP", "1")
    monkeypatch.setenv("JARVIS_DESKTOP_PROFILE_DIR", str(tmp_path / "profile"))
    monkeypatch.delenv("JARVIS_DESKTOP_DOWNLOADS_DIR", raising=False)
    flags = apps._managed_chromium_flags()
    assert "--proxy-server=http://127.0.0.1:3128" in flags
    assert "--disable-setuid-sandbox" in flags
    assert not any(flag in {"--no-sandbox", "--disable-namespace-sandbox", "--disable-seccomp-filter-sandbox",
                            "--no-zygote-sandbox"} for flag in flags)


def test_physical_browser_retains_its_default_sandbox_selection(monkeypatch, tmp_path):
    monkeypatch.delenv("CINDRO_ISOLATED_DESKTOP", raising=False)
    monkeypatch.setenv("JARVIS_DESKTOP_PROFILE_DIR", str(tmp_path / "profile"))
    monkeypatch.delenv("JARVIS_DESKTOP_DOWNLOADS_DIR", raising=False)
    assert "--disable-setuid-sandbox" not in apps._managed_chromium_flags()


def test_transfer_tools_are_discovered_only_for_managed_personal_browsers(monkeypatch):
    for managed, count in ((False, 36), (True, 39)):
        monkeypatch.setattr(managed_browser, "enabled", lambda: managed)
        mcp = FastMCP("personal-browser-catalog")
        tools_browser.register(mcp)
        assert len(mcp._tool_manager._tools) == count
        assert ("browser_upload" in mcp._tool_manager._tools) is managed


@pytest.mark.anyio
async def test_native_context_does_not_start_browser_when_terminal_is_focused(monkeypatch):
    monkeypatch.setattr(tools_browser, "_native_window_context", lambda *_: ({"id": "sway:7", "app": "foot", "rect": {}, "pointer_unknown": False}, None))

    async def forbidden(*_, **__):
        raise AssertionError("Native terminal observation must not start Chromium")

    monkeypatch.setattr(tools_browser.bridge, "send_command", forbidden)
    result = await tools_browser.browser_context(None, "key_press", {"combo": "Return"})
    assert result["origin"] == "" and result["target"]["unknown"] is True
    assert len(result["target_fingerprint"]) == 64


@pytest.mark.anyio
async def test_native_click_into_unfocused_browser_does_not_inherit_another_windows_target(monkeypatch):
    monkeypatch.setattr(tools_browser, "_native_window_context", lambda *_: (
        {"id": "sway:other", "app": "chromium", "rect": {}, "active": False, "pointer_unknown": False},
        {"x": 100, "y": 200, "desktop": True}))

    async def forbidden(*_, **__):
        raise AssertionError("The focused browser tab cannot describe an unfocused window's control")

    monkeypatch.setattr(tools_browser.bridge, "send_command", forbidden)
    result = await tools_browser.browser_context(None, "mouse_click", {"x": 100, "y": 200})
    assert result["tab_id"] is None and result["target"]["unknown"] is True


@pytest.mark.anyio
async def test_native_execution_rejects_changed_focused_application(monkeypatch):
    from computer_use_mcp import desktop_authorization
    monkeypatch.setattr(desktop_authorization, "browser_context", lambda: {"target_fingerprint": "old-target"})
    monkeypatch.setattr(tools_browser, "_native_window_context", lambda *_: ({"id": "sway:new", "app": "foot", "rect": {}, "pointer_unknown": False}, None))
    with pytest.raises(PermissionError, match="focused application"):
        await tools_browser.validate_execution_context("key_press", {"combo": "Return"})
