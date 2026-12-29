import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from box import bench_protocol
from box.gpu_profile import GPUProfileLog, report


def sample(**extra):
    return dict(key="a" * 64, engine="worker", height=540, preset="Synthetic",
                profile=dict(frames=32, fps=30, frame_p95=34, gpu_samples=3,
                             gpu_p95=5, cpu_p95=4, heap_mb=32, gpu_timing=True),
                **extra)


class GPUProfileTests(unittest.TestCase):
    def test_aggregates_by_preset_renderer_and_resolution(self):
        with tempfile.TemporaryDirectory() as folder:
            log = GPUProfileLog(folder)
            first = sample(switch_ms=100)
            self.assertTrue(log.record(first, ui_ms=17))
            second = sample()
            second["profile"].update(heap_mb=64, gpu_samples=0, gpu_p95=999, frame_p95=40)
            self.assertTrue(log.record(second))
            row = report(folder)[0]
            self.assertEqual(row["samples"], 2)
            self.assertEqual(row["heap_min"], 32)
            self.assertEqual(row["peaks"]["heap_mb"], 64)
            self.assertEqual(row["peaks"]["gpu_p95"], 5)
            self.assertEqual(row["peaks"]["frame_p95"], 40)
            self.assertEqual(row["peaks"]["ui_ms"], 17)
            self.assertIsNone(row["latest"]["gpu_p95"])
            log.record(dict(first, engine="main"))
            log.record(dict(first, height=360))
            self.assertEqual(len(report(folder)), 3)

    def test_invalid_and_menu_samples_are_excluded(self):
        with tempfile.TemporaryDirectory() as folder:
            log = GPUProfileLog(folder)
            for data in [None, {}, sample(priority=True), sample(loading=True),
                         dict(sample(), key="bad"), dict(sample(), height=True),
                         dict(sample(), profile={"frames": float("nan")})]:
                self.assertFalse(log.record(data))
            self.assertEqual(report(folder), [])
            data = sample()
            data["profile"].update(frame_p95=float("inf"), heap_mb=-1, fps="30")
            self.assertTrue(log.record(data))
            latest = report(folder)[0]["latest"]
            for field in ("frame_p95", "heap_mb", "fps"):
                self.assertIsNone(latest[field])

    def test_bounded_database_and_no_unexpected_content(self):
        with tempfile.TemporaryDirectory() as folder, patch("box.gpu_profile.MAX_ROWS", 3):
            log = GPUProfileLog(folder)
            for i in range(6):
                log.record(dict(sample(song="private", pcm=[1, 2, 3]), key=f"{i:064x}"))
            rows = report(folder)
            self.assertEqual(len(rows), 3)
            self.assertEqual({row["key"] for row in rows}, {f"{i:064x}" for i in range(3, 6)})
            self.assertNotIn("private", json.dumps(rows))


class BenchmarkProtocolTests(unittest.TestCase):
    def test_token_and_engine_and_dimensions(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            token = "a" * 32
            cfg = dict(token=token, engine="worker", width=960, height=540)
            bench_protocol.write(folder / bench_protocol.REQUEST, cfg)
            self.assertEqual(bench_protocol.request(folder, token), cfg)
            self.assertIsNone(bench_protocol.request(folder, "b" * 32))
            result = dict(engine="worker", width=960, height=540, frames=100)
            for invalid in [dict(result, engine="native"), dict(result, height=720), None]:
                self.assertFalse(bench_protocol.accept(folder, dict(token=token, result=invalid)))
            self.assertFalse(bench_protocol.accept(folder, dict(token="b"*32, result=result)))
            self.assertTrue(bench_protocol.accept(folder, dict(token=token, result=result)))
            self.assertEqual(bench_protocol.read(folder / bench_protocol.RESULT), dict(token=token, result=result))
