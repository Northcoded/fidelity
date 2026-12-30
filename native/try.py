#!/usr/bin/env python3
"""Shows native Fidelity on the TV for a while, measures it, and puts the normal one back.

Fidelity's own server keeps running and does what it always does: it names the record, if you allowed that, and finds its
cover. Only the picture and the microphone are new. Whatever happens in here, the normal Fidelity comes back at the end.
"""
import base64
import json
import os
import signal
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATE = Path(os.environ.get("FIDELITY_STATE", Path.home() / ".local/share/fidelity/state"))
COVERS = Path(os.environ.get("FIDELITY_COVERS", Path.home() / "fidelity-covers"))
SERVER = "http://127.0.0.1:" + os.environ.get("FIDELITY_PORT", "8080")
TV = "fidelity-tv.service"
# name, visual, lines, seconds. Liquid is the same visual the web version has, so the two can be compared.
TESTS = (("liquid720", "liquid", 720, 8), ("liquid1080", "liquid", 1080, 8), ("build", "build", 1080, 27))
local = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def say(text=""):
    print(text, flush=True)


def systemctl(*command):
    return subprocess.run(["systemctl", "--user", *command], text=True, capture_output=True)


def ask(path, body=None, seconds=75):
    data = body if body is None or isinstance(body, bytes) else json.dumps(body).encode()
    with local.open(urllib.request.Request(SERVER + path, data=data), timeout=seconds) as reply:
        return json.load(reply)


def load(name):
    try:
        return json.loads((STATE / name).read_text())
    except (OSError, ValueError):
        return {}


def picture(address):
    """The file behind an address like /art/1234.jpg, or None."""
    path = urllib.parse.unquote(urllib.parse.urlsplit(address or "").path)
    for start, folder in (("/art/", STATE / "library/art"), ("/covers/", COVERS)):
        if path.startswith(start):
            file = (folder / path[len(start):]).resolve()
            if file.is_file() and file.is_relative_to(folder.resolve()) and file.suffix.lower() in (".jpg", ".jpeg", ".png"):
                return file


def last_cover():
    """The record you played last, or else any cover of yours. None, if there are none: it never makes one up."""
    albums = load("library/albums.json")
    for album in albums if isinstance(albums, list) else []:
        if file := picture(album.get("cover")):
            return file, f"{album.get('artist')}, {album.get('album')}"
    for file in sorted(COVERS.glob("*")) if COVERS.is_dir() else []:
        if file.suffix.lower() in (".jpg", ".jpeg", ".png"):
            return file, file.stem
    return None, None


def desktop():
    """Where the TV's desktop is. From SSH that has to be looked up."""
    env = dict(os.environ)
    for line in systemctl("show-environment").stdout.splitlines():
        key, _, value = line.partition("=")
        if key in ("WAYLAND_DISPLAY", "DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR"):
            env.setdefault(key, value)
    if env.get("WAYLAND_DISPLAY"):
        env.setdefault("SDL_VIDEODRIVER", "wayland,x11")
    return env if env.get("WAYLAND_DISPLAY") or env.get("DISPLAY") else None


def web_liquid():
    """How the web version's Liquid has been doing on this Pi: (fps, lines), or None."""
    try:
        with sqlite3.connect(f"file:{STATE / 'performance.sqlite3'}?mode=ro", uri=True) as db:
            rows = db.execute("SELECT fps, height FROM samples WHERE scene='liquid' AND fps IS NOT NULL ORDER BY bucket DESC LIMIT 200").fetchall()
    except sqlite3.Error:
        return None
    if len(rows) < 3:
        return None
    return sorted(r[0] for r in rows)[len(rows) // 2], max(set(r[1] for r in rows), key=[r[1] for r in rows].count)


class Trial:
    def __init__(self, program):
        self.program, self.process, self.stopping = program, None, threading.Event()
        self.heard, self.lock = {}, threading.Condition()
        self.latest, self.results = {}, {}

    def order(self, text):
        try:
            self.process.stdin.write(text + "\n")
            self.process.stdin.flush()
        except (OSError, ValueError):
            self.stopping.set()

    def listen(self):
        for line in self.process.stdout:
            try:
                said = json.loads(line)
            except ValueError:
                continue
            with self.lock:
                if "stat" in said:
                    self.latest = said
                elif "measured" in said:
                    self.results[said["measured"]] = said
                else:
                    self.heard.update(said)
                self.lock.notify_all()
            if "problem" in said:
                say("Native: " + said["problem"])
        self.stopping.set()
        with self.lock:
            self.lock.notify_all()

    def wait_for(self, test, seconds):
        with self.lock:
            self.lock.wait_for(lambda: test() or self.stopping.is_set(), seconds)
            return test()

    # ---------- what's playing

    def name_records(self):
        """The same as the app does, only simpler: a clip to Fidelity's server now and then, if you allowed that."""
        try:
            if not ask("/api/names", seconds=5).get("allowed"):
                return say("Naming records is off, so it keeps this cover.")
        except (OSError, ValueError):
            return say("Fidelity's server isn't answering, so it keeps this cover.")
        playing, since, pause = None, None, 10
        while not self.stopping.wait(1):
            if not self.latest.get("music"):
                since, playing, pause = None, None, 10
                continue
            since = since or time.monotonic()
            if time.monotonic() - since < pause:
                continue
            since = time.monotonic()
            try:
                self.heard.pop("clip", None)
                self.order("clip 8")
                if not self.wait_for(lambda: "clip" in self.heard, 5):
                    continue
                answer = ask("/api/identify", base64.b64decode(self.heard.pop("clip")))
                song = answer.get("song")
                pause = 60 if song else max(15, float(answer.get("retry_after") or 0))
                if not song or song.get("title") == playing:
                    continue
                playing = song["title"]
                album = ask("/api/album", {"song": song})["album"]
                say(f"Playing   {song['artist']}, {song['title']}")
                if file := picture(album.get("cover")):
                    self.order(f"cover {file}")
            except (OSError, ValueError, KeyError) as problem:
                pause = 30
                say(f"Couldn't name this one ({type(problem).__name__}). Trying again in a bit.")

    # ---------- the TV remote, and this keyboard

    def tv_remote(self):
        while not self.stopping.is_set():
            try:
                with local.open(SERVER + "/api/events", timeout=40) as stream:
                    event = ""
                    for raw in stream:
                        line = raw.decode(errors="replace").strip()
                        if line.startswith("event: "):
                            event = line[7:]
                        elif line.startswith("data: ") and event == "key":
                            if line[6:] in ("left", "right", "ok"):
                                self.order("next")
                            elif line[6:] == "back":
                                self.stopping.set()
                        if self.stopping.is_set():
                            return
            except OSError:
                if self.stopping.wait(5):
                    return

    def keyboard(self):
        for _ in sys.stdin:
            self.order("next")

    # ---------- the trial

    def measure(self):
        for name, visual, lines, seconds in TESTS:
            self.order(f"visual {visual}")
            self.order(f"height {lines}")
            if self.stopping.wait(1.5):
                return
            self.order(f"measure {name} {seconds}")
            if not self.wait_for(lambda name=name: name in self.results, seconds + 15):
                return
        self.order("height 0")

    def run(self, env):
        cover, whose = last_cover()
        room = load("heartbeat.json").get("room")
        command = [str(self.program), "--visual", "liquid", "--height", "720"]
        if cover:
            command += ["--cover", str(cover)]
        if isinstance(room, (int, float)):
            command += ["--room", str(room)]
        self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env)
        threading.Thread(target=self.listen, daemon=True).start()
        if not self.wait_for(lambda: "ready" in self.heard or "problem" in self.heard, 20) or "ready" not in self.heard:
            raise RuntimeError("The native program didn't start.")
        say(f"Graphics  {self.heard.get('chip')}, through {self.heard.get('driver')}")
        say(f"Mic       {self.heard.get('mic')}")
        say(f"Cover     {whose or 'none yet: play a record, or add one to ' + str(COVERS)}")
        say("\nMeasuring for about 45 seconds: Liquid twice, then your cover building itself. Play something.")
        for work in (self.name_records, self.tv_remote, *([self.keyboard] if sys.stdin.isatty() else [])):
            threading.Thread(target=work, daemon=True).start()
        self.measure()
        if self.results:
            say("\n" + report(self.results, web_liquid()))
            save(self.heard, self.results)
        if not self.stopping.is_set():
            say("\nIt stays on. Enter here, or left and right on the TV remote: the other visual. Ctrl+C here, or Back on the remote: stop.")
        self.stopping.wait()

    def close(self):
        self.stopping.set()
        if not self.process:
            return
        try:
            self.process.stdin.write("quit\n")
            self.process.stdin.flush()
        except (OSError, ValueError):
            pass
        for end in (lambda: None, self.process.terminate, self.process.kill):
            end()
            try:
                self.process.wait(4)
                break
            except subprocess.TimeoutExpired:
                continue


def report(results, web):
    """What it all means, to read or to paste."""
    out = [f"{'':24}{'on the TV':>12}{'a picture takes':>18}{'so at most':>13}"]

    def row(name, r):
        # Your cover uses as many grains as fit, so how many that is says more than how fast it could go.
        most = f"{r['grains']:>9,} grains" if r["visual"] == "build" else f"{1000 / max(0.1, r['cost_p95']):>9.0f} fps"
        out.append(f"{name:24}{r['fps']:>8.0f} fps{r['cost_p95']:>15.1f} ms{most}")

    out.append(f"{'Liquid, web':24}" + (f"{web[0]:>8.0f} fps  at {web[1]}p" if web else f"{30:>8} fps  at 720p, its limit"))
    for name, label in (("liquid720", "Liquid, native"), ("liquid1080", "Liquid, native"), ("build", "Your cover, native")):
        if r := results.get(name):
            row(f"{label} {r['height']}p", r)
    r = results.get("build") or next(iter(results.values()))
    out.append(f"The screen shows {r['hz']:.0f} pictures a second at {r['screen']}.")
    if r["hz"] < 50:
        out.append("That's the limit here: the Pi's screen setting. 1920x1080 at 60 would show more of what it can do.")
    return "\n".join(out)


def save(computer, results):
    try:
        (STATE / "native-trial.json").write_text(json.dumps({"time": time.time(), "chip": computer.get("chip"), "results": results}, indent=1))
    except OSError:
        pass


def main():
    env = desktop()
    if not env:
        sys.exit("The TV's desktop isn't running, so there's nowhere to show it. Turn the TV on, restart the Pi, and try again.")
    program = Path(os.environ.get("FIDELITY_NATIVE", HERE / "fidelity-native"))
    for number in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(number, lambda *_: sys.exit(1))  # so that the end below always happens
    was_on = systemctl("is-active", "--quiet", TV).returncode == 0
    trial, failed = Trial(program), None
    try:
        if was_on:
            say("Taking the normal Fidelity off the TV...")
            systemctl("stop", TV)
        trial.run(env)
    except KeyboardInterrupt:
        pass
    except (OSError, RuntimeError) as problem:
        failed = f"{problem}"
    finally:
        for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
            signal.signal(number, signal.SIG_IGN)  # nothing may come between here and the TV being back
        trial.close()
        if was_on:
            systemctl("start", TV)
            say("\nThe normal Fidelity is back on the TV.")
        else:
            say("\nStopped. The normal Fidelity wasn't on, so it's left off.")
    if failed:
        sys.exit(failed)


if __name__ == "__main__":
    main()
