"""The native trial has to give the normal Fidelity back, whatever happens to it."""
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

ROOT = Path(__file__).resolve().parent.parent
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
import json, os, sys, time
how = os.environ["HOW"]
def say(**what): print(json.dumps(what), flush=True)
with open(os.environ["HOME"] + "/started", "w") as f: json.dump([sys.argv[1:], os.environ.get("SDL_VIDEODRIVER")], f)
if how == "refuses": say(problem="No graphics: nothing here"); sys.exit(1)
say(ready=True, chip="V3D 4.2", driver="wayland", mic="USB thing", hz=60)
if how == "crashes": time.sleep(.3); os.abort()
visual, lines = "", 0
for line in sys.stdin:
    with open(os.environ["HOME"] + "/orders", "a") as f: f.write(line)
    what, _, rest = line.strip().partition(" ")
    say(stat="", music=True)
    if what == "visual": visual = rest
    if what == "height": lines = int(rest)
    if what == "clip": say(clip="UklGRg==")
    if what == "measure": say(measured=rest.split()[0], visual=visual, height=lines, screen="1920x1080", hz=60, fps=59.9, cost=6, cost_p95=8, grains=120000)
    if what == "quit" and how != "deaf": break
if how == "deaf": time.sleep(60)
"""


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
            return self.answer({"allowed": True})
        self.send_response(200)  # /api/events: Back on the TV remote after a while
        self.end_headers()
        time.sleep(self.server.back)
        self.wfile.write(b"event: key\ndata: back\n\n")

    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        self.answer({"song": {"title": "Cowboy Nudes", "artist": "Geese"}} if self.path == "/api/identify"
                    else {"album": {"cover": "/art/new.jpg"}})


class NativeTrial(unittest.TestCase):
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
        (self.home / "state/library/albums.json").write_text(json.dumps([{"cover": None}, {"cover": "/art/../../../tv"}, {"cover": "/art/old.jpg", "artist": "Geese", "album": "3D Country"}]))
        (self.home / "state/heartbeat.json").write_text(json.dumps({"room": -61}))
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Server)
        self.server.back = 20
        self.server.daemon_threads = True
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def start(self, how, back=20):
        self.server.back = back
        env = {k: v for k, v in os.environ.items() if k not in ("WAYLAND_DISPLAY", "DISPLAY", "SDL_VIDEODRIVER")}
        env.update(HOME=str(self.home), PATH=f"{self.home}:{os.environ['PATH']}", HOW=how, FIDELITY_NATIVE=str(self.home / "native"), FIDELITY_STATE=str(self.home / "state"),
                   FIDELITY_COVERS=str(self.home / "covers"), FIDELITY_PORT=str(self.server.server_port))  # fmt: skip
        return subprocess.Popen([sys.executable, str(ROOT / "native/try.py")], env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)

    def test_a_whole_trial(self):
        out, _ = self.start("works", back=14).communicate(timeout=40)
        self.assertIn("Your cover, native 1080p", out)
        self.assertIn("125 fps", out)  # 8 ms a picture
        self.assertIn("Playing   Geese, Cowboy Nudes", out)
        self.assertIn("The normal Fidelity is back on the TV.", out)
        self.assertTrue((self.home / "tv").exists())
        arguments, driver = json.loads((self.home / "started").read_text())
        self.assertEqual(arguments[-4:], ["--cover", str(self.art / "old.jpg"), "--room", "-61"])
        self.assertEqual(driver, "wayland,x11")
        self.assertIn(f"cover {self.art / 'new.jpg'}", (self.home / "orders").read_text())
        self.assertEqual(json.loads((self.home / "state/native-trial.json").read_text())["results"]["build"]["grains"], 120000)

    def test_the_tv_comes_back_when_native_fails(self):
        for how, says in (("crashes", "back on the TV"), ("refuses", "nothing here")):
            out, _ = self.start(how).communicate(timeout=30)
            self.assertIn(says, out)
            self.assertTrue((self.home / "tv").exists(), how)

    def test_the_tv_comes_back_when_the_connection_drops(self):
        for how in ("works", "deaf"):  # deaf: it doesn't stop when asked, so it's made to
            trial = self.start(how)
            deadline = time.time() + 10
            while (self.home / "tv").exists() and time.time() < deadline:
                time.sleep(0.05)
            time.sleep(1)
            trial.send_signal(signal.SIGHUP)
            trial.send_signal(signal.SIGINT)
            trial.communicate(timeout=30)
            self.assertTrue((self.home / "tv").exists(), how)

    def test_a_tv_that_was_off_stays_off(self):
        (self.home / "tv").unlink()
        self.start("refuses").communicate(timeout=30)
        self.assertNotIn("start", (self.home / "calls").read_text())
