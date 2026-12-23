"""Naming what's playing: whether it's allowed, getting ShazamIO in place, and one answer per clip.

Off until someone says yes, because short clips of the room go to Shazam. Clips are never written to disk.
"""
import base64
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import threading
from pathlib import Path

from .albums import Library, read_answer

HERE = Path(__file__).resolve().parent


class Names:
    def __init__(self, state, covers, changed=lambda: None):
        self.state, self.changed = Path(state), changed
        self.library = Library(self.state / "library", covers)
        self.lock, self.process = threading.Lock(), None
        self.problem, self.working = "", False
        if self.allowed:
            threading.Thread(target=self.get_ready, daemon=True).start()

    # ---------- permission

    @property
    def allowed(self):
        """True, False, or None when nobody has been asked yet."""
        try:
            return json.loads((self.state / "settings.json").read_text()).get("names")
        except (OSError, ValueError):
            return None

    def allow(self, yes):
        self.state.mkdir(parents=True, exist_ok=True)
        fresh = self.state / "settings.json.new"
        fresh.write_text(json.dumps({"names": bool(yes)}))
        fresh.replace(self.state / "settings.json")
        if yes:
            threading.Thread(target=self.get_ready, daemon=True).start()
        else:
            self.stop()
        self.changed()

    def status(self):
        ready = self.python is not None
        return {"allowed": self.allowed, "ready": ready, "problem": self.problem if not ready else ""}

    # ---------- ShazamIO, in a folder of its own

    @property
    def home(self):
        wanted = (HERE / "requirements.txt").read_bytes() + sys.version.encode()
        return self.state / f"shazam-{hashlib.sha1(wanted).hexdigest()[:10]}"

    @property
    def python(self):
        """How to start it: (interpreter, extra environment), or None before it's installed."""
        if importlib.util.find_spec("shazamio"):
            return sys.executable, {}  # the container comes with it
        if not (self.home / "ready").exists():
            return None
        own = self.home / "env/bin/python"
        return (str(own), {}) if own.exists() else (sys.executable, {"PYTHONPATH": str(self.home / "packages")})

    def prepare(self):
        with self.lock:
            if self.python or self.working:
                return
            self.working, self.problem = True, ""
        self.changed()
        try:
            shutil.rmtree(self.home, ignore_errors=True)
            self.home.mkdir(parents=True)
            needs = ["install", "-q", "--disable-pip-version-check", "-r", str(HERE / "requirements.txt")]
            env = self.home / "env"
            ways = [
                [[sys.executable, "-m", "venv", str(env)], [str(env / "bin/python"), "-m", "pip", *needs]],
                [[sys.executable, "-m", "pip", *needs, "--break-system-packages", "--target", str(self.home / "packages")]],
            ]
            for way in ways:
                done = None
                for command in way:
                    done = subprocess.run(command, capture_output=True, text=True, timeout=600)
                    if done.returncode:
                        break
                if done.returncode == 0:
                    (self.home / "ready").touch()
                    break
                shutil.rmtree(env, ignore_errors=True)
            else:
                lines = (done.stderr or done.stdout).strip().splitlines()
                self.problem = "Couldn't install ShazamIO: " + (lines[-1] if lines else "unknown problem")
        except (OSError, subprocess.TimeoutExpired) as problem:
            self.problem = f"Couldn't install ShazamIO: {problem}"
        finally:
            self.working = False
            if self.problem:
                print(self.problem, flush=True)
            for old in self.state.glob("shazam-*"):
                if old != self.home:
                    shutil.rmtree(old, ignore_errors=True)
            self.changed()

    # ---------- asking

    def get_ready(self):
        self.prepare()
        self.warm()

    def warm(self):
        """Have it running before the first record: starting it takes a few seconds."""
        try:
            with self.lock:
                if self.allowed and self.python:
                    self.start()
        except (OSError, RuntimeError) as problem:
            print(f"ShazamIO: {problem}", flush=True)

    def start(self):
        if self.process and self.process.poll() is None:
            return
        interpreter, extra = self.python
        self.process = subprocess.Popen([interpreter, "-u", str(HERE / "shazam.py")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env={**os.environ, **extra})
        if not self.listen_for_line(40).get("ready"):
            raise RuntimeError("ShazamIO didn't start")

    def stop(self):
        if self.process:
            self.process.kill()
            self.process.wait()
            self.process.stdin.close()
            self.process.stdout.close()
            self.process = None

    def ask(self, clip):
        """One clip at a time, to a process that stays running: starting it takes a Pi a few seconds."""
        with self.lock:
            self.start()
            self.process.stdin.write(json.dumps({"wav": base64.b64encode(clip).decode()}) + "\n")
            self.process.stdin.flush()
            reply = self.listen_for_line(30)
        if "error" in reply:
            raise RuntimeError(reply["error"])
        return reply["answer"]

    def listen_for_line(self, seconds):
        timer = threading.Timer(seconds, self.process.kill)
        timer.start()
        try:
            return json.loads(self.process.stdout.readline() or "{}") or {"error": "ShazamIO stopped"}
        except ValueError:
            return {"error": "ShazamIO answered something unexpected"}
        finally:
            timer.cancel()

    def identify(self, clip):
        """{"song": ..., "album": ..., "others": [...]}; song is None when it isn't recognised."""
        if not self.allowed:
            return {"song": None, "off": True}
        if not self.python:
            return {"song": None, "wait": not self.problem, "problem": self.problem}
        song = read_answer(self.ask(clip))
        return {"song": song, "known": bool(song and self.library.already_played(song))}
