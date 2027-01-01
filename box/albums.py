"""From "this song is playing" to "this is the record on the turntable".

Shazam names a song, but a song is on many albums. This finds them in Apple's free catalogue and picks the likeliest
record: the original album before a greatest hits, and anything you have played or corrected before all else. When a
later song isn't on that record, it finds the one that has every song heard so far, in that order.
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
    name = "".join(c for c in unicodedata.normalize("NFKD", tidy(name)) if not unicodedata.combining(c)).lower().replace("&", " and ")
    bare = re.sub(r"[\(\[].*?[\)\]]", " ", name)
    name = bare if bare.strip() else name
    name = re.sub(r"\b(feat|ft|featuring)\b.*", " ", name)
    return re.sub(r"^the ", "", " ".join("".join(c for c in name.replace("-", " ") if c.isalnum() or c.isspace()).split()))


def same_artist(a, b):
    a, b = plain(a), plain(b)
    return bool(a and b) and (a == b or a in b or b in a)


def has(album, song):
    """Where a song is on a record, or None."""
    for place, t in enumerate(album["tracks"]):
        if plain(t["title"]) == plain(song["title"]) and same_artist(t.get("artist") or album["artist"], song["artist"]):
            return place


def sequence_fit(album, songs):
    """Longest ordered suffix, then adjacent transitions, then fewest skipped tracks.

    A song can be on several albums (or twice on the same album). Membership alone
    is not evidence that the listener is playing that release.
    """
    songs = list(songs)[-5:]
    if len(songs) < 2:
        return (0, 0, 0)
    # Normalise each title once, not once for every candidate suffix.
    tracks = [(plain(t["title"]), plain(t.get("artist") or album["artist"])) for t in album["tracks"]]
    matches = []
    for song in songs:
        title, artist = plain(song["title"]), plain(song["artist"])
        matches.append([i for i, (t, a) in enumerate(tracks) if t == title and a and artist and (a in artist or artist in a)])
    if not matches[-1] or not matches[-2]:
        return (0, 0, 0)
    for first in range(len(songs) - 1):
        positions = {}
        for n, indexes in enumerate(matches[first:]):
            if not n:
                positions = {i: (0, 0) for i in indexes}
            else:
                positions = {i: max((adjacent + int(i == prev + 1), skipped - (i - prev - 1))
                                    for prev, (adjacent, skipped) in positions.items() if prev < i)
                             for i in indexes if any(prev < i for prev in positions)}
            if not positions:
                break
        if positions:
            return (len(songs) - first, *max(positions.values()))
    return (0, 0, 0)


def read_answer(answer):
    """Usable provider match, or None. Presence of track metadata alone is not a match."""
    if not isinstance(answer, dict):
        return None
    track, matches = answer.get("track"), answer.get("matches")
    if not isinstance(track, dict) or not isinstance(matches, list) or not matches or not isinstance(matches[0], dict):
        return None
    title, artist = track.get("title"), track.get("subtitle")
    if not isinstance(title, str) or not title.strip() or not isinstance(artist, str) or not artist.strip():
        return None
    def objects(value):
        return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []
    def string(value):
        return value if isinstance(value, str) else ""
    facts = {m.get("title"): string(m.get("text")) for section in objects(track.get("sections"))
             for m in objects(section.get("metadata")) if isinstance(m.get("title"), str)}
    match, images = matches[0], track.get("images") or {}
    images = images if isinstance(images, dict) else {}
    genres = track.get("genres")
    genres = genres if isinstance(genres, dict) else {}
    offset = match.get("offset")
    offset = offset if type(offset) in (int, float) and 0 <= offset <= 86400 else None
    return {
        "title": tidy(title) or title.strip(),
        "recording_title": title.strip(),
        "artist": artist.strip(),
        "provider_id": str(track.get("key") or ""),
        "album": facts.get("Album") or "",
        "year": (facts.get("Released") or "")[:4],
        "genre": string(genres.get("primary")),
        "offset": offset,
        "album_id": str(track.get("albumadamid") or ""),
        "picture": string(images.get("coverarthq")) or string(images.get("coverart")),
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
        self.looking, self.ready = threading.Lock(), None  # the last question, and what was found
        self.ready_at = 0
        self.shelves = {}  # song: every album it is on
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

    @staticmethod
    def song_key(song):
        def key(value):
            return plain(value) or tidy(value).casefold()
        return [key(song["artist"]), key(song["title"])]

    def already_played(self, song):
        key = self.song_key(song)
        for album in self.played:
            if key in album.get("picks", []):
                return album
        for album in self.played:
            if has(album, song) is not None:
                return album

    def albums_with(self, song):
        """Every album Apple has this song on, by its id."""
        key = (plain(song["artist"]), plain(song["title"]))
        if key in self.shelves:
            return self.shelves[key]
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
        if len(self.shelves) > 100:
            self.shelves.clear()
        if found:  # a temporary empty catalogue response must not poison future attempts
            self.shelves[key] = found
        return found

    def candidates(self, song, heard=()):
        """The records it could be, likeliest first. With other songs heard, only those that have them all."""
        found = self.albums_with(song)
        for other in heard:
            shelf = self.albums_with(other)
            names = {plain(a["album"]) for a in shelf.values()}
            found = {i: a for i, a in found.items() if i in shelf or plain(a["album"]) in names}
        years = [int(a["year"]) for a in found.values() if a["year"]]
        ranked = sorted(found.values(), key=lambda a: penalty(a, song, min(years, default=0), self.covers()))
        unique = {}
        for album in ranked:
            unique.setdefault(plain(album["album"]), album)
        return list(unique.values())[:10]

    def open(self, album, song, picture=True):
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
            "genre": next((t["primaryGenreName"] for t in (*tracks, sleeve) if t.get("primaryGenreName")), song.get("genre") or ""),
            "tracks": [{"title": tidy(t["trackName"]), "seconds": round((t.get("trackTimeMillis") or 0) / 1000), "artist": t.get("artistName") or ""} for t in tracks],
            "cover": self.cover(album["id"], name, song["artist"], sleeve.get("artworkUrl100") or album["picture"]) if picture else None,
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
            data = self.get(re.sub(r"/\d+x\d+(bb|cc)", r"/2000x2000\1", address))
            fresh = file.with_suffix(f".{threading.get_ident()}")
            fresh.write_bytes(data)
            fresh.replace(file)
        return f"/art/{file.name}"

    def album_for(self, song):
        """(the album, the other albums it could be)"""
        known = self.already_played(song)
        if known and known.get("tracks"):
            return self.from_memory(known), []
        try:
            album, others = self.look_up(song)
        except (OSError, ValueError):
            if known:
                return self.from_memory(known), []
            raise
        self.remember(album)
        return album, others

    def from_memory(self, album):
        return {**album, "cover": self.cover(album["id"], album["album"], album["artist"], album.get("picture", "")) or album["cover"]}

    def record_with(self, song, heard, wrong=None):
        """The record that has this song and the ones heard before it, as album_for gives it, or None.

        `wrong` is the record it was taken for, if that was only a guess. It's forgotten."""
        heard = list(heard)[-4:]
        songs = [*heard, song]
        known = max(self.played, key=lambda a: sequence_fit(a, songs), default=None)
        score = sequence_fit(known, songs) if known else (0, 0, 0)
        perfect = (len(songs), len(songs) - 1, 0)
        answer = None
        if score != perfect:
            try:
                answer = self.look_up(song, heard)
            except (OSError, ValueError):
                if not score[0]:
                    raise
        if answer and sequence_fit(answer[0], songs) > score:
            album, others = answer
        elif score[0]:
            album, others = self.from_memory(known), []
        else:
            return None
        self.played = [a for a in self.played if a.get("picks") or a["id"] != wrong or wrong == album["id"]]
        self.remember(album)
        return album, others

    def look_up(self, song, heard=()):
        """The same for a song not played before, without remembering it: it may turn out to be a wrong guess."""
        with self.looking:
            key = [(plain(s["artist"]), plain(s["title"])) for s in (song, *heard)]
            stale_empty = self.ready and (not self.ready[1] or not self.ready[1][0].get("tracks")) and time.monotonic() - self.ready_at > 60
            if not self.ready or self.ready[0] != key or stale_empty:
                self.ready = (key, self.find_with(song, heard) if heard else self.find(song))
                self.ready_at = time.monotonic()
            return self.ready[1]

    def find_with(self, song, heard):
        songs = [*heard[-4:], song]
        perfect = (len(songs), len(songs) - 1, 0)
        best, score, tried, others = None, (0, 0, 0), set(), []
        # A previous unrelated song, or an incomplete search result, must not
        # permanently stop the last two or three tracks identifying an LP.
        for recent in (heard[-4:], heard[-2:], heard[-1:], []):
            for other in self.candidates(song, recent):
                if other["id"] in tried:
                    continue
                if len(tried) >= 6:
                    break
                tried.add(other["id"])
                others.append(other)
                album = {**self.open(other, song, picture=False), "picture": other["picture"]}
                fit = sequence_fit(album, songs)
                if fit > score:
                    best, score = album, fit
                if score == perfect:
                    break
            if score == perfect or len(tried) >= 6:
                break
        if not best:
            return None
        album = best
        return {**album, "cover": self.cover(album["id"], album["album"], album["artist"], album["picture"])}, others

    def find(self, song):
        others = self.candidates(song)
        if others:
            album = {**self.open(others[0], song), "picture": others[0]["picture"]}
        else:  # Apple doesn't have it: go with what Shazam said
            name = tidy(song["album"]) or song["title"]
            key = f"shazam-{plain(song['artist'])}-{plain(name)}"
            album = {"id": key, "album": name, "artist": song["artist"], "year": song["year"], "genre": song.get("genre") or "", "tracks": [], "cover": self.cover(key, name, song["artist"], song["picture"]), "picture": song["picture"]}
        return album, others

    def correct(self, song, wrong, right):
        """You said it's a different album. Keep the choice even when another release is played later."""
        album = {**self.open(right, song), "picture": right["picture"]}
        key = self.song_key(song)
        for other in self.played:
            if key in other.get("picks", []):
                other["picks"].remove(key)
        album["picks"] = [key]
        self.remember(album)
        return album

    def remember(self, album):
        for old in self.played:
            if old["id"] == album["id"]:
                for key in old.get("picks", []):
                    if key not in album.setdefault("picks", []):
                        album["picks"].append(key)
                break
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
