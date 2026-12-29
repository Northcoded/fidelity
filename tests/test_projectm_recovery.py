import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from box.projectm_recovery import COOLDOWN, Recovery


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.guard = Recovery(self.root)

    def prepare(self, key="a", session="scene1", token="preset1", name="Test", index=4):
        return self.guard.event({"action": "prepare", "session": session, "token": token,
                                 "entry": {"key": key * 64, "name": name, "group": "ZIP only",
                                           "index": index, "height": 540, "heap_mb": 32}})

    def event(self, action, token="preset1", session="scene1", **more):
        return self.guard.event({"action": action, "session": session, "token": token, **more})

    def test_prepare_is_durable_and_transition_keeps_both_presets(self):
        self.assertTrue(self.prepare()["ok"])
        self.assertTrue(self.event("ready")["ok"])
        self.prepare("b", token="preset2", name="Next")
        other_process = Recovery(self.root)
        active = other_process.status()["active"]
        self.assertEqual(active["entry"]["name"], "Next")
        self.assertEqual(active["previous"]["name"], "Test")
        self.assertEqual(active["phase"], "loading")
        self.assertTrue(other_process.end("GPU hang"))
        state = Recovery(self.root).status()
        self.assertNotIn("active", state)
        self.assertEqual(state["last_fault"]["previous"]["name"], "Test")
        self.assertTrue(self.prepare("b", index=99)["blocked"])
        self.assertTrue(self.prepare("a")["ok"])  # prior preset is evidence, not a proven culprit

    def test_clean_stop_and_old_messages_do_not_blame_or_clear_new_scene(self):
        self.prepare()
        self.prepare("b", session="scene2")
        self.assertTrue(self.event("clear")["stale"])
        self.assertTrue(self.event("fault", reason="old page")["stale"])
        self.assertEqual(self.guard.status()["active"]["session"], "scene2")
        self.guard.end()
        self.assertNotIn("suspects", self.guard.status())
        self.assertTrue(self.prepare("b")["ok"])

    def test_cancel_restores_previous_token_and_fault_identifies_it(self):
        self.prepare()
        self.event("ready")
        self.prepare("b", token="preset2")
        self.assertTrue(self.event("cancel", token="preset2")["ok"])
        self.assertTrue(self.event("fault", reason="context lost")["ok"])
        self.assertIn("a" * 64, self.guard.status()["suspects"])
        self.assertNotIn("b" * 64, self.guard.status()["suspects"])

    def test_two_crashes_trigger_temporary_safe_mode_and_reset(self):
        with patch("box.projectm_recovery.time.time", return_value=1000):
            self.prepare()
            self.guard.end("kiosk exit")
            self.prepare("b")
            self.guard.end("watchdog")
            self.assertTrue(self.guard.status()["safe"])
            self.assertEqual(self.guard.status()["safe_until"], 1000 + COOLDOWN)
            self.assertTrue(self.prepare("c")["safe"])
        with patch("box.projectm_recovery.time.time", return_value=1001 + COOLDOWN):
            self.assertFalse(self.guard.status()["safe"])
            self.assertTrue(self.prepare("c")["ok"])
            self.guard.reset()
            self.assertNotIn("suspects", self.guard.status())
            self.assertIn("active", self.guard.status())

    def test_unknown_action_or_invalid_metrics_rejected(self):
        with self.assertRaises(ValueError):
            self.event("unknown")
        with self.assertRaises(ValueError):
            self.prepare(index=-10)
        self.assertNotIn("active", self.guard.status())
