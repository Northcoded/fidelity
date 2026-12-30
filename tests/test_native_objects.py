"""Having 3D objects made: nothing is paid for twice, over the limit, or for records you had already."""
import io
import json
import sys
import tempfile
import types
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "native"))
import objects  # noqa: E402


def release(n, artist="Geese (2)", album=None):
    return {"instance_id": n, "basic_information": {"title": album or f"Album {n}", "artists": [{"name": artist, "join": ""}], "cover_image": ""}}


class World:
    """Discogs and Tripo, pretending."""

    def __init__(self):
        self.records, self.paid, self.status, self.answer = [release(1), release(2)], [], "success", None

    def fetch(self, address, headers=None, body=None, most=0, seconds=0):
        if address.startswith(objects.DISCOGS):
            return json.dumps({"pagination": {"pages": 1}, "releases": sorted(self.records, key=lambda r: -r["instance_id"])}).encode()
        assert "tsk_secret" not in address
        if address.endswith("/files"):
            return b'{"code": 0, "data": {"file_token": "file_1"}}'
        if address.endswith("/image-to-model"):
            self.paid.append(json.loads(body))
            if self.answer:
                raise self.answer
            return b'{"code": 0, "data": {"task_id": "t1"}}'
        if "/tasks/" in address:
            return json.dumps({"code": 0, "data": {"status": self.status, "credits_consumed": 30, "output": {"model_url": "https://cdn.tripo3d.ai/m.glb"}}}).encode()
        assert not (headers or {}).get("Authorization"), "keys only go to who they're for"
        return b"model"


class Objects(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        home, self.world, self.said = Path(folder.name), World(), []
        shape = types.SimpleNamespace(read_glb=lambda p: (), write=lambda path, *_: Path(path).write_bytes(b"FSHP"))
        for thing in (patch.object(objects, "STATE", home), patch.object(objects, "BOOK", home / "book.json"), patch.object(objects, "OBJECTS", home / "objects"), patch.object(objects, "WAIT", 0),
                      patch.object(objects, "fetch", self.world.fetch), patch.object(objects, "cover_of", lambda r: b""), patch.object(objects, "picture_for", lambda c: (b"cut", b"whole")),
                      patch.object(objects, "say", lambda **w: self.said.append(w)), patch.dict(sys.modules, {"object": shape})):  # fmt: skip
            thing.start()
            self.addCleanup(thing.stop)
        self.keys = {"name": "someone", "most": 2, "tripo": "tsk_secret", "discogs": "d"}

    def run_(self, pick=None):
        maker = objects.Maker(self.keys)
        maker.run(pick)
        return maker

    def test_new_records_only_and_up_to_the_limit(self):
        self.run_()
        self.assertEqual(self.world.paid, [])
        self.world.records += [release(3), release(4), release(5)]
        maker = self.run_()
        self.assertEqual(len(self.world.paid), 2)
        self.assertEqual([p.name for p in sorted(objects.OBJECTS.iterdir())], ["Geese - Album 3.shape", "Geese - Album 4.shape"])
        self.assertEqual(self.said[-1], {"waiting": 1, "most": 2})
        self.assertEqual(maker.book["credits"], 60)
        self.run_()
        self.assertEqual(len(self.world.paid), 2)
        with patch.object(objects.Maker, "month", "2099-01"):
            self.run_()
        self.assertEqual(len(self.world.paid), 3)

    def test_never_asks_twice_when_the_answer_is_lost(self):
        self.run_()
        self.world.records.append(release(3))
        self.world.answer = OSError("timed out")
        self.run_()
        self.world.answer = None
        maker = self.run_()
        self.assertEqual((len(self.world.paid), maker.left), (1, 1))
        self.assertIn("Look on Tripo", self.said[-1]["why"])

    def test_a_no_is_not_counted(self):
        self.run_()
        self.world.records += [release(3), release(4)]
        self.world.answer = objects.Refused("Tripo says: not enough credits")
        maker = self.run_()
        self.assertEqual((len(self.world.paid), maker.left), (1, 2))
        self.world.answer = None
        self.run_()
        self.assertEqual(len(list(objects.OBJECTS.iterdir())), 2)

    def test_goes_on_after_a_restart(self):
        self.run_()
        self.world.records.append(release(3))
        self.world.status = "running"
        with patch.object(objects.Maker, "collect", lambda self: False):
            self.run_()
        self.assertTrue(objects.Maker(self.keys).book["task"])
        self.world.status = "success"
        self.run_()
        self.assertEqual(len(self.world.paid), 1)
        self.assertEqual(self.said[-1]["made"], "Album 3")

    def test_unclear_covers_only_when_picked(self):
        self.run_()
        self.world.records.append(release(3))
        with patch.object(objects, "picture_for", lambda c: (None, b"whole")):
            self.run_()
            self.assertEqual(self.world.paid, [])
            self.run_({"artist": "Geese", "album": "Album 3", "cover": "", "picked": True})
        self.assertEqual(len(self.world.paid), 1)

    def test_names_cannot_leave_the_folder(self):
        self.assertEqual(objects.file_name({"artist": "../AC/DC", "album": "a\nb"}), "AC DC - a b.shape")

    def test_a_server_error_is_not_a_no(self):
        for code, kind in ((402, objects.Refused), (502, OSError)):
            with patch.object(objects.urllib.request, "urlopen", side_effect=urllib.error.HTTPError("https://x.y/", code, "", {}, io.BytesIO(b'{"message": "hm"}'))):
                with self.assertRaises(kind):
                    REAL(f"https://x.y/{code}")


REAL = objects.fetch
if __name__ == "__main__":
    unittest.main()
