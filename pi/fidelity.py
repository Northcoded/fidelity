#!/usr/bin/env python3
"""Runs Fidelity on the Pi and keeps it up to date.

  fidelity speed        how fast each visual draws, including frame stalls and GPU timing
  fidelity hdmi         connector, EDID, modes and KMS startup diagnostics
  fidelity objects      3D objects from your covers (setup <your Discogs name> to begin)
  fidelity cec          what the TV says about itself over the cable (cec test: switches it off and on)
  fidelity doctor       sample CPU, display, capture and Pi health
  fidelity status       what is running, and how well
  fidelity update       check for a new version now
  fidelity rollback     go back to the last version that worked
  fidelity restart      check for updates and restart Fidelity on the TV
  fidelity logs         follow the logs
  fidelity projectm     why it stopped, if it did (projectm test: tries it step by step)
  fidelity gpu          local per-preset GPU/render profiler (--json or --sort gpu_p95)
  fidelity projectm-bench  compare native and browser projectM (opt-in)
  fidelity performance  daily render metrics (--days 7 --json for export)
  fidelity plays        local listening counts (--days 30 --json for export)
  fidelity desktop off  start without the Raspberry Pi desktop: only Fidelity ("on" brings it back)
  fidelity drill        break it on purpose, and see how fast it comes back
  fidelity uninstall    remove it (your covers stay)

A new version is unpacked beside the old one and switched to in one step. The page reloads when the
record ends, and has to report in before the version counts as good. If it doesn't, the old one comes back.

On a 64-bit Pi, what's on the TV is the native program (native/). GitHub builds it for every version, and a version isn't
installed before its program is there. A browser is only used where there is no such program, or if it can't be kept going.

A picture on the TV comes before everything else. What happens when there is none, a step at a time:
  the drawing stops or freezes    native/app.py starts it again, and then in simpler and simpler ways
  app.py stops                    tv() starts it again, for ever, from a release that isn't damaged
  a new version has no picture    judge() goes back to the last one that worked
  still nothing                   monitor() restarts everything; without a desktop, it then restarts the Pi, once, and after
                                  that brings the desktop back; on the desktop, a browser takes over
  the whole Pi hangs              its hardware watchdog restarts it
"""
import fcntl
import hashlib
import io
import json
import math
import os
import platform
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request
import wave
import zipfile
from pathlib import Path

HOME = Path.home()
BASE = HOME / ".local/share/fidelity"
COVERS = HOME / "fidelity-covers"
UNITS = HOME / ".config/systemd/user"
AUTOSTART = HOME / ".config/autostart/fidelity.desktop"
COMMAND = HOME / ".local/bin/fidelity"
REPO, RELEASES, CURRENT, STATE = BASE / "repo.git", BASE / "releases", BASE / "current", BASE / "state"
SOURCE = os.environ.get("FIDELITY_SOURCE", "https://github.com/Northcoded/fidelity.git")
BRANCH = os.environ.get("FIDELITY_BRANCH", "main")
DRM = Path(os.environ.get("FIDELITY_DRM", "/sys/class/drm"))
RUN = Path(os.environ.get("FIDELITY_RUN") or Path(os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}") / "fidelity")  # in memory
PORT = int(os.environ.get("FIDELITY_PORT", "8080"))
PATIENCE = 180  # seconds a page may stay silent before the version is blamed
TV_PATIENCE = 45  # separate from release rollback
RETRIES = (TV_PATIENCE, TV_PATIENCE, 300, 900, 1800)  # seconds between restarts of a TV page that won't come back; the last one repeats
CHANGED = 75  # what native/app.py ends with when there is a new version to change to
UNTESTED = 1800  # seconds to wait for a new version's test results before going without them


def run(*command, **options):
    return subprocess.run(command, check=True, text=True, capture_output=True, **options).stdout.strip()


def systemctl(*command):
    return subprocess.run(["systemctl", "--user", *command], text=True, capture_output=True)


def say(text):
    print(text, flush=True)


def load(name):
    for folder in (RUN, STATE):
        try:
            found = json.loads((folder / name).read_text())
            if isinstance(found, dict):
                return found
        except (OSError, ValueError):
            pass
    return {}


def save(name, value):
    """In the state folder. On a full or broken card, in memory: nothing here is worth losing the picture for."""
    for folder in (STATE, RUN):
        try:
            folder.mkdir(parents=True, exist_ok=True)
            fresh = folder / (name + ".new")
            fresh.write_text(json.dumps(value, indent=1))
            os.replace(fresh, folder / name)
            if folder is STATE and (RUN / name).exists():
                (RUN / name).unlink()
            return folder is STATE
        except OSError:
            continue
    return False


def current():
    return CURRENT.resolve().name if CURRENT.is_symlink() else None


# ---------- with no desktop at all

# The text screen that is there before and after Fidelity's picture: empty, and without a blinking cursor.
BLANK = """[Unit]
Description=An empty screen for Fidelity
After=plymouth-quit.service systemd-vconsole-setup.service
[Service]
Type=oneshot
ExecStart=/bin/sh -c 'dmesg -n 1; printf "\\033[2J\\033[H\\033[?25l" > /dev/tty1'
[Install]
WantedBy=multi-user.target
"""
# Fidelity runs as a normal user and can't bring the desktop back. So it leaves a note, and this does only that.
BACK_PATH = """[Unit]
Description=Does Fidelity need help?
[Path]
PathExists={note}
[Install]
WantedBy=multi-user.target
"""
BACK = """[Unit]
Description=What Fidelity can't do as a normal user: restart the Pi, or bring its desktop back
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh {script} {note}
"""
# The note goes first. If it can't, nothing happens: a Pi must never restart again and again because of it.
HELP = """#!/bin/sh
wish=$(head -c 6 "$1") && rm -- "$1" && [ ! -e "$1" ] || exit 1
if [ "$wish" = reboot ]; then
  [ "$(cut -d. -f1 /proc/uptime)" -gt 180 ] && systemctl --no-block reboot
  exit 0
fi
systemctl set-default graphical.target
systemctl enable getty@tty1.service
systemctl disable fidelity-blank.service
systemctl --no-block start getty@tty1.service graphical.target
"""
WATCH = """[Manager]
RuntimeWatchdogSec=15
"""
ROOT_FILES = {"/etc/systemd/system/fidelity-blank.service": BLANK, "/etc/systemd/system/fidelity-help.path": BACK_PATH, "/etc/systemd/system/fidelity-help.service": BACK,
              "/usr/local/lib/fidelity-help.sh": HELP, "/etc/systemd/system.conf.d/90-fidelity.conf": WATCH, "/etc/sysctl.d/90-fidelity.conf": "kernel.panic = 10\n"}
NOTE, OWN_START = STATE / "need-help", UNITS / "default.target.wants/fidelity-tv.service"


def direct():
    """Did this Pi start without a desktop?"""
    if "FIDELITY_DIRECT" in os.environ:
        return os.environ["FIDELITY_DIRECT"] == "1"
    done = subprocess.run(["systemctl", "get-default"], text=True, capture_output=True)
    return done.stdout.strip() == "multi-user.target" and OWN_START.is_symlink()


def want_desktop(why):
    say(f"{why} The desktop comes back.")
    systemctl("stop", "--no-block", "fidelity-tv.service")  # it lets go of the screen; the desktop starts it again
    OWN_START.unlink(missing_ok=True)
    ask_root("desktop")


def ask_root(wish):
    try:
        fresh = NOTE.with_suffix(".new")
        fresh.write_text(wish + "\n")
        os.replace(fresh, NOTE)
        return True
    except OSError as problem:
        say(f"Couldn't ask for help: {problem}")


def root(*command, text=None):
    subprocess.run(["sudo", *command], check=True, text=True, input=text, stdout=subprocess.DEVNULL)


def ready_alone():
    """What would go wrong without a desktop, before anything is changed."""
    if not native_ready():
        return "The native program isn't here yet. Wait a few minutes, and try again."
    if not list(Path("/dev/dri").glob("card*")):
        return "This Pi can't draw without a desktop: there is no /dev/dri/card. Look for dtoverlay=vc4-kms-v3d in /boot/firmware/config.txt."
    # Networks that belong to someone's desktop, or keep their password there, wouldn't come up.
    active = subprocess.run(["nmcli", "-t", "-f", "UUID,TYPE", "connection", "show", "--active"], text=True, capture_output=True) if shutil.which("nmcli") else None
    for line in active.stdout.splitlines() if active else []:
        name, _, kind = line.partition(":")
        if "wireless" not in kind and "ethernet" not in kind:
            continue
        about = subprocess.run(["nmcli", "-g", "connection.id,connection.permissions,802-11-wireless-security.psk-flags", "connection", "show", name], text=True, capture_output=True).stdout.splitlines()
        about += [""] * 3
        if about[1].strip() or about[2].strip()[:1] in ("1", "2"):
            return f"The network \"{about[0]}\" only works while the desktop is on, so the Pi would be offline. In its settings, let all users connect, and try again."


def desktop():
    wish = sys.argv[2] if len(sys.argv) > 2 else ""
    if wish not in ("on", "off"):
        return say("Fidelity runs " + ("without a desktop." if direct() else "on the desktop.") + "\nTo change that:  fidelity desktop off   or   fidelity desktop on")
    if wish == "on":
        root("systemctl", "set-default", "graphical.target")
        root("systemctl", "enable", "getty@tty1.service")
        subprocess.run(["sudo", "systemctl", "disable", "fidelity-blank.service", "fidelity-help.path"], capture_output=True)
        root("rm", "-f", *ROOT_FILES)
        OWN_START.unlink(missing_ok=True)
        return say("The desktop comes back when the Pi restarts:  sudo reboot")
    if problem := ready_alone():
        sys.exit(problem)
    say("From the next start there is only Fidelity on the TV. SSH keeps working. It may ask for your password.")
    groups = {"video", "render", "input", "audio"} & {line.split(":")[0] for line in Path("/etc/group").read_text().splitlines()}
    root("usermod", "-aG", ",".join(sorted(groups)), os.environ.get("USER") or run("id", "-un"))
    NOTE.unlink(missing_ok=True)
    for name, text in ROOT_FILES.items():
        root("mkdir", "-p", str(Path(name).parent))
        root("tee", name, text=text.replace("{note}", str(NOTE)).replace("{script}", "/usr/local/lib/fidelity-help.sh"))
    root("systemctl", "daemon-reload")
    root("systemctl", "enable", "fidelity-blank.service", "fidelity-help.path")
    root("systemctl", "disable", "getty@tty1.service")
    OWN_START.parent.mkdir(parents=True, exist_ok=True)
    OWN_START.unlink(missing_ok=True)
    OWN_START.symlink_to(UNITS / "fidelity-tv.service")
    root("systemctl", "set-default", "multi-user.target")  # last: until here, nothing has changed
    say("Ready. Restart the Pi:  sudo reboot\nIf the TV is on and there's still no picture after about ten minutes, the desktop comes back by itself.\nTo bring it back yourself:  ~/.local/bin/fidelity desktop on")


# ---------- the native program

PROGRAM = ("fidelity-native", "libprojectM-4.so.4", "projectM-LICENSE.txt")  # what a build adds to native/ in a release


def native_address():
    """Where the builds for this computer are, or None if there are none."""
    if given := os.environ.get("FIDELITY_BUILDS"):
        return given
    repo = re.search(r"github\.com[/:]([\w.-]+/[\w.-]+?)(?:\.git)?/?$", SOURCE)
    return f"https://github.com/{repo[1]}/releases/download/native-builds" if repo and platform.machine() == "aarch64" and sys.maxsize > 2**32 else None


def sums(release):
    """What everything the TV needs is made of, to notice files that a power cut damaged."""
    files = [release / "server.py", *(p for folder in ("native", "box", "pi") for p in (release / folder).rglob("*"))]
    return {str(p.relative_to(release)): hashlib.sha256(p.read_bytes()).hexdigest() for p in files if p.is_file() and p.suffix != ".pyc"}


def undamaged(release):
    try:
        wanted = json.loads((release / "SUMS").read_text())
    except FileNotFoundError:
        return True  # from before there were any
    except (OSError, ValueError):
        return False
    try:
        now = sums(release)
        return all(now.get(name) == wanted[name] for name in wanted)
    except OSError:
        return False


def best():
    """The release to put on the TV: the current one, or if it's damaged, the best of the others."""
    good = load("state.json").get("good")
    try:
        others = sorted((p for p in RELEASES.iterdir() if p.is_dir() and not p.name.startswith(".")), key=lambda p: (p.name == good, p.stat().st_mtime), reverse=True)
    except OSError:
        others = []
    for release in [CURRENT.resolve(), *others]:
        if release.is_dir() and native_ready(release) and undamaged(release):
            return release


def native_ready(release=None):
    release = release or CURRENT.resolve()
    return all((release / "native" / name).is_file() for name in ("app.py", "fidelity-native")) and release.name not in load("native-bad.json").get("bad", [])


def fetch_native(version, timeout=120):
    """This version's program. None if it isn't there yet."""
    address = f"{native_address()}/{version}.tar.gz"
    try:
        with urllib.request.urlopen(address + ".sha256", timeout=timeout) as reply:
            wanted = reply.read(200).decode().split()[0]
        with urllib.request.urlopen(address, timeout=timeout) as reply:
            data = reply.read()
    except urllib.error.HTTPError as problem:
        if problem.code == 404:
            return None
        raise
    if hashlib.sha256(data).hexdigest() != wanted:
        raise OSError("The native program didn't arrive in one piece")
    return data


def add_native(archive, release, version):
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        def inside(name):
            return tar.extractfile("./" + name).read()
        if inside("VERSION").decode().strip() != version:
            raise RuntimeError("the native program is from another version")
        # The program itself last: once it's there, everything is.
        for name in reversed(PROGRAM):
            fresh = release / "native" / (name + ".new")
            with fresh.open("wb") as out:
                out.write(inside(name))
                out.flush()
                os.fsync(out.fileno())
            fresh.chmod(0o755 if name == PROGRAM[0] else 0o644)
            os.replace(fresh, release / "native" / name)
    (release / "SUMS").write_text(json.dumps(sums(release)))


def playing():
    page = load("heartbeat.json")
    return bool(page.get("music")) and time.time() - load_time(page) < 60


def go_native():
    """A Pi that still has a browser on its TV changes over, between records."""
    version, release = current(), CURRENT.resolve()
    if not native_address() or not (release / "native/app.py").is_file() or version in load("native-bad.json").get("bad", []):
        return
    if not (release / "native/fidelity-native").is_file():
        archive = fetch_native(version)
        if not archive:
            return
        add_native(archive, release, version)
        say(f"The native program for {version[:8]} is here.")
    if playing():
        return
    if systemctl("is-active", "--quiet", "fidelity-native.service").returncode == 0:  # the trial, native/try.sh
        say("Ending the native trial: this is the real thing.")
        systemctl("stop", "fidelity-native.service")
    elif load("tv.json").get("with") == "browser" or not (STATE / "tv.json").exists():
        systemctl("try-restart", "fidelity-tv.service")


def server_answers(version, seconds=15):
    until = time.time() + seconds
    while time.time() < until:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/version", timeout=2) as reply:
                if json.load(reply)["version"] == version:
                    return True
        except (OSError, ValueError, KeyError):
            pass
        time.sleep(0.5)
    return False


def backend(release):
    """Everything the server process is made of."""
    return [(p.name, p.read_bytes()) for p in sorted([release / "server.py", *(release / "box").glob("*")]) if p.is_file()]


def activate(version, restart=False):
    """Point at a release in one step, and restart the server if asked to or if the server itself changed."""
    old = CURRENT.resolve() if CURRENT.is_symlink() else None
    fresh = BASE / "current.new"
    fresh.unlink(missing_ok=True)
    fresh.symlink_to(Path("releases") / version)
    os.replace(fresh, CURRENT)
    state = load("state.json")
    save("state.json", {**state, "activated": time.time()})
    if not old:
        setup()  # first time: the services have to exist before they can start
    if restart or not old or backend(old) != backend(RELEASES / version):
        systemctl("restart", "fidelity-web.service")


def go_back(why):
    state, bad = load("state.json"), current()
    good = state.get("good")
    if not good or good == bad or not (RELEASES / good).is_dir():
        say(f"{why} There is no earlier version to go back to.")
        return False
    say(f"{why} Going back to {good[:8]}.")
    save("state.json", {**state, "bad": [*state.get("bad", [])[-19:], bad], "why": why})
    activate(good, restart=True)
    server_answers(good)
    systemctl("try-restart", "fidelity-tv.service")  # the broken page may be past reloading itself
    return True


def judge():
    """Has the running version proved itself?"""
    state, version = load("state.json"), current()
    if not version or version == state.get("good"):
        return
    page, since = load("heartbeat.json"), state.get("activated", 0)
    if page.get("version") == version and page.get("time", 0) >= since:
        if page.get("ok"):
            save("state.json", {**state, "good": version})
            say(f"{version[:8]} works.")
            setup()
            tidy()
        else:
            go_back(f"{version[:8]} failed: {page.get('error')}.")
        return
    if not server_answers(version, 5):
        go_back(f"{version[:8]} doesn't start.")
        return
    if dark():
        return  # nobody can have seen it
    silent = time.time() - max(page.get("time", 0), since, load("kiosk-start.json").get("time", 0), load("monitor.json").get("display_return", 0))
    if silent > PATIENCE and systemctl("is-active", "--quiet", "fidelity-tv.service").returncode == 0:
        go_back(f"{version[:8]} never appeared on the TV.")


def tidy(keep=3):
    wanted = {current(), load("state.json").get("good")}
    old = sorted((r for r in RELEASES.iterdir() if r.name not in wanted), key=lambda r: r.stat().st_mtime, reverse=True)
    for release in old[keep - 1 :]:
        shutil.rmtree(release, ignore_errors=True)


REQUIRED = ("server.py", "app/index.html", "app/js/main.js", "pi/fidelity.py", "box/names.py")


def verify(folder):
    for needed in REQUIRED:
        if not (folder / needed).is_file():
            raise RuntimeError(f"{needed} is missing")
    for path in folder.rglob("*"):
        if path.is_file() and not path.stat().st_size and path.suffix in {
            ".js", ".mjs", ".css", ".html", ".sh", ".woff2", ".py", ".json", ".jpg", ".png"
        } and path.name != "__init__.py":
            raise RuntimeError(f"{path.relative_to(folder)} is empty")


def displays():
    return [f.parent.name for f in DRM.glob("card*-HDMI-A-*/status")
            if f.read_text().strip() == "connected"]


def hdmi_report():
    """Read-only diagnostics, including connected-but-no-mode and an explicit boot override."""
    for port in sorted(DRM.glob("card*-HDMI-A-*")):
        say(port.name)
        for key in ("status", "enabled", "edid", "modes"):
            try:
                raw = (port / key).read_bytes()
                value = f"{len(raw)} bytes" if key == "edid" else ", ".join(raw.decode(errors="replace").splitlines()[:8]) or "(empty)"
            except OSError:
                value = "unavailable"
            say(f"  {key:8} {value}")
    try:
        forced = [arg for arg in Path("/proc/cmdline").read_text().split() if arg.startswith("video=")]
        say("Boot mode: " + (" ".join(forced) or "automatic (no video= override)"))
    except OSError:
        pass
    alive = tv_report()
    if alive.get("time"):
        say(f"Renderer: {'waiting for a picture' if alive.get('waiting_display') else 'reported frames'}; report age {max(0, time.time() - alive['time']):.0f}s")
    say("A successful render report does not prove the TV has locked to the HDMI signal.")


def cec():
    """What the TV answers to, over HDMI-CEC. With test it's switched off and on again."""
    def tell(what, force=False):
        request = urllib.request.Request(f"http://127.0.0.1:{PORT}/api/tv", data=json.dumps({"do": what, "force": force}).encode())
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=5) as reply:
            return json.load(reply)

    def until(seconds, good):
        end = time.time() + seconds
        while time.time() < end:
            time.sleep(1)
            if good(now := tell("status")):
                return now
        return None
    try:
        tell("look")
        time.sleep(3)
        now = tell("status")
    except (OSError, ValueError) as problem:
        sys.exit(f"Fidelity's server doesn't answer: {problem}")
    say(f"Connection   {now.get('state')}")
    if now.get("state") != "connected":
        return say("Turn on HDMI-CEC in the TV's settings. TCL calls it T-Link, CEC, or Control other devices. Tick everything in there.")
    say(f"TV           {now.get('name') or 'does not say its name'}{', CEC ' + now['version'] if now.get('version') else ''}{', maker ' + now['maker'] if now.get('maker') else ''}")
    say(f"Power        {now.get('power') or 'does not say'}")
    used = now.get("pressed")
    say(f"Its remote   {f'last button {int((time.time() - used) / 60)} min ago' if used else 'no buttons heard yet'}")
    if "test" not in sys.argv[2:]:
        return say("To see whether it can be switched off and on:  fidelity cec test")
    say("Switching the TV off.")
    tell("off", True)
    off = until(25, lambda s: s.get("power") == "off" or s.get("state") != "connected")
    say("Off          " + ("yes" if off else "it didn't say so"))
    time.sleep(12)  # falling asleep takes a while, and waking it halfway says nothing
    say("Switching it on.")
    tell("on", not off)
    on = until(35, lambda s: s.get("power") == "on" and s.get("answer") == "woke")
    say("On           " + ("yes" if on else f"no ({tell('status').get('answer')}). In the TV's settings, look for 1-touch play or auto power on under CEC."))


def dark():
    """Is the TV off, or its cable out? Only if this computer can tell."""
    try:
        return any(DRM.glob("card*-HDMI-A-*/status")) and not displays()
    except OSError:
        return False


def kernel_says(since):
    """The graphics chip's own trouble ends up in the kernel's log, and nowhere else."""
    try:
        out = subprocess.run(["journalctl", "-k", "--no-pager", "-o", "cat", "--since", f"@{int(since)}"], text=True, capture_output=True, timeout=10).stdout
    except (OSError, subprocess.TimeoutExpired):
        return []
    return [line for line in out.splitlines() if re.search(r"v3d|vc4|drm|gpu|Out of memory|oom|segfault|fidelity", line, re.I)][-12:]


def crash_report():
    crashes = load("native-crash.json").get("crashes") or []
    if not crashes:
        return say("The picture hasn't crashed since this version was installed.")
    for crash in crashes[:2]:
        say(f"{time.strftime('%d %b %H:%M', time.localtime(crash['time']))}  {crash['version'][:8]}  {crash['visual']}{' · ' + crash['preset'] if crash.get('preset') else ''}")
        say(f"  {crash['why']}")
        say(f"  Last step: {crash.get('step') or 'none'}")
        for line in crash["said"][-25:]:
            say(f"  | {line}")
    for line in kernel_says(crashes[0]["time"] - 60):
        say(f"  kernel: {line}")


def projectm_test():
    """One thing more each time, until it breaks. Not on the TV, so that can stay on, but on the same graphics chip."""
    native, sound = CURRENT / "native", RUN / "test.wav"
    RUN.mkdir(parents=True, exist_ok=True)
    beat = bytearray()
    for i in range(48000 * 4):  # a thump twice a second
        t = i % 24000 / 48000
        beat += int(12000 * math.sin(380 * t) * math.exp(-t * 12)).to_bytes(2, "little", signed=True)
    with wave.open(str(sound), "wb") as file:
        file.setparams((1, 2, 48000, 0, "NONE", ""))
        file.writeframes(bytes(beat))
    ours = sorted((native / "presets").glob("*.milk"))
    first = ours[0]
    steps = [("Our own lava lamp", ["--visual", "lamp"], 120), ("projectM, one picture", ["--visual", "milk", "--preset", first], 1),
             ("projectM, small", ["--visual", "milk", "--preset", first, "--size", "640x360"], 300), ("projectM, as on the TV", ["--visual", "milk", "--preset", first], 600),
             *((f"Ours: {p.stem}", ["--visual", "milk", "--preset", p], 300) for p in ours[1:])]
    pack = STATE / "projectm.zip"
    if pack.is_file():
        with zipfile.ZipFile(pack) as archive:
            names = sorted(n for n in archive.namelist() if n.lower().endswith(".milk"))
            for i, name in enumerate(names[:: max(1, len(names) // 8)][:8]):
                (RUN / f"test{i}.milk").write_bytes(archive.read(name))
                steps.append((f"Collection: {Path(name).stem[:44]}", ["--visual", "milk", "--preset", RUN / f"test{i}.milk"], 200))
    else:
        say("There is no collection on this Pi, so only our own presets are tried.")
    bad, began = 0, time.time()
    for name, how, frames in steps:
        at = time.time()
        command = [str(native / "fidelity-native"), "--wav", str(sound), "--size", "1280x720", "--frames", str(frames), *map(str, how)]
        try:
            done = subprocess.run(command, text=True, errors="replace", capture_output=True, timeout=90, env={**os.environ, "SDL_VIDEODRIVER": "offscreen"})
            code, out, err = done.returncode, done.stdout, done.stderr
        except subprocess.TimeoutExpired as stuck:
            code, out, err = "stuck for 90 s", *((x or b"").decode(errors="replace") if isinstance(x, (bytes, type(None))) else x for x in (stuck.stdout, stuck.stderr))
        if at == began or name == steps[0][0]:
            chip = re.search(r'"chip":"([^"]*)"', out)
            say(f"Chip      {chip[1] if chip else 'unknown'}")
        good = code == 0 and '"error":0' in out and '"preset":false' not in out
        say(f"{'ok  ' if good else 'FAIL'}  {name}  ({time.time() - at:.1f} s)")
        if good:
            continue
        bad += 1
        try:
            code = signal.Signals(-code).name if isinstance(code, int) and code < 0 else code
        except ValueError:
            pass
        last = re.findall(r'"step":"([^"]*)"', out)
        say(f"      {code}. Last step: {last[-1] if last else 'none'}")
        for line in [*(x for x in out.splitlines() if "why" in x or "problem" in x), *err.splitlines()][-25:]:
            say(f"      | {line[:200]}")
        if bad == 2:
            say("That's enough to go by.")
            break
    for line in kernel_says(began - 2):
        say(f"kernel: {line}")
    for file in RUN.glob("test*"):
        file.unlink()
    say("All of it works off the TV. If it still stops on the TV, run: fidelity projectm" if not bad else "Please send all of this.")


def projectm_recovery():
    # The CLI is installed outside the release; share the server's on-disk
    # recorder and lock even if the HTTP server itself is unavailable.
    root = str(CURRENT.resolve())
    if root not in sys.path:
        sys.path.insert(0, root)
    from box.projectm_recovery import Recovery
    return Recovery(STATE)


def end_projectm(reason=None):
    try:
        projectm_recovery().end(reason)
    except (OSError, ImportError, ValueError, KeyError) as error:
        say(f"projectM recovery log unavailable: {error}")


def tv_begin():
    # A power loss or an intentional stop is not evidence against a preset.
    end_projectm()
    save("kiosk-start.json", {"time": time.time()})


def tv_exit():
    result = os.environ.get("SERVICE_RESULT", "")
    # systemd sets SERVICE_RESULT=success for an ordinary requested stop.
    end_projectm("kiosk service: " + result if result and result != "success" else None)


def tv_report():
    """Prefer dedicated kiosk reports, but support a rollback to legacy pages."""
    if load("tv.json").get("with") == "native":
        return load("alive.json")  # it says so itself: this has to work without the server, too
    page = load("kiosk-heartbeat.json")
    if not page or (page.get("version") and page["version"] != current()
                    and not (CURRENT / "box/projectm_recovery.py").is_file()):
        return load("heartbeat.json")
    return page


def load_time(page):
    seen = page.get("time", 0)
    return seen if isinstance(seen, (int, float)) else 0


def monitor():
    """Independent timer: detect a frozen page or failed service, never an intentional stop."""
    now = time.time()
    old = load("monitor.json")
    try:
        connected = displays()
    except OSError:
        return
    if not connected:
        # Remember the HDMI state even through a disconnect, but never launch
        # a browser without a display.
        if old.get("connected") != []:
            save("monitor.json", {**old, "connected": []})
        return
    active = systemctl("is-active", "--quiet", "fidelity-tv.service").returncode == 0
    failed = not active and systemctl("is-failed", "--quiet", "fidelity-tv.service").returncode == 0
    if not active and not failed:
        return
    if current() != load("state.json").get("good") or (STATE / "preview").exists():
        return  # leave release tests and updates to the updater
    since = old.get("since", now)
    page = tv_report()
    reported = page.get("time", 0)
    last_restart = old.get("restart", 0)
    booted = load("kiosk-start.json").get("time", 0)
    fresh = reported > max(last_restart, booted) and now - reported < 30 and page.get("frame_age", 0) < TV_PATIENCE * 1000
    if active and fresh:
        old["attempts"] = 0
    returned = old.get("connected") == []
    native_alive = load("tv.json").get("with") == "native" and 0 <= now - reported < 6 and reported >= booted
    if returned and native_alive:
        # The native app watches hotplug itself; give it time to choose the connector and modes.
        old["display_return"] = now
    grace = native_alive and now - old.get("display_return", 0) < TV_PATIENCE
    stalled = now - max(since, reported, last_restart, booted) > TV_PATIENCE
    frozen = page.get("frame_age", 0) > TV_PATIENCE * 1000 and reported > booted and now - max(last_restart, booted) > TV_PATIENCE
    # A failed unit was started previously by the graphical session. Require
    # a retained display environment; never start the kiosk from SSH alone.
    alone = direct()
    if failed and not alone:
        env = systemctl("show-environment").stdout
        if not any(line.startswith(("WAYLAND_DISPLAY=", "DISPLAY=")) for line in env.splitlines()):
            return
    problem = failed or (not grace and (stalled or frozen))
    # Quickly at first, then less often, but never give up: nobody should have to pull the HDMI cable to get it going.
    wait = TV_PATIENCE if alone else RETRIES[min(old.get("attempts", 0), len(RETRIES) - 1)]
    retry_due = not last_restart or now - last_restart > wait
    if (returned and active and not native_alive and now-booted > TV_PATIENCE) or (problem and retry_due):
        why = "HDMI returned" if returned and active else "Kiosk service failed" if failed else "TV page stopped responding"
        say(why + ".")
        if not (returned and active):
            end_projectm(why)
        old.update(restart=now, attempts=old.get("attempts", 0) + 1)
        if alone and old["attempts"] > 2:
            # Perhaps the graphics driver is stuck. A fresh start may help, but only once: then it's the desktop's turn.
            before = load("rebooted.json").get("time", 0)
            # A Pi has no clock of its own, so "before" can seem to be still to come. That counts as just now.
            if (not before or now - before > 6 * 3600) and save("rebooted.json", {"time": now}) and ask_root("reboot"):
                save("monitor.json", {"connected": connected})
                return say("Still no picture. Restarting the Pi.")
            save("monitor.json", {"connected": connected})
            return want_desktop("Fidelity has no picture without a desktop.")
        if old["attempts"] > 3 and native_ready() and browser():
            say("The native program can't be kept going, so a browser takes over until the next version.")
            save("native-bad.json", {"bad": [*load("native-bad.json").get("bad", [])[-19:], current()]})
        # Save the attempt before invoking systemd, including when restart fails.
        save("monitor.json", {**old, "since": since, "connected": connected})
        if failed:
            systemctl("reset-failed", "fidelity-tv.service")
            systemctl("start", "fidelity-tv.service")
        else:
            systemctl("try-restart", "fidelity-tv.service")
    else:
        snapshot = {**old, "since": since, "connected": connected}
        if snapshot != load("monitor.json"):
            save("monitor.json", snapshot)


def unpack(archive, version, program=None):
    """Unpack next to the others, check it, and only then give it its name."""
    RELEASES.mkdir(parents=True, exist_ok=True)
    fresh = RELEASES / f".{version}"
    shutil.rmtree(fresh, ignore_errors=True)
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        tar.extractall(fresh, filter="data") if hasattr(tarfile, "data_filter") else tar.extractall(fresh)
    verify(fresh)
    for script in ("server.py", "pi/fidelity.py"):
        compile((fresh / script).read_text(), script, "exec")
    if program and (fresh / "native/app.py").is_file():
        add_native(program, fresh, version)
    (fresh / "VERSION").write_text(version + "\n")
    shutil.rmtree(RELEASES / version, ignore_errors=True)
    fresh.rename(RELEASES / version)
    os.sync()  # commit the payload before pointing current at it


def fetch_release(timeout=120):
    """The git repository is a disposable cache, separate from running releases.
    If Git reports a shallow lock, leave the old cache intact and try a fresh one.
    This never deletes a potentially live Git lock or touches the active release.
    """
    valid = ["repo.git", *(f"repo-recovery-{n}.git" for n in range(1, 5))]
    name = load("repo-cache.json").get("name")
    repo = BASE / name if name in valid else REPO

    def fetch(repo):
        if not repo.is_dir():
            run("git", "init", "-q", "--bare", str(repo))
        git = ["git", "-C", str(repo)]
        run(*git, "fetch", "-q", "--depth", "1", SOURCE, BRANCH, timeout=timeout)
        return git, run(*git, "rev-parse", "FETCH_HEAD")

    try:
        return fetch(repo)
    except subprocess.CalledProcessError as problem:
        if "shallow.lock" not in (problem.stderr or "") or not (repo / "shallow.lock").exists():
            raise
        # main() holds Fidelity's global flock. Another process outside that
        # lock might still be using the cache, so don't modify it at all.
        # Reuse an unlocked recovery slot after a failed network fetch. Git
        # still enforces its own locks; never delete one to make a slot usable.
        replacement = next((BASE / n for n in valid[1:] if BASE / n != repo
                            and not (BASE / n / "shallow.lock").exists()
                            and (not (BASE / n).exists() or (BASE / n).is_dir())), None)
        if replacement is None:
            say("Git cache recovery slots are full; inspect the retained repo-recovery-* directories.")
            raise
        say(f"Git cache is locked; recovering in {replacement.name} (old cache kept).")
        result = fetch(replacement)
        save("repo-cache.json", {"name": replacement.name, "previous": repo.name})
        return result


def check_results(version):
    """What GitHub's tests say about a version: True, False, or None while they are running."""
    repo = re.search(r"github\.com[/:]([\w.-]+/[\w.-]+?)(?:\.git)?/?$", SOURCE)
    if not repo:
        return True  # not from GitHub: there is nobody to ask
    request = urllib.request.Request(f"https://api.github.com/repos/{repo[1]}/commits/{version}/check-runs?check_name=check",
                                     headers={"Accept": "application/vnd.github+json", "User-Agent": "Fidelity"})
    with urllib.request.urlopen(request, timeout=8) as reply:
        runs = json.load(reply)["check_runs"]
    if any(r["status"] == "completed" and r["conclusion"] != "success" for r in runs):
        return False
    return True if runs and all(r["status"] == "completed" for r in runs) else None


def tested(version):
    """Wait for a version to pass its tests. If GitHub can't say, don't wait for ever."""
    now, seen = time.time(), load("checks.json")
    if seen.get("version") != version:
        seen = {"version": version, "since": now}
    if seen.get("passed") is False and now - seen["asked"] < 900:
        return False
    try:
        passed = check_results(version)
    except (OSError, ValueError, KeyError, TypeError):
        passed = False if seen.get("passed") is False else None
    save("checks.json", {**seen, "asked": now, "passed": passed})
    if passed is False:
        say(f"{version[:8]} didn't pass its tests. Staying on this version.")
    elif passed is None and now - seen["since"] > UNTESTED:
        say(f"No test results for {version[:8]}. Installing it without them.")
        return True
    return bool(passed)


def update(repair=False, restarting=False):
    if (STATE / "preview").exists():
        if time.time() - (STATE / "preview").stat().st_mtime < 12 * 3600:
            return say("Showing someone's work in progress. Updates wait until ./dev tv is stopped.")
        return preview_stop()
    if not repair:
        if not restarting:
            judge()
        elif load("heartbeat.json").get("version") == current():
            # A missing report at boot doesn't mean the TV failed to start.
            page = load("heartbeat.json")
            if page.get("time", 0) >= load("state.json").get("activated", 0) and page.get("version"):
                judge()
    # An older updater can prove this release and copy its new CLI while
    # still writing the old unit definitions. Reconcile on the next invocation
    # of the new CLI, without interrupting music or waiting on GitHub.
    if current() and current() == load("state.json").get("good") and (CURRENT / "box/projectm_recovery.py").is_file():
        expected = {"fidelity-tv.service": TV, "fidelity-watchdog.service": WATCHDOG,
                    "fidelity-watchdog.timer": WATCHDOG_TIMER}
        if any(not (UNITS / name).is_file() or (UNITS / name).read_text() != spec for name, spec in expected.items()):
            setup()
    if current() and not current().startswith("preview-") and not undamaged(CURRENT.resolve()):
        say(f"Files of {current()[:8]} are damaged. Fetching them again.")
        repair = True
    if current() and not repair:
        try:
            go_native()
        except (OSError, RuntimeError, KeyError, tarfile.TarError) as problem:
            say(f"No native program yet: {problem}")
    git, version = fetch_release(timeout=8 if restarting else 120)
    state = load("state.json")
    if (version == current() and not repair) or version in state.get("bad", []):
        return
    if current() and not repair and not tested(version):
        return
    program = None
    if native_address() and version not in load("native-bad.json").get("bad", []):
        try:
            program = fetch_native(version, 20 if restarting else 120)
        except OSError as problem:
            say(f"Couldn't fetch the native program: {problem}")
        if not program and native_ready() and (not repair or best()):
            return  # it's still being built, or GitHub is having a bad day: this version is fine meanwhile
    # A TV page that had already stopped can't change over by itself, and the new version would get the blame.
    stopped = 0 < load_time(tv_report()) < time.time() - TV_PATIENCE
    archive = subprocess.run([*git, "archive", "--format=tar", version], check=True, capture_output=True).stdout
    try:
        unpack(archive, version, program)
    except (RuntimeError, KeyError, SyntaxError, tarfile.TarError) as problem:
        save("state.json", {**state, "bad": [*state.get("bad", [])[-19:], version], "why": str(problem)})
        return say(f"Skipped {version[:8]}: {problem}")
    activate(version, restart=repair or restarting)
    say(f"Installed {version[:8]}." if restarting else
        f"Now on {version[:8]}. The TV changes over when the music stops.")
    if not server_answers(version):
        go_back(f"{version[:8]} doesn't start.")
    elif stopped and not restarting:
        say("The TV page had stopped, so it starts again with this version.")
        systemctl("try-restart", "fidelity-tv.service")


# ---------- ./dev tv: your unsaved-to-git work, straight onto the TV


def preview():
    version = f"preview-{int(time.time() * 1000)}"
    unpack(sys.stdin.buffer.read(), version)
    app = RELEASES / version / "native/app.py"
    binary = CURRENT / "native/fidelity-native"
    if app.is_file() and binary.is_file() and "--listen-only" in app.read_text() and b"listen-only" not in binary.read_bytes():
        shutil.rmtree(RELEASES / version)
        sys.exit("This preview needs the new native audio protocol. Install its matching native build first.")
    for name in PROGRAM:  # only GitHub builds it, so it's the one from the last version
        if (CURRENT / "native" / name).is_file() and (RELEASES / version / "native").is_dir():
            shutil.copy2(CURRENT / "native" / name, RELEASES / version / "native" / name)
    STATE.mkdir(parents=True, exist_ok=True)
    (STATE / "preview").touch()
    before = current()
    activate(version)
    if before and before.startswith("preview-"):
        shutil.rmtree(RELEASES / before, ignore_errors=True)
    if not server_answers(version):
        sys.exit("The server didn't start with these changes. See: fidelity logs")


def preview_stop():
    good, was = load("state.json").get("good"), current()
    if was and was.startswith("preview-") and good and (RELEASES / good).is_dir():
        activate(good)
        server_answers(good)  # let open pages hear about it while reloads are still immediate
        shutil.rmtree(RELEASES / was, ignore_errors=True)
    time.sleep(1)
    (STATE / "preview").unlink(missing_ok=True)
    say("Back to the released version.")


# ---------- installing

WEB = f"""[Unit]
Description=Fidelity server
[Service]
ExecStart=/usr/bin/python3 %h/.local/share/fidelity/current/server.py --app %h/.local/share/fidelity/current/app --covers %h/fidelity-covers --state %h/.local/share/fidelity/state --port {PORT}
Restart=always
RestartSec=2
[Install]
WantedBy=default.target
"""
UPDATE = """[Unit]
Description=Fidelity update check
[Service]
Type=oneshot
ExecStart=/usr/bin/python3 %h/.local/bin/fidelity update
"""
TIMER = """[Unit]
Description=Check for a new Fidelity every minute
[Timer]
OnBootSec=30
OnUnitActiveSec=60
AccuracySec=5
[Install]
WantedBy=timers.target
"""
TV = """[Unit]
Description=Fidelity on the TV
StartLimitIntervalSec=90
StartLimitBurst=4
[Service]
ExecStartPre=/usr/bin/python3 %h/.local/bin/fidelity tv-begin
ExecStart=/usr/bin/python3 %h/.local/bin/fidelity tv
Restart=always
RestartSec=5
TimeoutStopSec=10
ExecStopPost=/usr/bin/python3 %h/.local/bin/fidelity tv-exit
"""
WATCHDOG = """[Unit]
Description=Fidelity TV recovery
[Service]
Type=oneshot
ExecStart=/usr/bin/python3 %h/.local/bin/fidelity watch-tv
TimeoutStartSec=30
"""
WATCHDOG_TIMER = """[Unit]
Description=Check the Fidelity TV every 15 seconds
[Timer]
OnBootSec=30
OnUnitActiveSec=15
AccuracySec=2
[Install]
WantedBy=timers.target
"""
DESKTOP = """[Desktop Entry]
Type=Application
Name=Fidelity
Exec=/usr/bin/python3 {command} tv-start
"""


def write(path, text, mode=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists() or path.read_text() != text:
        fresh = path.with_name(path.name + ".new")
        with fresh.open("w") as out:
            out.write(text)
            out.flush()
            os.fsync(out.fileno())
        if mode:
            fresh.chmod(mode)
        os.replace(fresh, path)
        return True


def setup():
    """This command and the services, from the release that is running. Safe to repeat."""
    write(COMMAND, (CURRENT / "pi/fidelity.py").read_text(), 0o755)
    units = {"fidelity-web.service": WEB, "fidelity-update.service": UPDATE, "fidelity-update.timer": TIMER, "fidelity-tv.service": TV,
             "fidelity-watchdog.service": WATCHDOG, "fidelity-watchdog.timer": WATCHDOG_TIMER}
    if any([write(UNITS / name, text) for name, text in units.items()]):
        systemctl("daemon-reload")
    systemctl("enable", "--now", "fidelity-watchdog.timer")
    write(AUTOSTART, DESKTOP.format(command=COMMAND))
    COVERS.mkdir(exist_ok=True)


def install():
    """Called by install.sh, which has already fetched this file."""
    (STATE / "preview").unlink(missing_ok=True)
    repair = False
    if current():
        try:
            verify(CURRENT.resolve())
            repair = (CURRENT / "VERSION").read_text().strip() != current()
        except (RuntimeError, OSError):
            repair = True
    update(repair=repair)
    if not current() or (CURRENT / "VERSION").read_text().strip() != current():
        sys.exit("Couldn't fetch Fidelity.")
    verify(CURRENT.resolve())
    setup()
    systemctl("daemon-reload")
    systemctl("enable", "fidelity-web.service", "fidelity-update.timer")
    systemctl("restart", "fidelity-web.service", "fidelity-update.timer")
    if not server_answers(current()):
        sys.exit("The server didn't start. See: journalctl --user -u fidelity-web")
    os.sync()
    say(f"Fidelity {current()[:8]} is running.")


def restart():
    """Run under the updater lock. Never make a network connection a prerequisite for playback."""
    before = current()
    try:
        update(restarting=True)
    except (subprocess.TimeoutExpired, subprocess.CalledProcessError, OSError) as error:
        if not current():
            raise
        say(f"Update check failed ({type(error).__name__}). Using the installed release.")
    version = current()
    if not version:
        sys.exit("No installed release. Run the installer.")
    # Activation already restarted the server if a new release was installed.
    if version == before:
        systemctl("restart", "fidelity-web.service").check_returncode()
    if not server_answers(version):
        if go_back(f"{version[:8]} doesn't start."):
            version = current()
        else:
            sys.exit("Fidelity server unavailable. See: fidelity logs")
    systemctl("restart", "fidelity-tv.service").check_returncode()
    say(f"Starting Fidelity {version[:8]} on the TV.")


def tv_start():
    """Run by the desktop when it starts: hand its display to the service."""
    NOTE.unlink(missing_ok=True)
    systemctl("import-environment", "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP")
    restart()


def browser():
    return next(filter(None, map(shutil.which, ("chromium", "chromium-browser"))), None)


def tv():
    """Put a picture on the TV, and keep it there. It only ends when it's asked to."""
    alone, failures = direct(), 0
    while release := best():
        # New native app keeps audio alive before HDMI is present. An older
        # rollback still expects the launcher to wait for the screen.
        if "--listen-only" not in (release / "native/app.py").read_text() and dark():
            say("The TV is off or not connected. Waiting for it.")
            while dark():
                time.sleep(1)
            if not alone:
                time.sleep(2)
        began = time.monotonic()
        save("kiosk-start.json", {"time": time.time()})
        save("tv.json", {"with": "native", "version": release.name})
        if release.name != current():
            say(f"{(current() or 'nothing')[:8]} is damaged. Showing {release.name[:8]} meanwhile.")
        if not server_answers(current() or "", 1):
            systemctl("start", "--no-block", "fidelity-web.service")  # names and lyrics can come later: the picture doesn't wait
        result = watch_over([sys.executable, str(release / "native/app.py"), "--service"], {"FIDELITY_DIRECT": "1" if alone else "0", "FIDELITY_SAFE": str(min(failures, 2))}, alive=True)
        if result is None:
            return  # asked to stop
        if result == CHANGED:
            failures = 0
            continue
        failures = 1 if time.monotonic() - began > 600 else failures + 1
        wait = min(30, 2 ** failures)
        say(f"Native Fidelity stopped ({result}). Starting it again in {wait} seconds.")
        time.sleep(wait)
    if alone:
        return want_desktop("There is no native program that works.")
    save("tv.json", {"with": "browser", "version": current()})
    if not browser():
        sys.exit("There is no native program for this version yet, and Chromium isn't installed.")
    if not server_answers(current() or "", 30):
        sys.exit("Fidelity server not ready. Retrying.")
    # It keeps failing: perhaps because of the visual it was on. Start with the lightest one.
    light = "&scene=vu" if load("monitor.json").get("attempts", 0) >= 2 else ""
    result = watch_over([browser(), "--kiosk", "--no-first-run", "--noerrdialogs", "--disable-session-crashed-bubble", "--password-store=basic",
        "--autoplay-policy=no-user-gesture-required", f"--user-data-dir={BASE / 'chromium'}", f"http://localhost:{PORT}/?listen&pi{light}"])  # fmt: skip
    if result is not None:
        sys.exit(f"Chromium exited unexpectedly ({result}).")


def wait_alive(child):
    """Like child.wait(), but it also has to say that it's alive (native/app.py does, every second)."""
    began, silent, spoke = time.monotonic(), 0, False
    try:
        while True:
            try:
                return child.wait(2)
            except subprocess.TimeoutExpired:
                quiet = time.time() - load_time(load("alive.json"))
                # Several times in a row, because the clock jumps when the Pi finds out what time it is.
                spoke = spoke or 0 <= quiet < 5 and time.monotonic() - began > 6
                silent = silent + 1 if (spoke or time.monotonic() - began > 60) and not 0 <= quiet < 6 else 0
                if silent > 3:
                    say("Native Fidelity is frozen.")
                    child.kill()
                    return child.wait()
    finally:
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            pass


def watch_over(command, more={}, alive=False):
    """Keep a tiny supervisor as the service's main process. Even an exit
    code of zero is unexpected unless systemd asked us to stop: then it's None."""
    stopping, child = False, None

    def stop(signum, _frame):
        nonlocal stopping
        stopping = True
        if child is not None and child.poll() is None:
            try:
                child.send_signal(signum)
            except ProcessLookupError:
                pass

    previous = {sig: signal.signal(sig, stop) for sig in (signal.SIGTERM, signal.SIGINT)}
    try:
        # In a group of its own, so that nothing of it stays behind and keeps the screen.
        child = subprocess.Popen(command, env={**os.environ, **more}, **({"start_new_session": True} if alive else {}))
        if stopping:
            stop(signal.SIGTERM, None)
        result = wait_alive(child) if alive else child.wait()
        return None if stopping else result
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)


def drill():
    """Break things on purpose, one at a time, and time how long until there is a moving picture again."""
    def pids(what):
        done = subprocess.run(["pgrep", "-u", str(os.getuid()), "-f", what], text=True, capture_output=True)
        return [int(p) for p in done.stdout.split() if int(p) != os.getpid()]

    def drawing(after):
        page = load("alive.json")
        return load_time(page) > after and page.get("frame_age", 9e9) < 3000

    if not drawing(time.time() - 10):
        sys.exit("There's no native picture on the TV now, so there's nothing to break. See: fidelity status")
    app, program, server = r"native/app\.py --service", r"native/fidelity-native( --owned)? --visual", r"current/server\.py"
    bad = 0
    for what, how, whom in (("The drawing crashes", signal.SIGKILL, program), ("The drawing freezes", signal.SIGSTOP, program),
                            ("Fidelity itself crashes", signal.SIGKILL, app), ("Fidelity itself freezes", signal.SIGSTOP, app), ("The server crashes", signal.SIGKILL, server)):
        hit = pids(whom)
        if not hit:
            say(f"{what:26} skipped: it isn't running")
            continue
        for pid in hit:
            os.kill(pid, how)
        began, gone, good = time.time(), None, False
        while time.time() - began < 150 and not good:
            time.sleep(0.2)
            now = set(pids(whom))
            if not gone and not now & set(hit):
                gone = time.time()  # what was broken is out of the way: only now does a picture count
            good = bool(gone and now and drawing(gone) and (whom != server or server_answers(current(), 1)))
        took = time.time() - began
        bad += not good
        say(f"{what:26} " + (f"back after {took:.0f} s" if good else "NOT BACK after 150 s"))
        time.sleep(6)
    sys.exit("Something didn't come back. Please send me this, and:  fidelity logs" if bad else None)


def status():
    state, page = load("state.json"), tv_report()
    version = current() or "nothing"
    seen = time.time() - page.get("time", 0)
    say(f"Version   {version if version.startswith('preview') else version[:8]}{' (proven)' if version == state.get('good') else ''}")
    if state.get("bad"):
        say(f"Skipped   {state['bad'][-1][:8]}: {state.get('why')}")
    try:
        say("HDMI      " + (", ".join(displays()) or "no display detected"))
    except OSError:
        pass
    say("Screen    " + ("Fidelity only, no desktop" if direct() else "on the desktop"))
    recovery = load("projectm-recovery.json")
    if recovery.get("last_fault"):
        fault = recovery["last_fault"]
        say(f"projectM  {len(recovery.get('suspects', {}))} suspect preset(s); last: {fault['entry']['name']} ({fault['reason']})")
    if recovery.get("safe_until", 0) > time.time():
        say("projectM  recovery cooldown active; VU fallback, see fidelity projectm")
    if seen > 60:
        active = systemctl("is-active", "--quiet", "fidelity-tv.service").returncode == 0
        return say("TV        browser running, no recent page report" if active else "TV        kiosk stopped")
    if page.get("version") and page["version"] != version:
        say(f"TV build  {page['version'][:8]} (installed {version[:8]})")
    if page.get("idle"):
        say("Display   idle")
    if page.get("waiting_display"):
        say("TV        waiting for the HDMI display or its first picture")
    else:
        say(f"TV        {page.get('fps')} fps, {page.get('scene')} at {page.get('height')}p")
    if page.get("audio_pid"):
        say(f"Audio     independent capture process {page['audio_pid']}, report age {page.get('audio_age', 0)} ms")
    if p := page.get("profile"):
        gpu = p.get("gpu_p95")
        say(f"Frames    p95 {p.get('frame_p95')} ms · p99 {p.get('frame_p99')} ms · max {p.get('frame_max')} ms · GPU p95 {gpu if gpu is not None else 'unavailable'} · {p.get('stalls')} stalls")
        say(f"Render    CPU submission p95 {p.get('cpu_p95')} ms · swap p95 {p.get('swap_p95')} ms · command max {p.get('command_max')} ms")
    if page.get("projectm"):
        pm = page["projectm"]
        say(f"Preset    {pm.get('preset')} · {pm.get('engine', 'main')} · {pm.get('loads')} loads · WASM heap {pm.get('heap_mb')} MiB")
        if pm.get("profile"):
            p = pm["profile"]
            say(f"Render    frame p95 {p.get('frame_p95')} ms · CPU submit {p.get('cpu_p95')} ms · GPU {p.get('gpu_p95') if p.get('gpu_p95') is not None else 'unavailable'} · switch {pm.get('switch_ms')} ms")
    if page.get("frame_p95"):
        say(f"Frames    p95 {page['frame_p95']} ms, worst {page['frame_max']} ms")
    if page.get("remote_frame") is not None:
        say(f"Remote UI last browser event to animation frame {page['remote_frame']} ms")
    say(f"Listening {page.get('mic') or 'no microphone'}: {'music' if page.get('music') else 'quiet'}, sound {page.get('sound')} dB, room {page.get('room')} dB, {page.get('bpm') or 'no'} BPM")
    if page.get("capture"):
        say(f"Capture   {page['capture']} · {page.get('mic_health')}")
    if page.get("recognition_error"):
        say(f"Naming    {page['recognition_error']}")
    elif playing := page.get("now_playing"):
        say(f"Playing   {playing['artist']} — {playing['title']}" + ("" if playing.get("verified") else " (checking)"))
        say(f"Album     {playing['album']}" + (f" · {playing['album_matches']} consecutive tracks matched" if playing.get("album_matches", 0) >= 2 else " · release not yet confirmed by sequence"))
        if playing.get("started_at") is not None:
            elapsed = max(0, int(time.time() - playing["started_at"]))
            duration = playing.get("duration")
            say(f"Position  {elapsed // 60}:{elapsed % 60:02}" + (f" / {int(duration) // 60}:{int(duration) % 60:02}" if duration else ""))
        if after := playing.get("next"):
            say(f"Next song {after['title']}" + ("" if playing.get("album_matches", 0) >= 2 else " (likely)"))
    elif page.get("song") or page.get("names"):
        say(f"Playing   {page.get('song') or page.get('names')}")
    used = page.get("remote_used")
    say(f"Remote    {page.get('remote')}{f', last used {int((time.time() - used) / 60)} min ago' if used else ', no buttons heard yet' if page.get('remote') == 'connected' else ''}")
    for name, row in (page.get("timings") or {}).items():
        say(f"  {name:12} {row['fps']:2} fps at {row['height']}p" + (" (slow)" if row["fps"] < 25 else "") + ("" if row["playing"] else " (quiet)"))
    if page.get("waiting") and page.get("waiting") != page.get("version"):
        say(f"Next      {page['waiting'][:8]}, when the music stops")


def uninstall():
    if OWN_START.is_symlink() or Path("/usr/local/lib/fidelity-help.sh").exists():
        sys.argv[2:] = ["on"]
        desktop()
    systemctl("disable", "--now", "fidelity-watchdog.timer", "fidelity-update.timer", "fidelity-tv.service", "fidelity-web.service")
    for name in ("fidelity-web.service", "fidelity-update.service", "fidelity-update.timer", "fidelity-tv.service", "fidelity-watchdog.service", "fidelity-watchdog.timer"):
        (UNITS / name).unlink(missing_ok=True)
    systemctl("daemon-reload")
    for path in (AUTOSTART, COMMAND):
        path.unlink(missing_ok=True)
    shutil.rmtree(BASE, ignore_errors=True)
    say(f"Removed. Your covers are still in {COVERS}.")


def rollback():
    state = load("state.json")
    if current() != state.get("good"):
        return go_back("Asked to go back.")
    earlier = sorted((r for r in RELEASES.iterdir() if r.name != current() and not r.name.startswith((".", "preview")) and r.name not in state.get("bad", [])), key=lambda r: r.stat().st_mtime)
    if not earlier:
        sys.exit("There is no earlier version here.")
    save("state.json", {**state, "good": earlier[-1].name})
    go_back("Asked to go back.")


def doctor():
    """Read-only, usable over SSH, even when the desktop tools are absent."""
    page = tv_report()
    age = time.time() - page.get("time", 0)
    say("Release   " + (current() or "none")[:8])
    if age <= 60:
        say(f"Display   {page.get('display')} · {page.get('gpu')}")
        say(f"Visual    {page.get('scene')} {page.get('height')}p {page.get('fps')} fps")
        say(f"Frame ms  p95 {page.get('frame_p95')} worst {page.get('frame_max')} remote to frame {page.get('remote_frame')}")
        say(f"Audio     {page.get('capture')} · {page.get('mic_health')} · {page.get('sound')} dB")
        say("Naming    " + (page.get("recognition_error") or "no reported error"))
    else:
        say("No recent TV report. Check fidelity status.")
    say(f"Load      {os.getloadavg()[0]:.2f} over 1 min on {os.cpu_count()} CPUs")

    def probe(*args):
        try:
            return run(*args, timeout=4)
        except (OSError, subprocess.SubprocessError):
            return ""

    for arg in ("measure_temp", "get_throttled"):
        result = probe("vcgencmd", arg)
        if result:
            say(result)
    for scope in ([], ["--user"]):
        units = probe("systemctl", *scope, "list-units", "--type=service", "--state=running",
                      "--no-legend", "--no-pager", "--plain")
        optional = ("cups", "bluetooth", "ModemManager", "tracker-", "gvfs-", "packagekit", "vnc", "wayvnc", "rpi-connect")
        found = [line.split()[0] for line in units.splitlines() if line.strip() and line.startswith(optional)]
        if found:
            say("Running (check use and CPU before disabling) " + ", ".join(found))

    def sample():
        rows = {}
        for path in Path("/proc").glob("[0-9]*/stat"):
            try:
                name, fields = path.read_text().rsplit(")", 1)
                fields = fields.split()
                rows[(name.split("(", 1)[1], path.parent.name, fields[19])] = int(fields[11]) + int(fields[12])
            except (OSError, ValueError, IndexError):
                continue
        return rows

    start = time.monotonic()
    first = sample()
    time.sleep(1)
    second = sample()
    scale = 100 / (os.sysconf("SC_CLK_TCK") * (time.monotonic() - start))
    totals = {}
    for key, ticks in second.items():
        name = key[0]
        totals[name] = totals.get(name, 0) + (ticks - first.get(key, ticks)) * scale
    say("CPU over 1 second (100% = one core)")
    for name in sorted(totals, key=totals.get, reverse=True)[:8]:
        if totals[name] > 0:
            say(f"  {name!r:20} {totals[name]:5.1f}%")


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "tv":
        return tv()
    if command == "tv-begin":
        return tv_begin()
    if command == "tv-exit":
        return tv_exit()
    if command == "watch-tv":
        return monitor()
    if command == "projectm" and "test" in sys.argv[2:]:
        return projectm_test()
    if command == "projectm":
        crash_report()
        recovery = projectm_recovery()
        if "--reset" in sys.argv[2:]:
            recovery.reset()
            say("projectM suspects and cooldown cleared.")
        else:
            say(json.dumps(recovery.status(), indent=2))
        return
    if command == "logs":
        os.execvp("journalctl", ["journalctl", "--user", "-f", "-n", "50", "-u", "fidelity-web", "-u", "fidelity-update", "-u", "fidelity-tv", "-u", "fidelity-watchdog"])
    if command == "drill":
        return drill()
    if command == "desktop":
        return desktop()
    if command == "speed":
        os.execv(sys.executable, [sys.executable, str(CURRENT / "native/app.py"), "speed"])
    if command == "objects":
        os.execv(sys.executable, [sys.executable, str(CURRENT / "native/objects.py"), *sys.argv[2:]])
    if command == "doctor":
        return doctor()
    if command == "cec":
        return cec()
    if command == "hdmi":
        return hdmi_report()
    if command == "status":
        return status()
    if command in ("gpu", "projectm-bench"):
        reporter = CURRENT / ("box/gpu_profile.py" if command=="gpu" else "box/projectm_bench.py")
        if not reporter.is_file():
            return say("Profiling is not installed in this release.")
        extra = ["--port", str(PORT)] if command=="projectm-bench" else []
        os.execv(sys.executable, [sys.executable, str(reporter), "--state", str(STATE), *extra, *sys.argv[2:]])
    if command in ("performance", "plays"):
        reporter = CURRENT / ("box/performance.py" if command == "performance" else "box/plays.py")
        if not reporter.is_file():
            return say("Reporting is not installed in this release.")
        os.execv(sys.executable, [sys.executable, str(reporter), "--state", str(STATE), *sys.argv[2:]])
    changes = {"restart": restart, "tv-start": tv_start, "update": update, "install": install, "rollback": rollback, "preview": preview, "preview-stop": preview_stop, "uninstall": uninstall}
    if command not in changes:
        return say(__doc__)
    BASE.mkdir(parents=True, exist_ok=True)
    with open(BASE.parent / ".fidelity.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)  # one change at a time
        try:
            changes[command]()
        except subprocess.TimeoutExpired:
            sys.exit("GitHub took too long to answer. Will try again.")
        except subprocess.CalledProcessError as problem:
            sys.exit(f"{' '.join(map(str, problem.cmd[:1]))}: {str(problem.stderr).strip()}")


if __name__ == "__main__":
    main()
