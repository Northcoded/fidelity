"""Asks Shazam, through ShazamIO, in a process of its own: the library isn't part of Python, and it isn't official.
If it breaks one day, Fidelity loses names and nothing else.

Reads one line of JSON per clip, {"wav": base64}, and writes one line back: {"answer": ...} or {"error": ...}.
"""
import asyncio
import base64
import json
import sys


async def main():
    from shazamio import Shazam

    shazam = Shazam()
    print(json.dumps({"ready": True}), flush=True)
    while line := await asyncio.to_thread(sys.stdin.readline):
        try:
            clip = base64.b64decode(json.loads(line)["wav"])
            reply = {"answer": await asyncio.wait_for(shazam.recognize(clip), 20)}
        except Exception as problem:
            reply = {"error": f"{type(problem).__name__}: {problem}"}
        print(json.dumps(reply), flush=True)


asyncio.run(main())
