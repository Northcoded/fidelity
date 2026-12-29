#!/usr/bin/env python3
"""Serves Fidelity to the browser next to it. Python's standard library only, on your computer and on the Pi.

  /                 the app, stamped with its version
  /covers/...       your album covers (never part of this repository)
  /api/records      what the covers folder holds
  /api/events       tells open pages about new versions and new covers
  /api/heartbeat    pages say they are alive; the Pi's updater reads this
  /api/identify     what song is this clip?
  /api/album        which album is that song on, and which others could it be?
  /api/lyrics       words, in time with the music
  /api/depth        how far away everything on a cover is, if this computer can tell
  /api/stage        what the page is showing, for phones used as a remote
  /api/phones       the address a phone should open
  /api/names        may Fidelity name records? (off until you say yes)
  /api/confirmed    cache confirmed recognition metadata locally
  /api/listens      record a locally qualified listen
"""
import argparse
import hashlib
import json
import mimetypes
import os
import re
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, quote, unquote, urlsplit

from box import remote
from box import projectm
from box.projectm_recovery import Recovery
from box.depth import Depth
from box.names import Names
from box.phones import Phones
from box.reference import read_reference
from box.performance import PerformanceLog
from box.gpu_profile import GPUProfileLog
from box import bench_protocol
from box import audio_service

# Behind a reverse proxy, say which address it has: FIDELITY_NAMES=fidelity.example.com
OUR_NAMES = {"localhost", "127.0.0.1", *os.environ.get("FIDELITY_NAMES", "").replace(",", " ").lower().split()}
PICTURES = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"}
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("image/avif", ".avif")


def fingerprint(folder):
    """Changes whenever anything in the folder does."""
    seen = hashlib.sha1()
    for path in sorted(folder.rglob("*")):
        try:
            if path.is_file():
                info = path.stat()
                seen.update(f"{path.relative_to(folder)}|{info.st_mtime_ns}|{info.st_size}\n".encode())
        except OSError:
            pass  # saved or removed while we were looking
    return seen.hexdigest()[:12]


def app_version(app):
    """A release carries its commit in VERSION. A working copy is known by its contents."""
    try:
        return (app.resolve().parent / "VERSION").read_text().strip()
    except OSError:
        return "dev-" + fingerprint(app.resolve())


def read_name(name):
    """'Artist - Album (Year)' -> its parts. Anything else is taken as the album."""
    match = re.fullmatch(r"(?:(?P<artist>.+?) - )?(?P<album>.+?)(?: \((?P<year>\d{4})\))?", name.strip())
    return {"artist": match["artist"] or "", "album": match["album"], "year": match["year"] or ""}


def list_records(covers):
    if not covers.is_dir():
        return []
    files = sorted((f for f in covers.iterdir() if f.suffix.lower() in PICTURES and not f.name.startswith(".")), key=lambda f: f.name.lower())
    return [{**read_name(f.stem), "cover": f"/covers/{quote(f.name)}?{f.stat().st_mtime_ns}"} for f in files]


class Watcher:
    """Looks for changes and wakes every open page."""

    def __init__(self, app, covers, state, dev):
        self.app, self.covers, self.state, self.dev = app, covers, state, dev
        self.sent, self.settings = [], 0  # buttons pressed on the remotes, and how often settings changed
        self.changed = threading.Condition()
        self.generation = self.sequence = 0
        self.look()

    def look(self):
        self.version = app_version(self.app)
        self.records = fingerprint(self.covers) if self.covers.is_dir() else ""

    @property
    def now(self):
        """While you work, reload at once. Otherwise the page waits for the record to end."""
        return self.dev or (self.state / "preview").exists()

    def wake(self):
        with self.changed:
            self.generation += 1
            self.changed.notify_all()

    def send(self, event, data):
        with self.changed:
            self.sequence += 1
            self.sent = [*self.sent[-20:], (self.sequence, event, data)]
            self.wake()

    def wait_for_change(self, generation):
        with self.changed:
            self.changed.wait_for(lambda: self.generation != generation, timeout=15)

    def press(self, key):
        self.send("key", key)

    def names_changed(self):
        self.settings += 1
        self.wake()

    def run(self):
        while True:
            time.sleep(0.4 if self.now else 2)
            before = (self.version, self.records)
            self.look()
            if (self.version, self.records) != before:
                self.wake()


def picture(app, covers, state, path):
    """The file behind an address, if it really is inside the folder that address means. None otherwise."""
    root, name = (covers, path[8:]) if path.startswith("/covers/") else (state / "library/art", path[5:]) if path.startswith("/art/") else (app, path[1:])
    try:
        root = root.resolve()
        file = (root / name).resolve()
        return file if file.is_relative_to(root) and file.is_file() else None
    except (OSError, ValueError):
        return None


def make_handler(app, covers, state, watcher, names, tv, phones, depth):
    performance = PerformanceLog(state)
    pack = projectm.Pack(state)
    recovery = Recovery(state)
    gpu_profiles = GPUProfileLog(state)

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *_):
            pass

        def reply(self, body, kind="application/json", status=200):
            body = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def local(self):
            """Only answer to our own names, so another website can't reach in through the browser."""
            host = self.headers.get("Host", "").rsplit(":", 1)[0]
            origin = self.headers.get("Origin")
            return host.lower() in OUR_NAMES and (not origin or urlsplit(origin).hostname in OUR_NAMES)

        def kiosk_local(self):
            return self.client_address[0] in ("127.0.0.1", "::1") and self.headers.get("Host", "").rsplit(":", 1)[0].lower() in ("localhost", "127.0.0.1")

        def do_GET(self):
            if not self.local():
                return self.reply({"error": "Open Fidelity on localhost"}, status=403)
            path = unquote(urlsplit(self.path).path)
            if path in ("/api/audio/status", "/api/audio/pcm", "/api/audio/clip"):
                if not self.kiosk_local():
                    return self.reply({"error":"Kiosk only"},status=403)
                q=dict(parse_qsl(urlsplit(self.path).query))
                try:
                    command="status"
                    if path.endswith("/pcm"):command=f"pcm {max(0,int(q.get('since',0)))}"
                    if path.endswith("/clip"):command=f"clip {max(3,min(12,int(q.get('seconds',6))))}"
                    data=audio_service.query(state/audio_service.SOCKET,command)
                    mime="application/json" if command=="status" else "audio/wav" if command.startswith("clip") else "application/octet-stream"
                    return self.reply(data,mime,status=200 if data else 503)
                except (OSError,ValueError,OverflowError):
                    return self.reply({"error":"Independent capture unavailable"},status=503)
            if path == "/api/kiosk-startup":
                if not self.kiosk_local():
                    return self.reply({"error":"Kiosk only"},status=403)
                try:
                    release=json.loads((state/"state.json").read_text())
                    if not isinstance(release,dict):release={}
                except (OSError,ValueError):release={}
                safe=(state/"safe-kiosk").exists()
                trial=bool(release.get("activated") and release.get("good")!=watcher.version)
                return self.reply({"safe":safe,"trial":trial})
            if path == "/api/projectm/bench":
                token=dict(parse_qsl(urlsplit(self.path).query)).get("token")
                config=bench_protocol.request(state,token) if self.kiosk_local() else None
                return self.reply(config or {"error":"No benchmark"},status=200 if config else 404)
            if path == "/api/projectm/recovery":
                return self.reply(recovery.status() if self.kiosk_local() else {}, status=200 if self.kiosk_local() else 403)
            if path == "/api/projectm/pack":
                return self.reply(pack.catalog())
            member = re.fullmatch(r"/api/projectm/pack/([0-9]{1,5})", path)
            if member:
                entry = pack.read(int(member[1]))
                return self.reply(entry, status=200 if entry else 404)
            if path == "/api/projectm":
                return self.reply(projectm.presets(state))
            if path.startswith("/projectm/") and path[10:] in projectm.FILES:
                try:
                    return self.reply(*projectm.runtime(state, path[10:]))
                except (OSError, ValueError):
                    return self.reply({"error": "projectM unavailable"}, status=503)
            if path in ("/api/feedback", "/api/acid"):
                # Owner-installed packs only. No upload endpoint or arbitrary filenames.
                file = state / ("feedback.json" if path == "/api/feedback" else "acid.json")
                try:
                    with file.open("rb") as stream:
                        data = stream.read(512001)
                    if len(data) <= 512000:
                        return self.reply(data)
                except OSError:
                    pass
                return self.reply([])
            if path == "/api/events":
                return self.events()
            if path == "/api/records":
                return self.reply(list_records(covers))
            if path == "/api/names":
                return self.reply(names.status())
            if path == "/api/phones":
                return self.reply(phones.invitation())
            if path == "/api/lyrics":
                q = dict(parse_qsl(urlsplit(self.path).query))
                return self.attempt(lambda: names.library.lyrics(q.get("artist", ""), q.get("title", ""), q.get("album", ""), int(float(q.get("seconds") or 0))))
            if path == "/api/depth":
                return self.depth(dict(parse_qsl(urlsplit(self.path).query)).get("cover"))
            if path == "/api/reference":
                q = dict(parse_qsl(urlsplit(self.path).query))
                reference = read_reference(state, q.get("artist", ""), q.get("title", ""), q.get("manual") == "1")
                return self.reply(reference or {"error": "No local reference"}, status=200 if reference else 404)
            if path == "/api/version":
                return self.reply({"version": watcher.version})
            if path in ("/", "/index.html"):
                page = (app / "index.html").read_text(encoding="utf-8").replace("__VERSION__", app_version(app))
                return self.reply(page.encode(), "text/html; charset=utf-8")
            file = picture(app, covers, state, path)
            try:
                return self.reply(file.read_bytes(), mimetypes.guess_type(file.name)[0] or "application/octet-stream")
            except (OSError, AttributeError):
                return self.reply({"error": "Not found"}, status=404)

        do_HEAD = do_GET

        def attempt(self, work):
            """The internet is allowed to fail; the page carries on without."""
            try:
                return self.reply(work())
            except (OSError, RuntimeError, ValueError, KeyError) as problem:
                print(f"{self.path.split('?')[0]}: {type(problem).__name__}: {problem}", flush=True)
                return self.reply({"error": str(problem) or type(problem).__name__}, status=502)

        def do_POST(self):
            size, most = int(self.headers.get("Content-Length") or 0), 2_000_000 if self.path == "/api/identify" else 50_000
            if not self.local() or size > most or self.path not in ("/api/heartbeat", "/api/identify", "/api/album", "/api/names", "/api/stage", "/api/phones", "/api/confirmed", "/api/listens", "/api/projectm/recovery", "/api/projectm/profile", "/api/projectm/bench"):
                self.close_connection = True
                return self.reply({"error": "Not found"}, status=404)
            body = self.rfile.read(size)
            if self.path == "/api/identify":
                return self.attempt(lambda: names.identify(body))
            try:
                sent = json.loads(body)
                if not isinstance(sent, dict):
                    raise ValueError
            except ValueError:
                return self.reply({"error": "Not JSON"}, status=400)
            if self.path == "/api/projectm/bench":
                if not self.kiosk_local():
                    return self.reply({"error":"Kiosk only"},status=403)
                try:
                    ok=bench_protocol.accept(state,sent)
                    return self.reply({"ok":ok},status=200 if ok else 400)
                except OSError:
                    return self.reply({"error":"Benchmark storage unavailable"},status=503)
            if self.path == "/api/projectm/profile":
                if not self.kiosk_local():
                    return self.reply({"error":"Kiosk only"},status=403)
                try:
                    return self.reply({"ok":gpu_profiles.record(sent)})
                except (OSError,sqlite3.Error):
                    return self.reply({"error":"Profile unavailable"},status=503)
            if self.path == "/api/projectm/recovery":
                if not self.kiosk_local():
                    return self.reply({"error": "Kiosk only"}, status=403)
                try:
                    return self.reply(recovery.event(sent))
                except ValueError as problem:
                    return self.reply({"error": str(problem)}, status=400)
                except OSError:
                    return self.reply({"error": "Recovery storage unavailable"}, status=503)
            if self.path in ("/api/confirmed", "/api/listens"):
                if not names.allowed:
                    return self.reply({"error": "Record naming is off"}, status=403)
                try:
                    result = (names.listens.remember(sent.get("song")) if self.path == "/api/confirmed"
                              else names.listens.record(sent))
                    return self.reply(result)
                except (ValueError, sqlite3.Error, OSError):
                    return self.reply({"error": "Could not save confirmed listen metadata"}, status=400)
            if self.path == "/api/names":
                names.allow(sent.get("allowed"))
                return self.reply(names.status())
            if self.path == "/api/stage":
                phones.tell(sent)
                return self.reply({"ok": True})
            if self.path == "/api/phones":
                if sent.get("forget"):
                    phones.new_key()
                return self.reply(phones.invitation())
            if self.path == "/api/album":
                return self.attempt(lambda: self.album(sent))
            return self.heartbeat(sent)

        def depth(self, cover):
            if not cover:
                return self.reply({"ready": depth.ready})
            path = unquote(urlsplit(cover).path)
            file = picture(app, covers, state, path) if path.startswith(("/covers/", "/art/")) else None
            if not file:
                return self.reply({"error": "Not found"}, status=404)
            try:
                return self.reply(depth.read(file), "application/octet-stream")
            except Exception as problem:  # a picture it can't read, or a network that won't start: the visuals do without
                print(f"/api/depth: {type(problem).__name__}: {problem}", flush=True)
                return self.reply({"error": str(problem) or type(problem).__name__}, status=502)

        def album(self, sent):
            if sent.get("right"):
                return {"album": names.library.correct(sent["song"], sent.get("wrong"), sent["right"])}
            if sent.get("others"):
                return {"others": names.library.candidates(sent["song"])}
            library, song, heard = names.library, sent["song"], sent.get("heard") or []
            if sent.get("maybe"):
                library.look_up(song, heard)
                return {}
            known = bool(library.already_played(song))
            both = library.record_with(song, heard, sent.get("wrong")) if heard else None
            album, others = both or library.album_for(song)
            return {"album": album, "others": others, "known": known, "together": bool(both)}

        def heartbeat(self, report):
            if report.get("ok") is False:
                print("Page failed:", report.get("error"), flush=True)
            state.mkdir(parents=True, exist_ok=True)
            fresh = state / f"heartbeat.{threading.get_ident()}"
            fresh.write_text(json.dumps({**report, "time": time.time(), "remote": tv.get("state"), "remote_used": tv.get("pressed")}))
            os.replace(fresh, state / "heartbeat.json")
            # A phone or another browser must not mask a wedged TV.
            if report.get("kiosk") is True and self.kiosk_local():
                fresh.write_text(json.dumps({**report, "time": time.time()}))
                os.replace(fresh, state / "kiosk-heartbeat.json")
                if not report.get("idle") and not report.get("menu_open"):
                    try:
                        gpu_profiles.record(report.get("projectm"), report.get("remote_frame"))
                    except (OSError,sqlite3.Error):
                        pass  # Profiling must not interfere with the heartbeat.
            try:
                performance.record(report)
            except (OSError, sqlite3.Error) as problem:
                # A full disk or a busy report reader must never stop heartbeats.
                print("Performance log unavailable:", type(problem).__name__, flush=True)
            self.reply({"ok": True})

        def events(self):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            sent = {"version": None, "records": watcher.records, "settings": watcher.settings}
            cursor = watcher.sequence
            try:
                while True:
                    # Snapshot before writing. A key arriving during flush must wake us too.
                    generation = watcher.generation
                    if sent["version"] != watcher.version:
                        sent["version"] = watcher.version
                        self.wfile.write(f"event: version\ndata: {json.dumps({'version': watcher.version, 'now': watcher.now})}\n\n".encode())
                    if sent["records"] != watcher.records:
                        sent["records"] = watcher.records
                        self.wfile.write(b"event: records\ndata: {}\n\n")
                    if sent["settings"] != watcher.settings:
                        sent["settings"] = watcher.settings
                        self.wfile.write(b"event: names\ndata: {}\n\n")
                    for seq, event, data in watcher.sent:
                        if seq > cursor:
                            cursor = seq
                            self.wfile.write(f"event: {event}\ndata: {data}\n\n".encode())
                    self.wfile.write(b": still here\n\n")
                    self.wfile.flush()
                    watcher.wait_for_change(generation)
            except OSError:
                pass  # the page went away

    return Handler


def serve(app, covers, state, port, dev=False, host="127.0.0.1", phone_port=8799):
    app, covers, state = Path(app), Path(covers), Path(state)
    watcher, tv = Watcher(app, covers, state, dev), {"state": "off"}
    names = Names(state, lambda: list_records(covers), watcher.names_changed)
    phones = Phones(app, state, lambda path: picture(app, covers, state, path), watcher.send)
    phones.start(phone_port)
    server = ThreadingHTTPServer((host, port), make_handler(app, covers, state, watcher, names, tv, phones, Depth(state)))
    server.daemon_threads = True
    if not dev:  # your computer's screen doesn't need one
        threading.Thread(target=remote.run, args=(watcher.press, tv), daemon=True).start()
    threading.Thread(target=watcher.run, daemon=True).start()
    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--app", required=True)
    parser.add_argument("--covers", required=True)
    parser.add_argument("--state", required=True)
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--host", default="127.0.0.1", help="only a container needs another")
    parser.add_argument("--phone-port", type=int, default=8799, help="where phones find their remote")
    options = parser.parse_args()
    try:
        serve(options.app, options.covers, options.state, options.port, host=options.host, phone_port=options.phone_port).serve_forever()
    except KeyboardInterrupt:
        pass

