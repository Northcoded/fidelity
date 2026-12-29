"""Bounded local per-preset render telemetry; no music or audio payloads."""
import argparse
from contextlib import closing
import json
from pathlib import Path
import re
import sqlite3
import threading
import time

DB = "gpu-profile.sqlite3"
MAX_ROWS = 20000
SCHEMA = """CREATE TABLE IF NOT EXISTS profiles (
    key TEXT, engine TEXT, height INTEGER, updated REAL, data TEXT,
    PRIMARY KEY(key,engine,height))"""


def metric(value, limit):
    if type(value) in (int, float) and 0 <= value <= limit:
        return round(value, 2)
    return None


class GPUProfileLog:
    def __init__(self, state, clock=time.time):
        self.path = Path(state) / DB
        self.clock = clock
        self.lock = threading.Lock()

    def record(self, data, ui_ms=None):
        if not isinstance(data, dict) or data.get("loading") or data.get("priority"):
            return False
        key, engine, name = (data.get(x) for x in ("key", "engine", "preset"))
        h, p = data.get("height"), data.get("profile")
        if (not isinstance(key, str) or not re.fullmatch("[a-f0-9]{64}", key)
                or engine not in ("main", "worker") or not isinstance(name, str)
                or type(h) is not int or not 1 <= h <= 4320 or not isinstance(p, dict)
                or not metric(p.get("frames"), 100_000_000)):
            return False
        values = {k: metric(p.get(k), limit) for k, limit in {
            "fps": 240, "frame_p95": 60000, "frame_max": 60000, "cpu_p95": 60000,
            "gpu_p95": 60000, "gpu_samples": 10000, "load_ms": 60000, "first_frame_ms": 60000,
            "heap_mb": 4096,
        }.items()}
        if not values["gpu_samples"]:
            values["gpu_p95"] = None
        values["switch_ms"] = metric(data.get("switch_ms"), 120000)
        values["ui_ms"] = metric(ui_ms, 60000)
        values["gpu_timing"] = p.get("gpu_timing") is True
        now = self.clock()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.lock, closing(sqlite3.connect(self.path, timeout=.15)) as conn, conn:
            conn.execute(SCHEMA)
            conn.execute("CREATE INDEX IF NOT EXISTS profiles_updated ON profiles(updated)")
            row = conn.execute("SELECT data FROM profiles WHERE key=? AND engine=? AND height=?", (key, engine, h)).fetchone()
            current = json.loads(row[0]) if row else {"samples": 0, "peaks": {}, "heap_min": None}
            # Do not replace an accurate p95 with zero when timing isn't supported.
            for field in ("frame_p95", "frame_max", "cpu_p95", "gpu_p95", "load_ms", "switch_ms", "heap_mb", "ui_ms"):
                x = values[field]
                if x is not None:
                    current["peaks"][field] = max(current["peaks"].get(field, 0), x)
            if values["heap_mb"] is not None:
                low = current["heap_min"]
                current["heap_min"] = values["heap_mb"] if low is None else min(low, values["heap_mb"])
            current.update(name=name[:240], samples=current["samples"]+1, latest=values)
            conn.execute("INSERT OR REPLACE INTO profiles VALUES (?,?,?,?,?)", (key, engine, h, now, json.dumps(current)))
            if row is None:
                conn.execute("DELETE FROM profiles WHERE rowid IN (SELECT rowid FROM profiles ORDER BY updated DESC,rowid DESC LIMIT -1 OFFSET ?)", (MAX_ROWS,))
        return True


def report(state):
    path = Path(state) / DB
    if not path.is_file():
        return []
    with closing(sqlite3.connect(path.resolve().as_uri()+"?mode=ro", uri=True, timeout=2)) as conn:
        rows = conn.execute("SELECT key,engine,height,updated,data FROM profiles ORDER BY updated DESC").fetchall()
    return [dict(key=k,engine=e,height=h,updated=t,**json.loads(d)) for k,e,h,t,d in rows]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--sort", choices=("frame_p95","gpu_p95","cpu_p95","switch_ms","heap_mb","ui_ms"), default="frame_p95")
    args = parser.parse_args()
    data = sorted(report(args.state), key=lambda r: r["peaks"].get(args.sort, -1), reverse=True)
    if args.json:
        print(json.dumps(data, indent=2))
        return
    if not data:
        print("No projectM GPU samples yet. Cycle presets on the TV.")
    for row in data[:30]:
        p = row["peaks"]
        fmt=lambda k: p.get(k,"—")
        print(f"{row['engine']:6} {row['height']:4}p  frame {fmt('frame_p95')} ms / GPU {fmt('gpu_p95')} ms / "
              f"CPU {fmt('cpu_p95')} ms / switch {fmt('switch_ms')} ms / heap {fmt('heap_mb')} MiB  {row['name']}")
    if data:
        print("Peak rolling p95s; GPU — means unavailable. WASM heap is not GPU memory.")


if __name__ == "__main__":
    main()

