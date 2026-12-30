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

    def test_nested_zip_is_indexed_without_extraction(self):
        import zipfile
        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder)
            with zipfile.ZipFile(state / "projectm.zip", "w") as archive:
                archive.writestr("Presets/Waveform/sub/one.milk", "[preset00]" + "x"*171610)
                archive.writestr("Presets/Reaction/one.MILK", "[preset00]\nzoom=1")
                archive.writestr("Presets/Reaction/invalid.milk", "bad")
                archive.writestr("Textures/one.jpg", "ignored")
            pack = projectm.Pack(state)
            self.addCleanup(lambda: pack.archive.close() if pack.archive else None)
            self.assertEqual(pack.catalog()["groups"], [("Reaction", 2), ("Waveform", 1)])
            self.assertEqual(pack.read(0), ["one", "[preset00]\nzoom=1"])
            self.assertIsNone(pack.read(1))
            self.assertGreater(len(pack.read(2)[1]), 171610)
            self.assertIsNone(pack.read(3))
            self.assertEqual(len(list(state.iterdir())), 1)
            # The server restarted while the page stayed open: it asks for a preset without asking for the list first.
            again = projectm.Pack(state)
            self.addCleanup(lambda: again.archive.close() if again.archive else None)
            self.assertEqual(again.read(0), ["one", "[preset00]\nzoom=1"])
