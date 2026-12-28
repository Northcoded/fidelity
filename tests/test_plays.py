import tempfile
import unittest
from box.plays import ListeningLibrary, required, track_key


class Plays(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.now = 1000000
        self.lib = ListeningLibrary(self.folder.name, lambda: self.now)
        self.song = {"artist": "Björk", "title": "Song", "provider_id": "123", "album": "Record", "offset": 15}

    def event(self, **changes):
        return dict({"id": "occurrence_0001", "song": self.song, "first_at": self.now-65,
                     "anchor": self.now-80, "heard": 60, "duration": 120, "album": "Record", "album_id": "A"}, **changes)

    def test_cache_survives_restart_without_old_offset(self):
        self.lib.remember(self.song)
        restart = ListeningLibrary(self.folder.name, lambda: self.now)
        found, known = restart.enrich({"provider_id": "123", "artist": "Björk", "title": "Song", "offset": 2})
        self.assertTrue(known)
        self.assertEqual((found["album"], found["offset"]), ("Record", 2))
        self.assertEqual(restart.report()["cached_tracks"], 1)
        self.assertEqual(restart.report()["total"], 0)

    def test_dedup_then_real_replay(self):
        event = self.event()
        self.assertFalse(self.lib.record(event)["duplicate"])
        self.assertTrue(self.lib.record(event)["duplicate"])
        self.now += 15
        self.assertTrue(self.lib.record(self.event(id="occurrence_0002", anchor=event["anchor"]+4))["duplicate"])
        self.now += 120
        self.assertFalse(self.lib.record(self.event(id="occurrence_0003"))["duplicate"])
        report = self.lib.report()
        self.assertEqual(report["total"], 2)
        self.assertEqual(report["tracks"][0]["plays"], 2)
        self.assertEqual(report["albums"][0]["album"], "Record")

    def test_no_offset_overlap_is_deduplicated(self):
        self.lib.record(self.event(anchor=None))
        self.now += 5
        self.assertTrue(self.lib.record(self.event(id="occurrence_0002", anchor=None))["duplicate"])

    def test_unqualified_invalid_and_unknown_duration(self):
        for change in ({"heard":59}, {"duration":None}, {"heard":99,"first_at":self.now-2},
                       {"song":{"title":"Song"}}, {"id":"short"}):
            with self.assertRaises(ValueError):
                self.lib.record(self.event(**change))
        self.assertEqual(required(None),240)
        self.assertEqual(required(600),240)
        self.assertFalse(self.lib.record(self.event(duration=None,heard=240,first_at=self.now-250))["duplicate"])

    def test_unicode_titles_not_collapsed_and_recording_ids_distinct(self):
        self.assertNotEqual(track_key({"artist":"椎名林檎","title":"東京"}),track_key({"artist":"椎名林檎","title":"大阪"}))
        self.assertNotEqual(track_key(self.song), track_key(dict(self.song, provider_id="456")))
