"""Offline reference preparation from a file you already have permission to use.

Only the six coarse log-energy envelopes are written; audio is not copied.
The kiosk's Python server has no new runtime dependencies.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import tempfile
import unicodedata

RATE, WIDTH, SR, HOP, FFT = 20, 6, 48000, 512, 1024
EDGES = (45, 150, 350, 800, 1800, 4000, 9000)
MAX_FRAMES = RATE * 60 * 20
MAX_BYTES = 2_000_000


def reference_path(state, artist="", title="", manual=False):
    def normalized(s):
        return " ".join(unicodedata.normalize("NFKC", s).casefold().split())
    key = "manual" if manual else hashlib.sha256(
        json.dumps([normalized(artist), normalized(title)], ensure_ascii=False).encode()
    ).hexdigest()
    return Path(state) / "references" / (key + ".json")


def read_reference(state, artist="", title="", manual=False):
    if not manual and not (artist and title):
        return None
    path = reference_path(state, artist, title, manual)
    try:
        if path.stat().st_size > MAX_BYTES:
            return None
        data = json.loads(path.read_text())
        frames = data["frames"]
        if (data["version"] != 1 or data["rate"] != RATE or data["width"] != WIDTH
                or not isinstance(frames, list) or len(frames) % WIDTH
                or not 120 * WIDTH <= len(frames) <= MAX_FRAMES * WIDTH
                or not all(type(x) in (int, float) and math.isfinite(x) and -113 <= x <= 40 for x in frames)):
            return None
        return {k: data[k] for k in ("version", "rate", "width", "frames")}
    except (OSError, ValueError, TypeError, KeyError, OverflowError):
        return None


def analyse_chunks(chunks):
    import numpy as np
    # Same Hann window, overlapping hops, bins and scale as Listener. Keep just
    # one batch of FFTs and a half-window of PCM in memory.
    bins = [max(1, min(FFT // 2 - 1, math.floor(f * FFT / SR + .5))) for f in EDGES]
    win = np.hanning(FFT)
    result, running, count, prev, hops, samples = [], np.zeros(WIDTH), 0, 0, 0, 0
    tail = np.zeros(HOP, dtype=np.float32)
    for chunk in chunks:
        samples += len(chunk)
        if samples > SR * 1200:
            raise ValueError("Reference must be no longer than 20 minutes")
        pcm = np.concatenate((tail, chunk))
        if len(pcm) < FFT:
            tail = pcm
            continue
        total = (len(pcm) - HOP) // HOP
        views = np.lib.stride_tricks.sliding_window_view(pcm, FFT)[::HOP][:total]
        for start in range(0, len(views), 512):
            mag = np.abs(np.fft.rfft(views[start:start+512] * win)) * 4 / FFT
            logs = np.column_stack([10 * np.log10((mag[:, a:b] ** 2).sum(axis=1) + 1e-11)
                                    for a, b in zip(bins, bins[1:])])
            for row in logs:
                hops += 1
                running += row
                count += 1
                slot = hops * HOP * RATE // SR
                if slot != prev:
                    result.extend(np.round(running / count, 2).tolist())
                    running.fill(0)
                    count, prev = 0, slot
        tail = pcm[total * HOP:]
    if len(result) < WIDTH * 120 or len(result) > WIDTH * MAX_FRAMES:
        raise ValueError("Reference length must be 6 seconds to 20 minutes")
    return result


def analyse_pcm(pcm):
    import numpy as np
    return analyse_chunks([np.asarray(pcm, dtype=np.float32)])


def prepare(file, state, artist="", title="", manual=False):
    import numpy as np
    file = Path(file).resolve(strict=True)
    if not file.is_file():
        raise ValueError("Choose a local audio file")
    # Never fetch a remote URL or its nested protocols. Limit decode size and time.
    command = ["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
               "-i", str(file), "-map", "0:a:0", "-ac", "1", "-ar", str(SR),
               "-t", "1201", "-f", "f32le", "-"]
    with tempfile.TemporaryFile() as errors, subprocess.Popen(command, stdout=subprocess.PIPE, stderr=errors) as process:
        try:
            def chunks():
                while block := process.stdout.read(HOP * 512 * 4):
                    if len(block) % 4:
                        raise ValueError("Invalid decoded PCM")
                    yield np.frombuffer(block, dtype="<f4")
            frames = analyse_chunks(chunks())
            if process.wait(timeout=10):
                raise ValueError("FFmpeg could not decode this audio file")
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
    data = {"version": 1, "rate": RATE, "width": WIDTH, "frames": frames}
    path = reference_path(state, artist, title, manual)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as out:
        name = out.name
        try:
            json.dump(data, out, separators=(",", ":"), allow_nan=False)
            out.flush()
            os.fsync(out.fileno())
            os.replace(name, path)
        finally:
            Path(name).unlink(missing_ok=True)
    return path


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file")
    parser.add_argument("--artist")
    parser.add_argument("--title")
    parser.add_argument("--manual", action="store_true")
    parser.add_argument("--state", type=Path, default=Path.home() / ".local/share/fidelity/state")
    args = parser.parse_args()
    if not args.manual and not (args.artist and args.title):
        parser.error("Supply --artist and --title, or --manual")
    try:
        print(prepare(args.file, args.state, args.artist or "", args.title or "", args.manual))
    except ImportError:
        parser.exit(1, "Install NumPy for the optional offline reference preparation.\n")
    except (OSError, ValueError, subprocess.SubprocessError) as e:
        parser.exit(1, f"Reference preparation failed: {e}\n")
