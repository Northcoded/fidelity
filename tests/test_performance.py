import json
from datetime import datetime, timedelta
from pathlib import Path
import sqlite3
import tempfile
import unittest
from box.performance import PerformanceLog, DB, report


class DailyPerformance(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.state = Path(self.temp.name)
        self.today = datetime(2026, 12, 27, 16).date()
        self.now = datetime(2026, 12, 27, 16).timestamp()
        self.log = self.new_log()

    def new_log(self):
        return PerformanceLog(self.state, clock=lambda: self.now, metrics=lambda: (53.2, 1.2))

    def beat(self, **kwargs):
        self.log.record(dict(version="abc123", scene="acid", height=540, music=True,
                             fps=28, target_fps=30, **kwargs))

    def test_dedup_across_restart_and_rate_limit(self):
        self.beat()
        self.beat()
        self.now += 5
        self.beat()
        self.log = self.new_log()
        self.beat()
        self.now += 30
        self.beat()
        data = report(self.state / DB, today=self.today)
        self.assertEqual(data["daily"][str(self.today)]["playing"], 2)
        self.assertEqual(data["visuals"][0]["samples"], 2)

    def test_render_metrics_privacy_and_idle(self):
        for fps in (15, 19, 24, 30, 30, 30):
            self.log.record(dict(version="abc123", scene="acid", height=540, music=True, fps=fps,
                                 target_fps=30, song="Private artist", mic="Private device",
                                 sound=-42, bpm=110, names="A private title"))
            self.now += 30
        self.log.record(dict(version="abc123", scene="acid", height=540, idle=True, fps=0, target_fps=30))
        self.now += 30
        self.log.record(dict(ok=False, error="secret detail", version="abc123"))
        self.now += 30
        self.log.record(dict(version="abc123", scene="acid", height=540, fps=1, music=True, render_sample=False))
        data = report(self.state / DB, today=self.today)
        row = data["visuals"][0]
        self.assertTrue(row["review"])
        self.assertEqual(row["slow_pct"], 50)
        self.assertEqual(row["p10_fps"], 15)
        self.assertEqual(row["median_fps"], 27)
        self.assertEqual(data["daily"][str(self.today)]["idle"], 1)
        self.assertEqual(data["daily"][str(self.today)]["error"], 1)
        self.assertNotIn("Private", json.dumps(data))
        self.assertNotIn("secret detail", (self.state / DB).read_bytes().decode("latin-1"))
        self.assertNotIn("Private", (self.state / DB).read_bytes().decode("latin-1"))

    def test_retention_and_bad_inputs(self):
        self.now -= 31 * 86400
        self.beat()
        self.now += 31 * 86400
        self.log.record(dict(version="long value with spaces", scene="secret / invalid",
                             height=float("inf"), fps=float("nan"), music=True))
        data = report(self.state / DB, days=30, today=self.today)
        self.assertEqual(len(data["daily"]), 1)
        self.assertEqual(data["visuals"], [])
        with sqlite3.connect(self.state / DB) as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM samples").fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT version, scene FROM samples").fetchone(), ("unknown", "unknown"))

    def test_empty_report(self):
        data = report(self.state / DB, today=self.today)
        self.assertEqual(data["visuals"], [])
        self.assertFalse((self.state / DB).exists())


if __name__ == "__main__":
    unittest.main()
