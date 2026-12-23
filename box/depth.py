"""How far away everything on a cover is, worked out once per cover and kept.

Only the container brings the network this needs (MiDaS 2.1 by Intel ISL, MIT licence). Without it, nothing here runs
and the visual that uses it isn't offered. Everything happens on this computer.
"""
import hashlib
import importlib.util
import io
import os
import threading
from pathlib import Path

SIDE = 384
KIND = b"midas21-384-1"  # change this when the answers change


class Depth:
    def __init__(self, state, model=None):
        self.kept = Path(state) / "depth"
        self.model = Path(model or os.environ.get("FIDELITY_DEPTH") or Path(__file__).resolve().parent / "depth.onnx")
        self.lock = threading.Lock()

    @property
    def ready(self):
        return self.model.is_file() and all(importlib.util.find_spec(name) for name in ("onnxruntime", "numpy", "PIL"))

    def read(self, picture):
        """384 x 384 numbers of 16 bits, row by row from the top. 0 is as far as it goes, 65535 as near."""
        data = Path(picture).read_bytes()
        kept = self.kept / (hashlib.sha1(KIND + data).hexdigest() + ".bin")
        with self.lock:  # one at a time; it's hard work
            if kept.exists():
                return kept.read_bytes()
            if not self.ready:
                raise RuntimeError("Reading depth needs the container")
            answer = self.work_out(data)
            self.kept.mkdir(parents=True, exist_ok=True)
            fresh = kept.with_suffix(".new")
            fresh.write_bytes(answer)
            fresh.replace(kept)
            return answer

    def work_out(self, data):
        import numpy as np
        import onnxruntime
        from PIL import Image

        picture = Image.open(io.BytesIO(data)).convert("RGB")
        side = min(picture.size)
        left, top = (picture.width - side) // 2, (picture.height - side) // 2
        picture = picture.crop((left, top, left + side, top + side)).resize((SIDE, SIDE), Image.LANCZOS)
        x = (np.asarray(picture, np.float32) / 255 - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = 2  # leave the rest of the computer to the picture on the TV
        # Started for each new cover and let go again: a few seconds now and then beats half a gigabyte held all day.
        network = onnxruntime.InferenceSession(str(self.model), options, providers=["CPUExecutionProvider"])
        near = network.run(None, {network.get_inputs()[0].name: x.transpose(2, 0, 1)[None].astype(np.float32)})[0].squeeze()
        low, high = np.percentile(near, [0.5, 99.5])
        return (np.clip((near - low) / max(high - low, 1e-6), 0, 1) * 65535).round().astype("<u2").tobytes()
