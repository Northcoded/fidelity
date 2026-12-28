"""Local-only, bounded performance history from the existing kiosk heartbeat."""
import argparse
from collections import defaultdict
from contextlib import closing
from datetime import date, datetime, timedelta
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import statistics
import threading
import time

INTERVAL = 30  # at most one write per 30 seconds, even across server restarts
RETENTION = 30
DB = "performance.sqlite3"
SCHEMA = """CREATE TABLE IF NOT EXISTS samples (
    bucket INTEGER PRIMARY KEY, day TEXT NOT NULL, version TEXT NOT NULL,
    scene TEXT NOT NULL, height INTEGER NOT NULL, state TEXT NOT NULL,
    fps REAL, target INTEGER NOT NULL, temperature REAL, load REAL
)"""
ID = re.compile(r"[a-zA-Z0-9_-]{1,64}\Z")


def number(value, low, high):
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if low <= value <= high:
            return value
    return None


def identifier(value):
    if isinstance(value, str) and ID.fullmatch(value):
        return value
    return "unknown"


def system_metrics():
    try:
        temperature = float(Path("/sys/class/thermal/thermal_zone0/temp").read_text()) / 1000
    except (OSError, ValueError):
        temperature = None
    try:
        load = os.getloadavg()[0]
    except (OSError, AttributeError):
        load = None
    return number(temperature, -20, 120), number(load, 0, 1000)


class PerformanceLog:
    def __init__(self, state, clock=time.time, metrics=system_metrics):
        self.path = Path(state) / DB
        self.clock, self.metrics = clock, metrics
        self.lock = threading.Lock()
        self.bucket = None
        self.day = None

    def record(self, page):
        # No audio, recording names, microphone names, account data, network
        # addresses or error strings are persisted. Only coarse render metrics.
        instant = self.clock()
        bucket = int(instant // INTERVAL)
        with self.lock:
            if bucket == self.bucket:
                return
            self.bucket = bucket
            day = datetime.fromtimestamp(instant).date()
            status = ("error" if page.get("ok") is False else "idle" if page.get("idle")
                      else "playing" if page.get("music") else "quiet")
            fps = number(page.get("fps"), 0, 240)
            height = int(number(page.get("height"), 1, 8192) or 0)
            if status not in ("playing", "quiet") or page.get("render_sample") is False or fps is None or fps == 0 or not height:
                fps = None
            target = 30 if page.get("target_fps") == 30 else 60 if page.get("target_fps") == 60 else 30
            temperature, load = self.metrics()
            self.path.parent.mkdir(parents=True, exist_ok=True)
            # Short timeout: telemetry should never interfere with rendering.
            with closing(sqlite3.connect(self.path, timeout=.15)) as conn, conn:
                conn.execute(SCHEMA)
                conn.execute("INSERT OR IGNORE INTO samples VALUES (?,?,?,?,?,?,?,?,?,?)",
                             (bucket, day.isoformat(), identifier(page.get("version")),
                              identifier(page.get("scene")), height, status, fps, target, temperature, load))
                if day != self.day:
                    cutoff = (day - timedelta(days=RETENTION - 1)).isoformat()
                    conn.execute("DELETE FROM samples WHERE day < ?", (cutoff,))
            self.day = day


def report(path, days=1, today=None):
    first = (today or date.today()) - timedelta(days=days - 1)
    result = {"schema": 1, "days": days, "since": first.isoformat(), "sample_interval_seconds": INTERVAL,
              "daily": {}, "visuals": []}
    path = Path(path)
    if not path.is_file():
        return result
    # Read only: exporting a report cannot mutate the log.
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)) as conn:
        rows = conn.execute("SELECT day, version, scene, height, state, fps, target, temperature, load "
                            "FROM samples WHERE day >= ? ORDER BY day, bucket", (first.isoformat(),))
        groups = defaultdict(list)
        for day, version, scene, height, status, fps, target, temperature, load in rows:
            daily = result["daily"].setdefault(day, {"playing": 0, "quiet": 0, "idle": 0, "error": 0,
                                                     "max_temperature_c": None, "max_load_1m": None})
            daily[status] += 1
            for key, value in (("max_temperature_c", temperature), ("max_load_1m", load)):
                if value is not None:
                    daily[key] = round(max(daily[key] if daily[key] is not None else value, value), 2)
            if fps is not None:
                groups[(day, version, scene, height, status, target)].append(fps)
        for (day, version, scene, height, status, target), values in sorted(groups.items()):
            values.sort()
            count = len(values)
            threshold = target * 5 / 6
            result["visuals"].append({
                "day": day, "version": version, "scene": scene, "height": height,
                "state": status, "target_fps": target, "samples": count,
                "median_fps": round(statistics.median(values), 1),
                "p10_fps": round(values[max(0, math.ceil(count * .1) - 1)], 1),
                "min_fps": round(values[0], 1),
                "slow_pct": round(100 * sum(x < threshold for x in values) / count, 1),
                "review": count >= 5 and sum(x < threshold for x in values) / count >= .2,
            })
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--days", type=int, default=1, choices=range(1, RETENTION + 1), metavar="1-30")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    data = report(args.state / DB, args.days)
    if args.json:
        print(json.dumps(data, indent=2))
        return
    print(f"Fidelity performance — last {args.days} day(s) (30-second samples)")
    if not data["daily"]:
        print("No samples yet. Leave Fidelity running and try again later.")
    for day, row in data["daily"].items():
        print(f"{day}: {row['playing']} playing, {row['quiet']} quiet, {row['idle']} idle, "
              f"{row['error']} failed-page samples; peak CPU temperature {row['max_temperature_c']} C")
    for row in data["visuals"]:
        review = " REVIEW" if row["review"] else " (limited data)" if row["samples"] < 5 else ""
        print(f"{row['day']} {row['version'][:8]} {row['scene']} {row['height']}p {row['state']}: "
              f"median {row['median_fps']} fps, p10 {row['p10_fps']}, "
              f"{row['slow_pct']}% slow, n={row['samples']}{review}")


if __name__ == "__main__":
    main()
