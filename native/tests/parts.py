#!/usr/bin/env python3
"""Plays drums, a bass and a melody, alone and together, and checks that each is heard as what it is.

  parts.py fidelity-native
"""
import json
import math
import random
import struct
import subprocess
import sys
import tempfile
import wave

RATE, roll = 48000, random.Random(3)


def drums(t):
    beat = t * 2
    f = beat % 1 / 2
    if int(beat) % 2 == 0:
        return 0.8 * math.exp(-f * 18) * math.sin(math.tau * 55 * f + 3 * math.exp(-f * 40)) + 0.2 * math.exp(-f * 300) * roll.uniform(-1, 1)
    return 0.6 * math.exp(-f * 22) * roll.uniform(-1, 1)


def bass(t):
    return 0.35 * math.sin(math.tau * [55, 65.4, 73.4, 82.4][int(t) % 4] * t)


def melody(t):
    hz = [440, 523, 659, 587, 784, 659][int(t * 3) % 6]
    return sum(0.22 / k * math.sin(math.tau * hz * k * t) for k in (1, 2, 3))


def hear(*sources):
    with tempfile.NamedTemporaryFile(suffix=".wav") as file:
        with wave.open(file.name, "wb") as w:
            w.setparams((1, 2, RATE, 0, "NONE", ""))
            w.writeframes(b"".join(struct.pack("<h", int(max(-1, min(1, sum(s(i / RATE) for s in sources) * 0.6)) * 32767)) for i in range(RATE * 8)))
        rows = [json.loads(x) for x in subprocess.run([sys.argv[1], "--wav", file.name, "--parts"], capture_output=True, text=True, check=True).stdout.splitlines()][200:]
    raw = lambda k: math.sqrt(sum(r[k] ** 2 for r in rows) / len(rows))  # noqa: E731
    return {"drums": raw("drums"), "bass": raw("bass"), "melody": raw("melody"), "kicks": sum(r["kickHit"] > 0 for r in rows), "snares": sum(r["snareHit"] > 0 for r in rows), "seconds": len(rows) / 93.75}


alone = {"drums": hear(drums), "bass": hear(bass), "melody": hear(melody)}
bad = []
for name, heard in alone.items():
    most = max(("drums", "bass", "melody"), key=lambda k: heard[k])
    print(f"only {name}: " + ", ".join(f"{k} {heard[k] / heard[most]:.0%}" for k in ("drums", "bass", "melody")))
    if most != name:
        bad.append(f"{name} was heard as {most}")
both = hear(drums, bass, melody)
print(f"all together, {both['seconds']:.0f} s: {both['kicks']} kicks and {both['snares']} snares, of about {both['seconds']:.0f} each")
if not all(0.7 <= both[k] / both["seconds"] <= 1.5 for k in ("kicks", "snares")):
    bad.append("the drums weren't counted right")
sys.exit("; ".join(bad) or 0)
