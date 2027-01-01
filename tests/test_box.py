"""Naming records and hearing the TV remote, without the internet or a TV."""
import hashlib
import json
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from box import albums, names, remote  # noqa: E402


def row(number, album, song="Time", artist="Pink Floyd", year="1973", count=10, **more):
    return {"wrapperType": "track", "kind": "song", "collectionId": number, "collectionName": album, "trackName": song, "artistName": artist, "releaseDate": f"{year}-03-01T00:00:00Z",
            "trackCount": count, "artworkUrl100": f"https://is1-ssl.mzstatic.com/{number}/100x100bb.jpg", "trackTimeMillis": 413000, "trackNumber": 4, **more}  # fmt: skip


SONG = {"title": "Time", "artist": "Pink Floyd", "album": "Echoes", "year": "2001", "offset": 12.0, "album_id": "3", "picture": ""}


class Internet:
    def __init__(self, *rows):
        self.rows, self.asked = rows, []

    def __call__(self, address, timeout=0):
        self.asked.append(address)
        url = urllib.parse.urlsplit(address)
        query = dict(urllib.parse.parse_qsl(url.query))
        if "mzstatic" in url.hostname:
            return b"a picture"
        if url.path == "/search":
            return json.dumps({"results": self.rows}).encode()
        if url.path == "/lookup":
            found = [r for r in self.rows if str(r["collectionId"]) == query["id"]]
            extra = [{**found[0], "trackName": "Money", "trackNumber": 6, "trackTimeMillis": 382000}, {**found[0], "trackName": "On the Run", "trackNumber": 3}]
            return json.dumps({"results": [{**found[0], "wrapperType": "collection", "kind": None}, *found, *extra]}).encode()
        if url.path == "/api/get":
            raise urllib.error.HTTPError(address, 404, "none", {}, None)
        return json.dumps([{"trackName": "Time (2011 Remaster)", "artistName": "Pink Floyd", "duration": 414, "syncedLyrics": "[00:10.50] one\n[01:02.00] two\n[00:30.00]"}]).encode()


class Albums(unittest.TestCase):
    def library(self, *rows, covers=()):
        self.folder = Path(tempfile.mkdtemp())
        self.internet = Internet(*rows)
        return albums.Library(self.folder, lambda: list(covers), self.internet)

    ROWS = (
        row(3, "Echoes: The Best of Pink Floyd", year="2001", count=26),
        row(2, "The Dark Side of the Moon (50th Anniversary) [2023 Remaster]", year="2023"),
        row(1, "The Dark Side of the Moon"),
        row(4, "Time - Single", count=1),
        row(5, "Time: A Tribute to Pink Floyd", artist="Some Tribute Band"),
        row(6, "Pulse (Live)", year="1995", count=24),
    )

    def test_the_original_album_wins(self):
        album, others = self.library(*self.ROWS).album_for(SONG)
        self.assertEqual((album["id"], album["album"], album["year"]), ("1", "The Dark Side of the Moon", "1973"))
        self.assertEqual([t["title"] for t in album["tracks"]], ["On the Run", "Time", "Money"])
        self.assertEqual(album["tracks"][1]["seconds"], 413)
        self.assertTrue((self.folder / "art" / album["cover"].split("/")[-1]).exists())
        self.assertIn("2000x2000bb", self.internet.asked[-1])
        self.assertNotIn("5", [o["id"] for o in others])

    def test_a_cover_in_your_folder_decides_it(self):
        mine = {"artist": "Pink Floyd", "album": "Echoes: The Best of Pink Floyd", "cover": "/covers/x.jpg"}
        album, _ = self.library(*self.ROWS, covers=[mine]).album_for(SONG)
        self.assertEqual((album["id"], album["cover"]), ("3", "/covers/x.jpg"))

    def test_a_correction_is_remembered(self):
        library = self.library(*self.ROWS)
        album, others = library.album_for(SONG)
        library.correct(SONG, album["id"], next(o for o in others if o["id"] == "6"))
        again = albums.Library(self.folder, lambda: [], self.internet)
        self.internet.asked.clear()
        self.assertEqual(again.album_for({**SONG, "title": "Money"})[0]["id"], "6")
        self.assertEqual(self.internet.asked, [])  # known records need no internet

    def test_correction_wins_even_after_replaying_the_original(self):
        library = self.library(*self.ROWS)
        original, others = library.album_for(SONG)
        library.correct(SONG, original["id"], next(o for o in others if o["id"] == "6"))
        library.remember(original)
        again = albums.Library(self.folder, lambda: [], self.internet)
        self.assertEqual(again.album_for(SONG)[0]["id"], "6")
        self.assertEqual(again.album_for({**SONG, "title": "Money"})[0]["id"], "1")

    def compilation(self):
        """Three songs, their own albums, and two collections with the same songs in a different order."""
        library = self.library()
        shelf = {"Time": ["dark", "hits", "best"], "Wish": ["wish", "hits", "best"], "Hey": ["wall", "hits", "best"]}
        order = {"dark": ["Time", "Money"], "wish": ["Wish"], "wall": ["Hey"], "hits": ["Hey", "Time", "Wish"], "best": ["Time", "Hey", "Wish"]}
        names = {"dark": "Dark", "wish": "Wish", "wall": "Wall", "hits": "Greatest Hits", "best": "The Best Of"}

        def internet(address, timeout=0):
            url = urllib.parse.urlsplit(address)
            query = dict(urllib.parse.parse_qsl(url.query))
            if "mzstatic" in url.hostname:
                return b"a picture"
            if url.path == "/search":
                title = query["term"].split()[-1]
                return json.dumps({"results": [row(i, names[i], song=title) for i in shelf[title]]}).encode()
            i = query["id"]
            tracks = [row(i, names[i], song=t, trackNumber=n) for n, t in enumerate(order[i])]
            return json.dumps({"results": [{**tracks[0], "wrapperType": "collection", "kind": None}, *tracks]}).encode()

        library.get = internet
        return library, lambda title: {**SONG, "title": title, "album_id": ""}

    def test_a_greatest_hits_is_known_by_its_songs_and_their_order(self):
        for order, right in ((("Time", "Wish"), "hits"), (("Hey", "Wish"), "best"), (("Time", "Hey"), "best")):
            library, song = self.compilation()
            first, second = map(song, order)
            guess, _ = library.album_for(first)
            self.assertIn(guess["id"], ("dark", "wall"))
            album, _ = library.record_with(second, [first], wrong=guess["id"])
            self.assertEqual(album["id"], right)
            # next time, the first song is enough
            self.assertEqual(library.album_for(first)[0]["id"], right)

    def test_songs_with_no_record_in_common(self):
        library, song = self.compilation()
        guess, _ = library.album_for(song("Time"))
        self.assertIsNone(library.record_with({**SONG, "title": "Wish"}, [{**song("Time"), "artist": "Nobody"}], wrong=guess["id"]))
        self.assertEqual(library.played[0]["id"], guess["id"])  # not forgotten: nothing better was found

    def test_looking_up_a_guess_makes_it_quick_but_does_not_remember_it(self):
        library = self.library(*self.ROWS)
        library.look_up(SONG)
        self.assertIsNone(library.already_played(SONG))
        self.internet.asked.clear()
        library.album_for(SONG)
        self.assertEqual(self.internet.asked, [])
        self.assertIsNotNone(library.already_played(SONG))

    def test_a_song_apple_does_not_have(self):
        album, others = self.library().album_for({**SONG, "picture": "https://is1-ssl.mzstatic.com/z/400x400cc.jpg"})
        self.assertEqual((album["album"], album["tracks"], others), ("Echoes", [], []))
        self.assertTrue(album["cover"].startswith("/art/"))

    def test_pictures_only_come_from_apple(self):
        self.assertIsNone(self.library().cover("k", "a", "b", "http://192.168.1.1/admin"))
        self.assertIsNone(self.library().cover("k", "a", "b", "https://evil-mzstatic.com.example/x.jpg"))

    def test_lyrics_in_time(self):
        got = self.library().lyrics("Pink Floyd", "Time", "x", 413)
        self.assertEqual(got["lines"], [{"at": 10.5, "text": "one"}, {"at": 30.0, "text": ""}, {"at": 62.0, "text": "two"}])

    def test_reading_shazam(self):
        self.assertIsNone(albums.read_answer({"matches": []}))
        self.assertIsNone(albums.read_answer({"track": {"title": "One", "subtitle": "Band"}}))
        self.assertIsNone(albums.read_answer({"track": {"title": "", "subtitle": "Band"}, "matches": [{}]}))
        song = albums.read_answer({"matches": [{"offset": 61.2}], "track": {"title": "Time (2011 Remaster)", "subtitle": "Pink Floyd", "albumadamid": "7", "images": {"coverart": "u"}, "sections": [{"metadata": [{"title": "Album", "text": "X"}, {"title": "Released", "text": "1973"}]}, {"type": "VIDEO"}]}})
        self.assertEqual((song["title"], song["offset"], song["album"], song["year"]), ("Time", 61.2, "X", "1973"))


class Permission(unittest.TestCase):
    def names(self, body):
        state = Path(tempfile.mkdtemp())
        n = names.Names(state, lambda: [])
        (n.home / "packages").mkdir(parents=True)
        (n.home / "packages/shazamio.py").write_text(body)
        (n.home / "ready").touch()
        self.addCleanup(n.stop)
        return n

    def test_nothing_is_sent_without_a_yes(self):
        n = self.names("raise SystemExit('should never start')")
        self.assertIsNone(n.allowed)
        self.assertEqual(n.identify(b"x"), {"song": None, "off": True})
        n.allow(False)
        self.assertEqual(n.identify(b"x"), {"song": None, "off": True})

    def test_one_process_answers_many_clips_and_survives_a_bad_one(self):
        n = self.names("class Shazam:\n async def recognize(self, clip):\n  if clip == b'bad': raise ValueError('no')\n  return {'track': {'title': clip.decode(), 'subtitle': 'A'}, 'matches': [{'offset': 0}]}\n")
        n.allow(True)
        self.assertEqual(n.identify(b"one")["song"]["title"], "one")
        process = n.process
        self.assertIn("provider error", n.identify(b"bad")["problem"])
        self.assertGreater(n.identify(b"two")["retry_after"], 0)
        n.retry_at = 0
        self.assertEqual(n.identify(b"two")["song"]["title"], "two")
        self.assertIs(n.process, process)
        n.process.kill()
        n.process.wait()
        self.assertEqual(n.identify(b"three")["song"]["title"], "three")

    def test_timeout_restarts_worker_and_backs_off(self):
        n = self.names("import asyncio\nclass Shazam:\n async def recognize(self, clip):\n  if clip == b'bad': raise asyncio.TimeoutError()\n  return {'track': {'title': clip.decode(), 'subtitle': 'A'}, 'matches': [{'offset': 0}]}\n")
        n.allow(True)
        self.assertEqual(n.identify(b"one")["song"]["title"], "one")
        old = n.process
        self.assertIn("timed out", n.identify(b"bad")["problem"])
        self.assertIsNone(n.process)
        self.assertIsNotNone(old.poll())
        self.assertGreater(n.identify(b"two")["retry_after"], 0)
        n.retry_at = 0
        self.assertEqual(n.identify(b"two")["song"]["title"], "two")
        self.assertIsNot(n.process, old)


class Remote(unittest.TestCase):
    def setUp(self):
        self.sent, self.keys = [], []
        self.talk = remote.Conversation(4, b"\x10\x00", self.sent.append, self.keys.append)

    def test_buttons(self):
        for code in (0x01, 0x04, 0x00, 0x0D, 0x44):  # up, right, OK, back, and Play, which we have no use for
            self.talk.hear(bytes([0x04, 0x44, code]))
            self.talk.hear(bytes([0x04, 0x45]))
        self.assertEqual(self.keys, ["up", "right", "ok", "back"])
        self.assertEqual(self.sent, [])

    def test_answers_when_the_tv_switches_to_us_and_not_to_others(self):
        self.talk.hear(bytes([0x0F, 0x86, 0x20, 0x00]))
        self.assertEqual(self.sent, [])
        self.talk.hear(bytes([0x0F, 0x86, 0x10, 0x00]))
        self.assertEqual(self.sent[0], bytes([0x4F, 0x82, 0x10, 0x00]))
        self.assertTrue(self.talk.active)
        self.talk.hear(bytes([0x8F, 0x82, 0x20, 0x00]))
        self.assertFalse(self.talk.active)

    def test_small_talk(self):
        self.talk.hear(bytes([0x04, 0x8F]))
        self.talk.hear(bytes([0x04, 0x99]))
        self.talk.hear(bytes([0x0F, 0x99]))  # to everyone: no complaint
        self.assertEqual(self.sent, [bytes([0x40, 0x90, 0]), bytes([0x40, 0x00, 0x99, 0])])

    def tv(self, power=None, heard=True):
        """A conversation with a clock, and what was said as (to whom, what)."""
        self.clock, self.status = [1000.0], {} if power is None else {"power": power}
        talk = remote.Conversation(4, b"\x10\x00", lambda m: self.sent.append(m) or heard, self.keys.append, self.status, lambda: self.clock[0])
        return talk, lambda: [(m[0] & 15, m[1]) for m in self.sent]

    def test_it_wakes_a_tv_that_is_off(self):
        talk, said = self.tv()
        talk.on()
        self.assertEqual(said(), [(0, 0x8F)])  # first it asks
        talk.hear(bytes([0x04, 0x90, 1]))
        self.assertEqual(said()[1:3], [(0, 0x04), (15, 0x82)])
        self.assertTrue(self.status["woke"])
        talk.hear(bytes([0x04, 0x90, 1]))  # it isn't there yet
        self.clock[0] += 3
        talk.tick()
        talk.hear(bytes([0x04, 0x90, 0]))
        self.assertEqual((self.status["answer"], self.status["power"], self.status["woke"]), ("woke", "on", True))
        self.sent.clear()
        talk.off()
        self.assertEqual(said(), [(0, 0x36)])
        self.assertFalse(self.status["woke"])

    def test_switched_on_by_hand(self):
        talk, said = self.tv("off")
        self.status["answer"] = "off"
        talk.hear(bytes([0x04, 0x90, 0]))
        self.assertEqual((self.status["power"], self.status["woke"], self.status["answer"]), ("on", False, None))

    def test_it_never_takes_over(self):
        talk, said = self.tv()
        talk.hear(bytes([0x0F, 0x82, 0x20, 0x00]))  # something else is on
        talk.on()
        talk.hear(bytes([0x04, 0x90, 0]))
        self.assertEqual(said(), [(0, 0x8F)])
        self.assertEqual(self.status["answer"], "busy with something else")
        talk.on()  # and one that doesn't say whether it's on is left alone, too
        self.clock[0] += 4
        talk.tick()
        self.assertNotIn((0, 0x04), said())
        talk.off()
        self.assertNotIn((0, 0x36), said())

    def test_it_only_switches_off_what_it_switched_on(self):
        for spoil in (bytes([0x0F, 0x82, 0x20, 0x00]), bytes([0x0F, 0x86, 0x20, 0x00]), bytes([0x0F, 0x36])):  # another input, or someone switched it off
            self.sent.clear()
            talk, said = self.tv("off")
            talk.on()
            self.clock[0] += 4
            talk.tick()  # fast asleep: no answer, but it said before that it was off
            self.assertIn((0, 0x04), said())
            self.clock[0] += 12
            talk.hear(bytes([0x04, 0x90, 0]))
            talk.hear(spoil)
            self.sent.clear()
            talk.off()
            self.assertEqual(said(), [])

    def test_a_tv_that_doesnt_wake(self):
        talk, said = self.tv("off")
        talk.on()
        talk.hear(bytes([0x04, 0x90, 1]))
        for _ in range(30):
            self.clock[0] += 1
            talk.tick()
            talk.hear(bytes([0x04, 0x90, 1]))
        self.assertEqual((self.status["answer"], self.status["woke"]), ("didn't wake", False))
        self.assertEqual(said().count((0, 0x04)), 4)  # and then it stops trying

    def test_the_shapes_the_kernel_expects(self):
        self.assertEqual((len(remote.log_addrs(1)), len(remote.pack(b"abc"))), (0x5C, 0x38))
        self.assertEqual(remote.unpack(remote.pack(b"\x4f\x82\x10\x00")), b"\x4f\x82\x10\x00")
        raw = remote.log_addrs(1)
        self.assertEqual((raw[6], raw[7], bytes(raw[16:24]), raw[31], raw[35], raw[39]), (5, 1, b"Fidelity", 4, 3, 0x10))

    def test_no_tv_is_not_a_problem(self):
        self.assertIn(remote.connected()[0], (None,) if not list(Path("/dev").glob("cec*")) else (None, 3, 4, 5, 6, 7))


if __name__ == "__main__":
    unittest.main()
