"""Build private, data-only Feedback profiles from a MilkDrop ZIP."""
import argparse
import hashlib
import json
import math
import re
import zipfile
from pathlib import Path


def profile(path, source):
    fields = {}
    for line in source.splitlines():
        key, _, value = line.partition("=")
        fields[key.strip().lower()] = value.strip()

    def number(key, default):
        value = float(fields.get(key, default))
        if not math.isfinite(value):
            raise ValueError(key)
        return value

    if not {"fdecay", "nwavemode"} <= fields.keys():
        raise ValueError("missing MilkDrop settings")
    mode = int(number("nwavemode", 0))
    if not 0 <= mode <= 7:
        raise ValueError("unknown wave mode")
    # MilkDrop's per-frame controls projected onto a 30 Hz feedback loop.
    def limit(value, low, high):
        return round(max(low, min(high, value)), 5)

    return dict(id=hashlib.sha256(path.encode()).hexdigest()[:16],
                name=Path(path).stem[:32], mode=[1, 3, 9, 2, 0, 5, 4, 8][mode],
                zoom=limit(30 * math.log(max(.01, number("zoom", 1))), -.8, .8),
                turn=limit(30 * number("rot", 0), -1, 1),
                decay=limit(-30 * math.log(max(.01, number("fdecay", .98))), .6, 6),
                scale=limit(number("fwavescale", 1), .25, 2))


def build(archive, output, candidates=0):
    output.mkdir(parents=True, exist_ok=True)
    catalog, simple = {}, []
    with zipfile.ZipFile(archive) as pack:
        files = [f for f in pack.infolist() if f.filename.lower().endswith(".milk")]
        if len(files) > 30000 or sum(f.file_size for f in files) > 512_000_000:
            raise ValueError("split this archive into smaller packs")
        for entry in files:
            path = entry.filename
            if entry.file_size > 1_000_000 or path in catalog:
                raise ValueError("oversize or duplicate preset")
            source = pack.read(entry).decode("cp1252", "replace")
            try:
                look = profile(path, source)
            except ValueError as problem:
                catalog[path] = dict(route="unsupported", reason=str(problem))
                continue
            custom = re.search(r"(?im)^(warp|comp)_\d+\s*=", source)
            extra = re.search(r"(?im)^(per_pixel_\d+|(?:wavecode|shapecode)_\d+_enabled)\s*=\s*[^0\s]", source)
            route = "shader" if custom else "acid" if extra else "feedback"
            catalog[path] = dict(route=route, approximation=look)
            if not custom and candidates:
                simple.append((len(source), path, source))
    (output / "catalog.json").write_text(json.dumps(catalog, indent=1))
    selected = {}
    for row in catalog.values():
        if row["route"] == "feedback":
            p = row["approximation"]
            selected.setdefault((p["mode"], p["zoom"], p["turn"], p["decay"], p["scale"]), p)
    (output / "feedback.json").write_text(json.dumps(list(selected.values())[:16]))
    if candidates:
        with (output / "candidates.jsonl").open("w") as stream:
            for _, path, source in sorted(simple)[:candidates]:
                print(json.dumps([path, source]), file=stream)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive")
    parser.add_argument("output", type=Path)
    parser.add_argument("--candidates", type=int, default=0)
    build(**vars(parser.parse_args()))
