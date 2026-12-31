#!/usr/bin/env python3
"""Is a drop heard when there is one, and only then? With a room's noise and a record's rumble under it.  drop.py out/fidelity-native [out.wav]"""
import json
import math
import random
import struct
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

RATE, S = 48000, 60 / 124


def song(t, kind, roll):
    """kind: 'full', 'build' (all but the bass), 'quiet' (only a soft tune), or 'loud note'"""
    f = t % S
    tune = 0.2 * math.sin(math.tau * [330, 392, 440, 349][int(t / S / 4) % 4] * t)
    if kind == "quiet":
        return 0.25 * tune
    v = tune + 0.16 * math.exp(-(t % (S / 2)) * 60) * roll()
    if kind == "build":
        return v + 0.3 * math.exp(-(t % (S / 2)) * 25) * roll()
    return v + 0.7 * math.exp(-f * 14) * math.sin(math.tau * 55 * f + 3 * math.exp(-f * 40)) + 0.25 * math.sin(math.tau * 82 * t)


def make(path, parts):
    dice = random.Random(3)
    roll, out, t = lambda: dice.uniform(-1, 1), bytearray(), 0.0
    for kind, seconds in parts:
        for _ in range(int(seconds * RATE)):
            v = (0.3 * song(t, kind, roll) if kind else 0) + 0.002 * roll() + 0.004 * math.sin(math.tau * 14 * t)
            out += struct.pack("<h", int(max(-1, min(1, v)) * 32767))
            t += 1 / RATE
    with wave.open(str(path), "wb") as w:
        w.setparams((1, 2, RATE, 0, "NONE", ""))
        w.writeframes(bytes(out))


def hear(program, parts):
    with tempfile.TemporaryDirectory() as folder:
        make(Path(folder) / "a.wav", parts)
        return [json.loads(x) for x in subprocess.run([program, "--drops", "--wav", f"{folder}/a.wav"], capture_output=True, text=True, check=True).stdout.splitlines()]


if __name__ == "__main__":
    if len(sys.argv) > 2:
        sys.exit(make(sys.argv[2], [(None, 1), ("full", 14), ("build", 8), ("full", 12)]))
    bad = []
    for name, parts, at in (
        ("a build-up of 8 s", [(None, 1), ("full", 14), ("build", 8), ("full", 6)], 23),
        ("no build-up", [(None, 1), ("full", 30)], None),
        ("a song that starts without bass", [(None, 2), ("build", 9), ("full", 6)], None),
        ("two bars without a kick", [(None, 1), ("full", 14), ("build", 1), ("full", 10)], None),
        ("a quiet part", [(None, 1), ("full", 14), ("quiet", 10)], None),
    ):
        rows = hear(sys.argv[1], parts)
        landed, most = [r["at"] for r in rows if r["landed"]], max(r["coming"] for r in rows)
        good = (len(landed) == 1 and abs(landed[0] - at) < 0.25 and most > 0.7) if at else not landed and most < 0.35
        print(f"{name}: landed at {landed}, seemed near up to {most:.2f}{'' if good else '   WRONG'}")
        if not good:
            bad.append(name)
    sys.exit("; ".join(bad) or 0)
