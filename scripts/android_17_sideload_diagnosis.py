import os
import re
import subprocess
import time
import xml.etree.ElementTree as ET
from pathlib import Path


PACKAGE = "com.cindro.app.debug"


def adb(*args, check=True):
    return subprocess.run(
        ["adb", *args], check=check, capture_output=True,
        text=True, timeout=45,
    ).stdout.strip()


def snapshot():
    adb("shell", "rm", "-f", "/sdcard/ui.xml")
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml", check=False)
    xml = adb("exec-out", "cat", "/sdcard/ui.xml", check=False)
    return ET.fromstring(xml).iter("node") if xml else ()


def log_screen(apk, phase):
    nodes = list(snapshot())
    print(phase, [(n.get("package"), n.get("text"), n.get("content-desc")) for n in nodes
                  if n.get("text") or n.get("content-desc")])
    logs = adb("logcat", "-d", "-v", "brief")
    Path(f"install-diagnostics/{apk}-{phase}-logcat.txt").write_text(logs)
    for line in logs.splitlines():
        if re.search(r"PackageInstaller|InstallStart|InstallStaging|INSTALL_FAILED", line):
            print(line[:350])


def wait_for(*labels, attempts=6):
    label_by_case = {label.casefold(): label for label in labels}
    for _ in range(attempts):
        for node in snapshot():
            for value in (node.get("text", ""), node.get("content-desc", "")):
                if value.casefold() in label_by_case:
                    left, top, right, bottom = map(int, re.findall(r"\d+", node.get("bounds", "")))
                    return label_by_case[value.casefold()], ((left + right) // 2, (top + bottom) // 2)
        time.sleep(1)
    return None


def tap(point):
    adb("shell", "input", "tap", *map(str, point))


def diagnose(apk):
    adb("uninstall", PACKAGE, check=False)
    for _ in range(10):
        if "ready" in adb("shell", "mkdir -p /sdcard/Download && echo ready", check=False):
            break
        time.sleep(2)
    adb("push", f"downloaded-apks/{apk}", f"/sdcard/Download/{apk}")
    downloads = "android.intent.action.VIEW_DOWNLOADS"
    resolved = adb("shell", "cmd", "package", "resolve-activity", "--brief", "-a", downloads)
    component = resolved.splitlines()[-1]
    if "/" not in component:
        return "Downloads activity unavailable"
    source = component.split("/")[0]
    adb("shell", "cmd", "appops", "set", source, "REQUEST_INSTALL_PACKAGES", "allow")
    adb("logcat", "-c")
    adb("shell", "am", "start", "-W", "-a", downloads)
    apk_row = wait_for(apk)
    if not apk_row:
        log_screen(apk, "download-list")
        return "APK row unavailable in Downloads"
    tap(apk_row[1])
    confirmation = wait_for("Install", "Continue")
    if not confirmation:
        log_screen(apk, "missing-confirmation")
        return "Install confirmation unavailable in Downloads"
    print(f"{apk} first package installer action: {confirmation[0]}")
    tap(confirmation[1])
    for attempt in range(30):
        if adb("shell", "pm", "path", PACKAGE, check=False).startswith("package:"):
            return "Installed with file-manager confirmation"
        if confirmation[0] == "Continue" and attempt < 8:
            install = wait_for("Install", attempts=1)
            if install:
                print(f"{apk} confirmed Install after Continue")
                tap(install[1])
                confirmation = install
        time.sleep(1)
    labels = [n.get("text") for n in snapshot() if n.get("text")]
    log_screen(apk, "after-confirming-install")
    if any("not installed" in label.lower() for label in labels):
        return "Package installer displayed App not installed"
    return "Package did not appear after confirming Install"


for path in sorted(Path("downloaded-apks").glob("*.apk")):
    try:
        outcome = diagnose(path.name)
    except (ET.ParseError, subprocess.SubprocessError, IndexError, ValueError) as exc:
        print(f"UI diagnostic error: {exc}")
        if isinstance(exc, subprocess.CalledProcessError):
            print("ADB error:", exc.stderr)
        outcome = "Could not operate the file-manager install flow"
    print(f"::notice title=File manager clean install {path.name}::{outcome}")
    with open(os.environ["GITHUB_OUTPUT"], "a") as step_output:
        print(f"downloads_{path.stem.split('.')[-1]}={outcome}", file=step_output)
