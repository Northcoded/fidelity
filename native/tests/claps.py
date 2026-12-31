#!/usr/bin/env python3
"""Somebody claps along with the ring, so many thousandths of a second late, and not very steadily. Does it find that number?
claps.py out/fidelity-native"""
import json
import math
import random
import struct
import subprocess
import sys
import tempfile
import wave

RATE, bad = 48000, []
for late, waver, bumps in ((0, 15, 0), (90, 20, 0), (180, 25, 3), (320, 25, 2), (120, 400, 0)):
    dice = random.Random(late)
    sound = [dice.gauss(0, 0.002) for _ in range(RATE * 40)]
    for k in range(3, 50):
        at = int((k * 0.75 + (late + dice.uniform(-waver, waver)) / 1000) * RATE)
        for i in range(min(1500, max(0, len(sound) - at))):
            sound[at + i] += dice.uniform(-1, 1) * 0.4 * math.exp(-i / 250)
    for _ in range(bumps):  # somebody walks by: low, and not a clap
        at = dice.randrange(RATE * 30)
        for i in range(6000):
            sound[at + i] += 0.3 * math.sin(math.tau * 60 * i / RATE) * math.exp(-i / 1500) * min(1, i / 400)
    with tempfile.NamedTemporaryFile(suffix=".wav") as file:
        with wave.open(file.name, "wb") as w:
            w.setparams((1, 2, RATE, 0, "NONE", ""))
            w.writeframes(struct.pack(f"<{len(sound)}h", *(int(max(-1, min(1, v)) * 32767) for v in sound)))
        r = json.loads(subprocess.run([sys.argv[1], "--clapping", "--wav", file.name], capture_output=True, text=True, check=True).stdout)
    good = not r["done"] if waver > 100 else r["done"] and abs(r["delay"] - late) < 15
    print(f"{late} ms late, give or take {waver}: {format(r['delay'], '.0f') + ' ms' if r['done'] else 'no idea'}{'' if good else '   WRONG'}")
    bad += [] if good else [str(late)]
sys.exit("; ".join(bad) or 0)
