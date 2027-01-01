"""The songs it knows by itself. What they sound like is with fidelity-native (src/recall.h): a file for each, with numbers that
nobody can make sound of again. Here is what they are called, and on which album. It only learns songs that were named for sure.
"""
import hashlib
import json
import os
import time

from follow import identity


def room():
    """How much of it may be on the card, and so in memory: a twentieth of what there is. About 900 songs in 120 MB."""
    try:
        return min(120e6, os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") * 0.05)
    except (ValueError, OSError):
        return 50e6


class Known:
    def __init__(self, folder):
        self.folder, self.file = folder, folder / "songs.json"
        try:
            found = json.loads(self.file.read_text())
            self.songs, self.albums = dict(found["songs"]), dict(found["albums"])
        except (OSError, ValueError, KeyError, TypeError):
            self.songs, self.albums = {}, {}

    @staticmethod
    def name(found):
        who = found.get("provider_id") or identity(found["artist"]) + "|" + identity(found.get("recording_title") or found["title"])
        return hashlib.sha1(str(who).encode()).hexdigest()[:16]

    def of(self, name):
        """The song and its album, or None."""
        song = self.songs.get(name)
        album = song and self.albums.get(song["album"])
        return (song["found"], album) if album else None

    def learn(self, found, album, bpm=None):
        """Keeps what it's called. Gives the names of songs to forget, if there's no more room."""
        name = self.name(found)
        before = self.songs.get(name, {})
        self.songs[name] = {"found": {k: v for k, v in found.items() if k not in ("offset", "began", "guess", "longer")}, "album": str(album["id"]),
                            "bpm": round(bpm) if bpm else before.get("bpm"), "last": round(time.time())}
        self.albums[str(album["id"])] = album
        sizes = {f.stem: f.stat().st_size for f in self.folder.glob("*.prints")} if self.folder.is_dir() else {}
        too_much, gone = sum(sizes.values()) - room(), []
        for old in sorted(sizes, key=lambda n: self.songs.get(n, {}).get("last", 0)):
            if too_much <= 0:
                break
            if old != name:
                too_much -= sizes[old]
                self.songs.pop(old, None)
                gone.append(old)
        self.save()
        return gone

    def heard(self, name):
        if name in self.songs:
            self.songs[name]["last"] = round(time.time())

    def bpm(self, song):
        return (self.songs.get(self.name(song)) or {}).get("bpm")

    def belongs(self, song, album):
        """Someone picked another album for it."""
        if (name := self.name(song)) in self.songs:
            self.songs[name]["album"] = str(album["id"])
            self.albums[str(album["id"])] = album
            self.save()

    def save(self):
        used = {s["album"] for s in self.songs.values()}
        self.albums = {k: v for k, v in self.albums.items() if k in used}
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
            fresh = self.file.with_suffix(".new")
            fresh.write_text(json.dumps({"songs": self.songs, "albums": self.albums}))
            fresh.replace(self.file)
        except OSError as problem:
            print(f"Couldn't keep what it learned: {problem}", flush=True)
