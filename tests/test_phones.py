"""The door that is open to the network."""
import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from box.phones import Phones  # noqa: E402


class Door(unittest.TestCase):
    def setUp(self):
        self.sent, self.state = [], Path(tempfile.mkdtemp())
        self.phones = Phones(ROOT / "app", self.state, lambda path: None, lambda *what: self.sent.append(what))
        self.server = self.phones.start(0)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def ask(self, path, body=None, key=None, **headers):
        key = self.phones.key if key is None else key
        request = urllib.request.Request(f"http://127.0.0.1:{self.phones.port}{path}", body and json.dumps(body).encode(), {"X-Fidelity-Key": key, **headers})
        try:
            with urllib.request.urlopen(request, timeout=5) as reply:
                return reply.status, reply.read()
        except urllib.error.HTTPError as reply:
            return reply.code, reply.read()

    def test_nothing_without_the_key(self):
        for key in ("", "guess", "é"):
            if key.isascii():
                self.assertEqual(self.ask("/api/stage", key=key)[0], 401)
                self.assertEqual(self.ask("/api/do", {"do": "key", "key": "ok"}, key=key)[0], 401)
                self.assertEqual(self.ask("/covers/a.jpg", key=key)[0], 401)
        self.assertEqual(self.sent, [])

    def test_only_the_remote_is_here(self):
        self.assertEqual(self.ask("/", key="")[0], 200)
        self.assertEqual(self.ask("/phone/phone.js", key="")[0], 200)
        for path in ("/js/main.js", "/phone/../js/main.js", "/phone/%2e%2e/js/main.js", "/api/names", "/api/reference?manual=1", "/api/phones", "/api/version", "/phones.json"):
            self.assertIn(self.ask(path)[0], (401, 404), path)
        self.assertEqual(self.ask("/api/identify", {"do": "key"})[0], 401)

    def test_buttons_reach_the_tv(self):
        self.assertEqual(self.ask("/api/do", {"do": "key", "key": "ok"})[0], 200)
        self.assertEqual(self.sent, [("phone", '{"do": "key", "key": "ok"}')])
        self.assertEqual(self.ask("/api/do", {"do": "delete everything"})[0], 400)
        self.assertEqual(self.ask("/api/do", ["do"])[0], 400)
        self.assertEqual(self.ask("/api/do", {"do": "key", "key": "x" * 3000})[0], 401)
        self.assertEqual(len(self.sent), 1)

    def test_power_is_paired_opt_in_confirmed_and_limited(self):
        request = {"do": "power", "action": "reboot", "confirm": True}
        with mock.patch("box.phones.subprocess.run") as run:
            self.assertEqual(self.ask("/api/do", request)[0], 400)
            with mock.patch.object(self.phones, "power_enabled", return_value=True):
                self.assertEqual(self.ask("/api/do", request, key="guess")[0], 401)
                self.assertEqual(self.ask("/api/do", dict(request, action="other"))[0], 400)
                self.assertEqual(self.ask("/api/do", dict(request, confirm=False))[0], 400)
                run.assert_not_called()
                self.assertEqual(self.ask("/api/do", request)[0], 200)
                run.assert_called_once_with(["systemctl", "--no-ask-password", "reboot"], check=True, timeout=8)

    def test_a_phone_hears_at_once(self):
        self.phones.tell({"visual": "acid"})
        seen = json.loads(self.ask("/api/stage?after=-1")[1])
        self.assertEqual(seen["stage"], {"visual": "acid"})
        threading.Timer(0.3, self.phones.tell, [{"visual": "dust"}]).start()
        begun = time.time()
        self.assertEqual(json.loads(self.ask(f"/api/stage?after={seen['count']}")[1])["stage"], {"visual": "dust"})
        self.assertLess(time.time() - begun, 2)

    def test_the_code(self):
        with mock.patch.dict("os.environ", {"FIDELITY_ADDRESS": "192.168.1.20"}):
            self.assertEqual(self.phones.invitation()["url"], f"http://192.168.1.20:{self.phones.port}/#{self.phones.key}")
        with mock.patch.dict("os.environ", {"FIDELITY_ADDRESS": "https://remote.example.com/"}):
            self.assertEqual(self.phones.invitation()["url"], f"https://remote.example.com/#{self.phones.key}")
        with mock.patch.dict("os.environ", {"FIDELITY_ADDRESS": ""}):
            self.assertIn("FIDELITY_ADDRESS", self.phones.invitation()["problem"])
        old = self.phones.key
        self.assertEqual(Phones(ROOT / "app", self.state, None, None).key, old)  # kept, so phones stay connected
        self.phones.new_key()
        self.assertEqual(self.ask("/api/stage", key=old)[0], 401)

    def test_a_taken_door_does_not_stop_fidelity(self):
        other = Phones(ROOT / "app", self.state, None, None)
        self.assertIsNone(other.start(self.phones.port))
        self.assertIn("problem", other.invitation())
