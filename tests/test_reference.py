import json
import tempfile
import unittest
from pathlib import Path
from box.reference import reference_path, read_reference, analyse_pcm, analyse_chunks


class References(unittest.TestCase):
    def test_manual_named_separate_and_no_path_traversal(self):
        with tempfile.TemporaryDirectory() as folder:
            path = reference_path(folder, "Artist", "Track")
            self.assertEqual(path, reference_path(folder, " artist ", "TRACK"))
            self.assertNotEqual(path, reference_path(folder, manual=True))
            self.assertEqual(reference_path(folder, "../../etc", "/secret").parent, Path(folder) / "references")
            path.parent.mkdir()
            self.assertIsNone(read_reference(folder, "Artist", "Track"))
            data = {"version": 1, "rate": 20, "width": 6, "frames": [-40] * 720}
            path.write_text(json.dumps(data))
            self.assertEqual(read_reference(folder, "Artist", "Track"), data)
            self.assertIsNone(read_reference(folder, manual=True))
            for change in ({"version": 2}, {"frames": [float("nan")] * 720}, {"frames": [0] * 7}):
                path.write_text(json.dumps({**data, **change}))
                self.assertIsNone(read_reference(folder, "Artist", "Track"))
            path.write_text("x" * 2_000_001)
            self.assertIsNone(read_reference(folder, "Artist", "Track"))

    def test_offline_feature_extraction(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest("Optional offline NumPy dependency missing")
        pcm = .2 * np.sin(np.arange(48000 * 7) * 2 * np.pi * 200 / 48000)
        frames = np.array(analyse_pcm(pcm), dtype=float).reshape(-1, 6)
        self.assertTrue(139 <= len(frames) <= 140)
        self.assertGreater(frames[:, 1].mean(), frames[:, -1].mean() + 30)
        self.assertTrue(np.isfinite(frames).all())
        chunked = analyse_chunks(np.array_split(pcm.astype(np.float32), 37))
        self.assertEqual(chunked, frames.ravel().tolist())
