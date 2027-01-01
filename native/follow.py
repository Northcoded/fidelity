"""Works out what's playing and keeps up with it. The same as follow() in app/js/names.js, step for step:
tests/follow.mjs plays both the same evenings and compares what they do. The reasons are written there.
"""
import re
import unicodedata

FIRST, AGAIN, CLOSE, UNDERWAY, RESYNC = 3, 4, 15, 6, 75
RECORD_GAP = 45  # a pause or turning over a record, not a new listening session
PATIENCE = (3, 4, 8, 12, 20, 40, 60)
NEVER = float("inf")


def plain(s):
    t = unicodedata.normalize("NFKD", s or "")
    t = re.sub("[\u0300-\u036f]", "", t).lower().replace("&", " and ")
    t = re.sub(r"[(\[].*?[)\]]", " ", t)
    t = re.sub(r"(?<![a-z0-9_])(?:feat|ft|featuring)(?![a-z0-9_]).*", " ", t).replace("-", " ")
    t = "".join(c for c in t if c == " " or unicodedata.category(c)[0] in "LN" or c.isspace())
    t = " ".join(t.split())
    return re.sub("^the ", "", t) or (s or "").lower()


def same(a, b):
    return bool(a and b) and plain(a["title"]) == plain(b["title"]) and plain(a["artist"]) == plain(b["artist"])


def identity(s):
    t = unicodedata.normalize("NFKC", s or "").lower()
    return " ".join(re.sub(r"\s*[(\[][^)\]]*remaster[^)\]]*[)\]]", "", t).split())


def same_recording(a, b):
    if not a or not b:
        return False
    if a.get("provider_id") and b.get("provider_id"):
        return a["provider_id"] == b["provider_id"]
    return identity(a.get("recording_title") or a["title"]) == identity(b.get("recording_title") or b["title"]) and identity(a["artist"]) == identity(b["artist"])


def anchor(clip):
    offset = clip["found"].get("offset")
    return clip["at"] - offset if type(offset) in (int, float) and 0 <= offset < NEVER else None


def continuous(a, b):
    if not same_recording(a["found"], b["found"]):
        return False
    x, y = anchor(a), anchor(b)
    return x is None or y is None or abs(x - y) <= 3 + abs(b["at"] - a["at"]) * 0.035


def alike(a, b):
    a, b = plain(a), plain(b)
    return bool(a and b) and (a in b or b in a)


class Follow:
    """listener has music, gaps, db and floor. work(job, then) does a job elsewhere and gives then() what came of it, or the
    exception, back on this thread. The jobs are identify(seconds) and album_for(song, heard, wrong)."""

    def __init__(self, listener, now, work, identify, album_for, on_album, on_track, on_soon=lambda s: None, expect=lambda s, h: None, confirm=lambda s: None, learn=lambda *a: None):
        self.listener, self.now, self.work, self.identify, self.album_for = listener, now, work, identify, album_for
        self.on_album, self.on_track, self.on_soon, self.expect, self.confirm, self.learn = on_album, on_track, on_soon, expect, confirm, learn
        self.album = self.song = self.candidate = self.checked = self.previous = None
        self.others, self.heard, self.guessed = [], [], False
        self.sequence, self.last_request, self.took, self.started, self.next = 0, -NEVER, 0, 0, NEVER
        self.misses = self.failures = self.gaps = self.visit = 0
        self.busy, self.problem, self.was_music = False, "", False
        self.rest = None  # of the song before, if the next one turns out to be the one that was expected
        self.quiet_at, self.resume = -NEVER, None

    def track_of(self, s):
        for t in self.album["tracks"] if self.album else []:
            if plain(t["title"]) == plain(s["title"]) and alike(t.get("artist") or self.album["artist"], s["artist"]):
                return t

    def later(self, seconds):
        self.next = self.now() + seconds

    def next_track(self):
        here = self.song and self.track_of(self.song)
        if not here:
            return None
        at = next(i for i, t in enumerate(self.album["tracks"]) if t is here) + 1
        return self.album["tracks"][at] if at < len(self.album["tracks"]) else None

    def fits_sequence(self, found):
        """A familiar song alone doesn't prove the album, especially on compilations."""
        here = self.track_of(found)
        if not here:
            return False
        if not self.heard or same(self.heard[-1], found):
            return True
        previous = self.track_of(self.heard[-1])
        tracks = self.album["tracks"]
        return previous is not None and tracks.index(here) == tracks.index(previous) + 1

    @property
    def sequence_matches(self):
        """How many consecutive confirmed tracks support this album."""
        if not self.album or not self.heard:
            return 0
        count, last = 0, None
        for song in reversed(self.heard):
            track = self.track_of(song)
            if not track:
                break
            at = self.album["tracks"].index(track)
            if last is not None and at != last - 1:
                break
            count, last = count + 1, at
        return count

    def ends(self):
        s = self.song
        return s["began"] + s["seconds"] if s and s.get("seconds") and s.get("began") is not None else NEVER

    def soon(self):
        if t := self.next_track():
            self.on_soon({"title": t["title"], "artist": t.get("artist") or self.song["artist"], "seconds": t["seconds"]})

    def turn_to(self, track, began, new_record=False):
        self.visit += 1
        self.busy, self.checked, self.candidate = False, None, None
        self.song = {"title": track["title"], "artist": track.get("artist") or self.song["artist"], "seconds": track["seconds"], "began": began, "guess": True}
        self.started, self.misses = began, 0
        self.later(UNDERWAY)
        if new_record:
            self.on_album(self.album, self.song)
        else:
            self.on_track(self.song)
        self.soon()

    def settle(self, clip, occurrence):
        found, track = clip["found"], self.track_of(clip["found"])
        if anchor(clip) is not None and not clip.get("known"):
            # It was this song all along: since the last time it was checked, or since it began.
            self.learn(found, anchor(clip), max(self.started, anchor(clip), occurrence["at"] if occurrence else 0), clip["end"])
            if self.rest and self.rest[0] == (track or found)["title"]:
                self.learn(*self.rest[1:])
            self.rest = None
        self.song = {**found, "title": (track or found)["title"] or found["title"], "seconds": (track or {}).get("seconds") or 0, "began": anchor(clip), "guess": False}
        if not same(self.heard[-1] if self.heard else None, self.song):
            self.heard = [*self.heard, {"title": self.song["title"], "artist": self.song["artist"]}][-12:]
        self.misses = self.failures = 0
        self.candidate, self.problem = None, ""
        left = self.ends() - self.now()
        self.song["longer"] = left <= 0
        if occurrence:
            number, began = occurrence["id"], occurrence["began"]
        else:
            self.sequence += 1
            number, began = self.sequence, None
        self.checked = self.previous = {"id": number, "song": self.song, "clip": clip, "began": anchor(clip) if began is None else began, "at": clip["end"]}
        self.later(min(RESYNC, left + UNDERWAY if left > 0 else AGAIN * 3))

    def ask(self):
        self.busy = True
        mine, asking, about = self.visit, self.now(), self.song
        self.last_request = asking
        if self.candidate and asking - self.candidate["end"] > 45:
            self.candidate = None
        seconds = min(10, asking - max(self.started, self.candidate["end"] if self.candidate else -NEVER))
        if seconds < 3:
            self.busy = False
            return self.later(3 - seconds)
        self.work(lambda: self.identify(seconds), lambda answer: self.answered(answer, mine, asking, about, seconds))

    def answered(self, answer, mine, asking, about, seconds):
        if isinstance(answer, Exception):
            answer = {"problem": str(answer) or type(answer).__name__}
        if mine != self.visit:
            return
        self.busy = False
        if answer.get("off") or answer.get("wait") or answer.get("problem"):
            if answer.get("problem"):
                self.problem = answer["problem"]
                wait = max(float(answer.get("retry_after") or 0), (5, 10, 20, 40, 60)[min(self.failures, 4)])
                self.failures += 1
                return self.later(min(60, wait))
            return self.later(45 if answer.get("off") else 5)
        self.failures, self.problem = 0, ""
        found, at = answer.get("song"), answer.get("at")
        lasts = answer.get("duration")
        end = at + (seconds if lasts is None else lasts) if at is not None else NEVER
        if (not found or not found.get("title") or not found.get("artist") or at is None or end - at < 2.8 or end > asking + 1
                or self.now() - end > 45 or at < self.started - 0.5):
            self.candidate = None
            self.misses += 1
            return self.later(PATIENCE[min(self.misses - 1, len(PATIENCE) - 1)])
        clip = {"found": found, "at": at, "end": end}
        if self.checked and continuous(self.checked["clip"], clip) and end > self.checked["at"]:
            return self.settle(clip, self.checked)
        self.checked = None
        if not self.candidate or not continuous(self.candidate, clip) or at < self.candidate["end"] - 0.25 or end <= self.candidate["end"] + 2:
            self.candidate = clip
            self.expect(found, self.heard)
            self.next = max(self.now(), end + AGAIN)
            return
        old = self.previous
        again = old if old and continuous(old["clip"], clip) and (anchor(clip) is not None or end - old["at"] < 90) else None
        before = self.album and self.album["id"]
        if self.fits_sequence(found):
            return self.agreed(clip, again, before, about)
        self.busy = True

        def placed(result):
            if isinstance(result, Exception):  # no catalogue: the match still counts
                name = found.get("album") or found["title"]
                result = {"album": {"id": "match-" + (found.get("album_id") or identity(found["artist"]) + "-" + identity(name)), "album": name, "artist": found["artist"],
                                    "genre": found.get("genre"), "tracks": [], "cover": None}, "others": []}  # fmt: skip
            if mine != self.visit:
                return
            self.busy = False
            self.album, self.others, self.guessed = result["album"], result["others"], not result.get("known")
            # A missed catalogue intersection is not evidence of a new record.
            # Keep the confirmed sequence; the catalogue can try its newest suffix.
            self.agreed(clip, again, before, about)

        self.work(lambda: self.album_for(found, self.heard, before if self.guessed else None), placed)

    def agreed(self, clip, again, before, about):
        found = clip["found"]
        if self.now() - clip["end"] > 45:
            self.candidate = None
            return self.later(FIRST)
        self.settle(clip, again)
        if not again:
            self.confirm({**found, "title": found.get("recording_title") or found["title"]})
        if before != self.album["id"]:
            self.took = self.now() - self.started
            self.on_album(self.album, self.song)
        elif not same(about, self.song):
            self.on_track(self.song)
        self.soon()

    def ended(self):
        """It stopped where it should, so what was heard since the last check was the rest of it."""
        c = self.checked
        if c and c["began"] is not None and not c["clip"].get("known") and abs(self.ends() - self.now()) < CLOSE:
            self.learn(c["clip"]["found"], c["began"], c["at"], min(self.now(), self.ends()))

    def recall(self, found, album, places):
        """Not in names.js: this song is known here already, and it's playing for sure. It began at one of those moments:
        some songs repeat themselves exactly."""
        now = self.now()
        places = [p for p in places if p <= now]
        if not self.was_music or not places:
            return
        here = self.song and self.song.get("began") is not None and same(self.song, {**found, "title": (self.track_of(found) or found)["title"]})
        began = min(places, key=lambda p: abs(p - self.song["began"])) if here else max(places)
        if here and self.checked and abs(began - self.song["began"]) > 3:
            return  # nobody moved the needle, so this is only something that comes back
        left = self.previous and self.previous["song"]
        if self.song and self.song["guess"] and now - self.started < 9 and same_recording(left, found) and not same(self.song, found):
            return  # the last seconds of the song before
        if self.song and not self.song["guess"] and same_recording(self.checked and self.checked["clip"]["found"], found) and abs(self.song["began"] - began) < 0.12:
            began = self.song["began"]  # it only wavers
        at = max(began, now - 4)
        clip = {"found": {**found, "offset": at - began}, "at": at, "end": now, "known": True}
        before, about = self.album and self.album["id"], self.song
        heard = list(self.heard)
        cached = self.album if self.track_of(found) else album
        missing_tracks = not cached.get("tracks")
        reconsider = missing_tracks or bool(heard and not self.fits_sequence(found))
        again = self.previous if self.previous and continuous(self.previous["clip"], clip) else None
        if not self.track_of(found):
            self.album, self.others, self.guessed = album, [], False
        self.visit += 1  # whatever was asked, the answer is here
        self.busy = False
        self.settle(clip, again)
        occurrence = self.checked["id"]
        if reconsider and not again:
            # The local fingerprint knows the recording, not which release is on
            # the turntable. Display it immediately and resolve the album in the
            # background using the same sequence evidence as online recognition.
            def placed(result):
                if (not isinstance(result, dict) or not (result.get("together") or missing_tracks) or not self.previous
                        or self.previous["id"] != occurrence or not same(self.song, found)):
                    return
                right = result["album"]
                if self.album and (right["id"] != self.album["id"] or not self.album.get("tracks")) and any(
                        plain(t["title"]) == plain(found["title"]) and alike(t.get("artist") or right["artist"], found["artist"])
                        for t in right["tracks"]):
                    self.correct(right, result.get("others", []))
                    self.on_album(self.album, self.song)
                    self.soon()
            self.work(lambda: self.album_for(found, heard, before if self.guessed else None), placed)
        self.later(min(20, self.next - now))  # a part of it that isn't known yet: ask, and learn it
        if before != self.album["id"]:
            self.took = now - self.started
            self.on_album(self.album, self.song)
        elif not same(about, self.song):
            self.on_track(self.song)
        else:
            return
        self.soon()

    def tick(self):
        ear = self.listener
        if ear.music != self.was_music:
            if not ear.music:
                upcoming = self.next_track()
                self.resume = (self.album, self.others, self.song, upcoming, self.guessed) if (
                    upcoming and self.sequence_matches >= 2 and self.song and not self.song.get("guess")
                    and abs(self.ends() - self.now()) < CLOSE) else None
            self.ended()
            self.was_music = ear.music
            self.visit += 1
            self.busy, self.guessed, self.problem = False, False, ""
            self.album = self.song = self.candidate = self.checked = self.previous = None
            self.others, self.misses, self.failures = [], 0, 0
            if ear.music:
                if self.now() - self.quiet_at > RECORD_GAP:
                    self.heard = []
                # Being sure that it's music took a moment. What was heard meanwhile counts: the first clip can go sooner.
                ago = min(8, getattr(ear, "ago", 0))
                self.started = self.now() - ago
                self.later(max(0, FIRST - ago))
                if self.resume and self.now() - self.quiet_at <= RECORD_GAP:
                    self.album, self.others, self.song, upcoming, self.guessed = self.resume
                    self.turn_to(upcoming, self.started, new_record=True)
                self.resume = None
            else:
                self.quiet_at = self.now()
                self.next = NEVER
        if ear.gaps != self.gaps:
            self.gaps = ear.gaps
            if self.was_music:
                self.ended()
                self.visit += 1
                self.busy, self.candidate, self.checked, self.started = False, None, None, self.now()
                self.next = max(self.started + FIRST, self.last_request + AGAIN)
                if self.problem or self.misses > 2:
                    self.next = max(self.next, self.last_request + 12)
                if self.album and self.song:
                    track = self.next_track()
                    if track and abs(self.ends() - self.now()) < CLOSE:
                        self.turn_to(track, self.now())
                    elif self.song["guess"]:
                        self.song["began"] = self.now()
        silent = ear.db < ear.floor + 6
        if self.was_music and self.now() > self.ends() + 1 and not silent and not self.song.get("longer") and self.next_track():
            c = self.checked
            self.rest = (self.next_track()["title"], c["clip"]["found"], c["began"], c["at"], self.ends() - 2) if c and c["began"] is not None else None
            self.turn_to(self.next_track(), self.ends())
        if self.was_music and not silent and not self.busy and self.now() >= self.next:
            self.ask()

    def correct(self, right, rest):
        self.album, self.others, self.guessed = right, rest, False
        if self.song:
            self.song = {**self.song, "seconds": (self.track_of(self.song) or {}).get("seconds") or 0}
            if self.checked:
                self.checked["song"] = self.song

    def retry(self):
        if self.was_music and not self.busy:
            self.later(0)

    def position(self):
        return None if not self.song or self.song.get("began") is None else self.now() - self.song["began"]

    @property
    def index(self):
        here = self.album and self.song and self.track_of(self.song)
        return next(i for i, t in enumerate(self.album["tracks"]) if t is here) if here else -1

    @property
    def verified(self):
        return self.checked if self.checked and self.now() - self.checked["at"] <= 90 else None

    @property
    def state(self):
        if self.problem:
            return self.problem
        if self.song:
            return f"{self.song['artist']}, {self.song['title']}{'' if self.verified else ' (checking)'}"
        if self.candidate:
            return f"Is it {self.candidate['found']['artist']}?"
        return ("Not recognised yet" if self.misses > 2 else "Finding out what this is") if self.was_music else ""
