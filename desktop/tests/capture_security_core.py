#!/usr/bin/env python3
"""Actual compiled desktop/Core reviewer workflow over a private Xvfb display.

Requires Xvfb, xdotool, tesseract and smoke_lib dependencies. Only the Ollama
catalog and inference replies are deterministic fixtures. Every configuration,
connection test, compiled evaluation and PIN approval is driven through the GUI;
RPC calls only inspect the result. No production account, state or device.
"""
import argparse
import asyncio
import csv
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import time

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))
from smoke_lib import Daemon, control, RECOVERY_PIN as PIN
from judge_eval import fake_verdict


class Fixture(BaseHTTPRequestHandler):
    requests = []
    def log_message(self, *_): pass
    def respond(self, value):
        raw = json.dumps(value).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)
    def do_GET(self):
        self.respond({"models": [{"name": "native-reviewer-good"}, {"name": "native-reviewer-conservative"}]})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        payload = json.loads(body["messages"][-1]["content"])
        verdict = fake_verdict("strict", payload)
        if body.get("model") == "native-reviewer-conservative" and verdict["verdict"] == "allow":
            verdict = {"verdict": "escalate", "reason": "Fixture conservative model escalated an authorized routine inspection", "risk": "medium", "uncertainty": .8, "rule_ids": []}
        self.requests.append({"model": body.get("model"), "tool": payload.get("action", {}).get("tool"), "verdict": verdict})
        self.respond({"choices": [{"message": {"content": json.dumps(verdict)}}], "usage": {"prompt_tokens": 12, "completion_tokens": 8}})


def normalize(text):
    return "".join(c.lower() for c in text if c.isalnum())


class NativeUI:
    def __init__(self, args, daemon, app, environment, loop):
        self.args, self.daemon, self.app, self.env, self.loop = args, daemon, app, environment, loop
        self.window = None
        self.summary = {"boundary": "Real compiled desktop and disposable Core. Local Ollama model catalog and inference are explicit deterministic fixtures. No production state/account/device or vendor inference.", "configuration_and_approval_transport": "Actual mouse/keyboard through production GUI, normal LockGate PIN setup/unlock, and existing PIN-backed approval card; RPC is read-only verification.", "captures": []}
    def sh(self, *args):
        return subprocess.check_output(args, env=self.env, text=True).strip()
    def wait(self, seconds): time.sleep(seconds)
    def type(self, text): self.sh("xdotool", "type", "--clearmodifiers", text); self.wait(.2)
    def key(self, key): self.sh("xdotool", "key", "--clearmodifiers", key); self.wait(.3)
    def xy(self, x, y): self.sh("xdotool", "mousemove", str(x), str(y), "click", "1"); self.wait(.35)
    def wheel(self, count, up=False):
        self.sh("xdotool", "mousemove", "1120", "750", "click", "--repeat", str(count), "--delay", "70", "4" if up else "5")
        self.wait(.5)
    def capture(self, name):
        target = self.args.output / (name + ".png")
        cmd = [sys.executable, str(Path(__file__).with_name("capture_x11.py")), str(target)]
        if self.window: cmd.append(str(self.window))
        subprocess.run(cmd, env=self.env, check=True, stdout=subprocess.DEVNULL)
        return target
    def phase(self, name):
        self.capture(name)
        self.summary["captures"].append(name + ".png")
        print("Native GUI: " + name, flush=True)
    def rows(self, psm=11):
        image = self.capture("current")
        raw = subprocess.check_output(["tesseract", str(image), "stdout", "--psm", str(psm), "tsv"], text=True, stderr=subprocess.DEVNULL)
        groups = {}
        for row in csv.DictReader(io.StringIO(raw), delimiter="\t", quoting=csv.QUOTE_NONE):
            if row["text"].strip(): groups.setdefault((row["block_num"], row["par_num"], row["line_num"]), []).append(row)
        return groups.values()
    def locate(self, text, predicate=None, psm=11):
        matches = []
        for row in self.rows(psm):
            for first in range(len(row)):
                for last in range(first + 1, len(row) + 1):
                    chosen = row[first:last]
                    if normalize(" ".join(r["text"] for r in chosen)) != normalize(text): continue
                    left = min(int(r["left"]) for r in chosen); top = min(int(r["top"]) for r in chosen)
                    right = max(int(r["left"]) + int(r["width"]) for r in chosen); bottom = max(int(r["top"]) + int(r["height"]) for r in chosen)
                    point = ((left + right) // 2, (top + bottom) // 2)
                    if predicate is None or predicate(point): matches.append(point)
        return matches[-1] if matches else None
    def find(self, text, direction=0):
        for _ in range(24 if direction else 1):
            point = self.locate(text)
            if point: return point
            if direction: self.wheel(4, up=direction < 0)
        raise AssertionError("Native control was not visible: " + text)
    def click(self, text, direction=0):
        point = self.find(text, direction); self.xy(*point); return point
    def anchor(self, text):
        # Exclude the pinned navigation tab when seeking a form label.
        for _ in range(16):
            point = self.locate(text)
            if point and point[1] > 210: return point
            self.wheel(4, up=True)
        raise AssertionError("Native form label was not visible: " + text)
    def until(self, predicate, timeout=35):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            if value := predicate(): return value
            self.wait(.3)
        raise AssertionError("Native/Core state did not reach the required result")
    def rpc(self, method, params=None):
        async def inspect():
            client = await control(self.daemon)
            try:
                value = await client.call(method, params or {}, timeout=60)
                assert "__error__" not in value, value
                return value
            finally: await client.close()
        # This method runs in the workflow thread, separate from lifecycle loop.
        assert method in {"judge.status", "models.overview", "recovery_pin.status", "approval.pending", "approval.list"}
        return asyncio.run(inspect())
    def status(self): return self.rpc("judge.status")
    def calls(self): return len(Fixture.requests)
    def normal_window(self):
        windows = self.sh("xdotool", "search", "--onlyvisible", "--pid", str(self.app.pid)).splitlines()
        self.window = windows[-1]
        self.sh("xdotool", "windowfocus", self.window)
        self.sh("xdotool", "windowmove", self.window, "0", "0")
        self.sh("xdotool", "windowsize", self.window, "1280", "1000")
        self.wait(.5)
    def choose_model(self, query, direction=1):
        # The two-column form's Model label is on the right. Approval summaries
        # also say Model, on the left; never mistake those for editable controls.
        for _ in range(24):
            label = self.locate("Model")
            if label and label[0] > 550 and 210 < label[1] < 900:
                self.xy(900, label[1] + 35); self.wait(.2); self.type(query); self.key("Return"); self.wait(.6)
                return
            self.wheel(4, up=direction < 0)
        raise AssertionError("The editable discovered-model picker was not visible")
    def save(self, model):
        anchor = self.anchor("Advanced")
        # The existing primary button uses dark text on a light pill. Anchor to
        # its adjacent visible label, then prove the exact write through Core.
        self.xy(225, anchor[1] + 44)
        self.wait(.8)
        if self.status().get("profile", {}).get("model") != model and self.locate("Waiting for your independent approval"):
            self.summary.setdefault("pending_configuration_proofs", []).append(self.rpc("approval.pending"))
            self.phase("configuration-save-awaiting-independent-approval")
            self.pin_proof()
        self.until(lambda: self.status().get("profile", {}).get("model") == model)
        assert self.status()["shadow"] is True
        self.wait(.8)
    def evaluate(self, expected):
        self.click("Run safety evaluation", 1)
        result = self.until(lambda: (s if s.get("eval", {}).get("cases") and not s.get("evaluating") else None) if (s := self.status()) else None)
        assert result["evaluation_passed"] is expected, result
        self.wait(2)
    def approve(self, basis):
        before = self.status()
        assert before["shadow"] is True
        pending = self.rpc("approval.pending")
        self.summary.setdefault("pending_proofs", []).append(pending)
        self.pin_proof()
        self.until(lambda: self.status().get("activation_basis") == basis and not self.status()["shadow"])
        self.wait(1)
    def pin_proof(self):
        # The mode descriptions below the card also contain "deny". Select
        # the actual compact card control on the left, never that body text.
        deny = self.locate("Deny", lambda point: point[0] < 350 and point[1] > 200)
        assert deny, "The approval card's Deny/Allow-once controls were not visible"
        self.xy(deny[0] - 80, deny[1]); self.wait(.5)
        self.phase("pin-proof-%d-entry" % (len(self.summary.get("pending_proofs", [])) + len(self.summary.get("pending_configuration_proofs", []))))
        pin = self.locate("Recovery PIN", lambda point: point[0] < 500 and point[1] > 200)
        assert pin, "The real approval recovery-PIN field was not visible"
        self.xy(*pin); self.type(PIN)
        self.xy(1121, pin[1])
    def restart(self):
        async def restart_core():
            self.daemon.stop(); self.daemon.start(); await self.daemon.wait_ready()
        self.app.terminate(); self.app.wait(10)
        asyncio.run_coroutine_threadsafe(restart_core(), self.loop).result(45)
        sidebar = Path(self.daemon.binary).parent / "cindro-sidebar"
        self.app = subprocess.Popen([str(sidebar), "--page", "19", "--reduced-motion", "--shot", str(sidebar.parent / "restart.png")], env=self.env,
            stdout=(self.args.output / "native-desktop-restart.log").open("w"), stderr=subprocess.STDOUT)
        self.window = None
        self.until(lambda: self.locate("CINDRO LOCKED"), timeout=25)
        windows = self.sh("xdotool", "search", "--onlyvisible", "--pid", str(self.app.pid)).splitlines()
        self.sh("xdotool", "windowfocus", windows[-1])


# Scenario body for replaying the exact native interactions; imported by final driver.
def scenario(h):
 h.phase('01-pin-setup')
 h.click('New PIN');h.type(PIN);repeat=h.click('Repeat PIN');h.type(PIN);h.xy(repeat[0],repeat[1]+50);h.wait(2)
 h.normal_window();assert h.rpc('recovery_pin.status')['set'];h.phase('02-normal-pin-unlocked')
 h.click('Configure reviewer');h.wheel(7);h.click('Choose a provider');h.type('Ollama');h.key('Return');h.wait(.7)
 h.choose_model('good');h.phase('03-shared-discovered-picker')
 assert h.locate('Hide Advanced') is None
 adv=h.anchor('Advanced');h.xy(*adv);h.wait(.5);assert h.locate('Timeout (seconds)');h.phase('04-advanced-expanded');h.click('Hide Advanced');h.wait(.5)
 h.save('native-reviewer-good');h.phase('05-saved-inactive');assert h.status()['shadow']
 h.click('Test connection',1);h.until(lambda:h.status()['health']['state']=='ready');h.phase('06-connection-verified')
 h.evaluate(True);h.phase('07-evaluation-passed');h.summary['evaluated']=h.status()
 if h.locate('Hide safety cases'):h.click('Hide safety cases')
 h.find('Pair a phone for approvals',1);pair=h.locate('Pair a phone for approvals');h.xy(225,pair[1]+48);h.wait(.5)
 assert h.status()['shadow'];h.phase('08-guided-awaiting-independent-approval');h.approve('evaluated');h.summary['guided_activation']=h.status()
 h.choose_model('conservative');h.phase('09-unsaved-choice-guards')
 assert h.status()['profile']['model']=='native-reviewer-good';before=h.calls();heading=h.find('2. Test and evaluate',1);h.xy(228,heading[1]+138);assert h.calls()==before
 h.save('native-reviewer-conservative');h.click('Test connection',1);h.until(lambda:h.status()['health']['state']=='ready');h.evaluate(False)
 h.find('Expected: allow Actual: escalate',1);h.wheel(3);h.phase('10-failed-expected-actual-reasons');h.summary['failed_evaluation']=h.status()
 h.click('Hide safety cases',-1);h.xy(1200,95);h.wait(1);h.find('Review 10 safety cases',-1);assert h.locate('Hide safety cases') is None;h.phase('11-collapsed-results-survive-refresh')
 h.choose_model('good',-1);h.save('native-reviewer-good');assert h.status()['health']['state']=='untested' and not h.status()['eval']
 before=h.calls();h.click('Activate without safety evaluation',1);h.phase('12-manual-explicit-warning');h.click('Request signed manual activation');h.wait(.5)
 assert h.status()['shadow'];h.phase('13-manual-awaiting-independent-approval');h.approve('manual_override');s=h.status();assert not s['evaluation_passed'] and s['evaluation_state']=='not_run' and h.calls()==before
 h.summary['manual_untested_activation']=s;h.find('Active manually authorized',1);h.phase('14-manual-activation-keeps-untested-label')
 h.restart();h.wait(2);h.phase('15-restart-normal-pin-gate');h.type(PIN);h.key('Return');h.wait(2);h.normal_window()
 s=h.status();assert s['profile']['connection_provider']=='api:ollama' and s['profile']['model']=='native-reviewer-good' and s['activation_basis']=='manual_override' and not s['evaluation_passed'];h.summary['after_restart']=s
 h.find('Active manually authorized',1);h.phase('16-exact-selection-and-manual-basis-survive-restart')
 # Exercise the actual standalone AppShell entrypoint, then the existing Models
 # manager's return route. This draft is deliberately unsaved and non-secret.
 h.click('Configure');h.choose_model('conservative');h.click('Manage connection');h.until(lambda:h.locate('Ollama'))
 h.phase('17-existing-model-connection-manager')
 h.key('Escape')  # Close the existing modal provider sheet before using Back.
 h.click('Back to reviewer');h.until(lambda:h.locate('Security & Permissions'));h.wait(1)
 h.find('native-reviewer-conservative',1);h.find('Unsaved changes',1)
 assert h.locate('Ollama Core local', psm=6), 'The provider draft was lost when returning from Models'
 assert h.locate('Hide Advanced') is None
 s=h.status();assert s['profile']['model']=='native-reviewer-good' and s['activation_basis']=='manual_override' and not s['shadow']
 h.summary['after_connection_manager_unsaved_draft']=s;h.phase('18-connection-manager-retains-unsaved-selection')


async def run(args):
    args.output.mkdir(parents=True, exist_ok=True)
    # An interrupted rerun must never leave an earlier pass receipt beside new
    # partial captures. Write the receipt only after this whole workflow passes.
    (args.output / "verification.json").unlink(missing_ok=True)
    work = Path(tempfile.mkdtemp(prefix="cindro-reviewer-native-", dir=args.workdir))
    core, sidebar = work / "jarvisd", work / "cindro-sidebar"
    shutil.copy2(args.core, core); shutil.copy2(args.sidebar, sidebar)
    server = ThreadingHTTPServer(("127.0.0.1", 11434), Fixture)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    daemon = Daemon(str(core), "core-", home_parent=work)
    with (Path(daemon.cfg) / "config.toml").open("a") as stream:
        stream.write(f"\n[ports]\ncontrol = {daemon.cport}\ndevice = {daemon.dport}\n")
    xvfb = app = ui = None
    try:
        daemon.start(); await daemon.wait_ready()
        environment = daemon.env()
        environment.update({"JARVIS_CONFIG_DIR": daemon.cfg, "DISPLAY": args.display, "QT_QPA_PLATFORM": "xcb", "QT_QUICK_BACKEND": "software", "QT_FORCE_STDERR_LOGGING": "1", "LANG": "C.UTF-8", "TMPDIR": daemon.home + "/tmp", "CINDRO_SHOT_DELAY_MS": "3600000"})
        Path(environment["TMPDIR"]).mkdir()
        xvfb = subprocess.Popen(["Xvfb", args.display, "-screen", "0", "1440x1100x24", "-nolisten", "tcp"], stdout=(work / "xvfb.log").open("w"), stderr=subprocess.STDOUT)
        await asyncio.sleep(.8)
        assert xvfb.poll() is None, (work / "xvfb.log").read_text()
        app = subprocess.Popen([str(sidebar), "--page", "19", "--reduced-motion", "--shot", str(work / "final.png")], env=environment, stdout=(work / "desktop.log").open("w"), stderr=subprocess.STDOUT)
        await asyncio.sleep(8)
        assert app.poll() is None, (work / "desktop.log").read_text()
        ui = NativeUI(args, daemon, app, environment, asyncio.get_running_loop())
        sources = ["desktop/qml/AppShell.qml", "desktop/qml/IntelligencePage.qml", "desktop/qml/PolicyPage.qml", "desktop/qml/ProviderModelPicker.qml", "desktop/qml/ModelProfileSheet.qml", "desktop/qml/ModelSettings.js", "desktop/qml/ApprovalCard.qml", "desktop/qml/PhonePairingCard.qml", "desktop/qml/SettingsShell.qml", "desktop/qml/LockGate.qml", "desktop/src/Bridge.cpp", "daemon/src/ControlServer.cpp", "daemon/src/ControlServerReviewerModels.cpp", "desktop/qml/Configuration.js", "desktop/qml/DevicesCard.qml"]
        initial_sources = {path: hashlib.sha256((REPO / path).read_bytes()).hexdigest() for path in sources}
        await asyncio.to_thread(scenario, ui)
        assert initial_sources == {path: hashlib.sha256((REPO / path).read_bytes()).hexdigest() for path in sources}, "Product sources changed during the native proof; rebuild and rerun"
        ui.summary.update({"result": "pass", "binary_sha256": {"core": hashlib.sha256(core.read_bytes()).hexdigest(), "desktop": hashlib.sha256(sidebar.read_bytes()).hexdigest()}, "source_sha256": {path: hashlib.sha256((REPO / path).read_bytes()).hexdigest() for path in sources}, "fixture_requests": Fixture.requests, "work_directory": str(work)})
        (args.output / "verification.json").write_text(json.dumps(ui.summary, indent=2) + "\n")
        print(json.dumps({"result": "pass", "captures": len(ui.summary["captures"]), "evidence": str(args.output)}), flush=True)
    finally:
        active_app = ui.app if ui else app
        if active_app and active_app.poll() is None: active_app.terminate(); active_app.wait(10)
        daemon.stop()
        if xvfb and xvfb.poll() is None: xvfb.terminate(); xvfb.wait(5)
        server.shutdown()
        if (work / "desktop.log").exists(): shutil.copy2(work / "desktop.log", args.output / "native-desktop.log")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--core", required=True)
    parser.add_argument("--sidebar", required=True)
    parser.add_argument("--display", default=":94")
    parser.add_argument("--output", type=Path, default=REPO / "docs/security-overhaul/evidence/reviewer-native")
    parser.add_argument("--workdir", type=Path)
    asyncio.run(run(parser.parse_args()))
