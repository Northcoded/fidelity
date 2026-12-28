"""Local confirmed-track metadata cache and deduplicated qualified listens.

No audio, fingerprints or provider credentials are stored here.
"""
import argparse
from contextlib import closing
import json
from pathlib import Path
import re
import sqlite3
import time
import unicodedata

DB = "listening.sqlite3"
CACHE_LIMIT = 5000
SCHEMA = """
CREATE TABLE IF NOT EXISTS tracks (
    key TEXT PRIMARY KEY, metadata TEXT NOT NULL, seen REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS plays (
    id TEXT PRIMARY KEY, track_key TEXT NOT NULL, artist TEXT NOT NULL, title TEXT NOT NULL,
    album_id TEXT NOT NULL, album TEXT NOT NULL, duration REAL, heard REAL NOT NULL,
    anchor REAL, first_at REAL NOT NULL, counted_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS plays_track_anchor ON plays(track_key, anchor);
CREATE INDEX IF NOT EXISTS plays_counted ON plays(counted_at);
"""
TOKEN = re.compile(r"[A-Za-z0-9_-]{12,100}\Z")


def clean(value, limit=300):
    return value.strip()[:limit] if isinstance(value, str) else ""


def normalize(value):
    return " ".join("".join(c for c in unicodedata.normalize("NFKD", value.casefold())
                            if not unicodedata.combining(c)).split())


def track_key(song):
    pid = clean(song.get("provider_id"), 100)
    if pid:
        return "shazam:" + pid
    return "name:" + json.dumps([normalize(clean(song.get("artist"))),
                                  normalize(clean(song.get("recording_title") or song.get("title")))], ensure_ascii=False)


def metadata(song):
    if not isinstance(song, dict):
        raise ValueError("Missing confirmed song")
    fields = {k: clean(song.get(k), 1200 if k == "picture" else 300)
              for k in ("provider_id", "artist", "title", "album", "album_id", "year", "genre", "picture")}
    if not fields["title"] or not fields["artist"]:
        raise ValueError("Missing confirmed artist or title")
    return fields


def numeric(value, low, high):
    return float(value) if type(value) in (int, float) and low <= value <= high else None


def required(duration):
    return min(duration / 2, 240) if duration else 240


class ListeningLibrary:
    def __init__(self, state, clock=time.time):
        self.path, self.clock = Path(state) / DB, clock

    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self.path, timeout=2)
        try:
            conn.executescript(SCHEMA)
        except Exception:
            conn.close()
            raise
        return conn

    def enrich(self, song):
        """A confirmed metadata cache, not an offline recognizer. Never cache offsets."""
        if not self.path.is_file():
            return song, False
        try:
            with closing(sqlite3.connect(self.path.resolve().as_uri() + "?mode=ro", uri=True, timeout=.2)) as conn:
                row = conn.execute("SELECT metadata FROM tracks WHERE key=?", (track_key(song),)).fetchone()
        except sqlite3.Error:
            return song, False
        if not row:
            return song, False
        saved = json.loads(row[0])
        result = dict(song)
        for field in ("album", "album_id", "year", "genre", "picture"):
            if not result.get(field):
                result[field] = saved.get(field, "")
        return result, True

    def remember(self, song):
        value = metadata(song)
        key, now = track_key(value), self.clock()
        with closing(self.connect()) as conn, conn:
            old = conn.execute("SELECT metadata FROM tracks WHERE key=?", (key,)).fetchone()
            if old:
                previous = json.loads(old[0])
                value = {k: v or previous.get(k, "") for k, v in value.items()}
            conn.execute("INSERT OR REPLACE INTO tracks VALUES (?,?,?)",
                         (key, json.dumps(value, ensure_ascii=False), now))
            conn.execute("DELETE FROM tracks WHERE key IN (SELECT key FROM tracks ORDER BY seen DESC, key LIMIT -1 OFFSET ?)",
                         (CACHE_LIMIT,))
        return {"ok": True}

    def record(self, event):
        song = metadata(event.get("song"))
        ident = event.get("id")
        if not isinstance(ident, str) or not TOKEN.fullmatch(ident):
            raise ValueError("Invalid occurrence ID")
        now = self.clock()
        duration = numeric(event.get("duration"), 1, 86400)
        heard = numeric(event.get("heard"), 0, 86400)
        first = numeric(event.get("first_at"), now - 86400, now + 10)
        anchor = numeric(event.get("anchor"), now - 172800, now + 10)
        if heard is None or first is None or heard + .001 < required(duration) or heard > now - first + 10:
            raise ValueError("Listen has not reached its qualifying threshold")
        key = track_key(song)
        album = clean(event.get("album"))
        album_id = clean(event.get("album_id"))
        with closing(self.connect()) as conn, conn:
            # Serialize the duplicate check and insert, including HTTP retries or
            # two browser sessions reporting the same qualified play.
            conn.execute("BEGIN IMMEDIATE")
            previous = conn.execute("SELECT id, track_key FROM plays WHERE id=?", (ident,)).fetchone()
            if previous:
                if previous[1] != key:
                    raise ValueError("Occurrence ID belongs to a different track")
                return {"ok": True, "duplicate": True}
            if anchor is not None:
                previous = conn.execute("SELECT id FROM plays WHERE track_key=? AND anchor BETWEEN ? AND ? LIMIT 1",
                                        (key, anchor-12, anchor+12)).fetchone()
            if not previous:
                previous = conn.execute(
                    "SELECT id FROM plays WHERE track_key=? AND first_at <= ? AND counted_at >= ? LIMIT 1",
                    (key, now-2, first+2)).fetchone()
            if previous:
                return {"ok": True, "duplicate": True}
            conn.execute("INSERT INTO plays VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                         (ident, key, song["artist"], song["title"], album_id, album,
                          duration, heard, anchor, first, now))
        return {"ok": True, "duplicate": False}

    def report(self, days=30, limit=50):
        result = {"days": days, "total": 0, "cached_tracks": 0, "tracks": [], "albums": [], "artists": [], "recent": []}
        if not self.path.is_file():
            return result
        cutoff = self.clock() - days * 86400
        with closing(sqlite3.connect(self.path.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)) as conn:
            conn.row_factory = sqlite3.Row
            result["total"] = conn.execute("SELECT count(*) FROM plays WHERE counted_at>=?", (cutoff,)).fetchone()[0]
            result["cached_tracks"] = conn.execute("SELECT count(*) FROM tracks").fetchone()[0]
            for name, fields, group, extra in (
                ("tracks", "artist, title", "track_key", ""),
                ("albums", "album, album_id", "album_id, album", " AND album != ''"),
                ("artists", "artist", "artist", ""),
            ):
                query = f"SELECT {fields}, count(*) AS plays FROM plays WHERE counted_at>=?{extra} GROUP BY {group} ORDER BY plays DESC, {fields} LIMIT ?"
                result[name] = [dict(row) for row in conn.execute(query, (cutoff, limit))]
            result["recent"] = [dict(row) for row in conn.execute(
                "SELECT artist,title,album,heard,counted_at FROM plays WHERE counted_at>=? ORDER BY counted_at DESC LIMIT ?",
                (cutoff, limit))]
        return result


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--state", type=Path, required=True)
    p.add_argument("--days", type=int, default=30, choices=range(1, 366), metavar="1-365")
    p.add_argument("--json", action="store_true")
    args = p.parse_args()
    data = ListeningLibrary(args.state).report(args.days)
    if args.json:
        print(json.dumps(data, ensure_ascii=False, indent=2))
        return
    print(f"Fidelity — {data['total']} qualified plays in the last {args.days} days; {data['cached_tracks']} cached tracks")
    for row in data["tracks"]:
        print(f"{row['plays']:4}  {row['artist']} — {row['title']}")


if __name__ == "__main__":
    main()
