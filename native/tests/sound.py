#!/usr/bin/env python3
"""A pretend record to test with: a second of quiet, then drums, a bass and a tune. The same one as app/js/demo.js plays.

  sound.py out.wav [seconds] [bpm]
"""
import math
import random
import struct
import sys
import wave

RATE = 48000


def sample(t, bpm, noise):
    beat, s = t * bpm / 60, 60 / bpm
    f, tau = (beat % 1) * s, math.pi * 2
    if int(beat) % 2:
        v = 0.6 * math.exp(-f * 22) * noise()
    else:
        v = math.exp(-f * 18) * math.sin(tau * 55 * f + 3 * math.exp(-f * 40))
    v += 0.18 * math.exp(-((beat * 2) % 1) * s / 2 * 70) * noise() + 0.22 * math.sin(tau * 110 * t)
    v += 0.2 * math.sin(tau * [330, 392, 440, 349][int(beat / 4) % 4] * t + math.sin(t * 5)) * (0.6 + 0.4 * math.sin(t * 0.9))
    return v * 0.25


def make(path, seconds=30, bpm=104):
    roll = random.Random(1)
    noise = lambda: roll.uniform(-1, 1)  # noqa: E731
    out = bytearray()
    for i in range(int(seconds * RATE)):
        t = i / RATE - 1
        v = 0.001 * noise() + (sample(t, bpm, noise) if t >= 0 else 0)
        out += struct.pack("<h", int(max(-1, min(1, v)) * 32767))
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(bytes(out))


if __name__ == "__main__":
    make(sys.argv[1], *map(float, sys.argv[2:]))
