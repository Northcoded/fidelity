"""Local-only, single-request benchmark handoff between CLI and browser."""
import json
from pathlib import Path
import re
import tempfile
import os

REQUEST = "projectm-bench-request.json"
RESULT = "projectm-bench-result.json"


def read(path):
    try:
        data = Path(path).read_text()
        return json.loads(data)
    except (OSError, ValueError):
        return {}


def write(path, data):
    path = Path(path)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as f:
        try:
            json.dump(data, f)
            f.flush()
            os.replace(f.name, path)
        finally:
            Path(f.name).unlink(missing_ok=True)


def request(state, token):
    if not isinstance(token, str) or not re.fullmatch("[a-f0-9]{32}", token):
        return None
    data = read(Path(state) / REQUEST)
    return data if isinstance(data, dict) and data.get("token") == token else None


def accept(state, data):
    config = request(state, data.get("token"))
    result = data.get("result")
    if not config or not isinstance(result, dict):
        return False
    if "error" not in result:
        if result.get("engine") != config["engine"] or result.get("width") != config["width"] or result.get("height") != config["height"]:
            return False
    write(Path(state)/RESULT, {"token":config["token"], "result":result})
    return True
