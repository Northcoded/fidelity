import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from server import Watcher


class Delivery(unittest.TestCase):
    def test_button_during_flush_does_not_wait_for_another_button(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            watcher = Watcher(path, path, path, False)
            before = watcher.generation
            with patch("server.time.time", return_value=123):
                watcher.press("up")
                watcher.press("down")
            with patch.object(watcher.changed, "wait", side_effect=AssertionError("lost wakeup")):
                watcher.wait_for_change(before)
            self.assertEqual(watcher.sent, [(1, "key", "up"), (2, "key", "down")])
