"""Reading depth: who may ask for what, and that each cover is only worked out once."""
import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import server  # noqa: E402
from box.depth import Depth  # noqa: E402


class DepthTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name)
        (self.home / "covers").mkdir()
        self.cover = self.home / "covers/Nobody - Nowhere (2026).png"
        self.cover.write_bytes(b"a picture")
        self.web = server.serve(ROOT / "app", self.home / "covers", self.home / "state", 0, dev=True, phone_port=0)
        threading.Thread(target=self.web.serve_forever, daemon=True).start()
        self.addCleanup(self.web.server_close)
        self.addCleanup(self.web.shutdown)

    def ask(self, query=""):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{self.web.server_port}/api/depth{query}", timeout=10) as answer:
                return answer.status, answer.read()
        except urllib.error.HTTPError as problem:
            return problem.code, problem.read()

    def test_says_when_it_cannot(self):
        with mock.patch.object(Depth, "ready", False):
            self.assertEqual(json.loads(self.ask()[1]), {"ready": False})
            self.assertEqual(self.ask("?cover=" + quote("/covers/" + quote(self.cover.name) + "?123"))[0], 502)

    def test_each_cover_once(self):
        where = "?cover=" + quote("/covers/" + quote(self.cover.name) + "?123")
        with mock.patch.object(Depth, "ready", True), mock.patch.object(Depth, "work_out", return_value=b"far, near") as work:
            self.assertEqual(self.ask(where), (200, b"far, near"))
            self.assertEqual(self.ask(where), (200, b"far, near"))
            self.assertEqual(work.call_count, 1)
            self.cover.write_bytes(b"a better picture")
            self.ask(where)
            self.assertEqual(work.call_count, 2)

    def test_only_covers(self):
        (self.home / "state").mkdir(exist_ok=True)
        (self.home / "state/settings.json").write_text("{}")
        for path in ("/covers/../state/settings.json", "/js/main.js", "/art/../../settings.json", "/etc/passwd", "/covers/missing.jpg"):
            self.assertEqual(self.ask("?cover=" + quote(path))[0], 404, path)


if __name__ == "__main__":
    unittest.main()
