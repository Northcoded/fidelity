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
import time
from pathlib import Path

from .albums import Library, read_answer
from .plays import ListeningLibrary

HERE = Path(__file__).resolve().parent
BACKOFF = (5, 10, 20, 40, 60)


class RecognitionError(RuntimeError):
    pass


class Names:
    def __init__(self, state, covers, changed=lambda: None, clock=time.monotonic):
        self.state, self.changed = Path(state), changed
        self.library = Library(self.state / "library", covers)
        self.listens = ListeningLibrary(self.state)
        self.clock = clock
        self.failures, self.retry_at, self.provider_problem = 0, 0, ""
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
            # Permission is already off. Let an in-flight request wind down;
            # no further clips may start, and the worker is then reaped.
            threading.Thread(target=self.stop_if_disabled, daemon=True).start()
        self.changed()

    def status(self):
        ready = self.python is not None
        return {"allowed": self.allowed, "ready": ready, "problem": self.problem if not ready else "",
                "provider_problem": self.provider_problem if self.allowed else "",
                "retry_after": max(0, round(self.retry_at - self.clock(), 1)) if self.allowed else 0}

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
        self._stop()
        if not self.allowed or not self.python:
            raise RecognitionError("Recognition is not ready")
        interpreter, extra = self.python
        self.process = subprocess.Popen([interpreter, "-u", str(HERE / "shazam.py")], stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, text=True, env={**os.environ, **extra})
        if not self.listen_for_line(40).get("ready"):
            self._stop()
            raise RecognitionError("Recognition worker did not start")

    def _stop(self):
        process, self.process = self.process, None
        if process:
            if process.poll() is None:
                try:
                    process.kill()
                except ProcessLookupError:
                    pass
            process.wait()
            process.stdin.close()
            process.stdout.close()

    def stop_if_disabled(self):
        with self.lock:
            if not self.allowed:
                self._stop()

    def stop(self):
        with self.lock:
            self._stop()

    def ask(self, clip):
        """Bounded queue and watchdog. No stale clips pile up behind a slow response."""
        if not self.lock.acquire(timeout=1):
            return {"wait": True}
        try:
            # Check consent again after waiting, not just before entering the queue.
            if not self.allowed:
                return {"off": True}
            if self.clock() < self.retry_at:
                return self.backoff()
            try:
                self.start()
                request = json.dumps({"wav": base64.b64encode(clip).decode()}) + "\n"
                reply = self.listen_for_line(27, request)
                if "error" in reply or "answer" not in reply:
                    reason = reply.get("error") or "Recognition worker stopped"
                    if reply.get("kind") != "provider":
                        self._stop()
                    raise RecognitionError(reason)
                self.failures, self.retry_at, self.provider_problem = 0, 0, ""
                return {"answer": reply["answer"]}
            except (OSError, RecognitionError) as problem:
                # Reap broken pipes/failed startups; a normal provider rejection
                # may safely reuse its process after the bounded backoff.
                if not isinstance(problem, RecognitionError):
                    self._stop()
                self.provider_problem = (str(problem) if isinstance(problem, RecognitionError)
                                         else "Recognition worker connection failed")
                self.retry_at = self.clock() + BACKOFF[min(self.failures, len(BACKOFF)-1)]
                self.failures += 1
                return self.backoff()
        finally:
            self.lock.release()

    def backoff(self):
        return {"problem": self.provider_problem or "Recognition temporarily unavailable",
                "retry_after": max(1, round(self.retry_at - self.clock(), 1))}

    def listen_for_line(self, seconds, request=None):
        process = self.process
        timed_out = threading.Event()
        def expire():
            timed_out.set()
            if process.poll() is None:
                try:
                    process.kill()
                except ProcessLookupError:
                    pass
        timer = threading.Timer(seconds, expire)
        timer.start()
        try:
            if request is not None:
                process.stdin.write(request)
                process.stdin.flush()
            line = process.stdout.readline()
        finally:
            timer.cancel()
            timer.join()
        if timed_out.is_set():
            return {"error": "Recognition worker timed out", "kind": "timeout"}
        try:
            reply = json.loads(line or "{}")
            return reply if isinstance(reply, dict) and reply else {"error": "Recognition worker stopped"}
        except ValueError:
            return {"error": "Recognition worker answered something unexpected"}

    def identify(self, clip):
        """One bounded attempt. Only the browser decides if two clips agree."""
        if not self.allowed:
            return {"song": None, "off": True}
        if not self.python:
            return {"song": None, "wait": not self.problem, "problem": self.problem}
        result = self.ask(clip)
        if "answer" not in result:
            return {"song": None, **result}
        song = read_answer(result["answer"])
        if not self.allowed:
            return {"song": None, "off": True}
        known = False
        if song:
            try:
                song, known = self.listens.enrich(song)
            except (OSError, ValueError, RuntimeError):
                pass
            known = known or bool(self.library.already_played(song))
        return {"song": song, "known": known}
