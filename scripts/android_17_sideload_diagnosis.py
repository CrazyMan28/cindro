import os
import re
import subprocess
import time
import xml.etree.ElementTree as ET


PACKAGE = "com.cindro.app.debug"
APK = "Cindro-0.12.165.apk"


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


def wait_for(label, attempts=8):
    for _ in range(attempts):
        for node in snapshot():
            if label not in (node.get("text"), node.get("content-desc")):
                continue
            left, top, right, bottom = map(int, re.findall(r"\d+", node.get("bounds", "")))
            return (left + right) // 2, (top + bottom) // 2
        time.sleep(1)
    return None


def tap(point):
    adb("shell", "input", "tap", *map(str, point))


def diagnose():
    adb("uninstall", PACKAGE, check=False)
    adb("push", f"downloaded-apks/{APK}", f"/sdcard/Download/{APK}")
    downloads = "android.intent.action.VIEW_DOWNLOADS"
    resolved = adb("shell", "cmd", "package", "resolve-activity", "--brief", "-a", downloads)
    component = resolved.splitlines()[-1]
    if "/" not in component:
        return "Downloads activity unavailable"
    source = component.split("/")[0]
    adb("shell", "cmd", "appops", "set", source, "REQUEST_INSTALL_PACKAGES", "allow")
    adb("logcat", "-c")
    adb("shell", "am", "start", "-W", "-a", downloads)
    apk_row = wait_for(APK)
    if not apk_row:
        return "APK row unavailable in Downloads"
    tap(apk_row)
    install = wait_for("Install")
    if not install:
        return "Install confirmation unavailable in Downloads"
    tap(install)
    for _ in range(40):
        if adb("shell", "pm", "path", PACKAGE, check=False).startswith("package:"):
            return "Installed with file-manager confirmation"
        time.sleep(1)
    labels = [n.get("text") for n in snapshot() if n.get("text")]
    print("Installer labels:", labels)
    with open("install-diagnostics/file-manager-logcat.txt", "w") as log:
        log.write(adb("logcat", "-d", "-v", "brief"))
    if any("not installed" in label.lower() for label in labels):
        return "Package installer displayed App not installed"
    return "Package did not appear after confirming Install"


try:
    outcome = diagnose()
except (ET.ParseError, subprocess.SubprocessError, IndexError, ValueError) as exc:
    print(f"UI diagnostic error: {exc}")
    outcome = "Could not operate the file-manager install flow"
print(f"::notice title=File manager clean install {APK}::{outcome}")
with open(os.environ["GITHUB_OUTPUT"], "a") as step_output:
    print(f"downloads={outcome}", file=step_output)
