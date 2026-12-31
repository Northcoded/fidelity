#!/usr/bin/env python3
"""The cover's colours have to reach the screen exactly. Draws a cover of flat colours, waits until it's whole, and looks.

  colours.py fidelity-native sound.wav
"""
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

INKS = [(200, 30, 40), (20, 90, 200), (240, 200, 30), (128, 128, 128), (250, 250, 250), (90, 20, 120), (15, 160, 90), (255, 128, 0), (60, 60, 60)]
with tempfile.TemporaryDirectory() as folder:
    cover = Image.new("RGB", (900, 900))
    for i, ink in enumerate(INKS):
        cover.paste(ink, (i % 3 * 300, i // 3 * 300, i % 3 * 300 + 300, i // 3 * 300 + 300))
    cover.save(f"{folder}/cover.png")
    subprocess.run([sys.argv[1], "--wav", sys.argv[2], "--cover", f"{folder}/cover.png", "--frames", "1001", "--every", "1000", "--size", "960x540", "--shots", folder, "--grains", "40000"], check=True)
    seen = Image.open(f"{folder}/01000.png").convert("RGB")
    colours = seen.getcolors(960 * 540)
worst = 0
for ink in INKS:
    much, close = max((n, c) for n, c in colours if max(abs(a - b) for a, b in zip(c, ink)) < 12)
    off = max(abs(a - b) for a, b in zip(close, ink))
    worst = max(worst, off)
    print(ink, "->", close, f"{much} pixels")
sys.exit(f"Off by {worst}" if worst > 1 else 0)
