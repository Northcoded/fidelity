#!/usr/bin/env python3
"""Runs one pretend evening through follow.py, for follow.mjs. The evening comes in on stdin and what happened goes out."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from follow import Follow  # noqa: E402

out = []
for evening in json.load(sys.stdin):
    class Ear:
        music, gaps, db, floor = False, 0, -20, -60
    clock, log, jobs = [0], [], []

    def identify(seconds, evening=evening, clock=clock, log=log):
        log.append(f"ask {clock[0]}")
        a = evening["answers"][clock[0]]
        if a and a.get("throw"):
            raise OSError("no")
        if a and (a.get("problem") or a.get("wait") or a.get("off")):
            return a
        return {"song": a and {**a, "offset": None if a.get("offset") is None else max(0, a["offset"] + 10 - seconds)}, "at": clock[0] - seconds, "duration": seconds}

    def album_for(song, heard, wrong, evening=evening, log=log):
        log.append(f"look {song['title']} {len(heard)} {wrong}")
        for a in evening["albums"]:
            if any(t["title"] == song["title"] for t in a["tracks"]):
                return {"album": a, "others": [], "known": a["known"], "together": a["together"]}
        raise OSError("none")

    f = Follow(Ear, lambda clock=clock: clock[0], lambda job, then, jobs=jobs: jobs.append((job, then)), identify, album_for,
               lambda a, s, log=log, clock=clock: log.append(f"album {a['id']} {s['title']} {clock[0]}"), lambda s, log=log, clock=clock: log.append(f"track {s['title']} {clock[0]}"),
               lambda s, log=log, clock=clock: log.append(f"soon {s['title']} {clock[0]}"), lambda s, h, log=log: log.append(f"expect {s['title']} {len(h)}"), lambda s, log=log: log.append(f"confirm {s['title']}"))
    for second in evening["seconds"]:
        clock[0] += 1
        Ear.music, Ear.gaps, Ear.db = second
        f.tick()
        while jobs:
            job, then = jobs.pop(0)
            try:
                answer = job()
            except OSError as problem:
                answer = problem
            then(answer)
        p = f.position()
        log.append(f"{f.state}|{'' if p is None else round(p * 100)}|{f.index}|{bool(f.verified)}")
    out.append(log)
print(json.dumps(out))
