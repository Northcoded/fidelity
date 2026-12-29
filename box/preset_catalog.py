"""Analyze a private preset pack without executing shaders. Join observed performance separately."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import sys
import tempfile
import os
from contextlib import closing

try:
    from . import projectm, gpu_profile
    from .projectm_recovery import Recovery
except ImportError:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    from box import projectm, gpu_profile
    from box.projectm_recovery import Recovery

CATALOG = "projectm-catalog.sqlite3"
TEXTURES = re.compile(r"\bsampler_([\w-]+)", re.I)
BUILTINS = {"main", "fc_main", "fw_main", "pc_main", "pw_main", "blur1", "blur2", "blur3",
            "noise_lq", "noise_mq", "noise_hq", "noisevol_lq", "noisevol_hq"}


def analyze(name, group, text):
    lower = text.lower()
    textures = sorted({s.lower() for s in TEXTURES.findall(text)} - BUILTINS)[:96]
    shader = bool(re.search(r"^(?:warp|comp)_\d+\s*=", text, re.M|re.I))
    equations = len(re.findall(r"^(?:per_frame|per_pixel|wave_\d+_per_point|shape_\d+_per_frame)_", text, re.M|re.I))
    # Labels describe structure, not the actual color/motion of a rendered image.
    labels = []
    if shader: labels.append("custom shader")
    if re.search(r"^shapecode_\d+_enabled\s*=\s*1", lower, re.M): labels.append("custom shapes")
    if re.search(r"^wavecode_\d+_enabled\s*=\s*1", lower, re.M): labels.append("custom waveform")
    if textures: labels.append("texture references")
    if re.search(r"^per_pixel_", lower, re.M): labels.append("per-pixel equations")
    if not labels: labels.append("classic")
    score = int(shader)*3 + min(3,equations//20) + min(3,len(textures))
    return {"key":hashlib.sha256(text.encode()).hexdigest(),"name":name,"group":group,
            "labels":labels,"textures":textures,"equations":equations,
            "estimated_complexity":"high" if score>=5 else "medium" if score>=2 else "low"}


def scan(state):
    """Atomic database replacement, bounded memory. Old report stays available while scanning."""
    state = Path(state); state.mkdir(parents=True, exist_ok=True)
    pack = projectm.Pack(state); catalog = pack.catalog()
    if not pack.entries: raise RuntimeError(catalog.get("error","No presets in projectm.zip"))
    fd, name = tempfile.mkstemp(dir=state,prefix="catalog-",suffix=".sqlite3")
    os.close(fd)
    temporary=Path(name)
    try:
        with closing(sqlite3.connect(temporary)) as db, db:
            db.execute("CREATE TABLE presets (idx INTEGER PRIMARY KEY, key TEXT, data TEXT)")
            db.execute("CREATE INDEX preset_hash ON presets(key)")
            db.execute("CREATE TABLE pack (size INTEGER, mtime INTEGER)")
            stat=pack.path.stat();db.execute("INSERT INTO pack VALUES (?,?)",(stat.st_size,stat.st_mtime_ns))
            index=0
            for group,count in catalog["groups"]:
                for _ in range(count):
                    entry=pack.read(index)
                    if entry:
                        row=analyze(entry[0],group,entry[1])
                        db.execute("INSERT INTO presets VALUES (?,?,?)",(index,row["key"],json.dumps(row)))
                    index+=1
                print(f"Scanned {index}/{len(pack.entries)}",file=sys.stderr,flush=True)
        os.replace(temporary,state/CATALOG)
    finally:
        temporary.unlink(missing_ok=True)
        if pack.archive:pack.archive.close()


def entries(state):
    state=Path(state)
    if not (state/CATALOG).is_file():return
    perf={}
    for row in gpu_profile.report(state):
        perf.setdefault(row["key"],[]).append(row)
    suspects=Recovery(state).status().get("suspects",{})
    with closing(sqlite3.connect(state/CATALOG)) as db:
        for index,data in db.execute("SELECT idx,data FROM presets ORDER BY idx"):
            row=json.loads(data); measurements=perf.get(row["key"],[])
            # Do not predict FPS from static analysis; don't cross-compare resolutions.
            row.update(index=index,stability="quarantined" if row["key"] in suspects else
                       "observed" if measurements else "untested", measurements=[
                           {"engine":m["engine"],"height":m["height"],"fps":m["latest"].get("fps"),
                            "frame_p95":m["latest"].get("frame_p95"),"samples":m["samples"],
                            "performance":("smooth" if m["latest"]["fps"]>=27 else "slow")
                            if m["latest"].get("fps") is not None else "unknown"} for m in measurements])
            yield row


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--state",type=Path,required=True)
    p.add_argument("--scan",action="store_true");p.add_argument("--json",action="store_true")
    args=p.parse_args()
    if args.scan:
        try:os.nice(10)
        except OSError:pass
        scan(args.state)
    if not (args.state/CATALOG).is_file():p.exit(2,"Run fidelity presets --scan to build the catalog.\n")
    try:
        with closing(sqlite3.connect(args.state/CATALOG)) as db:
            signature=db.execute("SELECT size,mtime FROM pack").fetchone()
        stat=(args.state/"projectm.zip").stat()
        if signature!=(stat.st_size,stat.st_mtime_ns):p.exit(2,"Pack changed; run fidelity presets --scan again.\n")
    except (OSError,sqlite3.Error):p.exit(2,"Pack/catalog unavailable; run fidelity presets --scan again.\n")
    if args.json:
        print("[")
        for i,row in enumerate(entries(args.state)):
            print(("," if i else "")+json.dumps(row))
        print("]")
    else:
        from collections import Counter
        costs=Counter();stability=Counter();labels=Counter()
        for row in entries(args.state):
            costs[row["estimated_complexity"]]+=1;stability[row["stability"]]+=1;labels.update(row["labels"])
        print("Estimated complexity:",dict(costs))
        print("Evidence:",dict(stability))
        print("Structural labels:",dict(labels))
        print("Use --json for individual presets and real measurements.")


if __name__=="__main__":main()
