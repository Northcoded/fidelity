#!/usr/bin/env python3
"""Has a 3D object made of what's on a record's cover: for records you add on Discogs, and for any you pick.

  fidelity objects setup <your Discogs name> [most a month]    asks for your two keys, and remembers which records you have now
  fidelity objects                                              how it stands

app.py runs the rest: "run" looks for new records and has them made, "run --pick" adds one. Tripo makes them, and is paid
for each. So it never goes over the most a month, writes down that it's asking before it asks, and never asks twice for the
same one by itself. The cover of a record is sent to Tripo, and its name to Apple to find that cover. Nothing else is.
"""
import fcntl
import getpass
import hashlib
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from follow import plain  # noqa: E402

STATE = Path(os.environ.get("FIDELITY_STATE", Path.home() / ".local/share/fidelity/state"))
COVERS = Path(os.environ.get("FIDELITY_COVERS", Path.home() / "fidelity-covers"))
OBJECTS = Path(os.environ.get("FIDELITY_OBJECTS", Path.home() / "fidelity-objects"))
KEYS, BOOK = STATE / "native-objects-keys.json", STATE / "native-objects.json"
TRIPO, DISCOGS, APPLE = "https://openapi.tripo3d.ai/v3", "https://api.discogs.com", "https://itunes.apple.com"
AGENT = "Fidelity/1.0 +https://github.com/Northcoded/fidelity"
MODEL = "v3.1-20260211"
WAIT = 5
# U2-Net, small, by Xuebin Qin and others, under the Apache 2.0 licence: it finds what a picture is of. 5 MB, on the Pi itself.
FINDER = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx"
FINDER_SHA = "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8"


class Refused(Exception):
    """The other side answered, and the answer was no: nothing was made or paid for."""


def say(**what):
    print(json.dumps(what), flush=True)


def load(path, usual):
    try:
        return {**usual, **json.loads(path.read_text())}
    except (OSError, ValueError):
        return dict(usual)


def save(path, what):
    path.parent.mkdir(parents=True, exist_ok=True)
    fresh = path.with_suffix(".new")
    fresh.unlink(missing_ok=True)
    with os.fdopen(os.open(fresh, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
        json.dump(what, f, indent=1)
        f.flush()
        os.fsync(f.fileno())
    fresh.replace(path)


def fetch(address, headers=None, body=None, most=8 << 20, seconds=30):
    try:
        with urllib.request.urlopen(urllib.request.Request(address, data=body, headers={"User-Agent": AGENT, **(headers or {})}), timeout=seconds) as reply:
            data = reply.read(most + 1)
    except urllib.error.HTTPError as problem:
        try:
            answer = json.loads(problem.read(1 << 16))
            why = answer.get("message") or answer.get("error")
        except (ValueError, AttributeError):
            why = None
        kind = Refused if 400 <= problem.code < 500 and problem.code != 408 else OSError  # after a 5xx nobody knows
        raise kind(f"{urllib.parse.urlsplit(address).hostname} says: {why or problem.code}") from None
    if len(data) > most:
        raise OSError("That's bigger than it should be")
    return data


def file_name(record):
    clean = lambda s: re.sub(r'[/\\:*?"<>|\x00-\x1f]', " ", s).strip(" .")[:90]  # noqa: E731
    return f"{clean(record['artist'])} - {clean(record['album'])}.shape"


def key_of(record):
    return plain(record["artist"]) + " - " + plain(record["album"])


def made(record):
    for file in OBJECTS.glob("*.shape"):
        artist, _, album = file.stem.partition(" - ")
        if plain(artist) + " - " + plain(album) == key_of(record):
            return file


# ---------- Discogs

def collection(keys, seen=()):
    """Everything in it, newest first; or, with `seen`, only as far back as there is something new."""
    found, page = [], 1
    while True:
        query = urllib.parse.urlencode({"sort": "added", "sort_order": "desc", "per_page": 100, "page": page})
        answer = json.loads(fetch(f"{DISCOGS}/users/{urllib.parse.quote(keys['name'], safe='')}/collection/folders/0/releases?{query}", {"Authorization": f"Discogs token={keys['discogs']}"}))
        rows = answer.get("releases") or []
        fresh = [r for r in rows if r["instance_id"] not in seen]
        for r in fresh:
            about = r["basic_information"]
            artist = " ".join(a["name"] if not a.get("join") else f"{a['name']} {a['join']}" for a in about["artists"])
            found.append({"instance": r["instance_id"], "artist": re.sub(r"\s\(\d+\)", "", artist), "album": about["title"], "picture": about.get("cover_image") or ""})
        if page >= answer["pagination"]["pages"] or not rows or (seen and not fresh):
            return found
        page += 1
        time.sleep(1.1)  # they allow 60 a minute


# ---------- the cover

def cover_of(record):
    """Yours, or else Apple's, or else the photo on Discogs."""
    given = record.get("cover")
    if given and Path(given).is_file():
        return Path(given).read_bytes()
    for file in sorted(COVERS.glob("*")) if COVERS.is_dir() else []:
        artist, _, album = file.stem.partition(" - ")
        if file.suffix.lower() in (".jpg", ".jpeg", ".png") and plain(artist) + " - " + plain(album) == key_of(record):
            return file.read_bytes()
    busy = None
    for country in ("US", "CA"):  # they don't have all the same ones
        query = urllib.parse.urlencode({"term": f"{record['artist']} {record['album']}", "entity": "album", "limit": 25, "country": country})
        try:
            found = json.loads(fetch(f"{APPLE}/search?{query}"))["results"]
        except (Refused, OSError, ValueError, KeyError) as problem:  # 403 is how it says that it's busy
            busy = problem
            continue
        for r in found:
            if plain(r.get("collectionName", "")) == plain(record["album"]) and plain(r.get("artistName", "")) == plain(record["artist"]):
                address = re.sub(r"/\d+x\d+(bb|cc)", r"/1400x1400\1", r.get("artworkUrl100", ""))
                if (urllib.parse.urlsplit(address).hostname or "").endswith(".mzstatic.com"):
                    return fetch(address)
    if (urllib.parse.urlsplit(record.get("picture") or "").hostname or "").endswith(".discogs.com"):
        return fetch(record["picture"])
    if busy:
        raise OSError(f"Couldn't look for its cover just now: {busy}")
    raise Refused("Couldn't find its cover")


def subject(mask):
    """Where on a cover its subject is, with some room around it: (left, top, side), or None if nothing clearly is."""
    import numpy as np

    on = mask > 0.5
    ys, xs = np.nonzero(on)
    if not 0.015 < on.mean() < 0.75 or on.sum() < 0.6 * (mask > 0.1).sum():
        return None  # a speck, all of it, or not sure
    n = len(mask)
    side = min(1.0, (max(np.ptp(ys), np.ptp(xs)) + 1) / n * 1.3)
    left, top = (min(max((v.min() + v.max() + 1) / 2 / n - side / 2, 0), 1 - side) for v in (xs, ys))
    return float(left), float(top), float(side)


def picture_for(cover):
    """What Tripo gets to see: the subject, or None if there isn't a clear one; and the whole cover."""
    import numpy as np
    import onnxruntime
    from PIL import Image

    network = STATE / "native-depth/u2netp.onnx"
    if not network.exists():
        data = fetch(FINDER, most=6 << 20, seconds=60)
        if hashlib.sha256(data).hexdigest() != FINDER_SHA:
            raise OSError("The network that finds the subject didn't arrive in one piece")
        part = network.with_suffix(".part")
        part.write_bytes(data)
        part.replace(network)
    whole = Image.open(io.BytesIO(cover)).convert("RGB")
    side = min(whole.size)
    left, top = (whole.width - side) // 2, (whole.height - side) // 2
    whole = whole.crop((left, top, left + side, top + side))
    x = np.asarray(whole.resize((320, 320), Image.LANCZOS), np.float32)
    x = (x / max(1, x.max()) - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 2
    finder = onnxruntime.InferenceSession(str(network), options, providers=["CPUExecutionProvider"])
    box = subject(finder.run(None, {finder.get_inputs()[0].name: x.transpose(2, 0, 1)[None].astype(np.float32)})[0][0, 0])

    def packed(image):
        out = io.BytesIO()
        image.resize((1024, 1024), Image.LANCZOS).save(out, "JPEG", quality=94)
        return out.getvalue()
    return box and packed(whole.crop([round(v * side) for v in (box[0], box[1], box[0] + box[2], box[1] + box[2])])), packed(whole)


# ---------- Tripo

def tripo(keys, path, body=None, kind="application/json"):
    data = body if body is None or isinstance(body, bytes) else json.dumps(body).encode()
    answer = json.loads(fetch(TRIPO + path, {"Authorization": f"Bearer {keys['tripo']}", **({"Content-Type": kind} if data else {})}, data, seconds=60))
    if answer.get("code"):
        raise Refused(f"Tripo says: {answer.get('message') or answer['code']}")
    return answer["data"]


def upload(keys, picture):
    edge = uuid.uuid4().hex
    body = f'--{edge}\r\nContent-Disposition: form-data; name="file"; filename="cover.jpg"\r\nContent-Type: image/jpeg\r\n\r\n'.encode() + picture + f"\r\n--{edge}--\r\n".encode()
    return tripo(keys, "/files", body, f"multipart/form-data; boundary={edge}")["file_token"]


class Maker:
    def __init__(self, keys):
        self.keys = keys
        self.book = load(BOOK, {"seen": None, "queue": [], "months": {}, "task": None, "failed": {}, "credits": 0})

    def save(self):
        save(BOOK, self.book)

    @property
    def month(self):
        return time.strftime("%Y-%m")

    @property
    def left(self):
        return max(0, self.keys["most"] - self.book["months"].get(self.month, 0))

    def count(self, by):
        self.book["months"] = {self.month: self.book["months"].get(self.month, 0) + by}

    def look(self):
        """Puts new records in the queue. The first time, everything there is counts as old."""
        first = self.book["seen"] is None
        found = collection(self.keys, () if first else set(self.book["seen"]))
        self.book["seen"] = [*(self.book["seen"] or []), *(r["instance"] for r in found)]
        if not first:
            for r in reversed(found):
                self.add({k: r[k] for k in ("artist", "album", "picture")})
        self.save()

    def add(self, record):
        if not made(record) and all(key_of(q) != key_of(record) for q in self.book["queue"]) and not (self.book["task"] and key_of(self.book["task"]) == key_of(record)):
            self.book["queue"].insert(0, record) if record.get("picked") else self.book["queue"].append(record)

    def fail(self, record, why):
        self.book["failed"][key_of(record)] = why
        self.save()
        say(failed=record["album"], artist=record["artist"], why=why)

    def send(self, record):
        """Asks for one. Whatever happens in here, it's never asked for twice."""
        cut, whole = picture_for(cover_of(record))
        if not cut and not record.get("picked"):
            return self.fail(record, "Nothing on the cover clearly stands out. You can still pick it yourself.")
        token = upload(self.keys, cut or whole)
        self.count(1)
        self.book["failed"][key_of(record)] = "It was asked for, but the answer never came. Look on Tripo before asking again."
        self.save()  # before asking: if the power goes now, it counts as paid
        try:
            task = tripo(self.keys, "/generation/image-to-model", {"input": token, "model": MODEL, "texture": True, "pbr": False, "face_limit": 150000})
        except Refused:
            self.count(-1)
            raise
        self.book["failed"].pop(key_of(record), None)
        self.book["task"] = {"id": task["task_id"], "artist": record["artist"], "album": record["album"]}
        self.save()

    def collect(self, patience=900):
        task, until = self.book["task"], time.monotonic() + patience
        while True:
            now = tripo(self.keys, "/tasks/" + urllib.parse.quote(task["id"], safe=""))
            if now["status"] not in ("queued", "running"):
                break
            if time.monotonic() > until:
                return False  # next time, then
            time.sleep(WAIT)
        if now["status"] != "success":
            self.book["task"] = None
            self.fail(task, f"Tripo couldn't make it ({now['status']})")
            return True
        address = (now.get("output") or {}).get("model_url")
        host = urllib.parse.urlsplit(address or "")
        if host.scheme != "https" or not (host.hostname or "").endswith((".tripo3d.com", ".tripo3d.ai", ".amazonaws.com")):
            self.book["task"] = None
            self.fail(task, "Tripo made it, but it can't be fetched any more")
            return True
        import object as shape

        OBJECTS.mkdir(parents=True, exist_ok=True)
        model = STATE / "native-object.glb"
        try:
            model.write_bytes(fetch(address, most=200 << 20, seconds=120))
            shape.write(OBJECTS / file_name(task), *shape.read_glb(model))
        except (ValueError, KeyError, IndexError) as problem:
            self.book["task"] = None
            self.fail(task, f"The model couldn't be read: {problem}")
            return True
        finally:
            model.unlink(missing_ok=True)
        self.book["task"] = None
        self.book["credits"] += now.get("credits_consumed") or 0
        self.save()
        say(made=task["album"], artist=task["artist"], file=str(OBJECTS / file_name(task)), credits=now.get("credits_consumed"), left=self.left)
        return True

    def run(self, pick=None):
        if pick:
            self.book["failed"].pop(key_of(pick), None)
            self.add(pick)
            self.save()
        else:
            try:
                self.look()
            except (Refused, OSError, ValueError, KeyError) as problem:
                say(problem=str(problem))
        while True:
            if self.book["task"] and not self.collect():
                return
            if not self.book["queue"]:
                return
            if not self.left:
                return say(waiting=len(self.book["queue"]), most=self.keys["most"])
            record = self.book["queue"].pop(0)
            if made(record):
                continue
            say(making=record["album"], artist=record["artist"])
            try:
                self.send(record)
            except (Refused, ValueError) as problem:
                if any(word in str(problem).lower() for word in ("credit", "balance", "key", "authenti")):
                    self.book["failed"].pop(key_of(record), None)
                    self.book["queue"].insert(0, record)  # it keeps its place until you've sorted that out
                    self.save()
                    return say(problem=str(problem))
                self.fail(record, str(problem))
            except OSError as problem:
                if key_of(record) in self.book["failed"]:
                    return self.fail(record, self.book["failed"][key_of(record)])
                self.book["queue"].insert(0, record)  # it wasn't asked for yet
                self.save()
                return say(problem=str(problem))


def setup(name, most):
    print("Both keys stay on this Pi, in a file only you can read. What you type doesn't show.\n")
    print("1. Tripo. Make a key at https://developers.tripo3d.ai and buy some credits there: your Tripo Studio plan's don't count.")
    keys = {"name": name, "most": most, "tripo": getpass.getpass("   Key (tsk_...): ").strip()}
    print(f"   It works. {tripo(keys, '/account/balance')['balance']:g} credits.\n")
    print("2. Discogs. Press Generate new token at https://www.discogs.com/settings/developers")
    keys["discogs"] = getpass.getpass("   Token: ").strip()
    maker = Maker(keys)
    maker.book["seen"] = None
    maker.look()
    save(KEYS, keys)
    print(f"   It works. You have {len(maker.book['seen'])} records there now. From here on, new ones get an object: {most} a month at the most.")
    print("\nFor an older one: play it, and choose Make 3D object in the menu.")


def main():
    if sys.argv[1:2] == ["setup"]:
        if len(sys.argv) < 3:
            sys.exit("Say your Discogs name:  fidelity objects setup <name> [most a month]")
        STATE.mkdir(parents=True, exist_ok=True)
        with (STATE / "native-objects.lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                return setup(sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 5)
            except (Refused, OSError) as problem:
                sys.exit(f"   {problem}\nNothing was saved. Run it again when that's sorted out.")
    keys = load(KEYS, {})
    if not keys:
        sys.exit("Not set up yet:  fidelity objects setup <your Discogs name> [most a month]")
    if sys.argv[1:2] == ["run"]:
        os.nice(15)
        with (STATE / "native-objects.lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)  # one at a time, whoever asks
            _, _, *pick = sys.argv
            return Maker(keys).run({"artist": pick[1], "album": pick[2], "cover": pick[3], "picked": True} if pick else None)
    maker = Maker(keys)
    print(f"{maker.left} of {keys['most']} left this month. {maker.book['credits']:g} Tripo credits used so far. {len(list(OBJECTS.glob('*.shape')))} objects.")
    for record in maker.book["queue"]:
        print(f"Waiting: {record['artist']} - {record['album']}")
    for name, why in maker.book["failed"].items():
        print(f"Not made: {name}. {why}")


if __name__ == "__main__":
    main()
