#!/usr/bin/env python3
"""Native Fidelity: everything except the drawing and the listening, which fidelity-native does.

  app.py --service  as the TV's own service: how pi/fidelity.py starts it
  app.py            show it on the TV until Ctrl+C, and then put the service back
  app.py --any      the same, on whatever computer this is
  app.py speed      how smoothly it has been running, to read or to paste

It follows the record, fetches its cover and lyrics, and minds the menu, the TV's remote and phones. All of that goes
through Fidelity's own server, the same one the web version uses. The normal Fidelity comes back when this ends, however
it ends.
"""
import base64
import collections
import json
import os
import queue
import random
import secrets
import shutil
import socket
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import depth  # noqa: E402
import objects  # noqa: E402
import qr  # noqa: E402
from follow import Follow, plain  # noqa: E402
from known import Known  # noqa: E402
from suits import suits  # noqa: E402

STATE = Path(os.environ.get("FIDELITY_STATE", Path.home() / ".local/share/fidelity/state"))
COVERS = Path(os.environ.get("FIDELITY_COVERS", Path.home() / "fidelity-covers"))
VIDEOS = Path(os.environ.get("FIDELITY_VIDEOS", Path.home() / "fidelity-videos"))
RELEASE = (HERE.parent / "VERSION").read_text().strip() if "--service" in sys.argv and (HERE.parent / "VERSION").is_file() else None  # part of an installed Fidelity, and not a trial
DRM = Path(os.environ.get("FIDELITY_DRM", "/sys/class/drm"))
RUN = Path(os.environ.get("FIDELITY_RUN") or Path(os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}") / "fidelity")  # in memory
SERVER = "http://127.0.0.1:" + os.environ.get("FIDELITY_PORT", "8080")
TV = "fidelity-tv.service"
VISUALS = (("living-build", "Your cover", "build"), ("lavalamp", "Lava lamp", "lamp"), ("liquid", "Liquid", "liquid"), ("ridges", "Ridges", "ridges"), ("projectm", "projectM", "milk"))  # what phones call it, its name, and what fidelity-native calls it
CHOICES = {"Motion": ("Full", "Gentle"), "Now playing": ("Automatic", "Periodic", "Always", "Minimal"), "Idle": ("Clock", "Black", "Visual"), "Videos": ("In the cover", "Behind the cover", "Off"), "Look": ("Lines", "Ink", "Two sides"), "TV off after": ("15 minutes", "30 minutes", "1 hour", "Never")}
SIDES = "ABCDEFGH"
KEYS = ("up", "down", "left", "right", "ok", "back", "menu", "info", "lyrics")
LISTENS = ("mic", "known", "careful", "songs", "learn", "forget", "claps")  # orders for the process that listens
local = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def say(text=""):
    print(text, flush=True)


def hdmi_ports():
    """Read the actual KMS connector, not a desktop environment variable."""
    ports = []
    for folder in sorted(DRM.glob("card*-HDMI-A-*")):
        def read(name):
            try:
                return (folder / name).read_bytes()
            except OSError:
                return None
        status, edid, modes, enabled = (read(n) for n in ("status", "edid", "modes", "enabled"))
        if status is not None:
            ports.append({"name": folder.name, "status": status.decode(errors="replace").strip(),
                          "edid": None if edid is None else len(edid), "modes": None if modes is None else modes.decode(errors="replace").splitlines(),
                          "enabled": None if enabled is None else enabled.decode(errors="replace").strip()})
    return ports


def hdmi_ready(ports):
    # A forced KMS mode can legitimately have modes but no EDID.
    return not ports or any(p["status"] == "connected" and p["modes"] != [] for p in ports)


def drawing_env(env, ports):
    env = dict(env)
    if env.get("SDL_VIDEODRIVER") == "kmsdrm" and "SDL_KMSDRM_DEVICE_INDEX" not in env:
        connected = [p for p in ports if p["status"] == "connected"]
        if connected:
            port = max(connected, key=lambda p: bool(p["modes"]))
            env["SDL_KMSDRM_DEVICE_INDEX"] = port["name"].split("-", 1)[0][4:]
    return env


def dark():
    """Is the TV off, or its cable out? Only if this computer can tell."""
    try:
        found = [f.read_text().strip() for f in DRM.glob("card*-HDMI-A-*/status")]
    except OSError:
        return False
    return bool(found) and "connected" not in found


def installed():
    """The version that should be on the TV: pi/fidelity.py points at it."""
    try:
        return (STATE.parent / "current/VERSION").read_text().strip()
    except OSError:
        return None


def systemctl(*command):
    return subprocess.run(["systemctl", "--user", *command], text=True, capture_output=True)


def ask(path, body=None, seconds=12):
    data = body if body is None or isinstance(body, bytes) else json.dumps(body).encode()
    try:
        with local.open(urllib.request.Request(SERVER + path, data=data), timeout=seconds) as reply:
            answer = json.load(reply)
    except urllib.error.HTTPError as problem:
        try:
            answer = json.load(problem)
        except ValueError:
            raise OSError(f"The server said {problem.code}") from None
    if isinstance(answer, dict) and answer.get("error"):
        raise OSError(answer["error"])
    return answer


def load(path, usual):
    try:
        found = json.loads(path.read_text())
        return found if isinstance(found, type(usual)) else usual
    except (OSError, ValueError):
        return usual


def picture(address):
    """The file behind an address like /art/1234.jpg, or None."""
    path = urllib.parse.unquote(urllib.parse.urlsplit(address or "").path)
    for start, folder in (("/art/", STATE / "library/art"), ("/covers/", COVERS)):
        if path.startswith(start):
            file = (folder / path[len(start):]).resolve()
            if file.is_file() and file.is_relative_to(folder.resolve()) and file.suffix.lower() in (".jpg", ".jpeg", ".png"):
                return file


def last_cover():
    """The record played last, or else any cover of yours. None if there are none: it never makes one up."""
    for album in load(STATE / "library/albums.json", []):
        if file := picture(album.get("cover")):
            return file
    return next((f for f in sorted(COVERS.glob("*")) if f.suffix.lower() in (".jpg", ".jpeg", ".png")), None) if COVERS.is_dir() else None


def video_of(song):
    """Your own video of a song: a file called "Artist - Title" in the folder fidelity-videos, or in a folder in it."""
    if not song or not VIDEOS.is_dir():
        return None
    for file in sorted(VIDEOS.rglob("*")):
        artist, dash, title = file.stem.partition(" - ")
        if dash and file.suffix.lower() in (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi") and plain(title) == plain(song["title"]) and plain(artist) == plain(song["artist"]):
            return file


def object_of(record):
    """What's on the cover as a real thing, for the grains to build: "Artist - Album.shape" in fidelity-objects, made by objects.py."""
    return objects.made(record) if record and record.get("album") and record.get("artist") else None


def desktop():
    """Where the TV's desktop is. From SSH that has to be looked up."""
    env = dict(os.environ)
    if env.get("FIDELITY_DIRECT") == "1":  # there is none: pi/fidelity.py says that the screen is all ours
        for key in ("WAYLAND_DISPLAY", "DISPLAY", "XAUTHORITY"):
            env.pop(key, None)
        return {**env, "SDL_VIDEODRIVER": env.get("SDL_VIDEODRIVER", "kmsdrm")}
    for line in systemctl("show-environment").stdout.splitlines():
        key, _, value = line.partition("=")
        if key in ("WAYLAND_DISPLAY", "DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR"):
            env.setdefault(key, value)
    if env.get("WAYLAND_DISPLAY"):
        env.setdefault("SDL_VIDEODRIVER", "wayland,x11")
    return env if env.get("WAYLAND_DISPLAY") or env.get("DISPLAY") else None


class Settings:
    def __init__(self, path):
        self.path, self.all = path, load(path, {})

    def get(self, key, usual=None):
        return self.all.get(key, usual)

    def set(self, key, value):
        self.all[key] = value
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            fresh = self.path.with_suffix(".new")
            fresh.write_text(json.dumps(self.all, indent=1))
            fresh.replace(self.path)
        except OSError as problem:
            say(f"Couldn't save a setting: {problem}")


class Ear:
    music, gaps, db, floor = False, 0, -100.0, -55.0
    bpm = 0
    ago, perhaps = 0, False  # how long there has been a sound, and whether it might be music (while it isn't sure)


class Sides:
    """Which side is on. Catalogues don't say, so it's worked out from where a record stops: app/js/sides.js."""

    def __init__(self, settings):
        self.settings, self.last, self.album, self.index, self.starts = settings, None, None, -1, {}

    def read(self):
        marks = sorted(at for at in self.starts if at <= self.index)
        return self.starts[marks[-1]] if marks else None

    def stop(self, left, now):
        self.last = {"id": self.album["id"], "index": self.index, "left": left, "now": now, "side": self.read()} if self.album and self.index >= 0 else None
        self.album, self.index = None, -1

    def track(self, album, index, offset, now):
        self.album, self.index = album, index
        self.starts = {0: ["A", True], **{int(k): v for k, v in self.settings.get("sides", {}).get(str(album["id"]), {}).items()}}
        last, self.last = self.last, None
        if (last and index > 0 and last["id"] == album["id"] and last["index"] + 1 == index and last["left"] is not None and abs(last["left"]) <= 15
                and now - last["now"] < 240 and offset is not None and offset < 18 and index not in self.starts and last["side"]):
            letter = SIDES[SIDES.index(last["side"][0]) + 1:][:1]
            if letter and all(v[0] != letter for v in self.starts.values()):
                self.starts[index] = [letter, True]
                self.save()
        return self.read()

    def mark(self, by):
        if not self.album or self.index < 0:
            return
        labels = ["", *SIDES]
        letter = labels[(labels.index((self.read() or [""])[0]) + by) % len(labels)]
        self.starts = {at: v for at, v in self.starts.items() if at != self.index and v[0] != letter}
        if letter:
            self.starts[self.index] = [letter, False]
        elif not self.index:
            self.starts[0] = ["A", True]
        self.save()

    def save(self):
        self.settings.set("sides", {**self.settings.get("sides", {}), str(self.album["id"]): self.starts})


class Plays:
    """Counts what was really heard, if you turned that on: app/js/play-history.js."""

    def __init__(self, send):
        self.send = send
        self.clear()

    def clear(self):
        self.now, self.last = None, None

    def tick(self, now, checked, album, audible):
        passed, self.last = now - self.last if self.last is not None else 0, now
        if not checked or not audible:
            if self.now:
                self.now["audible"] = False
            return
        if not self.now or self.now["occurrence"] != checked["id"]:
            wall = time.time()
            self.now = {"occurrence": checked["id"], "id": secrets.token_urlsafe(16), "first": wall, "heard": 0, "sent": False, "audible": True,
                        "anchor": None if checked["began"] is None else wall - (now - checked["began"])}
        elif self.now["audible"] and 0 < passed <= 1:
            self.now["heard"] += passed
        self.now["audible"] = True
        song, length = checked["song"], checked["song"].get("seconds") or None
        if not self.now["sent"] and self.now["heard"] >= (min(length / 2, 240) if length else 240):
            self.now["sent"] = True
            self.send({"id": self.now["id"], "first_at": self.now["first"], "anchor": self.now["anchor"], "heard": self.now["heard"], "duration": length,
                       "song": {"artist": song["artist"], "title": song.get("recording_title") or song["title"], "provider_id": song.get("provider_id")},
                       "album": (album or {}).get("album") or "", "album_id": str((album or {}).get("id") or "")})


class Writer:
    """A hung graphics process must never block the audio/control loop on its stdin."""
    def __init__(self, process):
        self.process, self.queue = process, queue.Queue(maxsize=256)
        threading.Thread(target=self.run, daemon=True).start()

    def send(self, text):
        try:
            self.queue.put_nowait(text)
        except queue.Full:
            # Continuing with an arbitrarily truncated state is worse than restarting.
            if self.process.poll() is None:
                self.process.kill()

    def run(self):
        try:
            while (text := self.queue.get()) is not None:
                self.process.stdin.write(text + "\n")
                self.process.stdin.flush()
        except (OSError, ValueError):
            pass

    def close(self):
        try:
            self.queue.put_nowait(None)
        except queue.Full:
            pass  # killing the child unblocks its writer


class App:
    def __init__(self, program, env):
        self.program, self.env = program, env
        self.settings, self.ear, self.inbox, self.quit, self.gave_up = Settings(STATE / "native.json"), Ear(), queue.Queue(), False, False
        self.process, self.crashes, self.sent = None, [], {}
        self.step, self.last_words, self.milk_since = "", collections.deque(maxlen=60), None
        self.writer = self.audio = self.audio_writer = self.audio_rx = self.audio_tx = None
        self.audio_at = self.audio_retry = self.render_retry = 0
        self.hdmi_wait, self.hdmi_at, self.ports = None, 0, []
        self.screen_lost = False
        self.waiting, self.clip_wanted, self.clip_answer = {}, threading.Lock(), threading.Lock()
        self.look, self.stat, self.mic = {"accent": "rgb(227 160 75)", "card": "rgb(43 38 32)"}, {}, ""
        self.allowed, self.naming_problem = False, ""
        self.follow = self.record = None
        # The listener owns the playback timeline. Renderers can come and go.
        self.wall_origin = time.time() - time.monotonic()
        self.song_generation = 0
        self.sides, self.plays = Sides(self.settings), Plays(lambda event: self.work(lambda: ask("/api/listens", event)))
        self.lines, self.sung = [], (False, 0, 0)
        self.was_music, self.quiet_since, self.song_at, self.recalled = False, time.monotonic(), -1e9, -1e9
        self.awake, self.asking = time.monotonic() + 15, False
        self.menu, self.page, self.row, self.menu_until = False, "", "", 0
        self.code_until, self.choosing, self.albums = 0, False, None
        self.told, self.told_at, self.beat_at = "", 0, 0
        self.stage_busy = False
        self.profiles = []
        self.speeds, self.speed_at, self.stat_at = {}, time.monotonic(), time.monotonic()
        self.changed, self.checked = False, time.monotonic()
        self.blind = self.side_told = False
        self.wondered = -1e9
        self.alive_at, self.dark_since, self.born = 0, None, time.monotonic()
        self.safe = int(os.environ.get("FIDELITY_SAFE") or 0)  # 1: only the cover. 2: not even that. It has to draw something
        if self.safe:
            self.crashes = [time.monotonic()]
        self.wearing, self.depth_busy, self.depth_problem = None, threading.Lock(), ""
        self.video, self.playing, self.video_at = None, None, 0
        self.maker_at, self.making, self.sure_until = time.monotonic() + 90, {}, 0
        self.known, self.knows = Known(STATE / "known"), None
        self.mine, self.suited, self.shown, self.no_milk = False, None, [], False  # mine: someone picked the visual, for this record
        self.clapping = False
        self.tv, self.tv_at, self.tv_busy = {}, 0, False  # what the TV says about itself, if it shares its remote
        self.tv_asked, self.tv_left, self.music_since = False, None, None  # tv_left: someone switched it off during a record
        self.preset, self.preset_at, self.been, self.presets, self.misses = None, 0, [], None, 0

    # ---------- the drawing program

    def order(self, *parts):
        """Tell it something, but not twice."""
        text = "\t".join(str(p).replace("\t", " ").replace("\n", " ") for p in parts) if len(parts) > 1 else parts[0]
        if text.split(maxsplit=1)[0] in LISTENS and self.audio_writer:
            self.audio_writer.send(text)
        else:
            self.write(text)

    def show(self, what, *parts):
        if self.sent.get(what) != parts:
            self.sent[what] = parts
            self.order(what, *parts)

    def write(self, text):
        if self.writer:
            self.writer.send(text)

    def room(self):
        return self.settings.get("room", load(STATE / "heartbeat.json", {}).get("room"))

    def start_audio(self):
        if self.audio_tx is None:
            self.audio_rx, self.audio_tx = socket.socketpair(socket.AF_UNIX, socket.SOCK_DGRAM)
            self.audio_rx.setblocking(False)
            self.audio_tx.setblocking(False)
        fd = self.audio_tx.fileno()
        command = [str(self.program), "--owned", "--listen-only", "--audio-fd", str(fd)]
        if isinstance(room := self.room(), (int, float)):
            command += ["--room", str(room)]
        try:
            self.audio = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=self.env, pass_fds=(fd,))
        except OSError as error:
            say(f"Microphone process: {error}")
            self.audio_retry = time.monotonic() + 5
            return
        self.audio_writer = Writer(self.audio)
        self.audio_at = time.monotonic()
        threading.Thread(target=self.hear, args=(self.audio, True), daemon=True).start()
        self.order(f"careful {int(self.settings.get('careful', True))}")
        self.stop_clapping()
        self.open_known()

    def mind_audio(self, now):
        if not self.audio_tx:  # not running yet (also permits the small menu-only tests)
            return
        if self.audio and now - self.audio_at > 12 and self.audio.poll() is None:
            say("Microphone process stopped responding. Reconnecting.")
            self.audio.kill()
            self.audio_at = now
        if self.audio is None and now >= self.audio_retry:
            self.start_audio()

    def audio_ended(self, process):
        if process is not self.audio:
            return
        self.audio_writer.close()
        self.audio = self.audio_writer = None
        self.audio_retry = time.monotonic() + 2
        self.ear.music, self.ear.perhaps, self.ear.ago, self.ear.bpm = False, False, 0, 0
        self.ear.db = -100
        self.mic = "no microphone (reconnecting)"
        say("Microphone process stopped. Starting it again.")

    def start(self):
        self.sent, self.sung = {}, (False, 0, 0)
        milk = self.visual[2] == "milk" and not self.safe
        self.stat, self.stat_at, self.born = {}, time.monotonic(), time.monotonic()
        command = [str(self.program), "--owned", "--visual", "build" if milk or self.safe else self.visual[2]]  # projectM comes on with its first preset
        cover = None if self.safe > 1 else self.record and picture(self.record.get("cover")) or last_cover()
        if self.safe:
            command += ["--grains", "30000"]
        if cover:
            command += ["--cover", str(cover)]
            if (deep := self.depth_of(cover)) and not self.safe:
                command += ["--depth", str(deep)]
            if (thing := object_of(self.record)) and not self.safe:
                command += ["--object", str(thing)]
        room = self.room()
        if isinstance(room, (int, float)):
            command += ["--room", str(room)]
        fd = self.audio_rx.fileno()
        command += ["--audio-fd", str(fd)]
        # Drop the previous renderer's backlog; the audio worker continues to record.
        for _ in range(128):
            try:
                self.audio_rx.recv(8192)
            except BlockingIOError:
                break
        try:
            self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors="replace",
                                            env=drawing_env(self.env, hdmi_ports()), pass_fds=(fd,))
        except OSError as error:
            say(f"Drawing program: {error}")
            self.render_retry = time.monotonic() + 5
            return
        self.writer = Writer(self.process)
        self.step, self.last_words, self.milk_since = "", collections.deque(maxlen=60), None
        threading.Thread(target=self.hear, args=(self.process,), daemon=True).start()
        threading.Thread(target=self.overhear, args=(self.process, self.last_words), daemon=True).start()
        self.screen_lost = False
        self.order(f"gentle {int(self.choice('Motion') == 'Gentle')}")
        self.order(f"chill {int(bool(self.settings.get('chill')))}")
        self.order(f"delay {self.settings.get('delay', 0)}")
        self.playing = self.preset = None
        if milk:
            self.change_preset()
        self.wearing = cover
        self.look_deeper()

    def hear(self, process, audio=False):
        for line in process.stdout:
            try:
                said = json.loads(line)
            except ValueError:
                continue
            if audio and "clip" in said:
                with self.clip_answer:
                    if process is self.audio and said.get("request") == self.waiting.get("request"):
                        self.waiting["clip"] = said
                        self.waiting["event"].set()
            elif "clip" not in said:
                self.inbox.put(("audio" if audio else "render", process, said))
        process.wait()
        self.inbox.put(("audio-ended" if audio else "ended", process))

    @staticmethod
    def overhear(process, words):
        """What the graphics driver complains about, and where it was when it crashed."""
        for line in process.stderr:
            words.append(line.rstrip()[:300])
            print(line, end="", file=sys.stderr, flush=True)

    def remember_the_crash(self, process):
        """Kept for `fidelity projectm`, so that nobody has to catch it in the act."""
        code = process.returncode
        try:
            why = signal.Signals(-code).name if code and code < 0 else f"ended with {code}"
        except ValueError:
            why = str(code)
        if why == "SIGKILL":
            why = "SIGKILL: it stood still and was stopped, or the computer was out of memory"
        milk = self.visual[2] == "milk"
        crash = {"time": time.time(), "version": version(), "why": why, "visual": self.visual[2], "preset": self.preset_name if milk and self.preset is not None else None,
                 "step": self.step, "said": list(self.last_words)[-40:]}  # fmt: skip
        try:
            (STATE / "native-crash.json").write_text(json.dumps({"crashes": [crash, *load(STATE / "native-crash.json", {}).get("crashes", [])][:5]}, indent=1))
        except OSError:
            pass
        say(f"It stopped: {why}. {self.step}")

    def ended(self, process):
        if process is not self.process or self.quit:
            return
        now = time.monotonic()
        if not self.screen_lost and not self.blind:
            self.remember_the_crash(process)
            if self.step.startswith("projectM") and self.milk_since is None:
                # It never got going. So no more of it by itself, until it has worked once: see change_preset().
                self.settings.set("milk works", False)
        self.writer.close()
        self.process = self.writer = None
        self.stat = {}
        if self.blind or self.screen_lost or (RELEASE and dark()):
            # No display is not a bad preset. Retry without blocking recognition.
            self.blind = False
            self.render_retry = now + 2
            return
        if self.preset and now - self.preset_at < 20:  # it was probably this preset
            self.settings.set("bad presets", [*self.settings.get("bad presets", []), self.preset][-200:])
        self.crashes = [t for t in self.crashes if now - t < 600] + [now]
        if len(self.crashes) > 1:  # not what it was doing, then
            self.safe = min(2, len(self.crashes) - 1)
            say(f"Starting it in a simpler way ({self.safe}).")
        if len(self.crashes) > 5:
            say("The drawing program keeps stopping.")
            self.quit = self.gave_up = True
        else:
            say("The drawing program stopped. Starting it again.")
            self.render_retry = now + 1

    # ---------- jobs that take a while, off this thread

    def work(self, job, then=None):
        def run():
            try:
                answer = job()
            except Exception as problem:
                answer = problem
            self.inbox.put(("then", then, answer))
        threading.Thread(target=run, daemon=True).start()

    def identify(self, seconds):
        with self.clip_wanted:
            writer = self.audio_writer
            if not self.allowed or not writer:
                raise OSError("Microphone or recognition unavailable")
            with self.clip_answer:
                event = threading.Event()
                token = secrets.token_hex(8)
                self.waiting = {"event": event, "request": token}
            writer.send(f"clip {seconds:.2f} {token}")
            if not event.wait(5):
                with self.clip_answer:
                    self.waiting = {}
                raise OSError("Not enough fresh microphone audio")
            with self.clip_answer:
                clip, self.waiting = self.waiting["clip"], {}
        if not self.allowed or clip["seconds"] < 2.8:
            raise OSError("Not enough fresh microphone audio")
        answer = ask("/api/identify", base64.b64decode(clip["clip"]), 72)
        return {**answer, "at": clip["from"], "duration": clip["seconds"]}

    # ---------- the record

    # ---------- the TV itself, over HDMI-CEC: box/remote.py

    def tell_tv(self, what):
        def then(answer):
            self.tv_busy = False
            if isinstance(answer, dict):
                before, self.tv = self.tv, answer
                # Off, and not by us: whoever did that is done with it for now.
                if before.get("power") == "on" and answer.get("power") == "off" and answer.get("answer") != "off" and self.ear.music:
                    self.tv_left = time.monotonic()
        self.tv_busy = True
        self.work(lambda: ask("/api/tv", {"do": what}, 4), then)

    def mind_the_tv(self, now):
        """On when a record starts, and off again a while after it. It only wakes a TV that is off, and only switches off one that it woke."""
        music = self.ear.music
        self.music_since = (self.music_since or now) if music else None
        if music:
            if self.tv_left:
                self.tv_left = now  # it's still that record, or the next side of it
        else:
            self.tv_asked = False
            if self.tv_left and now - self.tv_left > 1800:
                self.tv_left = None
        if self.tv_busy or not RELEASE:
            return
        if music and not self.tv_asked and not self.tv_left and self.settings.get("needle", True):
            # A record that it knows is enough. Anything else has to go on for a while: bells aren't a record.
            if (self.knows and now - self.knows[2] < 2) or (self.follow and self.follow.verified) or now - self.music_since > 10:
                self.tv_asked = True
                if self.tv.get("power") != "on":
                    return self.tell_tv("on")
        after = {"15 minutes": 900, "30 minutes": 1800, "1 hour": 3600}.get(self.choice("TV off after"))
        if after and self.tv.get("woke") and not music and now - max(self.quiet_since, self.awake) > after:
            self.tv["woke"] = False
            return self.tell_tv("off")
        if now - self.tv_at > 5:
            self.tv_at = now
            self.tell_tv("status")

    def ask_if_music(self):
        """Only drums, or only a voice? Then it can't be sure by itself. If Shazam knows it, it's music. At most once in
        ten minutes: a long talk shouldn't keep sending clips."""
        ear, now = self.ear, time.monotonic()
        if now - self.wondered < 600 or ear.music or not ear.perhaps or not self.allowed:
            return
        self.wondered = now
        onset = now - ear.ago

        def then(answer):
            if (self.allowed and not isinstance(answer, Exception) and answer.get("song") and self.ear.ago
                    and not self.ear.music and abs(time.monotonic() - self.ear.ago - onset) < 2):
                self.order("known")
        self.work(lambda: self.identify(7), then)

    def open_known(self):
        on = self.settings.get("remember", True)
        self.order("songs", self.known.folder) if on else self.order("songs ")

    def learn(self, found, began, since, until):
        """This was playing between those moments, for sure. So next time it's known right away."""
        f = self.follow

        def later():  # the album is only there once the song is settled
            if self.settings.get("remember", True) and f is self.follow and f.album and f.track_of(found):
                for gone in self.known.learn(found, f.album, self.ear.bpm):
                    self.order("forget", gone)
                self.order("learn", self.known.name(found), f"{began:.3f}", f"{since:.3f}", f"{until:.3f}")
        if f and f.album and f.track_of(found):
            later()
        else:
            self.inbox.put(("then", lambda _: later(), None))

    def recall(self):
        knows, self.knows = self.knows, None
        if knows and self.follow and self.settings.get("remember", True) and time.monotonic() - knows[2] < 1.2 and (song := self.known.of(knows[0])):
            self.known.heard(knows[0])
            self.follow.recall(*song, knows[1])

    def suit(self):
        """Picks a visual that goes with this song. The first of a record is its cover, and so is one with an object or a video."""
        f = self.follow
        if not self.settings.get("auto", True) or self.safe or self.mine or self.menu or not f or not f.song or self.suited == f.song["title"]:
            return
        first, self.suited = self.suited is None, f.song["title"]
        which = "build" if first or self.video or object_of(self.record) else suits(f.song, (f.album or {}).get("genre"), self.known.bpm(f.song), self.shown, ("milk",) if self.no_milk or not self.settings.get("milk works") else ())
        self.shown = [which, *self.shown][:3]
        self.put(next(v for v in VISUALS if v[2] == which))

    def side_over(self):
        """The record stopped. If that's where a side ends, say what's next; after the last one, it blows away."""
        f = self.follow
        if not f or not f.album or not f.song or self.asking:
            return
        at, length, side = f.position(), f.song.get("seconds"), self.sides.read()
        if at is None or not length or length - at > 25:  # someone took the needle off
            return
        if not f.next_track() and f.track_of(f.song):
            self.order("leave")
        elif side and side[0] in SIDES[:-1]:
            self.tip(f"Side {side[0]} is over   ·   {SIDES[SIDES.index(side[0]) + 1]} is next", 75)
            self.side_told = True

    def start_naming(self):
        self.song_generation += 1
        self.follow, self.record, self.lines = None, None, []
        self.plays.clear()
        if not self.allowed:
            return
        quietly = lambda job: self.work(job)  # noqa: E731
        self.follow = Follow(
            self.ear, time.monotonic, self.work, self.identify,
            lambda song, heard, wrong: ask("/api/album", {"song": song, "heard": heard, "wrong": wrong}),
            self.on_album, self.on_track,
            on_soon=lambda song: quietly(lambda a=self.follow.album: self.fetch_lyrics(a, song)),
            expect=lambda song, heard: quietly(lambda: ask("/api/album", {"song": song, "heard": heard, "maybe": True})),
            confirm=lambda song: quietly(lambda: ask("/api/confirmed", {"song": song})), learn=self.learn)  # fmt: skip

    def on_album(self, album, song):
        self.record = {**album, "track": song["title"]}
        file = picture(album.get("cover"))
        self.wear(file)
        self.begin_song()

    def on_track(self, song):
        if not self.record and self.follow and self.follow.album:
            return self.on_album(self.follow.album, song)
        if self.record:
            self.record["track"] = song["title"]
        self.begin_song()

    def begin_song(self):
        self.song_generation += 1
        generation = self.song_generation
        self.song_at, self.recalled = time.monotonic(), -1e9
        f = self.follow
        if f.verified:
            self.order("known")  # whatever it sounds like
        self.sides.track(f.album, f.index, f.position(), time.monotonic())
        self.lines, self.video = [], video_of(f.song)
        self.suit()
        album, song = f.album, f.song

        def sing(answer):
            if isinstance(answer, Exception):
                say(f"Lyrics: {answer}")
            elif self.follow is f and self.song_generation == generation and self.follow.song:
                self.lines = answer.get("lines") or []
        self.work(lambda: self.fetch_lyrics(album, song), sing)

    @staticmethod
    def fetch_lyrics(album, song):
        return ask("/api/lyrics?" + urllib.parse.urlencode({"artist": song["artist"], "title": song["title"], "album": album["album"], "seconds": song.get("seconds") or 0}), seconds=40)

    # ---------- how deep the cover is

    def depth_of(self, cover):
        file = cover and self.settings.get("depth", True) and depth.kept(STATE / "native-depth", cover)
        return file if file and file.exists() else None

    def wear(self, file):
        self.wearing = file
        file = None if self.safe > 1 else file
        deep, thing = (None, None) if self.safe else (self.depth_of(file), file and object_of(self.record))
        self.order("cover", file, deep or "", thing or "") if deep or thing else self.order(f"cover {file or ''}")
        self.look_deeper()

    @staticmethod
    def run_depth(python, *what):
        done = subprocess.run([str(python), str(HERE / "depth.py"), *map(str, what)], text=True, capture_output=True, timeout=1800)
        if done.returncode:
            raise OSError((done.stderr.strip().splitlines() or ["it stopped"])[-1][:120])
        return done.stdout.strip()

    def get_ready(self):
        """What depth and objects are worked out with. Only one job at a time may be in here."""
        home = STATE / "native-depth"
        if not (home / "ready").exists():
            self.inbox.put(("tip", "Getting real depth ready for your covers. It’s 140 MB, only this once."))
            self.run_depth(sys.executable, "ready", home)
            (home / "ready").touch()

    def look_deeper(self):
        """Works it out in the background, once for each cover. The first time, it fetches what it needs for that."""
        cover, home = self.wearing, STATE / "native-depth"
        if not cover or not self.settings.get("depth", True) or self.depth_of(cover) or self.depth_problem:
            return

        def job():
            with self.depth_busy:
                if cover != self.wearing:
                    return None  # the record was changed while this waited
                self.get_ready()
                return self.run_depth(home / "env/bin/python", "read", home, cover)

        def then(answer):
            if isinstance(answer, Exception):
                self.depth_problem = str(answer)
                say(f"Depth: {answer}")
                self.tip("Couldn’t get real depth ready. Covers use their light and dark instead.", 6)
            elif answer and cover == self.wearing and self.settings.get("depth", True):
                self.order(f"depth {answer}")
        self.work(job, then)

    def flip_auto(self, by):
        self.settings.set("auto", not self.settings.get("auto", True))
        self.mine = False

    def flip_remember(self, by):
        self.settings.set("remember", not self.settings.get("remember", True))
        self.open_known()

    def move_delay(self, by=0, to=None):
        self.settings.set("delay", max(0, min(500, self.settings.get("delay", 0) + by * 10 if to is None else to)))
        self.order(f"delay {self.settings.get('delay')}")
        self.video_at = 0

    def clap(self):
        """The TV shows a ring, you clap along, and the microphone hears how late that is."""
        if self.ear.music:
            return self.tip("Lift the needle first: it has to hear you clap.", 5)
        self.open_menu(False)
        self.clapping = True
        self.order("claps 1")

    def stop_clapping(self):
        if self.clapping:
            self.clapping = False
            self.order("ring ")

    def clapped(self, said):
        if not self.clapping:
            return
        self.stop_clapping()
        self.awake = time.monotonic() + 15
        if not said["claps"]:
            return self.tip("Couldn’t hear a steady clap. Try it closer to the microphone.", 7)
        self.move_delay(to=round(said["delay"]))
        self.tip(f"Your TV is {self.settings.get('delay')} ms behind. Beats and lyrics now make up for that.", 7)

    def flip_careful(self, by):
        self.settings.set("careful", not self.settings.get("careful", True))
        self.order(f"careful {int(self.settings.get('careful'))}")

    def flip_chill(self, by):
        self.settings.set("chill", not self.settings.get("chill"))
        self.order(f"chill {int(self.settings.get('chill'))}")

    def flip_depth(self, by):
        self.settings.set("depth", not self.settings.get("depth", True))
        self.depth_problem = ""
        self.order(f"depth {self.depth_of(self.wearing) or ''}")
        self.look_deeper()

    # ---------- objects: what's on a cover, as a real thing

    def make_objects(self, pick=None):
        """Has objects.py look for new records on your Discogs, or has it make one you picked. It minds the money."""
        def job():
            with self.depth_busy:
                self.get_ready()
            what = ["--pick", pick["artist"], pick["album"], str(picture(pick.get("cover")) or "")] if pick else []
            with subprocess.Popen([str(STATE / "native-depth/env/bin/python"), str(HERE / "objects.py"), "run", *what], text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as worker:
                for line in worker.stdout:
                    self.inbox.put(("object", line))
                problem = worker.stderr.read().strip().splitlines()
            if worker.returncode:
                raise OSError((problem or ["it stopped"])[-1][:160])

        def then(answer):
            if isinstance(answer, Exception):
                self.making = {}
                say(f"Objects: {answer}")
                if pick:
                    self.tip(f"Couldn’t make it: {answer}", 6)
        self.work(job, then)

    def object_said(self, line):
        try:
            said = json.loads(line)
        except ValueError:
            return
        say(f"Objects: {line.strip()}")
        name, here = said.get("making") or said.get("made") or said.get("failed"), self.record
        about = {"artist": said.get("artist") or "", "album": name or ""}
        if "making" in said:
            self.making = about
        elif "made" in said:
            self.making = {}
            self.tip(f"{name} is now a 3D object.", 6)
            if here and here.get("artist") and objects.key_of(here) == objects.key_of(about):
                self.order(f"object {said['file']}")
        elif "failed" in said:
            self.making = {}
            self.tip(f"No 3D object for {name}. {said['why']}", 8)
        elif "waiting" in said and self.making:
            self.making = {}
            self.tip(f"That’s all {said['most']} for this month. It’s on the list for the next one.", 8)
        elif "problem" in said:
            if self.making:
                self.tip(f"No 3D object yet. {said['problem']}", 8)
            self.making = {}

    def pick_object(self, by):
        now, record = time.monotonic(), dict(self.record)
        if now > self.sure_until:
            self.sure_until = now + 12
            return self.tip("This sends the cover to Tripo and costs about 30 credits. Press again to do it.", 12)
        self.sure_until, self.making = 0, record
        self.tip("Making a 3D object. It takes a few minutes, and comes on by itself.", 6)
        self.make_objects(record)

    # ---------- your own videos

    def video_key(self):
        song = self.follow.song
        return plain(song["artist"]) + " - " + plain(song["title"])

    def move_video(self, by):
        times = self.settings.get("video timing", {})
        self.settings.set("video timing", {**times, self.video_key(): round(times.get(self.video_key(), 0) + by * 0.25, 2)})
        self.video_at = 0

    def play_video(self):
        f, now, place = self.follow, time.monotonic(), CHOICES["Videos"].index(self.choice("Videos")) + 1
        at = f.position() if f and f.song else None
        on = self.video and not self.safe and self.ear.music and at is not None and place < 3 and self.visual[2] == "build"
        if on and not shutil.which("ffmpeg"):
            self.video = None
            return self.tip("Your videos need ffmpeg:  sudo apt install ffmpeg", 10)
        if on:
            at += self.settings.get("video timing", {}).get(self.video_key(), 0) + self.settings.get("delay", 0) / 1000
        wanted = (self.video, place) if on else None
        if wanted != self.playing:
            self.playing, self.video_at = wanted, now
            self.order("video", self.video, f"{at:.3f}", place) if on else self.order("video ")
        elif on and now - self.video_at > 2:
            self.video_at = now
            self.order(f"at {at:.3f}")

    # ---------- projectM's presets

    def mind_the_milk(self, said):
        """projectM has to show that it runs here, before it gets presets from the collection, or is picked for a song."""
        if said.get("visual") != "milk":
            self.milk_since = None
        elif self.milk_since is None:
            self.milk_since = time.monotonic()
        elif not self.settings.get("milk works") and time.monotonic() - self.milk_since > 20:
            self.settings.set("milk works", True)

    def change_preset(self, by=1):
        """The next one, or the one before. The ones here, yours in state/projectm, and those in state/projectm.zip."""
        before = self.been[-2] if by < 0 and len(self.been) > 1 else None
        self.preset_at = time.monotonic()

        def job():
            if self.presets is None:
                own = [*(HERE / "presets").glob("*.milk"), *(STATE / "projectm").glob("*.milk")]
                pack = 0
                try:
                    pack = sum(n for _, n in ask("/api/projectm/pack").get("groups", []))
                except (OSError, ValueError, AttributeError):
                    pass
                self.presets = [*map(str, sorted(own)), *range(pack)]
            if not self.settings.get("milk works") and before is None:  # start with one of ours: no shaders of its own, so it asks the least
                bad = self.settings.get("bad presets", [])
                if mine := next((str(p) for p in sorted((HERE / "presets").glob("*.milk")) if str(p) not in bad), None):
                    return mine, Path(mine).stem, mine
            bad = self.settings.get("bad presets", [])
            left = [p for p in self.presets if p not in bad and p not in self.been[-min(50, len(self.presets) // 2):]]
            which = before if before is not None else random.choice(left or self.presets)
            if isinstance(which, str):
                return which, Path(which).stem, which
            name, text = ask(f"/api/projectm/pack/{which}")
            file = STATE / "native-preset.milk"
            file.write_text(text, "utf-8")
            return which, name, str(file)

        def then(answer):
            if isinstance(answer, Exception):
                return say(f"Preset: {answer}")
            if self.visual[2] != "milk":
                return
            self.preset, self.preset_name, file = answer
            self.preset_at = time.monotonic()
            self.been = self.been[:-2] if before is not None else self.been
            self.been = [*self.been, self.preset][-200:]
            self.order(f"preset {file}")
        self.work(job, then)

    def preset_loaded(self, said):
        if self.visual[2] != "milk":
            return
        if said["preset"]:
            self.misses = 0
            return self.show("visual", "milk")
        say(f"Preset {self.preset_name}: {said['why']}")
        self.misses += 1
        self.settings.set("bad presets", [*self.settings.get("bad presets", []), self.preset][-200:])
        if "preset" in said["why"] and self.misses < 8:
            return self.change_preset()
        self.misses, self.no_milk = 0, True
        self.put(VISUALS[0])
        self.tip(f"projectM isn’t working here: {said['why']}", 6)

    def change_album(self, by, pick=None):
        f = self.follow
        if not f or not f.album or self.choosing:
            return
        self.choosing, song, album = True, f.song, f.album

        def job():
            others = f.others or ask("/api/album", {"song": song, "others": True}, 40)["others"]
            if len(others) < 2:
                return "This song isn’t on any other album I can find."
            here = next((i for i, o in enumerate(others) if o["id"] == album["id"]), -1)
            right = next((o for o in others if o["id"] == pick), None) if pick else others[(here + by) % len(others)]
            return right and (ask("/api/album", {"song": song, "wrong": album["id"], "right": right}, 40)["album"], others)

        def then(answer):
            self.choosing = False
            if isinstance(answer, (Exception, str)):
                self.tip(answer if isinstance(answer, str) else f"Couldn’t change the album: {answer}")
            elif answer and self.follow is f and f.album is album and f.song and f.song["title"] == song["title"]:
                f.correct(*answer)
                self.known.belongs(f.checked["clip"]["found"] if f.checked else f.song, answer[0])
                self.on_album(answer[0], f.song)
        self.work(job, then)

    def allow(self, yes):
        def then(answer):
            if isinstance(answer, Exception):
                return self.tip(f"Couldn’t change that: {answer}")
            self.names(answer)
            self.tip("Fidelity will name your records. The first time, it needs a minute to get ready." if yes else "Records won’t be named. You can change this in the menu.", 6)
        self.work(lambda: ask("/api/names", {"allowed": yes}), then)

    def names(self, answer):
        if isinstance(answer, Exception):
            return
        before, self.allowed, self.naming_problem = self.allowed, answer.get("allowed"), answer.get("problem") or ""
        if before != self.allowed or (self.allowed and not self.follow):
            self.start_naming()
        elif answer.get("ready") and self.follow:
            self.follow.retry()

    # ---------- settings and the menu

    def choice(self, name):
        value = self.settings.get(name)
        return value if value in CHOICES[name] else CHOICES[name][0]

    @property
    def visual(self):
        return next((v for v in VISUALS if v[0] == self.settings.get("visual")), VISUALS[0])

    def choose(self, which):
        """Someone wants this one. It stays until the record is over, even if Fidelity picks them."""
        self.mine = True
        if which != self.visual and self.now_playing() and self.choice("Now playing") != "Minimal":
            # Make the existing identity visible in the new visual, not a new song.
            self.recalled = time.monotonic()
        self.put(which)
        self.tip(which[1], 1.8)

    def put(self, which):
        if which == self.visual and self.sent.get("visual", (which[2],)) == (which[2],):
            return
        self.settings.set("visual", which[0])
        if which[2] == "milk":
            self.change_preset()  # it comes on with it
        else:
            self.preset = None
            self.show("visual", which[2])

    def rows(self):
        def flip(key, usual):
            return lambda by: self.settings.set(key, not self.settings.get(key, usual))

        def step(name):
            def change(by):
                values = CHOICES[name]
                self.settings.set(name, values[(values.index(self.choice(name)) + by) % len(values)])
                if name == "Motion":
                    self.order(f"gentle {int(self.choice(name) == 'Gentle')}")
                if name == "Now playing":
                    self.song_at = time.monotonic()
            return change

        at, side = VISUALS.index(self.visual), self.sides.read()
        # The first word says where it is: in the menu itself, or behind one of its rows.
        this, more = "This record", "Settings"
        rows = [
            ("", "Visual", self.visual[1], None, lambda by: self.choose(VISUALS[(at + by) % len(VISUALS)])),
            *([("", "Look", self.choice("Look"), None, step("Look"))] if self.visual[2] == "ridges" else []),
            *([("", "Preset", self.preset_name if self.preset is not None else "Loading", None, self.change_preset)] if self.visual[2] == "milk" else []),
            ("", "Pick for me", None, self.settings.get("auto", True), self.flip_auto),
            ("", "Lyrics", None, self.settings.get("lyrics", True), flip("lyrics", True)),
            ("", "Info card", self.choice("Now playing"), None, step("Now playing")),
        ]
        about = []
        if self.follow and self.record:
            name = "Changing" if self.choosing else self.follow.album["album"] if self.follow.album else "Finding out" if self.ear.music else "Nothing playing"
            about.append((this, "Album", name, None, self.change_album))
        if self.record and side:
            about.append((this, "Side starts here", f"Side {side[0]}{'?' if side[1] else ''}", None, self.sides.mark))
        if self.record and self.record.get("artist") and objects.KEYS.exists() and not object_of(self.record):
            busy = self.making and objects.key_of(self.making) == objects.key_of(self.record)
            about.append((this, "Making a 3D object" if busy else "Make 3D object", None, None, (lambda by: None) if busy else self.pick_object))
        if self.video and self.follow and self.follow.song:
            about.append((this, "Video timing", f"{self.settings.get('video timing', {}).get(self.video_key(), 0):+.2f} s", None, self.move_video))
        return [*rows, *about,
            *([("", this, self.record["album"], None, None)] if about else []),
            ("", "Phone remote", None, None, lambda by: self.invite()),
            ("", more, None, None, None),
            (more, "Motion", self.choice("Motion"), None, step("Motion")),
            (more, "Lyrics in grains", None, self.settings.get("written", True), flip("written", True)),
            (more, "React to drops", None, not self.settings.get("chill"), self.flip_chill),
            (more, "Real depth", None, self.settings.get("depth", True), self.flip_depth),
            (more, "Your videos", self.choice("Videos"), None, step("Videos")),
            (more, "Name my records", None, bool(self.allowed), lambda by: self.allow(not self.allowed)),
            (more, "Only move to music", None, self.settings.get("careful", True), self.flip_careful),
            (more, "Know my records", None, self.settings.get("remember", True), self.flip_remember),
            (more, "Listening history", None, self.settings.get("history", False), flip("history", False)),
            (more, "When it's quiet", self.choice("Idle"), None, step("Idle")),
            (more, "TV on with the needle", None, self.settings.get("needle", True), flip("needle", True)),
            (more, "TV off after", self.choice("TV off after"), None, step("TV off after")),
            (more, "TV timing", f"{self.settings.get('delay', 0)} ms", None, self.move_delay),
            (more, "Set timing by clapping", None, None, lambda by: self.clap()),
            (more, "Reconnect microphone", None, None, lambda by: (self.order("mic"), self.tip("Reconnecting the microphone", 2.5))),
            (more, "Details", None, self.settings.get("details", False), flip("details", False)),
            *([] if RELEASE else [(more, "Web version", None, None, lambda by: setattr(self, "quit", True))]),
        ]  # fmt: skip

    def open_menu(self, on=True):
        self.menu, self.page, self.row = on, "", ""
        self.menu_until = time.monotonic() + 30

    def menu_state(self):
        rows = self.rows()
        here = [r for r in rows if r[0] == self.page]
        if not here:  # that record is over
            self.page = ""
            here = [r for r in rows if not r[0]]
        row = next((r for r in here if r[1] == self.row), here[0])
        self.row = row[1]
        return here, row

    def menu_key(self, key):
        self.menu_until = time.monotonic() + 30
        here, row = self.menu_state()
        if key == "menu" or (key == "back" and not self.page):
            self.open_menu(False)
        elif key == "back":
            self.page, self.row = "", self.page
        elif key in ("up", "down"):
            self.row = here[(here.index(row) + (1 if key == "down" else -1)) % len(here)][1]
        elif row[4] is None:  # there is more behind it
            if key in ("ok", "right"):
                self.page, self.row = row[1], ""
        elif key in ("left", "right", "ok") and (key == "ok" or row[2] is not None or row[3] is not None):  # only OK presses buttons
            row[4](-1 if key == "left" else 1)

    def draw_menu(self):
        if not self.menu:
            return self.show("menu", 0)
        here, _ = self.menu_state()
        kind = lambda value, on, act: "open" if act is None else "toggle" if on is not None else "step" if value is not None else "action"  # noqa: E731
        self.show("menu", 1, self.page or "Menu", "Listening" if self.ear.music else "Quiet", "↑ ↓  Move    ← →  Change    OK  Open", "Back  Menu" if self.page else "Back  Close",
                  *("\x1f".join(("r", name, value or "", kind(value, on, act), str(int(bool(on))), str(int(name == self.row)))) for _, name, value, on, act in here))  # fmt: skip

    def tip(self, text, seconds=4):
        self.order("tip", text, seconds)

    def invite(self):
        self.open_menu(False)

        def then(answer):
            if isinstance(answer, Exception) or answer.get("problem"):
                text, n, bits = str(answer if isinstance(answer, Exception) else answer["problem"]), 0, ""
            else:
                grid = qr.code(answer["url"])
                n = len(grid) + 8  # the quiet border a camera needs
                bits = "".join("1" if 4 <= y < n - 4 and 4 <= x < n - 4 and grid[y - 4][x - 4] else "0" for y in range(n) for x in range(n))
                text = f"On the same Wi-Fi as this TV ({urllib.parse.urlsplit(answer['url']).netloc})."
            self.code_until = time.monotonic() + 120
            self.order("code", 1, n, bits, text)
        self.work(lambda: ask("/api/phones"), then)

    def hide_code(self):
        self.code_until = 0
        self.order("code", 0)

    # ---------- buttons

    def press(self, key):
        now = time.monotonic()
        idle, self.awake = self.idle(), now + 15
        if idle:
            return  # the first press only wakes it
        if self.clapping:
            self.stop_clapping()
            return self.order("claps 0")
        if self.code_until:
            return self.hide_code()
        if self.menu and key not in ("info", "lyrics"):
            return self.menu_key(key)
        if self.asking and key in ("ok", "back"):
            return self.answer(key == "ok")
        if key == "ok" and self.record and self.ear.music and not self.card_on():
            self.recalled = now
        elif key in ("left", "right"):
            self.choose(VISUALS[(VISUALS.index(self.visual) + (1 if key == "right" else -1)) % len(VISUALS)])
        elif key == "lyrics":
            self.settings.set("lyrics", not self.settings.get("lyrics", True))
            self.tip(f"Lyrics {'on' if self.settings.get('lyrics') else 'off'}", 1.5)
        elif key == "info":
            self.settings.set("details", not self.settings.get("details", False))
        elif key != "back":
            self.open_menu()

    def answer(self, yes):
        self.asking = False
        self.allow(yes)

    def phone(self, sent):
        self.awake = time.monotonic() + 15
        what = sent.get("do")
        if what == "hello" and self.code_until:
            self.hide_code()
            self.tip("Phone connected.")
        elif what == "key" and sent.get("key") in KEYS:
            self.press(sent["key"])
        elif what == "scene":
            if found := next((v for v in VISUALS if v[0] == sent.get("id")), None):
                self.choose(found)
        elif what == "row":
            if row := next((r for r in self.rows() if r[1] == sent.get("name") and r[1] != "Phone remote" and r[4]), None):
                row[4](-1 if sent.get("by") == -1 else 1)
        elif what == "names" and self.asking:
            self.answer(bool(sent.get("allowed")))
        elif what == "albums" and self.follow and self.follow.song:
            song, f = self.follow.song, self.follow

            def then(found):
                self.albums = None if isinstance(found, Exception) else (song["title"], [{k: o.get(k) for k in ("id", "album", "year", "picture")} for o in found])
            self.work(lambda: f.others or ask("/api/album", {"song": song, "others": True}, 40)["others"], then)
        elif what == "album" and sent.get("id"):
            self.change_album(0, sent["id"])
            self.albums = None

    # ---------- what the TV shows now

    def card_on(self):
        now, mode = time.monotonic(), self.choice("Now playing")
        if now - self.recalled < 15 or mode == "Always":
            return True
        age = now - self.song_at
        return {"Minimal": False, "Periodic": age % 120 < 15}.get(mode, age < 60)

    def idle(self):
        return not self.ear.music and self.choice("Idle") != "Visual" and time.monotonic() > max(self.quiet_since + 90, self.awake) and not self.menu and not self.code_until and not self.clapping

    def side(self):
        s = self.sides.read()
        return f"Side {s[0]}{'?' if s[1] else ''}" if s else ""

    def record_details(self):
        """The recognised track, not whatever artwork a visual happens to have loaded."""
        f = self.follow
        if f and f.song and f.album:
            r, song = f.album, f.song
            return {"title": song["title"], "artist": song["artist"], "album": r["album"], "year": r.get("year"), "cover": r.get("cover")}
        r = self.record
        return r and {"title": r.get("track") or r["album"], "artist": r["artist"], "album": r["album"], "year": r.get("year"), "cover": r.get("cover")}

    def now_playing(self):
        """A stable, scene-independent snapshot. Its anchor lets clients advance
        progress locally without new messages for every frame.
        """
        f = self.follow
        if not self.ear.music or not f or not f.song or not f.album:
            return None
        song, album = f.song, f.album
        began = song.get("began")
        next_song = f.next_track()
        return {**self.record_details(), "album_id": album["id"], "recording_id": song.get("provider_id"),
                "started_at": round(self.wall_origin + began, 3) if began is not None else None,
                "duration": song.get("seconds") or None, "verified": bool(f.verified), "side": self.side(),
                "album_matches": f.sequence_matches,
                "next": {"title": next_song["title"], "artist": next_song.get("artist") or song["artist"],
                         "duration": next_song.get("seconds") or None} if next_song else None}

    def refresh(self):
        now, r = time.monotonic(), self.record_details()
        if self.menu and now > self.menu_until:
            self.open_menu(False)
        if self.code_until and now > self.code_until:
            self.hide_code()
        if r:
            self.show("card", int(self.ear.music and self.card_on()), r["title"], r["artist"], ", ".join(filter(None, [r["album"] if r["title"] != r["album"] else "", r.get("year"), self.side()])))
        else:
            self.show("card", 0, "", "", "")
        at = self.follow.position() if self.follow else None
        look, side = self.choice("Look"), self.sides.read() if self.record else None  # with two sides, side B comes towards you
        self.show("ridges", f"{'ink' if look == 'Ink' else 'lines'} {int(look == 'Two sides' and bool(side) and side[0] in 'BDFH')}")
        self.show("written", int(self.settings.get("written", True)))
        self.show("lyrics", *(f"{line['at']}\x1f{line['text']}" for line in self.lines))
        # It keeps time by itself. It's told where the record is when that changes, and now and then.
        on = at is not None and bool(self.lines) and self.ear.music and self.settings.get("lyrics", True)
        told, then, where = self.sung
        if on != told or (on and (now - then > 2 or abs(where + now - then - at) > 0.15)):
            self.sung = (on, now, at or 0)
            self.order("sing", int(on), round((at or 0), 2))
        idle = self.idle()
        self.show("idle", int(idle), time.strftime("%H:%M") if self.choice("Idle") == "Clock" else "")
        if self.settings.get("details", False):
            s, f = self.stat, self.follow
            self.show("details", "\x1f".join(filter(None, [
                "Quiet" if not self.ear.music else f"{self.ear.bpm:.0f} BPM" if self.ear.bpm else "Music", self.mic[:44], f"Sound {self.ear.db:.0f} dB, room {self.ear.floor:.0f} dB",
                f"{s.get('fps', 0):.0f} fps, {s.get('height', 0)}p, {s.get('cost_p95', 0):.1f} ms", (f.state if f else self.naming_problem or "Not naming records")[:60],
                f"{len(self.known.songs)} songs known", f"Named in {f.took:.0f} s" if f and f.album and f.took else "", "Native"])))  # fmt: skip
        else:
            self.show("details", "")
        self.draw_menu()

    def stage(self):
        """What phones see. The same as whatIsOn() in app/js/main.js."""
        f = self.follow
        return {
            "accent": self.look["accent"], "card": self.look["card"], "screen": None, "asking": self.asking, "music": self.ear.music,
            "record": self.record_details(), "now_playing": self.now_playing(),
            "diagnostics": f"{self.stat.get('fps', 0):.0f} fps · {self.stat.get('height', 0)}p" if self.settings.get("details") else None,
            "visual": self.visual[0], "visuals": [{"id": v[0], "name": v[1]} for v in VISUALS],
            "side": self.side(), "rows": [{"name": n, "group": group, "value": v or ("On" if on else "Off" if on is not None else None), **({"on": on} if on is not None else {})} for group, n, v, on, act in self.rows() if act and n not in ("Visual", "Album", "Phone remote", "Web version")],
            "named": bool(f and f.album), "albums": {"here": f.album["id"], "list": self.albums[1]} if self.albums and f and f.song and f.album and f.song["title"] == self.albums[0] else None,
        }  # fmt: skip

    def publish(self):
        now = time.monotonic()
        text = json.dumps(self.stage())
        if not self.stage_busy and (text != self.told or now - self.told_at > 10):
            self.stage_busy, self.told, self.told_at = True, text, now

            def then(answer):
                self.stage_busy = False
                if isinstance(answer, Exception):
                    self.told = ""
            self.work(lambda: ask("/api/stage", text.encode(), 4), then)
        if now - self.beat_at > 10 and self.stat and (now - self.stat_at < 40 or not RELEASE):  # no pictures, no sign of life
            self.beat_at, s, f = now, self.stat, self.follow
            beat = {"version": RELEASE or "native", "ok": True, "kiosk": bool(RELEASE), "frame_age": round((now - self.stat_at) * 1000), "fps": 0 if self.idle() else round(s.get("fps", 0)), "target_fps": 60, "scene": "native-" + self.visual[2], "height": s.get("height"), "idle": self.idle(),
                    "music": self.ear.music, "bpm": self.ear.bpm, "sound": round(self.ear.db), "room": round(self.ear.floor), "mic": self.mic, "render_sample": not self.idle(), "names": f.state if f else "not naming records",
                    "now_playing": self.now_playing()}  # fmt: skip
            self.work(lambda: ask("/api/heartbeat", beat, 5))

    def profile(self):
        names = ("frame_p95", "frame_p99", "frame_max", "cpu_p95", "swap_p95", "command_max", "gpu_p95", "gpu_samples", "missed", "stalls", "preset_ms", "transition_ms", "transitions", "stall_events")
        return {k: self.stat[k] for k in names if k in self.stat}

    def keep_speed(self):
        """The last few minutes of each visual, in a small file: only how fast it draws, nothing about the music."""
        s, now = self.stat, time.monotonic()
        if not self.idle() and s.get("cost"):
            self.speeds[s["visual"]] = [*self.speeds.get(s["visual"], []), [s[k] for k in ("fps", "gap_p95", "cost_p95", "height", "grains")]][-300:]
        if not self.idle() and self.profile():
            self.profiles = [*self.profiles, {"time": time.time(), "visual": s.get("visual"), "preset": getattr(self, "preset_name", self.preset) if s.get("visual") == "milk" else None, "menu": self.menu,
                                             "height": s.get("height"), **self.profile()}][-600:]
        if now - self.speed_at > 30 and (self.speeds or self.profiles):
            self.speed_at = now
            try:
                file = STATE / "native-speed.json"
                fresh = file.with_suffix(".new")
                fresh.write_text(json.dumps({"version": version(), "screen": f"{s.get('screen')} at {s.get('hz')} Hz", "visuals": self.speeds, "frames": self.profiles}))
                fresh.replace(file)
            except OSError:
                pass

    # ---------- the server's messages: the TV's remote, phones, and naming

    def events(self):
        while not self.quit:
            try:
                with local.open(SERVER + "/api/events", timeout=40) as stream:
                    self.inbox.put(("names",))
                    event = ""
                    for raw in stream:
                        line = raw.decode(errors="replace").strip()
                        if line.startswith("event: "):
                            event = line[7:]
                        elif line.startswith("data: ") and event in ("key", "phone", "names"):
                            self.inbox.put((event, line[6:]))
            except (OSError, ValueError):
                pass
            time.sleep(3)

    # ---------- the loop

    def handle(self, kind, *rest):
        if kind == "then":
            if rest[0]:
                rest[0](rest[1])
        elif kind == "ended":
            self.ended(rest[0])
        elif kind == "audio-ended":
            self.audio_ended(rest[0])
        elif kind == "audio":
            if rest[0] is self.audio:
                self.audio_at = time.monotonic()
                if "problem" in rest[1]:
                    say("Audio: " + rest[1]["problem"])
                else:
                    self.handle("native", rest[1])
        elif kind == "render":
            if rest[0] is self.process:
                # A renderer must not replace the independent ear or microphone state.
                if "ear" not in rest[1] and not ("mic" in rest[1] and len(rest[1]) == 1):
                    self.handle("native", rest[1])
        elif kind == "key" and rest[0] in KEYS:
            self.press(rest[0])
        elif kind == "phone":
            try:
                self.phone(json.loads(rest[0]))
            except (ValueError, AttributeError):
                pass
        elif kind == "object":
            self.object_said(rest[0])
        elif kind == "tip":
            self.tip(rest[0], 8)
        elif kind == "names":
            self.work(lambda: ask("/api/names"), self.names)
        elif kind == "native":
            said = rest[0]
            if "ear" in said:
                music, self.ear.gaps, self.ear.db, self.ear.floor, *more = said["ear"]
                self.ear.ago, self.ear.perhaps, self.ear.bpm = (*more, 0, 0, 0)[:3]
                self.ear.music = bool(music)
            elif "stat" in said:
                self.stat, self.stat_at = said, time.monotonic()
                self.mind_the_milk(said)
                self.keep_speed()
            elif "key" in said:
                self.press(said["key"])
            elif "step" in said:
                self.step = said["step"]
            elif "knows" in said:
                self.knows = (said["knows"], said.get("places") or [said["began"]], time.monotonic())
            elif "ring" in said:
                if self.clapping:
                    self.order(f"ring {said['ring']:.3f} {said['count']} {said['of']}")
            elif "claps" in said:
                self.clapped(said)
            elif "accent" in said:
                self.look = said
            elif "preset" in said:
                self.preset_loaded(said)
            elif "mic" in said and "ready" not in said:
                self.mic = said["mic"]
                say(f"Microphone: {self.mic}.")
                if not self.mic.startswith("no microphone"):
                    self.tip(f"Microphone: {self.mic}", 4)
            elif "ready" in said:
                say(f"On the TV: {said['chip']}, {said['hz']} Hz.")
                if self.mic.startswith("no microphone"):
                    self.tip("No microphone found. Plug it in, then choose Reconnect microphone in the menu.", 60)
            elif "problem" in said:
                say("Native: " + said["problem"])
                self.blind = said["problem"].startswith(("No screen", "No graphics"))

    def tick(self):
        now, ear = time.monotonic(), self.ear
        if ear.music != self.was_music:
            self.song_generation += 1  # old asynchronous lyrics must not attach to a new occurrence
            self.was_music = ear.music
            if ear.music:
                self.record, self.song_at = None, now
                self.mine, self.suited, self.shown = False, None, []
                if self.settings.get("auto", True) and not self.safe:
                    self.put(VISUALS[0])  # a record begins with its cover
                self.order(f"gather {int(bool(self.allowed) and (not self.naming_problem or bool(self.known.songs)))}")
                if self.side_told:
                    self.side_told = False
                    self.tip("", 0)
                if self.allowed is None:
                    self.asking = True
                    self.tip("Name your records? Short clips go to Shazam and are never kept.   OK: yes   Back: no", 1e6)
            else:
                f = self.follow
                at, length = (f.position(), (f.song or {}).get("seconds")) if f else (None, None)
                self.side_over()
                self.sides.stop(length - at if length and at is not None else None, now)
                self.quiet_since, self.lines, self.video = now, [], None
                self.settings.set("room", round(ear.floor, 1))
                if self.asking:
                    self.asking = False
                    self.tip("", 0)
        # It goes on listening when the TV is off, so that it's ready at once. But nobody sees a name then, so nobody is asked for
        # one, unless you want your plays counted.
        self.mind_the_tv(now)
        off = self.tv.get("power") == "off" or (self.dark_since and now - self.dark_since > 10)
        seen = not off or self.settings.get("history", False)
        if seen:
            self.ask_if_music()
        if self.follow and seen:
            self.follow.tick()
            self.recall()
            if self.settings.get("history", False):
                self.plays.tick(now, self.follow.verified, self.follow.album, ear.music and ear.db >= ear.floor + 6)

        self.mind_audio(now)
        self.mind_the_picture(now)
        if RELEASE and now - self.checked > 5:
            self.checked, new = now, installed()
            # A new version waits for the record to end. Work in progress (./dev tv) doesn't.
            if new and new != RELEASE and (new.startswith("preview-") or RELEASE.startswith("preview-") or not ear.music and now - self.quiet_since > 4):
                say(f"Changing to {new[:8]}.")
                self.quit = self.changed = True
        self.play_video()
        if now > self.maker_at:
            self.maker_at = now + 6 * 3600
            if objects.KEYS.exists():
                self.make_objects()
        if self.process and self.visual[2] == "milk" and self.ear.music and now - self.preset_at > 60 and not self.menu:
            self.change_preset()

    def mind_the_picture(self, now):
        """Is there one, and does it move? This comes before everything else."""
        if self.safe and self.crashes and now - self.crashes[-1] > 600 and not self.ear.music:
            say("It has been fine for ten minutes. Back to normal.")
            self.safe, self.crashes = 0, []
            self.sent.pop("visual", None)
            self.put(self.visual)
        if RELEASE and now - self.hdmi_at >= 1:
            self.hdmi_at, self.ports = now, hdmi_ports()
        ports = self.ports
        disconnected = bool(ports) and not any(p["status"] == "connected" for p in ports)
        if disconnected:
            self.dark_since = self.dark_since or now
            self.hdmi_wait = None
            if now - self.dark_since > 10 and self.process and self.process.poll() is None:
                say("The TV went off. The microphone stays on.")
                self.screen_lost = True
                self.process.kill()
        else:
            self.dark_since = None
            if not self.quit and self.audio_rx and not self.process and now >= self.render_retry:
                if not hdmi_ready(ports):
                    if self.hdmi_wait is None:
                        self.hdmi_wait = now
                        say("Waiting for the HDMI display modes.")
                    # Some forced modes have incomplete HDMI metadata. Try anyway after a bounded grace period.
                    ready = now - self.hdmi_wait >= 15
                else:
                    self.hdmi_wait = None
                    ready = True
                if ready:
                    self.start()
        frozen = now - self.stat_at
        if not disconnected and self.process and frozen > (45 if now - self.born < 60 and not self.stat else 10) and self.process.poll() is None:  # the first picture takes a while
            say(f"No new picture for {frozen:.0f} seconds. Starting the drawing again.")
            self.stat = {}
            self.stat_at = now
            self.process.kill()  # hear() notices, and ended() does the rest
        if RELEASE and now - self.alive_at > 1:
            self.alive_at = now
            try:
                RUN.mkdir(parents=True, exist_ok=True)
                fresh = RUN / "alive.new"
                fresh.write_text(json.dumps({"time": time.time(), "version": RELEASE, "frame_age": round(frozen * 1000) if self.stat else 999999, "fps": round(self.stat.get("fps", 0)), "scene": "native-" + self.visual[2],
                                             "height": self.stat.get("height"), "safe": self.safe, "idle": self.idle(), "music": self.ear.music, "mic": self.mic, "sound": round(self.ear.db), "room": round(self.ear.floor),
                                             "bpm": self.ear.bpm, "audio_pid": self.audio.pid if self.audio else None, "audio_age": round((now - self.audio_at) * 1000),
                                             "waiting_display": disconnected or not self.stat, "hdmi": ports, "profile": self.profile(),
                                             "now_playing": self.now_playing()}))
                fresh.replace(RUN / "alive.json")
            except OSError as problem:
                say(f"Couldn't say that it's alive: {problem}")

    def run(self):
        self.start_audio()
        self.mind_the_picture(time.monotonic())
        threading.Thread(target=self.events, daemon=True).start()
        published = 0
        while not self.quit:
            try:
                self.handle(*self.inbox.get(timeout=0.05))
                while True:
                    self.handle(*self.inbox.get_nowait())
            except queue.Empty:
                pass
            self.tick()
            self.refresh()
            if time.monotonic() - published > 0.3:
                published = time.monotonic()
                self.publish()

    def close(self):
        self.quit = True
        for process, writer in ((self.process, self.writer), (self.audio, self.audio_writer)):
            if not process:
                continue
            writer.send("quit")
            writer.close()
            for end in (lambda: None, process.terminate, process.kill):
                if process.poll() is None:
                    end()
                try:
                    process.wait(4)
                    break
                except subprocess.TimeoutExpired:
                    continue
        for link in (self.audio_rx, self.audio_tx):
            if link:
                link.close()


def version():
    for file in (HERE / "VERSION", HERE.parent / "VERSION"):  # the trial, or an installed release
        if file.is_file():
            return file.read_text().strip()[:8]
    return "unpacked"


def speed():
    kept = load(STATE / "native-speed.json", {})
    if not kept:
        return say("Nothing yet. Leave native Fidelity on for a minute with a record playing, and try again.")
    say(f"Native {kept['version']}, screen {kept['screen']}")
    say(f"{'':12}{'typical':>9}{'worst tenth':>13}{'stutter':>9}{'work':>9}   drawn")
    for name, rows in kept["visuals"].items():
        fps, gaps, costs = (sorted(r[i] for r in rows) for i in range(3))
        low, high = fps[len(fps) // 10], costs[len(costs) * 9 // 10]
        drawn = f"{rows[-1][3]}p" + (f", {rows[-1][4]:,} grains" if name == "build" else "")
        say(f"{next((v[1] for v in VISUALS if v[2] == name), name):12}{fps[len(fps) // 2]:>5.0f} fps{low:>9.0f} fps{gaps[len(gaps) // 2]:>6.0f} ms{high:>6.1f} ms   {drawn}")
    if frames := kept.get("frames"):
        worst = sorted(frames, key=lambda row: row.get("frame_max", 0), reverse=True)[:5]
        say("Worst frame windows (ms):")
        for row in worst:
            gpu = row.get("gpu_p95")
            say(f"  {row['visual']} {row.get('preset') or ''} {'menu' if row.get('menu') else ''}: max {row.get('frame_max')} · p99 {row.get('frame_p99')} · GPU p95 {gpu if gpu is not None else 'unavailable'} · swap p95 {row.get('swap_p95')} · command max {row.get('command_max')} · preset {row.get('preset_ms')} · transition {row.get('transition_ms')}")
            if events := row.get("stall_events"):
                event = events[0]
                say(f"    largest stall: {event['frame']:.1f} ms (command {event['command']:.1f}, draw submit {event['draw']:.1f}, swap {event['swap']:.1f})")
    for what, command in (("Temperature", "measure_temp"), ("Throttled", "get_throttled")):
        try:
            say(f"{what}: " + subprocess.run(["vcgencmd", command], text=True, capture_output=True, timeout=4).stdout.strip().split("=")[-1])
        except (OSError, subprocess.SubprocessError):
            pass


def stop_once(app, numbers):
    """The first signal ends the program. Any after it are ignored, also ones that came at the same moment: nothing may interrupt the cleaning up."""

    def stop(*_):
        for number in numbers:
            signal.signal(number, signal.SIG_IGN)
        app.quit = True
        sys.exit(0)

    for number in numbers:
        signal.signal(number, stop)


def serve():
    """As the TV's own service, started and watched over by pi/fidelity.py."""
    env = desktop()
    if not env:
        sys.exit("The TV's desktop isn't running yet.")
    app = App(Path(os.environ.get("FIDELITY_NATIVE", HERE / "fidelity-native")), env)
    stop_once(app, (signal.SIGTERM,))
    try:
        app.run()
        if app.gave_up:
            try:
                ask("/api/heartbeat", {"version": RELEASE, "ok": False, "error": "the drawing program keeps stopping", "kiosk": True}, 5)
            except OSError:
                pass
            sys.exit("Native Fidelity stopped.")
    finally:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        app.close()
    sys.exit(75 if app.changed else 0)


def main():
    if "speed" in sys.argv:
        return speed()
    if RELEASE:
        return serve()
    env = desktop() or (dict(os.environ) if "--any" in sys.argv else None)
    if not env:
        sys.exit("The TV's desktop isn't running, so there's nowhere to show it. Turn the TV on, restart the Pi, and try again.")
    was_on = systemctl("is-active", "--quiet", TV).returncode == 0 or os.environ.get("FIDELITY_WAS_ON") == "1"
    app, failed = App(Path(os.environ.get("FIDELITY_NATIVE", HERE / "fidelity-native")), env), None
    stop_once(app, (signal.SIGINT, signal.SIGTERM, signal.SIGHUP))  # so that the end below always happens
    try:
        if was_on:
            say("Taking the web version off the TV...")
            systemctl("stop", TV)
        app.run()
        if app.gave_up:
            failed = "Native Fidelity stopped."
    except KeyboardInterrupt:
        pass
    except OSError as problem:
        failed = str(problem)
    finally:
        for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
            signal.signal(number, signal.SIG_IGN)  # nothing may come between here and the TV being back
        app.close()
        if was_on:
            systemctl("start", TV)
        say("\nThe web version is back on the TV." if was_on else "\nStopped. The web version wasn't on, so it's left off.")
    if failed:
        sys.exit(failed)


if __name__ == "__main__":
    main()
