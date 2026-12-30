#!/usr/bin/env python3
"""Turns a 3D model into something the grains can build: 131,072 places on its surface, each with its colour.

  object.py model.glb "Artist - Album.shape" [turn]                 turn: degrees, until its front faces you: -90, unless you say
  object.py model.obj texture.jpg "Artist - Album.shape" [turn]

Run it on any computer with numpy and pillow. Put the result in ~/fidelity-objects on the Pi.
The file: "FSHP", then for each place x, y, z and a spare (int16, 32767 is the edge) and red, green, blue and a spare (bytes).
"""
import io
import json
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


def read_glb(path):
    """The same from a .glb, and its picture. Its picture's rows start at the top, unlike in an .obj."""
    data = Path(path).read_bytes()
    if data[:4] != b"glTF":
        raise ValueError("That isn't a .glb")
    size = int.from_bytes(data[12:16], "little")
    tree, blob = json.loads(data[20:20 + size]), data[28 + size:]
    kinds, wide = {5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}, {"SCALAR": 1, "VEC2": 2, "VEC3": 3}

    def numbers(which):
        a = tree["accessors"][which]
        if a["componentType"] != 5126 and a["type"] != "SCALAR":
            raise ValueError("That .glb is packed in a way this can't read")
        v, kind, n = tree["bufferViews"][a["bufferView"]], np.dtype(kinds[a["componentType"]]), wide[a["type"]]
        start, step = v.get("byteOffset", 0) + a.get("byteOffset", 0), v.get("byteStride") or kind.itemsize * n
        rows = np.lib.stride_tricks.as_strided(np.frombuffer(blob, "u1", offset=start), (a["count"], kind.itemsize * n), (step, 1))
        if start + step * (a["count"] - 1) + kind.itemsize * n > len(blob):
            raise ValueError("That .glb isn't whole")
        return rows.copy().view(kind).reshape(a["count"], n)

    corners, uvs, picture = [], [], None

    def walk(node, above):
        nonlocal picture
        node = tree["nodes"][node]
        here = np.eye(4)
        if "matrix" in node:
            here = np.array(node["matrix"], float).reshape(4, 4).T
        else:
            x, y, z, w = node.get("rotation", (0, 0, 0, 1))
            turn = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                             [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])  # fmt: skip
            here[:3, :3], here[:3, 3] = turn * np.array(node.get("scale", (1, 1, 1))), node.get("translation", (0, 0, 0))
        here = above @ here
        for part in tree["meshes"][node["mesh"]]["primitives"] if "mesh" in node else []:
            at, uv = numbers(part["attributes"]["POSITION"]).astype(float), numbers(part["attributes"]["TEXCOORD_0"]).astype(float)
            which = numbers(part["indices"])[:, 0].astype(int) if "indices" in part else np.arange(len(at))
            which = which[: len(which) // 3 * 3].reshape(-1, 3)
            corners.append((at @ here[:3, :3].T + here[:3, 3])[which]), uvs.append(uv[which])
            if picture is None:
                paint = tree["materials"][part["material"]]["pbrMetallicRoughness"]["baseColorTexture"]["index"]
                texture = tree["textures"][paint]
                source = texture.get("source", next((e["source"] for e in texture.get("extensions", {}).values() if "source" in e), None))
                v = tree["bufferViews"][tree["images"][source]["bufferView"]]
                picture = Image.open(io.BytesIO(blob[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]])).convert("RGB")
        for child in node.get("children", []):
            walk(child, here)

    for node in tree["scenes"][tree.get("scene", 0)]["nodes"]:
        walk(node, np.eye(4))
    return np.concatenate(corners), np.concatenate(uvs), picture.transpose(Image.FLIP_TOP_BOTTOM)


def scatter(corners, uvs, picture, turn=0.0, seed=1):
    """Evenly over the surface, in no order, so that any number of them is a fair sample."""
    roll = np.random.default_rng(seed)
    normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    area = np.linalg.norm(normal, axis=1)
    which = roll.choice(len(area), PLACES, p=area / area.sum())
    a, b = roll.random((2, PLACES))
    a, b = np.where(a + b > 1, 1 - a, a), np.where(a + b > 1, 1 - b, b)
    mix = np.stack([1 - a - b, a, b], 1)[:, :, None]
    at, uv = (corners[which] * mix).sum(1), (uvs[which] * mix).sum(1)
    paint = np.asarray(picture.convert("RGB"))
    h, w = paint.shape[:2]
    ink = paint[np.clip(((1 - uv[:, 1] % 1) * h).astype(int), 0, h - 1), np.clip((uv[:, 0] % 1 * w).astype(int), 0, w - 1)]
    s, c = np.sin(np.radians(turn)), np.cos(np.radians(turn))
    at = at @ np.array([[c, 0, -s], [0, 1, 0], [s, 0, c]])
    low, high = at.min(0), at.max(0)
    at = at - (low + high) / 2
    return at / np.linalg.norm(at, axis=1).max(), ink


def write(path, corners, uvs, picture, turn=-90.0):
    at, ink = scatter(corners, uvs, picture, turn)
    out = np.zeros(PLACES, [("at", "<i2", 4), ("ink", "u1", 4)])
    out["at"][:, :3], out["ink"][:, :3] = np.round(at * 32767), ink
    fresh = Path(path).with_suffix(".new")
    fresh.write_bytes(b"FSHP" + out.tobytes())
    fresh.replace(path)


def main():
    model, *rest = sys.argv[1:]
    if model.lower().endswith(".glb"):
        write(rest[0], *read_glb(model), *map(float, rest[1:]))
    else:
        write(rest[1], *read(model), Image.open(rest[0]), *map(float, rest[2:]))


if __name__ == "__main__":
    main()
