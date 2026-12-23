"""From "this song is playing" to "this is the record on the turntable".

Shazam names a song, but a song is on many albums. This finds them in Apple's free catalogue and picks the likeliest
record: the original album before a greatest hits, and anything you have played or corrected before all else.
Lyrics come from LRCLIB.
"""
import hashlib
import json
import re
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

AGENT = "Fidelity/1 (https://github.com/Northcoded/fidelity)"
PICTURES = ("mzstatic.com", "shazam.com")
EDITION = r"remaster|deluxe|expanded|anniversary|edition|version|mono|stereo|bonus|reissue|remix(?:ed)?\b.*\d{4}"


def fetch(address, timeout=12):
    with urllib.request.urlopen(urllib.request.Request(address, headers={"User-Agent": AGENT}), timeout=timeout) as reply:
        return reply.read(8_000_000)


def tidy(name):
    """The name as it is on the sleeve: 'Time (2011 Remaster)' -> 'Time'."""
    name = re.sub(rf"\s*[\(\[][^\)\]]*(?:{EDITION})[^\)\]]*[\)\]]", "", name or "", flags=re.I)
    name = re.sub(rf"\s+-\s+[^-]*(?:{EDITION})[^-]*$", "", name, flags=re.I)
    return re.sub(r"\s+-\s+(Single|EP)$", "", name).strip()


def plain(name):
    """For comparing: no case, accents, brackets, punctuation or guests."""
    name = unicodedata.normalize("NFKD", tidy(name)).encode("ascii", "ignore").decode().lower().replace("&", " and ")
    bare = re.sub(r"[\(\[].*?[\)\]]", " ", name)
    name = bare if bare.strip() else name
    name = re.sub(r"\b(feat|ft|featuring)\b.*", " ", name)
    return re.sub(r"^the ", "", " ".join(re.sub(r"[^a-z0-9 ]", "", name.replace("-", " ")).split()))


def same_artist(a, b):
    a, b = plain(a), plain(b)
    return bool(a and b) and (a == b or a in b or b in a)


def read_answer(answer):
    """The parts of Shazam's answer that matter, or None."""
    track = (answer or {}).get("track")
    if not track or not track.get("title"):
        return None
    facts = {m.get("title"): m.get("text") for s in track.get("sections") or [] for m in s.get("metadata") or []}
    match, images = (answer.get("matches") or [{}])[0], track.get("images") or {}
    return {
        "title": tidy(track["title"]),
        "artist": track.get("subtitle", ""),
        "album": facts.get("Album") or "",
        "year": (facts.get("Released") or "")[:4],
        "offset": match.get("offset"),
        "album_id": str(track.get("albumadamid") or ""),
        "picture": images.get("coverarthq") or images.get("coverart") or "",
    }


def penalty(album, song, first_year, owned):
    """How unlikely it is that this is the record being played. Lower is better."""
    title, words, count = plain(album["album"]), album["album"].lower(), album["count"]
    points = 0.0
    if any(title == plain(r["album"]) and same_artist(r["artist"], album["artist"]) for r in owned):
        points -= 12  # there is a cover for it in the covers folder
    if album["id"] == song["album_id"]:
        points -= 1.5
    if "various" in album["artist"].lower() or not same_artist(album["artist"], song["artist"]):
        points += 6
    if re.search(r"greatest|best of|\bhits\b|anthology|essential|collection|compilation|playlist|now that|\bgold\b|ultimate|very best", words):
        points += 5
    if count < 5:
        points += 8  # a single: not what an LP is
    if count > 25:
        points += 2  # a box set
    if re.search(r"\blive\b|karaoke|tribute|instrumental|soundtrack", words) and "live" not in song["title"].lower():
        points += 3
    if re.search(EDITION, words):
        points += 1
    return points + min(3, max(0, int(album["year"] or first_year) - first_year) * 0.15)


class Library:
    def __init__(self, folder, covers, get=fetch):
        self.folder, self.covers, self.get = folder, covers, get
        self.lock = threading.Lock()
        self.asked = []
        self.looking, self.ready = threading.Lock(), None  # the last song looked up, and what was found
        try:
            self.played = json.loads((folder / "albums.json").read_text())
        except (OSError, ValueError):
            self.played = []  # newest first, each with its track list

    # ---------- finding

    def apple(self, what, **query):
        with self.lock:  # Apple allows about 20 a minute
            self.asked = [t for t in self.asked if time.time() - t < 60]
            if len(self.asked) >= 18:
                raise OSError("Apple's catalogue needs a short rest")
            self.asked.append(time.time())
        return json.loads(self.get(f"https://itunes.apple.com/{what}?{urllib.parse.urlencode({**query, 'entity': 'song', 'country': 'US'})}"))["results"]

    def already_played(self, song):
        for album in self.played:
            if same_artist(album["artist"], song["artist"]) and any(plain(t["title"]) == plain(song["title"]) for t in album["tracks"]):
                return album

    def candidates(self, song):
        found = {}
        for r in self.apple("search", term=f"{song['artist']} {song['title']}", media="music", limit=100):
            if plain(r.get("trackName")) != plain(song["title"]) or not same_artist(r.get("artistName"), song["artist"]):
                continue
            found.setdefault(str(r["collectionId"]), {
                "id": str(r["collectionId"]),
                "album": r.get("collectionName") or "",
                "artist": r.get("collectionArtistName") or r["artistName"],
                "year": (r.get("releaseDate") or "")[:4],
                "count": r.get("trackCount") or 0,
                "picture": r.get("artworkUrl100") or "",
            })  # fmt: skip
        years = [int(a["year"]) for a in found.values() if a["year"]]
        ranked = sorted(found.values(), key=lambda a: penalty(a, song, min(years, default=0), self.covers()))
        unique = {}
        for album in ranked:
            unique.setdefault(plain(album["album"]), album)
        return list(unique.values())[:10]

    def open(self, album, song):
        """The whole album: tracks, lengths, cover."""
        rows = [r for r in self.apple("lookup", id=album["id"], limit=200) if r.get("wrapperType") in ("track", "collection")]
        sleeve = next((r for r in rows if r["wrapperType"] == "collection"), {})
        tracks = sorted((r for r in rows if r.get("kind") == "song"), key=lambda r: (r.get("discNumber", 1), r.get("trackNumber", 0)))
        name = tidy(sleeve.get("collectionName") or album["album"])
        return {
            "id": album["id"],
            "album": name,
            "artist": song["artist"] if same_artist(album["artist"], song["artist"]) else album["artist"],
            "year": (sleeve.get("releaseDate") or album["year"] or "")[:4],
            "tracks": [{"title": tidy(t["trackName"]), "seconds": round((t.get("trackTimeMillis") or 0) / 1000)} for t in tracks],
            "cover": self.cover(album["id"], name, song["artist"], sleeve.get("artworkUrl100") or album["picture"]),
        }

    def cover(self, key, name, artist, address):
        own = next((r["cover"] for r in self.covers() if plain(r["album"]) == plain(name) and same_artist(r["artist"], artist)), None)
        if own:
            return own
        host = urllib.parse.urlsplit(address).hostname or ""
        if not address.startswith("https://") or not host.endswith(PICTURES):
            return None
        file = self.folder / "art" / (hashlib.sha1(key.encode()).hexdigest()[:16] + ".jpg")
        if not file.exists():
            file.parent.mkdir(parents=True, exist_ok=True)
            data = self.get(re.sub(r"/\d+x\d+(bb|cc)", r"/1000x1000\1", address))
            fresh = file.with_suffix(f".{threading.get_ident()}")
            fresh.write_bytes(data)
            fresh.replace(file)
        return f"/art/{file.name}"

    def album_for(self, song):
        """(the album, the other albums it could be)"""
        known = self.already_played(song)
        if known:
            return {**known, "cover": self.cover(known["id"], known["album"], known["artist"], known.get("picture", "")) or known["cover"]}, []
        album, others = self.look_up(song)
        self.remember(album)
        return album, others

    def look_up(self, song):
        """The same for a song not played before, without remembering it: it may turn out to be a wrong guess."""
        with self.looking:
            key = (plain(song["artist"]), plain(song["title"]))
            if not self.ready or self.ready[0] != key:
                self.ready = (key, self.find(song))
            return self.ready[1]

    def find(self, song):
        others = self.candidates(song)
        if others:
            album = {**self.open(others[0], song), "picture": others[0]["picture"]}
        else:  # Apple doesn't have it: go with what Shazam said
            name = tidy(song["album"]) or song["title"]
            key = f"shazam-{plain(song['artist'])}-{plain(name)}"
            album = {"id": key, "album": name, "artist": song["artist"], "year": song["year"], "tracks": [], "cover": self.cover(key, name, song["artist"], song["picture"]), "picture": song["picture"]}
        return album, others

    def correct(self, song, wrong, right):
        """You said it's a different album. That one is remembered, and the wrong one forgotten."""
        album = {**self.open(right, song), "picture": right["picture"]}
        self.played = [a for a in self.played if a["id"] != wrong]
        self.remember(album)
        return album

    def remember(self, album):
        self.played = [album, *(a for a in self.played if a["id"] != album["id"])][:2000]
        self.folder.mkdir(parents=True, exist_ok=True)
        fresh = self.folder / "albums.json.new"
        fresh.write_text(json.dumps(self.played, ensure_ascii=False, indent=1))
        fresh.replace(self.folder / "albums.json")

    # ---------- lyrics

    def lyrics(self, artist, title, album="", seconds=0):
        """{"lines": [{"at": seconds, "text": ...}], "instrumental": bool}. No lines when there are none in time with the music."""
        file = self.folder / "lyrics" / (hashlib.sha1(f"{plain(artist)}|{plain(title)}|{seconds}".encode()).hexdigest()[:16] + ".json")
        try:
            return json.loads(file.read_text())
        except (OSError, ValueError):
            pass
        ask = lambda what, **q: json.loads(self.get(f"https://lrclib.net/api/{what}?{urllib.parse.urlencode(q)}"))  # noqa: E731
        found = None
        try:
            found = ask("get", artist_name=artist, track_name=title, album_name=album, duration=seconds) if seconds else None
        except urllib.error.HTTPError as problem:
            if problem.code != 404:
                raise
        if not found or not (found.get("syncedLyrics") or found.get("instrumental")):
            near = [r for r in ask("search", artist_name=artist, track_name=title) if plain(r.get("trackName")) == plain(title) and same_artist(r.get("artistName"), artist)]
            near = [r for r in near if r.get("syncedLyrics") and (not seconds or abs((r.get("duration") or 0) - seconds) < 8)]
            found = min(near, key=lambda r: abs((r.get("duration") or 0) - seconds), default=found)
        result = {"lines": read_lrc((found or {}).get("syncedLyrics") or ""), "instrumental": bool((found or {}).get("instrumental"))}
        if result["lines"] or result["instrumental"]:
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(json.dumps(result, ensure_ascii=False))
        return result


def read_lrc(text):
    """'[01:02.50] words' -> {"at": 62.5, "text": "words"}"""
    lines = []
    for line in text.splitlines():
        stamps = re.findall(r"\[(\d+):(\d+(?:\.\d+)?)\]", line)
        words = re.sub(r"\[[^\]]*\]|<[^>]*>", "", line).strip()
        lines += [{"at": round(int(m) * 60 + float(s), 2), "text": words} for m, s in stamps]
    return sorted(lines, key=lambda line: line["at"])
