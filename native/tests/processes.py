"""Real native executable, dummy microphone, offscreen GLES. Kill the renderer, not the microphone."""
import base64
import io
import json
import os
import queue
import socket
import subprocess
import sys
import threading
import time
import wave


def start(fd, args, video):
    process = subprocess.Popen(
        [sys.argv[1], "--owned", "--audio-fd", str(fd), *args],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, pass_fds=(fd,),
        env={**os.environ, "SDL_AUDIODRIVER": "dummy", "SDL_VIDEODRIVER": video})
    processes.append(process)
    messages = queue.Queue()

    def read():
        for line in process.stdout:
            try:
                messages.put(json.loads(line))
            except ValueError:
                pass

    threading.Thread(target=read, daemon=True).start()
    return process, messages


def wait(messages, predicate, seconds=25):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        try:
            row = messages.get(timeout=max(.01, until - time.monotonic()))
        except queue.Empty:
            break
        assert "problem" not in row, row
        if predicate(row):
            return row
    raise AssertionError("Expected native report did not arrive")


def send(proc, text):
    proc.stdin.write(text + "\n")
    proc.stdin.flush()


def clip(proc, messages, token):
    send(proc, f"clip 5 {token}")
    row = wait(messages, lambda r: r.get("request") == token)
    with wave.open(io.BytesIO(base64.b64decode(row["clip"]))) as audio:
        assert audio.getframerate() == 16000 and audio.getnchannels() == 1
        assert audio.getnframes() >= 16000 * 3, row["seconds"]
    return row["seconds"]


processes = []
rx, tx = socket.socketpair(socket.AF_UNIX, socket.SOCK_DGRAM)
try:
    # An invalid video driver proves the worker never tries to open a display.
    ear, heard = start(tx.fileno(), ["--listen-only"], "does-not-exist")
    wait(heard, lambda r: "mic" in r and not r["mic"].startswith("no microphone"))
    wait(heard, lambda r: "ear" in r)
    draw, pictures = start(rx.fileno(), ["--visual", "lamp", "--size", "320x180", "--windowed"], "offscreen")
    ready = wait(pictures, lambda r: r.get("ready"))
    assert ready["mic"] == "separate audio process", ready
    stats = wait(pictures, lambda r: "stat" in r)
    assert all(k in stats for k in ("frame_p95", "frame_p99", "frame_max", "gpu_p95", "swap_p95", "command_max", "missed")), stats
    time.sleep(4)
    clip(ear, heard, "before")
    send(ear, "claps 1")  # the ring is the picture's, and the claps are the microphone's
    ring = wait(heard, lambda r: "ring" in r)
    send(draw, f"ring {ring['ring']} {ring['count']} {ring['of']}")
    send(ear, "claps 0")
    send(draw, "ring ")
    send(draw, "visual liquid")
    transition = wait(pictures, lambda r: r.get("transitions", 0) == 1)
    assert transition["visual"] == "liquid", transition
    draw.kill()
    draw.wait(5)
    # No renderer draining the socket. Capture and its rolling buffer continue.
    time.sleep(3)
    assert ear.poll() is None
    assert clip(ear, heard, "after") >= 4.9
    draw, pictures = start(rx.fileno(), ["--visual", "lamp", "--size", "320x180", "--windowed"], "offscreen")
    wait(pictures, lambda r: "stat" in r)
    assert ear.poll() is None
    print("The microphone and its rolling clip survived the actual renderer crash; frame diagnostics and transition report arrived.")
finally:
    for process in processes:
        if process.poll() is None:
            process.kill()
        process.wait()
    rx.close()
    tx.close()
