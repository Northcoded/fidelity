import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from tools.import_presets import build


class ImportTests(unittest.TestCase):
    def test_routes_and_clamps_without_extracting(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            base = "fDecay=.98\nnWaveMode=4\nzoom=20\n"
            with zipfile.ZipFile(root / "pack.zip", "w") as pack:
                pack.writestr("../simple.milk", base)
                pack.writestr("complex.milk", base + "warp_1=shader_body")
                pack.writestr("invalid.milk", base + "rot=nan")
                pack.writestr("waves.milk", base + "wavecode_0_enabled=1")
            build(root / "pack.zip", root / "out")
            rows = json.loads((root / "out/catalog.json").read_text())
            self.assertEqual([r["route"] for r in rows.values()],
                             ["feedback", "shader", "unsupported", "acid"])
            self.assertEqual(rows["../simple.milk"]["approximation"]["zoom"], .8)
            self.assertFalse((root / "simple.milk").exists())
