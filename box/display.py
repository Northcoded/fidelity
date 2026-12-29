"""KMS and Wayland output diagnostics. Never force a mode or change boot settings."""
import json
from pathlib import Path
import os
import shutil
import subprocess


def read(path):
    try:
        return path.read_text().strip()
    except OSError:
        return ""


def connectors(root=Path("/sys/class/drm")):
    rows = []
    for path in sorted(root.glob("card*-HDMI-A-*")):
        if not (path / "status").exists():
            continue
        try:
            edid = len((path / "edid").read_bytes())
        except OSError:
            edid = 0
        rows.append({"connector": path.name, "status": read(path / "status"),
                     "enabled": read(path / "enabled"), "edid_bytes": edid,
                     "modes": read(path / "modes").splitlines()[:12]})
    return rows


def session_env():
    env = os.environ.copy()
    try:
        reply = subprocess.run(["systemctl", "--user", "show-environment"], capture_output=True,
                               text=True, timeout=3, check=True)
        for line in reply.stdout.splitlines():
            key, _, value = line.partition("=")
            if key in ("WAYLAND_DISPLAY", "DISPLAY", "XDG_RUNTIME_DIR", "XAUTHORITY"):
                env.setdefault(key, value)
    except (OSError, subprocess.SubprocessError):
        pass
    return env


def wake(rows=None, env=None):
    """Enable only a single physically connected, EDID-readable, disabled output.
    A disconnected/EDID-less display must be repaired at the KMS/TV level.
    Don't cycle a working output or override the user's resolution.
    """
    rows = connectors() if rows is None else rows
    good = [r for r in rows if r["status"] == "connected" and r["edid_bytes"] >= 128 and r["modes"]]
    if len(good) != 1:
        return {"action": "none", "reason": "Need one connected HDMI output with readable EDID and modes"}
    env = session_env() if env is None else env
    tool = shutil.which("wlr-randr")
    if not tool or not env.get("WAYLAND_DISPLAY"):
        return {"action": "none", "reason": "Wayland output manager unavailable"}
    name = good[0]["connector"].split("-", 1)[1]
    try:
        session = subprocess.run([tool, "--json"], capture_output=True, text=True,
                                 env=env, timeout=4, check=True)
        outputs = json.loads(session.stdout)
        output = next((r for r in outputs if r.get("name") == name), None)
        if not output or output.get("enabled") is not False:
            return {"action": "none", "reason": "Output already enabled or not exposed by compositor"}
        subprocess.run([tool, "--output", name, "--on"], capture_output=True, text=True,
                       env=env, timeout=4, check=True)
        return {"action": "enabled", "output": name}
    except (OSError, ValueError, TypeError, AttributeError, subprocess.SubprocessError):
        return {"action": "none", "reason": "Output manager did not respond"}


def report():
    return {"connectors": connectors(), "session": {k: v for k, v in session_env().items()
                                                   if k in ("DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR")}}
