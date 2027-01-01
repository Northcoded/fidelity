"""Native Fidelity's app, with a pretend drawing program, a pretend server and a pretend Pi."""
import json
import os
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "native"))
import app as native  # noqa: E402

SYSTEMCTL = """#!{python}
import os, sys
from pathlib import Path
home, args = Path(os.environ["HOME"]), [a for a in sys.argv[1:] if not a.startswith("-")]
with (home / "calls").open("a") as f: f.write(" ".join(args) + "\\n")
if args[0] == "is-active": sys.exit(0 if (home / "tv").exists() else 3)
if args[0] == "stop": (home / "tv").unlink()
if args[0] == "start": (home / "tv").touch()
if args[0] == "show-environment": print("WAYLAND_DISPLAY=wayland-0\\nPATH=/nowhere")
"""
# Says and hears what fidelity-native does, without a screen.
NATIVE = """#!{python}
import json, os, sys, threading, time
how, home = os.environ["HOW"], os.environ["HOME"]
def say(**what): print(json.dumps(what), flush=True)
audio = "--listen-only" in sys.argv
if audio:
    with open(home + "/audio-started", "a") as f: f.write(str(os.getpid()) + "\\n")
    say(mic="USB thing")
    def listen():
        while True: say(ear=[1, 0, -20, -60, 2, 0, 108]); time.sleep(.1)
    threading.Thread(target=listen, daemon=True).start()
else:
    with open(home + "/started", "a") as f: f.write(json.dumps([sys.argv[1:], os.environ.get("SDL_VIDEODRIVER")]) + "\\n")
    say(ready=True, chip="V3D 4.2", driver="wayland", mic="separate audio process", hz=60)
    if how == "crashes": time.sleep(.1); os.abort()
for line in sys.stdin:
    with open(home + "/orders", "a") as f: f.write(line)
    if audio and line.startswith("clip"): say(clip="UklGRg==", request=line.split()[2], **{"from": time.monotonic() - 4, "seconds": 4})
    if line.strip() == "quit" and (audio or how != "deaf"): break
if not audio and how == "deaf": time.sleep(60)
"""
ALBUM = {"id": "9", "album": "3D Country", "artist": "Geese", "year": "2023", "cover": "/art/new.jpg", "tracks": [{"title": "Cowboy Nudes", "seconds": 200, "artist": "Geese"}]}


class Server(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def answer(self, what):
        body = json.dumps(what).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/names":
            return self.answer({"allowed": True, "ready": True})
        if self.path.startswith("/api/lyrics"):
            return self.answer({"lines": [{"at": 0, "text": "La la"}, {"at": 100, "text": "Later"}]})
        if self.path == "/api/phones":
            return self.answer({"url": "http://192.168.1.9:8799/#key"})
        self.send_response(200)  # /api/events
        self.end_headers()
        for wait, event, data in self.server.events_to_send:
            time.sleep(wait)
            self.wfile.write(f"event: {event}\ndata: {data}\n\n".encode())
            self.wfile.flush()
        time.sleep(30)

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        if self.path == "/api/stage":
            self.server.stages.append(json.loads(body))
        self.answer({"song": {"title": "Cowboy Nudes", "artist": "Geese", "offset": time.monotonic() - 4 - self.server.began}} if self.path == "/api/identify"
                    else {"album": ALBUM, "others": [], "known": True} if self.path == "/api/album" else {"ok": True})


class OnTheTV(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        for name, text in (("systemctl", SYSTEMCTL), ("native", NATIVE)):
            (self.home / name).write_text(text.replace("{python}", sys.executable))
            (self.home / name).chmod(0o755)
        (self.home / "tv").touch()
        self.art = self.home / "state/library/art"
        self.art.mkdir(parents=True)
        for name in ("old.jpg", "new.jpg"):
            (self.art / name).write_bytes(b"jpg")
        (self.home / "state/library/albums.json").write_text(json.dumps([{"cover": None}, {"cover": "/art/../../../tv"}, {"cover": "/art/old.jpg"}]))
        (self.home / "state/heartbeat.json").write_text(json.dumps({"room": -61}))
        (self.home / "state/native.json").write_text(json.dumps({"depth": False}))  # it would fetch 140 MB
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Server)
        self.server.stages, self.server.events_to_send, self.server.began = [], [], time.monotonic() - 20
        self.server.daemon_threads = True
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def start(self, how):
        env = {k: v for k, v in os.environ.items() if k not in ("WAYLAND_DISPLAY", "DISPLAY", "SDL_VIDEODRIVER")}
        env.update(HOME=str(self.home), PATH=f"{self.home}:{os.environ['PATH']}", HOW=how, FIDELITY_NATIVE=str(self.home / "native"), FIDELITY_STATE=str(self.home / "state"),
                   FIDELITY_COVERS=str(self.home / "covers"), FIDELITY_PORT=str(self.server.server_port))  # fmt: skip
        return subprocess.Popen([sys.executable, str(ROOT / "native/app.py")], env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)

    def test_an_evening(self):
        row = lambda name: json.dumps({"do": "row", "name": name, "by": 1})  # noqa: E731
        self.server.events_to_send = [(12, "key", "right"), (0.3, "phone", row("Details")), (0.3, "phone", '{"do": "nonsense"}'), (0, "phone", "[]"), (1.5, "phone", row("Web version"))]
        out, _ = self.start("works").communicate(timeout=40)
        orders = (self.home / "orders").read_text()
        self.assertIn(f"cover {self.art / 'new.jpg'}", orders)
        self.assertIn("card\t1\tCowboy Nudes\tGeese\t3D Country, 2023, Side A?", orders)
        self.assertIn("lyrics\t0\x1fLa la\t100\x1fLater", orders)
        self.assertIn("sing\t1\t", orders)
        self.assertIn("visual\tlamp", orders)
        self.assertIn("details\t108 BPM", orders)
        stage = self.server.stages[-1]
        self.assertEqual((stage["visual"], stage["record"]["title"], stage["named"]), ("lavalamp", "Cowboy Nudes", True))
        self.assertIn("The web version is back on the TV.", out)
        self.assertTrue((self.home / "tv").exists())
        arguments, driver = json.loads((self.home / "started").read_text())
        self.assertEqual(arguments[-6:-2], ["--cover", str(self.art / "old.jpg"), "--room", "-61"])
        self.assertEqual(arguments[-2], "--audio-fd")
        self.assertEqual(driver, "wayland,x11")

    def test_the_tv_comes_back_when_the_drawing_keeps_stopping(self):
        out, _ = self.start("crashes").communicate(timeout=40)
        self.assertIn("keeps stopping", out)
        self.assertEqual(len((self.home / "audio-started").read_text().splitlines()), 1)
        self.assertIn("clip ", (self.home / "orders").read_text())
        self.assertEqual(len((self.home / "started").read_text().splitlines()), 6)  # twice as it was, and then simpler and simpler
        self.assertTrue((self.home / "tv").exists())

    def test_the_tv_comes_back_when_the_connection_drops(self):
        for how in ("works", "deaf"):  # deaf: it doesn't stop when asked, so it's made to
            running = self.start(how)
            deadline = time.time() + 10
            while (self.home / "tv").exists() and time.time() < deadline:
                time.sleep(0.05)
            time.sleep(1)
            running.send_signal(signal.SIGHUP)
            running.send_signal(signal.SIGINT)
            running.communicate(timeout=30)
            self.assertTrue((self.home / "tv").exists(), how)

    def test_two_signals_at_once_stop_it_once(self):
        both = (signal.SIGHUP, signal.SIGINT)
        for number in both:
            self.addCleanup(signal.signal, number, signal.getsignal(number))
        app = SimpleNamespace(quit=False)
        native.stop_once(app, both)
        signal.pthread_sigmask(signal.SIG_BLOCK, both)
        for number in both:
            signal.pthread_kill(threading.get_ident(), number)  # to this thread: another would take it while it is held back here
        cleaned = False
        with self.assertRaises(SystemExit):
            try:
                signal.pthread_sigmask(signal.SIG_UNBLOCK, both)
                time.sleep(1)
            finally:
                sum(range(1000))
                cleaned = True
        self.assertTrue(cleaned and app.quit)

    def test_a_tv_that_was_off_stays_off(self):
        (self.home / "tv").unlink()
        running = self.start("works")
        time.sleep(1.5)
        running.send_signal(signal.SIGTERM)
        running.communicate(timeout=30)
        self.assertNotIn("start", (self.home / "calls").read_text())


class Buttons(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        patcher = patch.object(native, "STATE", Path(folder.name))
        patcher.start()
        self.addCleanup(patcher.stop)
        self.app = native.App(Path("none"), {})
        self.orders = []
        self.app.write = self.orders.append
        self.app.work = lambda job, then=None: None

    def press(self, *keys):
        for key in keys:
            self.app.press(key)

    def test_kms_selects_real_hdmi_card_and_waits_for_modes(self):
        ports = [{"name": "card0-HDMI-A-1", "status": "disconnected", "modes": []},
                 {"name": "card1-HDMI-A-1", "status": "connected", "modes": []}]
        self.assertFalse(native.hdmi_ready(ports))
        ports[1]["modes"] = ["1920x1080"]
        self.assertTrue(native.hdmi_ready(ports))
        self.assertEqual(native.drawing_env({"SDL_VIDEODRIVER": "kmsdrm"}, ports)["SDL_KMSDRM_DEVICE_INDEX"], "1")
        self.assertEqual(native.drawing_env({"SDL_VIDEODRIVER": "kmsdrm", "SDL_KMSDRM_DEVICE_INDEX": "2"}, ports)["SDL_KMSDRM_DEVICE_INDEX"], "2")

    def test_render_messages_cannot_change_independent_audio(self):
        app = self.app
        app.audio, app.process = object(), object()
        app.handle("audio", app.audio, {"ear": [1, 0, -25, -60, 3, 0, 95]})
        app.handle("render", app.process, {"ear": [0, 0, -100, -60, 0, 0]})
        self.assertTrue(app.ear.music)
        self.assertEqual(app.ear.bpm, 95)
        app.handle("render", object(), {"stat": "old renderer"})
        self.assertEqual(app.stat, {})

    def test_menu(self):
        self.press("ok", "down", "down", "ok")
        self.assertFalse(self.app.settings.get("lyrics"))
        self.press("up", "up", "right")  # the visual, right away
        self.assertEqual(self.app.visual[1], "Lava lamp")
        self.press("up")
        self.assertEqual(self.app.row, "Settings")
        self.press("left")
        self.assertEqual(self.app.page, "")
        self.press("ok", "right")
        self.assertEqual((self.app.page, self.app.choice("Motion")), ("Settings", "Gentle"))
        self.assertIn("gentle 1", self.orders)
        self.app.refresh()
        self.assertTrue(any(o.startswith("menu\t1\tSettings\t") and "\x1fMotion\x1fGentle\x1fstep\x1f0\x1f1" in o for o in self.orders))
        self.press("back")
        self.assertEqual((self.app.menu, self.app.page, self.app.row), (True, "", "Settings"))
        self.press("back")
        self.assertFalse(self.app.menu)
        again = native.App(Path("none"), {})
        self.assertEqual((again.choice("Motion"), again.settings.get("lyrics")), ("Gentle", False))

    def test_the_menu_is_short(self):
        names = lambda page: [r[1] for r in self.app.rows() if r[0] == page]  # noqa: E731
        self.assertEqual(names(""), ["Visual", "Pick for me", "Lyrics", "Info card", "Phone remote", "Settings"])
        self.app.record = {"album": "3D Country", "artist": "Geese"}
        self.app.follow = SimpleNamespace(album={"album": "3D Country", "id": 1}, song=None)
        self.assertEqual(names(""), ["Visual", "Pick for me", "Lyrics", "Info card", "This record", "Phone remote", "Settings"])
        self.press("menu", "down", "down", "down", "down", "ok")
        self.assertEqual(self.app.page, "This record")
        self.app.record = self.app.follow = None  # it stops while that's open
        self.app.draw_menu()
        self.assertEqual(self.app.page, "")

    def test_only_ok_presses_a_button(self):
        self.press("menu", "up", "ok", "up", "left", "right")
        self.assertEqual(self.app.row, "Web version")
        self.assertFalse(self.app.quit)
        self.press("ok")
        self.assertTrue(self.app.quit)

    def test_the_words_are_told_once_and_the_time_now_and_then(self):
        at = [10.0]
        self.app.follow = SimpleNamespace(position=lambda: at[0], album=None, song=None, state="")
        self.app.lines, self.app.ear.music = [{"at": 1.5, "text": "La"}, {"at": 9, "text": ""}], True
        for _ in range(5):
            self.app.refresh()
        self.assertEqual([o for o in self.orders if o.startswith("lyrics")], ["lyrics\t1.5\x1fLa\t9\x1f"])
        self.assertEqual([o for o in self.orders if o.startswith("sing")], ["sing\t1\t10.0"])
        at[0] = 40.0  # the needle moved
        self.app.refresh()
        self.assertEqual(self.orders[-1] if self.orders[-1].startswith("sing") else [o for o in self.orders if o.startswith("sing")][-1], "sing\t1\t40.0")
        self.app.settings.set("lyrics", False)
        self.app.refresh()
        self.assertEqual([o for o in self.orders if o.startswith("sing")][-1][:6], "sing\t0")

    def test_asking_to_name_records(self):
        self.app.allowed, asked = None, []
        self.app.allow = asked.append
        self.app.ear.music = True
        self.app.tick()
        self.assertTrue(self.app.stage()["asking"])
        self.press("back")
        self.assertEqual(asked, [False])

    def test_idle_wakes_without_doing_anything_else(self):
        self.app.quiet_since = self.app.awake = time.monotonic() - 200
        self.assertTrue(self.app.idle())
        self.press("right")
        self.assertFalse(self.app.idle())
        self.assertEqual(self.app.visual[2], "build")

    def test_text_from_outside_cannot_give_orders(self):
        self.app.record = {"album": "A\nquit", "artist": "B\tC", "track": "T"}
        self.app.ear.music, self.app.song_at = True, time.monotonic()
        self.app.refresh()
        card = next(o for o in self.orders if o.startswith("card"))
        self.assertNotIn("\n", card)
        self.assertEqual(card.count("\t"), 4)

    def test_your_own_video(self):
        videos = Path(self.app.settings.path).parent / "videos/live"
        videos.mkdir(parents=True)
        (videos / "Geese - Cowboy Nudes (Official Video).mp4").touch()
        (videos / "notes.txt").touch()
        song = {"artist": "Geese", "title": "Cowboy Nudes"}
        with patch.object(native, "VIDEOS", videos.parent), patch.object(native.shutil, "which", return_value="ffmpeg"):
            self.assertIsNone(native.video_of({"artist": "Geese", "title": "2122"}))
            self.app.video = native.video_of(song)
            self.app.follow = SimpleNamespace(song=song, album=None, position=lambda: 40.0)
            self.app.ear.music = True
            self.app.play_video()
            self.assertEqual(self.orders[-1], f"video\t{self.app.video}\t40.000\t1")
            self.app.move_video(2)
            self.app.play_video()
            self.assertEqual(self.orders[-1], "at 40.500")
            self.app.choose(native.VISUALS[1])
            self.app.play_video()
            self.assertEqual(self.orders[-1], "video ")

    def test_presets_that_do_not_play_are_left_out(self):
        self.app.work = lambda job, then=None: then(job())
        with patch.object(native, "ask", return_value={"groups": []}):
            self.app.choose(next(v for v in native.VISUALS if v[2] == "milk"))
            self.assertTrue(self.orders[-2].startswith("preset "), self.orders)
            self.assertNotIn("visual\tmilk", self.orders)
            first = self.app.preset
            self.app.handle("native", {"preset": False, "why": "It can't play this preset"})
            self.assertNotEqual(self.app.preset, first)
            self.assertIn(first, self.app.settings.get("bad presets"))
            self.app.handle("native", {"preset": True})
            self.assertIn("visual\tmilk", [o.replace(" ", "\t") for o in self.orders])
            self.app.handle("native", {"preset": False, "why": "projectM isn't here"})
            self.assertEqual(self.app.visual[2], "build")

    def test_depth(self):
        cover = Path(self.app.settings.path).parent / "a.jpg"
        cover.write_bytes(b"jpg")
        self.app.wear(cover)
        self.assertEqual(self.orders[-1], f"cover {cover}")
        kept = native.depth.kept(native.STATE / "native-depth", cover)
        kept.parent.mkdir(parents=True)
        kept.touch()
        self.app.wear(cover)
        self.assertEqual(self.orders[-1], f"cover\t{cover}\t{kept}\t")
        things = cover.parent / "things"
        things.mkdir()
        (things / "Pink Floyd - The Dark Side of the Moon.shape").touch()
        with patch.object(native.objects, "OBJECTS", things):
            self.app.record = {"artist": "Pink Floyd", "album": "The Dark Side of the Moon (50th Anniversary) [Remastered]"}
            self.app.wear(cover)
            self.assertTrue(self.orders[-1].endswith("Moon.shape"))
            self.app.record = {"artist": "Pink Floyd", "album": "Animals"}
            self.assertIsNone(native.object_of(self.app.record))
        self.app.flip_depth(1)
        self.assertEqual(self.orders[-1], "depth ")

    def test_an_object_takes_two_presses_and_comes_on(self):
        folder, jobs = native.STATE, []
        (folder / "keys").touch()
        with patch.object(native.objects, "KEYS", folder / "keys"), patch.object(native.objects, "OBJECTS", folder / "none"):
            self.app.record = {"artist": "Geese", "album": "3D Country", "cover": None}
            self.app.make_objects = jobs.append
            row = lambda: next(r for r in self.app.rows() if "3D object" in r[1])  # noqa: E731
            row()[4](1)
            self.assertEqual(jobs, [])
            row()[4](1)
            self.assertEqual(jobs[0]["album"], "3D Country")
            row()[4](1)
            self.assertEqual((len(jobs), row()[1]), (1, "Making a 3D object"))
            self.app.object_said(json.dumps({"made": "3D Country", "artist": "Geese", "file": "/x.shape"}))
            self.assertEqual(self.orders[-1], "object /x.shape")

    def test_drops_can_be_turned_off(self):
        row = lambda: next(r for r in self.app.rows() if r[1] == "React to drops")  # noqa: E731
        self.assertTrue(row()[3])
        row()[4](1)
        self.assertEqual((self.orders[-1], row()[3]), ("chill 1", False))
        row()[4](1)
        self.assertEqual((self.orders[-1], row()[3]), ("chill 0", True))

    def test_it_has_to_be_music(self):
        jobs = []
        self.app.work = lambda job, then=None: jobs.append(then)
        self.app.allowed = True
        ear = lambda *a: self.app.handle("native", {"ear": list(a)})  # noqa: E731
        ear(0, 0, -30, -60, 12.0, 0)  # people talking
        self.app.ask_if_music()
        self.assertEqual(jobs, [])
        ear(0, 0, -30, -60, 12.5, 1)  # perhaps: it asks, once
        for _ in range(3):
            self.app.ask_if_music()
        self.assertEqual(len(jobs), 1)
        jobs[0]({"song": None})
        self.assertNotIn("known", self.orders)
        jobs[0]({"song": {"title": "x"}})
        self.assertEqual(self.orders[-1], "known")
        self.app.flip_careful(1)
        self.assertEqual(self.orders[-1], "careful 0")

    def playing(self):
        """A record with two songs on it, that is named for sure."""
        clock, jobs = [100.0], []
        self.app.allowed = True
        with patch.object(native, "ask", lambda *a, **k: {}):
            self.app.start_naming()
        f = self.app.follow
        f.now, f.work = lambda: clock[0], lambda job, then: jobs.append(then)
        self.app.work = lambda job, then=None: None
        self.album = {"id": "7", "album": "Both", "artist": "Us", "genre": "Jazz", "cover": None, "tracks": [{"title": "One", "seconds": 200, "artist": "Us"}, {"title": "Two", "seconds": 180, "artist": "Us"}]}
        self.app.ear.music = True
        f.tick()
        return f, clock

    def test_it_learns_a_song_and_knows_it_the_next_time(self):
        f, clock = self.playing()
        one = {"title": "One", "artist": "Us", "provider_id": "11"}
        f.album, clock[0] = self.album, 130.0
        f.settle({"found": {**one, "offset": 20.0}, "at": 120.0, "end": 130.0}, None)
        name = self.app.known.name(one)
        self.assertEqual(self.orders[-1], f"learn\t{name}\t100.000\t100.000\t130.000")
        # The next evening, with no internet: nobody is asked.
        self.app = native.App(Path("none"), {})
        self.app.write = self.orders.append
        f, clock = self.playing()
        f.identify = lambda s: self.fail("it asked")
        clock[0] = 102.5
        with patch.object(time, "monotonic", lambda: clock[0]):
            self.app.handle("native", {"knows": name, "began": 60.0, "score": 40})
            self.app.recall()
            self.assertEqual((self.app.record["album"], f.song["title"], f.index, round(f.position(), 1)), ("Both", "One", 0, 42.5))
            self.assertTrue(f.verified)
            self.orders.clear()
            for clock[0] in (150.0, 200.0, 249.0):  # as long as it's known, there's nothing to ask
                self.app.handle("native", {"knows": name, "began": 60.05, "score": 40})
                self.app.recall()
                f.tick()
            self.assertEqual([o for o in self.orders if o.startswith("learn")], [])
            self.assertEqual(f.song["began"], 60.0)
            f.recall(*self.app.known.of(name), [20.0, 60.4, 90.0])  # a song that repeats itself
            self.assertAlmostEqual(f.song["began"], 60.4)
            f.recall(*self.app.known.of(name), [90.0])
            self.assertAlmostEqual(f.song["began"], 60.4)

    def test_it_learns_the_end_when_the_next_song_follows_at_once(self):
        f, clock = self.playing()
        one, two = ({"title": t, "artist": "Us", "provider_id": n} for t, n in (("One", "11"), ("Two", "12")))
        f.album, clock[0] = self.album, 270.0
        f.settle({"found": {**one, "offset": 160.0}, "at": 260.0, "end": 270.0}, None)
        clock[0], f.busy, self.app.ear.db = 301.5, True, -20
        f.tick()
        self.assertEqual(f.song["title"], "Two")
        self.orders.clear()
        clock[0] = 320.0
        f.settle({"found": {**two, "offset": 10.0}, "at": 310.0, "end": 320.0}, None)
        name = self.app.known.name
        self.assertEqual([o for o in self.orders if o.startswith("learn")], [f"learn\t{name(two)}\t300.000\t300.000\t320.000", f"learn\t{name(one)}\t100.000\t270.000\t298.000"])

    def test_another_album_is_remembered_too(self):
        f, clock = self.playing()
        one = {"title": "One", "artist": "Us", "provider_id": "11"}
        self.app.known.learn(one, self.album, 100)
        self.app.known.belongs(one, {**self.album, "id": "8", "album": "The Best Of"})
        self.assertEqual(native.Known(self.app.known.folder).of(self.app.known.name(one))[1]["album"], "The Best Of")
        self.assertEqual(list(self.app.known.albums), ["8"])

    def test_now_playing_belongs_to_listener_not_the_visual(self):
        f, clock = self.playing()
        app = self.app
        f.album = {**self.album, "artist": "Various Artists"}
        clock[0] = 130
        one = {"title": "One", "artist": "Us", "provider_id": "11", "offset": 20}
        f.settle({"found": one, "at": 120, "end": 130}, None)
        app.on_album(f.album, f.song)
        app.lines = [{"at": 17, "text": "A line"}]
        app.song_at -= 90
        before, identity = app.now_playing(), f.song
        self.assertEqual((before["title"], before["artist"], before["album"], before["next"]["title"]), ("One", "Us", "Both", "Two"))
        self.assertEqual(before["album_matches"], 1)
        for visual in native.VISUALS:
            app.choose(visual)
            self.assertEqual(app.stage()["now_playing"], before)
            self.assertIs(f.song, identity)
            self.assertEqual(app.lines, [{"at": 17, "text": "A line"}])
        # A replacement drawing process has no cached card/lyrics or playhead.
        app.sent.clear()
        app.sung = (False, 0, 0)
        self.orders.clear()
        app.refresh()
        self.assertTrue(any(o.startswith("card\t1\tOne\tUs") for o in self.orders))
        self.assertIn("lyrics\t17\x1fA line", self.orders)
        self.assertIn("sing\t1\t30", self.orders)
        self.assertEqual(app.now_playing(), before)

    def test_fingerprint_recognition_also_resolves_a_compilation(self):
        f, clock = self.playing()
        one, two, three = ({"title": t, "artist": "Us", "provider_id": str(i)} for i, t in enumerate(("One", "Two", "Three")))
        orig1 = {**self.album, "id": "original-1", "tracks": [self.album["tracks"][0]]}
        orig2 = {**self.album, "id": "original-2", "tracks": [self.album["tracks"][1]]}
        best = {**self.album, "id": "best", "album": "Greatest Hits", "tracks": [*self.album["tracks"], {**three, "seconds": 150}]}
        jobs = []
        f.work = lambda job, then: jobs.append((job, then))
        clock[0] = 110
        f.recall(one, orig1, [100])
        clock[0] = 315
        f.recall(two, orig2, [300])
        self.assertEqual(f.song["title"], "Two")  # immediate local recognition
        self.assertEqual(f.album["id"], "original-2")
        self.assertEqual([s["title"] for s in f.heard], ["One", "Two"])
        self.assertEqual(len(jobs), 1)
        f.album_for = lambda song, heard, wrong: {"album": best, "others": [], "together": True}
        job, then = jobs[0]
        then(job())
        self.assertEqual(f.album["id"], "best")
        self.assertEqual((f.next_track()["title"], f.sequence_matches), ("Three", 2))
        self.assertEqual(self.app.now_playing()["next"]["title"], "Three")

    def test_confirmed_album_predicts_through_a_short_quiet_gap(self):
        f, clock = self.playing()
        three = {"title": "Three", "artist": "Us", "seconds": 150}
        f.album = {**self.album, "tracks": [*self.album["tracks"], three]}
        f.heard = [{"title": t, "artist": "Us"} for t in ("One", "Two")]
        f.song = {"title": "Two", "artist": "Us", "seconds": 180, "began": 200, "guess": False}
        clock[0] = 380
        self.app.ear.music = False
        f.tick()
        self.assertIsNone(f.song)
        clock[0] = 387
        self.app.ear.music = True
        f.tick()
        self.assertEqual((f.album["id"], f.song["title"], f.song["guess"], f.song["began"]), ("7", "Three", True, 387))
        self.assertIsNone(f.verified)
        self.app.ear.music = False
        f.tick()
        clock[0] += 60
        self.app.ear.music = True
        f.tick()
        self.assertIsNone(f.song)
        self.assertEqual(f.heard, [])

    def test_the_oldest_songs_make_room(self):
        known = self.app.known
        known.folder.mkdir(parents=True, exist_ok=True)
        with patch("known.room", lambda: 250):
            for i in range(3):
                song = {"title": str(i), "artist": "Us", "provider_id": str(i)}
                gone = known.learn(song, self.album_of(i))
                known.songs[known.name(song)]["last"] = i
                (known.folder / (known.name(song) + ".prints")).write_bytes(b"0" * 100)
            gone = known.learn(song, self.album_of(2))
        self.assertEqual(gone, [known.name({"title": "0", "artist": "Us", "provider_id": "0"})])
        self.assertEqual(set(known.albums), {"1", "2"})

    @staticmethod
    def album_of(i):
        return {"id": str(i), "album": f"Album {i}", "artist": "Us", "tracks": []}

    def test_it_picks_the_visual(self):
        f, clock = self.playing()
        f.album, self.app.record = self.album, dict(self.album)
        f.song = {"title": "One", "artist": "Us", "began": 100}
        self.app.settings.set("visual", "liquid")
        self.app.suit()
        self.assertEqual(self.app.visual[2], "build")  # first the cover
        f.song = {"title": "Two", "artist": "Us", "began": 100}
        self.app.suit()
        self.assertEqual(self.app.visual[2], "lamp")  # jazz
        self.app.choose(native.VISUALS[2])  # but someone knows better
        f.song = {"title": "Three", "artist": "Us", "began": 100}
        self.app.suit()
        self.assertEqual(self.app.visual[2], "liquid")
        self.app.settings.set("auto", False)
        self.app.mine = False
        self.app.suit()
        self.assertEqual(self.app.visual[2], "liquid")
        seen = [native.suits({"title": str(i), "artist": "Us"}, "Rock", 110, ("liquid",)) for i in range(40)]
        self.assertNotIn("liquid", seen)
        self.assertNotIn("milk", [native.suits({"title": str(i), "artist": "Us"}, "Dance", 128, (), ("milk",)) for i in range(40)])

    def test_the_tv_comes_on_with_the_needle(self):
        told, clock, app = [], [1000.0], self.app
        app.tell_tv = lambda what: told.append(what) if what != "status" else None
        app.quiet_since = app.awake = 1000.0

        def go(seconds, music):
            if app.ear.music and not music:
                app.quiet_since = clock[0]
            app.ear.music = music
            for _ in range(int(seconds)):
                clock[0] += 1
                app.mind_the_tv(clock[0])
        with patch.object(native, "RELEASE", "x"), patch.object(time, "monotonic", lambda: clock[0]):
            app.tv = {"power": "off"}
            go(8, True)
            go(5, False)
            self.assertEqual(told, [])  # a bell, or a moment of somebody's phone
            go(300, True)
            self.assertEqual(told, ["on"])  # once
            app.tv = {"power": "on", "woke": True}
            go(600, False)
            self.assertEqual(told, ["on"])
            go(400, False)
            self.assertEqual(told, ["on", "off"])
            go(5000, False)
            self.assertEqual(told, ["on", "off"])
            # A known record: right away. And somebody who switches it off during the record means it.
            app.tv, app.knows = {"power": "off"}, ("a", [1], clock[0] + 1)
            go(1, True)
            self.assertEqual(told[2:], ["on"])
            app.tv_left = clock[0]
            go(60, False)
            go(900, True)
            self.assertEqual(told[2:], ["on"])
            go(1900, False)
            go(20, True)
            self.assertEqual(told[2:], ["on", "on"])
            # Switched on by hand: then it's switched off by hand.
            app.tv = {"power": "on", "woke": False}
            go(9000, False)
            self.assertEqual(told[2:], ["on", "on"])

    def test_who_switched_the_tv_off(self):
        app = self.app
        app.work = lambda job, then: then(self.says)
        app.ear.music, app.tv = True, {"power": "on"}
        self.says = {"power": "off", "answer": "off"}  # it was us
        app.tell_tv("status")
        self.assertIsNone(app.tv_left)
        app.tv, self.says = {"power": "on"}, {"power": "off", "answer": "woke"}
        app.tell_tv("status")
        self.assertIsNotNone(app.tv_left)

    def test_projectm_has_to_work_once(self):
        app, done = self.app, []
        app.work = lambda job, then: then(job())
        app.settings.set("visual", "projectm")
        with patch.object(native, "ask", lambda *a, **k: {"groups": [["x", 5000]]}):
            app.change_preset()
            self.assertEqual(app.preset_name, "Sea Glass")  # one of ours, not one of 5000
            # It stops before it drew anything.
            app.process = SimpleNamespace(returncode=-11)
            app.writer = SimpleNamespace(close=lambda: None, send=done.append)
            app.handle("native", {"step": "projectM: starting"})
            app.last_words.append("Crashed here:")
            app.ended(app.process)
            crash = json.loads((native.STATE / "native-crash.json").read_text())["crashes"][0]
            self.assertEqual((crash["why"], crash["preset"], crash["step"], crash["said"]), ("SIGSEGV", "Sea Glass", "projectM: starting", ["Crashed here:"]))
            # So it isn't picked for a song. Until it has run for a while.
            picks = lambda: {native.suits({"title": str(i), "artist": "Us"}, "Dance", 128, (), () if app.settings.get("milk works") else ("milk",)) for i in range(20)}  # noqa: E731
            self.assertNotIn("milk", picks())
            app.handle("native", {"stat": "", "visual": "milk"})
            app.milk_since -= 30
            app.handle("native", {"stat": "", "visual": "milk"})
            self.assertTrue(app.settings.get("milk works"))
            self.assertIn("milk", picks())
            app.presets = None
            names = set()
            for _ in range(5):
                app.presets = ["/a.milk", "/b.milk", "/c.milk"]
                app.change_preset()
                names.add(app.preset_name)
            self.assertLessEqual(names, {"a", "b", "c"})

    def test_nobody_is_asked_when_the_tv_is_off(self):
        ticks = []
        self.app.follow = SimpleNamespace(tick=lambda: ticks.append(1), song=None, album=None, verified=None, position=lambda: None, state="")
        self.app.ask_if_music = self.app.play_video = self.app.mind_audio = self.app.mind_the_picture = lambda *a: None
        self.app.recall = lambda: None
        self.app.dark_since = time.monotonic() - 60
        self.app.tick()
        self.assertEqual(ticks, [])
        self.app.settings.set("history", True)  # but plays are counted without a picture, too
        self.app.tick()
        self.assertEqual(ticks, [1])

    def test_orders_for_the_ears_dont_go_to_the_picture(self):
        heard = []
        self.app.audio_writer = SimpleNamespace(send=heard.append)
        for order in ("known", "songs /x", "learn\ta\t1\t2\t3", "forget\ta", "claps 1", "careful 0", "mic"):
            self.app.order(order)
        self.app.order("ring 1 2 3")
        self.assertEqual((len(heard), self.orders), (7, ["ring 1 2 3"]))

    def test_ridges(self):
        names = lambda: [r[1] for r in self.app.rows() if not r[0]]  # noqa: E731
        self.assertNotIn("Look", names())
        self.app.choose(next(v for v in native.VISUALS if v[2] == "ridges"))
        self.assertIn("Look", names())
        ridges = lambda: (self.app.refresh(), [o for o in self.orders if o.startswith("ridges")][-1])[1]  # noqa: E731
        self.assertEqual(ridges(), "ridges\tlines 0")
        look = next(r for r in self.app.rows() if r[1] == "Look")
        look[4](1)
        self.assertEqual(ridges(), "ridges\tink 0")
        look[4](1)
        self.app.record, self.app.sides = {"album": "x", "artist": "y", "title": "z"}, SimpleNamespace(read=lambda: ["B", False])
        self.assertEqual(ridges(), "ridges\tlines 1")  # side B comes towards you
        self.app.sides = SimpleNamespace(read=lambda: ["A", False])
        self.assertEqual(ridges(), "ridges\tlines 0")

    def test_lyrics_in_grains(self):
        written = lambda: (self.app.refresh(), [o for o in self.orders if o.startswith("written")][-1])[1]  # noqa: E731
        self.assertEqual(written(), "written\t1")
        next(r for r in self.app.rows() if r[1] == "Lyrics in grains")[4](1)
        self.assertEqual(written(), "written\t0")

    def test_how_late_the_tv_is(self):
        self.app.ear.music = True
        self.app.clap()
        self.assertFalse(self.app.clapping)
        self.app.ear.music = False
        self.app.clap()
        self.assertEqual((self.app.clapping, self.orders[-1]), (True, "claps 1"))
        self.app.handle("native", {"claps": True, "delay": 118, "spread": 12})
        self.assertIn("delay 118", self.orders)
        self.assertFalse(self.app.clapping)
        self.app.move_delay(1)
        self.assertEqual(self.orders[-1], "delay 128")
        self.app.clap()
        self.press("back")
        self.assertEqual((self.app.clapping, self.orders[-1]), (False, "claps 0"))
        self.app.handle("native", {"claps": False, "delay": 0, "spread": 100})  # too late to matter
        self.assertEqual(self.app.settings.get("delay"), 128)

    def test_the_end_of_a_side(self):
        song = {"title": "Two", "artist": "A", "seconds": 200}
        follow = SimpleNamespace(album={"id": 1}, song=song, position=lambda: 198.0, next_track=lambda: {"title": "Three"}, track_of=lambda s: s)
        self.app.follow, self.app.sides = follow, SimpleNamespace(read=lambda: ["A", True])
        self.app.side_over()
        self.assertIn("Side A is over", self.orders[-1])
        self.assertIn("B is next", self.orders[-1])
        self.orders.clear()
        follow.position = lambda: 90.0  # the needle was taken off
        self.app.side_over()
        self.assertEqual(self.orders, [])
        follow.position, follow.next_track = lambda: 199.0, lambda: None
        self.app.side_over()
        self.assertEqual(self.orders, ["leave"])

    def test_speed_report(self):
        self.app.ear.music = True
        for fps in (60, 60, 30):
            self.app.speed_at = 0
            self.app.handle("native", {"stat": "", "visual": "build", "fps": fps, "gap_p95": 17, "cost": 9, "cost_p95": 11, "height": 1080, "grains": 150000, "screen": "1920x1080", "hz": 60})
        with patch.object(native, "say") as said:
            native.speed()
        text = "\n".join(c.args[0] for c in said.call_args_list)
        self.assertIn("150,000 grains", text)
        self.assertRegex(text, r"Your cover +60 fps +30 fps +17 ms +11.0 ms")

    def test_sides(self):
        sides, album = native.Sides(self.app.settings), {"id": "1", "tracks": [{}] * 10}
        self.assertEqual(sides.track(album, 4, 100, 0), ["A", True])
        sides.stop(3, 100)
        self.assertEqual(sides.track(album, 5, 5, 160), ["B", True])
        self.assertEqual(native.Sides(native.Settings(self.app.settings.path)).track(album, 7, 5, 0), ["B", True])
        sides.mark(1)
        self.assertEqual(sides.read(), ["C", False])
