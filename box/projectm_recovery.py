"""Durable kiosk-only preset flight recorder. Shared by the server and Pi watchdog."""
import fcntl
import json
import os
import re
import tempfile
import time
from pathlib import Path

WINDOW = 600
COOLDOWN = 1800
MAX_SUSPECTS = 256


class Recovery:
    def __init__(self, state):
        self.state = Path(state)
        self.path = self.state / "projectm-recovery.json"

    def read(self):
        try:
            data = json.loads(self.path.read_text())
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def change(self, operation):
        self.state.mkdir(parents=True, exist_ok=True)
        with (self.state / "projectm-recovery.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            data = self.read()
            before = json.dumps(data, sort_keys=True)
            result = operation(data)
            if json.dumps(data, sort_keys=True) != before:
                # Acknowledge prepare only after the suspect is on disk. A GPU
                # hang may leave the renderer unable to send another message.
                with tempfile.NamedTemporaryFile(mode="w", dir=self.state, delete=False) as out:
                    try:
                        json.dump(data, out)
                        out.flush()
                        os.fsync(out.fileno())
                        os.replace(out.name, self.path)
                        directory = os.open(self.state, os.O_RDONLY | os.O_DIRECTORY)
                        try:
                            os.fsync(directory)
                        finally:
                            os.close(directory)
                    finally:
                        Path(out.name).unlink(missing_ok=True)
            return result

    def status(self):
        data = self.read()
        return {**data, "safe": data.get("safe_until", 0) > time.time()}

    @staticmethod
    def matches(active, session, token=None):
        return bool(active and active.get("session") == session and
                    (token is None or active.get("token") == token))

    @staticmethod
    def record_fault(data, reason, now):
        active = data.pop("active", None)
        if not active:
            return False
        suspect = active["entry"]
        event = {"time": now, "reason": reason, **active}
        data["last_fault"] = event
        data["faults"] = [*data.get("faults", [])[-19:], event]
        suspects = data.get("suspects", {})
        suspects.pop(suspect["key"], None)
        suspects[suspect["key"]] = {"name": suspect["name"], "time": now, "reason": reason}
        data["suspects"] = dict(list(suspects.items())[-MAX_SUSPECTS:])
        if sum(f["time"] >= now - WINDOW for f in data["faults"]) >= 2:
            data["safe_until"] = now + COOLDOWN
        return True

    def end(self, reason=None):
        """Service exit or watchdog. Normal stops/restarts never blame a preset."""
        def finish(data):
            if reason:
                return self.record_fault(data, reason, time.time())
            data.pop("active", None)
            return False
        return self.change(finish)

    def reset(self):
        def clear(data):
            # Never erase a currently executing transition.
            active = data.get("active")
            data.clear()
            if active:
                data["active"] = active
        self.change(clear)

    def event(self, report):
        action, session, token = (report.get(k) for k in ("action", "session", "token"))
        if not isinstance(session, str) or not re.fullmatch(r"[a-zA-Z0-9-]{1,80}", session):
            raise ValueError("Invalid projectM session")
        if action not in ("prepare", "ready", "cancel", "clear", "fault"):
            raise ValueError("Invalid projectM action")
        if action != "clear" and (not isinstance(token, str) or not re.fullmatch(r"[a-zA-Z0-9-]{1,80}", token)):
            raise ValueError("Invalid projectM transition")
        if action == "prepare":
            entry = report.get("entry")
            if not isinstance(entry, dict) or not isinstance(entry.get("key"), str) or not re.fullmatch(r"[0-9a-f]{64}", entry["key"]):
                raise ValueError("Invalid preset identity")
            if not isinstance(entry.get("name"), str) or not isinstance(entry.get("group"), str):
                raise ValueError("Invalid preset name")
            nums = {"index": 20035, "height": 4320, "heap_mb": 4096}
            if any(type(entry.get(k)) is not int or not 0 <= entry[k] <= limit for k, limit in nums.items()):
                raise ValueError("Invalid preset metrics")
            entry = {**{k: entry[k] for k in nums}, "key": entry["key"],
                     "name": entry["name"][:240], "group": entry["group"][:120]}

        def apply(data):
            now = time.time()
            active = data.get("active")
            if action == "prepare":
                if data.get("safe_until", 0) > now:
                    return {"safe": True}
                if entry["key"] in data.get("suspects", {}):
                    return {"blocked": True}
                previous = active["entry"] if active and active["session"] == session else None
                data["active"] = {"session": session, "token": token, "entry": entry,
                                  "previous": previous, "previous_token": active["token"] if previous else None,
                                  "phase": "loading", "time": now}
                return {"ok": True}
            if not self.matches(active, session, None if action == "clear" else token):
                return {"stale": True}
            if action == "ready":
                active.update(phase="rendering", ready_at=now)
            elif action == "cancel":
                if active.get("previous"):
                    # Cancellation never entered WASM. Restore the live preset.
                    active.update(entry=active["previous"], token=active["previous_token"],
                                  previous=None, previous_token=None, phase="rendering")
                else:
                    data.pop("active", None)
            elif action == "clear":
                data.pop("active", None)
            else:
                reason = report.get("reason")
                self.record_fault(data, reason[:160] if isinstance(reason, str) else "renderer fault", now)
            return {"ok": True}
        return self.change(apply)
