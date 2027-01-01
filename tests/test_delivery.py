"""Runs the real updater, server and ./dev against a pretend Pi: a temporary home folder, a local
git repository in place of GitHub, and stand-ins for systemctl and ssh."""
import hashlib
import io
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import server  # noqa: E402

SYSTEMCTL = """#!{python}
import os, re, signal, subprocess, sys
from pathlib import Path
home = Path(os.environ["HOME"]); pid = home / "web.pid"; args = [a for a in sys.argv[1:] if not a.startswith("-")]
if args[0] == "is-active": sys.exit(0 if (home / "tv-on").exists() else 3)
if args[0] == "restart" and "fidelity-tv.service" in args: (home / "tv-started").touch()
if args[0] == "try-restart": (home / "tv-restarted").touch()
if args[0] == "restart" and "fidelity-web.service" in args:
    unit = home / ".config/systemd/user/fidelity-web.service"
    if pid.exists():
        try: os.killpg(int(pid.read_text()), signal.SIGKILL)
        except ProcessLookupError: pass
    if unit.exists():
        line = re.search("ExecStart=(.*)", unit.read_text())[1].replace("%h", str(home)).replace("/usr/bin/python3", sys.executable)
        p = subprocess.Popen(line.split(), start_new_session=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        pid.write_text(str(p.pid))
"""
SSH = """#!/bin/sh
exec sh -c "$(for last; do :; done; echo "$last")"
"""


class PretendPi(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.home, True)
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        tools, self.github = self.home / "tools", self.home / "github"
        tools.mkdir()
        for name, text in {"systemctl": SYSTEMCTL.replace("{python}", sys.executable), "ssh": SSH}.items():
            (tools / name).write_text(text)
            (tools / name).chmod(0o755)
        self.env = {**os.environ, "HOME": str(self.home), "PATH": f"{tools}:{os.environ['PATH']}", "FIDELITY_SOURCE": str(self.github), "FIDELITY_PORT": str(self.port),
                    "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"}  # fmt: skip
        self.github.mkdir()
        for name in ("app", "box", "pi"):
            shutil.copytree(ROOT / name, self.github / name)
        shutil.copy(ROOT / "server.py", self.github)
        self.git("init", "-q", "-b", "main")
        self.addCleanup(self.stop)
        self.first = self.release()
        self.fidelity("install", script=self.github / "pi/fidelity.py")

    def stop(self):
        if (self.home / "web.pid").exists():
            try:
                os.killpg(int((self.home / "web.pid").read_text()), signal.SIGKILL)
            except ProcessLookupError:
                pass

    def git(self, *command):
        return subprocess.run(["git", *command], cwd=self.github, env=self.env, check=True, capture_output=True, text=True).stdout.strip()

    def release(self, **files):
        for name, text in files.items():
            (self.github / name.replace("__", "/").replace("_dot_", ".")).write_text(text)
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", "release")
        return self.git("rev-parse", "HEAD")

    def fidelity(self, *command, script=None):
        done = subprocess.run([sys.executable, str(script or self.home / ".local/bin/fidelity"), *command], env=self.env, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        return done.stdout

    def get(self, path, **headers):
        with urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", headers=headers), timeout=5) as r:
            return r.read().decode()

    def running(self):
        return json.loads(self.get("/api/version"))["version"]

    def page_says(self, version, **report):
        body = json.dumps({"version": version, **report}).encode()
        urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/heartbeat", data=body, timeout=5).read()

    def test_restart_and_desktop_start_fetch_before_launch(self):
        for command in ("restart", "tv-start"):
            self.page_says(self.running(), ok=True, music=True)
            version = self.release()
            output = self.fidelity(command)
            self.assertIn("Starting Fidelity " + version[:8], output)
            self.assertNotIn("when the music stops", output)
            self.assertEqual(self.running(), version)
            self.assertTrue((self.home / "tv-started").exists())
            (self.home / "tv-started").unlink()

    def test_offline_restart_still_starts_installed_version(self):
        self.env["FIDELITY_SOURCE"] = str(self.home / "offline")
        self.assertIn("Using the installed release", self.fidelity("restart"))
        self.assertEqual(self.running(), self.first)
        self.assertTrue((self.home / "tv-started").exists())

    def test_restart_rejects_broken_payload_and_keeps_tv(self):
        self.release(app__js__main_dot_js="")
        self.assertIn("is empty", self.fidelity("restart"))
        self.assertEqual(self.running(), self.first)
        self.assertTrue((self.home / "tv-started").exists())

    def test_a_good_release_is_kept(self):
        self.assertEqual(self.running(), self.first)
        self.assertIn(f'content="{self.first}"', self.get("/"))
        self.page_says(self.first, ok=True)
        second = self.release()
        self.fidelity("update")
        time.sleep(2.5)
        self.assertEqual(self.running(), second)
        self.page_says(second, ok=True, fps=60)
        self.assertIn("works", self.fidelity("update"))
        self.assertIn("proven", self.fidelity("status"))

    def test_locked_git_cache_is_recovered_without_removing_lock(self):
        self.page_says(self.first, ok=True)
        base = self.home / ".local/share/fidelity"
        lock = base / "repo.git/shallow.lock"
        lock.write_text("keep this lock")
        second = self.release()
        self.assertIn("Git cache is locked", self.fidelity("update"))
        self.assertEqual(lock.read_text(), "keep this lock")
        self.assertEqual(self.running(), second)
        pointer = json.loads((base / "state/repo-cache.json").read_text())
        self.assertEqual(pointer["name"], "repo-recovery-1.git")
        self.page_says(second, ok=True)
        self.assertNotIn("Git cache is locked", self.fidelity("update"))
        self.assertTrue(lock.exists())

    def test_proven_release_reconciles_units_from_older_updater(self):
        self.page_says(self.first, ok=True)
        self.fidelity("update")
        units = self.home / ".config/systemd/user"
        (units / "fidelity-watchdog.timer").unlink()
        tv = units / "fidelity-tv.service"
        tv.write_text("[Service]\nRestart=always\n")
        self.fidelity("update")
        self.assertIn("tv-exit", tv.read_text())
        self.assertTrue((units / "fidelity-watchdog.timer").is_file())

    def test_projectm_recovery_api_and_service_exit(self):
        base = f"http://127.0.0.1:{self.port}"
        message = {"action": "prepare", "session": "test", "token": "incoming",
                   "entry": {"key": "f" * 64, "name": "Synthetic", "group": "Local",
                             "index": 0, "height": 540, "heap_mb": 16}}
        def prepare():
            return json.load(urllib.request.urlopen(base + "/api/projectm/recovery",
                                                    data=json.dumps(message).encode(), timeout=5))
        self.assertTrue(prepare()["ok"])
        self.fidelity("tv-exit")  # normal stop never blames the preset
        self.assertTrue(prepare()["ok"])
        self.env["SERVICE_RESULT"] = "signal"
        self.fidelity("tv-exit")
        self.assertTrue(prepare()["blocked"])
        self.assertIn("Synthetic", self.fidelity("status"))
        self.fidelity("projectm", "--reset")
        self.assertTrue(prepare()["ok"])
        self.page_says(self.first, ok=True, kiosk=True, projectm={"preset": "Synthetic"})
        kiosk = self.home / ".local/share/fidelity/state/kiosk-heartbeat.json"
        self.assertIn("Synthetic", kiosk.read_text())
        self.page_says(self.first, ok=True, scene="vu")
        self.assertIn("Synthetic", kiosk.read_text())  # another page cannot mask it

    def test_gpu_profile_and_benchmark_handoff(self):
        from box import bench_protocol
        base = f"http://127.0.0.1:{self.port}"
        state = self.home / ".local/share/fidelity/state"
        sample = {"key": "a"*64, "engine": "worker", "height": 540, "preset": "Synthetic",
                  "profile": {"frames": 40, "fps": 30, "cpu_p95": 3}}
        self.page_says(self.first, ok=True, kiosk=True, projectm=sample, remote_frame=16)
        rows = json.loads(self.fidelity("gpu", "--json"))
        self.assertEqual(rows[0]["name"], "Synthetic")
        self.assertEqual(rows[0]["peaks"]["ui_ms"], 16)
        self.page_says(self.first, ok=True, kiosk=True, projectm=sample, menu_open=True)
        self.assertEqual(json.loads(self.fidelity("gpu", "--json"))[0]["samples"], 1)
        token = "b"*32
        config = {"token": token, "engine": "worker", "width": 960, "height": 540}
        bench_protocol.write(state / bench_protocol.REQUEST, config)
        self.assertEqual(json.loads(self.get("/api/projectm/bench?token="+token)), config)
        result = {"engine": "worker", "width": 960, "height": 540, "frames": 90}
        response = urllib.request.urlopen(base+"/api/projectm/bench",
                   data=json.dumps({"token": token, "result": result}).encode(), timeout=5)
        self.assertTrue(json.load(response)["ok"])
        self.assertEqual(bench_protocol.read(state / bench_protocol.RESULT)["result"], result)

    def test_performance_cli_reads_heartbeat_history(self):
        self.page_says(self.first, ok=True, fps=26, height=540, scene="acid", music=True,
                       target_fps=30, song="private song")
        data = json.loads(self.fidelity("performance", "--json"))
        self.assertEqual(data["visuals"][0]["scene"], "acid")
        self.assertEqual(data["visuals"][0]["median_fps"], 26)
        self.assertNotIn("private song", json.dumps(data))

    def test_a_page_that_crashes_is_rolled_back_and_not_tried_again(self):
        self.page_says(self.first, ok=True)
        self.release()
        self.fidelity("update")
        self.page_says(self.git("rev-parse", "HEAD"), ok=False, error="boom")
        self.assertIn("Going back", self.fidelity("update"))
        self.assertEqual(self.running(), self.first)
        self.assertTrue((self.home / "tv-restarted").exists())
        self.fidelity("update")
        self.assertEqual(self.running(), self.first)
        fixed = self.release()
        self.fidelity("update")
        time.sleep(2.5)
        self.assertEqual(self.running(), fixed)

    def test_a_server_that_will_not_start_is_rolled_back(self):
        self.page_says(self.first, ok=True)
        self.release(server_dot_py="raise SystemExit(1)\n")
        self.assertIn("doesn't start", self.fidelity("update"))
        self.assertEqual(self.running(), self.first)

    def test_empty_scene_cannot_replace_a_working_release(self):
        self.release(app__js__main_dot_js="")
        self.assertIn("is empty", self.fidelity("update"))
        self.assertEqual(self.running(), self.first)

    def test_reinstall_repairs_empty_files_at_same_commit(self):
        base = self.home / ".local/share/fidelity/current"
        unit = self.home / ".config/systemd/user/fidelity-tv.service"
        for path in (unit, base / "pi/fidelity.py", base / "server.py", self.home / ".local/bin/fidelity"):
            path.write_bytes(b"")
        self.fidelity("install", script=self.github / "pi/fidelity.py")
        self.assertTrue(unit.stat().st_size)
        self.assertTrue((base / "server.py").stat().st_size)
        self.assertIn(self.first[:8], self.fidelity("status"))

    def test_an_incomplete_release_is_never_used(self):
        (self.github / "app/index.html").unlink()
        self.release()
        self.assertIn("missing", self.fidelity("update"))
        self.assertEqual(self.running(), self.first)

    def test_a_tv_page_that_had_already_stopped_is_started_on_the_new_version(self):
        self.page_says(self.first, ok=True)
        self.fidelity("update")
        report = self.home / ".local/share/fidelity/state/heartbeat.json"
        report.write_text(json.dumps({**json.loads(report.read_text()), "time": time.time() - 600}))
        second = self.release()
        self.assertIn("starts again with this version", self.fidelity("update"))
        self.assertEqual(self.running(), second)
        self.assertTrue((self.home / "tv-restarted").exists())

    def test_odd_lengths_are_refused_at_once(self):
        for length in ("-1", "abc", "99999999"):
            with socket.create_connection(("127.0.0.1", self.port), timeout=3) as s:
                s.sendall(f"POST /api/heartbeat HTTP/1.1\r\nHost: localhost\r\nContent-Length: {length}\r\n\r\n".encode())
                self.assertIn(b"404", s.recv(100), length)

    def test_a_silent_tv_is_only_blamed_when_it_is_on(self):
        self.page_says(self.first, ok=True)
        second = self.release()
        self.fidelity("update")
        state = self.home / ".local/share/fidelity/state"
        for name, key in (("state.json", "activated"), ("heartbeat.json", "time")):
            value = json.loads((state / name).read_text())
            (state / name).write_text(json.dumps({**value, key: time.time() - 600}))
        self.fidelity("update")
        self.assertEqual((self.home / ".local/share/fidelity/current").resolve().name, second)
        (self.home / "tv-on").touch()
        self.assertIn("never appeared", self.fidelity("update"))
        self.assertEqual(self.running(), self.first)

    def test_dev_tv_shows_work_and_puts_the_release_back(self):
        self.page_says(self.first, ok=True)
        self.fidelity("update")
        work = self.home / "work"
        work.mkdir()
        for name in ("app", "box", "pi"):
            shutil.copytree(ROOT / name, work / name)
        for name in ("server.py", "dev"):
            shutil.copy(ROOT / name, work)
        dev = subprocess.Popen([sys.executable, str(work / "dev"), "tv", "pi@pretend"], env=self.env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        self.addCleanup(dev.kill)
        self.assertIn("on the TV", dev.stdout.readline())
        time.sleep(1)
        self.assertTrue(self.running().startswith("preview-"))
        (work / "app/style.css").write_text("/* changed */")
        self.assertIn("on the TV", dev.stdout.readline())
        self.assertEqual(self.get("/style.css"), "/* changed */")
        self.release()
        self.assertIn("work in progress", self.fidelity("update"))
        dev.send_signal(signal.SIGINT)
        self.assertIn("Back to the released version", dev.communicate(timeout=30)[0])
        self.assertEqual(self.running(), self.first)

    def test_the_server_keeps_to_itself(self):
        for path, headers in (("/../server.py", {}), ("/%2e%2e/server.py", {}), ("/covers/../state/state.json", {}), ("/", {"Host": "evil.example"})):
            with self.assertRaises(urllib.error.HTTPError) as refused:
                self.get(path, **headers)
            self.assertIn(refused.exception.code, (403, 404))

    def test_uninstall_leaves_the_covers(self):
        (self.home / "fidelity-covers/a.jpg").touch()
        self.fidelity("uninstall")
        self.assertFalse((self.home / ".local/share/fidelity").exists())
        self.assertTrue((self.home / "fidelity-covers/a.jpg").exists())



class NativePi(PretendPi):
    """The same Pi, when there's a native program for it. None of the tests above run again here."""

    def setUp(self):
        super().setUp()
        self.builds = self.home / "builds"
        self.builds.mkdir()
        self.env["FIDELITY_BUILDS"] = self.builds.as_uri()
        self.state = self.home / ".local/share/fidelity/state"

    def release(self, **files):
        native = self.github / "native"
        if not native.exists():
            native.mkdir()
            for name in ("app.py", "depth.py", "follow.py", "known.py", "object.py", "objects.py", "qr.py", "suits.py"):
                shutil.copy(ROOT / "native" / name, native)
        return super().release(**files)

    def build(self, version, says=None, spoil=False):
        out = io.BytesIO()
        with tarfile.open(fileobj=out, mode="w:gz") as tar:
            for name, text in {"fidelity-native": "#!/bin/sh\necho native", "libprojectM-4.so.4": "lib", "projectM-LICENSE.txt": "LGPL", "VERSION": (says or version) + "\n"}.items():
                info = tarfile.TarInfo("./" + name)
                info.size = len(text)
                tar.addfile(info, io.BytesIO(text.encode()))
        (self.builds / f"{version}.tar.gz").write_bytes(out.getvalue())
        (self.builds / f"{version}.tar.gz.sha256").write_text(("0" * 64 if spoil else hashlib.sha256(out.getvalue()).hexdigest()) + "  x\n")

    def program(self):
        return self.home / ".local/share/fidelity/current/native/fidelity-native"

    def test_a_pi_with_a_browser_changes_over_once_the_record_ends(self):
        self.page_says(self.first, ok=True, music=True)
        self.fidelity("update")
        self.assertFalse(self.program().exists())
        self.build(self.first)
        self.fidelity("update")
        self.assertTrue(os.access(self.program(), os.X_OK))
        self.assertFalse((self.home / "tv-restarted").exists())
        self.page_says(self.first, ok=True, music=False)
        self.fidelity("update")
        self.assertTrue((self.home / "tv-restarted").exists())

    def test_a_version_waits_for_its_program(self):
        self.build(self.first)
        self.page_says(self.first, ok=True)
        self.fidelity("update")
        second = self.release()
        self.fidelity("update")
        self.assertEqual(self.running(), self.first)
        self.build(second, spoil=True)
        self.assertIn("one piece", self.fidelity("update"))
        self.assertEqual(self.running(), self.first)
        self.build(second)
        self.assertIn("Now on", self.fidelity("update"))
        self.assertEqual(self.running(), second)
        self.assertTrue(self.program().exists())

    def test_a_program_from_another_version_is_refused(self):
        self.build(self.first)
        self.page_says(self.first, ok=True)
        self.fidelity("update")
        second = self.release()
        self.build(second, says=self.first)
        self.assertIn("another version", self.fidelity("update"))
        self.assertEqual(self.running(), self.first)

    def test_native_that_keeps_stopping_is_rolled_back(self):
        self.build(self.first)
        self.page_says(self.first, ok=True)
        self.fidelity("update")
        second = self.release()
        self.build(second)
        self.fidelity("update")
        self.page_says(second, ok=False, error="the drawing program keeps stopping", kiosk=True)
        self.assertIn("keeps stopping", self.fidelity("update"))
        self.assertEqual(self.running(), self.first)
        self.assertTrue(self.program().exists())


for name in dir(PretendPi):
    if name.startswith("test_"):
        setattr(NativePi, name, None)


class CoverNames(unittest.TestCase):
    def test_names(self):
        self.assertEqual(server.read_name("Geese - 3D Country (2023)"), {"artist": "Geese", "album": "3D Country", "year": "2023"})
        self.assertEqual(server.read_name("Jay-Z - 4-44"), {"artist": "Jay-Z", "album": "4-44", "year": ""})
        self.assertEqual(server.read_name("Untitled"), {"artist": "", "album": "Untitled", "year": ""})


if __name__ == "__main__":
    unittest.main()
