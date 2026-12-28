#!/usr/bin/env python3
"""Runs Fidelity on the Pi and keeps it up to date.

  fidelity doctor       sample CPU, display, capture and Pi health
  fidelity status       what is running, and how well
  fidelity update       check for a new version now
  fidelity rollback     go back to the last version that worked
  fidelity restart      check for updates and restart Fidelity on the TV
  fidelity logs         follow the logs
  fidelity performance  daily render metrics (--days 7 --json for export)
  fidelity plays        local listening counts (--days 30 --json for export)
  fidelity uninstall    remove it (your covers stay)

A new version is unpacked beside the old one and switched to in one step. The page reloads when the
record ends, and has to report in before the version counts as good. If it doesn't, the old one comes back.
"""
import fcntl
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request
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
PORT = int(os.environ.get("FIDELITY_PORT", "8080"))
PATIENCE = 180  # seconds a page may stay silent before the version is blamed


def run(*command, **options):
    return subprocess.run(command, check=True, text=True, capture_output=True, **options).stdout.strip()


def systemctl(*command):
    return subprocess.run(["systemctl", "--user", *command], text=True, capture_output=True)


def say(text):
    print(text, flush=True)


def load(name):
    try:
        return json.loads((STATE / name).read_text())
    except (OSError, ValueError):
        return {}


def save(name, value):
    STATE.mkdir(parents=True, exist_ok=True)
    fresh = STATE / (name + ".new")
    fresh.write_text(json.dumps(value, indent=1))
    os.replace(fresh, STATE / name)


def current():
    return CURRENT.resolve().name if CURRENT.is_symlink() else None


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
    silent = time.time() - max(page.get("time", 0), since)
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
    return [f.parent.name for f in Path("/sys/class/drm").glob("card*-HDMI-A-*/status")
            if f.read_text().strip() == "connected"]


def monitor():
    """Run from the existing minute timer. Never boot a kiosk in an SSH-only session."""
    now = time.time()
    old = load("monitor.json")
    try:
        connected = displays()
    except OSError:
        return
    if systemctl("is-active", "--quiet", "fidelity-tv.service").returncode != 0:
        return
    since = old.get("since", now)
    page = load("heartbeat.json")
    last = max(since, page.get("time", 0), old.get("restart", 0))
    returned = connected and old.get("connected") == []
    stalled = connected and now - last > PATIENCE and current() == load("state.json").get("good")
    if returned or (stalled and old.get("attempts", 0) < 2):
        say("HDMI returned." if returned else "TV page stopped responding.")
        old.update(restart=now, attempts=old.get("attempts", 0) + 1)
        systemctl("try-restart", "fidelity-tv.service")
    elif now - page.get("time", 0) < 30:
        old["attempts"] = 0
    snapshot = {**old, "since": since, "connected": connected}
    if snapshot != load("monitor.json"):
        save("monitor.json", snapshot)


def unpack(archive, version):
    """Unpack next to the others, check it, and only then give it its name."""
    RELEASES.mkdir(parents=True, exist_ok=True)
    fresh = RELEASES / f".{version}"
    shutil.rmtree(fresh, ignore_errors=True)
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        tar.extractall(fresh, filter="data") if hasattr(tarfile, "data_filter") else tar.extractall(fresh)
    verify(fresh)
    for script in ("server.py", "pi/fidelity.py"):
        compile((fresh / script).read_text(), script, "exec")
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


def update(repair=False, restarting=False):
    if (STATE / "preview").exists():
        if time.time() - (STATE / "preview").stat().st_mtime < 12 * 3600:
            return say("Showing someone's work in progress. Updates wait until ./dev tv is stopped.")
        return preview_stop()
    if not repair:
        if not restarting:
            judge()
            monitor()
        elif load("heartbeat.json").get("version") == current():
            # A missing report at boot doesn't mean the TV failed to start.
            page = load("heartbeat.json")
            if page.get("time", 0) >= load("state.json").get("activated", 0) and page.get("version"):
                judge()
    git, version = fetch_release(timeout=8 if restarting else 120)
    state = load("state.json")
    if (version == current() and not repair) or version in state.get("bad", []):
        return
    archive = subprocess.run([*git, "archive", "--format=tar", version], check=True, capture_output=True).stdout
    try:
        unpack(archive, version)
    except (RuntimeError, SyntaxError, tarfile.TarError) as problem:
        save("state.json", {**state, "bad": [*state.get("bad", [])[-19:], version], "why": str(problem)})
        return say(f"Skipped {version[:8]}: {problem}")
    activate(version, restart=repair or restarting)
    say(f"Installed {version[:8]}." if restarting else
        f"Now on {version[:8]}. The TV changes over when the music stops.")
    if not server_answers(version):
        go_back(f"{version[:8]} doesn't start.")


# ---------- ./dev tv: your unsaved-to-git work, straight onto the TV


def preview():
    version = f"preview-{int(time.time() * 1000)}"
    unpack(sys.stdin.buffer.read(), version)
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
[Service]
ExecStart=/usr/bin/python3 %h/.local/bin/fidelity tv
Restart=always
RestartSec=5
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
    units = {"fidelity-web.service": WEB, "fidelity-update.service": UPDATE, "fidelity-update.timer": TIMER, "fidelity-tv.service": TV}
    if any([write(UNITS / name, text) for name, text in units.items()]):
        systemctl("daemon-reload")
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
    systemctl("import-environment", "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP")
    restart()


def tv():
    browser = next(filter(None, map(shutil.which, ("chromium", "chromium-browser"))), None)
    if not browser:
        sys.exit("Chromium isn't installed.")
    if not server_answers(current() or "", 30):
        sys.exit("Fidelity server not ready. Retrying.")
    os.execv(browser, [browser, "--kiosk", "--no-first-run", "--noerrdialogs", "--disable-session-crashed-bubble", "--password-store=basic",
        "--autoplay-policy=no-user-gesture-required", f"--user-data-dir={BASE / 'chromium'}", f"http://localhost:{PORT}/?listen&pi"])  # fmt: skip


def status():
    state, page = load("state.json"), load("heartbeat.json")
    version = current() or "nothing"
    seen = time.time() - page.get("time", 0)
    say(f"Version   {version if version.startswith('preview') else version[:8]}{' (proven)' if version == state.get('good') else ''}")
    if state.get("bad"):
        say(f"Skipped   {state['bad'][-1][:8]}: {state.get('why')}")
    try:
        say("HDMI      " + (", ".join(displays()) or "no display detected"))
    except OSError:
        pass
    if seen > 60:
        active = systemctl("is-active", "--quiet", "fidelity-tv.service").returncode == 0
        return say("TV        browser running, no recent page report" if active else "TV        kiosk stopped")
    if page.get("version") and page["version"] != version:
        say(f"TV build  {page['version'][:8]} (installed {version[:8]})")
    if page.get("idle"):
        say("Display   idle")
    say(f"TV        {page.get('fps')} fps, {page.get('scene')} at {page.get('height')}p")
    if page.get("frame_p95"):
        say(f"Frames    p95 {page['frame_p95']} ms, worst {page['frame_max']} ms")
    if page.get("remote_frame") is not None:
        say(f"Remote UI last browser event to animation frame {page['remote_frame']} ms")
    say(f"Listening {page.get('mic') or 'no microphone'}: {'music' if page.get('music') else 'quiet'}, sound {page.get('sound')} dB, room {page.get('room')} dB, {page.get('bpm') or 'no'} BPM")
    if page.get("capture"):
        say(f"Capture   {page['capture']} · {page.get('mic_health')}")
    if page.get("recognition_error"):
        say(f"Naming    {page['recognition_error']}")
    elif page.get("song") or page.get("names"):
        say(f"Playing   {page.get('song') or page.get('names')}")
    used = page.get("remote_used")
    say(f"Remote    {page.get('remote')}{f', last used {int((time.time() - used) / 60)} min ago' if used else ', no buttons heard yet' if page.get('remote') == 'connected' else ''}")
    for name, row in (page.get("timings") or {}).items():
        say(f"  {name:12} {row['fps']:2} fps at {row['height']}p" + (" (slow)" if row["fps"] < 25 else "") + ("" if row["playing"] else " (quiet)"))
    if page.get("waiting") and page.get("waiting") != page.get("version"):
        say(f"Next      {page['waiting'][:8]}, when the music stops")


def uninstall():
    systemctl("disable", "--now", "fidelity-update.timer", "fidelity-tv.service", "fidelity-web.service")
    for name in ("fidelity-web.service", "fidelity-update.service", "fidelity-update.timer", "fidelity-tv.service"):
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
    page = load("heartbeat.json")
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
    if command == "logs":
        os.execvp("journalctl", ["journalctl", "--user", "-f", "-n", "50", "-u", "fidelity-web", "-u", "fidelity-update", "-u", "fidelity-tv"])
    if command == "doctor":
        return doctor()
    if command == "status":
        return status()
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
