#!/usr/bin/env python3
"""Turns a 3D model into something the grains can build: 131,072 places on its surface, each with its colour.

  object.py model.obj texture.jpg "Artist - Album.shape" [turn]     turn: degrees, until its front faces you; Tripo's need -90

Run it on any computer with numpy and pillow. Put the result in ~/fidelity-objects on the Pi.
The file: "FSHP", then for each place x, y, z and a spare (int16, 32767 is the edge) and red, green, blue and a spare (bytes).
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

PLACES = 1 << 17


def read(path):
    v, vt, f = [], [], []
    for line in Path(path).open():
        kind, _, rest = line.partition(" ")
        if kind == "v":
            v.append([float(x) for x in rest.split()[:3]])
        elif kind == "vt":
            vt.append([float(x) for x in rest.split()[:2]])
        elif kind == "f":
            corners = [[int(x or 0) for x in c.split("/")[:2]] for c in rest.split()]
            f += [(corners[0], corners[i], corners[i + 1]) for i in range(1, len(corners) - 1)]
    f = np.array(f)
    return np.array(v)[f[:, :, 0] - 1], np.array(vt)[f[:, :, 1] - 1]


def scatter(model, texture, turn=0.0, seed=1):
    """Evenly over the surface, in no order, so that any number of them is a fair sample."""
    corners, uvs = read(model)
    roll = np.random.default_rng(seed)
    normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    area = np.linalg.norm(normal, axis=1)
    which = roll.choice(len(area), PLACES, p=area / area.sum())
    a, b = roll.random((2, PLACES))
    a, b = np.where(a + b > 1, 1 - a, a), np.where(a + b > 1, 1 - b, b)
    mix = np.stack([1 - a - b, a, b], 1)[:, :, None]
    at, uv = (corners[which] * mix).sum(1), (uvs[which] * mix).sum(1)
    paint = np.asarray(Image.open(texture).convert("RGB"))
    h, w = paint.shape[:2]
    ink = paint[np.clip(((1 - uv[:, 1] % 1) * h).astype(int), 0, h - 1), np.clip((uv[:, 0] % 1 * w).astype(int), 0, w - 1)]
    s, c = np.sin(np.radians(turn)), np.cos(np.radians(turn))
    at = at @ np.array([[c, 0, -s], [0, 1, 0], [s, 0, c]])
    low, high = at.min(0), at.max(0)
    at = at - (low + high) / 2
    return at / np.linalg.norm(at, axis=1).max(), ink


def main():
    at, ink = scatter(sys.argv[1], sys.argv[2], float(sys.argv[4]) if len(sys.argv) > 4 else -90)
    out = np.zeros(PLACES, [("at", "<i2", 4), ("ink", "u1", 4)])
    out["at"][:, :3], out["ink"][:, :3] = np.round(at * 32767), ink
    Path(sys.argv[3]).write_bytes(b"FSHP" + out.tobytes())


if __name__ == "__main__":
    main()
