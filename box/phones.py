"""The phone remote: a page any phone in the house can open, once it has scanned the code on the TV.

It has a door of its own. The app answers only to this computer; this answers to the network, but knows just two things:
what is on the TV, and the buttons you can press. Both need the key that is in the code.
"""
import hmac
import json
import mimetypes
import os
import re
import secrets
import socket
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

BUTTONS = {"hello", "key", "scene", "row", "albums", "album", "action", "names"}


def own_address():
    """This computer's address in the house. Nothing is sent to find it."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))
            return s.getsockname()[0]
        except OSError:
            return ""


class Phones:
    def __init__(self, app, state, picture, send):
        self.app, self.state, self.picture, self.send = Path(app), Path(state), picture, send
        self.changed = threading.Condition()
        self.stage, self.count, self.told = {}, 0, 0
        self.port, self.problem = 0, "The phone remote isn't running"
        try:
            self.key = json.loads((self.state / "phones.json").read_text())["key"]
        except (OSError, ValueError, KeyError):
            self.key = ""

    def power_enabled(self):
        # Opt in on the Pi itself. Do not grant the server additional privileges.
        return (self.state / "allow-phone-power").is_file() and Path("/proc/device-tree/model").is_file()

    def new_key(self):
        """A new code. Phones that knew the old one have to scan again."""
        self.key = secrets.token_urlsafe(16)
        self.state.mkdir(parents=True, exist_ok=True)
        fresh = self.state / "phones.json.new"
        fresh.touch(0o600)
        fresh.write_text(json.dumps({"key": self.key}))
        fresh.replace(self.state / "phones.json")

    def start(self, port):
        if not self.key:
            self.new_key()
        try:
            server = ThreadingHTTPServer(("0.0.0.0", port), make_handler(self))
        except OSError as problem:
            self.problem = f"The phone remote couldn't start: {problem.strerror}"
            return None
        server.daemon_threads = True
        self.port, self.problem = server.server_address[1], ""
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server

    def invitation(self):
        """What the code on the TV says: {"url": ...} or {"problem": ...}"""
        if self.problem:
            return {"problem": self.problem}
        # A container can't see the address of the computer it runs on, so it has to be told.
        address = os.environ.get("FIDELITY_ADDRESS")
        address = own_address() if address is None else address.strip().rstrip("/")
        if not address:
            return {"problem": "Set FIDELITY_ADDRESS to this computer's address, such as 192.168.1.20, and start Fidelity again."}
        return {"url": f"{address if '://' in address else f'http://{address}:{self.port}'}/#{self.key}"}

    def tell(self, stage):
        """The page on the TV says what it is showing."""
        with self.changed:
            self.told = time.time()
            if stage != self.stage:
                self.stage = stage
                self.count += 1
                self.changed.notify_all()

    def look(self, after, seconds=10):
        """What's on the TV, as soon as it is different from what this phone saw last."""
        with self.changed:
            self.changed.wait_for(lambda: self.count != after, timeout=seconds)
            on = time.time() - self.told < 25
            return {"count": self.count, "stage": self.stage if on else None}


def make_handler(phones):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        timeout = 60

        def log_message(self, *_):
            pass

        def reply(self, body, kind="application/json", status=200):
            body = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' blob: https://*.mzstatic.com; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
            try:
                self.end_headers()
                self.wfile.write(body)
            except OSError:
                self.close_connection = True  # the phone went away

        def welcome(self):
            return hmac.compare_digest(self.headers.get("X-Fidelity-Key", "").encode(), phones.key.encode())

        def do_GET(self):
            url = urlsplit(self.path)
            path = unquote(url.path)
            files = {"/": "phone/index.html", "/icon.svg": "icon.svg", "/fonts/archivo.woff2": "fonts/archivo.woff2"}
            if path in files or re.fullmatch(r"/phone/[\w-]+\.(js|css|jpg|webmanifest)", path):
                try:
                    file = phones.app / files.get(path, path[1:])
                    return self.reply(file.read_bytes(), mimetypes.guess_type(file.name)[0] or "application/octet-stream")
                except OSError:
                    return self.reply({"error": "Not found"}, status=404)
            if not self.welcome():
                return self.reply({"error": "Scan the code on the TV"}, status=401)
            if path == "/api/stage":
                after = re.fullmatch(r"after=(-?\d{1,12})", url.query)
                return self.reply({**phones.look(int(after[1]) if after else -1), "power": phones.power_enabled()})
            if path.startswith(("/covers/", "/art/")):
                file = phones.picture(path)
                if file:
                    return self.reply(file.read_bytes(), mimetypes.guess_type(file.name)[0] or "application/octet-stream")
            return self.reply({"error": "Not found"}, status=404)

        def do_POST(self):
            size = self.headers.get("Content-Length", "")
            if not self.welcome() or self.path != "/api/do" or not size.isdigit() or int(size) > 2000:
                self.close_connection = True
                return self.reply({"error": "Scan the code on the TV"}, status=401)
            try:
                sent = json.loads(self.rfile.read(int(size)))
                if sent["do"] == "power" and phones.power_enabled():
                    action = sent.get("action")
                    if action not in ("poweroff", "reboot") or sent.get("confirm") is not True:
                        raise ValueError
                    try:
                        subprocess.run(["systemctl", "--no-ask-password", action], check=True, timeout=8)
                    except (OSError, subprocess.SubprocessError):
                        return self.reply({"error": "Power command unavailable"}, status=503)
                    return self.reply({"ok": True})
                if sent["do"] not in BUTTONS:
                    raise ValueError
            except (ValueError, KeyError, TypeError):
                return self.reply({"error": "Not a button"}, status=400)
            phones.send("phone", json.dumps(sent))
            return self.reply({"ok": True})

    return Handler
