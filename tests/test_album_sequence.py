"""Album identification uses the order of confirmed songs, not membership alone."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from box.albums import Library, sequence_fit  # noqa: E402


def song(title, artist="Us"):
    return {"title": title, "artist": artist, "album_id": "", "seconds": 180}


def album(name, *tracks):
    return {"id": name, "album": name, "artist": "Us", "tracks": [song(t) for t in tracks],
            "year": "2000", "cover": None, "picture": ""}


class AlbumSequence(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.library = Library(Path(home.name), lambda: [])

    def test_order_and_adjacency(self):
        heard = [song("One"), song("Two"), song("Three")]
        self.assertEqual(sequence_fit(album("Hits", "One", "Two", "Three"), heard), (3, 2, 0))
        self.assertEqual(sequence_fit(album("Original", "One", "Three", "Two"), heard), (0, 0, 0))
        self.assertEqual(sequence_fit(album("Expanded", "One", "Bonus", "Two", "Three"), heard), (3, 1, -1))

    def test_unrelated_previous_record_does_not_poison_the_next_record(self):
        heard = [song("Unrelated"), song("One"), song("Two")]
        self.assertEqual(sequence_fit(album("Hits", "One", "Two", "Three"), heard), (2, 1, 0))

    def test_cached_compilation_beats_a_cached_original(self):
        hits = album("Hits", "One", "Two", "Three")
        self.library.played = [album("Original", "One", "Three", "Two"), hits]
        with patch.object(self.library, "look_up", side_effect=AssertionError("already known")):
            selected, _ = self.library.record_with(song("Two"), [song("One")])
        self.assertEqual(selected["id"], "Hits")

    def test_catalogue_compilation_beats_membership_in_the_wrong_order(self):
        original = album("Original", "One", "Three", "Two")
        best = album("Greatest Hits", "One", "Two", "Three")
        with patch.object(self.library, "candidates", return_value=[original, best]), patch.object(self.library, "open", side_effect=lambda a, *_args, **_kw: a):
            selected, _ = self.library.find_with(song("Three"), [song("One"), song("Two")])
        self.assertEqual(selected["id"], "Greatest Hits")

    def test_empty_remembered_release_can_load_its_tracklist(self):
        empty = {**album("Hits"), "picks": [["us", "one"]]}
        filled = album("Hits", "One", "Two")
        self.library.played = [empty]
        with patch.object(self.library, "look_up", return_value=(filled, [])) as lookup:
            result, _ = self.library.album_for(song("One"))
        lookup.assert_called_once()
        self.assertEqual(len(result["tracks"]), 2)


if __name__ == "__main__":
    unittest.main()
