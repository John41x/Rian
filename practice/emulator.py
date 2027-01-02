"""Working a running emulator through adb: its GPS, and the app's own buttons."""

import os
import re
import shutil
import subprocess
import time
import xml.etree.ElementTree as ET
from pathlib import Path

APP = "com.rian.rescuer"
SDK = Path(os.environ.get("ANDROID_HOME") or Path.home() / "Library/Android/sdk")
ADB = shutil.which("adb") or str(SDK / "platform-tools/adb")


def run(*args: str, serial: str | None = None) -> str:
    on = ["-s", serial] if serial else []
    return subprocess.run([ADB, *on, *args], capture_output=True, text=True, timeout=90,
                          check=True).stdout


def with_app() -> list[str]:
    """The running emulators that have Rian installed."""
    serials = re.findall(r"^(emulator-\d+)\tdevice$", run("devices"), re.M)
    return [s for s in serials if APP in run("shell", "pm", "list", "packages", APP, serial=s)]


class Emulator:
    def __init__(self, serial: str, stopping):
        self.serial, self.stopping = serial, stopping

    def adb(self, *args: str) -> str:
        return run(*args, serial=self.serial)

    def fix(self, point: tuple) -> None:
        self.adb("emu", "geo", "fix", f"{point[0]:.6f}", f"{point[1]:.6f}", "1300")

    def open_fresh(self) -> None:
        self.adb("shell", "pm", "clear", APP)
        self.adb("shell", "am", "start", "-n", f"{APP}/.MainActivity")

    def screen(self) -> list[tuple[str, str, tuple]]:
        """What is on screen: (text, content description, middle) of each thing."""
        xml = self.adb("shell", "rm -f /sdcard/rian.xml; uiautomator dump /sdcard/rian.xml "
                       ">/dev/null 2>&1; cat /sdcard/rian.xml 2>/dev/null; true")
        if not xml.startswith("<?xml"):
            return []  # the screen was still moving
        shown = []
        for node in ET.fromstring(xml).iter("node"):
            package = node.get("package", "")
            if package in (APP, "android") or "permissioncontroller" in package:
                x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
                shown.append((node.get("text"), node.get("content-desc"),
                              ((x1 + x2) // 2, (y1 + y2) // 2)))
        return shown

    def wait(self, label: str, seconds: float = 90) -> list:
        """The screen once something on it says exactly `label`."""
        until = time.monotonic() + seconds
        while not self.stopping.is_set():
            self.adb("shell", "input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard")
            shown = self.screen()
            if any(label in (text, desc) for text, desc, _ in shown):
                return shown
            if any("isn't responding" in text for text, _, _ in shown):
                self.touch(shown, "Wait")
            if time.monotonic() > until:
                words = " | ".join(text for text, _, _ in shown if text)
                raise RuntimeError(f"{self.serial}: no “{label}” after {seconds:.0f} s. "
                                   f"The screen says: {words[:300]}")
            self.stopping.wait(1)
        raise InterruptedError

    def touch(self, shown: list, label: str) -> None:
        x, y = [middle for text, desc, middle in shown if label in (text, desc)][-1]
        self.adb("shell", "input", "tap", str(x), str(y))

    def press(self, label: str, seconds: float = 90) -> None:
        self.wait(label, seconds)
        time.sleep(0.8)  # the app ignores a button that has only just appeared
        self.touch(self.wait(label, seconds), label)

    def type_code(self, code: str) -> None:
        """One key at a time, reading back what arrived: a quick tap can get lost."""
        for _ in range(3 * len(code)):
            shown = self.wait("Next")
            so_far = "".join(desc.removeprefix("Code so far: ").replace(" ", "")
                             for _, desc, _ in shown if desc.startswith("Code so far: "))
            if so_far == code:
                return
            self.touch(shown, code[len(so_far)] if code.startswith(so_far) else "Delete")
        raise RuntimeError(f"{self.serial}: the code wouldn't type.")

    def type(self, words: str) -> None:
        self.adb("shell", "input", "text", words.replace(" ", "%s"))
