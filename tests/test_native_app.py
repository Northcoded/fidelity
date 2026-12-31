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
with open(home + "/started", "a") as f: f.write(json.dumps([sys.argv[1:], os.environ.get("SDL_VIDEODRIVER")]) + "\\n")
say(ready=True, chip="V3D 4.2", driver="wayland", mic="USB thing", hz=60)
if how == "crashes": time.sleep(.1); os.abort()
def listen():
    while True: say(ear=[1, 0, -20, -60]); time.sleep(.1)
threading.Thread(target=listen, daemon=True).start()
for line in sys.stdin:
    with open(home + "/orders", "a") as f: f.write(line)
    if line.startswith("clip"): say(clip="UklGRg==", **{"from": time.monotonic() - 4, "seconds": 4})
    if line.strip() == "quit" and how != "deaf": break
if how == "deaf": time.sleep(60)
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
        self.assertIn("details\tMusic", orders)
        stage = self.server.stages[-1]
        self.assertEqual((stage["visual"], stage["record"]["title"], stage["named"]), ("lavalamp", "Cowboy Nudes", True))
        self.assertIn("The web version is back on the TV.", out)
        self.assertTrue((self.home / "tv").exists())
        arguments, driver = json.loads((self.home / "started").read_text())
        self.assertEqual(arguments[-4:], ["--cover", str(self.art / "old.jpg"), "--room", "-61"])
        self.assertEqual(driver, "wayland,x11")

    def test_the_tv_comes_back_when_the_drawing_keeps_stopping(self):
        out, _ = self.start("crashes").communicate(timeout=40)
        self.assertIn("keeps stopping", out)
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

    def test_menu(self):
        self.press("ok", "down", "ok")
        self.assertFalse(self.app.settings.get("lyrics"))
        self.press("up", "right")  # the visual, right away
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
        self.assertEqual(names(""), ["Visual", "Lyrics", "Info card", "Phone remote", "Settings"])
        self.app.record = {"album": "3D Country", "artist": "Geese"}
        self.app.follow = SimpleNamespace(album={"album": "3D Country", "id": 1}, song=None)
        self.assertEqual(names(""), ["Visual", "Lyrics", "Info card", "This record", "Phone remote", "Settings"])
        self.press("menu", "down", "down", "down", "ok")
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
