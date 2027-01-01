"""A picture on the TV, whatever happens. Runs the real launcher (pi/fidelity.py tv) and the real native/app.py, and breaks
things around them. Only the drawing program is a stand-in, which says what the real one says."""
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from pi import fidelity as pi  # noqa: E402

DRAWING = """#!{python}
import json, os, select, sys, time
from pathlib import Path
home = Path(os.environ["HOME"])
if "--listen-only" in sys.argv:
    with (home / "audio-started").open("a") as f: f.write(str(os.getpid()) + "\\n")
    print(json.dumps({"mic": "test microphone"}), flush=True)
    while True:
        print(json.dumps({"ear": [1, 0, -20, -60, 3, 0, 95]}), flush=True)
        if select.select([0], [], [], 0.1)[0]:
            command = os.read(0, 4096)
            if not command or b"quit" in command: sys.exit(0)
with (home / "started").open("a") as f: f.write(json.dumps([os.getpid(), sys.argv[1:], __file__]) + "\\n")
if (home / "breaks").exists() and any(w in " ".join(sys.argv) for w in (home / "breaks").read_text().split("|")): sys.exit(1)
print(json.dumps({"ready": True, "chip": "none", "hz": 60, "mic": "none"}), flush=True)
while True:
    print(json.dumps({"stat": "", "visual": "build", "fps": 60, "height": 1080, "cost": 1, "cost_p95": 1, "gap_p95": 17, "grains": 1, "screen": "x", "hz": 60, "bpm": 0, "frame_p95": 17, "frame_p99": 18, "frame_max": 32, "gpu_p95": 4}), flush=True)
    if select.select([0], [], [], 0.5)[0] and not os.read(0, 4096): sys.exit(0)
"""


class RideOrDie(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.home, True)
        base = self.home / ".local/share/fidelity"
        self.state, self.run_, self.releases, self.current = base / "state", self.home / "run", base / "releases", base / "current"
        self.state.mkdir(parents=True)
        (self.state / "native.json").write_text(json.dumps({"depth": False, "auto": False, "visual": "lavalamp"}))
        for name in ("old", "new"):
            self.release(name)
        self.current.symlink_to("releases/new")
        self.drm = self.home / "drm/card1-HDMI-A-1"
        self.drm.mkdir(parents=True)
        self.tv(True)
        tools = self.home / "tools"
        tools.mkdir()
        (tools / "systemctl").write_text("#!/bin/sh\necho \"$@\" >> \"$HOME/systemctl\"\n")
        (tools / "systemctl").chmod(0o755)
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        self.env = {**os.environ, "HOME": str(self.home), "PATH": f"{tools}:{os.environ['PATH']}", "FIDELITY_RUN": str(self.run_), "FIDELITY_DRM": str(self.home / "drm"),
                    "FIDELITY_DIRECT": "1", "FIDELITY_PORT": str(port), "FIDELITY_STATE": str(self.state)}  # nobody answers on that port: there is no server
        self.launcher = None
        self.addCleanup(self.stop)

    def release(self, name):
        folder = self.releases / name
        (folder / "native").mkdir(parents=True)
        for file in ("app.py", "depth.py", "follow.py", "known.py", "object.py", "objects.py", "qr.py", "suits.py"):
            shutil.copy(ROOT / "native" / file, folder / "native")
        (folder / "native/fidelity-native").write_text(DRAWING.replace("{python}", sys.executable))
        (folder / "native/fidelity-native").chmod(0o755)
        (folder / "VERSION").write_text(name)
        (folder / "SUMS").write_text(json.dumps(pi.sums(folder)))

    def tv(self, on):
        (self.drm / "status").write_text("connected\n" if on else "disconnected\n")

    def start(self):
        self.log = (self.home / "log").open("w")
        self.launcher = subprocess.Popen([sys.executable, str(ROOT / "pi/fidelity.py"), "tv"], env=self.env, stdout=self.log, stderr=subprocess.STDOUT)

    def stop(self):
        if self.launcher:
            self.launcher.terminate()
            self.launcher.wait(20)
            self.log.close()

    def started(self):
        return [json.loads(x) for x in (self.home / "started").read_text().splitlines()] if (self.home / "started").exists() else []

    def alive(self):
        try:
            return json.loads((self.run_ / "alive.json").read_text())
        except (OSError, ValueError):
            return {}

    def picture(self, within, times=1):
        """There is a moving picture, from the time-th drawing program so far."""
        began = time.time()
        while time.time() - began < within:
            page, all_ = self.alive(), self.started()
            if len(all_) >= times and page.get("time", 0) > began and page.get("frame_age", 9999) < 3000:
                return all_[-1]
            time.sleep(0.1)
        self.log.flush()
        self.fail(f"No picture within {within} s.\n" + (self.home / "log").read_text())

    def app(self):
        return int(Path(f"/proc/{self.started()[-1][0]}/stat").read_text().rsplit(")", 1)[1].split()[1])

    def test_crashes_and_freezes(self):
        self.start()
        first = self.picture(10)  # and that without a server
        self.assertIn("lamp", first[1])
        audio = self.alive()["audio_pid"]
        os.kill(first[0], signal.SIGKILL)
        second = self.picture(8, 2)
        self.assertEqual(self.alive()["audio_pid"], audio)
        self.assertTrue(self.alive()["music"])
        os.kill(second[0], signal.SIGSTOP)
        third = self.picture(22, 3)
        self.assertEqual(self.alive()["audio_pid"], audio)
        self.assertTrue(self.alive()["music"])
        self.assertIn("build", third[1])  # twice in a row: something simpler
        app = self.app()
        os.kill(app, signal.SIGKILL)
        fourth = self.picture(15, 4)
        self.assertNotEqual(self.app(), app)
        self.assertFalse(Path(f"/proc/{third[0]}").exists(), "the old one would keep the screen")
        self.assertIn("30000", fourth[1])
        self.launcher.terminate()
        self.assertEqual(self.launcher.wait(15), 0)
        self.assertFalse(Path(f"/proc/{fourth[0]}").exists())

    def test_a_cover_or_visual_that_breaks_it_is_left_out(self):
        (self.home / "fidelity-covers").mkdir()
        (self.home / "fidelity-covers/a.jpg").write_bytes(b"not a picture")
        (self.home / "breaks").write_text("lamp|--cover")
        self.start()
        last = self.picture(20)
        self.assertNotIn("--cover", last[1])
        self.assertEqual(json.loads((self.state / "native.json").read_text())["visual"], "lavalamp")  # his choice stays

    def test_the_tv_is_off_then_on_then_off(self):
        self.tv(False)
        self.start()
        time.sleep(3)
        self.assertEqual(self.started(), [])
        self.assertTrue((self.home / "audio-started").exists())
        audio = self.alive()["audio_pid"]
        self.tv(True)
        self.picture(8)
        self.tv(False)
        began = time.time()
        while Path(f"/proc/{self.started()[-1][0]}").exists() and time.time() - began < 20:
            time.sleep(0.2)
        self.assertGreater(time.time() - began, 8)  # a TV that only changes inputs isn't off
        time.sleep(1)
        self.assertEqual(len(self.started()), 1)
        self.tv(True)
        self.picture(8, 2)
        self.assertEqual(self.alive()["audio_pid"], audio)

    def test_audio_recovers_without_restarting_renderer(self):
        self.start()
        drawing = self.picture(10)
        audio = self.alive()["audio_pid"]
        os.kill(audio, signal.SIGKILL)
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline and (self.alive().get("audio_pid") in (None, audio) or not self.alive().get("music")):
            time.sleep(.2)
        self.assertNotIn(self.alive().get("audio_pid"), (None, audio))
        self.assertTrue(self.alive()["music"])
        self.assertEqual(self.started(), [drawing])

    def test_damaged_files_and_nowhere_to_write(self):
        (self.releases / "new/native/fidelity-native").write_bytes(b"\x7fELF half of it")
        shutil.rmtree(self.state)
        self.state.write_text("")  # nothing can be saved here now
        self.start()
        self.assertIn("releases/old/", self.picture(12)[2])

    def test_frozen_launcher_child(self):
        self.start()
        first = self.picture(10)
        time.sleep(7)
        os.kill(self.app(), signal.SIGSTOP)
        self.picture(40, 2)
        self.assertFalse(Path(f"/proc/{first[0]}").exists())

    def test_nothing_works(self):
        for name in ("old", "new"):
            (self.releases / name / "native/app.py").write_text("")
        done = subprocess.run([sys.executable, str(ROOT / "pi/fidelity.py"), "tv"], env=self.env, capture_output=True, text=True, timeout=20)
        self.assertIn("desktop comes back", done.stdout)
        self.assertEqual((self.state / "need-help").read_text(), "desktop\n")


class WithoutADesktop(unittest.TestCase):
    def test_restarts_the_pi_once_and_then_asks_for_the_desktop(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        state, now = Path(folder.name), time.time()
        with patch.multiple(pi, STATE=state, RUN=state / "run", NOTE=state / "need-help", OWN_START=state / "own", current=Mock(return_value="release"), direct=Mock(return_value=True),
                            displays=Mock(return_value=["HDMI-A-1"]), end_projectm=Mock(), systemctl=Mock(return_value=Mock(returncode=0, stdout=""))):  # fmt: skip
            pi.save("state.json", {"good": "release"})
            pi.save("tv.json", {"with": "native"})
            asked = []
            for minute in range(0, 60):
                with patch.object(time, "time", return_value=now + minute * 60):
                    pi.monitor()
                if pi.NOTE.exists():
                    asked.append((pi.NOTE.read_text().strip(), minute))
                    pi.NOTE.unlink()
            self.assertEqual([a for a, _ in asked][:2], ["reboot", "desktop"])
            self.assertNotIn("reboot", [a for a, _ in asked][1:])
            self.assertLessEqual(asked[1][1], 20)
            # even if the clock went back in between
            with patch.object(time, "time", return_value=now - 9e6):
                for _ in range(3):
                    pi.save("monitor.json", {"attempts": 2, "connected": ["HDMI-A-1"], "since": 0})
                    pi.monitor()
                    self.assertNotEqual(pi.NOTE.read_text().strip() if pi.NOTE.exists() else "", "reboot")

    def test_leaving_the_desktop_and_coming_back(self):
        with tempfile.TemporaryDirectory() as folder:
            home, did = Path(folder), []
            with patch.multiple(pi, STATE=home, NOTE=home / "need-help", UNITS=home / "units", OWN_START=home / "units/default.target.wants/fidelity-tv.service", root=lambda *c, text=None: did.append((c, text)),
                                ready_alone=Mock(return_value="It needs the desktop."), direct=Mock(return_value=False)), patch.object(sys, "argv", ["fidelity", "desktop", "off"]):  # fmt: skip
                self.assertRaises(SystemExit, pi.desktop)
                self.assertEqual(did, [])  # nothing changes when it wouldn't work
                pi.ready_alone.return_value = None
                pi.desktop()
                self.assertEqual(did[-1][0], ("systemctl", "set-default", "multi-user.target"))
                files = {c[1]: text for c, text in did if c[0] == "tee"}
                self.assertIn(f"PathExists={home / 'need-help'}", files["/etc/systemd/system/fidelity-help.path"])
                self.assertIn(f"fidelity-help.sh {home / 'need-help'}", files["/etc/systemd/system/fidelity-help.service"])
                self.assertNotIn("{", "".join(t for n, t in files.items() if n.endswith((".path", ".service"))))
                self.assertTrue(pi.OWN_START.is_symlink())
                sys.argv[2] = "on"
                # No real sudo/systemd calls belong in this unit test.
                with patch.object(pi.subprocess, "run", return_value=Mock(returncode=0)):
                    pi.desktop()
                self.assertFalse(pi.OWN_START.is_symlink())
                self.assertIn((("systemctl", "set-default", "graphical.target"), None), did)
                if shutil.which("systemd-analyze"):
                    for name, text in files.items():
                        if name.endswith((".path", ".service")):
                            (home / Path(name).name).write_text(text)
                    checked = subprocess.run(["systemd-analyze", "verify", *map(str, home.glob("fidelity-*.*"))], capture_output=True, text=True)
                    self.assertNotIn("fidelity-", "".join(line for line in checked.stderr.splitlines(True) if "not executable" not in line and "No such file" not in line))

    def test_the_helper_takes_the_note_first(self):
        with tempfile.TemporaryDirectory() as folder:
            home = Path(folder)
            (home / "systemctl").write_text("#!/bin/sh\necho \"$@\" >> \"$LOG\"\n")
            (home / "systemctl").chmod(0o755)
            (home / "help.sh").write_text(pi.HELP)
            env = {"PATH": f"{home}:{os.environ['PATH']}", "LOG": str(home / "log")}
            run = lambda note: subprocess.run(["sh", str(home / "help.sh"), str(note)], env=env, capture_output=True).returncode  # noqa: E731
            (home / "note").write_text("desktop\n")
            self.assertEqual(run(home / "note"), 0)
            self.assertFalse((home / "note").exists())
            self.assertIn("set-default graphical.target", (home / "log").read_text())
            (home / "log").unlink()
            self.assertEqual(run(home / "note"), 1)  # there is none any more
            self.assertFalse((home / "log").exists())


if __name__ == "__main__":
    unittest.main()
