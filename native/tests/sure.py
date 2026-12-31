#!/usr/bin/env python3
"""Does it tell music from what else there is to hear in a living room? With made-up sounds, so only roughly: what it's tuned on
is real (see src/sure.h). Talk isn't in here: a made-up voice is too much like singing to say anything about real ones.  sure.py out/fidelity-native"""
import json
import math
import random
import struct
import subprocess
import sys
import tempfile
import wave

RATE, dice = 48000, random.Random(5)
noise = lambda: dice.uniform(-1, 1)  # noqa: E731


def song(t):
    beat, bar = t * 1.9 % 1 / 1.9, int(t * 1.9 / 4) % 4
    tune = [440, 523, 659, 587, 784, 659, 523, 494][int(t * 3.8) % 8]
    v = sum(0.12 * math.sin(math.tau * hz * t) for hz in ((220, 262, 330), (175, 220, 262), (196, 247, 294), (165, 208, 247))[bar])
    return v + 0.2 * math.sin(math.tau * tune * t) * math.exp(-(t * 3.8 % 1) * 1.5) + 0.6 * math.exp(-beat * 18) * math.sin(math.tau * 60 * beat) + 0.1 * math.exp(-(beat % 0.26) * 60) * noise()


def slow_song(t):  # no drums at all
    return sum(0.2 / k * math.sin(math.tau * [330, 392, 440, 349, 294][int(t * 1.4) % 5] * k * t) for k in (1, 2, 3)) * (0.5 + 0.5 * math.exp(-(t * 1.4 % 1) * 2)) + 0.15 * math.sin(math.tau * 110 * t)


def knocks(t):
    return 0.8 * math.exp(-min(abs(t - k) + 9 * (t < k) for k in (1.3, 1.6, 1.8, 5.2, 9.1, 9.5)) * 40) * noise()


SOUNDS = {"a song": (song, True), "a slow song without drums": (slow_song, True), "a fan": (lambda t: 0.2 * noise(), False),
          "a hum": (lambda t: 0.3 * math.sin(math.tau * 120 * t) + 0.1 * math.sin(math.tau * 240 * t), False), "knocks on a door": (knocks, False), "an empty groove": (lambda t: 0.02 * noise() + (0.3 * noise() if dice.random() < 0.0001 else 0), False)}

bad = []
for name, (sound, music) in SOUNDS.items():
    with tempfile.NamedTemporaryFile(suffix=".wav") as file:
        with wave.open(file.name, "wb") as w:
            w.setparams((1, 2, RATE, 0, "NONE", ""))
            w.writeframes(b"".join(struct.pack("<h", int(max(-1, min(1, sound(i / RATE) * 0.1 + 0.0008 * noise())) * 32767)) for i in range(RATE * 14)))
        rows = [json.loads(x) for x in subprocess.run([sys.argv[1], "--sure", "--wav", file.name], capture_output=True, text=True, check=True).stdout.splitlines()]
    at = next((r["at"] for r in rows if r["music"]), None)
    good = (at is not None and at < 7) if music else at is None
    print(f"{name}: {'music after ' + format(at, '.1f') + ' s' if at else 'not music'}{'' if good else '   WRONG'}")
    if not good:
        bad.append(name)
sys.exit("; ".join(bad) or 0)
