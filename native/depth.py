#!/usr/bin/env python3
"""How far away everything on a cover is, worked out on the Pi itself, once for each cover. Nothing is sent anywhere.

  depth.py ready <folder>              fetches what it needs into that folder: about 140 MB, once
  depth.py read <folder> <picture>     prints where the answer is: 160 x 160 bytes, top row first, 255 is near

app.py runs this as a program of its own, at the lowest priority, so the picture on the TV doesn't notice.
The network is MiDaS 2.1 small, by Intel ISL, under the MIT licence.
"""
import hashlib
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

NETWORK = "https://github.com/isl-org/MiDaS/releases/download/v2_1/model-small.onnx"
SHA = "2d8c6cb8f415229daf1eb041024208e2608c9f98e17c81cc7c6ecb449c56fd58"
NEEDS = ("onnxruntime>=1.18,<2", "numpy>=1.26,<3", "pillow>=11,<14")
SIDE, SMALL = 256, 160


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        while part := f.read(1 << 20):
            h.update(part)
    return h.hexdigest()


def ready(home):
    home.mkdir(parents=True, exist_ok=True)
    python = home / "env/bin/python"
    if subprocess.run([str(python), "-c", "import onnxruntime, numpy, PIL"], capture_output=True).returncode if python.exists() else True:
        subprocess.run([sys.executable, "-m", "venv", str(home / "env")], check=True)
        subprocess.run([str(python), "-m", "pip", "install", "-q", "--disable-pip-version-check", "--only-binary=:all:", *NEEDS], check=True)
    network = home / "midas-small.onnx"
    if not network.exists():
        part = network.with_suffix(".part")
        with urllib.request.urlopen(NETWORK, timeout=30) as reply, part.open("wb") as f:
            while data := reply.read(1 << 20):
                f.write(data)
        if digest(part) != SHA:
            part.unlink()
            raise SystemExit("The depth network didn't arrive in one piece.")
        part.replace(network)


def kept(home, picture):
    return home / "covers" / (hashlib.sha1(b"small-1" + Path(picture).read_bytes()).hexdigest() + ".depth")


def work_out(home, picture):
    answer = kept(home, picture)
    if not answer.exists():
        import numpy as np
        import onnxruntime
        from PIL import Image, ImageFilter

        cover = Image.open(picture).convert("RGB")
        side = min(cover.size)
        left, top = (cover.width - side) // 2, (cover.height - side) // 2
        cover = cover.crop((left, top, left + side, top + side)).resize((SIDE, SIDE), Image.LANCZOS)
        x = (np.asarray(cover, np.float32) / 255 - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = 2
        network = onnxruntime.InferenceSession(str(home / "midas-small.onnx"), options, providers=["CPUExecutionProvider"])
        near = network.run(None, {network.get_inputs()[0].name: x.transpose(2, 0, 1)[None].astype(np.float32)})[0].squeeze()
        low, high = np.percentile(near, [1, 99])
        flat = Image.fromarray((np.clip((near - low) / max(high - low, 1e-6), 0, 1) * 255).round().astype(np.uint8))
        answer.parent.mkdir(parents=True, exist_ok=True)
        fresh = answer.with_suffix(".new")
        fresh.write_bytes(flat.resize((SMALL, SMALL), Image.LANCZOS).filter(ImageFilter.GaussianBlur(0.7)).tobytes())
        fresh.replace(answer)
        for old in sorted(answer.parent.glob("*.depth"), key=lambda p: p.stat().st_mtime)[:-2000]:
            old.unlink()
    return answer


if __name__ == "__main__":
    os.nice(15)
    if sys.argv[1] == "ready":
        ready(Path(sys.argv[2]))
    else:
        print(work_out(Path(sys.argv[2]), sys.argv[3]))
