import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from box import projectm


class ProjectMTests(unittest.TestCase):
    def test_local_presets_are_bounded(self):
        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder)
            root = state / "projectm"
            self.assertEqual(projectm.presets(state), [])
            root.mkdir()
            (root / "bad.milk").write_text("invalid")
            (root / "huge.milk").write_text("[preset00]" + "x"*65536)
            (root / "link.milk").symlink_to(root / "good.milk")
            (root / "good.milk").write_text("[preset00]\nzoom=1")
            self.assertEqual(projectm.presets(state), [["good", "[preset00]\nzoom=1"]])

    def test_rejects_modified_runtime(self):
        with tempfile.TemporaryDirectory() as folder, patch("urllib.request.urlopen") as fetch:
            fetch.return_value.__enter__.return_value.read.return_value = b"wrong"
            with self.assertRaises(OSError):
                projectm.runtime(Path(folder), "koel_projectm.js")
            self.assertEqual(list(Path(folder).iterdir()), [])
