"""Fetch the optional Koel projectM runtime only on first use."""
import hashlib
import io
import os
import tarfile
import tempfile
import threading
import urllib.request
import zipfile
from pathlib import Path

URL = "https://registry.npmjs.org/@koel-project/projectm-wasm/-/projectm-wasm-1.0.0.tgz"
SHA = "5a11b66d8d7d98b4bd93656a79bccb6c911078dbaeae78d658bb4d538a6aa6fa"
FILES = {
    "koel_projectm.js": ("package/dist/koel_projectm.js", "text/javascript"),
    "koel_projectm.wasm": ("package/dist/koel_projectm.wasm", "application/wasm"),
    "LICENSE": ("package/LICENSE", "text/plain"),
}
_lock = threading.Lock()


def runtime(state, name):
    member, mime = FILES[name]
    cache = state / "projectm-1.0.0.tgz"
    with _lock:
        data = cache.read_bytes() if cache.is_file() else b""
        if hashlib.sha256(data).hexdigest() != SHA:
            with urllib.request.urlopen(URL, timeout=10) as response:
                data = response.read(500000)
            if hashlib.sha256(data).hexdigest() != SHA:
                raise OSError("Invalid projectM archive")
            with tempfile.NamedTemporaryFile(dir=state, delete=False) as temp:
                temp.write(data)
            os.replace(temp.name, cache)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        return archive.extractfile(member).read(), mime


def presets(state):
    result = []
    for path in sorted((state / "projectm").glob("*.milk")):
        if len(result) == 32:
            break
        if path.is_symlink() or not path.is_file():
            continue
        try:
            with path.open("rb") as stream:
                data = stream.read(65537)
            if len(data) <= 65536 and b"[preset00]" in data.lower():
                result.append([path.stem, data.decode("cp1252", "replace")])
        except OSError:
            continue
    return result


class Pack:
    """Index once per server, read only the requested .milk member. Never extract."""

    def __init__(self, state):
        self.path = state / "projectm.zip"
        self.archive = None
        self.groups = {}
        self.entries = []
        self.lock = threading.Lock()

    def catalog(self):
        with self.lock:
            if self.archive is None and self.path.is_file():
                try:
                    archive = zipfile.ZipFile(self.path)
                except (OSError, zipfile.BadZipFile):
                    return {"error": "Cannot open projectm.zip"}
                groups = {}
                total = 0
                for item in archive.infolist():
                    if not item.filename.lower().endswith(".milk") or not 0 < item.file_size <= 512000:
                        continue
                    path = Path(item.filename)
                    category = path.parts[1] if len(path.parts) >= 3 else "Other"
                    groups.setdefault(category, []).append(item)
                    total += 1
                    if total >= 20000:
                        break
                # Keep fades to black away from the first selection.
                for name in sorted(groups, key=lambda s: (s.startswith("!"), s.casefold())):
                    self.groups[name] = len(groups[name])
                    self.entries.extend(groups[name])
                self.archive = archive
            return {"groups": list(self.groups.items())}

    def read(self, number):
        if self.archive is None:
            self.catalog()  # the server was restarted while the page stayed open
        if not 0 <= number < len(self.entries):
            return None
        item = self.entries[number]
        try:
            data = self.archive.read(item)
        except (OSError, RuntimeError, zipfile.BadZipFile):
            return None
        if b"[preset00]" not in data.lower():
            return None
        return [Path(item.filename).stem, data.decode("cp1252", "replace")]
