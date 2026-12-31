#!/usr/bin/env python3
"""Does it know a song that it heard before, and where in the song it is? With made-up songs, in other noise and a little faster
the second time. And doesn't it know one that it never heard?  recall.py out/fidelity-native"""
import json
import math
import random
import struct
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

RATE, STEP = 48000, 3


def song(seed, speed, start, seconds, noise):
    """Notes and chords that one seed always makes the same."""
    dice, hiss = random.Random(seed), random.Random(noise)
    beat = dice.uniform(0.21, 0.34)
    notes = [(dice.choice([220, 247, 262, 294, 330, 349, 392, 440]) * dice.choice([1, 2, 2, 4]), dice.choice([196, 220, 262, 294]), dice.random() < 0.3) for _ in range(400)]
    out = []
    for i in range(0, int(seconds * RATE), STEP):
        t = (start + i / RATE) * speed
        k, into = int(t / beat), t % beat
        tune, chord, rest = notes[k % 400]
        v = 0 if rest else sum(math.sin(math.tau * tune * h * t) / h for h in (1, 2, 3)) * math.exp(-into * 5) * 0.3
        v += sum(math.sin(math.tau * chord * h * t) for h in (1, 1.25, 1.5)) * 0.12
        out += [int(max(-1, min(1, v * 0.12 + hiss.gauss(0, 0.004))) * 32767)] * STEP
    return struct.pack(f"<{len(out)}h", *out)


def run(sound, *how):
    with tempfile.NamedTemporaryFile(suffix=".wav") as file:
        with wave.open(file.name, "wb") as w:
            w.setparams((1, 2, RATE, 0, "NONE", ""))
            w.writeframes(sound)
        return [json.loads(x) for x in subprocess.run([sys.argv[1], *how, "--wav", file.name], capture_output=True, text=True, check=True).stdout.splitlines()]


bad = []
with tempfile.TemporaryDirectory() as folder:
    for s in range(4):
        print(f"learned song {s}: {run(song(s, 1, 0, 40, s), '--recall', folder, '--learn', f'song{s}')[0]} prints, {(Path(folder) / f'song{s}.prints').stat().st_size // 1024} KB")
    for s, start in ((0, 0), (1, 11.3), (2, 22.8), (3, 5), (9, 0)):
        rows = [r for r in run(song(s, 1.002, start, 14, 50 + s), "--recall", folder) if r["sure"]]
        if s > 3:
            print("a new song:", rows[0] if rows else "not known")
            bad += ["knew a song it never heard"] if rows else []
            continue
        r = rows[0] if rows else {"at": 99, "song": "", "place": 0}
        off = r["place"] - (start + r["at"])
        good = r["song"] == f"song{s}" and r["at"] < 7 and abs(off) < 0.15
        print(f"song {s} from {start} s: {r['song'] or 'not known'} after {r['at']:.1f} s, {off * 1000:+.0f} ms off{'' if good else '   WRONG'}")
        bad += [] if good else [f"song {s}"]
sys.exit("; ".join(bad) or 0)
